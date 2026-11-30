# Deploying ChatLens Cloud (the optional remote connector)

ChatLens Cloud is only needed for apps that don't run on your Mac: claude.ai (web and phone), ChatGPT, Grok, n8n cloud.
Everything on the Mac works without it.

It is one Cloudflare Worker (`cloud/`) with two KV namespaces and one Durable Object class. It stores no message text.

Do not deploy before Pranamya has decided to (CLAUDE.md rule 9). The first deploy is a test deploy.

## Live now (30 Nov 2026)

- Link: https://chatlens.chatlens-cloud.workers.dev (Cloudflare free plan, `workers.dev`, no domain or DNS).
- Connector URL for claude.ai / ChatGPT / Grok: https://chatlens.chatlens-cloud.workers.dev/mcp
- Sign-in: email + password, built in. "Sign in with Google" turns on later if `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are added as secrets.
- KV namespaces OAUTH_KV and DATA, Durable Object UserHub, secret SESSION_SECRET (random, never shown).
- Redeploy after code changes: `cd cloud && npx wrangler deploy`.

The steps below are for a fresh account.

## What you need

- A Cloudflare account (the free plan is enough to start; Durable Objects with SQLite storage are available on it).
- A Google Cloud project for "Sign in with Google".
- Optional: a domain on Cloudflare. A `*.workers.dev` address also works. claude.ai needs public HTTPS on port 443, which both give you.

## Steps

1. Log in to Cloudflare from the repo:
   ```bash
   cd cloud && npx wrangler login
   ```
2. Create the two KV namespaces and paste each printed `id` into `cloud/wrangler.jsonc` (replace `REPLACE_WITH_OAUTH_KV_ID` and `REPLACE_WITH_DATA_KV_ID`):
   ```bash
   npx wrangler kv namespace create OAUTH_KV
   npx wrangler kv namespace create DATA
   ```
3. Create the Google sign-in client:
   1. Open https://console.cloud.google.com/apis/credentials
   2. Configure the OAuth consent screen if asked: app name "ChatLens", your email, scopes `openid`, `email`, `profile`.
   3. Create credentials → OAuth client ID → Application type "Web application".
   4. Authorized redirect URI: `https://<your-worker-address>/auth/google/callback`
   5. Copy the Client ID and Client secret.
4. Store the secrets (never in a file):
   ```bash
   openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
5. Deploy:
   ```bash
   npx wrangler deploy
   ```
   `ENV` stays `production`, so the development login is off. It is also hard-limited to `localhost` in code.
6. In the Cloudflare dashboard, add a rate-limiting rule for `/api/pair/*` (for example 10 requests per minute per IP).
7. Check it:
   ```bash
   curl https://<your-worker-address>/.well-known/oauth-authorization-server
   ```
   You should see JSON with `"registration_endpoint"` and `"S256"`.
8. Open `https://<your-worker-address>/dashboard` and sign in with Google.

## Pair a Mac

```bash
chatlens remote pair --url https://<your-worker-address>
```
Type the 8-character code into the dashboard. Then turn remote on in both places:
```bash
chatlens remote enable
```
and "Turn on" next to the Mac in the dashboard.

## Connect apps

- claude.ai: Customize → Connectors → Add custom connector → URL `https://<your-worker-address>/mcp` → sign in → pick Macs and an optional profile → Allow.
- ChatGPT: chatgpt.com/plugins → + → Add custom MCP server → same URL → OAuth.
- Grok: grok.com/connectors → New Connector → Custom → same URL.
- n8n cloud: MCP Client Tool node → HTTP Streamable → same URL → MCP OAuth2.

## Turning it off

- One app: dashboard → Connections → Revoke.
- One Mac: `chatlens remote disable` (or "Turn off" in the dashboard).
- Everything at once on a Mac: `chatlens pause`.
- Delete all server data: dashboard → Settings → Delete account.

## Local development

```bash
cd cloud && npx wrangler dev --var ENV:dev --var SESSION_SECRET:dev-only-secret-0123456789abcdef
```
Then `chatlens remote pair --url http://127.0.0.1:8787` and sign in with the development login at http://127.0.0.1:8787/login.
Tests: `bun run test:remote` (Workers runtime) and `bun test test/remote-e2e.test.ts` (wrangler dev + real Mac client + MCP SDK client).
