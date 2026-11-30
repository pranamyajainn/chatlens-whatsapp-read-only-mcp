import { afterEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getToken, serveHttp } from "../src/mcp";
import { CLI, setup } from "./mcp-helpers";

let cleanup = () => {};
afterEach(() => cleanup());

// security test #6
test("local HTTP: 127.0.0.1 only, 401 without token, works with token", async () => {
  const env = setup();
  const token = getToken()!;
  expect(() => serveHttp({ host: "0.0.0.0", port: 0, token })).toThrow("only listens on 127.0.0.1");
  const srv = serveHttp({ port: 0, token });
  cleanup = () => {
    srv.stop(true);
    env.cleanup();
  };
  expect(srv.hostname).toBe("127.0.0.1");
  const url = `http://127.0.0.1:${srv.port}/mcp`;
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  expect((await fetch(url, { method: "POST", headers, body })).status).toBe(401);
  expect((await fetch(url, { method: "POST", headers: { ...headers, authorization: "Bearer wrong" }, body })).status).toBe(401);
  expect((await fetch(url, { method: "POST", headers: { ...headers, authorization: `Bearer ${token}`, host: "evil.example" }, body })).status).toBe(403);

  const client = new Client({ name: "http-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(5);
  const r = await client.callTool({ name: "read_chat", arguments: { chat: env.ids.alpha } });
  expect(JSON.stringify(r.content)).toContain("WALONLY-MARKER");
  await client.close();
});

test("token is stored privately and reused", () => {
  const env = setup();
  cleanup = env.cleanup;
  const a = getToken()!;
  expect(a.length).toBeGreaterThanOrEqual(40);
  expect(getToken()).toBe(a);
  const show = Bun.spawnSync(["bun", CLI, "serve", "--show-token"], { env: process.env }).stdout.toString().trim();
  expect(show).toBe(a);
});

test("chatlens serve --host 0.0.0.0 refuses to start", () => {
  const env = setup();
  cleanup = env.cleanup;
  const r = Bun.spawnSync(["bun", CLI, "serve", "--host", "0.0.0.0", "--port", "0"], { env: process.env, timeout: 10_000 });
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("only listens on 127.0.0.1");
});
