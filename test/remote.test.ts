import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { loadConfig, saveConfig, setPaused } from "../src/config";
import { MARKERS } from "../src/fixture";
import { chatlensDir } from "../src/paths";
import type { DeviceToServer, ServerToDevice } from "../src/protocol";
import { checkUrl, loadDeviceToken, pair, runRemote } from "../src/remote";
import { plistPath, REMOTE_LABEL } from "../src/service";
import { addProfile, setup } from "./mcp-helpers";

const CLI = `${import.meta.dir}/../src/cli.ts`;
let cleanup = () => {};
afterEach(() => cleanup());

/** A fake ChatLens Cloud: pairing endpoints + relay WebSocket. */
function fakeRelay() {
  const seen = { pairBody: null as null | Record<string, string>, auth: [] as string[], hello: [] as DeviceToServer[], results: [] as DeviceToServer[], polls: 0 };
  const sockets: ServerWebSocket<unknown>[] = [];
  const waiters: Array<(m: DeviceToServer) => void> = [];
  const server: Server<unknown> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/api/pair/start") {
        seen.pairBody = (await req.json()) as Record<string, string>;
        return Response.json({ code: "ABCD2345", dashboard_url: `${url.origin}/dashboard` });
      }
      if (url.pathname === "/api/pair/status") return Response.json({ status: ++seen.polls >= 2 ? "paired" : "pending" });
      if (url.pathname === "/api/device/connect") {
        seen.auth.push(req.headers.get("authorization") ?? "");
        if (srv.upgrade(req, { data: undefined })) return undefined;
      }
      return new Response("no", { status: 404 });
    },
    websocket: {
      open(ws) {
        sockets.push(ws);
      },
      message(_ws, raw) {
        const m = JSON.parse(String(raw)) as DeviceToServer;
        if (m.type === "hello") seen.hello.push(m);
        else {
          seen.results.push(m);
          waiters.shift()?.(m);
        }
      },
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  let n = 0;
  const call = (tool: string, args: Record<string, unknown> = {}, profile: string | null = null) =>
    new Promise<Extract<DeviceToServer, { type: "result" }>>((resolve) => {
      waiters.push((m) => resolve(m as Extract<DeviceToServer, { type: "result" }>));
      const msg: ServerToDevice = { type: "call", id: `c${++n}`, tool, args, profile, client: "fake" };
      sockets.at(-1)!.send(JSON.stringify(msg));
    });
  return { server, url, seen, sockets, call };
}

const until = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timeout");
    await Bun.sleep(20);
  }
};

test("pair: only the token hash leaves the Mac; token stored privately; remote stays off", async () => {
  const env = setup();
  const relay = fakeRelay();
  cleanup = () => {
    relay.server.stop(true);
    env.cleanup();
  };
  expect(() => checkUrl("http://chatlens.example")).toThrow("https://");
  expect(await pair(relay.url, "Test Mac", { pollMs: 10 })).toBe(0);
  const token = loadDeviceToken()!;
  expect(token).toMatch(/^[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
  expect(relay.seen.pairBody).toEqual({ device_id: token.split(".")[0]!, name: "Test Mac", token_hash: createHash("sha256").update(token).digest("hex") });
  expect(JSON.stringify(relay.seen.pairBody)).not.toContain(token.split(".")[1]!);
  expect(statSync(join(chatlensDir(), "device-token")).mode & 0o777).toBe(0o600);
  expect(loadConfig().remote).toMatchObject({ url: relay.url, enabled: false, device_name: "Test Mac" });
  // Remote is off → the connector does not even connect.
  await runRemote({ minBackoffMs: 10 });
  expect(relay.seen.auth).toHaveLength(0);
});

test("relay calls run on the local archive with the allowlist; double opt-in and pause are enforced on the Mac", async () => {
  const env = setup();
  const relay = fakeRelay();
  const ac = new AbortController();
  cleanup = () => {
    ac.abort();
    relay.server.stop(true);
    env.cleanup();
  };
  await pair(relay.url, "Test Mac", { pollMs: 10 });
  expect(Bun.spawnSync(["bun", CLI, "remote", "enable"], { env: process.env }).stdout.toString()).toContain("enabled on this Mac");
  expect(existsSync(plistPath(REMOTE_LABEL))).toBe(true);
  expect(readFileSync(plistPath(REMOTE_LABEL), "utf8")).toContain("<key>KeepAlive</key><true/>");
  const running = runRemote({ signal: ac.signal, minBackoffMs: 20 });
  await until(() => relay.seen.hello.length === 1);
  expect(relay.seen.auth[0]).toBe(`Bearer ${loadDeviceToken()}`);
  expect((relay.seen.hello[0] as Extract<DeviceToServer, { type: "hello" }>).accounts[0]).toMatchObject({ account_id: env.accountId, status: "ok" });

  const read = await relay.call("read_chat", { chat: env.ids.alpha });
  expect(read.isError).toBe(false);
  expect(read.text).toContain(MARKERS.walOnly);
  expect(read.meta).toMatchObject({ chat_ids: [env.ids.alpha], accounts: [env.accountId] });
  expect((await relay.call("read_chat", { chat: env.ids.vendor })).isError).toBe(true); // not allowed on the Mac
  expect((await relay.call("send_message", { text: "x" })).text).toContain("Unknown tool");

  expect((await relay.call("list_chats", {}, "nope")).text).toContain('Profile "nope" does not exist on this Mac');
  addProfile("clientA", [env.ids.alpha]);
  const scoped = await relay.call("list_chats", {}, "clientA");
  expect(scoped.text).toContain("Client Alpha");
  expect(scoped.text).not.toContain("Project Delta Group");

  setPaused(true);
  expect((await relay.call("list_chats")).text).toContain("paused");
  setPaused(false);

  saveConfig({ ...loadConfig(), remote: { ...loadConfig().remote, enabled: false } }); // Mac switch off
  const off = await relay.call("list_chats");
  expect(off.isError).toBe(true);
  expect(off.text).toContain("Remote access is turned off on this Mac");
  saveConfig({ ...loadConfig(), remote: { ...loadConfig().remote, enabled: true } });

  // Reconnect with backoff after the relay drops the connection.
  relay.sockets.at(-1)!.close();
  await until(() => relay.seen.hello.length === 2);
  expect(relay.seen.auth).toHaveLength(2);
  ac.abort();
  await running;
});

test("remote disable stops the connector and removes its launchd agent", async () => {
  const env = setup();
  const relay = fakeRelay();
  cleanup = () => {
    relay.server.stop(true);
    env.cleanup();
  };
  await pair(relay.url, "Test Mac", { pollMs: 10 });
  const run = (a: string[]) => Bun.spawnSync(["bun", CLI, "remote", ...a], { env: process.env }).stdout.toString();
  run(["enable"]);
  expect(run(["status"])).toContain("enabled on this Mac: yes");
  expect(run(["disable"])).toContain("disabled");
  expect(existsSync(plistPath(REMOTE_LABEL))).toBe(false);
  expect(run(["status"])).toContain("enabled on this Mac: no");
  await runRemote({ minBackoffMs: 10 });
  expect(relay.seen.auth).toHaveLength(0);
});

test("the hosted ChatLens Cloud link is the default for pairing", async () => {
  const { DEFAULT_CLOUD_URL } = await import("../src/remote");
  expect(checkUrl(DEFAULT_CLOUD_URL)).toBe("https://chatlens.chatlens-cloud.workers.dev");
});
