import assert from "node:assert/strict";
import test from "node:test";
import { main, serverUrl, setup } from "../bin/contextrocket.js";

// The dashboard's Connect via MCP dialog builds these exact strings
// (install_targets.py); a drift here sends users to a different server name.
test("a handle yields the dashboard's commands for that Organization", () => {
  const result = setup(serverUrl("kleos"));
  assert.equal(result.url, "https://api.contextrocket.com/company/kleos/mcp");
  assert.equal(
    result.commands["Claude Code"],
    "claude mcp add --scope user --transport http kleos 'https://api.contextrocket.com/company/kleos/mcp'",
  );
  assert.equal(
    result.commands.Codex,
    "codex mcp add kleos --url 'https://api.contextrocket.com/company/kleos/mcp'",
  );
});

test("a Personal Brand handle and a pasted URL resolve to the same server", () => {
  const url = serverUrl("mark", { person: true });
  assert.equal(url, "https://api.contextrocket.com/person/mark/mcp");
  assert.equal(setup(serverUrl(url)).name, "mark");
});

test("anything else is refused with usage", () => {
  assert.equal(main(["mcp", "../etc"]).code, 1);
  assert.equal(main([]).code, 0);
});
