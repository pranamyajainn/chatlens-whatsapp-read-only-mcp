import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { REMOTE_TOOLS } from "../../src/tool-defs";
import { devLoginAllowed, webHandler } from "../src/web";
import {
  authorizeUrl,
  BASE,
  callTool,
  connectDevice,
  csrfIn,
  dashPost,
  enableRemote,
  fetchManual,
  login,
  mcp,
  oauthToken,
  pairDevice,
  registerClient,
  sha256hex,
} from "./helpers";

const SECRET = "SECRET-CONTENT-7c1f fixture message text";
const QUERY_SECRET = "QUERY-SECRET-55aa";
const sockets: WebSocket[] = [];
afterEach(() => {
  for (const ws of sockets.splice(0)) ws.close();
});

async function onlineDevice(cookie: string, name: string, answer = (tool: string) => `answer from ${name}: ${tool}`) {
  const d = await pairDevice(cookie, name);
  await enableRemote(cookie, d.deviceId);
  const conn = await connectDevice(d.token, (c) => ({ text: answer(c.tool), meta: { chat_ids: ["cabc123"], count: 3, accounts: ["a1b2c3d4e5f6"] } }));
  if (conn.ws) sockets.push(conn.ws);
  return { ...d, ...conn };
}

// ---------- T5.1 OAuth 2.1 provider
describe("OAuth 2.1 (T5.1)", () => {
  it("publishes authorization-server and protected-resource metadata", async () => {
    const as = (await (await fetchManual("/.well-known/oauth-authorization-server")).json()) as Record<string, unknown>;
    expect(as.registration_endpoint).toBe(`${BASE}/register`);
    expect(as.code_challenge_methods_supported).toContain("S256");
    expect(as.scopes_supported).toEqual(["chatlens:read"]);
    const pr = await fetchManual("/.well-known/oauth-protected-resource/mcp");
    const prm = (await pr.json()) as Record<string, unknown>;
    expect(prm.resource).toBe(`${BASE}/mcp`);
    expect(prm.authorization_servers).toEqual([BASE]);
  });

  it("rejects /mcp without a token, with a WWW-Authenticate pointer", async () => {
    const r = await fetchManual("/mcp", { method: "POST", body: "{}" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("resource_metadata");
  });

  it("full flow: dynamic registration, login, consent, PKCE token, MCP calls, refresh", async () => {
    const cookie = await login("flow@example.com");
    const t = await oauthToken(cookie, { clientName: "Flow Client" });
    expect(t.consentHtml).toContain("Flow Client");
    expect(t.consentHtml).toContain("Read-only");
    expect(t.access_token).toBeTruthy();
    const init = await mcp(t.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(init.body?.result?.protocolVersion).toBe("2025-06-18");
    const list = await mcp(t.access_token, "tools/list");
    const tools = list.body?.result?.tools as typeof REMOTE_TOOLS;
    expect(tools.map((x) => x.name).sort()).toEqual(["list_accounts", "list_chats", "list_devices", "read_chat", "recent_activity", "search_messages"]);
    for (const tool of tools) expect(tool.annotations.readOnlyHint).toBe(true);
    expect(tools.find((x) => x.name === "read_chat")!.inputSchema.properties).toHaveProperty("device");
    const refreshed = await fetchManual("/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.client_id }),
    });
    expect(refreshed.status).toBe(200);
    expect(((await refreshed.json()) as { access_token: string }).access_token).toBeTruthy();
  });

  it("PKCE: a wrong code_verifier gets no token", async () => {
    const cookie = await login("pkce@example.com");
    const { client_id } = await registerClient();
    const { url } = await authorizeUrl(client_id);
    const html = await (await fetchManual(url, { headers: { cookie } })).text();
    const form = new URLSearchParams({ csrf: csrfIn(html), oauth_query: url.slice("/authorize".length), action: "allow", all_devices: "1" });
    const done = await fetchManual("/authorize", { method: "POST", headers: { cookie, origin: BASE }, body: form });
    const code = new URL(done.headers.get("location")!).searchParams.get("code")!;
    const tok = await fetchManual("/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: "https://client.example/cb", client_id, code_verifier: "x".repeat(50), resource: `${BASE}/mcp` }),
    });
    expect(tok.status).toBe(400);
    expect(((await tok.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("consent requires login, CSRF, and Deny returns access_denied", async () => {
    const { client_id } = await registerClient();
    const { url } = await authorizeUrl(client_id);
    const anon = await fetchManual(url);
    expect(anon.status).toBe(302);
    expect(anon.headers.get("location")).toContain("/login?next=");
    const cookie = await login("deny@example.com");
    const html = await (await fetchManual(url, { headers: { cookie } })).text();
    const noCsrf = await fetchManual("/authorize", { method: "POST", headers: { cookie, origin: BASE }, body: new URLSearchParams({ oauth_query: url.slice(10), action: "allow" }) });
    expect(noCsrf.status).toBe(403);
    const deny = await fetchManual("/authorize", {
      method: "POST",
      headers: { cookie, origin: BASE },
      body: new URLSearchParams({ csrf: csrfIn(html), oauth_query: url.slice("/authorize".length), action: "deny" }),
    });
    expect(deny.headers.get("location")).toContain("error=access_denied");
    expect(deny.headers.get("location")).toContain("state=st4te");
  });

  it("dev stub login only with ENV=dev on localhost; Google login builds the right redirect", async () => {
    expect(devLoginAllowed({ ...env, ENV: "production" }, new URL("http://localhost/"))).toBe(false);
    expect(devLoginAllowed({ ...env, ENV: "dev" }, new URL("https://chatlens.example/"))).toBe(false);
    expect(devLoginAllowed({ ...env, ENV: "dev" }, new URL("http://127.0.0.1:8787/"))).toBe(true);
    const remote = await fetchManual("https://chatlens.example/login/dev", { method: "POST", body: new URLSearchParams({ email: "x@example.com" }) });
    expect(remote.status).toBe(404);
    expect(await (await fetchManual("https://chatlens.example/login")).text()).not.toContain("Development login");
    const g = await webHandler.fetch(new Request("https://chatlens.example/login/google?next=/dashboard"), { ...env, GOOGLE_CLIENT_ID: "cid.apps.googleusercontent.com" });
    const loc = new URL(g.headers.get("location")!);
    expect(loc.origin).toBe("https://accounts.google.com");
    expect(loc.searchParams.get("client_id")).toBe("cid.apps.googleusercontent.com");
    expect(loc.searchParams.get("redirect_uri")).toBe("https://chatlens.example/auth/google/callback");
    expect(loc.searchParams.get("scope")).toBe("openid email profile");
    expect(g.headers.get("set-cookie")).toContain("Secure");
    const bad = await fetchManual("https://chatlens.example/auth/google/callback?code=x&state=forged");
    expect(bad.status).toBe(400);
  });
});

// ---------- email + password sign-in (works on the public workers.dev link with no outside setup)
describe("email and password accounts", () => {
  const PUB = "https://chatlens.example.workers.dev";
  const form = (fields: Record<string, string>) => ({ method: "POST", headers: { origin: PUB }, body: new URLSearchParams(fields) });

  it("sign up, sign in, wrong password, duplicate email, stored as a hash only", async () => {
    const page = await (await fetchManual(`${PUB}/login`)).text();
    expect(page).toContain('name="password"');
    expect(page).not.toContain("Development login");
    expect((await fetchManual(`${PUB}/signup`, form({ email: "biz@example.com", password: "short" }))).status).toBe(400);
    const up = await fetchManual(`${PUB}/signup`, form({ email: "Biz@Example.com", password: "correct horse battery", next: "/dashboard" }));
    expect(up.status).toBe(302);
    const cookie = up.headers.get("set-cookie")!;
    expect(cookie).toContain("Secure");
    expect((await fetchManual(`${PUB}/dashboard`, { headers: { cookie: cookie.split(";")[0]! } })).status).toBe(200);
    expect(await (await fetchManual(`${PUB}/signup`, form({ email: "biz@example.com", password: "another long one" }))).text()).toContain("exists");
    const stored = (await env.DATA.get("email:biz@example.com"))!;
    expect(stored).toContain("pbkdf2$100000$");
    expect(stored).not.toContain("correct horse");
    const bad = await fetchManual(`${PUB}/login`, form({ email: "biz@example.com", password: "wrong password!" }));
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("Wrong email or password");
    expect(await (await fetchManual(`${PUB}/login`, form({ email: "nobody@example.com", password: "whatever123" }))).text()).toContain("Wrong email or password");
    const ok = await fetchManual(`${PUB}/login`, form({ email: "biz@example.com", password: "correct horse battery", next: "/dashboard" }));
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toBe("/dashboard");
  });

  it("locks an email after 10 wrong passwords; cross-site posts are refused", async () => {
    await fetchManual(`${PUB}/signup`, form({ email: "lock@example.com", password: "right password 1" }));
    let last = "";
    for (let i = 0; i < 11; i++) last = await (await fetchManual(`${PUB}/login`, form({ email: "lock@example.com", password: `nope ${i}` }))).text();
    expect(last).toContain("Too many tries");
    expect(await (await fetchManual(`${PUB}/login`, form({ email: "lock@example.com", password: "right password 1" }))).text()).toContain("Too many tries");
    const cross = await fetchManual(`${PUB}/login`, { method: "POST", headers: { origin: "https://evil.example" }, body: new URLSearchParams({ email: "lock@example.com", password: "x" }) });
    expect(cross.status).toBe(403);
  });

  it("the sign-in tab from claude.ai returns to the consent page after sign-up", async () => {
    const { client_id } = await registerClient("Claude");
    const { url } = await authorizeUrl(client_id);
    const anon = await fetchManual(url);
    const loginUrl = anon.headers.get("location")!;
    const next = new URL(loginUrl, BASE).searchParams.get("next")!;
    const up = await fetchManual(`${BASE}/signup`, { method: "POST", headers: { origin: BASE }, body: new URLSearchParams({ email: "new@example.com", password: "a long password", next }) });
    expect(up.headers.get("location")).toBe(next);
    const consent = await (await fetchManual(next, { headers: { cookie: up.headers.get("set-cookie")!.split(";")[0]! } })).text();
    expect(consent).toContain("Claude");
    expect(consent).toContain("Allow read-only access");
  });

  it("delete account frees the email", async () => {
    const up = await fetchManual(`${BASE}/signup`, { method: "POST", headers: { origin: BASE }, body: new URLSearchParams({ email: "gone@example.com", password: "a long password" }) });
    const cookie = up.headers.get("set-cookie")!.split(";")[0]!;
    await dashPost(cookie, "/dashboard/delete-account", { confirm: "yes" });
    expect(await env.DATA.get("email:gone@example.com")).toBeNull();
  });
});

// ---------- ask mode: approval link in the chat → owner clicks Allow → the Mac allows the chat
describe("approval links (ask mode)", () => {
  it("adds a one-hour link, only the owner can open it, Allow reaches the Mac once", async () => {
    const cookie = await login("ask@example.com");
    const d = await pairDevice(cookie, "Ask Mac");
    await enableRemote(cookie, d.deviceId);
    const conn = await connectDevice(
      d.token,
      () => ({ text: "not shared yet", meta: { chat_ids: ["cvendor00001"], count: 0, accounts: [], needs_approval: { chat_id: "cvendor00001", chat_name: "Vendor <Gamma>" } } }),
      (m) => ({ ok: m.chat_id === "cvendor00001", text: "Allowed. 12 messages synced." }),
    );
    sockets.push(conn.ws!);
    const t = await oauthToken(cookie, { clientName: "Claude" });
    const r = await callTool(t.access_token, "read_chat", { chat: "Vendor" });
    const link = /Approval link for the owner \(opens a page with an Allow button\): (\S+)/.exec(r.text)![1]!;
    expect(link).toMatch(new RegExp(`^${BASE}/approve/[a-f0-9]{32}$`));

    expect((await fetchManual(link)).headers.get("location")).toContain("/login?next=%2Fapprove%2F");
    const other = await login("someone-else@example.com");
    expect((await fetchManual(link, { headers: { cookie: other } })).status).toBe(404); // another user's link
    const page = await (await fetchManual(link, { headers: { cookie } })).text();
    expect(page).toContain("<b>Claude</b> wants to read the WhatsApp chat <b>Vendor &lt;Gamma&gt;</b> on <b>Ask Mac</b>");
    const noCsrf = await fetchManual(link, { method: "POST", headers: { cookie, origin: BASE }, body: new URLSearchParams({ action: "allow" }) });
    expect(noCsrf.status).toBe(403);
    expect(conn.allows).toHaveLength(0);
    const done = await fetchManual(link, { method: "POST", headers: { cookie, origin: BASE }, body: new URLSearchParams({ csrf: csrfIn(page), action: "allow" }) });
    expect(await done.text()).toContain("Allowed. 12 messages synced.");
    expect(conn.allows).toEqual([{ type: "allow", id: expect.any(String), chat_id: "cvendor00001", profile: null }]);
    expect((await fetchManual(link, { headers: { cookie } })).status).toBe(404); // used once
    const dash = await (await fetchManual("/dashboard", { headers: { cookie } })).text();
    expect(dash).toContain("approve_chat");
  });

  it("Don't allow sends nothing to the Mac; remote off refuses", async () => {
    const cookie = await login("deny-ask@example.com");
    const d = await pairDevice(cookie, "Deny Mac");
    await enableRemote(cookie, d.deviceId);
    const conn = await connectDevice(d.token, () => ({ text: "x", meta: { chat_ids: [], count: 0, accounts: [], needs_approval: { chat_id: "cx", chat_name: "X" } } }), () => ({ ok: true, text: "Allowed." }));
    sockets.push(conn.ws!);
    const t = await oauthToken(cookie);
    const linkOf = async () => /\/approve\/[a-f0-9]{32}/.exec((await callTool(t.access_token, "read_chat", { chat: "X" })).text)![0];
    const l1 = await linkOf();
    const p1 = await (await fetchManual(l1, { headers: { cookie } })).text();
    const no = await fetchManual(l1, { method: "POST", headers: { cookie, origin: BASE }, body: new URLSearchParams({ csrf: csrfIn(p1), action: "deny" }) });
    expect(await no.text()).toContain("Not allowed");
    const l2 = await linkOf();
    await enableRemote(cookie, d.deviceId, false);
    const p2 = await (await fetchManual(l2, { headers: { cookie } })).text();
    const off = await fetchManual(l2, { method: "POST", headers: { cookie, origin: BASE }, body: new URLSearchParams({ csrf: csrfIn(p2), action: "allow" }) });
    expect(await off.text()).toContain("Remote access is turned off");
    expect(conn.allows).toHaveLength(0);
  });
});

describe("in-app approval (allow_chat)", () => {
  const askingMac = async (email: string) => {
    const cookie = await login(email);
    const d = await pairDevice(cookie, "Ask Mac");
    await enableRemote(cookie, d.deviceId);
    const conn = await connectDevice(
      d.token,
      () => ({ text: "not shared yet", meta: { chat_ids: ["cvendor00001"], count: 0, accounts: [], needs_approval: { chat_id: "cvendor00001", chat_name: "Vendor" } } }),
      (m) => ({ ok: m.chat_id === "cvendor00001", text: "Allowed. 12 messages synced." }),
    );
    sockets.push(conn.ws!);
    return { cookie, conn };
  };

  it("the consent page offers it; the tool needs the app's Allow button and reaches the Mac with the profile", async () => {
    const { cookie, conn } = await askingMac("inapp@example.com");
    const t = await oauthToken(cookie, { clientName: "Claude", approveInApp: true });
    expect(t.consentHtml).toContain('name="approve_in_app" value="1" checked');
    const tools = (await mcp(t.access_token, "tools/list")).body?.result?.tools as typeof REMOTE_TOOLS;
    const allow = tools.find((x) => x.name === "allow_chat")!;
    expect(allow.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true }); // Claude always asks before a destructive tool
    for (const tool of tools.filter((x) => x.name !== "allow_chat")) expect(tool.annotations.readOnlyHint).toBe(true);

    const read = await callTool(t.access_token, "read_chat", { chat: "Vendor" });
    expect(read.text).toContain('call allow_chat with chat_id "cvendor00001"');
    expect(read.text).toMatch(/Approval link for the owner \(opens a page with an Allow button\): \S+\/approve\/[a-f0-9]{32}/); // fallback
    const ok = await callTool(t.access_token, "allow_chat", { chat_id: "cvendor00001" });
    expect(ok).toMatchObject({ isError: false, text: "Allowed. 12 messages synced." });
    expect(conn.allows.at(-1)).toEqual({ type: "allow", id: expect.any(String), chat_id: "cvendor00001", profile: null });
    expect((await callTool(t.access_token, "allow_chat", {})).text).toContain("chat_id is required");

    const scoped = await oauthToken(cookie, { profile: "clientA", approveInApp: true });
    await callTool(scoped.access_token, "allow_chat", { chat_id: "cvendor00001" });
    expect(conn.allows.at(-1)).toMatchObject({ chat_id: "cvendor00001", profile: "clientA" }); // the Mac checks the profile
    const dash = await (await fetchManual("/dashboard", { headers: { cookie } })).text();
    expect(dash).toContain("allow_chat");
    expect(dash).toContain("In the app");
  });

  it("a connection without it has no allow_chat, can't call it, and only gets the link", async () => {
    const { cookie, conn } = await askingMac("linkonly@example.com");
    const t = await oauthToken(cookie);
    const tools = (await mcp(t.access_token, "tools/list")).body?.result?.tools as typeof REMOTE_TOOLS;
    expect(tools.map((x) => x.name)).not.toContain("allow_chat");
    const r = await callTool(t.access_token, "allow_chat", { chat_id: "cvendor00001" });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toContain("can't approve chats itself");
    expect(conn.allows).toHaveLength(0);
    expect((await callTool(t.access_token, "read_chat", { chat: "Vendor" })).text).not.toContain("allow_chat");
    expect((await (await fetchManual("/dashboard", { headers: { cookie } })).text())).toContain("Link only");
  });
});

// ---------- T5.2 Durable Object: registry, WebSocket, routing, timeout, offline
describe("relay Durable Object (T5.2)", () => {
  it("pairs a device with a code; only the right token can connect", async () => {
    const cookie = await login("pair@example.com");
    const d = await pairDevice(cookie, "Office Mac");
    expect(d.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(d.before).toBe("pending");
    expect(d.after).toBe("paired");
    expect(d.page).toContain("Paired");
    expect((await connectDevice(d.token, () => null)).status).toBe(101);
    expect((await connectDevice(`${d.deviceId}.wrongsecret`, () => null)).status).toBe(401);
    expect((await connectDevice("ffffffffffffffff.x", () => null)).status).toBe(401);
    const reuse = await (await dashPost(cookie, "/dashboard/pair", { code: d.code })).text();
    expect(reuse).toContain("wrong or expired");
  });

  it("routes a call to the device and back; offline, remote-off and timeout give clear errors", async () => {
    const cookie = await login("relay@example.com");
    const dev = await onlineDevice(cookie, "Studio Mac");
    const t = await oauthToken(cookie);
    const r = await callTool(t.access_token, "list_chats", { query: "x" });
    expect(r).toMatchObject({ isError: false, text: "answer from Studio Mac: list_chats" });
    expect(dev.calls[0]).toMatchObject({ type: "call", tool: "list_chats", args: { query: "x" }, profile: null });

    await enableRemote(cookie, dev.deviceId, false);
    expect((await callTool(t.access_token, "list_chats")).text).toContain('Remote access is turned off for "Studio Mac"');
    await enableRemote(cookie, dev.deviceId, true);

    dev.ws!.close();
    await new Promise((res) => setTimeout(res, 50));
    const off = await callTool(t.access_token, "list_chats");
    expect(off.isError).toBe(true);
    expect(off.text).toContain('Device "Studio Mac" is offline');

    const silent = await pairDevice(cookie, "Silent Mac");
    await enableRemote(cookie, silent.deviceId);
    const s = await connectDevice(silent.token, () => null);
    sockets.push(s.ws!);
    const slow = await callTool(t.access_token, "list_chats", { device: "Silent Mac" });
    expect(slow.text).toContain('Device "Silent Mac" did not answer within 1 seconds');
  });

  it("a Mac that reconnects is reached on its new connection, not the closed one", async () => {
    const cookie = await login("reconnect@example.com");
    const dev = await onlineDevice(cookie, "Laptop", () => "old connection");
    // The connector restarts: a new socket arrives while the old one is still closing (its process died).
    const fresh = await connectDevice(dev.token, () => ({ text: "new connection" }));
    sockets.push(fresh.ws!);
    const t = await oauthToken(cookie);
    const r = await callTool(t.access_token, "list_chats");
    expect(r).toMatchObject({ isError: false, text: "new connection" });
    expect(dev.calls).toHaveLength(0);
  });

  it("skips a connection the hub closed but a dead Mac never confirmed", async () => {
    const cookie = await login("stale@example.com");
    const dev = await onlineDevice(cookie, "Laptop", () => "old connection");
    const stub = env.USER_HUB.get(env.USER_HUB.idFromName("dev-stale@example.com"));
    const hash = await sha256hex(dev.token);
    const out = await runInDurableObject(stub, async (hub, state) => {
      // Same tick: the hub closes the old socket and accepts the new one; the old close is not confirmed yet.
      const res = await hub.fetch(new Request(`${BASE}/`, { headers: { upgrade: "websocket", "x-device-id": dev.deviceId, "x-token-hash": hash } }));
      const ws = res.webSocket!;
      ws.accept();
      ws.addEventListener("message", (e) => {
        const m = JSON.parse(String(e.data)) as { id: string };
        ws.send(JSON.stringify({ type: "result", id: m.id, isError: false, text: "new connection", meta: { chat_ids: [], count: 0, accounts: [] } }));
      });
      const listed = state.getWebSockets(dev.deviceId).length;
      const props = { userId: "dev-stale@example.com", devices: "all" as const, profile: null, clientName: "t" };
      const answer = await hub.call(props, "c-stale", "list_chats", {});
      ws.close();
      return { listed, answer };
    });
    expect(out.listed).toBe(2); // the closing one is still listed: this is the case from the real Mac
    expect(out.answer).toMatchObject({ isError: false, text: "new connection" });
  });
});

// ---------- T5.4 remote MCP endpoint: device param, list_devices, grant scopes
describe("remote MCP endpoint (T5.4)", () => {
  it("list_devices, device param, fan-out, grant device scope and profile", async () => {
    const cookie = await login("scope@example.com");
    const a = await onlineDevice(cookie, "Mac A");
    const b = await onlineDevice(cookie, "Mac B");
    const all = await oauthToken(cookie);
    const devices = await callTool(all.access_token, "list_devices");
    expect(devices.text).toContain("Mac A");
    expect(devices.text).toContain("online");
    expect(devices.text).toContain("Personal (unknown, ok)");
    const both = await callTool(all.access_token, "recent_activity");
    expect(both.text).toContain("## Device: Mac A");
    expect(both.text).toContain("## Device: Mac B");
    expect((await callTool(all.access_token, "read_chat", { chat: "x", device: "mac b" })).text).toBe("answer from Mac B: read_chat");
    expect(b.calls.at(-1)!.args).toEqual({ chat: "x" }); // device param is not forwarded

    const onlyA = await oauthToken(cookie, { devices: [a.deviceId], profile: "clientA" });
    const r = await callTool(onlyA.access_token, "list_chats");
    expect(r.text).toBe("answer from Mac A: list_chats");
    expect(a.calls.at(-1)!.profile).toBe("clientA");
    const outOfScope = await callTool(onlyA.access_token, "list_chats", { device: b.deviceId });
    expect(outOfScope.isError).toBe(true);
    expect(outOfScope.text).toContain("not in this connection's scope");
    expect((await callTool(onlyA.access_token, "list_devices")).text).not.toContain("Mac B");
    expect((await callTool(onlyA.access_token, "send_message", { text: "hi" })).text).toContain("Unknown tool");
  });

  it("rate limit per connection", async () => {
    const cookie = await login("rate@example.com");
    await onlineDevice(cookie, "Busy Mac");
    const t = await oauthToken(cookie);
    let last = "";
    for (let i = 0; i < 31; i++) last = (await callTool(t.access_token, "list_devices")).text;
    expect(last).toContain("Too many requests");
  });
});

// ---------- T5.5 dashboard
describe("dashboard (T5.5)", () => {
  it("needs login; shows devices, connections, activity, settings; escapes device names", async () => {
    const anon = await fetchManual("/dashboard");
    expect(anon.status).toBe(302);
    const cookie = await login("dash@example.com");
    await onlineDevice(cookie, "<script>alert(1)</script>");
    const t = await oauthToken(cookie, { clientName: "Dash Client" });
    await callTool(t.access_token, "read_chat", { chat: "x" });
    const html = await (await fetchManual("/dashboard", { headers: { cookie } })).text();
    for (const s of ["Pair a Mac", "Devices", "Connections", "Activity", "Settings", "Dash Client", "read_chat", "cabc123", "Delete account"]) expect(html).toContain(s);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect((await fetchManual("/privacy")).status).toBe(200);
    expect(await (await fetchManual("/privacy")).text()).toContain("never stored or logged");
    const forged = await fetchManual("/dashboard/delete-account", { method: "POST", headers: { cookie, origin: "https://evil.example" }, body: new URLSearchParams({ confirm: "yes" }) });
    expect(forged.status).toBe(403);
  });

  it("delete account removes all server data and revokes tokens", async () => {
    const cookie = await login("delete@example.com");
    const d = await onlineDevice(cookie, "Old Mac");
    const t = await oauthToken(cookie);
    const res = await dashPost(cookie, "/dashboard/delete-account", { confirm: "yes" });
    expect(res.headers.get("location")).toBe("/?deleted=1");
    expect(await env.DATA.get(`device:${d.deviceId}`)).toBeNull();
    expect((await mcp(t.access_token, "tools/list")).status).toBe(401);
    const stub = env.USER_HUB.get(env.USER_HUB.idFromName("dev-delete@example.com"));
    const left = await runInDurableObject(stub, async (_i, state) => [...(await state.storage.list()).keys()]);
    expect(left).toEqual([]);
  });
});

// ---------- T5.6 no content stored or logged (security test #10)
describe("no content on the server (T5.6)", () => {
  it("a relay round trip leaves no message text in KV, Durable Object storage or logs", async () => {
    const logs: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
        logs.push(a.map(String).join(" "));
      });
    const cookie = await login("content@example.com");
    await onlineDevice(cookie, "Private Mac", () => SECRET);
    const t = await oauthToken(cookie);
    const r = await callTool(t.access_token, "search_messages", { query: QUERY_SECRET });
    expect(r.text).toBe(SECRET); // it did pass through
    const dump: string[] = [];
    for (const ns of [env.DATA, env.OAUTH_KV]) {
      for (const k of (await ns.list()).keys) dump.push(k.name, String(await ns.get(k.name)));
    }
    const stub = env.USER_HUB.get(env.USER_HUB.idFromName("dev-content@example.com"));
    dump.push(await runInDurableObject(stub, async (_i, state) => JSON.stringify([...(await state.storage.list()).entries()])));
    const everything = dump.join("\n") + logs.join("\n");
    expect(everything).not.toContain("SECRET-CONTENT-7c1f");
    expect(everything).not.toContain(QUERY_SECRET);
    expect(everything).toContain("search_messages"); // the activity log is there, as metadata
    vi.restoreAllMocks();
  });
});

// ---------- T5.7 two-user isolation and revocation (security tests #9 and #11)
describe("isolation and revocation (T5.7)", () => {
  it("user B's grant can't reach user A's device", async () => {
    const alice = await login("alice@example.com");
    const a = await onlineDevice(alice, "Alice Mac");
    const bob = await login("bob@example.com");
    await onlineDevice(bob, "Bob Mac");
    const bt = await oauthToken(bob);
    const byId = await callTool(bt.access_token, "read_chat", { chat: "x", device: a.deviceId });
    expect(byId.isError).toBe(true);
    expect(byId.text).not.toContain("Alice");
    expect((await callTool(bt.access_token, "list_devices")).text).not.toContain("Alice Mac");
    expect((await callTool(bt.access_token, "list_chats")).text).toBe("answer from Bob Mac: list_chats");
    expect(a.calls).toHaveLength(0);
    // Bob can't steer Alice's device from his dashboard either
    await dashPost(bob, `/dashboard/device/${a.deviceId}/remove`);
    expect(await env.DATA.get(`device:${a.deviceId}`)).not.toBeNull();
  });

  it("a revoked grant gets 401", async () => {
    const cookie = await login("revoke@example.com");
    await onlineDevice(cookie, "Mac");
    const t = await oauthToken(cookie, { clientName: "Revoke Me" });
    expect((await mcp(t.access_token, "tools/list")).status).toBe(200);
    const grants = await env.OAUTH_PROVIDER?.listUserGrants?.("dev-revoke@example.com");
    const html = await (await fetchManual("/dashboard", { headers: { cookie } })).text();
    const grantId = grants?.items[0]?.id ?? /\/dashboard\/grant\/([^/]+)\/revoke/.exec(html)![1]!;
    await dashPost(cookie, `/dashboard/grant/${grantId}/revoke`);
    expect((await mcp(t.access_token, "tools/list")).status).toBe(401);
  });
});
