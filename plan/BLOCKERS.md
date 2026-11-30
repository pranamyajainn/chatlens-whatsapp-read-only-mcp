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

## T5.8: Deploy ChatLens Cloud (remote connector)
Needed: your Cloudflare login, a Google sign-in client, and your yes to a test deploy.
Why: the remote connector (claude.ai web/phone, ChatGPT, Grok, n8n cloud) must run on Cloudflare under your account. Built and tested locally; nothing is deployed.
Steps for Pranamya:
1. Decide if you want remote access at all. Everything on the Mac works without it.
2. In Terminal, in the repo folder: `cd cloud && npx wrangler login` → a browser opens → log in to Cloudflare → Allow.
3. Open https://console.cloud.google.com/apis/credentials → Create credentials → OAuth client ID → Web application → redirect URI `https://chatlens-cloud.<your-subdomain>.workers.dev/auth/google/callback` (or your domain) → copy the Client ID and secret.
4. Tell Claude Code "done T5.8" and paste nothing secret in chat. Claude Code will run the KV and deploy steps in docs/DEPLOY.md and ask you to type the secrets into `npx wrangler secret put` yourself.
After this, Claude Code will: create the KV namespaces, deploy a test version, check the metadata URL, and walk you through pairing your Mac and adding the connector in claude.ai.
