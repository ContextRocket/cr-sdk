# contextrocket

Connect your AI tools to ContextRocket over MCP, so they answer from your business facts, with sources.

Part of [ContextRocket](https://contextrocket.com): Trusted Context for AI.

```bash
npx contextrocket mcp <handle>
```

The command finds the AI tools on your computer and adds your ContextRocket MCP
server to each one. It asks before it changes anything. Your tool asks you to
sign in to ContextRocket the first time it connects.

| Tool | How it is added |
|---|---|
| Claude Code | `claude mcp add --scope user` |
| Codex | `~/.codex/config.toml` (then `codex mcp login <handle>`) |
| Gemini CLI | `gemini mcp add --scope user` |
| Cursor | `~/.cursor/mcp.json` |
| VS Code | `code --add-mcp` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Antigravity | `~/.gemini/antigravity/mcp_config.json` |

A tool that already has the server is left as it is. A different server with
the same name is never replaced.

For Claude, ChatGPT and other apps, add the MCP URL as a custom connector.

## Arguments

- `<handle>`: your Organization handle. Add `--person` for a Personal Brand.
  You can also paste the MCP URL from **Connect via MCP** in your dashboard.

## Options

| Option | Effect |
|---|---|
| `--yes` | Add without asking. |
| `--dry-run` | Show what would change. Change nothing. |
| `--print` | Print the setup commands. Change nothing. |
| `--json` | With `--print`, print JSON. |

Requires Node 18 or later.
