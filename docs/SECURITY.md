# Security model

Each threat has a defense and a test that proves it. A task touching any of these is not done until its test passes.

| # | Threat | Defense | Test |
| --- | --- | --- | --- |
| 1 | WhatsApp detects ChatLens → ban | No connection to WhatsApp servers, no WhatsApp client libraries, read-only snapshot of local files | Dependency check: none of whatsmeow, Baileys, whatsapp-web.js or similar in the lockfile. Core reader has no network imports. |
| 2 | ChatLens changes WhatsApp's data | Snapshot copy; original never opened for writing | Source files byte-identical and same mtime after sync |
| 3 | An agent is tricked into sending or deleting messages | No write tool exists at all | MCP tool list = exactly the read-only tools; every tool has readOnlyHint; no code path calls the WhatsApp app (no AppleScript, no UI automation) |
| 4 | Prompt injection inside a message | Untrusted-content header and delimiters on every result; read-only; docs warn against running ChatLens next to send-capable tools in one session | Fixture includes an injection message; output shows it wrapped and labelled |
| 5 | Another MCP server poisons the agent and leaks chats (Invariant Labs, Apr 2025) | Profiles limit what each connection can see; allowlist; audit log; user guidance | Profile test: connection bound to profile A can't see profile B chats, including via search |
| 6 | Another device on the network calls the local server (lharries #215) | Bind 127.0.0.1 only; bearer token; refuse other interfaces | Start on 0.0.0.0 fails; request without token gets 401 |
| 7 | Another app on the Mac reads the archive | Folder 0700, file 0600; only allowlisted messages stored | Permission test; denied-chat text absent from the archive file bytes |
| 8 | Encryption keys leak | Never read, copy or log key or session tables | Archive schema has no key tables; grep logs and archive for key table names returns nothing |
| 9 | Remote token stolen | OAuth 2.1 + PKCE, short-lived tokens, revoke, rate limit, double opt-in per device, activity log | Revoked token gets 401; device with remote disabled refuses relay calls |
| 10 | Cloud relay leaks content | No content storage, no body logging, content only in memory in transit | Run a relay round trip with fixture text, then search Worker storage and logs for it: not found |
| 11 | One user sees another user's data | One Durable Object per user; every request checks the user id on token, device and grant | Two-user test: user B's grant can't reach user A's device |
| 12 | Supply-chain attack (fake Baileys package, late 2025) | Few dependencies, pinned, lockfile committed, no install scripts from unknown packages | Lockfile check in CI script |
| 13 | WhatsApp changes or encrypts the file | Schema fingerprint; fail closed with a clear status; keep the existing archive | Fixtures with a missing column and with a non-SQLite file → clear status, no crash, no empty "success" |
| 14 | Two WhatsApp accounts get mixed (personal and business on one Mac over time) | Archive per account hash; account switch detection | Fixture switch test: second account goes into a new archive |
| 15 | Real chats leak during development | Rule 5 in CLAUDE.md; doctor prints counts only | doctor output on fixture contains no message text or names |
| 16 | Secrets committed | .env and Keychain; .gitignore; pre-commit scan | Secret-pattern scan over the repo passes |

## User guidance to ship in the docs

- Give agents the smallest profile they need (for example, one client's chats).
- Don't run ChatLens in the same agent session as tools that can send email or messages, unless you watch it.
- Anything an agent reads goes to that agent's AI company.
- `chatlens pause` stops all access at once.
