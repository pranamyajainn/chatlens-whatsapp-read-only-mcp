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
