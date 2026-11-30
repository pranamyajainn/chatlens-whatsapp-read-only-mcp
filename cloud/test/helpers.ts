import { SELF } from "cloudflare:test";
import type { ServerToDevice } from "../../src/protocol";

export const BASE = "http://localhost:8787";

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
export async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const fetchManual = (path: string, init: RequestInit = {}) => SELF.fetch(path.startsWith("http") ? path : `${BASE}${path}`, { redirect: "manual", ...init });

export async function login(email: string): Promise<string> {
  const r = await fetchManual("/login/dev", { method: "POST", body: new URLSearchParams({ email, next: "/dashboard" }) });
  if (r.status !== 302) throw new Error(`login failed ${r.status}`);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}

export const csrfIn = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)![1]!;
export async function csrf(cookie: string) {
  return csrfIn(await (await fetchManual("/dashboard", { headers: { cookie } })).text());
}

export async function dashPost(cookie: string, path: string, fields: Record<string, string> = {}) {
  const body = new URLSearchParams({ csrf: await csrf(cookie), ...fields });
  return fetchManual(path, { method: "POST", headers: { cookie, origin: BASE }, body });
}

export async function pairDevice(cookie: string, name: string) {
  const deviceId = hex(8);
  const token = `${deviceId}.${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const start = await fetchManual("/api/pair/start", {
    method: "POST",
    body: JSON.stringify({ device_id: deviceId, name, token_hash: await sha256hex(token) }),
  });
  const { code } = (await start.json()) as { code: string };
  const before = (await (await fetchManual(`/api/pair/status?code=${code}&device_id=${deviceId}`)).json()) as { status: string };
  const page = await (await dashPost(cookie, "/dashboard/pair", { code })).text();
  const after = (await (await fetchManual(`/api/pair/status?code=${code}&device_id=${deviceId}`)).json()) as { status: string };
  return { deviceId, token, code, before: before.status, after: after.status, page };
}

export const enableRemote = (cookie: string, deviceId: string, on = true) => dashPost(cookie, `/dashboard/device/${deviceId}/remote`, { on: on ? "1" : "0" });

export type Answer = {
  text: string;
  isError?: boolean;
  meta?: { chat_ids: string[]; count: number; accounts: string[]; needs_approval?: { chat_id: string; chat_name: string } };
} | null;

type Call = Extract<ServerToDevice, { type: "call" }>;
type AllowMsg = Extract<ServerToDevice, { type: "allow" }>;

/** A fake Mac: answers relay calls with `handler` (and dashboard approvals with `onAllow`). Returns the socket and the calls it saw. */
export async function connectDevice(token: string, handler: (c: Call) => Answer, onAllow?: (m: AllowMsg) => { ok: boolean; text: string }) {
  const r = await SELF.fetch(`${BASE}/api/device/connect`, { headers: { upgrade: "websocket", authorization: `Bearer ${token}` } });
  if (r.status !== 101) return { status: r.status, ws: null, calls: [] as Call[], allows: [] as AllowMsg[] };
  const ws = r.webSocket!;
  ws.accept();
  const calls: Call[] = [];
  const allows: AllowMsg[] = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as ServerToDevice;
    if (m.type === "allow") {
      allows.push(m);
      const res = onAllow?.(m) ?? { ok: false, text: "approvals are off" };
      ws.send(JSON.stringify({ type: "allow_result", id: m.id, ...res }));
      return;
    }
    calls.push(m);
    const a = handler(m);
    if (a) ws.send(JSON.stringify({ type: "result", id: m.id, isError: !!a.isError, text: a.text, meta: a.meta ?? { chat_ids: [], count: 0, accounts: [] } }));
  });
  ws.send(JSON.stringify({ type: "hello", version: "test", accounts: [{ account_id: "a1b2c3d4e5f6", label: "Personal", type: "unknown", last_sync_at: null, status: "ok" }] }));
  await new Promise((r) => setTimeout(r, 50));
  return { status: 101, ws, calls, allows };
}

export async function registerClient(name = "Test Client") {
  const r = await fetchManual("/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      redirect_uris: ["https://client.example/cb"],
      client_name: name,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  return (await r.json()) as { client_id: string };
}

export async function authorizeUrl(clientId: string) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "https://client.example/cb",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st4te",
    scope: "chatlens:read",
    resource: `${BASE}/mcp`,
  });
  return { url: `/authorize?${q}`, verifier };
}

/** Full OAuth 2.1 flow: dynamic registration, PKCE, consent, token. */
export async function oauthToken(cookie: string, opts: { devices?: string[] | "all"; profile?: string; clientName?: string; approveInApp?: boolean } = {}) {
  const { client_id } = await registerClient(opts.clientName);
  const { url, verifier } = await authorizeUrl(client_id);
  const consent = await fetchManual(url, { headers: { cookie } });
  const html = await consent.text();
  const form = new URLSearchParams({ csrf: csrfIn(html), oauth_query: /name="oauth_query" value="([^"]+)"/.exec(html)![1]!.replaceAll("&amp;", "&"), action: "allow" });
  if (opts.devices === "all" || !opts.devices) form.set("all_devices", "1");
  else for (const d of opts.devices) form.append("device", d);
  if (opts.profile) form.set("profile", opts.profile);
  if (opts.approveInApp) form.set("approve_in_app", "1");
  const done = await fetchManual("/authorize", { method: "POST", headers: { cookie, origin: BASE }, body: form });
  const code = new URL(done.headers.get("location")!).searchParams.get("code")!;
  const tok = await fetchManual("/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: "https://client.example/cb", client_id, code_verifier: verifier, resource: `${BASE}/mcp` }),
  });
  const t = (await tok.json()) as { access_token: string; refresh_token: string };
  return { ...t, client_id, consentHtml: html };
}

let rpcId = 0;
export async function mcp(token: string, method: string, params: Record<string, unknown> = {}) {
  const r = await fetchManual("/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  type Body = { result?: Record<string, unknown> & { content?: { text: string }[]; isError?: boolean }; error?: { code: number; message: string } };
  return { status: r.status, body: r.status === 200 ? ((await r.json()) as Body) : null, headers: r.headers };
}

export async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await mcp(token, "tools/call", { name, arguments: args });
  const res = r.body?.result;
  return { status: r.status, text: res?.content?.map((c) => c.text).join("\n") ?? "", isError: !!res?.isError };
}
