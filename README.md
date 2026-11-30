# ChatLens build pack

ChatLens lets your AI agents read the WhatsApp chats you choose.
It reads the WhatsApp Mac app's own database, read-only.
It never logs in to WhatsApp and never sends anything.

This folder is a build pack. Claude Code reads it and builds the whole tool by itself.

"ChatLens" is a working name. The final name must not contain "WhatsApp" (Meta's trademark).

## What gets built

Works with normal WhatsApp and WhatsApp Business accounts. Both use the same WhatsApp Mac app.

1. Reader + archive on your Mac → copies only the chats you allow into a private archive.
2. Local MCP server → any agent on the Mac can read it: Claude Code, Claude desktop app, Codex, Gemini CLI, Cursor, Qwen Code, Kimi CLI, opencode, Nod (if it runs on the Mac).
3. `chatlens connect` → finds the agents on your Mac and adds ChatLens to each one.
4. Remote connector (off by default) → sign-up and login page, many Macs per account, one HTTPS MCP link for claude.ai web and mobile, ChatGPT, Grok, n8n cloud.
5. Packaging → Shubhang or anyone else can install it on their own Mac.

## How to start (5 steps)

1. Unzip this into a new folder, for example `~/Projects/chatlens`.
2. Open Terminal in that folder and run `claude`.
3. Turn on auto mode so it does not stop to ask before each command. Shift+Tab cycles the permission modes.
4. Open `START_PROMPT.md`, copy the `/goal ...` block, paste it into Claude Code and press Enter.
5. Leave it running. It builds, tests, and writes `plan/REPORT.md` for you.

If it stops (usage limit, laptop closed), run `claude --continue` in the same folder. The goal comes back.

## Your jobs while it builds

- Install WhatsApp from the Mac App Store. Link it to your phone (phone → Settings → Linked devices). Let the history sync.
- Do not show Claude Code your real chats. The first real-device test only counts tables and messages.
- When the report lists blockers, do those steps. They need you: logins, Full Disk Access, decisions.

## After the build

- How to use ChatLens: `docs/USER_GUIDE.md`
- Build report: `plan/REPORT.md`
- What needs you: `plan/BLOCKERS.md`
- Remote connector deploy: `docs/DEPLOY.md`; release: `docs/RELEASE.md`

## Files

| File | What it is |
| --- | --- |
| `START_PROMPT.md` | The /goal prompt to paste |
| `CLAUDE.md` | Standing rules Claude Code follows every turn |
| `docs/PROJECT_CONTEXT.md` | Why this exists, research findings, limits |
| `docs/SPEC.md` | What to build, in detail |
| `docs/SECURITY.md` | Threats and the defense for each |
| `docs/TESTING.md` | How everything gets tested |
| `docs/AGENT_SETUP.md` | How each AI agent connects |
| `plan/TASKS.md` | The task list, by phase |
| `plan/LOOP.md` | The build-test-report loop Claude Code follows |
| `plan/ASSUMPTIONS.md` | Decisions already taken, and open questions for you |
| `plan/PROGRESS.md` | Filled in by Claude Code as it works |
| `plan/BLOCKERS.md` | What needs you, with exact steps |
| `plan/REPORT_TEMPLATE.md` | Shape of the final report |

## Hard rules built in

- Read-only. No send tool, ever.
- No QR-scan login to WhatsApp.
- Allowlist first: no chat is readable until you add it.
- Remote access is off by default, per Mac.
- Nothing is published, deployed to production or sold without your yes.
