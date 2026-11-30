// Fails if a tracked (or staged, with --staged) file looks like it holds a secret. Usage: bun scripts/secret-scan.ts [--staged] [files...]
import { readFileSync, statSync } from "node:fs";

export const PATTERNS: Array<[string, RegExp]> = [
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["Anthropic/OpenAI key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Google OAuth client secret", /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/],
  ["Cloudflare API token", /\bCLOUDFLARE_API_TOKEN\s*=\s*\S{20,}/],
];

export function scan(files: string[]): string[] {
  const hits: string[] = [];
  for (const f of files) {
    try {
      if (!statSync(f).isFile() || statSync(f).size > 2_000_000) continue;
    } catch {
      continue;
    }
    const text = readFileSync(f, "utf8");
    for (const [name, re] of PATTERNS) if (re.test(text)) hits.push(`${f}: looks like a ${name}`);
  }
  return hits;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const staged = args.includes("--staged");
  const named = args.filter((a) => !a.startsWith("--"));
  const files = named.length
    ? named
    : Bun.spawnSync(["git", ...(staged ? ["diff", "--cached", "--name-only", "--diff-filter=ACM"] : ["ls-files"])]).stdout.toString().split("\n").filter(Boolean);
  const hits = scan(files.filter((f) => f !== "scripts/secret-scan.ts"));
  for (const h of hits) console.error(h);
  console.log(hits.length ? `secret scan: ${hits.length} problem(s)` : `secret scan: ${files.length} files clean`);
  process.exit(hits.length ? 1 : 0);
}
