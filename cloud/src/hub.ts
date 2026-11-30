// One Durable Object per ChatLens user: device registry, device WebSockets, relay, activity (metadata only).
// Message content passes through memory only. It is never stored or logged.
import { DurableObject } from "cloudflare:workers";
import type { AccountInfo, CallMeta, DeviceToServer, ServerToDevice } from "../../src/protocol";
import { ALLOW_CHAT, REMOTE_TOOLS } from "../../src/tool-defs";

export interface GrantProps {
  userId: string;
  devices: "all" | string[];
  profile: string | null;
  clientName: string;
  /** The owner let this app approve chats with the app's own Allow button (allow_chat). Missing on grants made before this existed: treated as on. */
  approveInApp?: boolean;
}

export interface Device {
  id: string;
  name: string;
  tokenHash: string;
  remoteEnabled: boolean;
  createdAt: number;
  lastSeen: number | null;
  accounts: AccountInfo[];
}
export type PublicDevice = Omit<Device, "tokenHash"> & { online: boolean };

export interface Activity {
  ts: number;
  client: string;
  tool: string;
  device: string;
  accounts: string[];
  chat_ids: string[];
  count: number;
  ok: boolean;
}

export interface ToolAnswer {
  text: string;
  isError: boolean;
}

/** A pending "may this app read this chat?" question for the owner. Deleted once answered, or after an hour. */
export interface Approval {
  id: string;
  deviceId: string;
  deviceName: string;
  chatId: string;
  chatName: string;
  client: string;
  profile?: string | null;
  created: number;
}
const APPROVAL_TTL_MS = 3_600_000;

const TOOL_NAMES = [...REMOTE_TOOLS, ALLOW_CHAT].map((t) => t.name);
const MAX_ACTIVITY = 500;

export class UserHub extends DurableObject<Env> {
  private pending = new Map<string, { resolve: (r: ToolAnswer & { meta?: CallMeta }) => void; timer: ReturnType<typeof setTimeout> }>();
  private hits = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The Mac's 30-second keepalive is answered without waking this object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private async load(): Promise<Device[]> {
    return (await this.ctx.storage.get<Device[]>("devices")) ?? [];
  }
  private save(d: Device[]) {
    return this.ctx.storage.put("devices", d);
  }
  // A socket the hub closed stays listed until the Mac confirms; a dead Mac never does. Use open ones only.
  private live = (id: string) => this.ctx.getWebSockets(id).filter((ws) => ws.readyState === WebSocket.OPEN);
  private online = (id: string) => this.live(id).length > 0;

  async registerDevice(d: { id: string; name: string; tokenHash: string }) {
    const all = (await this.load()).filter((x) => x.id !== d.id);
    all.push({ ...d, remoteEnabled: false, createdAt: Date.now(), lastSeen: null, accounts: [] });
    await this.save(all);
  }

  async listDevices(): Promise<PublicDevice[]> {
    return (await this.load()).map(({ tokenHash: _, ...d }) => ({ ...d, online: this.online(d.id) }));
  }

  /** Dashboard half of the double opt-in. */
  async setRemote(id: string, on: boolean) {
    const all = await this.load();
    const d = all.find((x) => x.id === id);
    if (!d) return false;
    d.remoteEnabled = on;
    await this.save(all);
    return true;
  }

  async removeDevice(id: string) {
    await this.save((await this.load()).filter((x) => x.id !== id));
    for (const ws of this.ctx.getWebSockets(id)) ws.close(4001, "device removed");
  }

  async activity(): Promise<Activity[]> {
    return (await this.ctx.storage.get<Activity[]>("activity")) ?? [];
  }

  async deleteAll() {
    for (const ws of this.ctx.getWebSockets()) ws.close(4001, "account deleted");
    await this.ctx.storage.deleteAll();
  }

  /** WebSocket from a Mac. The Worker has already mapped the token to this user; we check its hash here. */
  async fetch(req: Request): Promise<Response> {
    const id = req.headers.get("x-device-id") ?? "";
    const hash = req.headers.get("x-token-hash") ?? "";
    const d = (await this.load()).find((x) => x.id === id);
    if (!d || d.tokenHash !== hash) return new Response("unknown device", { status: 401 });
    if (req.headers.get("upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    for (const old of this.ctx.getWebSockets(id)) old.close(4000, "replaced by a new connection");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server!, [id]);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: DeviceToServer;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (msg.type === "result" || msg.type === "allow_result") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      if (msg.type === "result") p.resolve({ text: String(msg.text), isError: !!msg.isError, meta: msg.meta });
      else p.resolve({ text: String(msg.text), isError: !msg.ok });
    } else if (msg.type === "hello") {
      const [id] = this.ctx.getTags(ws);
      const all = await this.load();
      const d = all.find((x) => x.id === id);
      if (!d) return;
      d.accounts = (msg.accounts ?? []).slice(0, 20).map((a) => ({
        account_id: String(a.account_id),
        label: String(a.label),
        type: String(a.type),
        last_sync_at: a.last_sync_at ?? null,
        status: String(a.status),
      }));
      d.lastSeen = Date.now();
      await this.save(all);
    }
  }

  async webSocketClose(ws: WebSocket) {
    const [id] = this.ctx.getTags(ws);
    const all = await this.load();
    const d = all.find((x) => x.id === id);
    if (d) {
      d.lastSeen = Date.now();
      await this.save(all);
    }
  }

  private limited(key: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < 60_000);
    recent.push(now);
    this.hits.set(key, recent);
    return recent.length > Number(this.env.RATE_LIMIT_PER_MIN || 120);
  }

  /** Send one message to a Mac and wait for its answer (same id), or time out. */
  private ask(d: Device, msg: ServerToDevice): Promise<ToolAnswer & { meta?: CallMeta }> {
    const ws = this.live(d.id).at(-1);
    if (!ws) {
      const seen = d.lastSeen ? new Date(d.lastSeen).toISOString() : "never";
      return Promise.resolve({ isError: true, text: `Device "${d.name}" is offline (last seen ${seen}). Check that the Mac is awake and remote is enabled on it.` });
    }
    const timeout = Number(this.env.RELAY_TIMEOUT_MS || 20_000);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(msg.id);
        resolve({ isError: true, text: `Device "${d.name}" did not answer within ${Math.round(timeout / 1000)} seconds.` });
      }, timeout);
      this.pending.set(msg.id, { resolve, timer });
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        clearTimeout(timer);
        this.pending.delete(msg.id);
        resolve({ isError: true, text: `Device "${d.name}" just disconnected. Try again in a few seconds.` });
      }
    });
  }

  async getApproval(id: string): Promise<Approval | null> {
    const a = await this.ctx.storage.get<Approval>(`approval:${id}`);
    if (!a) return null;
    if (Date.now() - a.created > APPROVAL_TTL_MS) {
      await this.ctx.storage.delete(`approval:${id}`);
      return null;
    }
    return a;
  }

  /** The owner clicked Allow or Deny on the approval page. Allow is passed to the Mac, which decides for itself. */
  async decideApproval(id: string, allow: boolean): Promise<ToolAnswer> {
    const a = await this.getApproval(id);
    if (!a) return { isError: true, text: "This approval link expired or was already used." };
    await this.ctx.storage.delete(`approval:${id}`);
    if (!allow) return { isError: false, text: `Not allowed. ${a.client} still can't read that chat.` };
    const d = (await this.load()).find((x) => x.id === a.deviceId);
    if (!d) return { isError: true, text: "That Mac is no longer paired." };
    const r = await this.allowOn(d, a.chatId, a.profile ?? null);
    const log = await this.activity();
    log.push({ ts: Date.now(), client: a.client, tool: "approve_chat", device: d.name, accounts: [], chat_ids: [a.chatId], count: 0, ok: !r.isError });
    await this.ctx.storage.put("activity", log.slice(-MAX_ACTIVITY));
    return { isError: r.isError, text: r.text };
  }

  /** Ask one Mac to allow one chat. The Mac checks ask mode, its own switches and the profile itself. */
  private allowOn(d: Device, chatId: string, profile: string | null): Promise<ToolAnswer & { meta?: CallMeta }> {
    if (!d.remoteEnabled) return Promise.resolve({ isError: true, text: `Remote access is turned off for "${d.name}" in the dashboard.` });
    return this.ask(d, { type: "allow", id: crypto.randomUUID(), chat_id: chatId, profile }).then((r) => ({
      ...r,
      meta: { chat_ids: [chatId], count: 0, accounts: [] },
    }));
  }

  private relay(d: Device, tool: string, args: Record<string, unknown>, props: GrantProps): Promise<ToolAnswer & { meta?: CallMeta }> {
    if (!d.remoteEnabled) return Promise.resolve({ isError: true, text: `Remote access is turned off for "${d.name}" in the ChatLens dashboard.` });
    return this.ask(d, { type: "call", id: crypto.randomUUID(), tool, args, profile: props.profile, client: props.clientName });
  }

  /** A remote MCP tool call, already authorized by OAuth for this user. */
  async call(props: GrantProps, clientId: string, tool: string, rawArgs: unknown, origin = ""): Promise<ToolAnswer> {
    // Defense in depth: this object belongs to one user; the token's user must match.
    if (this.ctx.id.name !== undefined && props.userId !== this.ctx.id.name) return { isError: true, text: "Wrong account." };
    if (this.limited(clientId)) return { isError: true, text: "Too many requests for this connection. Try again in a minute." };
    if (!TOOL_NAMES.includes(tool)) return { isError: true, text: `Unknown tool. ChatLens tools are read-only: ${TOOL_NAMES.join(", ")}.` };
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
    const all = await this.load();
    const scoped = props.devices === "all" ? all : all.filter((d) => props.devices.includes(d.id));

    if (tool === "list_devices") {
      const lines = scoped.map(
        (d) =>
          `${d.id} | ${d.name} | ${this.online(d.id) ? "online" : "offline"} | remote ${d.remoteEnabled ? "on" : "off"} | last seen ${d.lastSeen ? new Date(d.lastSeen).toISOString() : "never"} | accounts: ${d.accounts.map((a) => `${a.label} (${a.type}, ${a.status})`).join("; ") || "-"}`,
      );
      return { isError: false, text: ["list_devices: id | name | online | remote | last seen | accounts", ...(lines.length ? lines : ["(no devices)"])].join("\n") };
    }

    const { device, ...rest } = args;
    let targets = scoped;
    if (device !== undefined) {
      const q = String(device).toLowerCase();
      targets = scoped.filter((d) => d.id === device || d.name.toLowerCase() === q);
      if (!targets.length) return { isError: true, text: "That device is not in this connection's scope (or does not exist). Use list_devices." };
    }
    if (!targets.length) return { isError: true, text: "No paired Mac is in this connection's scope." };

    const inApp = props.approveInApp !== false;
    if (tool === "allow_chat") {
      if (!inApp) return { isError: true, text: "This connection can't approve chats itself. The owner can use the approval link that read_chat gave." };
      if (typeof rest.chat_id !== "string" || !rest.chat_id || rest.chat_id.length > 64) return { isError: true, text: "chat_id is required (from read_chat or list_chats)." };
    }
    const answers = await Promise.all(
      targets.map((d) => (tool === "allow_chat" ? this.allowOn(d, String(rest.chat_id), props.profile) : this.relay(d, tool, rest, props))),
    );
    // Ask mode: the Mac says the agent wants an unapproved chat → make a one-hour approval link for the owner.
    for (const [i, a] of answers.entries()) {
      const need = a.meta?.needs_approval;
      if (!need) continue;
      const d = targets[i]!;
      const approval: Approval = {
        id: [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""),
        deviceId: d.id,
        deviceName: d.name,
        chatId: String(need.chat_id),
        chatName: String(need.chat_name).slice(0, 200),
        client: props.clientName,
        profile: props.profile,
        created: Date.now(),
      };
      await this.ctx.storage.put(`approval:${approval.id}`, approval);
      const link = `Approval link for the owner (opens a page with an Allow button): ${origin}/approve/${approval.id}`;
      a.text += inApp
        ? `\n\nTo ask the owner, call allow_chat with chat_id "${approval.chatId}": they get an Allow button in this app. If no Allow button appears, give them this instead.\n${link}`
        : `\n\n${link}`;
    }
    const log = await this.activity();
    targets.forEach((d, i) => {
      const a = answers[i]!;
      log.push({
        ts: Date.now(),
        client: props.clientName,
        tool,
        device: d.name,
        accounts: (a.meta?.accounts ?? []).map(String),
        chat_ids: (a.meta?.chat_ids ?? []).map(String),
        count: Number(a.meta?.count ?? 0),
        ok: !a.isError,
      });
    });
    await this.ctx.storage.put("activity", log.slice(-MAX_ACTIVITY));
    if (answers.length === 1) return { text: answers[0]!.text, isError: answers[0]!.isError };
    return {
      isError: answers.every((a) => a.isError),
      text: answers.map((a, i) => `## Device: ${targets[i]!.name}\n${a.text}`).join("\n\n"),
    };
  }
}
