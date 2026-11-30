// Single-binary builds for Apple Silicon and Intel Macs. Usage: bun scripts/build.ts [arm64|x64]...
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ["arm64", "x64"];
for (const arch of targets) {
  const out = `dist/chatlens-darwin-${arch}`;
  const r = Bun.spawnSync(["bun", "build", "--compile", "--minify", `--target=bun-darwin-${arch}`, "src/cli.ts", "--outfile", out], {
    stdout: "inherit",
    stderr: "inherit",
  });
  if (r.exitCode !== 0) process.exit(r.exitCode ?? 1);
  console.log(`built ${out}`);
}
