// Builds dist/chatlens.mcpb (Claude desktop one-click bundle) for this Mac's architecture, then validates it.
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MCPB = "@anthropic-ai/mcpb@2.1.2";
const arch = process.arch === "arm64" ? "arm64" : "x64";
const run = (cmd: string[], cwd?: string) => {
  const r = Bun.spawnSync(cmd, { cwd, stdin: "ignore", stdout: "inherit", stderr: "inherit" }); // mcpb waits on an open stdin
  if (r.exitCode !== 0) process.exit(r.exitCode ?? 1);
};
run(["bun", "scripts/build.ts", arch]);
const stage = mkdtempSync(join(tmpdir(), "chatlens-mcpb-"));
try {
  mkdirSync(join(stage, "server"));
  cpSync("bundle/manifest.json", join(stage, "manifest.json"));
  cpSync(`dist/chatlens-darwin-${arch}`, join(stage, "server", "chatlens"));
  run(["bunx", MCPB, "validate", join(stage, "manifest.json")]);
  run(["bunx", MCPB, "pack", stage, join(process.cwd(), "dist", "chatlens.mcpb")]);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log("built dist/chatlens.mcpb");
