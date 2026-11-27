// Prove the built packages load on the oldest Node in `engines`. Tests and
// builds need a newer Node; consumers only need this to pass.
import { execFileSync } from "node:child_process";

const sdk = await import("../packages/sdk/dist/index.js");
if (Object.keys(sdk).length === 0) throw new Error("@contextrocket/sdk exports nothing");

const help = execFileSync(
  process.execPath,
  ["packages/site-publisher/dist/cli.js", "--help"],
  { encoding: "utf8" },
);
if (!help.includes("ContextRocket")) throw new Error("site-publisher --help failed");

const mcp = execFileSync(
  process.execPath,
  ["packages/cli/bin/contextrocket.js", "mcp", "kleos", "--print"],
  { encoding: "utf8" },
);
if (!mcp.includes("/company/kleos/mcp")) throw new Error("contextrocket mcp failed");

console.log(`runtime smoke passed on Node ${process.versions.node}`);
