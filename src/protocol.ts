// Messages between a Mac (`chatlens remote run`) and its ChatLens Cloud relay. Dependency-free; used by both sides.
export const RELAY_PATH = "/api/device/connect";

export interface AccountInfo {
  account_id: string;
  label: string;
  type: string;
  last_sync_at: number | null;
  status: string;
}

export interface CallMeta {
  chat_ids: string[];
  count: number;
  accounts: string[];
  /** ask mode: the agent wants a chat the owner hasn't approved yet */
  needs_approval?: { chat_id: string; chat_name: string };
}

export type DeviceToServer =
  | { type: "hello"; version: string; accounts: AccountInfo[] }
  | { type: "result"; id: string; isError: boolean; text: string; meta: CallMeta }
  | { type: "allow_result"; id: string; ok: boolean; text: string };

export type ServerToDevice =
  | { type: "call"; id: string; tool: string; args: Record<string, unknown>; profile: string | null; client: string }
  /** The owner clicked Allow on an approval link in the dashboard. Honoured only in ask mode. */
  | { type: "allow"; id: string; chat_id: string; profile?: string | null };
