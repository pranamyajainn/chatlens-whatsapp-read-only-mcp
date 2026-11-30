import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scan } from "../scripts/secret-scan";

const ROOT = `${import.meta.dir}/..`;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// security test #1
test("no WhatsApp client libraries in the lockfile; the core reader has no network code", () => {
  const lock = read("bun.lock").toLowerCase();
  for (const bad of ["whatsmeow", "baileys", "whiskeysockets", "whatsapp-web.js", "venom-bot", "wppconnect", "whatsapp-api", "open-wa"])
    expect(lock).not.toContain(bad);
  for (const f of ["src/source.ts", "src/archive.ts", "src/sync.ts", "src/fixture.ts", "src/paths.ts", "src/config.ts"]) {
    const src = read(f);
    expect(src).not.toMatch(/node:(net|http|https|dgram|tls|dns)\b|\bfetch\(|WebSocket|Bun\.(serve|connect|listen)|XMLHttpRequest/);
  }
});

// security test #12
test("dependencies are pinned, lockfile is committed, no install scripts are trusted", () => {
  expect(Bun.spawnSync(["git", "ls-files", "--error-unmatch", "bun.lock"], { cwd: ROOT }).exitCode).toBe(0);
  for (const p of ["package.json", "cloud/package.json"]) {
    const pkg = JSON.parse(read(p));
    for (const deps of [pkg.dependencies ?? {}, pkg.devDependencies ?? {}])
      for (const [name, v] of Object.entries(deps)) expect(`${name}@${v}`).toMatch(/@\d+\.\d+\.\d+(-[\w.]+)?$/);
    expect(pkg.trustedDependencies).toBeUndefined();
  }
  expect(read("scripts/ci.sh")).toContain("bun install --frozen-lockfile");
});

// security test #16
test("secret scan passes on the repo and catches planted secrets; .env is ignored; pre-commit hook runs it", () => {
  const r = Bun.spawnSync(["bun", "scripts/secret-scan.ts"], { cwd: ROOT });
  expect(r.stdout.toString()).toContain("files clean");
  expect(r.exitCode).toBe(0);
  const dir = mkdtempSync(join(tmpdir(), "chatlens-scan-"));
  try {
    const f = join(dir, "leak.txt");
    writeFileSync(f, `key = ${"sk-ant-"}${"a".repeat(40)}\n${"-----BEGIN "}PRIVATE KEY-----\n`);
    expect(scan([f]).length).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect(read(".gitignore")).toMatch(/^\.env$/m);
  expect(read(".githooks/pre-commit")).toContain("secret-scan.ts --staged");
  expect(Bun.spawnSync(["git", "config", "core.hooksPath"], { cwd: ROOT }).stdout.toString().trim()).toBe(".githooks");
});

// CLAUDE.md rule 6: no real-looking phone numbers in the repo (fixture numbers all use the invalid 91 0… prefix)
test("no valid-looking Indian mobile numbers in tracked files", () => {
  const files = Bun.spawnSync(["git", "ls-files"], { cwd: ROOT }).stdout.toString().split("\n").filter((f) => /\.(ts|md|json|jsonc|sh)$/.test(f));
  for (const f of files) {
    if (f === "bun.lock") continue;
    const hits = read(f).match(/\b91[6-9]\d{9}\b/g) ?? [];
    expect(`${f}: ${hits.join(",")}`).toBe(`${f}: `);
  }
});
