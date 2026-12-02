#!/usr/bin/env node
// Connect AI tools to ContextRocket or run a website Probe.

import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { addTo, clients, commands } from "../lib/clients.js";
import { PROBE_USAGE, runProbe } from "../lib/probe.js";

const API_ORIGIN = "https://api.contextrocket.com";

const HELP = `Run a website Probe or connect your AI tools to ContextRocket.

Usage:
${PROBE_USAGE}
  npx contextrocket mcp <handle | mcp-url> [options]

  <handle>    Your Organization handle. Add --person for a Personal Brand.
  <mcp-url>   The URL from Connect via MCP in your dashboard.

Options:
  --yes       Add without asking.
  --dry-run   Show what would change. Change nothing.
  --print     Print the setup commands. Change nothing.
  --json      With --print, print JSON.
  --person    The handle is a Personal Brand.

Example:
  npx contextrocket mcp contextrocket
`;

const MANUAL = "Claude, ChatGPT and other apps: add the MCP URL as a custom connector.";
const SIGN_IN = "Your tool asks you to sign in to ContextRocket the first time it connects.";

export function serverUrl(target, { person = false } = {}) {
  if (/^https?:\/\//i.test(target)) {
    const url = new URL(target);
    if (url.username || url.password || url.search || url.hash) {
      throw new Error("Use an MCP URL without credentials, a query or a fragment.");
    }
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !local) throw new Error("Use an HTTPS MCP URL.");
    if (!/\/mcp\/?$/.test(url.pathname)) throw new Error("Use a URL that ends in /mcp.");
    if (url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    return url.toString();
  }
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(target)) {
    throw new Error("Use an Organization handle or an MCP URL.");
  }
  return `${API_ORIGIN}/${person ? "person" : "company"}/${target.toLowerCase()}/mcp`;
}

export function serverName(url) {
  const resource = new URL(url);
  const parts = resource.pathname.split("/").filter(Boolean);
  if (resource.origin === API_ORIGIN && parts.length === 1 && parts[0] === "mcp") {
    return "contextrocket-probe";
  }
  const handle = parts.at(-2) ?? "";
  return handle.toLowerCase().replace(/[^a-z0-9_-]/g, "_") || "contextrocket";
}

export function setup(url) {
  const name = serverName(url);
  return { name, url, commands: commands(name, url) };
}

function renderCommands({ url, commands: byTool }) {
  const lines = [`MCP URL: ${url}`, ""];
  for (const [tool, command] of Object.entries(byTool)) lines.push(`${tool}:`, `  ${command}`, "");
  lines.push(MANUAL, SIGN_IN);
  return lines.join("\n");
}

const MARK = { added: "✓", present: "✓", planned: "+", conflict: "!", failed: "✗" };
const WORD = { added: "added", present: "already added", planned: "will add", conflict: "skipped", failed: "failed" };

function renderResult(label, { status, detail }) {
  const line = `  ${MARK[status]} ${label.padEnd(12)} ${WORD[status]}`;
  return detail ? `${line}. ${detail}` : line;
}

async function confirm(question, io) {
  const prompt = createInterface({ input: io.stdin, output: io.stdout });
  try {
    return !/^n/i.test((await prompt.question(question)).trim());
  } catch {
    io.stdout.write("\n");
    return false; // Ctrl+C or Ctrl+D
  } finally {
    prompt.close();
  }
}

// The server publishes OAuth protected-resource metadata (RFC 9728); a
// missing handle answers 404, so a typo never reaches a tool's config.
export async function serverExists(url, fetchImpl = globalThis.fetch) {
  const { origin, pathname } = new URL(url);
  const response = await fetchImpl(`${origin}/.well-known/oauth-protected-resource${pathname}`, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`${origin} answered HTTP ${response.status}`);
  let metadata;
  try {
    metadata = await response.json();
  } catch {
    throw new Error("OAuth discovery did not return JSON");
  }
  if (metadata?.resource !== url) throw new Error("OAuth discovery advertised a different MCP URL");
  return true;
}

export async function install(url, options, context) {
  const { name } = setup(url);
  const { io } = context;
  const write = (line = "") => io.stdout.write(`${line}\n`);
  let exists;
  try {
    exists = await serverExists(url, context.fetch);
  } catch (error) {
    io.stderr.write(`Can't verify the MCP URL. ${error.cause?.code ?? error.message}. Copy the exact URL from Connect via MCP and try again.\n`);
    return 1;
  }
  if (!exists) {
    io.stderr.write(`No ContextRocket MCP server at ${url}. Copy the URL from Connect via MCP in your dashboard.\n`);
    return 1;
  }
  const found = clients({ name, url, ...context }).filter((client) => client.detected);

  write(`MCP URL: ${url}`);
  write();
  if (found.length === 0) {
    write("No AI tools found on this machine.");
    write(MANUAL);
    return 0;
  }

  let dryRun = options.dryRun;
  if (!dryRun && !options.yes) {
    const labels = found.map((client) => client.label).join(", ");
    if (!io.stdin.isTTY) {
      write(`Found: ${labels}. Run again with --yes to add ${name} to them.`);
      dryRun = true;
    } else if (!(await confirm(`Add ${name} to ${labels}? [Y/n] `, io))) {
      write("Nothing changed.");
      return 0;
    } else {
      write();
    }
  }

  let failed = false;
  for (const client of found) {
    const result = addTo(client, { name, url, dryRun, ...context });
    failed ||= result.status === "failed";
    write(renderResult(client.label, result));
  }
  write();
  if (!dryRun) write(SIGN_IN);
  write(MANUAL);
  return failed ? 1 : 0;
}

function parse(argv) {
  const args = argv.filter((arg) => !arg.startsWith("-"));
  const flags = new Set(argv.filter((arg) => arg.startsWith("-")));
  const known = ["--yes", "-y", "--dry-run", "--print", "--json", "--person", "--help", "-h"];
  const unknown = [...flags].find((flag) => !known.includes(flag));
  return {
    args,
    unknown,
    help: flags.has("--help") || flags.has("-h"),
    yes: flags.has("--yes") || flags.has("-y"),
    dryRun: flags.has("--dry-run"),
    print: flags.has("--print") || flags.has("--json"),
    json: flags.has("--json"),
    person: flags.has("--person"),
  };
}

export async function main(argv, context) {
  if (argv[0] === "probe") return runProbe(argv.slice(1), context);
  const options = parse(argv);
  const { io } = context;
  if (options.help || options.args.length === 0) {
    io.stdout.write(HELP);
    return 0;
  }
  if (options.args[0] !== "mcp" || !options.args[1] || options.unknown) {
    io.stderr.write(`${options.unknown ? `Unknown option: ${options.unknown}\n\n` : ""}${HELP}`);
    return 1;
  }
  let url;
  try {
    url = serverUrl(options.args[1], { person: options.person });
  } catch (error) {
    io.stderr.write(`${error.message}\n\n${HELP}`);
    return 1;
  }
  if (options.print) {
    const result = setup(url);
    io.stdout.write(`${options.json ? JSON.stringify(result, null, 2) : renderCommands(result)}\n`);
    return 0;
  }
  return install(url, options, context);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const context = {
    home: homedir(),
    env: process.env,
    platform: process.platform,
    fetch: globalThis.fetch,
    io: { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr },
  };
  main(process.argv.slice(2), context).then((code) => {
    process.exitCode = code;
  });
}
