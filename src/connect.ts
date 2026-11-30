// `chatlens connect`: add a ChatLens stdio entry to each AI agent's MCP config. Backs up first, shows the
// change, idempotent. `disconnect` removes only ChatLens entries. Formats verified in docs/RESEARCH.md.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadConfig } from "./config";
import { home } from "./paths";

const NAME = "chatlens";

export interface Agent {
  id: string;
  label: string;
  /** config file, relative to HOME */
  file: string;
  /** folder whose presence means the agent is installed, relative to HOME */
  detect: string;
  format: "json" | "toml";
  /** JSON path to the object holding servers */
  key?: string[];
  entry?: (command: string, args: string[]) => object;
  /** false → print-only (format not verified) */
  verified: boolean;
  note?: string;
}

const std = (command: string, args: string[]) => ({ command, args });
const MCP = ["mcpServers"];

export const AGENTS: Agent[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    file: ".claude.json",
    detect: ".claude",
    format: "json",
    key: MCP,
    entry: (command, args) => ({ type: "stdio", command, args, env: {} }),
    verified: true,
    note: "Same as: claude mcp add --scope user chatlens -- <command>. Restart Claude Code.",
  },
  {
    id: "claude-desktop",
    label: "Claude desktop app",
    file: "Library/Application Support/Claude/claude_desktop_config.json",
    detect: "Library/Application Support/Claude",
    format: "json",
    key: MCP,
    entry: std,
    verified: true,
    note: "Quit and reopen the Claude app.",
  },
  { id: "codex", label: "Codex (CLI and app)", file: ".codex/config.toml", detect: ".codex", format: "toml", verified: true },
  { id: "gemini", label: "Gemini CLI", file: ".gemini/settings.json", detect: ".gemini", format: "json", key: MCP, entry: std, verified: true },
  {
    id: "cursor",
    label: "Cursor",
    file: ".cursor/mcp.json",
    detect: ".cursor",
    format: "json",
    key: MCP,
    entry: (command, args) => ({ type: "stdio", command, args }),
    verified: true,
  },
  {
    id: "devin",
    label: "Devin Desktop (formerly Windsurf)",
    file: ".config/devin/mcp_config.json",
    detect: ".config/devin",
    format: "json",
    key: MCP,
    entry: std,
    verified: true,
  },
  {
    id: "windsurf",
    label: "Windsurf (legacy path)",
    file: ".codeium/windsurf/mcp_config.json",
    detect: ".codeium/windsurf",
    format: "json",
    key: MCP,
    entry: std,
    verified: false,
    note: "Windsurf is now Devin Desktop; this old path is not verified. Use chatlens connect devin, or add it by hand.",
  },
  { id: "qwen", label: "Qwen Code", file: ".qwen/settings.json", detect: ".qwen", format: "json", key: MCP, entry: std, verified: true },
  {
    id: "kimi",
    label: "Kimi CLI",
    file: ".kimi/mcp.json",
    detect: ".kimi",
    format: "json",
    key: MCP,
    entry: (command, args) => ({ command, args, env: {} }),
    verified: true,
  },
  {
    id: "opencode",
    label: "opencode",
    file: ".config/opencode/opencode.json",
    detect: ".config/opencode",
    format: "json",
    key: ["mcp", "servers"],
    entry: (command, args) => ({ type: "local", command: [command, ...args] }),
    verified: true,
    note: "opencode config V2 shape (mcp.servers).",
  },
  { id: "grok", label: "Grok Build CLI", file: ".grok/config.toml", detect: ".grok", format: "toml", verified: true },
];

/** How to run this chatlens: compiled binary → itself; dev checkout → bun + the cli script. */
export function selfCommand(): string[] {
  return Bun.main.startsWith("/$bunfs") ? [process.execPath] : [process.execPath, resolve(import.meta.dir, "cli.ts")];
}

/** The command agents should run. */
export function chatlensCommand(profile?: string): { command: string; args: string[] } {
  const [command, ...pre] = selfCommand();
  return { command: command!, args: [...pre, "mcp", ...(profile ? ["--profile", profile] : [])] };
}

const BEGIN = "# >>> chatlens (managed by `chatlens connect`; remove with `chatlens disconnect`)";
const END = "# <<< chatlens";
const tomlBlock = (command: string, args: string[]) =>
  `${BEGIN}\n[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n${END}\n`;
const blockRe = new RegExp(`${BEGIN.replace(/[.*+?^${}()|[\]\\`]/g, "\\$&")}\\n[\\s\\S]*?${END}\\n?`);

export function snippet(agent: Agent, command: string, args: string[]): string {
  if (agent.format === "toml") return tomlBlock(command, args);
  return JSON.stringify(agent.key!.reduceRight<object>((inner, k) => ({ [k]: inner }), { [NAME]: agent.entry!(command, args) }), null, 2);
}

export type Outcome = "added" | "updated" | "unchanged" | "removed" | "not-connected" | "not-installed" | "print-only" | "error";

export interface Change {
  agent: Agent;
  outcome: Outcome;
  file: string;
  backup?: string;
  diff?: string[];
  message?: string;
}

type Obj = Record<string, unknown>;
/** The servers object at `path`, created on demand when `create` is set. */
function at(obj: Obj, path: string[], create: boolean): Obj | undefined {
  let cur: Obj = obj;
  for (const k of path) {
    const next = cur[k];
    if (next === undefined || next === null) {
      if (!create) return undefined;
      cur[k] = {};
    } else if (typeof next !== "object" || Array.isArray(next)) return undefined;
    cur = cur[k] as Obj;
  }
  return cur;
}
/** Remove empty objects ChatLens left behind along `path`. */
function prune(obj: Obj, path: string[]) {
  for (let i = path.length; i > 0; i--) {
    const parent = at(obj, path.slice(0, i - 1), false);
    const child = parent?.[path[i - 1]!];
    if (parent && child && typeof child === "object" && !Object.keys(child).length) delete parent[path[i - 1]!];
  }
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
function backup(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  const b = `${file}.chatlens-backup-${stamp()}`;
  copyFileSync(file, b);
  return b;
}

const isInstalled = (a: Agent) => existsSync(join(home(), a.detect));

export function connectAgent(agent: Agent, profile?: string, dryRun = false): Change {
  const file = join(home(), agent.file);
  if (!agent.verified) return { agent, outcome: "print-only", file, message: agent.note };
  if (!isInstalled(agent)) return { agent, outcome: "not-installed", file };
  const { command, args } = chatlensCommand(profile);
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";

  if (agent.format === "toml") {
    const block = tomlBlock(command, args);
    const old = current.match(blockRe)?.[0];
    if (old === block || old === block.trimEnd()) return { agent, outcome: "unchanged", file };
    if (!old && new RegExp(`^\\[mcp_servers\\.${NAME}\\]`, "m").test(current))
      return { agent, outcome: "error", file, message: "a [mcp_servers.chatlens] entry exists that ChatLens didn't write; left as is." };
    const next = old ? current.replace(blockRe, block) : `${current}${current && !current.endsWith("\n") ? "\n" : ""}${current ? "\n" : ""}${block}`;
    const diff = [...(old ? old.trimEnd().split("\n").map((l) => `- ${l}`) : []), ...block.trimEnd().split("\n").map((l) => `+ ${l}`)];
    if (dryRun) return { agent, outcome: old ? "updated" : "added", file, diff };
    const b = backup(file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    return { agent, outcome: old ? "updated" : "added", file, backup: b, diff };
  }

  let obj: Obj;
  try {
    obj = current.trim() ? JSON.parse(current) : {};
  } catch {
    return { agent, outcome: "error", file, message: "config is not plain JSON (comments?); left as is. Use chatlens connect --print." };
  }
  const where = agent.key!.join(".");
  const servers = at(structuredClone(obj), agent.key!, true);
  if (!servers) return { agent, outcome: "error", file, message: `${where} is not an object; left as is.` };
  const want = agent.entry!(command, args);
  const had = servers[NAME];
  if (JSON.stringify(had) === JSON.stringify(want)) return { agent, outcome: "unchanged", file };
  const diff = [...(had ? [`- ${where}.${NAME} = ${JSON.stringify(had)}`] : []), `+ ${where}.${NAME} = ${JSON.stringify(want)}`];
  if (dryRun) return { agent, outcome: had ? "updated" : "added", file, diff };
  const b = backup(file);
  at(obj, agent.key!, true)![NAME] = want;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`);
  return { agent, outcome: had ? "updated" : "added", file, backup: b, diff };
}

export function disconnectAgent(agent: Agent): Change {
  const file = join(home(), agent.file);
  if (!existsSync(file)) return { agent, outcome: "not-connected", file };
  const current = readFileSync(file, "utf8");
  if (agent.format === "toml") {
    if (!blockRe.test(current)) return { agent, outcome: "not-connected", file };
    const b = backup(file);
    writeFileSync(file, current.replace(blockRe, "").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, ""));
    return { agent, outcome: "removed", file, backup: b };
  }
  let obj: Obj;
  try {
    obj = JSON.parse(current);
  } catch {
    return { agent, outcome: "error", file, message: "config is not plain JSON; left as is." };
  }
  const servers = at(obj, agent.key!, false);
  if (!servers || !(NAME in servers)) return { agent, outcome: "not-connected", file };
  const b = backup(file);
  delete servers[NAME];
  prune(obj, agent.key!);
  writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`);
  return { agent, outcome: "removed", file, backup: b };
}

export function genericHelp(profile?: string): string {
  const { command, args } = chatlensCommand(profile);
  const port = loadConfig().http_port;
  return [
    "Any MCP client:",
    `  stdio:      command ${JSON.stringify(command)}  args ${JSON.stringify(args)}`,
    `  local HTTP: run \`chatlens serve\`, then use http://127.0.0.1:${port}/mcp`,
    "              with header  Authorization: Bearer <token>   (token: chatlens serve --show-token)",
    "  remote:     the ChatLens Cloud URL with OAuth (see docs/USER_GUIDE.md)",
  ].join("\n");
}

function printChange(c: Change) {
  console.log(`${c.agent.label}: ${c.outcome}${c.message ? ` (${c.message})` : ""}${["added", "updated", "removed"].includes(c.outcome) ? `  ${c.file}` : ""}`);
  for (const l of c.diff ?? []) console.log(`    ${l}`);
  if (c.backup) console.log(`    backup: ${c.backup}`);
  if (["added", "updated"].includes(c.outcome) && c.agent.note) console.log(`    ${c.agent.note}`);
}

export function connectCmd(target: string | undefined, flags: Record<string, string | true>): number {
  const profile = typeof flags.profile === "string" ? flags.profile : undefined;
  if (profile && !loadConfig().profiles.includes(profile)) throw new Error(`Profile "${profile}" does not exist.`);
  const printOnly = flags.print !== undefined;
  const name = target ?? (typeof flags.print === "string" ? flags.print : undefined);
  const { command, args } = chatlensCommand(profile);
  if (printOnly) {
    const list = name ? AGENTS.filter((a) => a.id === name) : AGENTS;
    if (!list.length) console.log(genericHelp(profile));
    for (const a of list) console.log(`# ${a.label}: ${a.file}${a.verified ? "" : " (format not verified)"}\n${snippet(a, command, args)}\n`);
    return 0;
  }
  if (flags.all) {
    const changes = AGENTS.filter(isInstalled).map((a) => connectAgent(a, profile));
    if (!changes.length) console.log(`No supported agents found.\n${genericHelp(profile)}`);
    for (const c of changes) printChange(c);
    return changes.some((c) => c.outcome === "error") ? 1 : 0;
  }
  if (!name) {
    console.log("Agents on this Mac (run `chatlens connect --all`, or `chatlens connect <id>`):");
    for (const a of AGENTS) {
      const c = isInstalled(a) ? connectAgent(a, profile, true) : undefined;
      console.log(`  ${a.id.padEnd(15)} ${a.label.padEnd(22)} ${c ? (c.outcome === "unchanged" ? "connected" : c.outcome === "print-only" ? "print-only" : "not connected") : "not found"}`);
    }
    console.log(`\n${genericHelp(profile)}`);
    return 0;
  }
  const agent = AGENTS.find((a) => a.id === name);
  if (!agent) {
    console.log(`Unknown agent "${name}". Known: ${AGENTS.map((a) => a.id).join(", ")}.\n${genericHelp(profile)}`);
    return 1;
  }
  const c = connectAgent(agent, profile);
  if (c.outcome === "print-only") console.log(`${agent.label}: ${agent.note}\n${snippet(agent, command, args)}`);
  else printChange(c);
  return c.outcome === "error" || c.outcome === "not-installed" ? 1 : 0;
}

export function disconnectCmd(target: string | undefined, flags: Record<string, string | true>): number {
  const list = flags.all ? AGENTS.filter((a) => a.verified) : AGENTS.filter((a) => a.id === target);
  if (!list.length) throw new Error("usage: chatlens disconnect <agent>|--all");
  for (const a of list) printChange(disconnectAgent(a));
  return 0;
}
