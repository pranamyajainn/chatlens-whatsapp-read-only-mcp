#!/usr/bin/env bun
import { Archive, matchChats, openArchives } from "./archive";
import { isPaused, loadConfig, setPaused, timezone } from "./config";
import { doctor } from "./doctor";
import { formatTime } from "./format";
import { STATUS_HELP, type SourceStatus } from "./source";
import { type SyncResult, syncAll } from "./sync";
import { VERSION } from "./version";

const USAGE = `chatlens ${VERSION}: read-only access to the WhatsApp chats you allow

  chatlens setup                     guided first run
  chatlens doctor [--fixture]        health check (counts and schema only)
  chatlens status
  chatlens chats [--all]             list chats with allowed flag (local display)
  chatlens allow <chat...> | deny <chat...>   [--account <id|label>]
  chatlens profile create|add|remove|list [name] [chat...]
  chatlens account list | label <account> <label>
  chatlens sync [--once|--loop]
  chatlens pause | resume            kill switch for every transport
  chatlens activity [--limit n]      local audit log
  chatlens mcp [--profile p] [--account a]
  chatlens serve [--port n] [--profile p] [--show-token]
  chatlens connect [agent|--all] [--profile p] [--print]
  chatlens disconnect [agent|--all]
  chatlens service install|uninstall|status
  chatlens remote pair|enable|disable|status
  chatlens uninstall [--keep-archive]`;

export interface Args {
  _: string[];
  flags: Record<string, string | true>;
}

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
    const next = argv[i + 1];
    if (v !== undefined) out.flags[k] = v;
    else if (next !== undefined && !next.startsWith("--") && VALUE_FLAGS.has(k)) {
      out.flags[k] = next;
      i++;
    } else out.flags[k] = true;
  }
  return out;
}
const VALUE_FLAGS = new Set(["account", "profile", "port", "limit", "host", "url", "name", "wait", "interval"]);

const str = (f: string | true | undefined) => (typeof f === "string" ? f : undefined);

class CliError extends Error {}

function printSync(results: SyncResult[]) {
  for (const r of results) {
    const where = r.folder ? r.folder.split("/").pop() : "";
    if (r.status === "ok")
      console.log(`sync ok  ${where}  account ${r.accountId}: ${r.chats} chats, ${r.imported} messages updated, ${r.removed} removed`);
    else if (r.status === "paused") console.log("sync skipped: ChatLens is paused (chatlens resume)");
    else if (r.status === "locked") console.log("sync skipped: another sync is running");
    else console.log(`sync ${r.status}  ${where}${r.detail ? ` (${r.detail})` : ""}\n  ${STATUS_HELP[r.status as SourceStatus]}`);
    if (r.switchedFrom)
      console.log(
        `  WhatsApp account changed in this folder. Old archive ${r.switchedFrom} is kept and no longer synced. New archive: ${r.accountId}. Allow chats again for the new account.`,
      );
  }
  return results.every((r) => ["ok", "paused", "locked"].includes(r.status));
}

function setAllowed(names: string[], allowed: boolean, account?: string) {
  if (!names.length) throw new CliError(`usage: chatlens ${allowed ? "allow" : "deny"} <chat id or name>...`);
  const archives = openArchives(account);
  try {
    const all = archives.flatMap((ar) => ar.chats().map((c) => ({ ...c, ar })));
    if (!all.length) throw new CliError("No chats yet. Run chatlens sync first.");
    for (const q of names) {
      const m = matchChats(all, q);
      if (m.length !== 1)
        throw new CliError(m.length ? `"${q}" matches ${m.length} chats; use the chat id:\n${m.map((c) => `  ${c.chat_id}  ${c.name}`).join("\n")}` : `No chat matches "${q}".`);
      m[0]!.ar.setAllowed(m[0]!.chat_id, allowed);
      console.log(`${allowed ? "allowed" : "denied (messages deleted from the archive)"}: ${m[0]!.chat_id}  ${m[0]!.name}`);
    }
  } finally {
    for (const a of archives) a.close();
  }
  if (allowed) printSync(syncAll());
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const [cmd, sub, ...rest] = args._;
  const f = args.flags;
  switch (cmd) {
    case undefined:
    case "help":
      console.log(USAGE);
      return 0;
    case "version":
      console.log(VERSION);
      return 0;
    case "doctor":
      return (await doctor({ fixture: !!f.fixture })) ? 0 : 1;
    case "sync": {
      if (!f.loop) return printSync(syncAll()) ? 0 : 1; // --once is the default; --loop keeps running
      for (;;) {
        printSync(syncAll());
        await Bun.sleep(loadConfig().sync_interval_s * 1000);
      }
    }
    case "status": {
      console.log(`paused: ${isPaused() ? "yes" : "no"}`);
      const cfg = loadConfig();
      console.log(`remote: ${cfg.remote.enabled ? "enabled on this Mac" : "off"}`);
      for (const ar of openArchives(undefined, { readonly: true })) {
        const a = ar.account()!;
        const c = ar.counts();
        const last = a.last_sync_at ? formatTime(a.last_sync_at, timezone(cfg)) : "never";
        console.log(`account ${a.account_id}  "${a.label}" (${a.account_type})  status ${a.status}  last sync ${last}  ${c.allowed}/${c.chats} chats allowed, ${c.messages} messages`);
        ar.close();
      }
      if (!Archive.list().length) console.log("no archive yet: run chatlens setup or chatlens sync");
      return 0;
    }
    case "chats": {
      const tz = timezone();
      for (const ar of openArchives(str(f.account), { readonly: true })) {
        console.log(`account ${ar.accountId} "${ar.account()?.label}"`);
        for (const c of ar.chats()) {
          if (!f.all && (c.type === "status" || c.type === "broadcast")) continue;
          const last = c.last_message_at ? formatTime(c.last_message_at, tz) : "-";
          console.log(`  ${c.allowed ? "[allowed]" : "[ -     ]"}  ${c.chat_id}  ${c.type.padEnd(9)}  ${last}  ${c.name}`);
        }
        ar.close();
      }
      return 0;
    }
    case "allow":
    case "deny":
      setAllowed([sub, ...rest].filter((x): x is string => !!x), cmd === "allow", str(f.account));
      return 0;
    case "account": {
      if (sub === "label") {
        const [id, ...label] = rest;
        if (!id || !label.length) throw new CliError("usage: chatlens account label <account id> <label>");
        const [ar, ...more] = openArchives(id);
        for (const m of more) m.close();
        if (!ar) throw new CliError(`No account matches "${id}".`);
        ar.updateAccount({ label: label.join(" ") });
        ar.close();
        console.log(`account ${id} labelled "${label.join(" ")}"`);
        return 0;
      }
      for (const ar of openArchives(undefined, { readonly: true })) {
        const a = ar.account()!;
        console.log(`${a.account_id}  "${a.label}"  type ${a.account_type}  status ${a.status}`);
        ar.close();
      }
      return 0;
    }
    case "pause":
      setPaused(true);
      console.log("ChatLens paused. Every tool, local and remote, now refuses. Run chatlens resume to turn it back on.");
      return 0;
    case "resume":
      setPaused(false);
      console.log("ChatLens resumed.");
      return 0;
    default:
      console.error(`Unknown command: ${cmd}\n\n${USAGE}`);
      return 2;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(e instanceof CliError ? e.message : `chatlens: ${e instanceof Error ? e.message : e}`);
      process.exit(1);
    });
}
