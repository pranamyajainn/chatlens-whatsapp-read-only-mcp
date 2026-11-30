// The complete ChatLens tool list. Every tool is read-only. There is no other tool, on any transport.
// Shared by the local MCP server and the ChatLens Cloud worker, so keep it dependency-free.

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const account = { type: "string", description: "Account id or label. Default: all accounts." } as const;
const time = (what: string) =>
  ({ type: "string", description: `${what}: ISO date/time (2026-11-30, 2026-11-30T14:00+05:30) or relative (30m, 24h, 7d, 2w).` }) as const;

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, object>; required?: string[]; additionalProperties: false };
  annotations: typeof READ_ONLY;
}

export const LOCAL_TOOLS: ToolDef[] = [
  {
    name: "list_chats",
    title: "List chats",
    description: "List the WhatsApp chats the owner allowed, newest activity first.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Filter by chat name (substring)." },
        active_since: time("Only chats with activity after this"),
        limit: { type: "integer", minimum: 1, maximum: 200, default: 30 },
        account,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "read_chat",
    title: "Read a chat",
    description:
      "Read messages of one allowed chat, oldest to newest. Without since/cursor it returns the latest messages; use next_cursor to page.",
    inputSchema: {
      type: "object",
      properties: {
        chat: { type: "string", description: "Chat id (from list_chats) or chat name." },
        since: time("Start"),
        until: time("End"),
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        cursor: { type: "string", description: "next_cursor from a previous call." },
        account,
      },
      required: ["chat"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "search_messages",
    title: "Search messages",
    description: "Full-text search across allowed chats. Results are ranked by relevance.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to search for." },
        chat: { type: "string", description: "Limit to one chat (id or name)." },
        from: { type: "string", description: 'Sender name (substring), or "me".' },
        since: time("Start"),
        until: time("End"),
        limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
        account,
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "recent_activity",
    title: "Recent activity",
    description: "Allowed chats with new messages since a time, with counts and the last few messages of each.",
    inputSchema: {
      type: "object",
      properties: {
        since: { ...time("Start"), default: "24h" },
        limit_chats: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        per_chat: { type: "integer", minimum: 0, maximum: 50, default: 5 },
        account,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_accounts",
    title: "List accounts",
    description: "WhatsApp accounts available here: label, type (personal/business/unknown), last sync, status.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
];

const device = { type: "string", description: "Device (Mac) id or name. Default: every device this connection may read." } as const;

/** Remote adds a device parameter to every tool, plus list_devices. */
export const REMOTE_TOOLS: ToolDef[] = [
  ...LOCAL_TOOLS.map((t) => ({ ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, device } } })),
  {
    name: "list_devices",
    title: "List devices",
    description: "Paired Macs this connection may read: name, online, last seen, WhatsApp accounts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
];

export const LOCAL_TOOL_NAMES = LOCAL_TOOLS.map((t) => t.name);
