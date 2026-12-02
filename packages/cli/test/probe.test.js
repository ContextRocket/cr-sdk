import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { main } from "../bin/contextrocket.js";

const ENDPOINT = "https://api.contextrocket.com/mcp";
const SITE = "https://example.com/";
const SOURCE = "https://example.com/services";
const RECEIPT = "private-probe-receipt";

function terminal(onUpdate = () => {}) {
  const output = { stdout: "", stderr: "" };
  const writer = (stream) => ({
    write(chunk) {
      output[stream] += chunk;
      if (stream === "stderr") onUpdate(chunk);
    },
  });
  return { output, io: { stdout: writer("stdout"), stderr: writer("stderr") } };
}

function reply(id, status, extra) {
  return {
    jsonrpc: "2.0",
    id,
    result: { content: [], structuredContent: { receipt: RECEIPT, status, ...extra } },
  };
}

function event(message) {
  return `event: message\r\ndata: ${JSON.stringify(message)}\r\n\r\n`;
}

function progress(progressToken, message, progress = 60) {
  return { jsonrpc: "2.0", method: "notifications/progress", params: { progressToken, progress, total: 100, message } };
}

test("streams server checkpoints, resumes a dropped read and prints the final cited report", { timeout: 8000 }, async (t) => {
  const requests = [];
  let checkpointSeen;
  const checkpoint = new Promise((resolve) => { checkpointSeen = resolve; });
  const { output, io } = terminal((line) => {
    if (line.includes("Reading pages · 2/5")) checkpointSeen(output.stdout);
  });
  let releaseReport;
  const reportAllowed = new Promise((resolve) => { releaseReport = resolve; });
  let reads = 0;
  const server = createServer(async (req, res) => {
    let buff = "";
    for await (const part of req) buff += part;
    const message = JSON.parse(buff);
    const { method, id, params } = message;
    requests.push({ headers: req.headers, message });
    if (method === "initialize") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-11-25", capabilities: {} } }));
      return;
    }
    if (method === "notifications/initialized") {
      res.writeHead(202).end();
      return;
    }

    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    if (params.name === "start_website_probe") {
      res.end(event(reply(id, "pending", { terminal: false, progress: { stage: "checking_site", percent: 0 } })));
      return;
    }

    reads += 1;
    const token = params._meta.progressToken;
    if (reads === 1) {
      res.write(event(progress(token + 1, "Other request")));
      const update = event(progress(token, "\u001b[31mReading pages · 2/5\u001b[0m"));
      res.write(update.slice(0, 29));
      res.write(update.slice(29));
      await reportAllowed;
      res.destroy();
      return;
    }
    if (reads === 2) {
      res.write(event(progress(token, "Reading pages · 1/5", 40)));
      res.write(event(progress(token, "Reading pages · 2/5")));
      res.write(event(progress(token, "Reading pages · 3/5", 61)));
      res.end(event(reply(id, "partial", {
        terminal: false,
        progress: { stage: "preparing_report", percent: 74, pages_read: 3, pages_target: 5, pages_discovered: 12 },
        report: { display_name: "Interim name" },
      })));
      return;
    }

    res.end(event(reply(id, "partial", {
      terminal: true,
      progress: { stage: "preparing_report", percent: 74, pages_read: 4, pages_target: 5, pages_discovered: 12 },
      report: {
        display_name: "Example Corp",
        source_url: SITE,
        buyer_basics: {
          present: 2,
          applicable: 4,
          facets: [
            { facet: "services", state: "present" },
            { facet: "contact", state: "present" },
            { facet: "pricing", state: "not_in_sample" },
            { facet: "location", state: "not_in_sample" },
          ],
        },
        pages_read: 4,
        pages_target: 5,
        coverage: "limited",
        facts: [{ field: "service", value: "Training\u0007", url: SOURCE }],
        buyer_questions: [{ question: "Can I book a class?", status: "confirmed", answerability: "direct", citations: [SOURCE] }],
        site_issues: [{ code: "missing_schedule", affected: 1, total: 2, unit: "pages", citations: [SOURCE] }],
        citations: [SOURCE, "javascript:alert(1)"],
      },
    })));
  });
  t.after(() => {
    releaseReport();
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const fetch = (url, init) => {
    assert.equal(url, ENDPOINT);
    assert.equal(init.redirect, "error");
    return globalThis.fetch(`http://127.0.0.1:${server.address().port}/mcp`, init);
  };

  const run = main(["probe", "example.com", "--locale", "de"], { fetch, io });
  const firstOutput = await Promise.race([checkpoint, run.then(() => "Probe already ended")]);
  assert.equal(firstOutput, "");
  releaseReport();
  assert.equal(await run, 0);

  const calls = requests.filter(({ message }) => message.method === "tools/call");
  assert.deepEqual(calls.map(({ message }) => message.params.name), [
    "start_website_probe", "get_website_probe", "get_website_probe", "get_website_probe",
  ]);
  assert.deepEqual(calls[0].message.params.arguments, { url: SITE, locale: "de" });
  for (const { message, headers } of calls) {
    assert.equal(headers["mcp-protocol-version"], "2025-11-25");
    assert.equal(headers["accept-language"], "de");
    assert.equal(headers.authorization, undefined);
    assert.equal(message.params._meta.progressToken, message.id);
  }
  for (const { message } of calls.slice(1)) {
    assert.deepEqual(message.params.arguments, { receipt: RECEIPT, wait_seconds: 25 });
  }
  assert.notEqual(calls[1].message.id, calls[2].message.id);

  assert.match(output.stderr, /checking site · 0%[\s\S]*Reading pages · 2\/5 · 60%/);
  assert.doesNotMatch(output.stderr, /Reading pages · 1\/5/);
  assert.equal(output.stderr.match(/Reading pages · 2\/5/g)?.length, 1);
  assert.match(output.stderr, /Reading pages · 3\/5 · 61%/);
  assert.match(output.stderr, /Connection interrupted\. Resuming the same Probe\./);
  assert.match(output.stderr, /preparing report · 74% · 3\/5 pages read · 12 pages discovered/);
  assert.match(output.stderr, /preparing report · 74% · 4\/5 pages read · 12 pages discovered/);
  assert.doesNotMatch(output.stderr, /Other request|\u001b/);
  assert.match(output.stdout, /Partial Probe report · Example Corp/);
  assert.match(output.stdout, /4\/5 pages read · limited/);
  assert.match(output.stdout, /Buyer basics · 2\/4 found/);
  assert.match(output.stdout, /Company Brain evidence\n  service — Training \[1\]/);
  assert.match(output.stdout, /Can I book a class\? · confirmed · direct \[1\]/);
  assert.match(output.stdout, /missing schedule · 1\/2 pages \[1\]/);
  assert.match(output.stdout, /\[1\] https:\/\/example\.com\/services/);
  assert.doesNotMatch(output.stdout, /Interim name|javascript:|\u0007|🚀|🧠|🦞/);
  assert.doesNotMatch(output.stdout + output.stderr, new RegExp(RECEIPT));
});

test("the web option prints the Probe link without starting a terminal Probe", async () => {
  const target = "https://example.com/services?category=a&year=2026";
  let liveCalls = 0;
  const fetch = () => {
    liveCalls += 1;
    throw new Error("Printing the browser link must not start a terminal Probe.");
  };
  const localized = terminal();
  assert.equal(await main(["probe", target, "--web", "--locale", "de"], { fetch, io: localized.io }), 0);
  const link = new URL(localized.output.stdout.trim());
  assert.equal(link.origin, "https://app.contextrocket.com");
  assert.equal(link.pathname, "/de/probe");
  assert.equal(link.searchParams.get("url"), target);
  assert.equal(localized.output.stderr, "");

  const blank = terminal();
  assert.equal(await main(["probe", "--web"], { fetch, io: blank.io }), 0);
  assert.equal(blank.output.stdout, "https://app.contextrocket.com/probe\n");
  assert.equal(liveCalls, 0);
});

test("the offline demo recovers from an interrupted MCP stream without contacting the live endpoint", { timeout: 8000 }, async () => {
  const { output, io } = terminal((line) => {
    if (line.includes("Resuming the same Probe")) assert.equal(output.stdout, "");
  });
  let liveCalls = 0;
  const fetch = () => {
    liveCalls += 1;
    throw new Error("The offline demo tried the live transport.");
  };

  assert.equal(await main(["probe", "--demo=reconnect"], { fetch, io }), 0);
  assert.equal(liveCalls, 0);
  assert.match(output.stderr, /Offline demo[\s\S]*Reading sample pages · 2\/3[\s\S]*Resuming the same Probe[\s\S]*Reading sample pages · 3\/3/);
  assert.match(output.stdout, /Probe report · Example Workshop \(sample\)/);
  assert.match(output.stdout, /service — Bicycle repairs \[1\]/);
  assert.match(output.stdout, /\[1\] https:\/\/example\.test\/services/);
});

test("an interrupted launch never retries start or calls get without a receipt", async () => {
  const calls = [];
  const { output, io } = terminal();
  const fetch = async (url, { body }) => {
    assert.equal(url, ENDPOINT);
    const { method, id, params } = JSON.parse(body);
    calls.push(params?.name ?? method);
    if (method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-11-25" } }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    return new Response(": stream ended\n\n", { headers: { "content-type": "text/event-stream" } });
  };
  assert.equal(await main(["probe", SITE, "--no-color"], { fetch, io }), 1);
  assert.deepEqual(calls, ["initialize", "notifications/initialized", "start_website_probe"]);
  assert.match(output.stderr, /The Probe launch could not be confirmed/);
  assert.equal(output.stdout, "");
});
