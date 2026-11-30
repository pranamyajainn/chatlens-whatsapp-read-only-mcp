// launchd agents: sync every N seconds, and (opt-in) the remote connector. No root needed.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, loadConfig } from "./config";
import { selfCommand } from "./connect";
import { chatlensDir, home } from "./paths";

export const SYNC_LABEL = "ai.sahajta.chatlens.sync";
export const REMOTE_LABEL = "ai.sahajta.chatlens.remote";
export const plistPath = (label: string) => join(home(), "Library", "LaunchAgents", `${label}.plist`);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plist(label: string, args: string[], opts: { interval?: number; keepAlive?: boolean }): string {
  const log = join(chatlensDir(), "logs", `${label.split(".").pop()}.log`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${esc(label)}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${esc(a)}</string>`).join("\n")}
  </array>
  <key>RunAtLoad</key><true/>
${opts.interval ? `  <key>StartInterval</key><integer>${opts.interval}</integer>\n` : ""}${opts.keepAlive ? "  <key>KeepAlive</key><true/>\n  <key>ThrottleInterval</key><integer>10</integer>\n" : ""}  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>${esc(log)}</string>
  <key>StandardErrorPath</key><string>${esc(log)}</string>
</dict>
</plist>
`;
}

const launchctl = () => !process.env.CHATLENS_NO_LAUNCHCTL;
const domain = () => `gui/${process.getuid?.() ?? 501}`;

export function installAgent(label: string, args: string[], opts: { interval?: number; keepAlive?: boolean }) {
  const path = plistPath(label);
  mkdirSync(join(home(), "Library", "LaunchAgents"), { recursive: true });
  ensureDir(join(chatlensDir(), "logs"));
  writeFileSync(path, plist(label, [...selfCommand(), ...args], opts));
  const lint = Bun.spawnSync(["/usr/bin/plutil", "-lint", path]);
  if (lint.exitCode !== 0) throw new Error(`invalid plist: ${lint.stdout}`);
  if (launchctl()) {
    Bun.spawnSync(["/bin/launchctl", "bootout", `${domain()}/${label}`], { stderr: "ignore" });
    const r = Bun.spawnSync(["/bin/launchctl", "bootstrap", domain(), path]);
    if (r.exitCode !== 0) throw new Error(`launchctl bootstrap failed: ${r.stderr.toString().trim()}`);
  }
  return path;
}

export function uninstallAgent(label: string): boolean {
  const path = plistPath(label);
  if (launchctl()) Bun.spawnSync(["/bin/launchctl", "bootout", `${domain()}/${label}`], { stderr: "ignore" });
  const had = existsSync(path);
  rmSync(path, { force: true });
  return had;
}

export function agentStatus(label: string): string {
  if (!existsSync(plistPath(label))) return "not installed";
  if (!launchctl()) return "installed";
  return Bun.spawnSync(["/bin/launchctl", "print", `${domain()}/${label}`], { stdout: "ignore", stderr: "ignore" }).exitCode === 0
    ? "installed and running"
    : "installed but not loaded (run chatlens service install again)";
}

export function serviceCmd(sub: string | undefined): number {
  if (sub === "install") {
    const s = loadConfig().sync_interval_s;
    console.log(`sync service installed: every ${s} seconds\n  ${installAgent(SYNC_LABEL, ["sync", "--once", "--quiet"], { interval: s })}`);
    return 0;
  }
  if (sub === "uninstall") {
    console.log(uninstallAgent(SYNC_LABEL) ? "sync service removed" : "sync service was not installed");
    return 0;
  }
  if (sub === "status" || !sub) {
    console.log(`sync service: ${agentStatus(SYNC_LABEL)}`);
    console.log(`remote connector: ${agentStatus(REMOTE_LABEL)}`);
    return 0;
  }
  throw new Error("usage: chatlens service install|uninstall|status");
}
