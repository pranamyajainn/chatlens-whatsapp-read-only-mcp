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

## T2.1: stdio MCP server with the 5 read-only tools (2026-11-30)
Built: src/tool-defs.ts (JSON Schema tool list, readOnlyHint on all), src/tools.ts (transport-independent logic), src/mcp.ts (SDK low-level Server, stdio), `chatlens mcp [--profile] [--account]`.
Evidence:
$ bun test test/mcp.test.ts
 (pass) MCP end-to-end over stdio (personal fixture) > tools, formats and allowlist
 (pass) MCP end-to-end over stdio (business fixture) > tools, formats and allowlist
 (uses the official SDK Client + StdioClientTransport against `bun src/cli.ts mcp`)

## T2.2: Output format (2026-11-30)
Built: src/format.ts: untrusted-content header, <<<CHATLENS_CONTENT_BEGIN/END>>> delimiters (content can't fake them), one line per message, 2,000-char truncation, ~8,000-token cap, base64url cursors, masked numbers, time zone with UTC offset.
Evidence:
$ bun test test/format.test.ts test/mcp.test.ts
 (pass) masking / time zone with UTC offset / message line format, media and voice notes
 (pass) content can't fake the delimiters or break the one-line format
 (pass) truncation at 2,000 characters with a note / token cap keeps whole lines under the budget / time parsing
 (pass) paging with cursors, oldest first, and the token cap
 (pass) read_chat output snapshot  (test/__snapshots__/mcp.test.ts.snap)

## T2.3: Local HTTP on 127.0.0.1 + Keychain token (security test #6) (2026-11-30)
Built: serveHttp(): Bun.serve on 127.0.0.1 only, SDK WebStandardStreamableHTTPServerTransport (stateless), bearer token (Keychain `chatlens-http-token`, fallback 0600 file), Host-header check against DNS rebinding.
Evidence:
$ bun test test/http.test.ts
 (pass) local HTTP: 127.0.0.1 only, 401 without token, works with token  (0.0.0.0 throws; no token 401; wrong token 401; bad Host 403; SDK HTTP client lists 5 tools and reads)
 (pass) token is stored privately and reused
 (pass) chatlens serve --host 0.0.0.0 refuses to start

## T2.4: Profiles (security test #5) (2026-11-30)
Built: `chatlens profile create|add|remove|list`; `mcp/serve --profile`; unknown profile refuses to start.
Evidence:
 (pass) a connection bound to a profile can't see other chats, including via search and counts

## T2.5: Audit log + chatlens activity (2026-11-30)
Built: src/audit.ts: ~/.chatlens/audit.log, JSON lines, 0600, rotated at 5 MB, metadata only (tool, transport, client, profile, account ids, chat ids, count, ok).
Evidence:
 (pass) audit log has metadata only, and chatlens activity shows it

## T2.6: pause / resume (2026-11-30)
Built: ~/.chatlens/PAUSED flag checked first in every tool call (all transports share runTool) and in sync.
Evidence:
 (pass) paused → every tool returns a clear paused error

## T2.7: No write tool (security test #3) (2026-11-30)
Evidence:
 (pass) there is no write tool and no code path that drives the WhatsApp app  (exact 5-tool list, readOnlyHint, unknown "send_message" refused, no osascript/AppleScript/System Events/open -a/whatsapp:// in src)
$ bun src/cli.ts doctor --fixture  → doctor: all 14 checks passed (now includes 3 MCP checks: exact read-only tool list, header on every result, hidden chats never in output)
$ bun test → 49 pass, 0 fail; typecheck and lint clean

## T3.1: connect / disconnect / --print (2026-11-30)
Built: src/connect.ts: agent table, JSON and TOML (marked block) editing, timestamped backups, diff shown, idempotent, disconnect removes only ChatLens entries, refuses JSON-with-comments and hand-written entries, generic help for unknown agents.
Evidence:
$ bun test test/connect.test.ts
 (pass) connect --all adds entries with backups, is idempotent, disconnect restores
 (pass) one test per supported agent: connect writes the documented shape
 (pass) --print shows the snippet without editing; missing agents are skipped
 (pass) hand-written entries and JSON with comments are left alone
 (pass) --profile is passed to the agent command
$ bun test → 54 pass, 0 fail; typecheck and lint clean

## T4.1: launchd sync service + lock file (2026-11-30)
Built: src/service.ts: ~/Library/LaunchAgents/ai.sahajta.chatlens.sync.plist runs `chatlens sync --once --quiet` every sync_interval_s (60), validated with plutil -lint, loaded with launchctl bootstrap (skipped in tests); status; uninstall. Lock file from T1.5 (O_EXCL + pid, stale lock taken over).
Evidence:
$ bun test test/service.test.ts
 (pass) service install writes a valid launchd plist; status; uninstall
 (pass) lock file: a running sync blocks a second one; a stale lock is taken over

## T4.2: Single-binary builds, install script, uninstall (2026-11-30)
Built: scripts/build.ts (bun build --compile, darwin arm64 + x64), install.sh (copies to ~/.local/bin, runs setup), `chatlens uninstall [--keep-archive]`.
Evidence:
$ bun run build → dist/chatlens-darwin-arm64: Mach-O 64-bit executable arm64; dist/chatlens-darwin-x64: Mach-O 64-bit executable x86_64
$ dist/chatlens-darwin-arm64 doctor --fixture → doctor: all 14 checks passed
 (pass) built binaries pass doctor --fixture; install script; uninstall  (arm64 native, x64 under Rosetta)
 (pass) uninstall removes service, agent entries and data; --keep-archive keeps archives

## T4.3: chatlens setup (2026-11-30)
Built: src/setup.ts: checks Full Disk Access, opens the FDA settings pane, waits and re-checks, finds WhatsApp, numbered chat picker, offers connect and service.
Evidence:
 (pass) setup with no Full Disk Access shows the fix, opens the pane, waits, then fails clearly
 (pass) setup continues once access is granted, lets the user pick chats

## T4.4: Format-change handling (2026-11-30)
Evidence:
 (pass) format change: sync stops, archive is kept, status and message are clear  (not_sqlite → unreadable_format, missing column → schema_changed; archive message count unchanged; list_accounts shows the status; archive still readable)
Also fixed: an empty token file can never authorize HTTP (token must be 32+ chars; uninstall deletes the file).
$ bun test → 61 pass, 0 fail; typecheck and lint clean

## T0.2: Research check → docs/RESEARCH.md (2026-11-30)
Built: docs/RESEARCH.md: MCP SDK (v1 1.32.2 vs v2 2.4.0, transports), MCP authorization spec 2026-07-28, every agent format in AGENT_SETUP.md (+ Devin Desktop, Grok Build), WhatsApp Mac schema from 4 public sources (with conflicts listed), Cloudflare OAuth provider 1.4.0 and vitest-plugin 1.10.1, Bun SQLite. Every item has a link and the date 2026-11-30. Section 8 records what changed in the build because of it.
Evidence: docs/RESEARCH.md (sections 1-8). Applied: chat type by JID suffix (new test "chat type comes from the JID suffix first"), agent formats updated, cloud endpoint does not claim 2026-07-28, vitest-plugin instead of the deprecated pool.

## T3.2: Verified support for each agent (2026-11-30)
Built: verified formats wired into src/connect.ts: Claude Code, Claude desktop, Codex, Gemini CLI, Cursor (type stdio), Devin Desktop (new path), Qwen Code, Kimi CLI, opencode (V2 mcp.servers), Grok Build CLI. Legacy Windsurf path is print-only (not verified). Nod/n8n uses the local HTTP route (generic help).
Evidence:
$ bun test test/connect.test.ts
 (pass) one test per supported agent: connect writes the documented shape  (loops over all 10 verified agents)
 (pass) connect --all adds entries with backups, is idempotent, disconnect restores  (legacy Windsurf file untouched)
$ bun test → 62 pass, 0 fail

## T5.1: Worker with OAuth 2.1 provider, Google login, dev-only stub login (2026-11-30)
Built: cloud/ (Cloudflare Worker): @cloudflare/workers-oauth-provider 1.4.0 (DCR at /register, PKCE S256, RFC 8414 + RFC 9728 metadata, 1-hour access tokens, refresh tokens), consent page with Macs + profile + "Read-only", Google sign-in, dev stub login only when ENV=dev AND host is localhost.
Evidence:
$ bun run test:remote   (vitest 5.1.2 + @cloudflare/vitest-plugin 1.10.1, inside workerd)
 ✓ publishes authorization-server and protected-resource metadata
 ✓ rejects /mcp without a token, with a WWW-Authenticate pointer
 ✓ full flow: dynamic registration, login, consent, PKCE token, MCP calls, refresh
 ✓ PKCE: a wrong code_verifier gets no token
 ✓ consent requires login, CSRF, and Deny returns access_denied
 ✓ dev stub login only with ENV=dev on localhost; Google login builds the right redirect

## T5.2: Durable Object per user: registry, WebSocket, routing, 20 s timeout, offline errors (2026-11-30)
Built: cloud/src/hub.ts (UserHub): device registry, hibernatable WebSockets tagged by device, token-hash check, relay with timeout (RELAY_TIMEOUT_MS, 20000 in production), clear offline / remote-off / timeout errors.
Evidence:
 ✓ pairs a device with a code; only the right token can connect
 ✓ routes a call to the device and back; offline, remote-off and timeout give clear errors

## T5.3: Mac side: chatlens remote pair|enable|disable|status, WebSocket, backoff, double opt-in (2026-11-30)
Built: src/remote.ts: pairing sends only the token hash; token in Keychain (0600 file fallback); `remote enable` installs a KeepAlive launchd agent; outbound WebSocket with exponential backoff + jitter; the Mac refuses relay calls when remote is disabled locally, paused, or the profile doesn't exist.
Evidence:
$ bun test test/remote.test.ts
 (pass) pair: only the token hash leaves the Mac; token stored privately; remote stays off
 (pass) relay calls run on the local archive with the allowlist; double opt-in and pause are enforced on the Mac (incl. reconnect after drop)
 (pass) remote disable stops the connector and removes its launchd agent

## T5.4: Remote MCP endpoint: same tools + list_devices + device param; grant scopes (2026-11-30)
Built: cloud/src/mcp.ts (stateless Streamable HTTP, JSON responses, protocol 2025-11-25/06-18/03-26), REMOTE_TOOLS shared with the Mac.
Evidence:
 ✓ list_devices, device param, fan-out, grant device scope and profile
 ✓ rate limit per connection
$ bun test test/remote-e2e.test.ts
 (pass) claude.ai-style client reads the Mac's allowed chats through ChatLens Cloud  (wrangler dev + real `chatlens remote` client + official MCP SDK client, OAuth DCR + PKCE, reads WAL-only fixture message; non-allowed chat refused)

## T5.5: Dashboard (2026-11-30)
Built: server-rendered pages: pair, devices (online, last sync, accounts, remote on/off, remove), connections (revoke), activity (metadata only), delete account, privacy page. CSRF token + Origin check, HTML escaping, CSP, no framing.
Evidence:
 ✓ needs login; shows devices, connections, activity, settings; escapes device names
 ✓ delete account removes all server data and revokes tokens

## T5.6: No content stored or logged on the server (security test #10) (2026-11-30)
Evidence:
 ✓ a relay round trip leaves no message text in KV, Durable Object storage or logs

## T5.7: Two-user isolation and revocation (security tests #9 and #11) (2026-11-30)
Evidence:
 ✓ user B's grant can't reach user A's device
 ✓ a revoked grant gets 401
 (and on the Mac: "device with remote disabled refuses relay calls", in test/remote.test.ts)
$ bun test → 66 pass, 0 fail; bun run test:remote → 15 passed; typecheck (root + cloud) and lint clean

## T5.8: Deploy guide (2026-11-30) → blocked
Built: docs/DEPLOY.md with exact steps. The real deploy needs Pranamya's Cloudflare login and Google client → [b], see BLOCKERS.md.

## Security tests #1, #12, #16 (2026-11-30)
Built: scripts/secret-scan.ts, .githooks/pre-commit (core.hooksPath set), scripts/ci.sh (frozen lockfile + all checks).
Evidence:
$ bun test test/security.test.ts
 (pass) no WhatsApp client libraries in the lockfile; the core reader has no network code
 (pass) dependencies are pinned, lockfile is committed, no install scripts are trusted
 (pass) secret scan passes on the repo and catches planted secrets; .env is ignored; pre-commit hook runs it
 (pass) no valid-looking Indian mobile numbers in tracked files  (caught one in test/format.test.ts; replaced with an invalid-prefix number)
$ bun test → 70 pass, 0 fail

## T6.1: User docs in plain words (2026-11-30)
Built: docs/USER_GUIDE.md: install, Full Disk Access, pick chats, profiles, connect agents, remote, both account types, privacy, pause, health, uninstall. README links to it.
Evidence: docs/USER_GUIDE.md; every command in it exists in `chatlens help` and is covered by tests (cli, connect, service, remote).

## T6.2: Claude desktop one-click bundle (2026-11-30)
Built: bundle/manifest.json (MCPB manifest 0.3, server.type binary) + scripts/bundle.ts → dist/chatlens.mcpb.
Evidence:
$ bun run bundle
Manifest schema validation passes!
Output: dist/chatlens.mcpb   (manifest.json + server/chatlens, rwxr-xr-x)
$ <unzipped>/server/chatlens doctor --fixture → doctor: all 14 checks passed
Not yet tried inside Claude Desktop itself (part of T7.3).

## T6.3: Release checklist (2026-11-30) → blocked
Built: docs/RELEASE.md. Not executed: signing (Apple Developer ID), privacy policy, terms, legal check need Pranamya → [b], see BLOCKERS.md.

## T7.1-T7.4: Real device (2026-11-30) → blocked
$ bun src/cli.ts doctor   (real HOME, counts and status only)
FAIL  WhatsApp data folder  (WhatsApp for Mac is not installed (no WhatsApp data folder found). ...)
→ [b] with exact steps in BLOCKERS.md.

## Self-review fixes (2026-11-30)
- Key store files (Axolotl*.sqlite) are now skipped before any open, even when ChatLens has to look past ChatStorage.sqlite. New test: "the key store (Axolotl.sqlite) is never opened, even when ChatStorage.sqlite is missing".
- Cloud Durable Object answers the Mac's keepalive ping without waking up.

## Final run (2026-11-30)
$ bun test → 71 pass, 0 fail, exit code 0
$ bun run test:remote → 15 passed (workerd)
$ bun run typecheck → tsc root + cloud, exit 0
$ bun run lint → Checked 71 files. No fixes applied. exit 0
$ bun src/cli.ts doctor --fixture → doctor: all 14 checks passed, exit 0
$ bun scripts/secret-scan.ts → 78 files clean
$ read-only proof tests (no write tool, never opened for writing, byte-identical, allowlist on both fixtures, key tables, key store never opened, profile isolation, deny purge) → 9 pass, 0 fail

## T5.8: Deployed ChatLens Cloud (2026-11-30)
Built: email + password accounts in the Worker (no Google setup needed); deployed to Cloudflare free plan; Mac app defaults to the live link.
Evidence:
$ bun run test:remote → 19 passed (4 new: sign up/in, lockout, claude.ai sign-in tab returns to consent, delete frees email)
$ npx wrangler deploy → https://chatlens.chatlens-cloud.workers.dev (Version 64b9183f-faf3-4c3b-a3ab-e3880cf4e885)
Live checks (curl): /privacy 200; /.well-known/oauth-authorization-server has registration_endpoint + S256; /.well-known/oauth-protected-resource/mcp ok; POST /mcp without token → 401 with resource_metadata; /login shows email + password and "Create an account"; /login/dev → 404 (dev login off); bad device token → 401; /api/pair/start → 8-char code, status "pending".
$ bun test → 72 pass, 0 fail; typecheck and lint clean
Not done by Claude Code: creating an account on the live site (that is for Pranamya or customers).

## T7.1: Real WhatsApp on Pranamya's Mac (2026-11-30)
Built/fixed from real data: chats whose name is a phone number are masked (60 chats); HTML-entity decoding; unlinked Business folder no longer counts as an error; `doctor --deep` count-only checks. chatlens installed at ~/.local/bin, Full Disk Access granted by Pranamya, launchd sync service running.
Evidence (counts only, run by launchd as the chatlens binary):
$ chatlens doctor --deep
PASS  required columns  (all present, fingerprint 5ad70fbf5b2909c4)
PASS  row counts  (317 chats, 49466 messages, 29668 group members, 44067 media items)
PASS  chat names (HTML-escaped / phone number used as name / empty)  (0 / 60 / 1)
PASS  own account id source  (OwnJabberID in preferences)
doctor: all 17 checks passed
$ chatlens status → account 60b79fa13fc3 status ok, 0/317 chats allowed, 0 messages
Findings recorded in docs/RESEARCH.md §9. bun test → 75 pass.

## T7.2 and T7.3 (claude.ai part): first real end-to-end use (2026-11-30)
Done: Pranamya allowed one test chat (named it in chat himself); background sync imported it; this Mac paired with the live ChatLens Cloud (account created by Pranamya on the site); remote turned on on the Mac (`chatlens remote enable`) and in the dashboard; ChatLens added as a custom connector in claude.ai; Pranamya asked a question and got an answer.
Evidence:
$ chatlens status → 1/317 chats allowed, 5665 messages
$ chatlens remote status → paired: yes (https://chatlens.chatlens-cloud.workers.dev, device 9a395d061f5199f9); enabled on this Mac: yes; connector process: installed and running
Dashboard (metadata only): device online, remote on; connection "Claude" (all devices, all allowed chats); activity: list_chats → 1 chat (c9e04fdc5746), read_chat → 50 messages from c9e04fdc5746 only.
Not yet: connecting Claude Code locally (`chatlens connect claude-code`).

## Ask mode and group sender names (2026-11-30)
Done: `chatlens access ask` → agents see all chat names (in the profile); reading a chat that is not allowed returns an approval link → the owner clicks Allow on the dashboard → the Mac allows the chat and syncs it. Off by default (allowlist). Deployed to the live cloud; this Mac is in ask mode.
Fix: group senders showed as "Unknown". Cause → WhatsApp stores a blank contact name for non-contacts, and `??` only skips NULL, so the blank won over the profile name. Now blanks are skipped (source.ts) and `displayName("")` is null. Fixture member 3 now has a blank contact name (as real WhatsApp does), which made the existing "Teen" test fail before the fix.
Evidence:
$ bun test → 80 pass, 0 fail; cloud tests → 21 pass; typecheck and lint clean
$ archive counts before the fix (real Mac) → 5,631 of 5,645 group messages from others had a blank sender name

## Fix: "Bad Gateway" in claude.ai after the Mac connector restarted (2026-11-30)
Cause → when the Mac reconnects, the cloud closes the old socket, but a killed process never confirms the close, so the closed socket stays listed first. The cloud sent to it → "send() after close()" → 500 → claude.ai showed Bad Gateway. Fix → send only on the newest open socket; a failed send returns "just disconnected, try again". Deployed (version a6c277e3).
Also: chat names match by words in ask mode (Mac side, ships with the next binary update); ask mode says "No chat matches".
Evidence:
$ cloud tests → 23 pass (new: reconnect case; closed-but-unconfirmed socket case, which failed with the exact production error before the fix)
$ bun test → 80 pass; typecheck and lint clean
Live: list_accounts through the claude.ai connector → answered by the Mac; read_chat on a not-yet-allowed group (by id) → "not shared yet" + approval link, no messages.

## In-app approval, list_chats reach, web redesign (2026-11-30)
Done: `allow_chat` remote tool → Claude shows its Allow button → the Mac allows and syncs the chat (profile checked on the Mac). Consent page "New chats" box; dashboard shows "In the app" / "Link only" per connection. `list_chats` filters by words and says "N of M chats" with a hint when more exist (317 chats > 200 per call). All web pages redesigned. Cloud deployed (version ce438620). Mac binary rebuilt (needs Full Disk Access again).
Evidence:
$ bun test → 81 pass, 0 fail (new: profile-bound approval refused outside the profile; failed before the Mac check)
$ cloud tests → 25 pass (new: allow_chat listed only with the box ticked, destructiveHint true, reaches the Mac with the profile; refused without the box)
Viewed locally in the browser pane: home, sign-up, dashboard, consent; light, dark, phone width.
