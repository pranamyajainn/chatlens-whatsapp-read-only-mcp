# Research check (T0.2)

All items checked on 2026-11-30 by a research subagent with web access, from official docs and source code unless marked otherwise. "Not verified" means no primary source confirmed it. Section 8 lists what ChatLens did with each finding.

## 0. What changed since SPEC.md was written

1. MCP TypeScript SDK v2 is the stable line, split into `@modelcontextprotocol/server` 2.4.0 and `@modelcontextprotocol/client` 2.4.0 (released 2026-07-27). v1 (`@modelcontextprotocol/sdk` 1.32.2) gets fixes until at least ~2027-01-27.
2. Latest MCP spec is `2026-07-28`. It removes sessions, `Mcp-Session-Id` and the `initialize` handshake. Dynamic Client Registration (DCR) is deprecated; Client ID Metadata Documents (CIMD) are SHOULD.
3. `@cloudflare/vitest-pool-workers` was renamed `@cloudflare/vitest-plugin` (1.10.1, `cloudflareTest()` plugin).
4. `agents` `McpAgent` is deprecated in favour of `createMcpHandler` (agents/mcp/server) with SDK v2.
5. `@cloudflare/workers-oauth-provider` 1.x adds split `OAuthAuthorizationServer` / `OAuthResourceServer`; one-Worker `OAuthProvider` is still supported.
6. Windsurf is now "Devin Desktop" (June 2026); MCP config moved to `~/.config/devin/mcp_config.json`.
7. opencode config "V2": servers under `mcp.servers.<name>`, toggle is `disabled` (no `enabled`).
8. Grok Build CLI supports local stdio servers; grok.com custom connectors need a public URL.
9. WhatsApp `ZMESSAGETYPE` values conflict between four public sources; only 0, 1, 2, 3, 6 agree. Verify on real data with counts only.
10. Opening the live WhatsApp DB with `mode=ro` can still write its `-shm` file (WAL). Read only from a private copy.

## 1. MCP TypeScript SDK

- `@modelcontextprotocol/sdk` 1.32.2 (2026-10-23). `LATEST_PROTOCOL_VERSION = '2025-11-25'`; supports 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05, 2024-10-07. Source: `npm view`, https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/src/types.ts
- v2 packages: `@modelcontextprotocol/server` 2.4.0 (deps: zod, core), `@modelcontextprotocol/client` 2.4.0, `@modelcontextprotocol/core` 2.4.0. v2 does not put 2026-07-28 on the wire by default. Sources: https://github.com/modelcontextprotocol/typescript-sdk (README, main), https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/migration/support-2026-07-28.md
- v1 runtime deps: ajv, zod, cors, hono, jose, express, raw-body, ajv-formats, cross-spawn, eventsource, content-type, pkce-challenge, @hono/node-server, json-schema-typed, eventsource-parser, express-rate-limit, zod-to-json-schema.
- Transports (v1 import paths): stdio `@modelcontextprotocol/sdk/server/stdio.js`; Node HTTP `server/streamableHttp.js`; web-standard `server/webStandardStreamableHttp.js` (`WebStandardStreamableHTTPServerTransport`, runs on Node 18+, Workers, Deno, Bun; `sessionIdGenerator: undefined` = stateless; `handleRequest(req): Promise<Response>`). Source: https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/src/server/webStandardStreamableHttp.ts
- Low-level `Server` + `setRequestHandler(ListToolsRequestSchema | CallToolRequestSchema)` with plain JSON Schema works in v1 (marked "advanced"). `annotations.readOnlyHint` exists in the 2026-07-28 schema. ChatGPT treats tools without `readOnlyHint: true` as write actions. Sources: v1.x `src/server/index.ts`, https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts
- Client (v1): `client/index.js`, `client/stdio.js`, `client/streamableHttp.js`, `inMemory.js`.

## 2. MCP authorization spec

- Current revision `2026-07-28`: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization (source last committed 2026-11-24). stdio transports SHOULD NOT use it.
- OAuth 2.1 (draft-13); PKCE with S256 required; client must refuse if `code_challenge_methods_supported` is absent.
- Client registration order: pre-registered → CIMD (if `client_id_metadata_document_supported: true`) → DCR (deprecated, kept for compatibility) → ask user.
- RFC 9728 protected resource metadata is MUST, with `authorization_servers`; discovery via `WWW-Authenticate: Bearer resource_metadata="..."` on 401 or well-known URIs (path-specific, then root).
- RFC 8414 / OIDC discovery for the auth server; RFC 8707 `resource` in authorize and token requests; servers validate audience.
- New in 2026-07-28: RFC 9207 `iss`, `application_type` required in DCR, redirect URIs localhost or HTTPS, refresh-token rotation for public clients. Transport: `initialize` removed, new `server/discover`, `Mcp-Method`/`Mcp-Name` headers. Changelog: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx

## 3. Agent MCP config formats

| Agent | File (macOS) | Shape | Source |
| --- | --- | --- | --- |
| Claude Code | `~/.claude.json` top-level `mcpServers` (user scope) | `{"type":"stdio","command":…,"args":[…],"env":{}}`; also `claude mcp add --scope user chatlens -- <cmd> mcp` | https://code.claude.com/docs/en/mcp |
| Claude desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` | `mcpServers.chatlens = {command, args}` | https://modelcontextprotocol.io/docs/develop/connect-local-servers |
| Codex | `~/.codex/config.toml` | `[mcp_servers.chatlens] command, args`; `codex mcp add chatlens -- <cmd> mcp` | https://learn.chatgpt.com/docs/extend/mcp?surface=cli |
| Gemini CLI | `~/.gemini/settings.json` | `mcpServers.chatlens = {command, args}`; `gemini mcp add -s user …` | https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md |
| Cursor | `~/.cursor/mcp.json` | `mcpServers.chatlens = {type:"stdio", command, args}` | https://cursor.com/docs/context/mcp |
| Devin Desktop (was Windsurf) | `~/.config/devin/mcp_config.json` | `mcpServers.chatlens = {command, args}`. Legacy `~/.codeium/windsurf/mcp_config.json`: not verified | https://docs.devin.ai/cli/extensibility/mcp/configuration.md |
| Qwen Code | `~/.qwen/settings.json` | same as Gemini | https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/mcp.md |
| Kimi CLI | `~/.kimi/mcp.json` | `mcpServers.chatlens = {command, args, env}` | https://github.com/MoonshotAI/kimi-cli/blob/main/docs/en/customization/mcp.md |
| opencode | `~/.config/opencode/opencode.json` | V2: `mcp.servers.chatlens = {type:"local", command:[cmd,"mcp"]}`; old flat shape not verified | https://opencode.ai/docs/mcp-servers/ |
| Grok Build CLI | `~/.grok/config.toml` | `[mcp_servers.chatlens] command, args` | https://docs.x.ai/build/features/mcp-servers |
| n8n MCP Client Tool | node settings | HTTP Streamable (default) or SSE; auth Bearer, Header, MCP OAuth2, OAuth2, None. n8n Cloud needs a public URL; self-hosted n8n on the Mac can call 127.0.0.1 | https://github.com/n8n-io/n8n/blob/master/packages/@n8n/nodes-langchain/nodes/mcp/McpClientTool/McpClientTool.node.ts |

Claude Desktop one-click bundles (`.mcpb`, formerly `.dxt`) are supported. Manifest 0.3 requires `manifest_version, name, version, description, author.name, server`; `server.type: "binary"` with `entry_point` and `mcp_config`. CLI `@anthropic-ai/mcpb` 2.1.2 (`mcpb validate`, `mcpb pack`). Source: https://github.com/modelcontextprotocol/mcpb (MANIFEST.md, CLI.md).

Remote connectors:
- claude.ai custom connectors: Customize → Connectors → Add custom connector. Server must be public HTTPS on port 443. OAuth with DCR or CIMD, PKCE S256. Redirect URI `https://claude.ai/api/mcp/auth_callback`. Sources: https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp, https://claude.com/docs/connectors/building/authentication.md
- ChatGPT: chatgpt.com/plugins → Add custom MCP server (web). SSE or streaming HTTP; OAuth (static, CIMD, DCR). Respects `readOnlyHint`. Source: https://developers.openai.com/api/docs/guides/developer-mode
- Grok: grok.com/connectors → New Connector → Custom (public URL). xAI API also takes remote MCP (`type: "mcp"`, streaming HTTP/SSE). Sources: https://docs.x.ai/grok/connectors, https://docs.x.ai/developers/tools/remote-mcp
- Plan eligibility for ChatGPT, Grok, claude.ai: not verified (sources conflict).

## 4. WhatsApp Mac app database (public sources only)

Sources: wacrawl https://github.com/openclaw/wacrawl (last push 2026-11-28); whatsapp-desktop-mcp https://github.com/jqueguiner/whatsapp-desktop-mcp (live-verified 2026-05-13 on WhatsApp 26.16.74); WhatsApp-Chat-Exporter https://github.com/KnugiHK/WhatsApp-Chat-Exporter/blob/main/Whatsapp_Chat_Exporter/ios_handler.py; macfor KB https://kb-macfor-io.pages.dev/docs/communication/whatsapp/chat-database

- Container: `~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/` (all agree). A Business container on macOS: not verified. Whether Full Disk Access is needed: sources conflict.
- Files: `ChatStorage.sqlite` (+wal/shm, WAL mode) holds messages, chats, groups, media. `ContactsV2.sqlite` (`ZWAADDRESSBOOKCONTACT`). `LID.sqlite` maps phone JIDs to `@lid` JIDs. `Axolotl.sqlite` = Signal protocol state (identities, sessions, sender keys, account JID) → ChatLens never opens it. Also LocalKeyValue.sqlite, BackedUpKeyValue.sqlite, fts/ChatSearchV5f.sqlite (custom tokenizer).
- `Z_METADATA.Z_VERSION = 1` observed 2026-05-13.
- ZWACHATSESSION: Z_PK, ZCONTACTJID, ZPARTNERNAME, ZSESSIONTYPE, ZLASTMESSAGEDATE, ZLASTMESSAGETEXT, ZUNREADCOUNT, ZARCHIVED, ZREMOVED, ZHIDDEN, ZGROUPINFO.
- ZWAMESSAGE: Z_PK, ZCHATSESSION, ZGROUPMEMBER, ZMESSAGETYPE, ZISFROMME, ZSORT, ZMESSAGEDATE, ZSENTDATE, ZFROMJID, ZTOJID, ZSTANZAID, ZTEXT, ZPUSHNAME, ZFLAGS, ZMEDIAITEM, ZPARENTMESSAGE, ZSTARRED, ZMETADATA, ZMESSAGESTATUS, ZISFORWARDED, ZGROUPEVENTTYPE.
- ZWAGROUPMEMBER: Z_PK, ZCHATSESSION, ZMEMBERJID, ZCONTACTNAME, ZFIRSTNAME, ZISADMIN, ZISACTIVE. ZWAMEDIAITEM: Z_PK, ZMESSAGE, ZMEDIALOCALPATH, ZMEDIAURL, ZTITLE, ZFILESIZE, ZMOVIEDURATION, ZLATITUDE, ZLONGITUDE, ZVCARDNAME, ZVCARDSTRING, ZFILEMIMETYPE.
- ZSESSIONTYPE: 0 direct and 1 group agree; 2/3/4 conflict (broadcast/status/community). Recommendation: classify by JID suffix first (`@g.us` group, `status@broadcast` status, `@broadcast` broadcast, `@newsletter` channel).
- ZMESSAGETYPE: 0 text, 1 image, 2 video, 3 audio, 6 system agree. 4, 5, 7, 8, 10, 11, 14, 15 conflict (14 is "deleted for everyone" in two sources, "reaction" in one).
- Replies: `ZPARENTMESSAGE` → quoted row (live source); other sources mention a protobuf in ZMETADATA. Edits: not documented (likely ZTEXT overwritten in place).
- Dates: Core Data seconds since 2001-01-01 UTC; +978307200 for Unix.
- Own JID: wacrawl reads it from Axolotl.sqlite (forbidden for ChatLens) or infers from ZTOJID. An `OwnJabberID` plist key: not verified. Personal vs business: cannot be told apart from local data in any source.
- 2026: Mysk disclosed plain-text storage on 2026-05-24. No evidence of encryption or a format change as of 2026-11-30.

## 5. Cloudflare

- `@cloudflare/workers-oauth-provider` 1.4.0 (2026-11-25): needs KV `OAUTH_KV`; options apiRoute/apiHandler, defaultHandler, authorizeEndpoint, tokenEndpoint, clientRegistrationEndpoint (enables DCR), scopesSupported, resourceMetadata (required), requiredScopes, accessTokenTTL (default 3600), refreshTokenTTL. Helpers on `env.OAUTH_PROVIDER`: parseAuthRequest, lookupClient, completeAuthorization, listUserGrants, revokeGrant. `ctx.props` and `ctx.auth` reach the API handler. Scopes are advertised, not enforced. Source: https://github.com/cloudflare/workers-oauth-provider
- `@cloudflare/vitest-plugin` 1.10.1 (peer vitest ^4.1 || ^5): `cloudflareTest({ wrangler: { configPath } })`. WebSocket upgrades to Durable Objects are testable. Source: https://developers.cloudflare.com/workers/testing/vitest-integration/
- Durable Object WebSocket hibernation: `ctx.acceptWebSocket(ws, tags)`, `getWebSockets(tag)`, `webSocketMessage/Close/Error`. Source: https://developers.cloudflare.com/durable-objects/best-practices/websockets/

## 6. Bun

- Bun 1.4.5. On macOS `bun:sqlite` uses Apple's system SQLite (3.54.0 here) with persistent WAL; FTS5 and URI filenames are enabled (checked locally). Source: https://github.com/oven-sh/bun/blob/main/docs/runtime/sqlite.mdx
- `immutable=1` on a file that changes can return wrong results or SQLITE_CORRUPT (https://www.sqlite.org/uri.html). A read-only WAL open may still need to write `-shm` (https://www.sqlite.org/wal.html).
- `bun build --compile --target=bun-darwin-arm64|bun-darwin-x64` cross-compiles. Codesigning needs `allow-jit` and `allow-unsigned-executable-memory` entitlements. Source: https://bun.com/docs/compiler/executables.md

## 7. Not verified (to check on the real Mac, counts and names only)

ZMESSAGETYPE 4/5/7/8/10/11/14/15 and ZSESSIONTYPE 2/3/4 meanings; own-JID location without Axolotl; how edits are stored; whether a Business container exists on macOS; whether Full Disk Access is needed and which process TCC asks for; legacy Windsurf path; old opencode flat shape; the MCPB manifest in Claude Desktop; plan eligibility of remote connector apps.

## 8. What ChatLens did with these findings

- SDK: stayed on v1 1.32.2 (still supported, has the web-standard transport and the in-memory pair used in tests). Moving to v2 is a later task, noted in REPORT.md.
- Spec 2026-07-28: the cloud endpoint speaks 2025-11-25/2025-06-18/2025-03-26 (what v1 clients and today's connector apps use) and does not claim 2026-07-28. DCR kept (claude.ai and ChatGPT still accept it); CIMD noted as a follow-up.
- Live DB: ChatLens never opens WhatsApp's files through SQLite in read-write or plain read-only mode. Detection reads table names from the main file with `immutable=1` (no locks, no -shm/-wal access, no writes); everything else is read from a 0700 snapshot copy.
- Chat types: classified by JID suffix first, ZSESSIONTYPE only for the rest.
- ZMESSAGETYPE 14 treated as "deleted" (two sources). If the real DB shows reactions there, Phase 7 fixes the mapping by counts.
- Own JID: `OwnJabberID` from the container plist if present, else the Core Data store UUID (`Z_METADATA.Z_UUID`), which changes when WhatsApp's data is replaced. Axolotl.sqlite is never read.
- Account type: business only if a Business-named container appears; otherwise `unknown` and the user labels it.
- Agents: Cursor gets `type: "stdio"`; opencode uses the V2 `mcp.servers` shape; Devin Desktop added at its new path; legacy Windsurf path is print-only; Kimi CLI and Grok Build verified and supported.
- Vitest: switched to `@cloudflare/vitest-plugin` 1.10.1 with vitest 5.1.2.
- MCPB: built a manifest for the Claude desktop bundle (T6.2); not yet tried inside Claude Desktop.

## 9. Verified on the real Mac (30 Nov 2026, counts only via `chatlens doctor --deep`)

No chat names or message text were read by Claude Code for this. Source: Pranamya's WhatsApp for Mac, linked personal account.

- Container: `group.net.whatsapp.WhatsApp.shared` (messages in `ChatStorage.sqlite`). A `group.net.whatsapp.WhatsAppSMB.shared` folder also exists on a personal-only Mac, without a chat database → ChatLens shows it as not_linked and no longer counts it as an error. Also present: `.private`, `.family`.
- Full Disk Access is required (without it: EPERM → `no_disk_access`). It must be granted to the chatlens binary and applies when launchd runs it (sync service); a rebuilt (ad-hoc signed) binary needs it granted again.
- All required columns present. Schema fingerprint 5ad70fbf5b2909c4. 18 tables in ChatStorage.sqlite. 317 chats, ~49,500 messages.
- ZMESSAGETYPE (count / with text): 0 text 32,784/32,784; 6 system 4,926/1,490; 1 image 4,404/0; 7 link 4,186/4,186; 14 → 784/145; 10 → 500/143; 2 video 469/0 (455 with duration); 8 document 448; 75 → 170; 3 voice 163 (all with duration); 15 sticker 156; 11 gif 111; 66 → 82; 4 contact 73 (vCard set); 5 location 7 (no vCard); rarer: 46, 19, 43, 68, 20, 12, 23, 55, 41, 42, 27, 69, 28, 54.
  → Mapping confirmed for 0, 1, 2, 3, 4 (contact), 5 (location), 7 (link), 8, 11, 15. Type 14 kept as "deleted" (text hidden: the safe side). 6, 10, 66, 75 and rarer types show their text if any, else "[empty]".
- Almost every message has a ZMEDIAITEM row (32,754 of 32,784 text messages), and ZLATITUDE / ZVCARDSTRING are filled for images too → media is labelled by ZMESSAGETYPE only, as ChatLens does.
- ZSESSIONTYPE / JID kind: 0 = direct (155 `@lid`, 37 phone JIDs), 1 = group (90), 2 = status (1), 3 = other (4), 4 = community group (26), 5 = channel (4). JID-suffix-first classification is right; 3 stays "unknown".
- Most direct chats are keyed by `@lid`, not phone number → no number to mask; names come from ZPARTNERNAME.
- 60 chats have the formatted phone number (with bidi marks) as ZPARTNERNAME → now masked by `displayName()`. 0 names are HTML-escaped (the `&amp;` seen once was the chat display, not the data). 1 chat has no name.
- ZPARENTMESSAGE is set on 214 messages (replies).
- Own account id: `OwnJabberID` exists in the container's preferences plist (was "not verified" in §4.8).
- Group sender names (archive counts after the first real sync, 30 Nov 2026): 5,631 of 5,645 group messages from others had a blank sender and no phone number. Cause → WhatsApp stores `""` (not NULL) in ZWAGROUPMEMBER.ZCONTACTNAME for people who are not saved contacts, and members are keyed by `@lid`, so there is no number to show. ChatLens now skips blank names and falls back to the WhatsApp profile name (ZWAPROFILEPUSHNAME). `chatlens doctor --deep` now counts name sources (null / blank / set) and profile-name rows by JID kind, to check how many LID members have a profile name.
