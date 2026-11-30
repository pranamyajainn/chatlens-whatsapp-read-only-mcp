import { closeSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import { Archive } from "./archive";
import { type Config, ensureDir, isPaused, loadConfig, saveConfig } from "./config";
import { displayName, maskNumber } from "./format";
import { chatlensDir, msToCoreData, now, sha256 } from "./paths";
import {
  accountTypeOf,
  findSources,
  ownJid,
  readChats,
  readMessages,
  readSchema,
  type Source,
  type SourceStatus,
  type SrcChat,
  type SrcMessage,
  storeUuid,
  withSnapshot,
} from "./source";

export interface SyncResult {
  folder: string;
  status: SourceStatus | "paused" | "locked";
  accountId?: string;
  switchedFrom?: string;
  chats?: number;
  imported?: number;
  removed?: number;
  detail?: string;
}

// ZMESSAGETYPE → media label (see docs/RESEARCH.md)
const MEDIA: Record<number, string> = {
  1: "image",
  2: "video",
  3: "voice note",
  4: "contact",
  5: "location",
  8: "document",
  11: "gif",
  15: "sticker",
};
const DELETED_TYPE = 14;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** One sync at a time: O_EXCL lock file holding the pid. Stale locks from dead processes are taken over. */
export function withLock<T>(fn: () => T): T | "locked" {
  ensureDir();
  const path = join(chatlensDir(), "sync.lock");
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch {
    const pid = Number(readFileSync(path, "utf8"));
    if (pid && alive(pid)) return "locked";
    rmSync(path, { force: true });
    fd = openSync(path, "wx", 0o600);
  }
  try {
    writeSync(fd, String(process.pid));
    return fn();
  } finally {
    closeSync(fd);
    rmSync(path, { force: true });
  }
}

function markStatus(accountId: string | undefined, status: string) {
  if (!accountId || !Archive.exists(accountId)) return;
  const ar = new Archive(accountId);
  try {
    ar.updateAccount({ status });
  } finally {
    ar.close();
  }
}

const chatName = (c: SrcChat, cfg: Config) =>
  displayName(c.name, cfg.show_numbers) ??
  (c.type === "status" ? "Status updates" : c.type === "group" ? "Unnamed group" : maskNumber(c.jid, cfg.show_numbers) || "Unknown");

function importChat(ar: Archive, cfg: Config, rows: SrcMessage[], chatId: string, chatDisplayName: string | null, sinceMs: number) {
  const keep = cfg.keep_history ? 1 : 0;
  const upsert = ar.db.prepare(
    `INSERT INTO messages (msg_id, chat_id, sent_at_ms_utc, from_me, sender_name, sender_number_masked, text, media_type,
       media_name, media_seconds, reply_to_msg_id, is_deleted) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(msg_id) DO UPDATE SET
       text = CASE WHEN excluded.is_deleted = 1 AND ${keep} = 1 THEN messages.text ELSE excluded.text END,
       is_deleted = excluded.is_deleted, sender_name = excluded.sender_name, sender_number_masked = excluded.sender_number_masked,
       media_type = excluded.media_type, media_name = excluded.media_name, media_seconds = excluded.media_seconds
     WHERE messages.text IS NOT excluded.text OR messages.is_deleted != excluded.is_deleted
       OR messages.sender_name IS NOT excluded.sender_name OR messages.media_name IS NOT excluded.media_name`,
  );
  let imported = 0;
  let removed = 0;
  ar.db.transaction(() => {
    for (const m of rows) {
      const deleted = m.msgType === DELETED_TYPE;
      const res = upsert.run(
        m.pk,
        chatId,
        m.sentAt,
        m.fromMe ? 1 : 0,
        m.fromMe ? null : (displayName(m.senderName, cfg.show_numbers) ?? chatDisplayName),
        m.senderJid ? maskNumber(m.senderJid, cfg.show_numbers) : null,
        deleted ? null : m.text,
        MEDIA[m.msgType] ?? null,
        m.mediaTitle ?? (m.mediaPath ? basename(m.mediaPath) : null),
        m.mediaSeconds,
        m.replyTo,
        deleted ? 1 : 0,
      );
      imported += res.changes;
    }
    // Mirror deletions inside the window: rows gone from WhatsApp go from the archive too (unless keep_history).
    const seen = new Set(rows.map((r) => r.pk));
    const existing = ar.db
      .query<{ msg_id: number }, [string, number]>("SELECT msg_id FROM messages WHERE chat_id = ? AND sent_at_ms_utc >= ?")
      .all(chatId, sinceMs);
    for (const { msg_id } of existing) {
      if (seen.has(msg_id)) continue;
      if (keep) ar.db.run("UPDATE messages SET is_deleted = 1 WHERE msg_id = ? AND is_deleted = 0", [msg_id]);
      else ar.db.run("DELETE FROM messages WHERE msg_id = ?", [msg_id]);
      removed++;
    }
  })();
  return { imported, removed };
}

function syncSource(src: Source, cfg: Config): SyncResult {
  const prevId = cfg.sources[src.folder];
  if (src.status !== "ok") {
    markStatus(prevId, src.status);
    return { folder: src.folder, status: src.status, accountId: prevId, detail: src.detail };
  }
  return withSnapshot(src.dbPath!, (db): SyncResult => {
    const schema = readSchema(db);
    if (schema.missing.length) {
      markStatus(prevId, "schema_changed");
      return { folder: src.folder, status: "schema_changed", accountId: prevId, detail: `missing: ${schema.missing.join(", ")}` };
    }
    const own = ownJid(src.folder) ?? `store:${storeUuid(db) ?? src.folder}`;
    const accountId = sha256(own).slice(0, 12);
    let switchedFrom: string | undefined;
    if (prevId && prevId !== accountId) {
      // Account switch: never merge two accounts. Old archive is kept and frozen.
      markStatus(prevId, "switched_out");
      switchedFrom = prevId;
    }
    if (prevId !== accountId) {
      cfg.sources[src.folder] = accountId;
      saveConfig(cfg);
    }
    const ar = new Archive(accountId);
    try {
      const type = accountTypeOf(src.folder);
      ar.ensureAccount({
        label: `${type === "business" ? "Business" : "WhatsApp"} ${accountId.slice(0, 4)}`,
        account_type: type,
        source_folder: src.folder,
        created_at: now(),
      });
      const t = now();
      const srcChats = readChats(db);
      const upsertChat = ar.db.prepare(
        `INSERT INTO chats (chat_id, source_jid_hash, source_pk, name, type, last_message_at, updated_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(chat_id) DO UPDATE SET source_pk = excluded.source_pk, name = excluded.name, type = excluded.type,
           last_message_at = excluded.last_message_at, updated_at = excluded.updated_at`,
      );
      const byHash = new Map<string, SrcChat>();
      ar.db.transaction(() => {
        for (const c of srcChats) {
          const h = ar.jidHash(c.jid);
          byHash.set(h, c);
          upsertChat.run(ar.chatIdFor(c.jid), h, c.pk, chatName(c, cfg), c.type, c.lastMessageAt, t);
        }
      })();
      let imported = 0;
      let removed = 0;
      const windowStart = t - cfg.edit_window_days * 86_400_000;
      for (const chat of ar.chats().filter((c) => c.allowed)) {
        const sc = byHash.get(chat.source_jid_hash);
        if (!sc) continue;
        const sinceMs = chat.synced_until === 0 ? 0 : Math.min(chat.synced_until, windowStart);
        const rows = readMessages(db, schema, sc.pk, sinceMs === 0 ? -1e12 : msToCoreData(sinceMs));
        const r = importChat(ar, cfg, rows, chat.chat_id, sc.type === "direct" ? chat.name : null, sinceMs);
        imported += r.imported;
        removed += r.removed;
        ar.db.run("UPDATE chats SET synced_until = ? WHERE chat_id = ?", [t, chat.chat_id]);
      }
      ar.updateAccount({ last_sync_at: t, status: "ok", source_schema_fingerprint: schema.fingerprint });
      return { folder: src.folder, status: "ok", accountId, switchedFrom, chats: srcChats.length, imported, removed };
    } finally {
      ar.close();
    }
  });
}

export function syncAll(): SyncResult[] {
  if (isPaused()) return [{ folder: "", status: "paused" }];
  const r = withLock(() => {
    const sources = findSources();
    if (!sources.length) return [{ folder: "", status: "not_found" as const }];
    const cfg = loadConfig();
    return sources.map((s) => syncSource(s, cfg));
  });
  return r === "locked" ? [{ folder: "", status: "locked" }] : r;
}
