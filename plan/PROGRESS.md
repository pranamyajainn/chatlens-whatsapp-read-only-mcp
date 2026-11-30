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

## T0.3: Synthetic fixture generator (2026-11-30)
Built: src/fixture.ts + scripts/make-fixture.ts. Personal and business accounts, WAL-only recent rows, key tables with dummy values, injection message, Hindi/Hinglish/emoji, 5,000-char message, media, reply, deleted message, broken variants (missing_column, not_sqlite, no_access, not_linked). Numbers use an invalid prefix (91 0...), names are synthetic.
Evidence:
$ bun test test/fixture.test.ts
 4 pass, 0 fail  (deterministic rows, WAL-only rows absent from main file, cases covered, broken variants)
$ bun run typecheck && bun run lint   (clean)
