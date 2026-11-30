// Everything that is not /mcp: login, dashboard, OAuth consent, device pairing, device WebSocket.
import { RELAY_PATH } from "../../src/protocol";
import type { GrantProps } from "./hub";
import { cookies, esc, hashPassword, isLocalhost, overLimit, pairingCode, sha256, sign, unsign, verifyPassword } from "./util";

const SESSION = "cl_s";
const STATE = "cl_state";
const SESSION_TTL_S = 7 * 24 * 3600;
const PROFILE_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Stub login: only with ENV=dev AND on localhost, so it can't be turned on in production by a stray variable. */
export const devLoginAllowed = (env: Env, url: URL) => env.ENV === "dev" && isLocalhost(url);

const hub = (env: Env, userId: string) => env.USER_HUB.get(env.USER_HUB.idFromName(userId));

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ChatLens</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#222}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #ddd;padding:.4rem;text-align:left;vertical-align:top}button{cursor:pointer}.note{background:#f4f4f4;padding:.6rem 1rem}
code{background:#f4f4f4;padding:0 .2rem}h2{margin-top:2rem}</style></head>
<body><header><a href="/">ChatLens</a> · <a href="/dashboard">Dashboard</a> · <a href="/privacy">Privacy</a></header><h1>${esc(title)}</h1>${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; form-action 'self' https:", ...headers } },
  );
}

const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });

function cookie(name: string, value: string, url: URL, maxAge: number) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${url.protocol === "https:" ? "; Secure" : ""}`;
}

async function sessionUser(req: Request, env: Env): Promise<string | null> {
  const raw = cookies(req)[SESSION];
  const v = raw ? await unsign(env.SESSION_SECRET, raw) : null;
  if (!v) return null;
  const [userId, exp] = v.split("|");
  return userId && Number(exp) > Date.now() / 1000 ? userId : null;
}

async function startSession(userId: string, url: URL, env: Env, next: string) {
  const v = await sign(env.SESSION_SECRET, `${userId}|${Math.floor(Date.now() / 1000) + SESSION_TTL_S}`);
  return redirect(safeNext(next), { "set-cookie": cookie(SESSION, v, url, SESSION_TTL_S) });
}

/** Only same-site relative paths. */
const safeNext = (n: string | null | undefined) => (n?.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/dashboard");

const csrfFor = (env: Env, userId: string) => sign(env.SESSION_SECRET, `csrf|${userId}`);
async function checkForm(req: Request, env: Env, userId: string, form: FormData) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return false;
  return (await unsign(env.SESSION_SECRET, String(form.get("csrf") ?? ""))) === `csrf|${userId}`;
}

// ---------- login: email + password (works with no outside setup); Google when GOOGLE_CLIENT_ID is set
const EMAIL_RE = /^[^\s|@]{1,64}@[^\s|@]{1,190}\.[^\s|@]{2,}$/;
const MIN_PASSWORD = 10;
// Checked when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

function passwordForm(kind: "login" | "signup", next: string, error = "") {
  const other = kind === "login" ? "signup" : "login";
  return page(
    kind === "login" ? "Sign in" : "Create your account",
    `${error ? `<p class="note">${esc(error)}</p>` : ""}
<form method="post" action="/${kind}"><input type="hidden" name="next" value="${esc(next)}">
<p><label>Email<br><input name="email" type="email" required autocomplete="email" maxlength="254"></label></p>
<p><label>Password${kind === "signup" ? ` (at least ${MIN_PASSWORD} characters)` : ""}<br>
<input name="password" type="password" required minlength="${kind === "signup" ? MIN_PASSWORD : 1}" autocomplete="${kind === "signup" ? "new-password" : "current-password"}"></label></p>
<p><button>${kind === "login" ? "Sign in" : "Create account"}</button></p></form>
<p><a href="/${other}?next=${encodeURIComponent(next)}">${kind === "login" ? "New here? Create an account" : "Already have an account? Sign in"}</a></p>`,
    error ? 400 : 200,
  );
}

async function passwordPost(req: Request, env: Env, url: URL, kind: "login" | "signup") {
  const origin = req.headers.get("origin");
  if (origin && origin !== url.origin) return page("Error", "<p>Wrong origin.</p>", 403);
  const form = await req.formData();
  const next = safeNext(String(form.get("next") ?? ""));
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  if (!EMAIL_RE.test(email)) return passwordForm(kind, next, "Enter a valid email address.");
  if (kind === "signup") {
    if (await overLimit(env.DATA, `signup:${ip}`, 10, 3600)) return passwordForm(kind, next, "Too many new accounts from here. Try again in an hour.");
    if (password.length < MIN_PASSWORD) return passwordForm(kind, next, `Use at least ${MIN_PASSWORD} characters.`);
    if (await env.DATA.get(`email:${email}`)) return passwordForm(kind, next, "An account with this email exists. Sign in instead.");
    const userId = `e-${[...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    await env.DATA.put(`email:${email}`, JSON.stringify({ userId, hash: await hashPassword(password) }));
    await env.DATA.put(`user:${userId}`, JSON.stringify({ id: userId, email, created_at: Date.now() }));
    return startSession(userId, url, env, next);
  }
  if (await overLimit(env.DATA, `login:${email}`, 10)) return passwordForm(kind, next, "Too many tries. Wait 15 minutes and try again.");
  const raw = await env.DATA.get(`email:${email}`);
  const rec = raw ? (JSON.parse(raw) as { userId: string; hash: string }) : null;
  const ok = await verifyPassword(password, rec?.hash ?? DUMMY_HASH);
  if (!rec || !ok) return passwordForm(kind, next, "Wrong email or password.");
  await env.DATA.delete(`rl:login:${email}`);
  return startSession(rec.userId, url, env, next);
}

async function login(env: Env, url: URL) {
  const next = safeNext(url.searchParams.get("next"));
  const parts: string[] = [];
  if (env.GOOGLE_CLIENT_ID) parts.push(`<p><a href="/login/google?next=${encodeURIComponent(next)}"><button>Sign in with Google</button></a></p>`);
  if (devLoginAllowed(env, url))
    parts.push(`<form method="post" action="/login/dev"><p class="note">Development login (localhost only).</p>
<input type="hidden" name="next" value="${esc(next)}"><input name="email" type="email" required placeholder="you@example.com"> <button>Sign in (dev)</button></form>`);
  if (parts.length) return page("Sign in", `${parts.join("")}<p><a href="/login/email?next=${encodeURIComponent(next)}">Sign in with email and password</a></p>`);
  return passwordForm("login", next);
}

async function googleStart(env: Env, url: URL) {
  if (!env.GOOGLE_CLIENT_ID) return page("Sign in", "<p>Google sign-in is not configured.</p>", 404);
  const nonce = crypto.randomUUID();
  const state = await sign(env.SESSION_SECRET, `${nonce}|${safeNext(url.searchParams.get("next"))}`);
  const g = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  g.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  }).toString();
  return redirect(g.toString(), { "set-cookie": cookie(STATE, nonce, url, 600) });
}

async function googleCallback(req: Request, env: Env, url: URL) {
  const state = await unsign(env.SESSION_SECRET, url.searchParams.get("state") ?? "");
  const [nonce, next] = (state ?? "").split("|");
  if (!state || !nonce || nonce !== cookies(req)[STATE]) return page("Sign in failed", "<p>The sign-in link expired. Try again.</p>", 400);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: url.searchParams.get("code") ?? "",
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: `${url.origin}/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!r.ok) return page("Sign in failed", "<p>Google did not accept the sign-in. Try again.</p>", 400);
  const { id_token } = (await r.json()) as { id_token?: string };
  // The ID token came straight from Google's token endpoint over TLS, so its signature check is optional (OIDC Core 3.1.3.7).
  const claims = JSON.parse(atob((id_token ?? "..").split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
  const issOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!issOk || claims.aud !== env.GOOGLE_CLIENT_ID || claims.email_verified !== true || !claims.sub)
    return page("Sign in failed", "<p>Google account could not be verified.</p>", 400);
  const userId = `g-${claims.sub}`; // the OAuth library forbids ":" in user ids
  await env.DATA.put(`user:${userId}`, JSON.stringify({ id: userId, email: claims.email, created_at: Date.now() }));
  return startSession(userId, url, env, next ?? "/dashboard");
}

// ---------- dashboard
const when = (ms: number | null | undefined) => (ms ? `${new Date(ms).toISOString().replace("T", " ").slice(0, 16)} UTC` : "never");

async function dashboard(env: Env, userId: string, notice = "") {
  const csrf = await csrfFor(env, userId);
  const h = hub(env, userId);
  const [devices, activity, grants] = await Promise.all([h.listDevices(), h.activity(), env.OAUTH_PROVIDER.listUserGrants(userId)]);
  const hidden = `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
  const lastUsed = (client: string) => activity.filter((a) => a.client === client).at(-1)?.ts;
  const devRows = devices
    .map(
      (d) => `<tr><td>${esc(d.name)}<br><small><code>${esc(d.id)}</code></small></td><td>${d.online ? "online" : "offline"}</td><td>${when(d.lastSeen)}</td>
<td>${d.accounts.map((a) => `${esc(a.label)} (${esc(a.type === "business" ? "business" : a.type === "unknown" ? "personal or business" : a.type)})`).join("<br>") || "-"}</td>
<td><form method="post" action="/dashboard/device/${esc(d.id)}/remote">${hidden}<input type="hidden" name="on" value="${d.remoteEnabled ? "0" : "1"}">
remote ${d.remoteEnabled ? "on" : "off"} <button>${d.remoteEnabled ? "Turn off" : "Turn on"}</button></form>
<form method="post" action="/dashboard/device/${esc(d.id)}/remove">${hidden}<button>Remove</button></form></td></tr>`,
    )
    .join("");
  const grantRows = (
    await Promise.all(
      grants.items.map(async (g) => {
        const m = (g.metadata ?? {}) as { clientName?: string; devices?: GrantProps["devices"]; profile?: string | null };
        const name = m.clientName ?? (await env.OAUTH_PROVIDER.lookupClient(g.clientId))?.clientName ?? g.clientId;
        const devs = m.devices === "all" ? "all devices" : (m.devices ?? []).map((id) => devices.find((d) => d.id === id)?.name ?? id).join(", ");
        return `<tr><td>${esc(name)}</td><td>${esc(devs)}</td><td>${esc(m.profile ?? "all allowed chats")}</td><td>${when(g.createdAt * 1000)}</td><td>${when(lastUsed(name))}</td>
<td><form method="post" action="/dashboard/grant/${esc(g.id)}/revoke">${hidden}<button>Revoke</button></form></td></tr>`;
      }),
    )
  ).join("");
  const actRows = activity
    .slice(-50)
    .reverse()
    .map(
      (a) =>
        `<tr><td>${when(a.ts)}</td><td>${esc(a.client)}</td><td>${esc(a.tool)}</td><td>${esc(a.device)}</td><td>${esc(a.accounts.join(", "))}</td><td><small>${esc(a.chat_ids.join(", "))}</small></td><td>${a.count}${a.ok ? "" : " (refused)"}</td></tr>`,
    )
    .join("");
  return page(
    "Dashboard",
    `${notice ? `<p class="note">${esc(notice)}</p>` : ""}
<h2>Pair a Mac</h2><p>On the Mac run <code>chatlens remote pair</code>, then enter the 8-character code here.</p>
<form method="post" action="/dashboard/pair">${hidden}<input name="code" required maxlength="12" placeholder="ABCD2345"> <button>Pair</button></form>
<h2>Devices</h2><p>Remote access needs two switches: <code>chatlens remote enable</code> on the Mac, and "Turn on" here.</p>
<table><tr><th>Mac</th><th>Status</th><th>Last seen</th><th>WhatsApp accounts</th><th>Remote</th></tr>${devRows || '<tr><td colspan="5">No Macs paired yet.</td></tr>'}</table>
<h2>Connections</h2><table><tr><th>App</th><th>Devices</th><th>Profile</th><th>Connected</th><th>Last used</th><th></th></tr>${grantRows || '<tr><td colspan="6">No apps connected.</td></tr>'}</table>
<h2>Activity</h2><p>What was read, never the content.</p>
<table><tr><th>Time</th><th>App</th><th>Tool</th><th>Mac</th><th>Accounts</th><th>Chat ids</th><th>Messages</th></tr>${actRows || '<tr><td colspan="7">Nothing yet.</td></tr>'}</table>
<h2>Settings</h2><form method="post" action="/dashboard/delete-account">${hidden}
<label><input type="checkbox" name="confirm" value="yes" required> Delete my ChatLens account and all server data (devices, connections, activity).</label> <button>Delete account</button></form>
<p><a href="/logout">Sign out</a></p>`,
  );
}

async function dashboardPost(req: Request, env: Env, url: URL, userId: string) {
  const form = await req.formData();
  if (!(await checkForm(req, env, userId, form))) return page("Error", "<p>Form expired. Go back and try again.</p>", 403);
  const h = hub(env, userId);
  const p = url.pathname;
  if (p === "/dashboard/pair") {
    const code = String(form.get("code") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const raw = code && (await env.DATA.get(`pair:${code}`));
    const pending = raw ? (JSON.parse(raw) as { device_id: string; name: string; token_hash: string; userId?: string }) : null;
    if (!pending || pending.userId) return dashboard(env, userId, "That code is wrong or expired. Run chatlens remote pair again.");
    const owner = await env.DATA.get(`device:${pending.device_id}`);
    if (owner && JSON.parse(owner).userId !== userId) return dashboard(env, userId, "That device id is already used. Run chatlens remote pair again.");
    await h.registerDevice({ id: pending.device_id, name: pending.name, tokenHash: pending.token_hash });
    await env.DATA.put(`device:${pending.device_id}`, JSON.stringify({ userId }));
    await env.DATA.put(`pair:${code}`, JSON.stringify({ ...pending, userId }), { expirationTtl: 600 });
    return dashboard(env, userId, `Paired "${pending.name}". Remote stays off until you turn it on here and run chatlens remote enable on the Mac.`);
  }
  const dev = /^\/dashboard\/device\/([a-f0-9]{16,32})\/(remote|remove)$/.exec(p);
  if (dev) {
    const mine = (await h.listDevices()).some((d) => d.id === dev[1]);
    if (!mine) return dashboard(env, userId, "Unknown device.");
    if (dev[2] === "remote") await h.setRemote(dev[1]!, form.get("on") === "1");
    else {
      await h.removeDevice(dev[1]!);
      await env.DATA.delete(`device:${dev[1]}`);
    }
    return redirect("/dashboard");
  }
  const grant = /^\/dashboard\/grant\/([^/]+)\/revoke$/.exec(p);
  if (grant) {
    await env.OAUTH_PROVIDER.revokeGrant(grant[1]!, userId);
    return dashboard(env, userId, "Connection revoked. That app can no longer read anything.");
  }
  if (p === "/dashboard/delete-account" && form.get("confirm") === "yes") {
    for (const g of (await env.OAUTH_PROVIDER.listUserGrants(userId)).items) await env.OAUTH_PROVIDER.revokeGrant(g.id, userId);
    for (const d of await h.listDevices()) await env.DATA.delete(`device:${d.id}`);
    await h.deleteAll();
    const user = await env.DATA.get(`user:${userId}`);
    if (user) await env.DATA.delete(`email:${(JSON.parse(user) as { email: string }).email}`);
    await env.DATA.delete(`user:${userId}`);
    return redirect("/?deleted=1", { "set-cookie": cookie(SESSION, "", url, 0) });
  }
  return page("Not found", "", 404);
}

// ---------- OAuth consent
async function authorize(req: Request, env: Env, url: URL, userId: string | null) {
  if (!userId) return redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  const oauthQuery = req.method === "POST" ? null : url.search;
  if (req.method === "GET") {
    let ar: Awaited<ReturnType<Env["OAUTH_PROVIDER"]["parseAuthRequest"]>>;
    try {
      ar = await env.OAUTH_PROVIDER.parseAuthRequest(req);
    } catch {
      return page("Can't connect", "<p>This connection request is not valid.</p>", 400);
    }
    const client = await env.OAUTH_PROVIDER.lookupClient(ar.clientId);
    const devices = await hub(env, userId).listDevices();
    const csrf = await csrfFor(env, userId);
    return page(
      "Allow access?",
      `<p><b>${esc(client?.clientName ?? "An app")}</b> wants to <b>read</b> WhatsApp chats through ChatLens.</p>
<p class="note">Read-only: it can't send, edit or delete anything. It only sees chats you allowed on your Mac (and only the profile you pick).
Whatever it reads goes to that app's company.</p>
<form method="post" action="/authorize"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="oauth_query" value="${esc(oauthQuery)}">
<h2>Which Macs?</h2>
<label><input type="checkbox" name="all_devices" value="1"> All my Macs, including ones I pair later</label><br>
${devices.map((d) => `<label><input type="checkbox" name="device" value="${esc(d.id)}" checked> ${esc(d.name)}</label><br>`).join("") || "<p>No Macs paired yet.</p>"}
<h2>Which chats?</h2><label>Profile (optional, for example one client's chats): <input name="profile" maxlength="40" pattern="[A-Za-z0-9_-]{1,40}"></label>
<p><small>Empty = every chat you allowed on the Mac. A profile must exist on the Mac (chatlens profile create).</small></p>
<p><button name="action" value="allow">Allow read-only access</button> <button name="action" value="deny">Deny</button></p></form>`,
    );
  }
  const form = await req.formData();
  if (!(await checkForm(req, env, userId, form))) return page("Error", "<p>Form expired. Start again from the app.</p>", 403);
  let ar: Awaited<ReturnType<Env["OAUTH_PROVIDER"]["parseAuthRequest"]>>;
  try {
    ar = await env.OAUTH_PROVIDER.parseAuthRequest(new Request(`${url.origin}/authorize${String(form.get("oauth_query") ?? "")}`));
  } catch {
    return page("Can't connect", "<p>This connection request is not valid.</p>", 400);
  }
  if (form.get("action") !== "allow") {
    const to = new URL(ar.redirectUri);
    to.searchParams.set("error", "access_denied");
    if (ar.state) to.searchParams.set("state", ar.state);
    return redirect(to.toString());
  }
  const mine = (await hub(env, userId).listDevices()).map((d) => d.id);
  const devices: GrantProps["devices"] = form.get("all_devices") ? "all" : form.getAll("device").map(String).filter((id) => mine.includes(id));
  const p = String(form.get("profile") ?? "").trim();
  if (p && !PROFILE_RE.test(p)) return page("Error", "<p>Profile names use letters, digits, - and _.</p>", 400);
  const client = await env.OAUTH_PROVIDER.lookupClient(ar.clientId);
  const clientName = client?.clientName ?? "Unknown app";
  const props: GrantProps = { userId, devices, profile: p || null, clientName };
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: ar,
    userId,
    metadata: { clientName, devices, profile: props.profile },
    scope: ["chatlens:read"],
    props,
  });
  return redirect(redirectTo);
}

// ---------- ask mode: the owner approves one chat for one app
async function approvePage(req: Request, env: Env, url: URL, userId: string | null, id: string) {
  if (!userId) return redirect(`/login?next=${encodeURIComponent(url.pathname)}`);
  const h = hub(env, userId);
  const a = await h.getApproval(id);
  if (!a) return page("Approval", "<p>This approval link expired or was already used. Ask the app again to get a new one.</p>", 404);
  if (req.method === "POST") {
    const form = await req.formData();
    if (!(await checkForm(req, env, userId, form))) return page("Error", "<p>Form expired. Open the link again.</p>", 403);
    const r = await h.decideApproval(id, form.get("action") === "allow");
    return page(r.isError ? "Not allowed" : "Done", `<p>${esc(r.text)}</p>${r.isError ? "" : `<p>Go back to ${esc(a.client)} and ask again.</p>`}`, r.isError ? 409 : 200);
  }
  return page(
    "Allow this chat?",
    `<p><b>${esc(a.client)}</b> wants to read the WhatsApp chat <b>${esc(a.chatName)}</b> on <b>${esc(a.deviceName)}</b>.</p>
<p class="note">If you allow it, apps connected to ChatLens can read every message in this chat (read-only) until you remove it on the Mac with <code>chatlens deny</code>. Whatever they read goes to that app's company.</p>
<form method="post"><input type="hidden" name="csrf" value="${esc(await csrfFor(env, userId))}">
<p><button name="action" value="allow">Allow</button> <button name="action" value="deny">Don't allow</button></p></form>`,
  );
}

// ---------- device pairing + relay
async function pairStart(req: Request, env: Env, url: URL) {
  let b: { device_id?: string; name?: string; token_hash?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  if (!/^[a-f0-9]{16,32}$/.test(b.device_id ?? "") || !/^[a-f0-9]{64}$/.test(b.token_hash ?? "") || !b.name || b.name.length > 60)
    return Response.json({ error: "device_id, name and token_hash are required" }, { status: 400 });
  // shortcut: no per-IP rate limit here; add a Cloudflare rate-limiting rule on /api/pair/* when deploying.
  const code = pairingCode();
  await env.DATA.put(`pair:${code}`, JSON.stringify({ device_id: b.device_id, name: b.name, token_hash: b.token_hash }), { expirationTtl: 600 });
  return Response.json({ code, dashboard_url: `${url.origin}/dashboard`, expires_in: 600 });
}

async function pairStatus(env: Env, url: URL) {
  const code = (url.searchParams.get("code") ?? "").toUpperCase();
  const raw = await env.DATA.get(`pair:${code}`);
  if (!raw) return Response.json({ status: "expired" });
  const p = JSON.parse(raw) as { device_id: string; userId?: string };
  if (p.device_id !== url.searchParams.get("device_id")) return Response.json({ status: "expired" });
  if (!p.userId) return Response.json({ status: "pending" });
  await env.DATA.delete(`pair:${code}`);
  return Response.json({ status: "paired" });
}

async function deviceConnect(req: Request, env: Env) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const deviceId = token.split(".")[0] ?? "";
  const owner = /^[a-f0-9]{16,32}$/.test(deviceId) ? await env.DATA.get(`device:${deviceId}`) : null;
  if (!owner) return new Response("unknown device", { status: 401 });
  const { userId } = JSON.parse(owner) as { userId: string };
  const headers = new Headers(req.headers);
  headers.set("x-device-id", deviceId);
  headers.set("x-token-hash", await sha256(token));
  headers.delete("authorization");
  return hub(env, userId).fetch(new Request(req.url, { headers }));
}

const PRIVACY = `<p>ChatLens Cloud is optional. You turn it on per Mac, and it stays off until you allow it both on the Mac and here.</p>
<ul><li>Your Mac reads your WhatsApp chats locally. Only chats you allowed are ever readable.</li>
<li>When an app you connected asks a question, the request goes to your Mac and the answer comes back through this server. The text exists here only in memory while it passes through. It is never stored or logged.</li>
<li>We store: your Google account id and email, your paired Macs (name, account labels, last seen), your app connections, and an activity list (time, app, tool, Mac, chat ids, message count). No message text.</li>
<li>Whatever an app reads goes to that app's company (for example Anthropic or OpenAI) under their terms.</li>
<li>Delete your account on the dashboard: all of the above is deleted at once.</li>
<li>Stop everything at once on the Mac: <code>chatlens pause</code>.</li></ul>`;

export const webHandler = {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === RELAY_PATH) return deviceConnect(req, env);
    if (p === "/api/pair/start" && req.method === "POST") return pairStart(req, env, url);
    if (p === "/api/pair/status") return pairStatus(env, url);
    if (p === "/privacy") return page("Privacy", PRIVACY);
    if (p === "/login" && req.method === "POST") return passwordPost(req, env, url, "login");
    if (p === "/login") return login(env, url);
    if (p === "/login/email") return passwordForm("login", safeNext(url.searchParams.get("next")));
    if (p === "/signup" && req.method === "POST") return passwordPost(req, env, url, "signup");
    if (p === "/signup") return passwordForm("signup", safeNext(url.searchParams.get("next")));
    if (p === "/login/google") return googleStart(env, url);
    if (p === "/auth/google/callback") return googleCallback(req, env, url);
    if (p === "/login/dev" && req.method === "POST") {
      if (!devLoginAllowed(env, url)) return page("Not found", "", 404);
      const form = await req.formData();
      const email = String(form.get("email") ?? "").trim().toLowerCase();
      if (!/^[^\s|@]+@[^\s|@]+$/.test(email)) return page("Sign in", "<p>Enter an email address.</p>", 400);
      return startSession(`dev-${email}`, url, env, String(form.get("next") ?? ""));
    }
    if (p === "/logout") return redirect("/", { "set-cookie": cookie(SESSION, "", url, 0) });
    const userId = await sessionUser(req, env);
    if (p === "/authorize") return authorize(req, env, url, userId);
    const appr = /^\/approve\/([a-f0-9]{32})$/.exec(p);
    if (appr) return approvePage(req, env, url, userId, appr[1]!);
    if (p === "/dashboard" || p.startsWith("/dashboard/")) {
      if (!userId) return redirect(`/login?next=${encodeURIComponent("/dashboard")}`);
      if (req.method === "POST") return dashboardPost(req, env, url, userId);
      return dashboard(env, userId);
    }
    if (p === "/")
      return page(
        "ChatLens Cloud",
        `${url.searchParams.get("deleted") ? '<p class="note">Your account and all its data were deleted.</p>' : ""}
<p>Read the WhatsApp chats you allow on your Mac from claude.ai, ChatGPT and other apps. Read-only. Off by default.</p>
<p><a href="/dashboard">${userId ? "Open dashboard" : "Sign in"}</a></p>`,
      );
    return page("Not found", "<p>Nothing here.</p>", 404);
  },
};
