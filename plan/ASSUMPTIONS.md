# Assumptions and decisions

Claude Code: add new decisions at the bottom with date and reason. Pranamya can veto any line.

## Decisions taken (30 Nov 2026, in chat with Pranamya)

- D1. Read the WhatsApp Mac app's local database. No QR-scan bridges, no WhatsApp Web automation. Reason: no contact with WhatsApp's servers → nothing to detect; bridges have documented bans.
- D2. Read-only forever. No send, edit, delete or mark-read tool.
- D3. Works for normal WhatsApp and WhatsApp Business accounts. Both use the same Mac app; one account per Mac at a time; archives kept per account.
- D4. Allowlist first: no chat readable until the user allows it.
- D5. Profiles (named chat sets) per connection → one client's chats don't reach another client's work.
- D6. Mac side: Bun + TypeScript compiled to one binary (fallback: Node). Reason: Full Disk Access for ChatLens alone; built-in SQLite.
- D7. Remote connector on Cloudflare Workers + Durable Objects + OAuth 2.1. Reason: WebSocket relay; one platform. Opt-in, off by default, double opt-in per device.
- D8. Google login for the dashboard. Dev-only stub login locally.
- D9. Server stores no message content and logs no bodies.
- D10. Deleted messages are mirrored (removed) by default; `keep_history` option.
- D11. Phone numbers masked by default in tool output.
- D12. Working name "ChatLens". Final name must not contain "WhatsApp".
- D13. Build for reuse and possible sale, but never publish or sell without Pranamya's yes after a legal check.

## Open questions for Pranamya (do not block on these; use the default)

- Q1. What is "Spark" in his agent list? Default: support through the generic stdio or remote route.
- Q2. Product name. Default: ChatLens.
- Q3. Cloudflare for the cloud part, OK? Default: yes.
- Q4. Google login only, or also email login? Default: Google only.
- Q5. Keep messages that were deleted in WhatsApp? Default: no (mirror).
- Q6. Should Business Platform numbers with no app (Cloud API) be readable later through Sahajta's own systems? Default: later, not in v1.
- Q7. Who tests the Business account? Default: Shubhang, with his consent.

## Decisions taken by Claude Code during the build (30 Nov 2026)

- D14. Bun installed via npm (`npm i -g bun@1.4.5`), because Homebrew was too slow. Same official binary.
- D15. MCP SDK v1 (`@modelcontextprotocol/sdk` 1.32.2), not v2. v1 is supported until at least ~Jan 2027 and has everything needed; move to v2 later (docs/RESEARCH.md §1).
- D16. Chat ids are a keyed hash (HMAC with a random salt stored inside each archive), not a plain hash, so phone numbers can't be recovered by guessing. Account id stays sha256(own JID)[:12] as the spec says.
- D17. Own account JID: `OwnJabberID` from the WhatsApp container's preferences plist if present, else the Core Data store UUID. Axolotl.sqlite (keys) is never opened, even though one public tool reads the JID from it.
- D18. Account type: "business" only if a Business-named container appears; otherwise "unknown" and the user labels it. No public source shows how to tell them apart.
- D19. Deleted-for-everyone = ZMESSAGETYPE 14 (two of three sources). Phase 7 checks it with counts.
- D20. Contact names come from WhatsApp's chat and group-member tables, not from ContactsV2.sqlite (one less file to read). No name → masked number.
- D21. `show_numbers` applies to messages imported after it is turned on (the archive stores the display number).
- D22. `chatlens sync` runs once by default; `--loop` keeps running. The launchd service runs `sync --once --quiet` every 60 s.
- D23. Errors never echo a chat name or id the agent typed, so output only ever names allowed chats.
- D24. Cloud: one Worker with `OAuthProvider` (still supported) instead of the newer split auth/resource Workers; hand-written stateless MCP JSON-RPC (2025-11-25 and older) instead of the SDK in the Worker, to keep the bundle small. Spec 2026-07-28 support is a follow-up.
- D25. Cloud user ids are `g-<google sub>` (and `dev-<email>` locally) because the OAuth library forbids ":".
- D26. Pairing: the Mac makes its own device token and sends only its hash; the server never sees the token during pairing.
- D27. Remote rate limit: 120 tool calls per minute per connection, in memory in the user's Durable Object.
- D28. Windsurf's old config path is print-only (Windsurf is now Devin Desktop; new path supported). opencode uses its V2 `mcp.servers` shape.
- D29. (30 Nov) Cloud sign-in is email + password (PBKDF2, 10 wrong tries → 15-minute lock, 10 sign-ups per IP per hour), because Pranamya wants no setup on his side; Google sign-in needs a Google project. Google stays in the code and turns on when its secrets are added. No email verification or password reset yet (no email service).
- D30. (30 Nov) Deployed at Pranamya's explicit request in chat (he signed in to Cloudflare himself): Worker "chatlens" on the free workers.dev link https://chatlens.chatlens-cloud.workers.dev. Wrangler's token has only Workers, KV and account-read scopes, stored encrypted with its key in the macOS Keychain.
- D31. (30 Nov) The Mac app uses that link by default for `chatlens remote pair` (override with --url).
- D32. (30 Nov, Pranamya's request) New "ask" access mode (`chatlens access ask`): agents see the names of all chats (in their profile, if any) and get a one-hour approval link when they want an unapproved chat; the owner clicks Allow on the dashboard page and the Mac allows and syncs that chat. Message content is still never readable without approval. The Mac honours dashboard approvals only in ask mode with remote on. Default stays "allowlist" (agents see only allowed chats), and the security tests for it are unchanged.
- D33. (30 Nov) Sender names in groups fall back to the member's first name and then their WhatsApp profile name (ZWAPROFILEPUSHNAME), because most members are keyed by @lid with no saved contact name.
- D34. (30 Nov, Pranamya's request) In-app approval: remote tool `allow_chat` (annotations readOnlyHint false, destructiveHint true) so Claude shows its own Allow button before every call; Anthropic's connector docs say destructive tools always prompt. Chosen over MCP elicitation because its claude.ai chat UI is not documented yet. Per connection: "New chats" box on the consent page, ticked by default (his request); grants made before this existed count as ticked (only his). The Mac still decides: ask mode, remote on, not paused, chat in the connection's profile. The link stays as a fallback.
- D35. (30 Nov) Web UI redesigned (no outside fonts or scripts; CSP unchanged): system font, cards, status pills, dark mode, phone layout. The "uiux pro" skill Pranamya named is not installed, and installing third-party skills needs his OK, so the design was done by hand.
