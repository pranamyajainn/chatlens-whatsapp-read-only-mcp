// Health check. Prints counts, statuses and schema only — never chat names or message text.
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Archive, openArchives } from "./archive";
import { isPaused, loadConfig, saveConfig } from "./config";
import { FIXTURE_NOW, KEY_TABLES, MARKERS, makeFixture } from "./fixture";
import { displayName, UNTRUSTED_HEADER } from "./format";
import { createMcpServer } from "./mcp";
import { archivePath } from "./paths";
import { findSources, ownJid, READ_TABLES, readSchema, type Schema, STATUS_HELP, storeUuid, withSnapshot } from "./source";
import { syncAll } from "./sync";
import { LOCAL_TOOL_NAMES } from "./tool-defs";

type Check = { name: string; ok: boolean; info?: string };

/** MCP end-to-end on the fixture: exact read-only tool list, every tool answers, hidden chats never appear. */
async function mcpChecks(hiddenChatIds: string[]): Promise<Check[]> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer({ transport: "stdio" }).connect(a);
  const client = new Client({ name: "chatlens-doctor", version: "1" });
  await client.connect(b);
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    const readOnly = tools.every((t) => t.annotations?.readOnlyHint === true);
    const outputs: string[] = [];
    for (const [name, args] of [
      ["list_chats", {}],
      ["read_chat", { chat: "Client Alpha" }],
      ["search_messages", { query: MARKERS.hindi }],
      ["recent_activity", { since: "30d" }],
      ["list_accounts", {}],
    ] as const) {
      const r = await client.callTool({ name, arguments: args });
      outputs.push((r.content as Array<{ text: string }>).map((c) => c.text).join("\n") + (r.isError ? "\nERROR" : ""));
    }
    const leaks = outputs.filter((o) => hiddenChatIds.some((id) => o.includes(id)) || o.includes(MARKERS.denied)).length;
    return [
      { name: "MCP tools are exactly the 5 read-only tools", ok: names.join() === LOCAL_TOOL_NAMES.toSorted().join() && readOnly, info: `${names.length} tools` },
      { name: "every tool answers with the untrusted-content header", ok: outputs.every((o) => o.startsWith(UNTRUSTED_HEADER) && !o.endsWith("ERROR")), info: `${outputs.length} calls` },
      { name: "chats not allowed never appear in tool output", ok: leaks === 0, info: `${hiddenChatIds.length} hidden chats checked` },
    ];
  } finally {
    await client.close();
  }
}

const fileState = (p: string) => `${createHash("sha256").update(readFileSync(p)).digest("hex")}@${statSync(p).mtimeMs}`;
const folderState = (folder: string) =>
  readdirSync(folder, { recursive: true })
    .map(String)
    .filter((f) => statSync(join(folder, f)).isFile())
    .sort()
    .map((f) => `${f}=${fileState(join(folder, f))}`)
    .join("\n");

function withTempHome<T>(fn: (home: string) => T): T {
  const saved = { HOME: process.env.HOME, CHATLENS_HOME: process.env.CHATLENS_HOME, CHATLENS_NOW: process.env.CHATLENS_NOW };
  const home = mkdtempSync(join(tmpdir(), "chatlens-doctor-"));
  process.env.HOME = home;
  delete process.env.CHATLENS_HOME;
  process.env.CHATLENS_NOW = FIXTURE_NOW;
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    Bun.spawnSync(["chmod", "-R", "u+rwx", home]);
    rmSync(home, { recursive: true, force: true });
  };
  try {
    const r = fn(home);
    if (r instanceof Promise) return r.finally(restore) as T;
    restore();
    return r;
  } catch (e) {
    restore();
    throw e;
  }
}

async function fixtureDoctor(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, info?: string) => checks.push({ name, ok, info });

  await withTempHome(async (home) => {
    const personal = makeFixture(home, { variant: "personal" });
    const business = makeFixture(home, { variant: "business" });
    const before = folderState(personal.folder) + folderState(business.folder);
    const cfg = loadConfig();
    saveConfig({ ...cfg, timezone: "Asia/Kolkata" });

    const sources = findSources();
    add("sources found", sources.length === 2 && sources.every((s) => s.status === "ok"), `${sources.length} sources, all ok`);
    const schemas = sources.map((s) => withSnapshot(s.dbPath!, readSchema));
    add("schema has required columns", schemas.every((s) => !s.missing.length), `fingerprint ${schemas[0]?.fingerprint}`);

    const first = syncAll();
    add("first sync", first.every((r) => r.status === "ok" && r.accountId), `${first.length} accounts`);
    for (const ar of openArchives()) {
      for (const c of ar.chats()) if (c.type !== "status") ar.setAllowed(c.chat_id, true);
      ar.close();
    }
    const second = syncAll();
    const imported = second.reduce((n, r) => n + (r.imported ?? 0), 0);
    add("sync imports allowed chats", imported > 0, `${imported} messages imported`);

    const ids = second.map((r) => r.accountId!);
    const perms = ids.every(
      (id) => (statSync(join(archivePath(id), "..")).mode & 0o777) === 0o700 && (statSync(archivePath(id)).mode & 0o777) === 0o600,
    );
    add("archive permissions 0700/0600", perms);

    let walRows = 0;
    let keyHits = 0;
    let counts = { chats: 0, allowed: 0, messages: 0 };
    for (const id of ids) {
      const ar = new Archive(id);
      walRows += ar.db.query<{ n: number }, [string]>("SELECT count(*) n FROM messages WHERE text LIKE ?").get(`${MARKERS.walOnly}%`)!.n;
      const c = ar.counts();
      counts = { chats: counts.chats + c.chats, allowed: counts.allowed + c.allowed, messages: counts.messages + c.messages };
      const tables = ar.db.query<{ name: string }, []>("SELECT name FROM sqlite_master").all().map((r) => r.name);
      keyHits += tables.filter((t) => KEY_TABLES.includes(t)).length;
      ar.close();
      if (readFileSync(archivePath(id)).includes(Buffer.from(MARKERS.key))) keyHits++;
    }
    add("rows only in the -wal file were read", walRows >= 2, `${walRows} WAL-only rows`);
    add("archive counts", counts.messages > 0, `${counts.chats} chats, ${counts.allowed} allowed, ${counts.messages} messages`);
    add("no key or session data in archives", keyHits === 0);

    // Deny purges content from the raw file.
    for (const id of ids) {
      const ar = new Archive(id);
      ar.setAllowed(ar.chats().find((c) => c.source_pk === 2)!.chat_id, false); // the vendor chat
      ar.close();
    }
    const purged = ids.every((id) => !readFileSync(archivePath(id)).includes(Buffer.from(MARKERS.denied)));
    add("deny purges message text from the archive file", purged);

    add("WhatsApp files unchanged (hash + mtime)", folderState(personal.folder) + folderState(business.folder) === before);
    const hidden = ids.flatMap((id) => {
      const a = new Archive(id, { readonly: true });
      const h = a.chats().filter((c) => !c.allowed).map((c) => c.chat_id);
      a.close();
      return h;
    });
    checks.push(...(await mcpChecks(hidden)));
  });

  // Failure modes: each must give a clear status, never an empty success.
  const modes = ["missing_column", "not_sqlite", "no_access", "not_linked"] as const;
  const want = { missing_column: "schema_changed", not_sqlite: "unreadable_format", no_access: "no_disk_access", not_linked: "not_linked" };
  const got = modes.map((m) =>
    withTempHome((home) => {
      makeFixture(home, { broken: m });
      return syncAll()[0]!.status;
    }),
  );
  const notFound = withTempHome(() => syncAll()[0]!.status);
  const allOk = modes.every((m, i) => got[i] === want[m]) && notFound === "not_found";
  add("failure modes give clear statuses", allOk, `${[...got, notFound].join(", ")}`);
  return checks;
}

/** Counts that settle what public sources disagree on (docs/RESEARCH.md §4). Numbers only, never names or text. */
function deepChecks(db: Database, schema: Schema, folder: string, add: (n: string, ok: boolean, i?: string) => void) {
  const mi = schema.columns.ZWAMEDIAITEM!;
  const has = (c: string) => mi.has(c);
  const media = [
    has("ZLATITUDE") ? "sum(coalesce(mi.ZLATITUDE, 0) != 0) loc" : "0 loc",
    has("ZVCARDSTRING") ? "sum(mi.ZVCARDSTRING IS NOT NULL) vcard" : "0 vcard",
    has("ZMOVIEDURATION") ? "sum(coalesce(mi.ZMOVIEDURATION, 0) > 0) dur" : "0 dur",
  ].join(", ");
  type T = { t: number | null; n: number; txt: number; med: number; loc: number; vcard: number; dur: number };
  const rows = db
    .query<T, []>(
      `SELECT m.ZMESSAGETYPE t, count(*) n, sum(m.ZTEXT IS NOT NULL) txt, sum(m.ZMEDIAITEM IS NOT NULL) med, ${media}
       FROM ZWAMESSAGE m LEFT JOIN ZWAMEDIAITEM mi ON mi.Z_PK = m.ZMEDIAITEM GROUP BY m.ZMESSAGETYPE ORDER BY n DESC`,
    )
    .all();
  add("message types (type: count, with text, with media, location, contact card, duration)", true,
    rows.map((r) => `${r.t}: ${r.n}/${r.txt}/${r.med}/${r.loc}/${r.vcard}/${r.dur}`).join("; "));
  const kinds = db
    .query<{ t: number | null; k: string; n: number }, []>(
      `SELECT ZSESSIONTYPE t, CASE WHEN ZCONTACTJID = 'status@broadcast' THEN 'status' WHEN ZCONTACTJID LIKE '%@g.us' THEN 'group'
         WHEN ZCONTACTJID LIKE '%@broadcast' THEN 'broadcast' WHEN ZCONTACTJID LIKE '%@newsletter' THEN 'channel'
         WHEN ZCONTACTJID LIKE '%@lid' THEN 'lid' WHEN ZCONTACTJID LIKE '%@s.whatsapp.net' THEN 'phone' ELSE 'other' END k, count(*) n
       FROM ZWACHATSESSION GROUP BY t, k ORDER BY t, k`,
    )
    .all();
  add("chat session types (ZSESSIONTYPE/JID kind: count)", true, kinds.map((r) => `${r.t}/${r.k}: ${r.n}`).join("; "));
  if (schema.columns.ZWAMESSAGE!.has("ZPARENTMESSAGE"))
    add("replies (ZPARENTMESSAGE set)", true, String(db.query<{ n: number }, []>("SELECT count(*) n FROM ZWAMESSAGE WHERE ZPARENTMESSAGE IS NOT NULL").get()!.n));
  const names = db.query<{ name: string | null }, []>("SELECT ZPARTNERNAME name FROM ZWACHATSESSION").all();
  const escaped = names.filter((r) => /&(amp|lt|gt|quot|#\d+);/.test(r.name ?? "")).length;
  const phones = names.filter((r) => r.name && displayName(r.name) !== displayName(r.name, true) && /^\+\d/.test(displayName(r.name, true)!)).length;
  add("chat names (HTML-escaped / phone number used as name / empty)", true, `${escaped} / ${phones} / ${names.filter((r) => !r.name).length}`);
  // Where group sender names can come from: counts of NULL / empty / set per source, and member JID kinds.
  const gm = schema.columns.ZWAGROUPMEMBER!;
  const pp = schema.columns.ZWAPROFILEPUSHNAME!;
  const tri = (expr: string) => `sum(${expr} IS NULL)||'/'||sum(${expr} = '')||'/'||sum(coalesce(${expr}, '') != '')`;
  const src = [
    `sum(gm.ZMEMBERJID LIKE '%@lid')||'/'||sum(gm.ZMEMBERJID LIKE '%@s.whatsapp.net')||'/'||sum(gm.ZMEMBERJID IS NULL) jids`,
    `${tri("gm.ZCONTACTNAME")} contact`,
    gm.has("ZFIRSTNAME") ? `${tri("gm.ZFIRSTNAME")} first` : "'n/a' first",
    schema.columns.ZWAMESSAGE!.has("ZPUSHNAME") ? `${tri("m.ZPUSHNAME")} push` : "'n/a' push",
    pp.has("ZJID") && pp.has("ZPUSHNAME")
      ? "sum(EXISTS (SELECT 1 FROM ZWAPROFILEPUSHNAME p WHERE p.ZJID = gm.ZMEMBERJID AND coalesce(p.ZPUSHNAME, '') != '')) profile"
      : "'n/a' profile",
  ].join(", ");
  const g = db
    .query<Record<string, string | number>, []>(
      `SELECT count(*) n, ${src} FROM ZWAMESSAGE m LEFT JOIN ZWAGROUPMEMBER gm ON gm.Z_PK = m.ZGROUPMEMBER
       WHERE m.ZISFROMME = 0 AND m.ZGROUPMEMBER IS NOT NULL`,
    )
    .get()!;
  add("group messages from others: count; member jid lid/phone/none; contact, first, push name null/empty/set; profile name found", true,
    `${g.n}; ${g.jids}; ${g.contact}; ${g.first}; ${g.push}; ${g.profile}`);
  const ppKinds = pp.has("ZJID")
    ? db.query<{ k: string; n: number }, []>(
        "SELECT CASE WHEN ZJID LIKE '%@lid' THEN 'lid' WHEN ZJID LIKE '%@s.whatsapp.net' THEN 'phone' ELSE 'other' END k, count(*) n FROM ZWAPROFILEPUSHNAME GROUP BY k",
      ).all()
    : [];
  add("profile name rows by jid kind", true, ppKinds.map((r) => `${r.k}: ${r.n}`).join("; ") || "none");
  const lidCols = Object.entries(schema.columns).flatMap(([t, cols]) => [...cols].filter((c) => /LID/i.test(c)).map((c) => `${t}.${c}`));
  add("columns with LID in the name (read tables)", true, lidCols.join(", ") || "none");
  add("own account id source", true, ownJid(folder) ? "OwnJabberID in preferences" : storeUuid(db) ? "Core Data store UUID" : "none (folder path)");
}

function realDoctor(deep = false): Check[] {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, info?: string) => checks.push({ name, ok, info });
  add("paused", true, isPaused() ? "yes (chatlens resume to turn back on)" : "no");
  const sources = findSources();
  if (!sources.length) add("WhatsApp data folder", false, STATUS_HELP.not_found);
  const anyOk = sources.some((x) => x.status === "ok");
  for (const s of sources) {
    const name = s.folder.split("/").pop();
    if (s.status !== "ok") {
      // An extra, unused WhatsApp folder (for example the Business one with no account) is not a failure.
      add(`source ${name}`, anyOk && s.status === "not_linked", `${s.status}: ${STATUS_HELP[s.status]}`);
      continue;
    }
    add(`source ${name}`, true, `message db: ${s.dbPath!.split("/").pop()}`);
    withSnapshot(s.dbPath!, (db) => {
      const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
      add("tables in message db", true, `${tables.length}: ${tables.join(", ")}`);
      const schema = readSchema(db);
      add("required columns", !schema.missing.length, schema.missing.length ? `missing ${schema.missing.join(", ")}` : `all present, fingerprint ${schema.fingerprint}`);
      for (const t of READ_TABLES) add(`columns ${t}`, true, [...schema.columns[t]!].join(", ") || "(table missing)");
      if (!schema.missing.length) {
        const n = (t: string) => db.query<{ n: number }, []>(`SELECT count(*) n FROM ${t}`).get()!.n;
        add("row counts", true, `${n("ZWACHATSESSION")} chats, ${n("ZWAMESSAGE")} messages, ${n("ZWAGROUPMEMBER")} group members, ${n("ZWAMEDIAITEM")} media items`);
        if (deep) deepChecks(db, schema, s.folder, add);
      }
    });
  }
  for (const ar of openArchives(undefined, { readonly: true })) {
    const a = ar.account();
    const c = ar.counts();
    add(`archive ${ar.accountId}`, a?.status === "ok", `${a?.account_type}, status ${a?.status}, ${c.chats} chats, ${c.allowed} allowed, ${c.messages} messages`);
    ar.close();
  }
  if (!Archive.list().length) add("archive", true, "none yet (run chatlens sync)");
  return checks;
}

export async function doctor(opts: { fixture: boolean; deep?: boolean }): Promise<boolean> {
  const checks = opts.fixture ? await fixtureDoctor() : realDoctor(opts.deep);
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.info ? `  (${c.info})` : ""}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(failed ? `doctor: ${failed} of ${checks.length} checks failed` : `doctor: all ${checks.length} checks passed`);
  return failed === 0;
}
