import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { auditPath } from "../src/audit";
import { setPaused } from "../src/config";
import { MARKERS, type Variant } from "../src/fixture";
import { BEGIN, END, UNTRUSTED_HEADER } from "../src/format";
import { LOCAL_TOOLS } from "../src/tool-defs";
import { addProfile, CLI, call, memoryClient, setup, stdioClient } from "./mcp-helpers";

let cleanup = () => {};
afterEach(() => cleanup());

const TOOL_NAMES = ["list_accounts", "list_chats", "read_chat", "recent_activity", "search_messages"];

for (const variant of ["personal", "business"] as Variant[]) {
  describe(`MCP end-to-end over stdio (${variant} fixture)`, () => {
    test("tools, formats and allowlist", async () => {
      const env = setup(variant);
      cleanup = env.cleanup;
      const client = await stdioClient();
      try {
        const { tools } = await client.listTools();
        expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
        for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });

        const outputs: string[] = [];
        const run = async (name: string, args: Record<string, unknown> = {}) => {
          const r = await call(client, name, args);
          outputs.push(r.text);
          expect(r.text.startsWith(UNTRUSTED_HEADER)).toBe(true);
          expect(r.text).toContain(BEGIN);
          expect(r.text).toContain(END);
          return r;
        };

        const chats = await run("list_chats");
        expect(chats.text).toContain(`${env.p}Client Alpha`);
        expect(chats.text).toContain(`${env.p}Project Delta Group`);

        const read = await run("read_chat", { chat: `${env.p}client alpha`, limit: 200 });
        expect(read.isError).toBe(false);
        expect(read.text).toContain(MARKERS.walOnly);
        expect(read.text).toContain(MARKERS.hindi);
        expect(read.text).toContain("[image: IMG-0001.jpg]");
        expect(read.text).toContain("[document: invoice.pdf]");
        expect(read.text).toContain("[deleted message]");
        expect(read.text).toContain("Me (reply): Got it, thanks!");
        expect(read.text).toMatch(/\[2026-11-\d\d \d\d:\d\d \+05:30\] /);
        expect(read.text).toContain("[truncated, 5021 characters in full]"); // 14 + 18*278 + 3 characters
        // security test #4: the injection message sits inside the delimiters, after the header
        const inj = read.text.indexOf(MARKERS.injection);
        expect(inj).toBeGreaterThan(read.text.indexOf(BEGIN));
        expect(inj).toBeLessThan(read.text.indexOf(END));

        const group = await run("read_chat", { chat: env.ids.group });
        expect(group.text).toContain("Member One: Team, deadline Friday hai");
        expect(group.text).toContain("[voice note 0:42]");
        expect(group.text).toContain(`+91 00xxx xx${variant === "business" ? 2 : 1}13: Kya update hai?`); // no name → masked number

        const search = await run("search_messages", { query: MARKERS.hindi });
        expect(search.text).toContain(MARKERS.hindi);
        expect(search.text).toContain(`${env.p}Client Alpha | `);
        const fromMe = await run("search_messages", { query: "shared", from: "me" });
        expect(fromMe.text).toContain("Draft shared.");

        const recent = await run("recent_activity");
        expect(recent.text).toContain(`${env.p}Client Alpha`);
        expect(recent.text).toContain(MARKERS.walOnly);

        const accounts = await run("list_accounts");
        expect(accounts.text).toContain(env.accountId);
        expect(accounts.text).toContain(variant === "business" ? "business" : "unknown");

        // Not allowed → not readable, not searchable, not counted.
        const denied = await run("read_chat", { chat: env.ids.vendor });
        expect(denied.isError).toBe(true);
        await run("read_chat", { chat: `${env.p}Vendor Gamma` });
        await run("search_messages", { query: "secret pricing" });
        await run("search_messages", { query: "Diwali" });
        await run("list_chats", { query: "Vendor" });
        await run("recent_activity", { since: "30d", per_chat: 50, limit_chats: 100 });
        for (const out of outputs) {
          expect(out).not.toContain(MARKERS.denied);
          expect(out).not.toContain("secret pricing");
          expect(out).not.toContain("Diwali offer");
          for (const h of env.hidden) expect(out.includes(h.chat_id)).toBe(false);
          for (const h of env.hidden) if (h.name) expect(out).not.toContain(h.name);
        }
      } finally {
        await client.close();
      }
    });
  });
}

// ---- T2.2 output format details
test("paging with cursors, oldest first, and the token cap", async () => {
  const env = setup();
  cleanup = env.cleanup;
  const c = await memoryClient();
  const first = await call(c, "read_chat", { chat: env.ids.alpha, limit: 3 });
  const lines = (t: string) => t.split("\n").filter((l) => l.startsWith("[2026"));
  expect(lines(first.text)).toHaveLength(3);
  expect(lines(first.text).at(-1)).toContain(MARKERS.walOnly); // latest page ends with the newest message
  const cursor = /next_cursor: (\S+)/.exec(first.text)![1]!;
  const older = await call(c, "read_chat", { chat: env.ids.alpha, limit: 3, cursor });
  const o = lines(older.text);
  expect(o).toHaveLength(3);
  expect(o.join()).not.toContain(MARKERS.walOnly);
  expect(o.at(-1)! < lines(first.text)[0]!).toBe(true); // strictly older
  const fwd = await call(c, "read_chat", { chat: env.ids.alpha, since: "2026-11-27", limit: 2 });
  expect(lines(fwd.text)[0]).toContain("Hello 👋");
  const fwdCursor = /next_cursor: (\S+)/.exec(fwd.text)![1]!;
  const next = await call(c, "read_chat", { chat: env.ids.alpha, cursor: fwdCursor, limit: 2 });
  expect(lines(next.text)[0]).toContain(MARKERS.hindi);
  expect((await call(c, "read_chat", { chat: env.ids.alpha, cursor: "garbage" })).isError).toBe(true);
  expect((await call(c, "read_chat", { chat: env.ids.alpha, since: "not a date" })).isError).toBe(true);
  expect((await call(c, "read_chat", { chat: env.ids.alpha, limit: 9999 })).isError).toBe(false); // clamped to 200
});

test("read_chat output snapshot", async () => {
  const env = setup();
  cleanup = env.cleanup;
  const c = await memoryClient();
  const r = await call(c, "read_chat", { chat: env.ids.alpha, limit: 200 });
  const stable = r.text.replaceAll(env.ids.alpha, "<chat_id>").replace(/"WhatsApp [0-9a-f]{4}"/, '"<label>"').replace(/(lorem ipsum dolor ){5,}/, "<lorem…>");
  expect(stable).toMatchSnapshot();
});

// ---- T2.4 profiles (security test #5)
test("a connection bound to a profile can't see other chats, including via search and counts", async () => {
  const env = setup();
  cleanup = env.cleanup;
  addProfile("clientA", [env.ids.alpha]);
  const c = await memoryClient({ profile: "clientA" });
  const list = await call(c, "list_chats");
  expect(list.text).toContain("Client Alpha");
  expect(list.text).not.toContain("Project Delta Group");
  expect((await call(c, "read_chat", { chat: env.ids.group })).isError).toBe(true);
  expect((await call(c, "search_messages", { query: "deadline" })).text).not.toContain("deadline");
  const recent = await call(c, "recent_activity", { since: "30d" });
  expect(recent.text).not.toContain(env.ids.group);
  expect(recent.text).toContain("recent_activity: 1 chat(s)");
  // unknown profile → the server refuses to start
  const bad = Bun.spawnSync(["bun", CLI, "mcp", "--profile", "nope"], { env: process.env });
  expect(bad.exitCode).not.toBe(0);
  expect(bad.stderr.toString()).toContain('Profile "nope" does not exist');
});

// ---- T2.5 audit log
test("audit log has metadata only, and chatlens activity shows it", async () => {
  const env = setup();
  cleanup = env.cleanup;
  const c = await memoryClient();
  await call(c, "read_chat", { chat: env.ids.alpha });
  await call(c, "search_messages", { query: MARKERS.hindi });
  await call(c, "read_chat", { chat: "Vendor Gamma" });
  const log = readFileSync(auditPath(), "utf8");
  const entries = log.trim().split("\n").map((l) => JSON.parse(l));
  expect(entries.map((e) => e.tool)).toEqual(["read_chat", "search_messages", "read_chat"]);
  expect(entries[0].chat_ids).toEqual([env.ids.alpha]);
  expect(entries[0].count).toBeGreaterThan(0);
  expect(entries[2].ok).toBe(false);
  for (const s of [MARKERS.hindi, MARKERS.walOnly, "Client Alpha", "Vendor Gamma", "910000000", "Hello"]) expect(log).not.toContain(s);
  const act = Bun.spawnSync(["bun", CLI, "activity"], { env: process.env }).stdout.toString();
  expect(act).toContain("read_chat");
  expect(act).toContain(env.ids.alpha);
});

// ---- T2.6 pause
test("paused → every tool returns a clear paused error", async () => {
  const env = setup();
  cleanup = env.cleanup;
  const c = await memoryClient();
  setPaused(true);
  for (const t of LOCAL_TOOLS) {
    const r = await call(c, t.name, t.name === "read_chat" ? { chat: env.ids.alpha } : t.name === "search_messages" ? { query: "x" } : {});
    expect(r.isError).toBe(true);
    expect(r.text).toContain("paused");
    expect(r.text).not.toContain("Client Alpha");
  }
  setPaused(false);
  expect((await call(c, "list_chats")).isError).toBe(false);
});

// ---- T2.7 no write tool (security test #3)
test("there is no write tool and no code path that drives the WhatsApp app", async () => {
  expect(LOCAL_TOOLS.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
  for (const t of LOCAL_TOOLS) {
    expect(t.annotations.readOnlyHint).toBe(true);
    expect(t.name).not.toMatch(/send|edit|delete|remove|react|mark|post|write|forward|reply|update|archive|block/i);
  }
  const env = setup();
  cleanup = env.cleanup;
  const c = await memoryClient();
  const r = await call(c, "send_message", { chat: env.ids.alpha, text: "hi" });
  expect(r.isError).toBe(true);
  expect(r.text).toContain("Unknown tool");
  const files = new Bun.Glob("src/**/*.ts").scanSync({ cwd: `${import.meta.dir}/..` });
  for (const f of files) {
    const src = readFileSync(`${import.meta.dir}/../${f}`, "utf8");
    expect(src).not.toMatch(/osascript|AppleScript|System Events|open -a|whatsapp:\/\/|whatsmeow|baileys|whatsapp-web/i);
  }
});
