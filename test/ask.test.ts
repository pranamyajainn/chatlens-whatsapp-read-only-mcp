// Ask mode: agents may see every chat's name, but read a chat's messages only after the owner approves it.
import { afterEach, expect, test } from "bun:test";
import { Archive } from "../src/archive";
import { loadConfig, saveConfig } from "../src/config";
import { MARKERS } from "../src/fixture";
import type { ServerToDevice } from "../src/protocol";
import { allowFromDashboard, answer } from "../src/remote";
import { runTool } from "../src/tools";
import { addProfile, CLI, setup } from "./mcp-helpers";

let cleanup = () => {};
afterEach(() => cleanup());
const askMode = () => saveConfig({ ...loadConfig(), access_mode: "ask" });
const call = (tool: string, args: Record<string, unknown> = {}, transport: "stdio" | "remote" = "stdio", profile?: string) =>
  runTool(tool, args, { transport, profile });

test("allowlist mode (default): chats that aren't allowed don't exist for agents", () => {
  const env = setup();
  cleanup = env.cleanup;
  expect(loadConfig().access_mode).toBe("allowlist");
  expect(call("list_chats").text).not.toContain("Vendor Gamma");
  expect(call("read_chat", { chat: env.ids.vendor }).isError).toBe(true);
});

test("ask mode: names visible, content only after approval", () => {
  const env = setup();
  cleanup = env.cleanup;
  askMode();
  const list = call("list_chats", { limit: 200 });
  expect(list.text).toContain("Vendor Gamma | direct");
  expect(list.text).toContain("needs approval");
  expect(list.text).toMatch(/Client Alpha \| direct \| [^|]+ \| allowed/);
  const read = call("read_chat", { chat: "Vendor Gamma" });
  expect(read.isError).toBe(false);
  expect(read.needsApproval).toEqual({ chat_id: env.ids.vendor, chat_name: "Vendor Gamma" });
  expect(read.text).toContain("not shared yet");
  expect(read.text).toContain(`chatlens allow ${env.ids.vendor}`);
  expect(read.text).not.toContain(MARKERS.denied);
  const search = call("search_messages", { query: "secret pricing" });
  expect(search.text).not.toContain(MARKERS.denied);
  expect(search.text).toContain("Only approved chats are searched");
  expect(call("recent_activity", { since: "30d", per_chat: 50 }).text).not.toContain(MARKERS.denied);
  // Agents name chats loosely: every word must appear, symbols and word order in between don't matter.
  const loose = call("read_chat", { chat: "group delta project" });
  expect(loose.text).not.toContain("No chat matches");
  expect(loose.needsApproval?.chat_name ?? loose.text).toContain("Project Delta Group");
  expect(call("read_chat", { chat: "no such chat anywhere" }).text).toContain("No chat matches");
  // The owner approves on the Mac → readable.
  const ar = new Archive(env.accountId);
  ar.setAllowed(env.ids.vendor, true);
  ar.close();
  Bun.spawnSync(["bun", CLI, "sync"], { env: process.env });
  expect(call("read_chat", { chat: env.ids.vendor }).text).toContain(MARKERS.denied);
});

test("ask mode respects profiles: only the profile's chats are even known", () => {
  const env = setup();
  cleanup = env.cleanup;
  askMode();
  addProfile("clientA", [env.ids.alpha, env.ids.vendor]);
  const list = call("list_chats", {}, "stdio", "clientA").text;
  expect(list).toContain("Vendor Gamma");
  expect(list).not.toContain("Project Delta Group");
  expect(call("read_chat", { chat: env.ids.group }, "stdio", "clientA").isError).toBe(true);
});

test("remote: the Mac reports needs_approval; dashboard Allow works only in ask mode with remote on", () => {
  const env = setup();
  cleanup = env.cleanup;
  saveConfig({ ...loadConfig(), remote: { enabled: true, url: "https://x.example" } });
  const allowMsg: Extract<ServerToDevice, { type: "allow" }> = { type: "allow", id: "a1", chat_id: env.ids.vendor };
  expect(allowFromDashboard(allowMsg)).toMatchObject({ type: "allow_result", ok: false }); // allowlist mode refuses
  askMode();
  const r = answer({ type: "call", id: "c1", tool: "read_chat", args: { chat: env.ids.vendor }, profile: null, client: "Claude" });
  expect(r).toMatchObject({ type: "result", isError: false, meta: { needs_approval: { chat_id: env.ids.vendor, chat_name: "Vendor Gamma" } } });
  expect(JSON.stringify(r)).not.toContain(MARKERS.denied);
  expect((r as { text: string }).text).toContain("How to get the owner's approval follows");
  const ok = allowFromDashboard(allowMsg);
  expect(ok).toMatchObject({ type: "allow_result", ok: true });
  expect((ok as { text: string }).text).toMatch(/Allowed\. \d+ messages synced\./);
  const after = answer({ type: "call", id: "c2", tool: "read_chat", args: { chat: env.ids.vendor }, profile: null, client: "Claude" });
  expect(JSON.stringify(after)).toContain(MARKERS.denied);
  expect(allowFromDashboard({ ...allowMsg, chat_id: "cnotachat000" })).toMatchObject({ ok: false });
  saveConfig({ ...loadConfig(), remote: { ...loadConfig().remote, enabled: false } });
  expect(allowFromDashboard(allowMsg)).toMatchObject({ ok: false, text: "Remote access is turned off on this Mac." });
});

test("remote: an approval from a profile-bound app only works for chats in that profile", () => {
  const env = setup();
  cleanup = env.cleanup;
  saveConfig({ ...loadConfig(), remote: { enabled: true, url: "https://x.example" } });
  askMode();
  addProfile("clientA", [env.ids.alpha, env.ids.vendor]);
  addProfile("clientB", [env.ids.alpha]);
  const allow = (chat_id: string, profile: string | null) => allowFromDashboard({ type: "allow", id: "p1", chat_id, profile });
  expect(allow(env.ids.vendor, "clientB")).toMatchObject({ ok: false, text: expect.stringContaining('not in profile "clientB"') });
  expect(allow(env.ids.vendor, "nosuchprofile")).toMatchObject({ ok: false });
  expect(call("read_chat", { chat: env.ids.vendor }).text).not.toContain(MARKERS.denied); // still not shared
  expect(allow(env.ids.vendor, "clientA")).toMatchObject({ ok: true });
  expect(call("read_chat", { chat: env.ids.vendor }).text).toContain(MARKERS.denied);
});

test("chatlens access shows and switches the mode", () => {
  const env = setup();
  cleanup = env.cleanup;
  const run = (a: string[]) => Bun.spawnSync(["bun", CLI, ...a], { env: process.env }).stdout.toString();
  expect(run(["access"])).toContain("allowlist");
  expect(run(["access", "ask"])).toContain("Access mode: ask");
  expect(loadConfig().access_mode).toBe("ask");
  expect(run(["access", "allowlist"])).toContain("Access mode: allowlist");
});
