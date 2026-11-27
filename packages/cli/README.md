# contextrocket

Connect your AI tools to ContextRocket over MCP.

```bash
npx contextrocket mcp <mcp-url | handle>
```

Paste the MCP URL from **Connect via MCP** in your ContextRocket dashboard, or
give your Organization handle (add `--person` for a Personal Brand). The command
prints the setup line for Claude Code, Codex and Gemini CLI. Other tools take
the MCP URL as a custom connector. Your tool opens a ContextRocket sign-in the
first time it connects.

`--json` prints the same setup as JSON.

Requires Node 18 or later.
