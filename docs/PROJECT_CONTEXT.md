# Project context

## The problem

Pranamya runs Sahajta AI. Most client work arrives on WhatsApp, on a personal account with no WhatsApp Business account.
His AI agents cannot see those chats → he copies messages by hand → context gets lost and agents can't act on client requests.

## The goal

Every AI agent he uses can read the WhatsApp chats he allows, through MCP.

- On the Mac (local MCP): Claude Code, Claude desktop app, Codex, Gemini CLI, Cursor, Qwen Code, Kimi CLI, opencode, Nod (n8n) when it runs on the Mac, any MCP client.
- From anywhere (remote MCP): claude.ai web and mobile, ChatGPT, Grok, n8n cloud, agents on his other Macs.
- Both account types: normal WhatsApp and WhatsApp Business (the Business app). Must work the same for both.
- Many Macs per account, and many accounts: his co-founder Shubhang and others install it for themselves.

## Account types (verified 30 Nov 2026)

- There is only one WhatsApp desktop app for macOS. Personal and Business accounts both link to it → the same reader works for both.
- One Mac holds one WhatsApp account at a time. Switching accounts on a Mac replaces the app's local data.
  → Each WhatsApp account gets its own archive, labelled by account. Never mix two accounts' data.
  → To read a personal and a business account together: one Mac per account, both paired to the same ChatLens account, or switch and keep both archives.
- A number that lives only on the WhatsApp Business Platform (Cloud API, no app, for example Sahajta's Uday engine numbers) has no Mac app data → this reader can't see it. An optional "Cloud API source" is listed as a later task, not in the core.
- It may become a Sahajta product later. Not decided. See "Selling" below.

## Why this design (research, 27 to 29 Nov 2026)

1. The WhatsApp Mac app stores its chat history as a plain SQLite database in
   `~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/` (commonly `ChatStorage.sqlite`; some reports point to `Axolotl.sqlite`, so detect, don't assume).
   Reading that file never talks to WhatsApp → nothing for Meta to detect.
   Reading anything in `~/Library/Group Containers/` needs Full Disk Access for the reading process.
   Existing open-source readers that prove the approach: wacrawl, wa-chat-reader, whatsapp-desktop-mcp.
2. QR-scan bridges (whatsmeow, Baileys, lharries/whatsapp-mcp) log in as an unofficial linked device.
   GitHub threads show many bans, mostly from sending (bots in groups, messaging new contacts).
   whatsmeow issue #810 (May 2025) shows a "Your account may be at risk... unauthorized tools" warning even on accounts that never sent a message → WhatsApp can detect the client itself.
   → QR bridges are not allowed in this project.
3. The official WhatsApp Business Cloud API needs a Business number. That doesn't fit a personal account.

## Security incidents to design against

- Invariant Labs (Apr 2025): a malicious MCP server made an agent read the user's WhatsApp history and send it out through whatsapp-mcp's own send tool → we ship no send tool, and our docs warn against running ChatLens next to send-capable tools.
- lharries/whatsapp-mcp issue #215 (Apr 2026): its bridge API listened on the whole LAN with no auth → we bind to 127.0.0.1 and require tokens.
- Late 2025: a fake Baileys npm package stole WhatsApp tokens and messages → few dependencies, pinned, no WhatsApp client libraries at all.
- May 2026: Mysk researchers made the plain-text storage public → WhatsApp may encrypt the file in an update → ChatLens must detect that and stop cleanly, never silently return nothing.

## Known limits

- Not an official WhatsApp method. It works until WhatsApp changes the file.
- History = only what the Mac app has synced.
- WhatsApp updates can change the schema → schema fingerprint check + clear error.
- When an agent reads a chat, that text goes to that agent's AI company. "Local" covers the reading only.
- Messages can contain text written to trick an AI (prompt injection). Read-only limits the harm.

## Selling (not decided)

Selling is a bigger risk than personal use:
- It's unofficial → Meta could act against the product and Sahajta.
- "WhatsApp" is a trademark → the product name and marketing must not use it as the brand.
- The remote connector would route customers' private chats through Sahajta's server → India DPDP Act duties, a privacy policy, and security reviews.
→ Build it so it can be sold (accounts, packaging, docs). Do not publish or sell. Pranamya decides after a legal check.
