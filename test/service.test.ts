import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../src/archive";
import { makeFixture } from "../src/fixture";
import { chatlensDir } from "../src/paths";
import { plistPath, SYNC_LABEL } from "../src/service";
import { syncAll } from "../src/sync";
import { runTool } from "../src/tools";
import { tempHome } from "./helpers";
import { setup as setupFixture } from "./mcp-helpers";

const ROOT = `${import.meta.dir}/..`;
const CLI = `${ROOT}/src/cli.ts`;
let cleanup = () => {};
afterEach(() => cleanup());
const run = (args: string[], stdin?: string) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { env: process.env, stdin: stdin ? Buffer.from(stdin) : undefined });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

// ---- T4.1
test("service install writes a valid launchd plist; status; uninstall", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  expect(run(["service", "install"]).out).toContain("every 60 seconds");
  const p = plistPath(SYNC_LABEL);
  expect(Bun.spawnSync(["plutil", "-lint", p]).exitCode).toBe(0);
  const xml = readFileSync(p, "utf8");
  expect(xml).toContain("<key>StartInterval</key><integer>60</integer>");
  expect(xml).toMatch(/<string>sync<\/string>\s*<string>--once<\/string>/);
  expect(run(["service", "status"]).out).toContain("sync service: installed");
  expect(run(["service", "uninstall"]).out).toContain("removed");
  expect(existsSync(p)).toBe(false);
});

test("lock file: a running sync blocks a second one; a stale lock is taken over", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  makeFixture(h.dir);
  mkdirSync(chatlensDir(), { recursive: true });
  writeFileSync(join(chatlensDir(), "sync.lock"), String(process.pid));
  expect(syncAll()[0]!.status).toBe("locked");
  writeFileSync(join(chatlensDir(), "sync.lock"), "999999");
  expect(syncAll()[0]!.status).toBe("ok");
  expect(existsSync(join(chatlensDir(), "sync.lock"))).toBe(false);
});

// ---- T4.2
test("built binaries pass doctor --fixture; install script; uninstall", () => {
  const out = mkdtempSync(join(tmpdir(), "chatlens-build-"));
  try {
    for (const arch of ["arm64", "x64"]) {
      const bin = join(out, `chatlens-darwin-${arch}`);
      const b = Bun.spawnSync(["bun", "build", "--compile", `--target=bun-darwin-${arch}`, `${ROOT}/src/cli.ts`, "--outfile", bin], { cwd: ROOT });
      expect(b.exitCode).toBe(0);
      if (arch === "x64" && Bun.spawnSync(["arch", "-x86_64", "/usr/bin/true"]).exitCode !== 0) continue; // no Rosetta
      const cmd = arch === "x64" ? ["arch", "-x86_64", bin] : [bin];
      const d = Bun.spawnSync([...cmd, "doctor", "--fixture"], { env: process.env });
      expect(d.stdout.toString()).toContain("doctor: all");
      expect(d.exitCode).toBe(0);
    }
    // install.sh copies the binary for this Mac
    const h = tempHome();
    cleanup = h.cleanup;
    mkdirSync(join(out, "dist"));
    const arch = process.arch === "arm64" ? "arm64" : "x64";
    Bun.spawnSync(["cp", join(out, `chatlens-darwin-${arch}`), join(out, "dist", `chatlens-darwin-${arch}`)]);
    Bun.spawnSync(["cp", `${ROOT}/install.sh`, out]);
    const bindir = join(h.dir, "bin");
    const inst = Bun.spawnSync(["sh", join(out, "install.sh")], { env: { ...process.env, CHATLENS_BIN_DIR: bindir, CHATLENS_SKIP_SETUP: "1" } });
    expect(inst.exitCode).toBe(0);
    expect(Bun.spawnSync([join(bindir, "chatlens"), "version"]).stdout.toString().trim()).toMatch(/^\d+\.\d+\.\d+$/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 180_000);

test("uninstall removes service, agent entries and data; --keep-archive keeps archives", () => {
  const env = setupFixture();
  cleanup = env.cleanup;
  mkdirSync(join(env.dir, ".cursor"), { recursive: true });
  run(["connect", "cursor"]);
  run(["service", "install"]);
  run(["serve", "--show-token"]);
  const keep = run(["uninstall", "--keep-archive"]);
  expect(keep.out).toContain("Archives kept");
  expect(existsSync(plistPath(SYNC_LABEL))).toBe(false);
  expect(JSON.parse(readFileSync(join(env.dir, ".cursor/mcp.json"), "utf8")).mcpServers).toBeUndefined();
  expect(Archive.exists(env.accountId)).toBe(true);
  expect(existsSync(join(chatlensDir(), "http-token"))).toBe(false);
  run(["uninstall"]);
  expect(existsSync(chatlensDir())).toBe(false);
});

// ---- T4.3
test("setup with no Full Disk Access shows the fix, opens the pane, waits, then fails clearly", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  makeFixture(h.dir, { broken: "no_access" });
  const r = run(["setup", "--wait", "1"]);
  expect(r.code).toBe(1);
  expect(r.out).toContain("Full Disk Access");
  expect(r.out).toContain("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
  expect(r.out).toContain("Still no Full Disk Access");
});

test("setup continues once access is granted, lets the user pick chats", async () => {
  const h = tempHome();
  cleanup = h.cleanup;
  const f = makeFixture(h.dir, { broken: "no_access" });
  const proc = Bun.spawn(["bun", CLI, "setup", "--wait", "20"], { env: process.env, stdin: "pipe", stdout: "pipe" });
  await Bun.sleep(1500);
  chmodSync(f.folder, 0o755); // the user turns on Full Disk Access
  proc.stdin.write("1\nn\nn\n");
  proc.stdin.end();
  const out = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  expect(out).toContain("OK: ChatLens can read the WhatsApp folder");
  expect(out).toContain("1 chat(s) allowed");
  expect(run(["chats"]).out).toContain("[allowed]");
});

// ---- T4.4
test("format change: sync stops, archive is kept, status and message are clear", () => {
  const env = setupFixture();
  cleanup = env.cleanup;
  const before = new Archive(env.accountId).counts().messages;
  expect(before).toBeGreaterThan(0);
  for (const [broken, status] of [
    ["not_sqlite", "unreadable_format"],
    ["missing_column", "schema_changed"],
  ] as const) {
    makeFixture(env.dir, { broken });
    const r = run(["sync"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(status);
    expect(r.out).toContain("existing archive is kept");
    const ar = new Archive(env.accountId);
    expect(ar.counts().messages).toBe(before);
    expect(ar.account()!.status).toBe(status);
    ar.close();
    const accounts = runTool("list_accounts", {}, { transport: "cli" });
    expect(accounts.text).toContain(status);
    expect(runTool("read_chat", { chat: env.ids.alpha }, { transport: "cli" }).isError).toBe(false); // archive still readable
  }
});
