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
}

export type DeviceToServer =
  | { type: "hello"; version: string; accounts: AccountInfo[] }
  | { type: "result"; id: string; isError: boolean; text: string; meta: CallMeta };

export type ServerToDevice = { type: "call"; id: string; tool: string; args: Record<string, unknown>; profile: string | null; client: string };
