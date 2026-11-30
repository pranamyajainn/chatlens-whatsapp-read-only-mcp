// Source reader: finds WhatsApp Mac data and reads it from a private snapshot copy.
// Rules: never open WhatsApp's files for writing, never read key/session tables, no network code here.
import { Database } from "bun:sqlite";
import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { coreDataToMs, groupContainersDir, sha256 } from "./paths";

export type SourceStatus = "ok" | "not_found" | "not_linked" | "no_disk_access" | "unreadable_format" | "schema_changed";

export interface Source {
  folder: string;
  status: SourceStatus;
  dbPath?: string;
  detail?: string;
}

export const STATUS_HELP: Record<SourceStatus, string> = {
  ok: "OK.",
  not_found: "WhatsApp for Mac is not installed (no WhatsApp data folder found). Install it from the Mac App Store and link it to your phone.",
  not_linked: "WhatsApp is installed but has no chat database yet. Open WhatsApp, link it to your phone (phone: Settings > Linked devices) and let history sync.",
  no_disk_access:
    "ChatLens has no Full Disk Access. Open System Settings > Privacy & Security > Full Disk Access, turn on chatlens (or the terminal app running it), then run the command again.",
  unreadable_format:
    "The WhatsApp database is not a readable SQLite file. WhatsApp may have started encrypting it. Sync stopped; your existing archive is kept.",
  schema_changed:
    "The WhatsApp database layout changed (required columns are missing). Sync stopped; your existing archive is kept. Update ChatLens.",
};

/** Only these tables are ever queried. Key and session tables are never listed here. */
export const READ_TABLES = ["ZWACHATSESSION", "ZWAMESSAGE", "ZWAGROUPMEMBER", "ZWAMEDIAITEM", "Z_METADATA", "ZWAPROFILEPUSHNAME"] as const;

export const REQUIRED: Record<string, string[]> = {
  ZWACHATSESSION: ["Z_PK", "ZCONTACTJID", "ZPARTNERNAME", "ZSESSIONTYPE", "ZLASTMESSAGEDATE"],
  ZWAMESSAGE: ["Z_PK", "ZCHATSESSION", "ZTEXT", "ZMESSAGEDATE", "ZISFROMME", "ZFROMJID", "ZMESSAGETYPE", "ZGROUPMEMBER", "ZMEDIAITEM"],
  ZWAGROUPMEMBER: ["Z_PK", "ZMEMBERJID", "ZCONTACTNAME"],
  ZWAMEDIAITEM: ["Z_PK", "ZMEDIALOCALPATH", "ZTITLE"],
};

const FOLDER_RE = /^group\.net\.whatsapp\..+\.shared$/;
/** Signal/Axolotl key stores (and their backups): never opened, not even to list tables. CLAUDE.md rule 4. */
export const KEY_STORE_RE = /axolotl/i;
const SQLITE_HEADER = "SQLite format 3\0";

const isPermError = (e: unknown) => ["EPERM", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "");

function hasSqliteHeader(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(16);
    return readSync(fd, buf, 0, 16, 0) === 16 && buf.toString("latin1") === SQLITE_HEADER;
  } finally {
    closeSync(fd);
  }
}

/** Table names only, from the main file, opened immutable (no locks, no -shm/-wal access, no writes). */
function tableNames(path: string): string[] {
  const db = new Database(`file:${encodeURI(path)}?mode=ro&immutable=1`, { readonly: true });
  try {
    return db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name);
  } finally {
    db.close();
  }
}

function inspectFolder(folder: string): Source {
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch (e) {
    if (isPermError(e)) return { folder, status: "no_disk_access" };
    throw e;
  }
  // Check the usual message store first so other stores (like the key store) are not even opened.
  const candidates = files.filter((f) => f.endsWith(".sqlite") && !KEY_STORE_RE.test(f)).sort((a, b) => (a === "ChatStorage.sqlite" ? -1 : b === "ChatStorage.sqlite" ? 1 : a.localeCompare(b)));
  let unreadable: string | undefined;
  for (const f of candidates) {
    const p = join(folder, f);
    try {
      if (!hasSqliteHeader(p)) {
        unreadable ??= f;
        continue;
      }
      let names = tableNames(p);
      // A brand-new store can hold its whole schema in the -wal file only. Then (and only then) look via a snapshot.
      if (!names.length && existsSync(`${p}-wal`))
        names = withSnapshot(p, (db) => db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
      if (names.includes("ZWAMESSAGE") && names.includes("ZWACHATSESSION")) return { folder, status: "ok", dbPath: p };
    } catch (e) {
      if (isPermError(e)) return { folder, status: "no_disk_access" };
      unreadable ??= f;
    }
  }
  if (unreadable) return { folder, status: "unreadable_format", detail: unreadable };
  return { folder, status: "not_linked" };
}

/** Every `group.net.whatsapp.*.shared` folder is one source. Empty list means WhatsApp is not installed. */
export function findSources(): Source[] {
  const root = groupContainersDir();
  let names: string[];
  try {
    names = readdirSync(root);
  } catch (e) {
    if (isPermError(e)) return [{ folder: root, status: "no_disk_access" }];
    return [];
  }
  return names
    .filter((n) => FOLDER_RE.test(n))
    .sort()
    .map((n) => inspectFolder(join(root, n)));
}

const sig = (p: string) => (existsSync(p) ? `${statSync(p).size}:${statSync(p).mtimeMs}` : "-");

/** Copy DB + -wal + -shm into a fresh 0700 temp folder, open the copy read-only, always delete it. */
export function withSnapshot<T>(dbPath: string, fn: (db: Database) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "chatlens-snap-")); // mkdtemp creates mode 0700
  try {
    const copy = join(dir, basename(dbPath));
    for (let attempt = 0; ; attempt++) {
      const before = ["", "-wal", "-shm"].map((x) => sig(dbPath + x)).join("|");
      for (const ext of ["", "-wal", "-shm"]) if (existsSync(dbPath + ext)) copyFileSync(dbPath + ext, copy + ext);
      const after = ["", "-wal", "-shm"].map((x) => sig(dbPath + x)).join("|");
      if (before === after || attempt >= 2) break; // WhatsApp wrote during the copy: copy again
    }
    // Not immutable=1: that would ignore the -wal file and miss recent messages.
    const db = new Database(copy, { readonly: true });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface Schema {
  columns: Record<string, Set<string>>;
  fingerprint: string;
  missing: string[];
}

export function readSchema(db: Database): Schema {
  const columns: Record<string, Set<string>> = {};
  for (const t of READ_TABLES) {
    const cols = db.query<{ name: string }, []>(`SELECT name FROM pragma_table_info('${t}')`).all();
    columns[t] = new Set(cols.map((c) => c.name));
  }
  const missing = Object.entries(REQUIRED).flatMap(([t, cols]) => cols.filter((c) => !columns[t]!.has(c)).map((c) => `${t}.${c}`));
  const flat = Object.entries(columns).flatMap(([t, cols]) => [...cols].map((c) => `${t}.${c}`)).sort();
  return { columns, fingerprint: sha256(flat.join(",")).slice(0, 16), missing };
}

export interface SrcChat {
  pk: number;
  jid: string;
  name: string | null;
  type: "direct" | "group" | "broadcast" | "status" | "channel" | "unknown";
  lastMessageAt: number | null;
}

export interface SrcMessage {
  pk: number;
  chatPk: number;
  sentAt: number;
  fromMe: boolean;
  text: string | null;
  msgType: number;
  senderJid: string | null;
  senderName: string | null;
  mediaPath: string | null;
  mediaTitle: string | null;
  mediaSeconds: number | null;
  replyTo: number | null;
}

const SESSION_TYPES: Record<number, SrcChat["type"]> = { 0: "direct", 1: "group" };
/** JID suffix first: public sources disagree on ZSESSIONTYPE 2, 3 and 4 (see docs/RESEARCH.md §4). */
export function chatType(jid: string, sessionType: number | null): SrcChat["type"] {
  if (jid === "status@broadcast") return "status";
  if (jid.endsWith("@g.us")) return "group";
  if (jid.endsWith("@broadcast")) return "broadcast";
  if (jid.endsWith("@newsletter")) return "channel";
  if (jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid")) return "direct";
  return SESSION_TYPES[sessionType ?? -1] ?? "unknown";
}

export function readChats(db: Database): SrcChat[] {
  return db
    .query<{ Z_PK: number; ZCONTACTJID: string | null; ZPARTNERNAME: string | null; ZSESSIONTYPE: number | null; ZLASTMESSAGEDATE: number | null }, []>(
      "SELECT Z_PK, ZCONTACTJID, ZPARTNERNAME, ZSESSIONTYPE, ZLASTMESSAGEDATE FROM ZWACHATSESSION WHERE ZCONTACTJID IS NOT NULL",
    )
    .all()
    .map((r) => ({
      pk: r.Z_PK,
      jid: r.ZCONTACTJID!,
      name: r.ZPARTNERNAME,
      type: chatType(r.ZCONTACTJID!, r.ZSESSIONTYPE),
      lastMessageAt: r.ZLASTMESSAGEDATE == null ? null : coreDataToMs(r.ZLASTMESSAGEDATE),
    }));
}

/** Messages of one chat at or after `sinceCoreData`. Optional columns are used only when present. */
export function readMessages(db: Database, schema: Schema, chatPk: number, sinceCoreData: number): SrcMessage[] {
  const m = schema.columns.ZWAMESSAGE!;
  const mi = schema.columns.ZWAMEDIAITEM!;
  const pp = schema.columns.ZWAPROFILEPUSHNAME!;
  const opt = (set: Set<string>, alias: string, col: string) => (set.has(col) ? `${alias}.${col}` : "NULL");
  // The name people set for themselves in WhatsApp: the only name for group members who aren't saved contacts.
  const profileName =
    pp.has("ZJID") && pp.has("ZPUSHNAME")
      ? "(SELECT p.ZPUSHNAME FROM ZWAPROFILEPUSHNAME p WHERE p.ZJID = coalesce(gm.ZMEMBERJID, m.ZFROMJID) LIMIT 1)"
      : "NULL";
  const sql = `SELECT m.Z_PK pk, m.ZTEXT text, m.ZMESSAGEDATE date, m.ZISFROMME me, m.ZFROMJID fromJid, m.ZMESSAGETYPE type,
      ${opt(m, "m", "ZPARENTMESSAGE")} parent, ${opt(m, "m", "ZPUSHNAME")} push, ${profileName} profileName,
      gm.ZMEMBERJID memberJid, gm.ZCONTACTNAME memberName, ${opt(schema.columns.ZWAGROUPMEMBER!, "gm", "ZFIRSTNAME")} firstName,
      mi.ZMEDIALOCALPATH mpath, mi.ZTITLE mtitle, ${opt(mi, "mi", "ZMOVIEDURATION")} mdur
    FROM ZWAMESSAGE m
    LEFT JOIN ZWAGROUPMEMBER gm ON gm.Z_PK = m.ZGROUPMEMBER
    LEFT JOIN ZWAMEDIAITEM mi ON mi.Z_PK = m.ZMEDIAITEM
    WHERE m.ZCHATSESSION = ? AND m.ZMESSAGEDATE >= ?
    ORDER BY m.ZMESSAGEDATE, m.Z_PK`;
  type Row = {
    pk: number;
    text: string | null;
    date: number;
    me: number;
    fromJid: string | null;
    type: number | null;
    parent: number | null;
    push: string | null;
    profileName: string | null;
    memberJid: string | null;
    memberName: string | null;
    firstName: string | null;
    mpath: string | null;
    mtitle: string | null;
    mdur: number | null;
  };
  return db
    .query<Row, [number, number]>(sql)
    .all(chatPk, sinceCoreData)
    .map((r) => ({
      pk: r.pk,
      chatPk,
      sentAt: coreDataToMs(r.date),
      fromMe: r.me === 1,
      text: r.text,
      msgType: r.type ?? 0,
      senderJid: r.me === 1 ? null : (r.memberJid ?? r.fromJid),
      // WhatsApp stores "" (not NULL) as the contact name of non-contacts, so skip blanks, not just NULLs.
      senderName: r.me === 1 ? null : ([r.memberName, r.firstName, r.profileName, r.push].find((s) => s?.trim()) ?? null),
      mediaPath: r.mpath,
      mediaTitle: r.mtitle,
      mediaSeconds: r.mdur,
      replyTo: r.parent,
    }));
}

/** Core Data store UUID. Changes when WhatsApp's data is replaced (for example after an account switch). */
export function storeUuid(db: Database): string | null {
  try {
    return db.query<{ Z_UUID: string | null }, []>("SELECT Z_UUID FROM Z_METADATA LIMIT 1").get()?.Z_UUID ?? null;
  } catch {
    return null;
  }
}

/** The account's own JID from the container's preferences plist (read-only via plutil). */
export function ownJid(folder: string): string | null {
  const plist = join(folder, "Library", "Preferences", `${basename(folder)}.plist`);
  if (!existsSync(plist)) return null;
  const r = Bun.spawnSync(["/usr/bin/plutil", "-extract", "OwnJabberID", "raw", "-o", "-", plist], { stderr: "ignore" });
  const out = r.stdout.toString().trim();
  return r.exitCode === 0 && out ? out : null;
}

/** Business if the container says so (as the iOS Business app does with "WhatsAppSMB"); else unknown. */
export const accountTypeOf = (folder: string): "business" | "unknown" =>
  /SMB|Business/i.test(basename(folder)) ? "business" : "unknown";
