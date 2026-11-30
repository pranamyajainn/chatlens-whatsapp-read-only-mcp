// `chatlens setup`: guided first run. Full Disk Access → find WhatsApp → pick chats → connect agents → service.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { openArchives } from "./archive";
import { AGENTS, connectCmd, disconnectAgent } from "./connect";
import { deleteToken } from "./mcp";
import { chatlensDir, home } from "./paths";
import { REMOTE_LABEL, SYNC_LABEL, serviceCmd, uninstallAgent } from "./service";
import { findSources, STATUS_HELP } from "./source";
import { syncAll } from "./sync";

export const FDA_PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

let lines: AsyncIterator<string> | undefined;
async function ask(q: string): Promise<string> {
  process.stdout.write(`${q} `);
  lines ??= console[Symbol.asyncIterator]();
  const r = await lines.next();
  return r.done ? "" : r.value.trim();
}

const accessOk = () => !findSources().some((s) => s.status === "no_disk_access");

export async function setup(opts: { waitSeconds: number }): Promise<number> {
  console.log("ChatLens setup. ChatLens only reads. It never sends, edits or deletes anything in WhatsApp.\n");

  console.log("Step 1 of 4: Full Disk Access");
  if (!accessOk()) {
    console.log(STATUS_HELP.no_disk_access);
    console.log(`Opening the Full Disk Access settings (${FDA_PANE}) ...`);
    if (!process.env.CHATLENS_NO_OPEN) Bun.spawnSync(["/usr/bin/open", FDA_PANE]);
    console.log(`Waiting up to ${opts.waitSeconds} seconds for access ...`);
    const until = Date.now() + opts.waitSeconds * 1000;
    while (!accessOk() && Date.now() < until) await Bun.sleep(1000);
    if (!accessOk()) {
      console.log("Still no Full Disk Access. Turn it on for chatlens, then run chatlens setup again.");
      return 1;
    }
  }
  console.log("  OK: ChatLens can read the WhatsApp folder.\n");

  console.log("Step 2 of 4: find WhatsApp");
  const sources = findSources();
  if (!sources.length) {
    console.log(`  ${STATUS_HELP.not_found}`);
    return 1;
  }
  const bad = sources.filter((s) => s.status !== "ok");
  for (const s of bad) console.log(`  ${s.status}: ${STATUS_HELP[s.status]}`);
  if (bad.length === sources.length) return 1;
  const results = syncAll();
  console.log(`  OK: ${results.filter((r) => r.status === "ok").length} WhatsApp account(s) found.\n`);

  console.log("Step 3 of 4: pick the chats agents may read (nothing is readable until you allow it)");
  const archives = openArchives();
  const chats = archives.flatMap((ar) => ar.chats().filter((c) => c.type === "direct" || c.type === "group").map((c) => ({ ...c, ar })));
  for (const [i, c] of chats.slice(0, 50).entries()) console.log(`  ${String(i + 1).padStart(2)}. ${c.allowed ? "[allowed] " : ""}${c.name} (${c.type})`);
  if (chats.length > 50) console.log(`  ... ${chats.length - 50} more: use chatlens chats and chatlens allow <name> later.`);
  const pick = await ask("Numbers to allow, for example 1,3 (Enter to skip):");
  let allowed = 0;
  for (const n of pick.split(/[\s,]+/).filter(Boolean)) {
    const c = chats[Number(n) - 1];
    if (!c) continue;
    c.ar.setAllowed(c.chat_id, true);
    allowed++;
  }
  for (const a of archives) a.close();
  if (allowed) syncAll();
  console.log(`  ${allowed} chat(s) allowed.\n`);

  console.log("Step 4 of 4: connect agents and keep chats in sync");
  if ((await ask("Add ChatLens to the AI agents found on this Mac? [y/N]")).toLowerCase().startsWith("y")) connectCmd(undefined, { all: true });
  if ((await ask("Sync new messages every 60 seconds in the background? [y/N]")).toLowerCase().startsWith("y")) serviceCmd("install");
  console.log("\nDone. Check anytime with: chatlens status. Stop all access at once with: chatlens pause.");
  return 0;
}

export function uninstall(keepArchive: boolean): number {
  for (const label of [SYNC_LABEL, REMOTE_LABEL]) if (uninstallAgent(label)) console.log(`removed launchd agent ${label}`);
  for (const a of AGENTS.filter((x) => x.verified)) {
    const c = disconnectAgent(a);
    if (c.outcome === "removed") console.log(`removed ChatLens from ${a.label} (backup: ${c.backup})`);
  }
  deleteToken();
  if (process.platform === "darwin" && !process.env.CHATLENS_NO_KEYCHAIN)
    Bun.spawnSync(["/usr/bin/security", "delete-generic-password", "-s", "chatlens-device-token", "-a", "chatlens"], { stderr: "ignore" });
  const dir = chatlensDir();
  if (keepArchive) {
    for (const f of ["audit.log", "audit.log.1", "http-token", "logs", "PAUSED", "sync.lock", "device-token"]) rmSync(join(dir, f), { recursive: true, force: true });
    console.log(`ChatLens removed. Archives kept in ${join(dir, "accounts")}.`);
  } else {
    rmSync(dir, { recursive: true, force: true });
    console.log(`ChatLens removed, including all archives (${dir}).`);
  }
  console.log(`Delete the chatlens binary yourself if you installed it (for example ${join(home(), ".local/bin/chatlens")}).`);
  return 0;
}
