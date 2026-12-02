# contextrocket

Run a website Probe or connect your AI tools to your Organization over MCP.
Requires Node 18 or later.

## Website Probe

Run `contextrocket probe <public-url>` to read a public site and get a cited
report in your terminal. Probe requires neither sign-in nor an external AI tool.

Try the CLI from your terminal.

```bash
npx --yes contextrocket@next probe https://example.com
```

Checkpoints stream to stderr. The final report goes to stdout with facts, buyer
questions, site issues, and sources. If the connection drops while reading the
report, the command retries the same Probe. Redirect stdout to save a plain-text
report. Run `contextrocket probe --help` for language and display options.

The `latest` tag provides MCP setup. The `next` tag includes terminal Probe.
Live terminal Probe needs the platform guest Probe tools. While those tools
roll out, use `--web` for a live browser Probe or `--demo` for an offline preview.

### Use the website

Pass `--web` to print the link to the Probe page. The command keeps any site URL
and locale you supply in the link. Open the link yourself to use Probe in your
browser. This command makes no network requests and starts no browser.

```bash
npx --yes contextrocket@next probe --web
npx --yes contextrocket@next probe --web https://example.com --locale es
```

### Preview offline

Use the demos to preview the terminal output or test reconnection with a local
sample report in English. The reconnect demo interrupts the stream after the
first checkpoint, then resumes the same Probe.

```bash
npx --yes contextrocket@next probe --demo
npx --yes contextrocket@next probe --demo=reconnect
```

## MCP setup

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
The prerelease CLI checks that OAuth discovery advertises the exact MCP URL
before it changes your configuration. If verification fails, copy the URL again
from **Connect via MCP**.

For Claude, ChatGPT and other apps, add the MCP URL as a custom connector.
In the [Console](https://app.contextrocket.com/console), open your Organization
and choose **Connect via MCP** to copy its URL. The platform Probe connector
uses the setup name `contextrocket-probe`. Your Organization connection has
its own URL and sign-in.

### Arguments

- `<handle>`: your Organization handle. Add `--person` for a Personal Brand.
  You can also paste the MCP URL from **Connect via MCP** in your dashboard.

### Options

| Option | Effect |
|---|---|
| `--yes` | Add without asking. |
| `--dry-run` | Show what would change. Change nothing. |
| `--print` | Print the setup commands. Change nothing. |
| `--json` | With `--print`, print JSON. |
