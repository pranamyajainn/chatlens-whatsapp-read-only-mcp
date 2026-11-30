import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { MARKERS, makeFixture } from "../src/fixture";
import { tempHome } from "./helpers";

let cleanup = () => {};
afterEach(() => cleanup());

const digest = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

test("fixture is deterministic", () => {
  const a = tempHome();
  const fa = makeFixture(a.dir);
  const rowsA = new Database(`file:${fa.dbPath}?mode=ro`, { readonly: true }).query("SELECT * FROM ZWAMESSAGE ORDER BY Z_PK").all();
  a.cleanup();
  const b = tempHome();
  cleanup = b.cleanup;
  const fb = makeFixture(b.dir);
  const rowsB = new Database(`file:${fb.dbPath}?mode=ro`, { readonly: true }).query("SELECT * FROM ZWAMESSAGE ORDER BY Z_PK").all();
  expect(rowsB).toEqual(rowsA);
  expect(rowsA.length).toBe(21);
});

test("recent rows live only in the -wal file", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  const f = makeFixture(h.dir);
  const mainOnly = new Database(`file:${f.dbPath}?mode=ro&immutable=1`, { readonly: true });
  const inMain = mainOnly.query("SELECT count(*) n FROM ZWAMESSAGE WHERE ZTEXT LIKE ?").get(`${MARKERS.walOnly}%`) as { n: number };
  mainOnly.close();
  expect(inMain.n).toBe(0);
  expect(readFileSync(`${f.dbPath}-wal`).includes(Buffer.from(MARKERS.walOnly))).toBe(true);
  expect(digest(f.dbPath)).toHaveLength(64);
});

test("fixture covers the TESTING.md cases", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  const f = makeFixture(h.dir, { variant: "business" });
  expect(f.folder).toContain("WhatsAppSMB");
  const db = new Database(`file:${f.dbPath}?mode=ro&immutable=1`, { readonly: true });
  const types = db.query<{ t: number }, []>("SELECT DISTINCT ZSESSIONTYPE t FROM ZWACHATSESSION ORDER BY t").all().map((r) => r.t);
  expect(types).toEqual([0, 1, 2, 3]);
  const long = db.query("SELECT max(length(ZTEXT)) n FROM ZWAMESSAGE").get() as { n: number };
  expect(long.n).toBeGreaterThanOrEqual(5000);
  const texts = db.query<{ t: string | null }, []>("SELECT ZTEXT t FROM ZWAMESSAGE").all().map((r) => r.t ?? "").join("\n");
  expect(texts).toContain(MARKERS.injection);
  expect(texts).toContain(MARKERS.hindi);
  expect(texts).toContain("👋");
  expect(db.query("SELECT count(*) n FROM ZWASIGNALSESSION").get()).toEqual({ n: 1 });
  db.close();
});

test("broken variants", () => {
  const h = tempHome();
  cleanup = h.cleanup;
  const ns = makeFixture(h.dir, { broken: "not_sqlite" });
  expect(readFileSync(ns.dbPath).subarray(0, 6).toString()).toBe("WAENC1");
  const mc = makeFixture(h.dir, { broken: "missing_column" });
  const db = new Database(`file:${mc.dbPath}?mode=ro&immutable=1`, { readonly: true });
  const cols = db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('ZWAMESSAGE')").all().map((r) => r.name);
  db.close();
  expect(cols).not.toContain("ZTEXT");
});
