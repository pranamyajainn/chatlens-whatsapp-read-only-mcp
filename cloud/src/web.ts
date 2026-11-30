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

const CSS = `
:root{--bg:#f6f7f9;--surface:#fff;--surface-2:#f1f3f5;--border:#e4e7eb;--text:#101828;--muted:#5d6878;--brand:#0f766e;--brand-hover:#0b5d57;
--brand-soft:#e7f5f3;--ok:#127a3a;--ok-soft:#e9f7ee;--err:#b42318;--err-soft:#fdeceb;--warn:#8a5a00;--warn-soft:#fff5e1;--ring:rgba(15,118,110,.28);
--shadow:0 1px 2px rgba(16,24,40,.04),0 6px 20px rgba(16,24,40,.06);--r:14px;--on-brand:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--surface:#151b23;--surface-2:#1d2530;--border:#2a3441;--text:#e8edf3;--muted:#98a4b3;
--brand:#2bb5a5;--brand-hover:#4fc9ba;--brand-soft:#123a36;--ok:#4cc77a;--ok-soft:#14301f;--err:#ff7b72;--err-soft:#3a1715;--warn:#e3b341;--warn-soft:#33270d;
--ring:rgba(43,181,165,.35);--shadow:0 1px 2px rgba(0,0,0,.3),0 8px 24px rgba(0,0,0,.25);--on-brand:#04211e}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 -apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--brand);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px}.narrow{max-width:480px}
.top{background:var(--surface);border-bottom:1px solid var(--border);position:sticky;top:0;z-index:5}
.top .wrap{display:flex;align-items:center;justify-content:space-between;height:60px}
.logo{display:flex;align-items:center;gap:10px;color:var(--text);font-weight:650;font-size:16px;letter-spacing:-.01em}.logo:hover{text-decoration:none}
.logo svg{width:28px;height:28px}nav{display:flex;gap:4px}
nav a{color:var(--muted);padding:6px 12px;border-radius:8px;font-weight:500}nav a:hover{background:var(--surface-2);color:var(--text);text-decoration:none}
main{padding:40px 0 56px}h1{font-size:28px;line-height:1.25;letter-spacing:-.02em;margin:0 0 6px;font-weight:700}
h2{font-size:17px;margin:0 0 4px;font-weight:650;letter-spacing:-.01em}.lead{color:var(--muted);margin:0 0 28px;font-size:16px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);box-shadow:var(--shadow);padding:24px;margin:0 0 20px}
.card>p:first-child{margin-top:0}.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:16px}
.card-head p{margin:2px 0 0;color:var(--muted);font-size:14px}
.muted{color:var(--muted)}small,.small{font-size:13px}.center{text-align:center}
code{font:13px/1.4 ui-monospace,"SF Mono",Menlo,monospace;background:var(--surface-2);border:1px solid var(--border);padding:1px 6px;border-radius:6px}
label{display:block;font-weight:550;font-size:14px}label .muted{font-weight:400}
input[type=email],input[type=password],input[type=text],input:not([type]){display:block;width:100%;margin-top:6px;padding:11px 13px;font:inherit;color:var(--text);
background:var(--surface);border:1px solid var(--border);border-radius:10px;outline:none;transition:border-color .15s,box-shadow .15s}
input:focus{border-color:var(--brand);box-shadow:0 0 0 4px var(--ring)}
.stack{display:grid;gap:16px}.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.row input{flex:1;min-width:180px;margin-top:0}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2)}
.check input{margin-top:4px;accent-color:var(--brand);width:16px;height:16px;flex:none}
button,.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:10px 18px;font:inherit;font-weight:600;font-size:14px;line-height:1.2;
color:var(--on-brand);background:var(--brand);border:1px solid var(--brand);border-radius:10px;cursor:pointer;text-decoration:none;transition:background .15s,border-color .15s,box-shadow .15s}
button:hover,.btn:hover{background:var(--brand-hover);border-color:var(--brand-hover);text-decoration:none}button:focus-visible,.btn:focus-visible{outline:none;box-shadow:0 0 0 4px var(--ring)}
.secondary{background:var(--surface);color:var(--text);border-color:var(--border)}.secondary:hover{background:var(--surface-2);border-color:var(--border)}
.danger{background:var(--surface);color:var(--err);border-color:var(--border)}.danger:hover{background:var(--err-soft);border-color:var(--err)}
.sm{padding:6px 12px;font-size:13px;border-radius:8px}.block{width:100%}.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
.note{padding:12px 16px;border-radius:10px;background:var(--brand-soft);border:1px solid transparent;margin:0 0 20px}
.note.ok{background:var(--ok-soft);color:var(--ok)}.note.err{background:var(--err-soft);color:var(--err)}.note.warn{background:var(--warn-soft);color:var(--warn)}
.table{overflow-x:auto;margin:0 -24px;padding:0 24px}table{border-collapse:collapse;width:100%;font-size:14px}
th{text-align:left;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);padding:10px 12px;border-bottom:1px solid var(--border);white-space:nowrap}
td{padding:14px 12px;border-bottom:1px solid var(--border);vertical-align:top}tr:last-child td{border-bottom:0}td form{display:inline}td .row{gap:6px}
.empty{color:var(--muted);text-align:center;padding:28px 12px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;background:var(--surface-2);color:var(--muted);white-space:nowrap}
.pill:before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}.pill.on{background:var(--ok-soft);color:var(--ok)}
.hero{padding:24px 0 8px}.hero h1{font-size:40px;max-width:640px}.hero .lead{max-width:600px;font-size:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin:32px 0}
.feature{padding:20px}.feature h2{font-size:15px}.feature p{margin:6px 0 0;color:var(--muted);font-size:14px}
.icon{width:36px;height:36px;border-radius:10px;background:var(--brand-soft);color:var(--brand);display:grid;place-items:center;margin-bottom:12px;font-size:18px}
.big{font-size:18px;font-weight:650;word-break:break-word}.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:16px 0;font-size:14px}.kv dt{color:var(--muted)}.kv dd{margin:0;font-weight:550}
.danger-zone{border-color:var(--err-soft)}ul.clean{padding-left:20px;margin:0}ul.clean li{margin:6px 0}
footer{color:var(--muted);font-size:13px;padding:0 0 40px}
@media (max-width:640px){main{padding:28px 0 40px}h1{font-size:24px}.hero h1{font-size:30px}.card{padding:18px}.table{margin:0 -18px;padding:0 18px}nav a{padding:6px 8px}}`;

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="var(--brand)"/><path d="M9 21.5V12a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-6.5L9 23.5z" fill="#fff" opacity=".95"/><circle cx="16" cy="14.5" r="2.6" fill="none" stroke="var(--brand)" stroke-width="1.6"/><path d="m18 16.5 1.8 1.8" stroke="var(--brand)" stroke-width="1.6" stroke-linecap="round"/></svg>`;

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}, opts: { narrow?: boolean; lead?: string; hideTitle?: boolean } = {}) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${esc(title)} · ChatLens</title><style>${CSS}</style></head>
<body><header class="top"><div class="wrap"><a class="logo" href="/">${LOGO}ChatLens</a><nav><a href="/dashboard">Dashboard</a><a href="/privacy">Privacy</a></nav></div></header>
<main class="wrap${opts.narrow ? " narrow" : ""}">${opts.hideTitle ? "" : `<h1>${esc(title)}</h1>${opts.lead ? `<p class="lead">${opts.lead}</p>` : '<div style="height:20px"></div>'}`}${body}</main>
<footer class="wrap${opts.narrow ? " narrow" : ""}">Read-only: ChatLens never sends, edits or deletes anything in WhatsApp.</footer></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; form-action 'self' https:", ...headers } },
  );
}

/** Short message pages (errors, expired links, done). */
const message = (title: string, text: string, status = 200, kind: "" | "ok" | "err" = "", extra = "") =>
  page(title, `<div class="card">${kind ? `<p class="note ${kind}">${text}</p>` : `<p>${text}</p>`}${extra}</div>`, status, {}, { narrow: true });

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
    `<div class="card">${error ? `<p class="note err">${esc(error)}</p>` : ""}
<form method="post" action="/${kind}" class="stack"><input type="hidden" name="next" value="${esc(next)}">
<label>Email<input name="email" type="email" required autocomplete="email" maxlength="254" placeholder="you@company.com"></label>
<label>Password${kind === "signup" ? ` <span class="muted">(at least ${MIN_PASSWORD} characters)</span>` : ""}
<input name="password" type="password" required minlength="${kind === "signup" ? MIN_PASSWORD : 1}" autocomplete="${kind === "signup" ? "new-password" : "current-password"}"></label>
<button class="block">${kind === "login" ? "Sign in" : "Create account"}</button></form></div>
<p class="center muted small">${kind === "login" ? "New here?" : "Already have an account?"} <a href="/${other}?next=${encodeURIComponent(next)}">${kind === "login" ? "Create an account" : "Sign in"}</a></p>`,
    error ? 400 : 200,
    {},
    { narrow: true, lead: kind === "login" ? "Welcome back. Sign in to manage your Macs and connected apps." : "Connect your Mac's WhatsApp to the AI apps you use. Read-only." },
  );
}

async function passwordPost(req: Request, env: Env, url: URL, kind: "login" | "signup") {
  const origin = req.headers.get("origin");
  if (origin && origin !== url.origin) return message("Error", "Wrong origin.", 403, "err");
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
  if (env.GOOGLE_CLIENT_ID) parts.push(`<a class="btn secondary block" href="/login/google?next=${encodeURIComponent(next)}">Sign in with Google</a>`);
  if (devLoginAllowed(env, url))
    parts.push(`<form method="post" action="/login/dev" class="stack"><p class="note warn">Development login (localhost only).</p>
<input type="hidden" name="next" value="${esc(next)}"><input name="email" type="email" required placeholder="you@example.com"><button class="block">Sign in (dev)</button></form>`);
  if (parts.length)
    return page("Sign in", `<div class="card stack">${parts.join("")}<a class="btn secondary block" href="/login/email?next=${encodeURIComponent(next)}">Sign in with email and password</a></div>`, 200, {}, { narrow: true });
  return passwordForm("login", next);
}

async function googleStart(env: Env, url: URL) {
  if (!env.GOOGLE_CLIENT_ID) return message("Sign in", "Google sign-in is not configured.", 404, "err");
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
  if (!state || !nonce || nonce !== cookies(req)[STATE]) return message("Sign in failed", "The sign-in link expired. Try again.", 400, "err");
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
  if (!r.ok) return message("Sign in failed", "Google did not accept the sign-in. Try again.", 400, "err");
  const { id_token } = (await r.json()) as { id_token?: string };
  // The ID token came straight from Google's token endpoint over TLS, so its signature check is optional (OIDC Core 3.1.3.7).
  const claims = JSON.parse(atob((id_token ?? "..").split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
  const issOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!issOk || claims.aud !== env.GOOGLE_CLIENT_ID || claims.email_verified !== true || !claims.sub)
    return message("Sign in failed", "Google account could not be verified.", 400, "err");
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
  const pill = (on: boolean, yes: string, no: string) => `<span class="pill${on ? " on" : ""}">${on ? yes : no}</span>`;
  const devRows = devices
    .map(
      (d) => `<tr><td><b>${esc(d.name)}</b><br><small class="muted"><code>${esc(d.id)}</code></small></td><td>${pill(d.online, "Online", "Offline")}</td>
<td class="muted">${when(d.lastSeen)}</td>
<td>${d.accounts.map((a) => `${esc(a.label)} <span class="muted small">(${esc(a.type === "business" ? "business" : a.type === "unknown" ? "personal or business" : a.type)})</span>`).join("<br>") || '<span class="muted">-</span>'}</td>
<td><div class="row">${pill(d.remoteEnabled, "Remote on", "Remote off")}
<form method="post" action="/dashboard/device/${esc(d.id)}/remote">${hidden}<input type="hidden" name="on" value="${d.remoteEnabled ? "0" : "1"}"><button class="sm ${d.remoteEnabled ? "secondary" : ""}">${d.remoteEnabled ? "Turn off" : "Turn on"}</button></form>
<form method="post" action="/dashboard/device/${esc(d.id)}/remove">${hidden}<button class="sm danger">Remove</button></form></div></td></tr>`,
    )
    .join("");
  const grantRows = (
    await Promise.all(
      grants.items.map(async (g) => {
        const m = (g.metadata ?? {}) as { clientName?: string; devices?: GrantProps["devices"]; profile?: string | null; approveInApp?: boolean };
        const name = m.clientName ?? (await env.OAUTH_PROVIDER.lookupClient(g.clientId))?.clientName ?? g.clientId;
        const devs = m.devices === "all" ? "All Macs" : (m.devices ?? []).map((id) => devices.find((d) => d.id === id)?.name ?? id).join(", ");
        return `<tr><td><b>${esc(name)}</b></td><td>${esc(devs)}</td><td>${esc(m.profile ?? "All allowed chats")}</td>
<td>${m.approveInApp === false ? '<span class="muted">Link only</span>' : "In the app"}</td><td class="muted">${when(g.createdAt * 1000)}</td><td class="muted">${when(lastUsed(name))}</td>
<td><form method="post" action="/dashboard/grant/${esc(g.id)}/revoke">${hidden}<button class="sm danger">Revoke</button></form></td></tr>`;
      }),
    )
  ).join("");
  const actRows = activity
    .slice(-50)
    .reverse()
    .map(
      (a) =>
        `<tr><td class="muted">${when(a.ts)}</td><td>${esc(a.client)}</td><td><code>${esc(a.tool)}</code></td><td>${esc(a.device)}</td><td class="muted small">${esc(a.accounts.join(", "))}</td><td class="small">${esc(a.chat_ids.join(", "))}</td><td>${a.count}${a.ok ? "" : ' <span class="pill">refused</span>'}</td></tr>`,
    )
    .join("");
  const table = (head: string[], rows: string, empty: string) =>
    `<div class="table"><table><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>${rows || `<tr><td colspan="${head.length}" class="empty">${empty}</td></tr>`}</table></div>`;
  return page(
    "Dashboard",
    `${notice ? `<p class="note">${esc(notice)}</p>` : ""}
<section class="card"><div class="card-head"><div><h2>Pair a Mac</h2><p>On the Mac run <code>chatlens remote pair</code>, then enter the 8-character code it shows.</p></div></div>
<form method="post" action="/dashboard/pair" class="row">${hidden}<input name="code" required maxlength="12" placeholder="ABCD-2345" autocomplete="off"><button>Pair</button></form></section>
<section class="card"><div class="card-head"><div><h2>Devices</h2><p>Remote access needs two switches: <code>chatlens remote enable</code> on the Mac, and "Turn on" here.</p></div></div>
${table(["Mac", "Status", "Last seen", "WhatsApp accounts", "Remote"], devRows, "No Macs paired yet.")}</section>
<section class="card"><div class="card-head"><div><h2>Connections</h2><p>Apps that can read through ChatLens. Revoke one and it loses access at once.</p></div></div>
${table(["App", "Macs", "Profile", "New chats approved", "Connected", "Last used", ""], grantRows, "No apps connected.")}</section>
<section class="card"><div class="card-head"><div><h2>Activity</h2><p>What was read and when. Never the content.</p></div></div>
${table(["Time", "App", "Tool", "Mac", "Accounts", "Chat ids", "Messages"], actRows, "Nothing yet.")}</section>
<section class="card danger-zone"><div class="card-head"><div><h2>Settings</h2><p>Deleting your account removes all server data at once: Macs, connections and activity.</p></div></div>
<form method="post" action="/dashboard/delete-account" class="stack">${hidden}
<label class="check"><input type="checkbox" name="confirm" value="yes" required> Yes, delete my ChatLens account and all its server data.</label>
<div class="row"><button class="danger">Delete account</button><a class="btn secondary" href="/logout">Sign out</a></div></form></section>`,
    200,
    {},
    { lead: "Your Macs, the apps connected to them, and what they read." },
  );
}

async function dashboardPost(req: Request, env: Env, url: URL, userId: string) {
  const form = await req.formData();
  if (!(await checkForm(req, env, userId, form))) return message("Error", "Form expired. Go back and try again.", 403, "err");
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
  return message("Not found", "Nothing here.", 404);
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
      return message("Can't connect", "This connection request is not valid.", 400, "err");
    }
    const client = await env.OAUTH_PROVIDER.lookupClient(ar.clientId);
    const devices = await hub(env, userId).listDevices();
    const csrf = await csrfFor(env, userId);
    const app = esc(client?.clientName ?? "An app");
    return page(
      "Allow access?",
      `<div class="card"><p class="big">${app} wants to <b>read</b> WhatsApp chats through ChatLens.</p>
<p class="note">Read-only: it can't send, edit or delete anything. It only sees chats you allowed on your Mac (and only the profile you pick).
Whatever it reads goes to that app's company.</p>
<form method="post" action="/authorize" class="stack"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="oauth_query" value="${esc(oauthQuery)}">
<div class="stack" style="gap:8px"><h2>Which Macs?</h2>
<label class="check"><input type="checkbox" name="all_devices" value="1"> All my Macs, including ones I pair later</label>
${devices.map((d) => `<label class="check"><input type="checkbox" name="device" value="${esc(d.id)}" checked> ${esc(d.name)}</label>`).join("") || '<p class="muted">No Macs paired yet.</p>'}</div>
<div class="stack" style="gap:8px"><h2>Which chats?</h2><label>Profile <span class="muted">(optional, for example one client's chats)</span><input name="profile" maxlength="40" pattern="[A-Za-z0-9_-]{1,40}" placeholder="Leave empty for every allowed chat"></label>
<small class="muted">A profile must exist on the Mac (chatlens profile create).</small></div>
<div class="stack" style="gap:8px"><h2>New chats</h2>
<label class="check"><input type="checkbox" name="approve_in_app" value="1" checked><span>Let ${app} ask to read more chats. Each time, it shows you an <b>Allow</b> button first, and nothing is shared until you click it. Works when ask mode is on on your Mac. Untick this for apps that don't show an Allow button.</span></label></div>
<div class="actions"><button name="action" value="allow">Allow read-only access</button><button name="action" value="deny" class="secondary">Deny</button></div></form></div>`,
      200,
      {},
      { narrow: true },
    );
  }
  const form = await req.formData();
  if (!(await checkForm(req, env, userId, form))) return message("Error", "Form expired. Start again from the app.", 403, "err");
  let ar: Awaited<ReturnType<Env["OAUTH_PROVIDER"]["parseAuthRequest"]>>;
  try {
    ar = await env.OAUTH_PROVIDER.parseAuthRequest(new Request(`${url.origin}/authorize${String(form.get("oauth_query") ?? "")}`));
  } catch {
    return message("Can't connect", "This connection request is not valid.", 400, "err");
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
  if (p && !PROFILE_RE.test(p)) return message("Error", "Profile names use letters, digits, - and _.", 400, "err");
  const client = await env.OAUTH_PROVIDER.lookupClient(ar.clientId);
  const clientName = client?.clientName ?? "Unknown app";
  const approveInApp = form.get("approve_in_app") === "1";
  const props: GrantProps = { userId, devices, profile: p || null, clientName, approveInApp };
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: ar,
    userId,
    metadata: { clientName, devices, profile: props.profile, approveInApp },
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
  if (!a) return message("Approval", "This approval link expired or was already used. Ask the app again to get a new one.", 404, "err");
  if (req.method === "POST") {
    const form = await req.formData();
    if (!(await checkForm(req, env, userId, form))) return message("Error", "Form expired. Open the link again.", 403, "err");
    const r = await h.decideApproval(id, form.get("action") === "allow");
    return message(r.isError ? "Not allowed" : "Done", esc(r.text), r.isError ? 409 : 200, r.isError ? "err" : "ok", r.isError ? "" : `<p>Go back to ${esc(a.client)} and ask again.</p>`);
  }
  return page(
    "Allow this chat?",
    `<div class="card"><p class="big"><b>${esc(a.client)}</b> wants to read the WhatsApp chat <b>${esc(a.chatName)}</b> on <b>${esc(a.deviceName)}</b>.</p>
<dl class="kv"><dt>App</dt><dd>${esc(a.client)}</dd><dt>Chat</dt><dd>${esc(a.chatName)}</dd><dt>Mac</dt><dd>${esc(a.deviceName)}</dd></dl>
<p class="note warn">If you allow it, apps connected to ChatLens can read every message in this chat (read-only) until you remove it on the Mac with <code>chatlens deny</code>. Whatever they read goes to that app's company.</p>
<form method="post"><input type="hidden" name="csrf" value="${esc(await csrfFor(env, userId))}">
<div class="actions"><button name="action" value="allow">Allow</button><button name="action" value="deny" class="secondary">Don't allow</button></div></form></div>`,
    200,
    {},
    { narrow: true },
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

const PRIVACY = `<div class="card"><ul class="clean">
<li>ChatLens Cloud is optional. You turn it on per Mac, and it stays off until you allow it both on the Mac and here.</li>
<li>Your Mac reads your WhatsApp chats locally. Only chats you allowed are ever readable.</li>
<li>When an app you connected asks a question, the request goes to your Mac and the answer comes back through this server. The text exists here only in memory while it passes through. It is never stored or logged.</li>
<li>We store: your email (or Google account id), your paired Macs (name, account labels, last seen), your app connections, and an activity list (time, app, tool, Mac, chat ids, message count). No message text.</li>
<li>Whatever an app reads goes to that app's company (for example Anthropic or OpenAI) under their terms.</li>
<li>Delete your account on the dashboard: all of the above is deleted at once.</li>
<li>Stop everything at once on the Mac: <code>chatlens pause</code>.</li></ul></div>`;

const home = (deleted: boolean, signedIn: boolean) => `${deleted ? '<p class="note ok">Your account and all its data were deleted.</p>' : ""}
<section class="hero"><h1>Your WhatsApp, readable by the AI you already use.</h1>
<p class="lead">ChatLens lets Claude, ChatGPT and other apps read the WhatsApp chats you choose, straight from your Mac. Read-only. Off until you turn it on.</p>
<div class="actions"><a class="btn" href="/dashboard">${signedIn ? "Open dashboard" : "Get started"}</a>${signedIn ? "" : '<a class="btn secondary" href="/login">Sign in</a>'}</div></section>
<div class="grid">
<div class="card feature"><div class="icon">&#128274;</div><h2>Read-only, always</h2><p>No tool can send, edit, delete or react. Your WhatsApp account is never touched.</p></div>
<div class="card feature"><div class="icon">&#128187;</div><h2>Stays on your Mac</h2><p>Chats are read from the WhatsApp Mac app. This server passes answers through and stores no message text.</p></div>
<div class="card feature"><div class="icon">&#9989;</div><h2>You approve each chat</h2><p>Apps see only the chats you allow. New chats need your Allow click, right inside the app.</p></div>
</div>`;

export const webHandler = {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === RELAY_PATH) return deviceConnect(req, env);
    if (p === "/api/pair/start" && req.method === "POST") return pairStart(req, env, url);
    if (p === "/api/pair/status") return pairStatus(env, url);
    if (p === "/privacy") return page("Privacy", PRIVACY, 200, {}, { narrow: true, lead: "What ChatLens Cloud stores, and what it never does." });
    if (p === "/login" && req.method === "POST") return passwordPost(req, env, url, "login");
    if (p === "/login") return login(env, url);
    if (p === "/login/email") return passwordForm("login", safeNext(url.searchParams.get("next")));
    if (p === "/signup" && req.method === "POST") return passwordPost(req, env, url, "signup");
    if (p === "/signup") return passwordForm("signup", safeNext(url.searchParams.get("next")));
    if (p === "/login/google") return googleStart(env, url);
    if (p === "/auth/google/callback") return googleCallback(req, env, url);
    if (p === "/login/dev" && req.method === "POST") {
      if (!devLoginAllowed(env, url)) return message("Not found", "Nothing here.", 404);
      const form = await req.formData();
      const email = String(form.get("email") ?? "").trim().toLowerCase();
      if (!/^[^\s|@]+@[^\s|@]+$/.test(email)) return message("Sign in", "Enter an email address.", 400, "err");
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
    if (p === "/") return page("Read WhatsApp from your AI apps", home(!!url.searchParams.get("deleted"), !!userId), 200, {}, { hideTitle: true });
    return message("Not found", "Nothing here.", 404);
  },
};
