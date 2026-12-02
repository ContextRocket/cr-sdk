import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { main, serverUrl, setup } from "../bin/contextrocket.js";

const KLEOS = "https://api.contextrocket.com/company/kleos/mcp";

function machine({ tools = [] } = {}) {
  const home = mkdtempSync(join(tmpdir(), "contextrocket-cli-"));
  const bin = join(home, "bin");
  mkdirSync(bin);
  for (const tool of tools) writeFileSync(join(bin, tool), "", { mode: 0o755 });
  const calls = [];
  const out = [];
  const stdout = new PassThrough();
  stdout.on("data", (chunk) => out.push(String(chunk)));
  const context = {
    home,
    env: { PATH: bin },
    platform: "linux",
    fetch: async (url) => url.endsWith("/kleos/mcp")
      ? Response.json({ resource: KLEOS })
      : new Response(null, { status: 404 }),
    io: { stdin: Object.assign(new PassThrough(), { isTTY: false }), stdout, stderr: stdout },
    runner: (command, args) => {
      calls.push([command, ...args]);
      return { ok: true, output: "" };
    },
  };
  return { home, calls, context, output: () => out.join("") };
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

// The dashboard's Connect via MCP dialog builds these exact strings
// (install_targets.py); a drift sends users to a different server name or scope.
test("a handle yields the dashboard's commands for that Organization", () => {
  const result = setup(serverUrl("kleos"));
  assert.equal(result.url, KLEOS);
  assert.deepEqual(result.commands, {
    "Claude Code": `claude mcp add --scope user --transport http kleos '${KLEOS}'`,
    Codex: `codex mcp add kleos --url '${KLEOS}'`,
    "Gemini CLI": `gemini mcp add --scope user --transport http kleos '${KLEOS}'`,
  });
});

test("the platform Probe and the ContextRocket Organization use different connection names", () => {
  assert.equal(setup(serverUrl("https://api.contextrocket.com/mcp")).name, "contextrocket-probe");
  assert.equal(setup(serverUrl("contextrocket")).name, "contextrocket");
});

test("a Personal Brand handle and a pasted URL resolve to the same server", () => {
  const url = serverUrl("mark", { person: true });
  assert.equal(url, "https://api.contextrocket.com/person/mark/mcp");
  assert.equal(setup(serverUrl(url)).name, "mark");
  assert.equal(serverUrl(`${url}/`), url);
});

test("anything but a handle or an https MCP URL is refused", () => {
  for (const target of [
    "../etc",
    "http://example.com/company/x/mcp",
    "https://example.com/",
    "https://user:password@example.com/mcp",
    "https://example.com/mcp?token=sample",
    "https://example.com/mcp#fragment",
  ]) {
    assert.throws(() => serverUrl(target));
  }
});

test("install adds to each tool found and keeps every existing server", async () => {
  const { home, calls, context } = machine({ tools: ["claude", "code"] });
  mkdirSync(join(home, ".cursor"));
  writeFileSync(join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { other: { url: "https://o.example/mcp" } } }));
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex", "config.toml"), 'model = "o3"\n');
  mkdirSync(join(home, ".codeium", "windsurf"), { recursive: true });

  assert.equal(await main(["mcp", "kleos", "--yes"], context), 0);

  assert.deepEqual(calls, [
    ["claude", "mcp", "add", "--scope", "user", "--transport", "http", "kleos", KLEOS],
    ["code", "--add-mcp", JSON.stringify({ name: "kleos", type: "http", url: KLEOS })],
  ]);
  assert.deepEqual(readJson(join(home, ".cursor", "mcp.json")).mcpServers, {
    other: { url: "https://o.example/mcp" },
    kleos: { url: KLEOS },
  });
  assert.equal(
    readFileSync(join(home, ".codex", "config.toml"), "utf8"),
    `model = "o3"\n\n[mcp_servers.kleos]\nurl = "${KLEOS}"\n`,
  );
  assert.deepEqual(readJson(join(home, ".codeium", "windsurf", "mcp_config.json")), {
    mcpServers: { kleos: { serverUrl: KLEOS } },
  });
});

test("a second install changes nothing", async () => {
  const { home, context, output } = machine();
  mkdirSync(join(home, ".cursor"));
  mkdirSync(join(home, ".codex"));
  await main(["mcp", "kleos", "--yes"], context);
  const before = readFileSync(join(home, ".codex", "config.toml"), "utf8");

  assert.equal(await main(["mcp", "kleos", "--yes"], context), 0);
  assert.equal(readFileSync(join(home, ".codex", "config.toml"), "utf8"), before);
  assert.match(output(), /Cursor\s+already added/);
});

test("a server of the same name at another URL is never overwritten", async () => {
  const { home, context, output } = machine();
  mkdirSync(join(home, ".cursor"));
  const path = join(home, ".cursor", "mcp.json");
  writeFileSync(path, JSON.stringify({ mcpServers: { kleos: { url: "https://other.example/mcp" } } }));
  mkdirSync(join(home, ".codeium", "windsurf"), { recursive: true });
  writeFileSync(join(home, ".codeium", "windsurf", "mcp_config.json"), "{ not json");

  assert.equal(await main(["mcp", "kleos", "--yes"], context), 1);
  assert.equal(readJson(path).mcpServers.kleos.url, "https://other.example/mcp");
  assert.equal(readFileSync(join(home, ".codeium", "windsurf", "mcp_config.json"), "utf8"), "{ not json");
  assert.match(output(), /Cursor\s+skipped/);
  assert.match(output(), /Windsurf\s+failed/);
});

test("a handle with no server changes nothing", async () => {
  const { home, calls, context, output } = machine({ tools: ["claude"] });
  mkdirSync(join(home, ".cursor"));

  assert.equal(await main(["mcp", "kleso", "--yes"], context), 1);
  assert.deepEqual(calls, []);
  assert.throws(() => readFileSync(join(home, ".cursor", "mcp.json")));
  assert.match(output(), /No ContextRocket MCP server/);
});

test("install leaves client configuration untouched when discovery identifies another Organization", async () => {
  const { home, calls, context, output } = machine({ tools: ["claude"] });
  mkdirSync(join(home, ".cursor"));
  context.fetch = async () => Response.json({ resource: serverUrl("contextrocket") });

  assert.equal(await main(["mcp", "kleos", "--yes"], context), 1);
  assert.deepEqual(calls, []);
  assert.throws(() => readFileSync(join(home, ".cursor", "mcp.json")));
  assert.match(output(), /different MCP URL/);
});

test("without a terminal or --yes, nothing changes", async () => {
  const { home, calls, context, output } = machine({ tools: ["claude"] });
  mkdirSync(join(home, ".cursor"));

  assert.equal(await main(["mcp", "kleos"], context), 0);
  assert.deepEqual(calls, []);
  assert.throws(() => readFileSync(join(home, ".cursor", "mcp.json")));
  assert.match(output(), /--yes/);
});
