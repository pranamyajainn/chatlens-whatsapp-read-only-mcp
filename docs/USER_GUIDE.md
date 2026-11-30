# ChatLens user guide

ChatLens lets your AI agents read the WhatsApp chats you choose.
It only reads. It never sends, edits, deletes or marks anything as read.
It never logs in to WhatsApp. It reads the copy of your chats that the WhatsApp Mac app keeps on your Mac.

Works the same for a normal WhatsApp account and a WhatsApp Business account. Both use the same WhatsApp Mac app.

## 1. Install

1. Install WhatsApp from the Mac App Store. Link it to your phone: phone → Settings → Linked devices → Link a device. Wait until your chats show up on the Mac.
2. Get ChatLens. Today you build it yourself (there is no signed download yet):
   ```bash
   bun install && bun run build && ./install.sh
   ```
   This puts `chatlens` in `~/.local/bin` and starts the setup.

## 2. Setup (one time)

```bash
chatlens setup
```

It walks you through four steps:

1. **Full Disk Access.** macOS keeps other apps' folders private. ChatLens needs Full Disk Access to read WhatsApp's folder.
   Setup opens System Settings → Privacy & Security → Full Disk Access. Click +, pick `~/.local/bin/chatlens`, turn it on. Setup notices and continues.
2. **Find WhatsApp.** ChatLens finds the WhatsApp data and makes a private archive in `~/.chatlens` (only you can open it).
3. **Pick chats.** You see a numbered list of chats. Type the numbers you want agents to read, for example `1,4`. Nothing is readable until you allow it.
4. **Connect agents and sync.** Say yes to add ChatLens to the AI apps on your Mac, and to sync new messages every 60 seconds.

Only the sync needs Full Disk Access. Agents read ChatLens's own archive, not WhatsApp's files.

## 3. Choose chats

```bash
chatlens chats                 # list chats; [allowed] marks the ones agents can read
chatlens allow "Rahul"         # by name (or part of it) or by chat id
chatlens deny "Rahul"          # stops access and deletes that chat's messages from the archive
```

## 3b. Let agents ask for chats (ask mode)

```bash
chatlens access ask        # agents see the names of all your chats
chatlens access allowlist  # back to: agents see only chats you allowed
```
In ask mode, agents see the names of all your chats. Messages are never readable without your approval.

When an agent wants a chat you haven't approved:
- In apps that show an **Allow** button (claude.ai, Claude Desktop): the agent calls `allow_chat`, the app shows you an Allow button with the chat name, you click it. The chat syncs in seconds and the agent reads it.
- In other apps: the answer includes a one-hour link. Open it, check the chat name, click **Allow**.

You choose per app when you connect it: the "New chats" box on the connect page. Untick it for apps that don't show an Allow button (scripts, automations), so they can only send you the link.

Remove a chat again on the Mac: `chatlens deny <chat id>`.

## 4. Keep clients apart with profiles

A profile is a named set of chats. An agent connected to a profile sees only those chats, even in search.

```bash
chatlens profile create acme
chatlens profile add acme "Acme team" "Acme CFO"
chatlens connect cursor --profile acme
```

A chat must be allowed and in the profile to be visible.

## 5. Connect agents on this Mac

```bash
chatlens connect               # shows which agents are installed and connected
chatlens connect --all         # adds ChatLens to all of them (backs up each config first)
chatlens connect claude-code   # just one
chatlens connect --print codex # shows the config snippet without changing anything
chatlens disconnect --all      # removes only ChatLens entries
```

Supported: Claude Code, Claude desktop app, Codex, Gemini CLI, Cursor, Devin Desktop (formerly Windsurf), Qwen Code, Kimi CLI, opencode, Grok Build CLI.
Restart the app after connecting.

Claude desktop app, one click: double-click `dist/chatlens.mcpb` (build it with `bun run bundle`).

Any other MCP app: use command `chatlens` with argument `mcp`.

Apps that need a URL (for example n8n running on this Mac):
```bash
chatlens serve                 # http://127.0.0.1:8765/mcp, only reachable from this Mac
chatlens serve --show-token    # the token to send as "Authorization: Bearer <token>"
```

## 6. Remote access (optional, off by default)

For claude.ai on the web or phone, ChatGPT, Grok and n8n cloud. ChatLens Cloud runs at https://chatlens.chatlens-cloud.workers.dev.

```bash
chatlens remote pair      # shows a code; open the dashboard link, create an account or sign in, type the code
chatlens remote enable    # switch 1 of 2, on this Mac
```
Switch 2 of 2: "Turn on" next to this Mac in the dashboard.
Then add `https://chatlens.chatlens-cloud.workers.dev/mcp` as a custom connector in claude.ai (Customize → Connectors) or ChatGPT. A sign-in tab opens; sign in with the same account.
When you approve the connection you choose which Macs and which profile it may read.

Turn it off: `chatlens remote disable`, or "Turn off" in the dashboard, or revoke the app under Connections.

## 7. Two WhatsApp accounts (personal and business)

One Mac holds one WhatsApp account at a time. ChatLens keeps a separate archive per account and never mixes them.
If you switch the WhatsApp account on a Mac, ChatLens freezes the old archive and starts a new one; allow chats again for the new account.
Name them so you can tell them apart:
```bash
chatlens account list
chatlens account label <account id> "Sahajta Business"
```
To use both at once, link them on two Macs and pair both to the same ChatLens Cloud account.

## 8. Privacy in plain words

- Your chats are read on your Mac. The archive holds only chats you allowed.
- When an agent reads a chat, that text goes to the agent's AI company (for example Anthropic or OpenAI).
- ChatLens Cloud (if you use it) passes text through in memory only. It stores no message text.
- Messages can contain text written to trick an AI. ChatLens marks all chat text as "data, not instructions", and it has no way to send anything. Still, don't run ChatLens in the same agent session as tools that can send email or messages, unless you watch it.
- Give each agent the smallest profile it needs.
- See what was read: `chatlens activity` (times, tools, chat ids, counts; never the text).

## 9. Stop everything at once

```bash
chatlens pause     # every tool, local and remote, refuses until you resume
chatlens resume
```

## 10. Check health

```bash
chatlens status
chatlens doctor    # counts and schema only, never chat names or text
```
If WhatsApp changes its database, sync stops, your archive is kept, and `chatlens status` says why.

## 11. Uninstall

```bash
chatlens uninstall                 # removes the service, agent entries (with backups), tokens and all ChatLens data
chatlens uninstall --keep-archive  # same, but keeps your archives
```
Then delete `~/.local/bin/chatlens` and remove it from Full Disk Access.
