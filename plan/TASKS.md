# Tasks

Status marks: `[ ]` todo, `[x]` done (evidence in PROGRESS.md), `[b]` blocked (ask in BLOCKERS.md).
Work in order unless a task is blocked. Each task lists its acceptance check.

## Phase 0: Setup

- [x] T0.1 Init git repo, Bun + TypeScript, lint, typecheck, test runner, `.gitignore` (.env, *.db, *.sqlite, archives, snapshots). Accept: `bun test`, typecheck and lint run clean.
- [ ] T0.2 Research check → docs/RESEARCH.md: MCP TS SDK version and transports; MCP authorization spec; each agent format in AGENT_SETUP.md; WhatsApp Mac schema from public sources; Cloudflare remote MCP + OAuth packages. Accept: every item has a link and a date.
- [x] T0.3 Synthetic fixture generator per docs/TESTING.md, personal + business accounts + broken variants. Accept: deterministic, used by tests, no real data.

## Phase 1: Reader and archive

- [x] T1.1 Find sources (`group.net.whatsapp.*.shared`), detect the message DB, clear statuses for not_found, not_linked, no_disk_access, unreadable_format, schema_changed. Accept: a test per status.
- [x] T1.2 Snapshot read (DB + wal + shm → 0700 temp, read-only, always deleted). Accept: source byte-identical + same mtime; WAL-only rows found.
- [x] T1.3 Schema fingerprint + mapping to the archive model; Core Data dates → UTC. Accept: unit tests.
- [x] T1.4 Account identity (hash), type (personal, business, unknown), label, switch detection → separate archives. Accept: account-switch fixture test.
- [x] T1.5 Archive DB per account (0700/0600), FTS5, incremental sync, deletion mirroring, keep_history option. Accept: tests.
- [x] T1.6 Allowlist: metadata for all chats, messages only for allowed; deny purges + VACUUM. Accept: denied text absent from raw archive bytes.
- [x] T1.7 Key tables never read or copied. Accept: security test #8.
- [x] T1.8 CLI: doctor, status, chats, allow, deny, account, sync. Accept: `chatlens doctor --fixture` passes and prints no content.

## Phase 2: MCP server

- [x] T2.1 stdio server with list_chats, read_chat, search_messages, recent_activity, list_accounts; readOnlyHint on all. Accept: SDK client e2e test on both fixtures.
- [x] T2.2 Output format: untrusted-content header, delimiters, truncation, cursors, token cap, masked numbers, time zone. Accept: snapshot tests.
- [x] T2.3 Local HTTP (Streamable HTTP) on 127.0.0.1 + Keychain token. Accept: security test #6.
- [x] T2.4 Profiles: named chat sets; each connection bound to a profile. Accept: security test #5.
- [x] T2.5 Audit log (metadata only) + `chatlens activity`. Accept: log has no content.
- [x] T2.6 `pause` / `resume` kill switch across all transports. Accept: paused → every tool returns a clear "paused" error.
- [x] T2.7 "No write tool" proof. Accept: security test #3.

## Phase 3: Connect every agent

- [x] T3.1 `chatlens connect` / `disconnect` / `--print`: backups, diff, idempotent. Accept: temp-HOME tests.
- [ ] T3.2 Verified support for each agent in AGENT_SETUP.md section A. Unverifiable ones → `--print` only, noted in RESEARCH.md. Accept: one test per supported agent.

## Phase 4: Background service and install

- [x] T4.1 launchd sync service install, uninstall, status; lock file. Accept: plist generated and validated (`plutil -lint`); install and uninstall tested in a temp HOME.
- [x] T4.2 Single-binary builds (arm64, x64), install script, `chatlens uninstall`. Accept: built binary passes `doctor --fixture`.
- [x] T4.3 `chatlens setup` guided first run (opens the Full Disk Access pane, waits, verifies, lets the user pick chats, offers connect). Accept: tested with a simulated no-access state.
- [x] T4.4 Format-change handling: stop sync, keep archive, clear message. Accept: broken-fixture tests.

## Phase 5: Remote connector (ChatLens Cloud, opt-in)

- [ ] T5.1 Worker project: OAuth 2.1 provider (dynamic client registration, PKCE, metadata), Google login, dev-only stub login. Accept: OAuth test with a test client.
- [ ] T5.2 Durable Object per user: device registry, WebSocket, routing, 20 s timeout, offline errors. Accept: tests.
- [ ] T5.3 Mac side: `chatlens remote pair|enable|disable|status`, outbound WebSocket, reconnect with backoff, double opt-in. Accept: fake-relay tests.
- [ ] T5.4 Remote MCP endpoint: same tools + list_devices + device param; grant scopes (devices, profile). Accept: e2e relay test.
- [ ] T5.5 Dashboard: devices, connections (revoke), activity, delete account, privacy page. Accept: page tests.
- [ ] T5.6 No content stored or logged on the server. Accept: security test #10.
- [ ] T5.7 Two-user isolation and revocation. Accept: security tests #9 and #11.
- [ ] T5.8 Deploy guide (docs/DEPLOY.md). The real deploy needs Pranamya → [b] with exact steps (Cloudflare login, Google OAuth client, domain).

## Phase 6: Ready for others

- [ ] T6.1 User docs in plain words: install, Full Disk Access, pick chats, connect agents, remote, privacy, pause, uninstall. Both account types.
- [ ] T6.2 Claude desktop one-click bundle if supported (verify).
- [ ] T6.3 Release checklist (docs/RELEASE.md). Do not execute it: signing and notarization (Apple Developer ID), privacy policy, terms, legal check (WhatsApp terms, trademark, DPDP) → [b] for Pranamya.

## Phase 7: Real device (needs Pranamya)

- [ ] T7.1 Pranamya installs WhatsApp, grants Full Disk Access → run `chatlens doctor` (counts only) → fix schema mismatches by table and column names. → [b] until he confirms the app is installed and synced.
- [ ] T7.2 Pranamya allows one test chat and checks a read himself.
- [ ] T7.3 Connect Claude Code + Claude desktop app → he asks a test question.
- [ ] T7.4 Repeat with a WhatsApp Business account (Shubhang's, with his consent).

## Later (not in this goal)

- Cloud API source for Business Platform numbers with no app.
- Media contents, voice-note transcription.
- Archive encryption at rest.
- Windows support.
