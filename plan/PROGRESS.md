# Progress

Claude Code adds one entry per finished task. Newest at the bottom.

Format:

```
## T<id>: <title> (<date>)
Built: <one line>
Evidence:
$ <command>
<key output lines>
Commit: <hash>
```

## T0.1: Repo, Bun + TypeScript, lint, typecheck, tests (2026-11-30)
Built: git repo, Bun 1.4.5 (installed via npm, Homebrew was too slow), TypeScript 7.0.2, Biome 2.6.9 lint, bun test, .gitignore for .env, *.db, *.sqlite, archives, snapshots.
Evidence:
$ bun test
 1 pass, 0 fail
$ bun run typecheck
$ tsc --noEmit -p .   (no errors)
$ bun run lint
Checked 20 files. No fixes applied.
