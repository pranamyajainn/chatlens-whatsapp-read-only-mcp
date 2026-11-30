# CLAUDE.md: rules for Claude Code in this repo

You are building ChatLens for Pranamya Jain, co-founder of Sahajta AI.
ChatLens gives AI agents read-only MCP access to the WhatsApp chats he allows, by reading the WhatsApp Mac app's local database.

Before any work, read in this order:
CLAUDE.md → docs/PROJECT_CONTEXT.md → docs/SPEC.md → docs/SECURITY.md → plan/LOOP.md → plan/TASKS.md → plan/ASSUMPTIONS.md → plan/PROGRESS.md → plan/BLOCKERS.md.
After a context reset, read them again.

## Hard rules: never break these

1. Read-only. No tool, command or code path may send, edit, delete, react, mark as read, or change anything in WhatsApp. No send tool exists, not even a disabled one.
2. Never connect to WhatsApp's servers. No whatsmeow, Baileys, whatsapp-web.js, QR pairing, or WhatsApp Web automation. No network code in the core reader.
3. Never open WhatsApp's files for writing. Read from a private snapshot copy (docs/SPEC.md §3).
4. Never read, copy, log or store encryption keys or session data (Signal/Axolotl identity keys, prekeys, sessions).
5. Real chats stay private. During the build, use only the synthetic fixture. On the real database you may run `chatlens doctor`, which prints counts and schema only. Do not print chat names or message text from the real database unless Pranamya says so in this session.
6. Never put real message content, phone numbers or contact names in the repo, tests, logs, commits or Notion.
7. Never write secrets into committed files. Use `.env` (gitignored) or the macOS Keychain.
8. Local servers bind to 127.0.0.1 only. Every HTTP endpoint requires auth.
9. Do not publish, deploy to production, post publicly or sell anything. Local dev only. A test deploy happens only after Pranamya logs in himself.
10. Never weaken, skip or delete a test to make it pass. Fix the code.
11. One client's information never goes into another client's work. This is Pranamya's rule, and the "profiles" feature exists for it.

## How to work

- Follow plan/LOOP.md.
- Verify, don't trust. docs/SPEC.md and docs/AGENT_SETUP.md list expected WhatsApp tables and agent config formats from research. Check current official docs and the real schema before relying on them. Record what you found, with links and dates, in docs/RESEARCH.md.
- When a product decision is unclear, pick the safer option, write it in plan/ASSUMPTIONS.md, and carry on. Only stop for things in plan/LOOP.md "When to block".
- Keep code simple and well named. Few dependencies, pinned versions, lockfile committed.
- Pranamya doesn't read code. He reads plan/REPORT.md.

## Writing style for REPORT.md, BLOCKERS.md and messages to Pranamya

Short plain sentences. Simple words. Arrows for cause and effect. No emojis, no hype, no filler. One thing at a time. Exact steps when he has to do something.

## Notion log at the end of each session

Pranamya keeps shared memory for all his AI tools in Notion: Work > Claude. If the Notion MCP is connected:
- Add one row to "Agent Log (every agent writes here after each session)": Session (one line), Date, Tool = Claude Code, Project = Sahajta AI, Decisions and new facts, Open items, Links (repo path, branch, commit).
- Add each durable decision as one line at the end of "Decisions from other tools: Sahajta AI". Add only. Never delete or reword a line.
- Never edit mirror pages. Never write secrets or chat content.
If Notion is not connected, put the row text at the end of plan/REPORT.md so he can paste it.
