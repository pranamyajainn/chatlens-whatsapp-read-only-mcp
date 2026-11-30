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

## T1.1: Find sources and clear statuses (2026-11-30)
Built: src/source.ts findSources(): scans group.net.whatsapp.*.shared, detects the message DB by its tables (ChatStorage.sqlite checked first, opened immutable for table names only), statuses not_found, not_linked, no_disk_access, unreadable_format, schema_changed.
Evidence:
$ bun test test/reader.test.ts
 (pass) status not_found / not_linked / no_disk_access (folder and Group Containers) / unreadable_format / schema_changed / detects the message database by its tables

## T1.2: Snapshot read (2026-11-30)
Built: withSnapshot(): copies DB + -wal + -shm to a fresh 0700 temp folder (re-copies if WhatsApp writes during the copy), opens the copy read-only (no immutable=1), deletes it in a finally block.
Evidence:
 (pass) sync leaves WhatsApp's files byte-identical with the same mtime
 (pass) sync works when WhatsApp's files and folder are read-only (never opened for writing)
 (pass) rows that exist only in the -wal file are imported
 (pass) snapshot folder is private and always deleted, even on error

## T1.3: Schema fingerprint, mapping, Core Data dates (2026-11-30)
Built: readSchema() (fingerprint over the 5 read tables, required-column check), readChats/readMessages mapping (optional columns used only if present), coreDataToMs (+978307200 s).
Evidence:
 (pass) schema fingerprint is stable and lists only the tables ChatLens reads
 (pass) Core Data dates convert to UTC

## T1.4: Account identity, type, label, switch detection (2026-11-30)
Built: account_id = sha256(own JID)[:12] (OwnJabberID from the container plist via plutil, fallback Core Data store UUID); type business if the container name says SMB/Business, else unknown; `chatlens account label`; source→account map in config, switch → old archive frozen as switched_out, new archive created.
Evidence:
 (pass) account id is a hash of the own JID; account switch creates a new archive
 (pass) business container is typed business; label can be changed

## T1.5: Archive per account, FTS5, incremental sync, deletion mirroring, keep_history (2026-11-30)
Built: src/archive.ts (0700/0600, rollback journal + secure_delete, FTS5 external content with triggers), src/sync.ts (lock file, per-chat watermark, 7-day edit/delete window, keep_history).
Evidence:
 (pass) archive folder is 0700 and file 0600
 (pass) incremental sync picks up new messages, edits and deletions in the window
 (pass) keep_history keeps messages deleted in WhatsApp, marked deleted
 (pass) FTS5 search finds Hindi, Hinglish and emoji text

## T1.6: Allowlist (2026-11-30)
Built: metadata for every chat, message rows only for allowed chats; deny deletes rows, rebuilds FTS, VACUUM.
Evidence:
 (pass) metadata for every chat, messages only for allowed chats
 (pass) deny purges content: denied text is absent from the raw archive bytes (also no -wal/-journal left, and a later sync does not bring it back)

## T1.7: Key tables never read or copied (security test #8) (2026-11-30)
Built: reader queries only ZWACHATSESSION, ZWAMESSAGE, ZWAGROUPMEMBER, ZWAMEDIAITEM, Z_METADATA; key store file never opened when ChatStorage.sqlite matches.
Evidence:
 (pass) key and session tables are never read or copied (no key table names or dummy key bytes in the archive file)
 (pass) the reader only queries whitelisted tables (static check)

## T1.8: CLI doctor, status, chats, allow, deny, account, sync (2026-11-30)
Built: src/cli.ts, src/doctor.ts. doctor --fixture runs end-to-end on two synthetic accounts in a temp HOME and prints counts only.
Evidence:
$ bun src/cli.ts doctor --fixture
PASS  sources found  (2 sources, all ok)
PASS  schema has required columns  (fingerprint 9e4e3d817ec66f91)
PASS  first sync  (2 accounts)
PASS  sync imports allowed chats  (40 messages imported)
PASS  archive permissions 0700/0600
PASS  rows only in the -wal file were read  (2 WAL-only rows)
PASS  archive counts  (12 chats, 10 allowed, 40 messages)
PASS  no key or session data in archives
PASS  deny purges message text from the archive file
PASS  WhatsApp files unchanged (hash + mtime)
PASS  failure modes give clear statuses  (schema_changed, unreadable_format, no_disk_access, not_linked, not_found)
doctor: all 11 checks passed
$ bun test  → 31 pass, 0 fail (incl. "doctor --fixture passes and prints no content", security test #15)
$ bun run typecheck && bun run lint  → clean
