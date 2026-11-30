# Connecting each AI agent

Every format below is from research and must be verified against the agent's current official docs before `chatlens connect` writes it (task T3.2). Record what you verified, with links, in docs/RESEARCH.md. If an agent's format can't be verified, support it through `--print` only.

## A. Agents on the Mac: local stdio

| Agent | Expected method (verify) |
| --- | --- |
| Claude Code | `claude mcp add --scope user chatlens -- <path>/chatlens mcp` |
| Claude desktop app | `~/Library/Application Support/Claude/claude_desktop_config.json` → `mcpServers.chatlens = { "command": "<path>/chatlens", "args": ["mcp"] }`. Also check for a one-click MCP bundle (`.mcpb`). |
| Codex (CLI and app) | `~/.codex/config.toml` → `[mcp_servers.chatlens]` with `command` and `args`; or `codex mcp add` |
| Gemini CLI | `~/.gemini/settings.json` → `mcpServers`; or `gemini mcp add` |
| Cursor | `~/.cursor/mcp.json` → `mcpServers` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Qwen Code | `~/.qwen/settings.json` (Gemini CLI fork) |
| Kimi CLI, opencode, others | Check each tool's docs. If not verifiable → `--print` |
| Nod (n8n) on the Mac | MCP client node → local HTTP URL from `chatlens serve` + bearer token |

## B. Agents not on the Mac: remote (ChatLens Cloud)

| Agent | Expected method (verify) |
| --- | --- |
| claude.ai web and mobile | Settings → Connectors → add custom connector → ChatLens remote URL → OAuth login |
| ChatGPT | Connectors in developer mode → remote MCP URL → OAuth |
| Grok | Verify whether the Grok app or xAI API accepts remote MCP servers. If only the API does, document that. |
| n8n cloud | MCP client node → remote URL + OAuth or token |
| Agents on another Mac | Either install ChatLens on that Mac (local), or use the remote URL |

## C. Unknown

- "Spark": Pranamya named it. Unclear which product. See plan/ASSUMPTIONS.md Q1. Support it through the generic stdio or remote route once known.
- Models from Chinese labs (Qwen, Kimi, GLM, DeepSeek): they work through whichever agent app runs them. If that app supports MCP, use rows above or the generic route.

## Generic route (any MCP client)

- stdio: command `<path>/chatlens`, args `["mcp"]`
- local HTTP: `http://127.0.0.1:<port>/mcp` with header `Authorization: Bearer <token>` (token: `chatlens serve --show-token`)
- remote: the ChatLens Cloud URL with OAuth
