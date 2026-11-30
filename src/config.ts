import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chatlensDir } from "./paths";

export interface Config {
  timezone?: string;
  sync_interval_s: number;
  edit_window_days: number;
  keep_history: boolean;
  show_numbers: boolean;
  profiles: string[];
  http_port: number;
  /** "allowlist": only allowed chats exist for agents. "ask": agents see every chat's name and must get the owner's approval to read one. */
  access_mode: "allowlist" | "ask";
  remote: { url?: string; enabled: boolean; device_id?: string; device_name?: string };
  /** source folder → account id last seen there (account switch detection) */
  sources: Record<string, string>;
}

const DEFAULTS: Config = {
  sync_interval_s: 60,
  edit_window_days: 7,
  keep_history: false,
  show_numbers: false,
  profiles: [],
  http_port: 8765,
  access_mode: "allowlist",
  remote: { enabled: false },
  sources: {},
};

export const configPath = () => join(chatlensDir(), "config.json");

/** ~/.chatlens is private: folder 0700, files 0600. */
export function ensureDir(dir = chatlensDir()) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

export function writePrivate(path: string, content: string) {
  ensureDir(dirname(path));
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, path);
}

export function loadConfig(): Config {
  if (!existsSync(configPath())) return structuredClone(DEFAULTS);
  const raw = JSON.parse(readFileSync(configPath(), "utf8"));
  return { ...structuredClone(DEFAULTS), ...raw, remote: { ...DEFAULTS.remote, ...raw.remote } };
}

export function saveConfig(c: Config) {
  writePrivate(configPath(), `${JSON.stringify(c, null, 2)}\n`);
}

export const timezone = (c = loadConfig()) => c.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

const pausedFile = () => join(chatlensDir(), "PAUSED");
export const isPaused = () => existsSync(pausedFile());
export function setPaused(on: boolean) {
  if (on) writePrivate(pausedFile(), `${new Date().toISOString()}\n`);
  else rmSync(pausedFile(), { force: true });
}
