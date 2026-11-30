// ChatLens's own database, one per WhatsApp account. Holds chat metadata for every chat
// and message rows only for allowed chats.
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { ensureDir } from "./config";
import { accountsDir, archivePath, hmac } from "./paths";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS account (account_id TEXT PRIMARY KEY, label TEXT, account_type TEXT, created_at INTEGER,
  last_sync_at INTEGER, source_schema_fingerprint TEXT, status TEXT, source_folder TEXT);
CREATE TABLE IF NOT EXISTS chats (chat_id TEXT PRIMARY KEY, source_jid_hash TEXT UNIQUE NOT NULL, source_pk INTEGER,
  name TEXT, type TEXT, last_message_at INTEGER, allowed INTEGER NOT NULL DEFAULT 0, synced_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER);
CREATE TABLE IF NOT EXISTS messages (msg_id INTEGER PRIMARY KEY, chat_id TEXT NOT NULL, sent_at_ms_utc INTEGER NOT NULL,
  from_me INTEGER NOT NULL, sender_name TEXT, sender_number_masked TEXT, text TEXT, media_type TEXT, media_name TEXT,
  media_seconds INTEGER, reply_to_msg_id INTEGER, is_deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS messages_chat_time ON messages (chat_id, sent_at_ms_utc);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5 (text, sender_name, content='messages', content_rowid='msg_id',
  tokenize='unicode61 remove_diacritics 0');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts (rowid, text, sender_name) VALUES (new.msg_id, new.text, new.sender_name); END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts (messages_fts, rowid, text, sender_name) VALUES ('delete', old.msg_id, old.text, old.sender_name); END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts (messages_fts, rowid, text, sender_name) VALUES ('delete', old.msg_id, old.text, old.sender_name);
  INSERT INTO messages_fts (rowid, text, sender_name) VALUES (new.msg_id, new.text, new.sender_name); END;
CREATE TABLE IF NOT EXISTS profiles (profile TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY (profile, chat_id));
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export interface AccountRow {
  account_id: string;
  label: string;
  account_type: string;
  created_at: number;
  last_sync_at: number | null;
  source_schema_fingerprint: string | null;
  status: string;
  source_folder: string | null;
}

export interface ChatRow {
  chat_id: string;
  source_jid_hash: string;
  source_pk: number | null;
  name: string | null;
  type: string;
  last_message_at: number | null;
  allowed: number;
  synced_until: number;
  updated_at: number;
}

export interface MessageRow {
  msg_id: number;
  chat_id: string;
  sent_at_ms_utc: number;
  from_me: number;
  sender_name: string | null;
  sender_number_masked: string | null;
  text: string | null;
  media_type: string | null;
  media_name: string | null;
  media_seconds: number | null;
  reply_to_msg_id: number | null;
  is_deleted: number;
}

export class Archive {
  readonly db: Database;
  private salt: string;

  constructor(
    readonly accountId: string,
    opts: { readonly?: boolean } = {},
  ) {
    const path = archivePath(accountId);
    if (!opts.readonly) {
      ensureDir(dirname(dirname(path)));
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      chmodSync(dirname(path), 0o700);
    }
    this.db = new Database(path, opts.readonly ? { readonly: true } : { create: true });
    if (!opts.readonly) {
      chmodSync(path, 0o600);
      // Rollback journal (not WAL) + secure_delete so purged text does not linger in side files or free pages.
      this.db.run("PRAGMA journal_mode=DELETE");
      this.db.run("PRAGMA secure_delete=ON");
      this.db.run(SCHEMA);
    }
    this.db.run("PRAGMA busy_timeout=5000");
    let salt = this.getMeta("chat_salt");
    if (!salt && !opts.readonly) {
      salt = randomBytes(32).toString("hex");
      this.setMeta("chat_salt", salt);
    }
    this.salt = salt ?? "";
  }

  static exists = (accountId: string) => existsSync(archivePath(accountId));

  static list(): string[] {
    if (!existsSync(accountsDir())) return [];
    return readdirSync(accountsDir()).filter((id) => Archive.exists(id));
  }

  close() {
    this.db.close();
  }

  getMeta(key: string): string | undefined {
    return this.db.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key)?.value;
  }

  setMeta(key: string, value: string) {
    this.db.run("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
  }

  /** Keyed hash so phone numbers can't be recovered from chat ids. */
  jidHash = (jid: string) => hmac(this.salt, jid);
  chatIdFor = (jid: string) => `c${this.jidHash(jid).slice(0, 11)}`;

  account(): AccountRow | null {
    return this.db.query<AccountRow, []>("SELECT * FROM account LIMIT 1").get();
  }

  ensureAccount(init: { label: string; account_type: string; source_folder: string; created_at: number }) {
    this.db.run(
      `INSERT INTO account (account_id, label, account_type, created_at, status, source_folder) VALUES (?, ?, ?, ?, 'new', ?)
       ON CONFLICT(account_id) DO NOTHING`,
      [this.accountId, init.label, init.account_type, init.created_at, init.source_folder],
    );
  }

  updateAccount(fields: Partial<AccountRow>) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    this.db.run(`UPDATE account SET ${keys.map((k) => `${k} = ?`).join(", ")}`, Object.values(fields) as (string | number | null)[]);
  }

  chats(): ChatRow[] {
    return this.db.query<ChatRow, []>("SELECT * FROM chats ORDER BY coalesce(last_message_at, 0) DESC").all();
  }

  chat(chatId: string): ChatRow | null {
    return this.db.query<ChatRow, [string]>("SELECT * FROM chats WHERE chat_id = ?").get(chatId);
  }

  setAllowed(chatId: string, allowed: boolean) {
    if (allowed) {
      // synced_until = 0 → the next sync imports the full history of this chat.
      this.db.run("UPDATE chats SET allowed = 1, synced_until = 0 WHERE chat_id = ?", [chatId]);
      return;
    }
    this.db.run("UPDATE chats SET allowed = 0, synced_until = 0 WHERE chat_id = ?", [chatId]);
    this.purge(chatId);
  }

  /** Delete a chat's messages and FTS rows, rebuild the index, VACUUM: no denied text stays in the file. */
  purge(chatId: string) {
    this.db.run("DELETE FROM messages WHERE chat_id = ?", [chatId]);
    this.db.run("INSERT INTO messages_fts (messages_fts) VALUES ('rebuild')");
    this.db.run("VACUUM");
  }

  profileChats(profile: string): Set<string> {
    return new Set(
      this.db
        .query<{ chat_id: string }, [string]>("SELECT chat_id FROM profiles WHERE profile = ?")
        .all(profile)
        .map((r) => r.chat_id),
    );
  }

  setProfile(profile: string, chatId: string, member: boolean) {
    if (member) this.db.run("INSERT OR IGNORE INTO profiles (profile, chat_id) VALUES (?, ?)", [profile, chatId]);
    else this.db.run("DELETE FROM profiles WHERE profile = ? AND chat_id = ?", [profile, chatId]);
  }

  counts() {
    const one = (sql: string) => (this.db.query<{ n: number }, []>(sql).get()?.n ?? 0) as number;
    return {
      chats: one("SELECT count(*) n FROM chats"),
      allowed: one("SELECT count(*) n FROM chats WHERE allowed = 1"),
      messages: one("SELECT count(*) n FROM messages"),
    };
  }
}

/** Open every archive, or those whose id (prefix) or label matches `account`. Caller closes them. */
export function openArchives(account?: string, opts: { readonly?: boolean } = {}): Archive[] {
  const all = Archive.list().map((id) => new Archive(id, opts));
  if (!account) return all;
  const q = account.toLowerCase();
  const keep = all.filter((a) => a.accountId.startsWith(q) || a.account()?.label.toLowerCase() === q);
  for (const a of all) if (!keep.includes(a)) a.close();
  return keep;
}

/** Chat by id, exact name, or unique name substring (case-insensitive). Returns all candidates when ambiguous. */
export function matchChats<T extends { chat_id: string; name: string | null }>(chats: T[], q: string): T[] {
  const byId = chats.filter((c) => c.chat_id === q);
  if (byId.length) return byId;
  const lq = q.toLowerCase();
  const exact = chats.filter((c) => (c.name ?? "").toLowerCase() === lq);
  if (exact.length) return exact;
  const sub = chats.filter((c) => (c.name ?? "").toLowerCase().includes(lq));
  if (sub.length) return sub;
  return chats.filter((c) => hasWords(c.name, q));
}

/** Every word of the query is in the name: "Acme Team Ops" finds "Acme-Team <> Ops" (names often carry symbols or emoji). */
export function hasWords(name: string | null, q: string): boolean {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const n = (name ?? "").toLowerCase();
  return words.length > 0 && words.every((w) => n.includes(w));
}
