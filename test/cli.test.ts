import { afterEach, expect, test } from "bun:test";
import { MARKERS, makeFixture } from "../src/fixture";
import { tempHome } from "./helpers";

const CLI = `${import.meta.dir}/../src/cli.ts`;
let cleanup = () => {};
afterEach(() => cleanup());

export function run(args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawnSync(["bun", CLI, ...args], { env: { ...process.env, ...env } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

test("doctor --fixture passes and prints no content", () => {
  const r = run(["doctor", "--fixture"]);
  expect(r.err).toBe("");
  expect(r.code).toBe(0);
  expect(r.out).toContain("doctor: all");
  // security test #15: no message text or names in doctor output
  for (const s of [MARKERS.walOnly, MARKERS.denied, MARKERS.injection, MARKERS.hindi, "Client Alpha", "Vendor Gamma", "Member One", "910000000", "lorem"])
    expect(r.out).not.toContain(s);
});

test("sync, chats, allow, deny, account, status, pause", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  makeFixture(h.dir);
  expect(run(["sync", "--once"]).out).toContain("sync ok");
  const chats = run(["chats"]).out;
  expect(chats).toContain("Client Alpha");
  expect(chats).not.toContain("Festive & Offers List"); // broadcast only with --all
  expect(run(["chats", "--all"]).out).toContain("Festive & Offers List"); // stored as &amp; by WhatsApp, decoded
  expect(chats).toContain("+91 00xxx xx103"); // unsaved contact: number used as the name is masked
  expect(chats).not.toContain("00000 00103");
  const allow = run(["allow", "client alpha"]);
  expect(allow.out).toContain("allowed:");
  expect(allow.out).toMatch(/sync ok .* [1-9]\d* messages updated/);
  expect(run(["chats"]).out).toMatch(/\[allowed\].*Client Alpha/);
  expect(run(["allow", "nope-no-such-chat"]).code).toBe(1);
  expect(run(["deny", "Client Alpha"]).out).toContain("denied");
  const id = run(["account", "list"]).out.split(" ")[0]!;
  expect(run(["account", "label", id, "Sahajta", "Personal"]).out).toContain("labelled");
  expect(run(["status"]).out).toContain('"Sahajta Personal"');
  expect(run(["pause"]).code).toBe(0);
  expect(run(["sync"]).out).toContain("paused");
  expect(run(["resume"]).code).toBe(0);
  expect(run(["sync"]).out).toContain("sync ok");
});

test("real doctor reports a clear status and no content", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  makeFixture(h.dir, { broken: "not_sqlite" });
  const r = run(["doctor"]);
  expect(r.code).toBe(1);
  expect(r.out).toContain("unreadable_format");
  makeFixture(h.dir);
  const ok = run(["doctor"]);
  expect(ok.out).toContain("row counts");
  expect(ok.out).not.toContain("Client Alpha");
});

test("an unlinked extra WhatsApp folder is not an error when another account syncs", async () => {
  const h = tempHome();
  cleanup = h.cleanup;
  makeFixture(h.dir);
  const { mkdirSync } = await import("node:fs");
  mkdirSync(`${h.dir}/Library/Group Containers/group.net.whatsapp.WhatsAppSMB.shared`, { recursive: true });
  const quiet = run(["sync", "--once", "--quiet"]);
  expect(quiet.code).toBe(0);
  expect(quiet.out).not.toContain("not_linked");
  expect(run(["sync"]).out).toContain("not_linked"); // still shown when not quiet
});

test("doctor --deep gives counts that settle the schema questions, with no names", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  makeFixture(h.dir);
  const r = run(["doctor", "--deep"]);
  expect(r.out).toContain("message types");
  expect(r.out).toContain("14: 1/0/0/0/0/0"); // the deleted fixture message
  expect(r.out).toContain("chat names (HTML-escaped / phone number used as name / empty)  (1 / 1 / 1)");
  expect(r.out).toContain("own account id source  (OwnJabberID in preferences)");
  for (const s of ["Client Alpha", "Festive", "00000 00103", MARKERS.hindi, "Hello"]) expect(r.out).not.toContain(s);
});
