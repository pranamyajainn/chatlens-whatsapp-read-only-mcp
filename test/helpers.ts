import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_NOW } from "../src/fixture";

/** Fresh temp HOME with CHATLENS_NOW pinned. Returns a cleanup function that restores env. */
export function tempHome() {
  const dir = mkdtempSync(join(tmpdir(), "chatlens-test-"));
  const saved = { HOME: process.env.HOME, CHATLENS_HOME: process.env.CHATLENS_HOME, CHATLENS_NOW: process.env.CHATLENS_NOW };
  process.env.HOME = dir;
  delete process.env.CHATLENS_HOME;
  process.env.CHATLENS_NOW = FIXTURE_NOW;
  process.env.CHATLENS_NO_KEYCHAIN = "1";
  process.env.CHATLENS_NO_LAUNCHCTL = "1";
  process.env.CHATLENS_NO_OPEN = "1";
  const cleanup = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    unlockAll(dir);
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, cleanup };
}

/** Restore permissions so a no_access fixture can be removed. */
function unlockAll(dir: string) {
  if (!existsSync(dir)) return;
  try {
    chmodSync(dir, 0o700);
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) unlockAll(join(dir, e.name));
  } catch {}
}
