import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Archive, openArchives } from "../src/archive";
import { loadConfig, saveConfig } from "../src/config";
import { makeFixture, type Variant } from "../src/fixture";
import { createMcpServer } from "../src/mcp";
import { syncAll } from "../src/sync";
import type { ToolContext } from "../src/tools";
import { tempHome } from "./helpers";

export const CLI = `${import.meta.dir}/../src/cli.ts`;
export const prefix = (v: Variant) => (v === "business" ? "Biz " : "");

/** Temp HOME with one synced fixture account; Client Alpha and the group are allowed, the rest are not. */
export function setup(variant: Variant = "personal") {
  const h = tempHome();
  makeFixture(h.dir, { variant });
  saveConfig({ ...loadConfig(), timezone: "Asia/Kolkata" });
  const accountId = syncAll()[0]!.accountId!;
  const ar = new Archive(accountId);
  const p = prefix(variant);
  const byName = (n: string) => ar.chats().find((c) => c.name === p + n)!;
  for (const n of ["Client Alpha", "Project Delta Group"]) ar.setAllowed(byName(n).chat_id, true);
  const ids = {
    alpha: byName("Client Alpha").chat_id,
    group: byName("Project Delta Group").chat_id,
    vendor: byName("Vendor Gamma").chat_id,
    broadcast: byName("Festive & Offers List").chat_id,
  };
  const hidden = ar.chats().filter((c) => !c.allowed);
  ar.close();
  syncAll();
  return { ...h, accountId, ids, hidden, p };
}

export function addProfile(name: string, chatIds: string[]) {
  const cfg = loadConfig();
  saveConfig({ ...cfg, profiles: [...cfg.profiles, name] });
  for (const ar of openArchives()) {
    for (const id of chatIds) if (ar.chat(id)) ar.setProfile(name, id, true);
    ar.close();
  }
}

export async function memoryClient(ctx: Omit<ToolContext, "transport"> = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer({ ...ctx, transport: "stdio" }).connect(a);
  const client = new Client({ name: "test-client", version: "1" });
  await client.connect(b);
  return client;
}

export async function stdioClient(args: string[] = []) {
  const transport = new StdioClientTransport({ command: "bun", args: [CLI, "mcp", ...args], env: process.env as Record<string, string>, stderr: "pipe" });
  const client = new Client({ name: "stdio-test", version: "1" });
  await client.connect(transport);
  return client;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text: string }>).map((c) => c.text).join("\n");
  return { text, isError: !!r.isError };
}
