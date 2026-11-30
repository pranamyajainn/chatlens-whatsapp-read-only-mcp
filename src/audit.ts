// Local audit log: JSON lines, metadata only (never arguments or message text). Rotated at 5 MB.
import { appendFileSync, chmodSync, existsSync, readFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { ensureDir } from "./config";
import { chatlensDir } from "./paths";

export interface AuditEntry {
  ts: string;
  transport: string;
  client?: string;
  profile?: string;
  tool: string;
  accounts: string[];
  chat_ids: string[];
  count: number;
  ok: boolean;
  error?: string;
}

export const auditPath = () => join(chatlensDir(), "audit.log");
const MAX_BYTES = 5 * 1024 * 1024;

export function audit(e: Omit<AuditEntry, "ts">) {
  ensureDir();
  const p = auditPath();
  if (existsSync(p) && statSync(p).size > MAX_BYTES) renameSync(p, `${p}.1`);
  appendFileSync(p, `${JSON.stringify({ ts: new Date().toISOString(), ...e })}\n`, { mode: 0o600 });
  chmodSync(p, 0o600);
}

export function readAudit(limit = 50): AuditEntry[] {
  if (!existsSync(auditPath())) return [];
  return readFileSync(auditPath(), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .slice(-limit)
    .map((l) => JSON.parse(l));
}
