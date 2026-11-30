import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AGENTS, chatlensCommand, connectAgent } from "../src/connect";
import { tempHome } from "./helpers";

const CLI = `${import.meta.dir}/../src/cli.ts`;
let cleanup = () => {};
afterEach(() => cleanup());
const run = (args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, ...args], { env: process.env });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

/** Sample configs as each agent would have them, each with another server already present. */
function seed(home: string) {
  const files: Record<string, string> = {};
  for (const a of AGENTS) {
    const f = join(home, a.file);
    mkdirSync(join(home, a.detect), { recursive: true });
    mkdirSync(dirname(f), { recursive: true });
    const content =
      a.format === "toml"
        ? 'model = "o4"\n\n[mcp_servers.other]\ncommand = "other"\nargs = []\n'
        : `${JSON.stringify({ theme: "dark", ...a.key!.reduceRight<object>((inner, k) => ({ [k]: inner }), { other: { command: "other", args: [] } }) }, null, 2)}\n`;
    writeFileSync(f, content);
    files[a.id] = content;
  }
  return files;
}
const backups = (home: string) =>
  AGENTS.flatMap((a) => readdirSync(dirname(join(home, a.file))).filter((n) => n.includes(".chatlens-backup-")));

test("connect --all adds entries with backups, is idempotent, disconnect restores", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  const original = seed(h.dir);
  const first = run(["connect", "--all"]);
  expect(first.code).toBe(0);
  const verified = AGENTS.filter((a) => a.verified);
  for (const a of verified) expect(first.out).toContain(`${a.label}: added`);
  expect(first.out).toContain("Windsurf (legacy path): print-only");
  expect(backups(h.dir)).toHaveLength(verified.length);
  const { command } = chatlensCommand();
  for (const a of verified) {
    const text = readFileSync(join(h.dir, a.file), "utf8");
    expect(text).toContain("chatlens");
    expect(text).toContain("other"); // other servers untouched
    if (a.format === "json") {
      const obj = JSON.parse(text);
      expect(obj.theme).toBe("dark");
      const e = a.key!.reduce((o, k) => o[k], obj).chatlens;
      if (a.id === "opencode") expect(e).toEqual({ type: "local", command: [command, expect.any(String), "mcp"] });
      else expect(e).toMatchObject({ command, args: [expect.stringMatching(/cli\.ts$/), "mcp"] });
    } else expect(text).toMatch(/\[mcp_servers\.chatlens\]\ncommand = ".+"\nargs = \[".+","mcp"\]/);
  }
  // Unverified formats are never edited
  expect(readFileSync(join(h.dir, ".codeium/windsurf/mcp_config.json"), "utf8")).toBe(original.windsurf!);

  const second = run(["connect", "--all"]);
  for (const a of verified) expect(second.out).toContain(`${a.label}: unchanged`);
  expect(backups(h.dir)).toHaveLength(verified.length); // no new backups

  run(["disconnect", "--all"]);
  for (const a of verified) {
    const now = readFileSync(join(h.dir, a.file), "utf8");
    if (a.format === "json") expect(JSON.parse(now)).toEqual(JSON.parse(original[a.id]!));
    else expect(now.trim()).toBe(original[a.id]!.trim());
  }
});

test("one test per supported agent: connect writes the documented shape", () => {
  for (const a of AGENTS.filter((x) => x.verified)) {
    const h = tempHome();
    mkdirSync(join(h.dir, a.detect), { recursive: true });
    const c = connectAgent(a);
    expect(c.outcome).toBe("added");
    expect(c.backup).toBeUndefined(); // no file before → nothing to back up
    const text = readFileSync(join(h.dir, a.file), "utf8");
    if (a.format === "toml") expect(text).toContain("[mcp_servers.chatlens]");
    else expect(a.key!.reduce((o, k) => o[k], JSON.parse(text)).chatlens).toBeDefined();
    expect(connectAgent(a).outcome).toBe("unchanged");
    h.cleanup();
  }
});

test("--print shows the snippet without editing; missing agents are skipped", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  const p = run(["connect", "--print", "cursor"]);
  expect(p.out).toContain('"mcpServers"');
  expect(p.out).toContain('"chatlens"');
  expect(existsSync(join(h.dir, ".cursor/mcp.json"))).toBe(false);
  expect(run(["connect", "--print", "codex"]).out).toContain("[mcp_servers.chatlens]");
  expect(run(["connect", "cursor"]).code).toBe(1); // not installed
  const all = run(["connect", "--all"]);
  expect(all.out).toContain("No supported agents found");
  expect(all.out).toContain("Authorization: Bearer");
  expect(run(["connect", "spark"]).out).toContain("Any MCP client");
});

test("hand-written entries and JSON with comments are left alone", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  mkdirSync(join(h.dir, ".codex"), { recursive: true });
  writeFileSync(join(h.dir, ".codex/config.toml"), '[mcp_servers.chatlens]\ncommand = "mine"\n');
  expect(connectAgent(AGENTS.find((a) => a.id === "codex")!).outcome).toBe("error");
  mkdirSync(join(h.dir, ".cursor"), { recursive: true });
  writeFileSync(join(h.dir, ".cursor/mcp.json"), '{ // comment\n "mcpServers": {} }');
  expect(connectAgent(AGENTS.find((a) => a.id === "cursor")!).outcome).toBe("error");
  expect(readFileSync(join(h.dir, ".cursor/mcp.json"), "utf8")).toContain("// comment");
});

test("--profile is passed to the agent command", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  mkdirSync(join(h.dir, ".cursor"), { recursive: true });
  run(["profile", "create", "clientA"]);
  run(["connect", "cursor", "--profile", "clientA"]);
  expect(JSON.parse(readFileSync(join(h.dir, ".cursor/mcp.json"), "utf8")).mcpServers.chatlens.args.slice(-3)).toEqual(["mcp", "--profile", "clientA"]);
  expect(run(["connect", "cursor", "--profile", "nope"]).code).toBe(1);
});
