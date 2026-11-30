// Mac side of ChatLens Cloud (opt-in): pairing, double opt-in, and one outbound WebSocket to the relay.
// No ports are opened on the Mac. Each relay call runs on the local archive with the local allowlist.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { openArchives } from "./archive";
import { isPaused, loadConfig, saveConfig, writePrivate } from "./config";
import { syncAll } from "./sync";
import { chatlensDir } from "./paths";
import { type AccountInfo, type DeviceToServer, RELAY_PATH, type ServerToDevice } from "./protocol";
import { agentStatus, installAgent, REMOTE_LABEL, uninstallAgent } from "./service";
import { runTool } from "./tools";
import { VERSION } from "./version";

/** The hosted ChatLens Cloud (free Cloudflare workers.dev link). Override with --url or CHATLENS_CLOUD_URL. */
export const DEFAULT_CLOUD_URL = "https://chatlens.chatlens-cloud.workers.dev";

const KC = ["-s", "chatlens-device-token", "-a", "chatlens"];
const tokenFile = () => join(chatlensDir(), "device-token");
const useKeychain = () => process.platform === "darwin" && !process.env.CHATLENS_NO_KEYCHAIN;

function saveDeviceToken(token: string) {
  // shortcut: the token is briefly visible in this user's process list; `security` has no stdin mode for -w.
  const ok = useKeychain() && Bun.spawnSync(["/usr/bin/security", "add-generic-password", ...KC, "-U", "-w", token]).exitCode === 0;
  if (!ok) writePrivate(tokenFile(), token);
}

export function loadDeviceToken(): string | null {
  if (useKeychain()) {
    const r = Bun.spawnSync(["/usr/bin/security", "find-generic-password", ...KC, "-w"], { stderr: "ignore" });
    if (r.exitCode === 0) return r.stdout.toString().trim();
  }
  return existsSync(tokenFile()) ? readFileSync(tokenFile(), "utf8").trim() || null : null;
}

function deleteDeviceToken() {
  if (useKeychain()) Bun.spawnSync(["/usr/bin/security", "delete-generic-password", ...KC], { stderr: "ignore" });
  rmSync(tokenFile(), { force: true });
}

/** HTTPS only, except a local dev server. */
export function checkUrl(raw: string): string {
  const u = new URL(raw);
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new Error("The ChatLens Cloud URL must start with https://");
  return u.origin;
}

export async function pair(rawUrl: string, name = hostname().replace(/\.local$/, ""), opts: { pollMs?: number; timeoutMs?: number } = {}) {
  const url = checkUrl(rawUrl);
  const deviceId = randomBytes(8).toString("hex");
  const token = `${deviceId}.${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  // Only the hash leaves the Mac during pairing.
  const r = await fetch(`${url}/api/pair/start`, { method: "POST", body: JSON.stringify({ device_id: deviceId, name: name.slice(0, 60), token_hash: tokenHash }) });
  if (!r.ok) throw new Error(`Pairing failed: ${r.status} ${await r.text()}`);
  const { code, dashboard_url } = (await r.json()) as { code: string; dashboard_url: string };
  console.log(
    `Open ${dashboard_url}, sign in (or create an account), and enter this code:\n\n    ${code.slice(0, 4)}-${code.slice(4)}\n\nWaiting (the code works for 10 minutes) ...`,
  );
  const until = Date.now() + (opts.timeoutMs ?? 600_000);
  while (Date.now() < until) {
    await Bun.sleep(opts.pollMs ?? 2000);
    const s = (await (await fetch(`${url}/api/pair/status?code=${code}&device_id=${deviceId}`)).json()) as { status: string };
    if (s.status === "paired") {
      saveDeviceToken(token);
      const cfg = loadConfig();
      saveConfig({ ...cfg, remote: { url, device_id: deviceId, device_name: name, enabled: false } });
      console.log("Paired. Remote access is still OFF. To turn it on, run: chatlens remote enable, and turn it on for this Mac in the dashboard.");
      return 0;
    }
    if (s.status === "expired") break;
  }
  console.log("The code expired. Run chatlens remote pair again.");
  return 1;
}

export function enable() {
  const cfg = loadConfig();
  if (!cfg.remote.url || !loadDeviceToken()) throw new Error("This Mac is not paired. Run: chatlens remote pair --url <ChatLens Cloud URL>");
  saveConfig({ ...cfg, remote: { ...cfg.remote, enabled: true } });
  installAgent(REMOTE_LABEL, ["remote", "run"], { keepAlive: true });
  console.log("Remote access enabled on this Mac. It also has to be turned on for this Mac in the dashboard.");
  return 0;
}

export function disable() {
  const cfg = loadConfig();
  saveConfig({ ...cfg, remote: { ...cfg.remote, enabled: false } });
  uninstallAgent(REMOTE_LABEL);
  console.log("Remote access disabled on this Mac. Relay calls are refused.");
  return 0;
}

export function unpair() {
  disable();
  deleteDeviceToken();
  const cfg = loadConfig();
  saveConfig({ ...cfg, remote: { enabled: false } });
  console.log("This Mac is unpaired. Remove it in the dashboard too.");
  return 0;
}

export function status() {
  const r = loadConfig().remote;
  console.log(`paired: ${r.url && loadDeviceToken() ? `yes (${r.url}, device ${r.device_name} ${r.device_id})` : "no"}`);
  console.log(`enabled on this Mac: ${r.enabled ? "yes" : "no"}`);
  console.log(`connector process: ${agentStatus(REMOTE_LABEL)}`);
  return 0;
}

function accounts(): AccountInfo[] {
  return openArchives(undefined, { readonly: true }).map((ar) => {
    const a = ar.account();
    ar.close();
    return { account_id: ar.accountId, label: a?.label ?? "", type: a?.account_type ?? "unknown", last_sync_at: a?.last_sync_at ?? null, status: a?.status ?? "unknown" };
  });
}

/** The owner approved a chat from the dashboard: allow it and sync it now. Only in ask mode, only if remote is on. */
export function allowFromDashboard(msg: Extract<ServerToDevice, { type: "allow" }>): DeviceToServer {
  const fail = (text: string) => ({ type: "allow_result" as const, id: msg.id, ok: false, text });
  const cfg = loadConfig();
  if (!cfg.remote.enabled) return fail("Remote access is turned off on this Mac.");
  if (isPaused()) return fail("ChatLens is paused on this Mac.");
  if (cfg.access_mode !== "ask") return fail("This Mac shares only chats allowed on the Mac itself (approvals from the dashboard are off).");
  const archives = openArchives();
  try {
    const ar = archives.find((a) => a.chat(String(msg.chat_id)));
    if (!ar) return fail("That chat is not on this Mac.");
    // A connection bound to a profile may only ask for chats in that profile (one client's chats never leak into another's work).
    if (msg.profile && (!cfg.profiles.includes(msg.profile) || !ar.profileChats(msg.profile).has(String(msg.chat_id))))
      return fail(`That chat is not in profile "${msg.profile}". Add it on the Mac first (chatlens profile add).`);
    ar.setAllowed(String(msg.chat_id), true);
  } finally {
    for (const a of archives) a.close();
  }
  const synced = syncAll().filter((r) => r.status === "ok").reduce((n, r) => n + (r.imported ?? 0), 0);
  return { type: "allow_result", id: msg.id, ok: true, text: synced ? `Allowed. ${synced} messages synced.` : "Allowed. Messages appear within a minute." };
}

/** Answer one relay call. The Mac's own switches win over anything the server says. */
export function answer(msg: Extract<ServerToDevice, { type: "call" }>): DeviceToServer {
  const base = { type: "result" as const, id: msg.id };
  const cfg = loadConfig();
  const refuse = (text: string) => ({ ...base, isError: true, text, meta: { chat_ids: [], count: 0, accounts: [] } });
  if (!cfg.remote.enabled) return refuse("Remote access is turned off on this Mac (chatlens remote enable).");
  if (msg.profile && !cfg.profiles.includes(msg.profile)) return refuse(`Profile "${msg.profile}" does not exist on this Mac. Nothing is shared.`);
  const args = msg.args && typeof msg.args === "object" && !Array.isArray(msg.args) ? msg.args : {};
  const r = runTool(String(msg.tool), args, { transport: "remote", profile: msg.profile ?? undefined, client: String(msg.client ?? "remote") });
  return {
    ...base,
    isError: r.isError,
    text: r.text,
    meta: { chat_ids: r.chatIds, count: r.count, accounts: r.accounts, ...(r.needsApproval ? { needs_approval: r.needsApproval } : {}) },
  };
}

/** Keep one outbound WebSocket open while remote is enabled. Reconnects with exponential backoff + jitter. */
export async function runRemote(opts: { signal?: AbortSignal; minBackoffMs?: number; maxBackoffMs?: number } = {}) {
  const min = opts.minBackoffMs ?? 1000;
  const max = opts.maxBackoffMs ?? 60_000;
  let delay = min;
  while (!opts.signal?.aborted) {
    const cfg = loadConfig();
    const token = loadDeviceToken();
    if (!cfg.remote.enabled || !cfg.remote.url || !token) {
      console.log("Remote access is off or this Mac is not paired. Exiting.");
      return;
    }
    const wsUrl = `${cfg.remote.url.replace(/^http/, "ws")}${RELAY_PATH}`;
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(wsUrl, { headers: { authorization: `Bearer ${token}` } } as unknown as string[]);
      const ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
      const stop = () => ws.close(1000, "stopping");
      opts.signal?.addEventListener("abort", stop, { once: true });
      ws.onopen = () => {
        delay = min;
        ws.send(JSON.stringify({ type: "hello", version: VERSION, accounts: accounts() } satisfies DeviceToServer));
      };
      ws.onmessage = (e) => {
        let msg: ServerToDevice;
        try {
          msg = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (msg.type === "call") ws.send(JSON.stringify(answer(msg)));
        else if (msg.type === "allow") ws.send(JSON.stringify(allowFromDashboard(msg)));
      };
      ws.onclose = () => {
        clearInterval(ping);
        opts.signal?.removeEventListener("abort", stop);
        resolve();
      };
      ws.onerror = () => {}; // onclose follows
    });
    if (opts.signal?.aborted) return;
    await Bun.sleep(delay + Math.random() * delay * 0.2);
    delay = Math.min(max, delay * 2);
  }
}

export async function remoteCmd(sub: string | undefined, flags: Record<string, string | true>): Promise<number> {
  const str = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  switch (sub) {
    case "pair": {
      const url = str("url") ?? loadConfig().remote.url ?? process.env.CHATLENS_CLOUD_URL ?? DEFAULT_CLOUD_URL;
      return pair(url, str("name"));
    }
    case "enable":
      return enable();
    case "disable":
      return disable();
    case "unpair":
      return unpair();
    case "run":
      if (isPaused()) console.log("Note: ChatLens is paused; relay calls will be refused until chatlens resume.");
      await runRemote();
      return 0;
    case "status":
    case undefined:
      return status();
    default:
      throw new Error("usage: chatlens remote pair|enable|disable|status|unpair");
  }
}
