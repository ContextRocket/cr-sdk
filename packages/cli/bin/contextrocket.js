#!/usr/bin/env node
// Print the commands that connect an AI tool to one ContextRocket MCP server.
// Names and commands match the dashboard's Connect via MCP dialog
// (context-rocket backend: platform/interop/install_targets.py).

const API_ORIGIN = "https://api.contextrocket.com";

const HELP = `Connect your AI tools to ContextRocket over MCP.

Usage:
  npx contextrocket mcp <mcp-url | handle> [--person] [--json]

  <mcp-url>   The URL from Connect via MCP in your dashboard.
  <handle>    Your Organization handle. Add --person for a Personal Brand.

Example:
  npx contextrocket mcp kleos
`;

export function serverUrl(target, { person = false } = {}) {
  if (/^https:\/\//.test(target)) return new URL(target).toString();
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(target)) {
    throw new Error(`Not an MCP URL or handle: ${target}`);
  }
  return `${API_ORIGIN}/${person ? "person" : "company"}/${target.toLowerCase()}/mcp`;
}

export function serverName(url) {
  const handle = new URL(url).pathname.split("/").filter(Boolean).at(-2) ?? "";
  return handle.toLowerCase().replace(/[^a-z0-9_-]/g, "_") || "contextrocket";
}

const quote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;

export function setup(url) {
  const name = serverName(url);
  const uri = quote(url);
  return {
    name,
    url,
    commands: {
      "Claude Code": `claude mcp add --scope user --transport http ${name} ${uri}`,
      Codex: `codex mcp add ${name} --url ${uri}`,
      "Gemini CLI": `gemini mcp add --transport http ${name} ${uri}`,
    },
  };
}

function render({ url, commands }) {
  const lines = [`MCP URL: ${url}`, ""];
  for (const [tool, command] of Object.entries(commands)) {
    lines.push(`${tool}:`, `  ${command}`, "");
  }
  lines.push(
    "Other tools: add the MCP URL as a custom connector.",
    "Your tool opens a ContextRocket sign-in the first time it connects.",
  );
  return lines.join("\n");
}

export function main(argv) {
  const args = argv.filter((arg) => !arg.startsWith("--"));
  const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
  if (args[0] !== "mcp" || !args[1] || flags.has("--help")) {
    return { code: args.length === 0 || flags.has("--help") ? 0 : 1, out: HELP };
  }
  try {
    const result = setup(serverUrl(args[1], { person: flags.has("--person") }));
    return {
      code: 0,
      out: flags.has("--json") ? JSON.stringify(result, null, 2) : render(result),
    };
  } catch (error) {
    return { code: 1, out: `${error.message}\n\n${HELP}` };
  }
}

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { code, out } = main(process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  process.exitCode = code;
}
