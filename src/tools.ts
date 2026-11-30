// Tool logic, shared by every transport. Only chats that are allowed AND in the connection's profile are visible.
import { type Archive, type ChatRow, type MessageRow, hasWords, matchChats, openArchives } from "./archive";
import { audit } from "./audit";
import { isPaused, loadConfig, timezone } from "./config";
import { capLines, cleanText, formatMessage, formatTime, wrap } from "./format";
import { now } from "./paths";
import { LOCAL_TOOL_NAMES } from "./tool-defs";

export interface ToolContext {
  transport: "stdio" | "http" | "remote" | "cli";
  profile?: string;
  /** account bound to this connection (chatlens mcp --account) */
  account?: string;
  client?: string;
}

export interface ToolResult {
  text: string;
  isError: boolean;
  chatIds: string[];
  count: number;
  accounts: string[];
  /** ask mode: the agent wants a chat that isn't approved yet */
  needsApproval?: { chat_id: string; chat_name: string };
}

export const PAUSED_TEXT = "ChatLens is paused by its owner. No chats can be read until they run `chatlens resume`.";

class ToolError extends Error {}

type Args = Record<string, unknown>;
const optStr = (a: Args, k: string): string | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || v.length > 500) throw new ToolError(`${k} must be a string (max 500 characters)`);
  return v;
};
const optInt = (a: Args, k: string, def: number, min: number, max: number): number => {
  const v = a[k];
  if (v === undefined || v === null) return def;
  if (typeof v !== "number" || !Number.isInteger(v)) throw new ToolError(`${k} must be an integer`);
  return Math.min(max, Math.max(min, v));
};

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
/** ISO date/time or relative ("24h", "7d"). */
export function parseTime(s: string, field: string): number {
  const rel = /^(\d+)\s*([mhdw])$/i.exec(s.trim());
  if (rel) return now() - Number(rel[1]) * UNITS[rel[2]!.toLowerCase()]!;
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new ToolError(`${field}: can't read "${s}". Use an ISO date like 2026-11-30 or a relative time like 24h.`);
  return t;
}
const optTime = (a: Args, k: string) => {
  const s = optStr(a, k);
  return s === undefined ? undefined : parseTime(s, k);
};

type ScopedChat = ChatRow & { ar: Archive; label: string };
interface Scope {
  archives: Archive[];
  /** allowed (and in the profile): content can be read */
  visible: ScopedChat[];
  /** chats agents may know exist: = visible in allowlist mode; every chat (in the profile) in ask mode */
  known: ScopedChat[];
  ask: boolean;
}

function scope(ctx: ToolContext, account?: string): Scope {
  const archives = openArchives(ctx.account ?? account, { readonly: true });
  if (ctx.account && account) {
    // Bound to one account: an account argument can only narrow, never widen.
    const keep = archives.filter((a) => a.accountId.startsWith(account.toLowerCase()) || a.account()?.label.toLowerCase() === account.toLowerCase());
    for (const a of archives) if (!keep.includes(a)) a.close();
    archives.splice(0, archives.length, ...keep);
  }
  const ask = loadConfig().access_mode === "ask";
  const known = archives.flatMap((ar) => {
    const inProfile = ctx.profile ? ar.profileChats(ctx.profile) : null;
    const label = ar.account()?.label ?? ar.accountId;
    return ar
      .chats()
      .filter((c) => (ask || c.allowed === 1) && (!inProfile || inProfile.has(c.chat_id)))
      .map((c) => ({ ...c, ar, label }));
  });
  const visible = known.filter((c) => c.allowed === 1);
  return { archives, visible, known, ask };
}

function pickChat(s: Scope, q: string, among: ScopedChat[] = s.visible) {
  const m = matchChats(among, q);
  const kind = s.ask && among === s.known ? "chat" : "allowed chat";
  // The query is not echoed back: output only ever names chats this scope may name.
  if (!m.length) throw new ToolError(`No ${kind} matches that name or id. Use list_chats to see the chats you can read.`);
  if (m.length > 1)
    throw new ToolError(`${m.length} ${kind}s match. Use a chat id: ${m.map((c) => `${c.chat_id} (${cleanText(c.name ?? "")})`).join(", ")}`);
  return m[0]!;
}

const placeholders = (n: number) => Array(n).fill("?").join(",");

interface Cursor {
  d: "before" | "after";
  t: number;
  id: number;
}
const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");
function decodeCursor(s: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(s, "base64url").toString());
    if ((c.d === "before" || c.d === "after") && Number.isFinite(c.t) && Number.isInteger(c.id)) return c;
  } catch {}
  throw new ToolError("cursor is not valid; use next_cursor from a previous read_chat result");
}

type Out = { title: string; lines: string[]; notes?: string[]; chatIds: string[]; needsApproval?: ToolResult["needsApproval"] };

function listChats(a: Args, s: Scope, tz: string): Out {
  const q = optStr(a, "query")?.toLowerCase();
  const since = optTime(a, "active_since");
  const limit = optInt(a, "limit", 30, 1, 200);
  const all = s.known
    .filter((c) => (!q || (c.name ?? "").toLowerCase().includes(q) || hasWords(c.name, q)) && (since === undefined || (c.last_message_at ?? 0) >= since))
    .sort((x, y) => (y.last_message_at ?? 0) - (x.last_message_at ?? 0));
  const rows = all.slice(0, limit);
  const more = all.length > rows.length ? [`${all.length - rows.length} more chat(s) match. Narrow with query (words of the name) or active_since, or raise limit.`] : [];
  return {
    title: `list_chats: ${rows.length} of ${all.length} chat(s). Columns: chat_id | name | type | last message | allowed | account`,
    lines: rows.map(
      (c) =>
        `${c.chat_id} | ${cleanText(c.name ?? "")} | ${c.type} | ${c.last_message_at ? formatTime(c.last_message_at, tz) : "-"} | ${c.allowed ? "allowed" : "needs approval"} | ${cleanText(c.label)}`,
    ),
    notes: [...more, ...(s.ask ? ['Chats marked "needs approval": call read_chat on one and ChatLens asks the owner to approve it.'] : [])],
    chatIds: rows.map((c) => c.chat_id),
  };
}

function readChat(a: Args, s: Scope, tz: string, transport: ToolContext["transport"]): Out {
  const q = optStr(a, "chat");
  if (!q) throw new ToolError("chat is required (chat id or name)");
  const chat = pickChat(s, q, s.known);
  if (!chat.allowed)
    return {
      title: "read_chat: this chat is not shared yet",
      lines: [`chat: ${cleanText(chat.name ?? "")} (${chat.type}, ${chat.chat_id})`, "Its messages can be read only after the owner approves it."],
      notes: [
        transport === "remote"
          ? "How to get the owner's approval follows. After they allow it, call read_chat again."
          : `Ask the owner to approve it on their Mac: chatlens allow ${chat.chat_id} (then call read_chat again in about a minute).`,
      ],
      chatIds: [chat.chat_id],
      needsApproval: { chat_id: chat.chat_id, chat_name: chat.name ?? "" },
    };
  const since = optTime(a, "since");
  const until = optTime(a, "until");
  const limit = optInt(a, "limit", 50, 1, 200);
  const cursorArg = optStr(a, "cursor");
  const cur = cursorArg ? decodeCursor(cursorArg) : undefined;
  const forward = cur ? cur.d === "after" : since !== undefined;
  const where = ["chat_id = ?"];
  const params: (string | number)[] = [chat.chat_id];
  if (since !== undefined) where.push("sent_at_ms_utc >= ?") && params.push(since);
  if (until !== undefined) where.push("sent_at_ms_utc < ?") && params.push(until);
  if (cur) {
    where.push(cur.d === "after" ? "(sent_at_ms_utc, msg_id) > (?, ?)" : "(sent_at_ms_utc, msg_id) < (?, ?)");
    params.push(cur.t, cur.id);
  }
  const order = forward ? "ASC" : "DESC";
  const rows = chat.ar.db
    .query<MessageRow, (string | number)[]>(
      `SELECT * FROM messages WHERE ${where.join(" AND ")} ORDER BY sent_at_ms_utc ${order}, msg_id ${order} LIMIT ?`,
    )
    .all(...params, limit + 1);
  let more = rows.length > limit;
  const page = rows.slice(0, limit); // in query order: forward = oldest first, backward = newest first
  const { kept, cut } = capLines(page.map((m) => formatMessage(m, tz)));
  more ||= cut;
  const keptRows = page.slice(0, kept.length);
  if (!forward) {
    kept.reverse();
    keptRows.reverse();
  }
  const edge = forward ? keptRows.at(-1) : keptRows[0];
  const notes: string[] = [];
  if (more && edge)
    notes.push(
      `next_cursor: ${encodeCursor({ d: forward ? "after" : "before", t: edge.sent_at_ms_utc, id: edge.msg_id })} (${forward ? "newer" : "older"} messages; pass as cursor)`,
    );
  if (cut) notes.push("Result shortened to stay under about 8,000 tokens.");
  return {
    title: `read_chat: ${kept.length} message(s) from chat ${chat.chat_id} (account "${cleanText(chat.label)}"), oldest first`,
    lines: [`chat: ${cleanText(chat.name ?? "")} (${chat.type})`, ...kept],
    notes,
    chatIds: [chat.chat_id],
  };
}

/** Each word as an FTS5 string literal, so user input can't use FTS syntax. */
const ftsQuery = (q: string) =>
  q
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `"${w.replaceAll('"', '""')}"`)
    .join(" ");

function searchMessages(a: Args, s: Scope, tz: string): Out {
  const q = optStr(a, "query")?.trim();
  if (!q) throw new ToolError("query is required");
  const chatQ = optStr(a, "chat");
  const from = optStr(a, "from")?.toLowerCase();
  const since = optTime(a, "since");
  const until = optTime(a, "until");
  const limit = optInt(a, "limit", 30, 1, 100);
  const chats = chatQ ? [pickChat(s, chatQ)] : s.visible;
  const hits: Array<{ m: MessageRow; rank: number; name: string }> = [];
  for (const ar of s.archives) {
    const mine = chats.filter((c) => c.ar === ar);
    if (!mine.length) continue;
    const where = ["messages_fts MATCH ?", `m.chat_id IN (${placeholders(mine.length)})`];
    const params: (string | number)[] = [ftsQuery(q), ...mine.map((c) => c.chat_id)];
    if (since !== undefined) where.push("m.sent_at_ms_utc >= ?") && params.push(since);
    if (until !== undefined) where.push("m.sent_at_ms_utc < ?") && params.push(until);
    if (from === "me") where.push("m.from_me = 1");
    else if (from) where.push("lower(coalesce(m.sender_name, '')) LIKE ?") && params.push(`%${from}%`);
    const names = new Map(mine.map((c) => [c.chat_id, c.name ?? ""]));
    const rows = ar.db
      .query<MessageRow & { rank: number }, (string | number)[]>(
        `SELECT m.*, bm25(messages_fts) AS rank FROM messages_fts JOIN messages m ON m.msg_id = messages_fts.rowid
         WHERE ${where.join(" AND ")} ORDER BY rank LIMIT ?`,
      )
      .all(...params, limit);
    for (const r of rows) hits.push({ m: r, rank: r.rank, name: names.get(r.chat_id)! });
  }
  hits.sort((x, y) => x.rank - y.rank);
  const top = hits.slice(0, limit);
  const { kept, cut } = capLines(top.map((h) => formatMessage(h.m, tz, h.name)));
  return {
    title: `search_messages: ${kept.length} result(s), best match first. Format: [time] chat | sender: text`,
    lines: kept,
    notes: [
      ...(cut ? ["Result shortened to stay under about 8,000 tokens. Narrow the search."] : []),
      ...(s.ask && s.known.length > s.visible.length ? ["Only approved chats are searched. Use list_chats to find others; read_chat asks the owner to approve one."] : []),
    ],
    chatIds: [...new Set(top.slice(0, kept.length).map((h) => h.m.chat_id))],
  };
}

function recentActivity(a: Args, s: Scope, tz: string): Out {
  const since = parseTime(optStr(a, "since") ?? "24h", "since");
  const limitChats = optInt(a, "limit_chats", 20, 1, 100);
  const perChat = optInt(a, "per_chat", 5, 0, 50);
  const active = s.visible
    .map((c) => {
      const n = c.ar.db
        .query<{ n: number; last: number | null }, [string, number]>(
          "SELECT count(*) n, max(sent_at_ms_utc) last FROM messages WHERE chat_id = ? AND sent_at_ms_utc >= ?",
        )
        .get(c.chat_id, since)!;
      return { c, n: n.n, last: n.last ?? 0 };
    })
    .filter((x) => x.n > 0)
    .sort((x, y) => y.last - x.last)
    .slice(0, limitChats);
  const lines: string[] = [];
  for (const { c, n } of active) {
    lines.push(`== ${cleanText(c.name ?? "")} (${c.chat_id}, ${c.type}, account "${cleanText(c.label)}"): ${n} new message(s)`);
    if (!perChat) continue;
    const last = c.ar.db
      .query<MessageRow, [string, number, number]>(
        "SELECT * FROM messages WHERE chat_id = ? AND sent_at_ms_utc >= ? ORDER BY sent_at_ms_utc DESC, msg_id DESC LIMIT ?",
      )
      .all(c.chat_id, since, perChat)
      .reverse();
    lines.push(...last.map((m) => formatMessage(m, tz)));
  }
  const { kept, cut } = capLines(lines);
  return {
    title: `recent_activity: ${active.length} chat(s) with messages since ${formatTime(since, tz)}`,
    lines: kept,
    notes: cut ? ["Result shortened to stay under about 8,000 tokens. Use a later since or fewer per_chat."] : [],
    chatIds: active.map((x) => x.c.chat_id),
  };
}

function listAccounts(s: Scope, tz: string): Out {
  return {
    title: "list_accounts: account_id | label | type | last sync | status",
    lines: s.archives.map((ar) => {
      const a = ar.account();
      return `${ar.accountId} | ${cleanText(a?.label ?? "")} | ${a?.account_type} | ${a?.last_sync_at ? formatTime(a.last_sync_at, tz) : "never"} | ${a?.status}`;
    }),
    chatIds: [],
  };
}

export function runTool(name: string, args: Args, ctx: ToolContext): ToolResult {
  const meta = { transport: ctx.transport, client: ctx.client, profile: ctx.profile, tool: name };
  if (isPaused()) {
    audit({ ...meta, accounts: [], chat_ids: [], count: 0, ok: false, error: "paused" });
    return { text: PAUSED_TEXT, isError: true, chatIds: [], count: 0, accounts: [] };
  }
  if (!LOCAL_TOOL_NAMES.includes(name))
    return { text: `Unknown tool: ${cleanText(name)}. ChatLens tools are read-only: ${LOCAL_TOOL_NAMES.join(", ")}.`, isError: true, chatIds: [], count: 0, accounts: [] };
  let s: Scope | undefined;
  try {
    if (args === null || typeof args !== "object" || Array.isArray(args)) throw new ToolError("arguments must be an object");
    const tz = timezone(loadConfig());
    s = scope(ctx, name === "list_accounts" ? undefined : optStr(args, "account"));
    const out =
      name === "list_chats"
        ? listChats(args, s, tz)
        : name === "read_chat"
          ? readChat(args, s, tz, ctx.transport)
          : name === "search_messages"
            ? searchMessages(args, s, tz)
            : name === "recent_activity"
              ? recentActivity(args, s, tz)
              : listAccounts(s, tz);
    const count = out.needsApproval ? 0 : out.lines.filter((l) => l.startsWith("[")).length || out.lines.length;
    const accounts = s.archives.map((a) => a.accountId);
    audit({ ...meta, accounts, chat_ids: out.chatIds, count, ok: !out.needsApproval, error: out.needsApproval ? "needs_approval" : undefined });
    return { text: wrap(out.title, out.lines, out.notes), isError: false, chatIds: out.chatIds, count, accounts, needsApproval: out.needsApproval };
  } catch (e) {
    const known = e instanceof ToolError;
    audit({ ...meta, accounts: s?.archives.map((a) => a.accountId) ?? [], chat_ids: [], count: 0, ok: false, error: known ? "bad_request" : "internal" });
    // Error text can include chat names → keep the untrusted-content framing.
    return { text: wrap("error", [known ? e.message : "Internal error while reading the archive."]), isError: true, chatIds: [], count: 0, accounts: [] };
  } finally {
    for (const a of s?.archives ?? []) a.close();
  }
}
