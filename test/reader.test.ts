import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../src/archive";
import { loadConfig, saveConfig } from "../src/config";
import { editFixture, FIXTURE_NOW, fixtureCoreData, KEY_TABLES, MARKERS, makeFixture } from "../src/fixture";
import { archivePath, coreDataToMs, groupContainersDir, msToCoreData } from "../src/paths";
import { findSources, readSchema, withSnapshot } from "../src/source";
import { syncAll } from "../src/sync";
import { tempHome } from "./helpers";

let cleanup = () => {};
afterEach(() => cleanup());
function home() {
  const h = tempHome();
  cleanup = h.cleanup;
  return h.dir;
}

const fileState = (p: string) =>
  existsSync(p) ? `${createHash("sha256").update(readFileSync(p)).digest("hex")}@${statSync(p).mtimeMs}` : "absent";
const folderState = (folder: string) =>
  readdirSync(folder, { recursive: true })
    .map(String)
    .sort()
    .map((f) => `${f}=${statSync(join(folder, f)).isFile() ? fileState(join(folder, f)) : "dir"}`)
    .join("\n");

function allowAll(accountId: string, names: string[]) {
  const ar = new Archive(accountId);
  for (const c of ar.chats()) if (names.includes(c.name ?? "")) ar.setAllowed(c.chat_id, true);
  ar.close();
}

// ---- T1.1: statuses
test("status not_found when WhatsApp is not installed", () => {
  home();
  expect(findSources()).toEqual([]);
  expect(syncAll()[0]!.status).toBe("not_found");
});

test("status not_linked when the folder has no chat database", () => {
  makeFixture(home(), { broken: "not_linked" });
  expect(findSources()[0]!.status).toBe("not_linked");
});

test("status no_disk_access when the folder can't be read", () => {
  makeFixture(home(), { broken: "no_access" });
  expect(findSources()[0]!.status).toBe("no_disk_access");
  expect(syncAll()[0]!.status).toBe("no_disk_access");
});

test("status no_disk_access when Group Containers itself is blocked", () => {
  home();
  mkdirSync(groupContainersDir(), { recursive: true });
  chmodSync(groupContainersDir(), 0o000);
  expect(findSources()).toEqual([{ folder: groupContainersDir(), status: "no_disk_access" }]);
});

test("status unreadable_format for a non-SQLite file, never an empty success", () => {
  makeFixture(home(), { broken: "not_sqlite" });
  const r = syncAll()[0]!;
  expect(r.status).toBe("unreadable_format");
  expect(r.imported).toBeUndefined();
});

test("status schema_changed when a required column is missing", () => {
  makeFixture(home(), { broken: "missing_column" });
  const r = syncAll()[0]!;
  expect(r.status).toBe("schema_changed");
  expect(r.detail).toContain("ZWAMESSAGE.ZTEXT");
});

test("detects the message database by its tables, not its file name", () => {
  const f = makeFixture(home());
  const src = findSources();
  expect(src).toHaveLength(1);
  expect(src[0]).toMatchObject({ status: "ok", dbPath: f.dbPath });
});

// ---- T1.2: snapshot
test("sync leaves WhatsApp's files byte-identical with the same mtime", () => {
  const f = makeFixture(home());
  const before = folderState(f.folder);
  syncAll();
  const r = syncAll();
  expect(r[0]!.status).toBe("ok");
  expect(folderState(f.folder)).toBe(before);
});

test("sync works when WhatsApp's files and folder are read-only (never opened for writing)", () => {
  const f = makeFixture(home());
  for (const n of readdirSync(f.folder)) if (n.endsWith(".sqlite") || n.includes("sqlite-")) chmodSync(join(f.folder, n), 0o444);
  chmodSync(f.folder, 0o555);
  const r = syncAll()[0]!;
  expect(r.status).toBe("ok");
  allowAll(r.accountId!, ["Client Alpha"]);
  expect(syncAll()[0]!.imported).toBeGreaterThan(0);
});

test("rows that exist only in the -wal file are imported", () => {
  makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  allowAll(id, ["Client Alpha"]);
  syncAll();
  const ar = new Archive(id);
  const texts = ar.db.query<{ text: string }, []>("SELECT text FROM messages WHERE text IS NOT NULL").all().map((r) => r.text);
  ar.close();
  expect(texts.some((t) => t.startsWith(MARKERS.walOnly))).toBe(true);
});

test("snapshot folder is private and always deleted, even on error", () => {
  const f = makeFixture(home());
  const snaps = () => readdirSync(tmpdir()).filter((n) => n.startsWith("chatlens-snap-"));
  const start = snaps().length;
  let seenMode = 0;
  expect(() =>
    withSnapshot(f.dbPath, () => {
      const dir = readdirSync(tmpdir()).find((n) => n.startsWith("chatlens-snap-"))!;
      seenMode = statSync(join(tmpdir(), dir)).mode & 0o777;
      throw new Error("boom");
    }),
  ).toThrow("boom");
  expect(seenMode).toBe(0o700);
  expect(snaps().length).toBe(start);
});

// ---- T1.3: schema + dates
test("schema fingerprint is stable and lists only the tables ChatLens reads", () => {
  const f = makeFixture(home());
  const a = withSnapshot(f.dbPath, readSchema);
  const b = withSnapshot(f.dbPath, readSchema);
  expect(a.fingerprint).toBe(b.fingerprint);
  expect(a.missing).toEqual([]);
  expect(Object.keys(a.columns)).not.toContain("ZWASIGNALSESSION");
});

test("Core Data dates convert to UTC", () => {
  expect(coreDataToMs(0)).toBe(Date.UTC(2001, 0, 1));
  expect(coreDataToMs(fixtureCoreData(0))).toBe(Date.parse(FIXTURE_NOW));
  expect(msToCoreData(Date.UTC(2001, 0, 1, 0, 0, 10))).toBe(10);
});

// ---- T1.4: account identity and switch
test("account id is a hash of the own JID; account switch creates a new archive", () => {
  const h = home();
  makeFixture(h);
  const first = syncAll()[0]!;
  expect(first.accountId).toMatch(/^[0-9a-f]{12}$/);
  expect(first.accountId).toBe(createHash("sha256").update("910000000001@s.whatsapp.net").digest("hex").slice(0, 12));
  allowAll(first.accountId!, ["Client Alpha"]);
  syncAll();
  const oldCount = new Archive(first.accountId!).counts().messages;

  makeFixture(h, { ownJid: "910000000999@s.whatsapp.net" }); // same folder, different account
  const second = syncAll()[0]!;
  expect(second.accountId).not.toBe(first.accountId);
  expect(second.switchedFrom).toBe(first.accountId);
  const old = new Archive(first.accountId!);
  expect(old.account()!.status).toBe("switched_out");
  expect(old.counts().messages).toBe(oldCount); // old archive untouched
  old.close();
  const fresh = new Archive(second.accountId!);
  expect(fresh.counts().allowed).toBe(0); // nothing carried over
  fresh.close();
});

test("business container is typed business; label can be changed", () => {
  makeFixture(home(), { variant: "business" });
  const r = syncAll()[0]!;
  const ar = new Archive(r.accountId!);
  expect(ar.account()!.account_type).toBe("business");
  ar.updateAccount({ label: "Sahajta Business" });
  expect(ar.account()!.label).toBe("Sahajta Business");
  ar.close();
});

// ---- T1.5: archive
test("archive folder is 0700 and file 0600", () => {
  makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  expect(statSync(join(archivePath(id), "..")).mode & 0o777).toBe(0o700);
  expect(statSync(archivePath(id)).mode & 0o777).toBe(0o600);
});

test("incremental sync picks up new messages, edits and deletions in the window", () => {
  const f = makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  allowAll(id, ["Client Alpha"]);
  syncAll();
  const texts = () => {
    const ar = new Archive(id);
    const t = ar.db.query<{ msg_id: number; text: string | null }, []>("SELECT msg_id, text FROM messages").all();
    ar.close();
    return new Map(t.map((r) => [r.msg_id, r.text]));
  };
  expect(texts().get(9)).toBe("This message will be edited");
  editFixture(f.dbPath, (db) => {
    db.run("UPDATE ZWAMESSAGE SET ZTEXT = 'Edited text' WHERE Z_PK = 9");
    db.run("DELETE FROM ZWAMESSAGE WHERE Z_PK = 8");
    db.run("INSERT INTO ZWAMESSAGE (Z_PK, ZISFROMME, ZMESSAGETYPE, ZCHATSESSION, ZMESSAGEDATE, ZFROMJID, ZTEXT) VALUES (100, 0, 0, 1, ?, '910000000101@s.whatsapp.net', 'brand new')", [fixtureCoreData(-1)]);
  });
  const r = syncAll()[0]!;
  expect(r.removed).toBe(1);
  const t = texts();
  expect(t.get(9)).toBe("Edited text");
  expect(t.has(8)).toBe(false);
  expect(t.get(100)).toBe("brand new");
});

test("keep_history keeps messages deleted in WhatsApp, marked deleted", () => {
  const f = makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  saveConfig({ ...loadConfig(), keep_history: true });
  allowAll(id, ["Client Alpha"]);
  syncAll();
  editFixture(f.dbPath, (db) => db.run("DELETE FROM ZWAMESSAGE WHERE Z_PK = 9"));
  syncAll();
  const ar = new Archive(id);
  const row = ar.db.query<{ text: string; is_deleted: number }, []>("SELECT text, is_deleted FROM messages WHERE msg_id = 9").get();
  ar.close();
  expect(row).toEqual({ text: "This message will be edited", is_deleted: 1 });
});

test("FTS5 search finds Hindi, Hinglish and emoji text", () => {
  makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  allowAll(id, ["Client Alpha"]);
  syncAll();
  const ar = new Archive(id);
  const q = (s: string) => ar.db.query<{ n: number }, [string]>("SELECT count(*) n FROM messages_fts WHERE messages_fts MATCH ?").get(s)!.n;
  expect(q(`"${MARKERS.hindi}"`)).toBe(1);
  expect(q('"milte"')).toBe(1);
  ar.close();
});

// ---- T1.6: allowlist
test("metadata for every chat, messages only for allowed chats", () => {
  makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  let ar = new Archive(id);
  expect(ar.counts()).toEqual({ chats: 6, allowed: 0, messages: 0 });
  ar.close();
  allowAll(id, ["Project Delta Group"]);
  syncAll();
  ar = new Archive(id);
  const chats = new Set(ar.db.query<{ chat_id: string }, []>("SELECT DISTINCT chat_id FROM messages").all().map((r) => r.chat_id));
  expect(chats.size).toBe(1);
  expect(ar.counts().messages).toBe(5);
  ar.close();
});

test("deny purges content: denied text is absent from the raw archive bytes", () => {
  makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  allowAll(id, ["Vendor Gamma", "Client Alpha"]);
  syncAll();
  const raw = () => readFileSync(archivePath(id));
  expect(raw().includes(Buffer.from(MARKERS.denied))).toBe(true);
  const ar = new Archive(id);
  const vendor = ar.chats().find((c) => c.name === "Vendor Gamma")!;
  ar.setAllowed(vendor.chat_id, false);
  ar.close();
  expect(raw().includes(Buffer.from(MARKERS.denied))).toBe(false);
  expect(raw().includes(Buffer.from("secret pricing"))).toBe(false);
  for (const side of ["-wal", "-journal", "-shm"]) expect(existsSync(archivePath(id) + side)).toBe(false);
  syncAll(); // a later sync must not bring it back
  expect(raw().includes(Buffer.from(MARKERS.denied))).toBe(false);
});

// ---- T1.7: key tables (security test #8)
test("key and session tables are never read or copied", () => {
  makeFixture(home());
  const id = syncAll()[0]!.accountId!;
  allowAll(id, ["Client Alpha", "Vendor Gamma", "Project Delta Group", "Festive & Offers List"]);
  syncAll();
  const ar = new Archive(id);
  const tables = ar.db.query<{ name: string }, []>("SELECT name FROM sqlite_master").all().map((r) => r.name);
  ar.close();
  for (const k of KEY_TABLES) expect(tables).not.toContain(k);
  const bytes = readFileSync(archivePath(id));
  expect(bytes.includes(Buffer.from(MARKERS.key))).toBe(false);
  for (const k of KEY_TABLES) expect(bytes.includes(Buffer.from(k))).toBe(false);
});

test("the reader only queries whitelisted tables (static check)", () => {
  const src = readFileSync(join(import.meta.dir, "../src/source.ts"), "utf8");
  const tables = [...src.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_]+)/g)].map((m) => m[1]);
  const allowed = new Set(["ZWACHATSESSION", "ZWAMESSAGE", "ZWAGROUPMEMBER", "ZWAMEDIAITEM", "Z_METADATA", "ZWAPROFILEPUSHNAME", "sqlite_master", "pragma_table_info"]);
  for (const t of tables) expect(allowed.has(t!)).toBe(true);
  for (const k of KEY_TABLES) expect(src.includes(`'${k}'`) || src.includes(`"${k}"`)).toBe(false);
});

test("chat type comes from the JID suffix first, ZSESSIONTYPE only as fallback", async () => {
  const { chatType } = await import("../src/source");
  expect(chatType("status@broadcast", 3)).toBe("status");
  expect(chatType("120363000000000001@g.us", 0)).toBe("group");
  expect(chatType("1700000001@broadcast", 3)).toBe("broadcast");
  expect(chatType("120363000000000009@newsletter", 4)).toBe("channel");
  expect(chatType("910000000101@s.whatsapp.net", 1)).toBe("direct");
  expect(chatType("12345678901234@lid", null)).toBe("direct");
  expect(chatType("odd-id", 1)).toBe("group");
  expect(chatType("odd-id", 9)).toBe("unknown");
});

test("the key store (Axolotl.sqlite) is never opened, even when ChatStorage.sqlite is missing", () => {
  const f = makeFixture(home());
  for (const ext of ["", "-wal", "-shm"]) Bun.spawnSync(["rm", "-f", f.dbPath + ext]);
  chmodSync(join(f.folder, "Axolotl.sqlite"), 0o000); // any attempt to open it would fail with EACCES → no_disk_access
  const before = readdirSync(tmpdir()).filter((n) => n.startsWith("chatlens-snap-")).length;
  expect(findSources()[0]!.status).toBe("not_linked");
  expect(readdirSync(tmpdir()).filter((n) => n.startsWith("chatlens-snap-")).length).toBe(before); // never copied
  chmodSync(join(f.folder, "Axolotl.sqlite"), 0o600);
});
