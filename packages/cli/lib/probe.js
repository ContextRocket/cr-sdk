import { setTimeout as sleep } from "node:timers/promises";
import { ProbeConnectionError, ProbeToolError, probeMcpClient } from "./probe-mcp.js";
import { probeOutput } from "./probe-render.js";

export const PROBE_USAGE = `  npx contextrocket probe <host|url> [--locale <en|es|de>] [--no-color]
  npx contextrocket probe --web [host|url] [--locale <en|es|de>]
  npx contextrocket probe --demo[=reconnect] [--no-color]`;
const HELP = `Read a public website and get a cited Probe report.

Usage:
${PROBE_USAGE}

Options:
  --locale    Request the report in English, Spanish or German.
  --no-color  Use plain output.
  --web       Print the link to run the Probe in your browser.
  --demo      Show a sample Probe over local MCP. No live site is read.
  --demo=reconnect  Show the same Probe recovering after an interruption.
`;
const READ_WAIT_SECONDS = 25;
const MAX_READ_RETRIES = 2;

function probeArgs(argv) {
  let target;
  let demo;
  let locale;
  let plain = false;
  let web = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg === "--no-color") {
      plain = true;
    } else if (arg === "--web") {
      web = true;
    } else if (arg === "--demo" || arg === "--demo=reconnect") {
      if (demo) throw new Error("Choose one demo mode.");
      demo = arg === "--demo" ? "complete" : "reconnect";
    } else if (arg === "--locale") {
      locale = argv[++index];
      if (!["en", "es", "de"].includes(locale)) throw new Error("Use --locale en, es or de.");
    } else if (arg.startsWith("-")) {
      throw new Error("Check the Probe arguments.");
    } else {
      if (target) throw new Error("Provide one website URL.");
      target = arg;
    }
  }
  if (demo) {
    if (web || target || locale) throw new Error("Use the demo without --web, a website or report language.");
    return { demo, plain };
  }
  if (!target && web) return { web, locale };
  if (!target) throw new Error("Provide one website URL.");
  target = target.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(target);
  let url;
  try {
    url = new URL(hasScheme ? target : `https://${target}`);
  } catch {
    // Surface the same message for malformed and unsupported URLs.
  }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
    (!hasScheme && (/^[\\/]/u.test(target) || !url.hostname.includes(".")))) {
    throw new Error("Use a public website host or an HTTP or HTTPS URL without credentials.");
  }
  return { url: url.href, locale, plain, web };
}

async function readProbe(client, receipt, output) {
  for (let attempts = 0; ; attempts += 1) {
    try {
      return await client.callTool("get_website_probe", { receipt, wait_seconds: READ_WAIT_SECONDS }, output.notification);
    } catch (error) {
      if (!(error instanceof ProbeConnectionError) || attempts >= MAX_READ_RETRIES) throw error;
      output.retry();
      await sleep(500 * (attempts + 1));
    }
  }
}

export async function runProbe(argv, { io, env = {}, fetch = globalThis.fetch }) {
  let options;
  try {
    options = probeArgs(argv);
  } catch (error) {
    io.stderr.write(`${error.message}\n\n${HELP}`);
    return 1;
  }
  if (options.help) {
    io.stdout.write(HELP);
    return 0;
  }

  if (options.web) {
    const path = options.locale ? `/${options.locale}/probe` : "/probe";
    const link = new URL(path, "https://app.contextrocket.com");
    if (options.url) link.searchParams.set("url", options.url);
    io.stdout.write(`${link.href}\n`);
    return 0;
  }

  const output = probeOutput(io, options.plain || env.NO_COLOR !== undefined || !io.stdout.isTTY || !io.stderr.isTTY);
  let demo;
  try {
    if (options.demo) {
      io.stderr.write("Offline demo. Showing sample data.\n");
      const { openProbeDemo } = await import("./probe-demo.js");
      demo = await openProbeDemo(options.demo);
    }
    const client = probeMcpClient(demo?.fetch ?? fetch, options.locale);
    const args = { url: demo?.url ?? options.url };
    if (options.locale) args.locale = options.locale;
    output.launch(args.url);
    await client.connect();
    let result;
    try {
      result = await client.callTool("start_website_probe", args, output.notification);
    } catch (error) {
      if (error instanceof ProbeConnectionError) throw new Error("The Probe launch could not be confirmed.");
      throw error;
    }
    const receipt = result.receipt;
    while (true) {
      output.progress(result.progress);
      if (result.terminal) {
        if (result.status === "unavailable") throw new Error("The Probe report is unavailable.");
        if (!result.report || typeof result.report !== "object" || Array.isArray(result.report)) {
          throw new Error("ContextRocket did not return a Probe report.");
        }
        output.report(result.report, result.status);
        return 0;
      }

      const readStarted = performance.now();
      result = await readProbe(client, receipt, output);
      if (result.receipt !== receipt) throw new Error("ContextRocket returned a different Probe receipt.");
      // Keep immediately resolved reads from becoming a tight request loop.
      if (!result.terminal) {
        const delay = 1000 - (performance.now() - readStarted);
        if (delay > 0) await sleep(delay);
      }
    }
  } catch (error) {
    output.error(error.message, error instanceof ProbeToolError ? error.details : undefined);
    return 1;
  } finally {
    await demo?.close();
  }
}
