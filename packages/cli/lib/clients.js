// The AI tools `contextrocket mcp` can connect, and how each one is added.
// Names, commands and config shapes match the dashboard's Connect via MCP
// dialog (context-rocket backend: platform/interop/install_targets.py).
//
// A tool is added through its own CLI when that CLI adds without prompting,
// otherwise through its documented config file. An existing entry is never
// overwritten.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

const quote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;

export function commands(name, url) {
  const uri = quote(url);
  return {
    "Claude Code": `claude mcp add --scope user --transport http ${name} ${uri}`,
    Codex: `codex mcp add ${name} --url ${uri}`,
    "Gemini CLI": `gemini mcp add --scope user --transport http ${name} ${uri}`,
  };
}

export function onPath(command, env, platform) {
  const extensions = platform === "win32" ? (env.PATHEXT || ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (env.PATH || env.Path || "").split(delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = join(dir, command + extension.toLowerCase());
      if (existsSync(candidate) && statSync(candidate).isFile()) return true;
    }
  }
  return false;
}

export function run(command, args, { env, platform }) {
  const result = spawnSync(command, args, {
    env,
    encoding: "utf8",
    shell: platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });
  return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}

function readJson(path) {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (!text.trim()) return {};
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
  return value;
}

function writeFileAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.contextrocket-${process.pid}`;
  writeFileSync(temporary, text, { mode: existsSync(path) ? statSync(path).mode : 0o600 });
  renameSync(temporary, path);
}

// One JSON config file with a map of servers: read the entry, add it when absent.
function jsonConfig(path, key, entry) {
  return {
    path,
    current(name) {
      return readJson(path)[key]?.[name];
    },
    add(name) {
      const config = readJson(path);
      config[key] = { ...(config[key] ?? {}), [name]: entry };
      writeFileAtomic(path, `${JSON.stringify(config, null, 2)}\n`);
    },
  };
}

function codexConfig(path, url) {
  const header = (name) => new RegExp(`^\\[mcp_servers\\.(?:${name}|"${name}")\\]\\s*$`, "m");
  return {
    path,
    current(name) {
      if (!existsSync(path)) return undefined;
      const text = readFileSync(path, "utf8");
      const match = header(name).exec(text);
      if (!match) return undefined;
      const section = text.slice(match.index + match[0].length).split(/^\[/m)[0];
      return { url: /^\s*url\s*=\s*"([^"]*)"/m.exec(section)?.[1] };
    },
    add(name) {
      const text = existsSync(path) ? readFileSync(path, "utf8") : "";
      const separator = text === "" ? "" : text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
      writeFileAtomic(path, `${text}${separator}[mcp_servers.${name}]\nurl = ${JSON.stringify(url)}\n`);
    },
  };
}

function vscodeUserDir(home, env, platform) {
  if (platform === "darwin") return join(home, "Library", "Application Support", "Code", "User");
  if (platform === "win32") return join(env.APPDATA || join(home, "AppData", "Roaming"), "Code", "User");
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "Code", "User");
}

// Every tool this CLI can add to, in the dashboard's order.
export function clients({ name, url, home, env, platform }) {
  const has = (command) => onPath(command, env, platform);
  const codexHome = env.CODEX_HOME || join(home, ".codex");
  const urlConfig = { serverUrl: url };
  return [
    {
      id: "claude_code",
      label: "Claude Code",
      detected: has("claude"),
      config: jsonConfig(join(home, ".claude.json"), "mcpServers", { type: "http", url }),
      command: ["claude", ["mcp", "add", "--scope", "user", "--transport", "http", name, url]],
    },
    {
      id: "codex",
      label: "Codex",
      detected: has("codex") || existsSync(codexHome),
      // `codex mcp add` starts the OAuth sign-in and waits for it, so write the config.
      config: codexConfig(join(codexHome, "config.toml"), url),
      next: `codex mcp login ${name}`,
    },
    {
      id: "gemini_cli",
      label: "Gemini CLI",
      detected: has("gemini"),
      config: jsonConfig(join(home, ".gemini", "settings.json"), "mcpServers", { url, type: "http" }),
      command: ["gemini", ["mcp", "add", "--scope", "user", "--transport", "http", name, url]],
    },
    {
      id: "cursor",
      label: "Cursor",
      detected: has("cursor") || existsSync(join(home, ".cursor")),
      config: jsonConfig(join(home, ".cursor", "mcp.json"), "mcpServers", { url }),
    },
    {
      id: "vscode",
      label: "VS Code",
      detected: has("code"),
      config: jsonConfig(join(vscodeUserDir(home, env, platform), "mcp.json"), "servers", { type: "http", url }),
      command: ["code", ["--add-mcp", JSON.stringify({ name, type: "http", url })]],
    },
    {
      id: "windsurf",
      label: "Windsurf",
      detected: existsSync(join(home, ".codeium", "windsurf")),
      config: jsonConfig(join(home, ".codeium", "windsurf", "mcp_config.json"), "mcpServers", urlConfig),
    },
    {
      id: "antigravity",
      label: "Antigravity",
      detected: existsSync(join(home, ".gemini", "antigravity")),
      config: jsonConfig(join(home, ".gemini", "antigravity", "mcp_config.json"), "mcpServers", urlConfig),
    },
  ];
}

const entryUrl = (entry) => entry?.url ?? entry?.serverUrl ?? entry?.httpUrl;

// Add the server to one tool. Returns { status, detail } where status is
// "added", "present", "conflict", "failed" or "planned" (dry run).
export function addTo(client, { name, url, env, platform, dryRun, runner = run }) {
  let existing;
  try {
    existing = client.config.current(name);
  } catch {
    return { status: "failed", detail: `Can't read ${client.config.path}. Add the MCP URL there by hand.` };
  }
  if (existing) {
    const current = entryUrl(existing);
    return current === url || current === undefined
      ? { status: "present" }
      : { status: "conflict", detail: `"${name}" already points to ${current}` };
  }
  if (dryRun) return { status: "planned", detail: client.command ? client.command.flat().join(" ") : client.config.path };
  try {
    if (client.command) {
      const [command, args] = client.command;
      const result = runner(command, args, { env, platform });
      if (!result.ok) return { status: "failed", detail: result.output.split("\n").at(-1) || `${command} failed` };
    } else {
      client.config.add(name);
    }
  } catch (error) {
    return { status: "failed", detail: error.message };
  }
  return { status: "added", detail: client.next ? `Sign in: ${client.next}` : undefined };
}
