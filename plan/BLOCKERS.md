# Blockers: what needs Pranamya

Claude Code adds one entry per blocked task. Pranamya does the steps, then tells Claude Code "done T<id>".

Format:

```
## T<id>: <title>
Needed: <what>
Why: <one line>
Steps for Pranamya:
1. ...
2. ...
After this, Claude Code will: <next action>
```

## T5.8: Deploy ChatLens Cloud (remote connector): RESOLVED 30 Nov 2026
Resolved: Pranamya signed in to Cloudflare in the built-in browser; Claude Code deployed to https://chatlens.chatlens-cloud.workers.dev (free plan, no domain). Google sign-in was replaced by built-in email + password, so no Google client is needed.

Original entry:
Needed: your Cloudflare login, a Google sign-in client, and your yes to a test deploy.
Why: the remote connector (claude.ai web/phone, ChatGPT, Grok, n8n cloud) must run on Cloudflare under your account. Built and tested locally; nothing is deployed.
Steps for Pranamya:
1. Decide if you want remote access at all. Everything on the Mac works without it.
2. In Terminal, in the repo folder: `cd cloud && npx wrangler login` → a browser opens → log in to Cloudflare → Allow.
3. Open https://console.cloud.google.com/apis/credentials → Create credentials → OAuth client ID → Web application → redirect URI `https://chatlens-cloud.<your-subdomain>.workers.dev/auth/google/callback` (or your domain) → copy the Client ID and secret.
4. Tell Claude Code "done T5.8" and paste nothing secret in chat. Claude Code will run the KV and deploy steps in docs/DEPLOY.md and ask you to type the secrets into `npx wrangler secret put` yourself.
After this, Claude Code will: create the KV namespaces, deploy a test version, check the metadata URL, and walk you through pairing your Mac and adding the connector in claude.ai.

## T7.1: Real WhatsApp on your Mac (first real-device check): RESOLVED 30 Nov 2026
Resolved: WhatsApp is installed and linked; Full Disk Access granted to ~/.local/bin/chatlens; doctor --deep passes (counts only). See docs/RESEARCH.md §9.

Original entry:
Needed: WhatsApp installed and linked on this Mac, and Full Disk Access for chatlens.
Why: on 30 Nov 2026 `chatlens doctor` found no WhatsApp data folder on this Mac. The schema is built from public sources that disagree on some values (docs/RESEARCH.md §4); only your real database can settle them.
Steps for Pranamya:
1. Install WhatsApp from the Mac App Store.
2. On your phone: Settings → Linked devices → Link a device → scan the code shown on the Mac. Wait until your chats appear on the Mac.
3. In Terminal, in the repo folder: `bun run build && ./install.sh`
4. When setup opens System Settings → Privacy & Security → Full Disk Access: click +, choose `~/.local/bin/chatlens`, turn it on. Setup continues by itself.
5. At "Numbers to allow", press Enter (allow nothing yet). Say no to the two questions.
6. Tell Claude Code "done T7.1".
After this, Claude Code will: run `chatlens doctor` (table names, column names and counts only, never chat names or text), fix any schema mismatch by names and counts, and check the message-type values with counts.

## T7.2: You allow one test chat and read it yourself: RESOLVED 30 Nov 2026 (one chat allowed, 5,665 messages synced, read through claude.ai)

Original entry:

Needed: you pick a chat and look at the output. Claude Code must not see real chat text unless you say so.
Why: proves allowlist + reading on real data.
Steps for Pranamya:
1. `chatlens chats` → find a harmless test chat (for example a chat with yourself).
2. `chatlens allow "<that chat name>"`
3. `chatlens doctor` → check the "archive" line shows 1 allowed chat and some messages.
4. Read it yourself, outside Claude Code, in a normal Terminal window: `chatlens connect --print claude-code` shows the command; or simply open Claude desktop after T7.3.
5. Tell Claude Code "done T7.2" and whether names, times (+05:30), media labels and Hindi text looked right. Don't paste message text.
After this, Claude Code will: fix any formatting issue you describe, using the synthetic fixture only.

## T7.3: Connect Claude Code and the Claude desktop app: PARTLY DONE 30 Nov 2026 (claude.ai connector works, which the Claude app shares; Claude Code local connect still open)

Original entry:

Needed: you ask a real question in each app.
Why: the final check that agents can use it.
Steps for Pranamya:
1. `chatlens connect claude-code` and `chatlens connect claude-desktop` (or double-click `dist/chatlens.mcpb` after `bun run bundle`).
2. `chatlens service install` so new messages sync every 60 seconds.
3. Restart both apps. Ask: "Using ChatLens, what did <test chat> say yesterday?"
4. Tell Claude Code "done T7.3" with yes/no for each app.
After this, Claude Code will: fix any connection problem and update the report.

## T7.4: Repeat with a WhatsApp Business account
Needed: a Mac with a WhatsApp Business account linked (Shubhang's, with his consent).
Why: personal and business accounts use the same app; this proves ChatLens treats both the same, and checks whether the account type can be told apart.
Steps for Pranamya:
1. Ask Shubhang for consent. He does T7.1 to T7.3 on his Mac with his own test chat.
2. He runs `chatlens account label <id> "Business"` so the archive is named.
3. Tell Claude Code "done T7.4" with the doctor output (counts only).
After this, Claude Code will: compare the business schema with the personal one by table and column names.

## T6.3: Release (signing, privacy policy, terms, legal check)
Needed: your decisions, an Apple Developer ID ($99/year), and a legal check.
Why: unsigned builds work only when built on the same Mac; selling or sharing widely needs signing, a privacy policy and a check of WhatsApp terms, trademark and India DPDP duties.
Steps for Pranamya:
1. Read docs/RELEASE.md (one page).
2. Decide: personal use only, team use, or product. If only personal or team use, nothing else is needed now.
3. For sharing outside the team: enrol at https://developer.apple.com/programs/ and tell Claude Code "Developer ID ready".
4. For selling: book a legal check of WhatsApp terms, the name, and DPDP before anything is published.
After this, Claude Code will: add signing and notarization to the build, then follow docs/RELEASE.md step by step, asking before anything public.
