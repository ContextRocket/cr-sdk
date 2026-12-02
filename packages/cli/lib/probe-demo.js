import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { PROBE_ENDPOINT, PROTOCOL_VERSION } from "./probe-mcp.js";
const SITE = "https://example.test/";
const SERVICES = new URL("services", SITE).href;
const CONTACT = new URL("contact", SITE).href;
const RECEIPT = `pbr_${"A".repeat(43)}`;

const REPORT = {
  display_name: "Example Workshop (sample)",
  source_url: SITE,
  pages_read: 3,
  pages_target: 3,
  coverage: "sampled",
  buyer_basics: {
    present: 2,
    applicable: 3,
    facets: [
      { facet: "services", state: "present" },
      { facet: "contact", state: "present" },
      { facet: "pricing", state: "not_in_sample" },
    ],
  },
  facts: [
    { field: "service", value: "Bicycle repairs", quote: "We repair commuter and cargo bikes.", url: SERVICES },
    { field: "booking", value: "Book by email", quote: "Email us to book a repair.", url: CONTACT },
  ],
  buyer_questions: [
    { question: "Can I book a cargo bike repair?", status: "confirmed", answerability: "direct", citations: [SERVICES, CONTACT] },
    { question: "How much does a repair cost?", status: "not_in_sample", answerability: "unanswered", citations: [SERVICES] },
  ],
  site_issues: [{ code: "missing_meta_description", affected: 1, total: 3, unit: "pages", citations: [CONTACT] }],
  citations: [SITE, SERVICES, CONTACT],
};

function writeEvent(response, message) {
  response.write(`data: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`);
}

function writeProgress(response, progressToken, progress, message) {
  if (progressToken === undefined) return;
  writeEvent(response, {
    method: "notifications/progress",
    params: { progressToken, progress, total: 100, message },
  });
}

function writeResult(response, id, result) {
  writeEvent(response, {
    id,
    result: { content: [], structuredContent: { receipt: RECEIPT, ...result } },
  });
  response.end();
}

export async function openProbeDemo(scenario) {
  if (scenario !== "complete" && scenario !== "reconnect") throw new Error("Unknown Probe demo scenario.");

  const lifetime = new AbortController();
  const pause = () => sleep(300, undefined, { signal: lifetime.signal });
  let started = false;
  let interrupted = false;

  async function handle(request, response) {
    if (request.method !== "POST" || request.url !== "/mcp") {
      response.writeHead(404).end();
      return;
    }

    response.setHeader("connection", "close");
    let body = "";
    for await (const chunk of request) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (method === "initialize") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "contextrocket-probe-demo", version: "1.0.0" },
        },
      }));
      return;
    }
    if (method === "notifications/initialized") {
      response.writeHead(202).end();
      return;
    }

    const start = params?.name === "start_website_probe" && params.arguments?.url === SITE && !started;
    const read = params?.name === "get_website_probe" && started && params.arguments?.receipt === RECEIPT;
    if (method !== "tools/call" || (!start && !read)) {
      response.writeHead(400).end();
      return;
    }

    response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    if (start) {
      started = true;
      writeResult(response, id, {
        status: "pending",
        terminal: false,
        progress: { stage: "checking_site", percent: 5 },
      });
      return;
    }

    const progressToken = params._meta?.progressToken;
    if (!interrupted) {
      await pause();
      writeProgress(response, progressToken, 25, "Reading sample pages · 1/3");
      await pause();
      writeProgress(response, progressToken, 55, "Reading sample pages · 2/3");
      if (scenario === "reconnect") {
        interrupted = true;
        response.end();
        return;
      }
    }
    await pause();
    writeProgress(response, progressToken, 80, "Reading sample pages · 3/3");
    await pause();
    writeProgress(response, progressToken, 95, "Preparing sample report");
    await pause();
    writeResult(response, id, {
      status: "ready",
      terminal: true,
      progress: { stage: "preparing_report", percent: 100, pages_read: 3, pages_target: 3 },
      report: REPORT,
    });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (response.headersSent || lifetime.signal.aborted) {
        response.destroy();
        return;
      }
      response.writeHead(400).end();
    });
  });
  let closing;
  const close = () => {
    if (!closing) {
      lifetime.abort();
      closing = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
    }
    return closing;
  };

  try {
    const listening = once(server, "listening");
    server.listen(0, "127.0.0.1");
    await listening;
    const endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
    return {
      url: SITE,
      fetch(url, init) {
        if (url !== PROBE_ENDPOINT) throw new Error("Unexpected Probe demo destination.");
        return globalThis.fetch(endpoint, init);
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
