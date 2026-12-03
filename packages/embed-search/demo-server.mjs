#!/usr/bin/env node
/** Local fixture server for visual browser review; never calls the product API. */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2]) || 3107;
const pages = new Map([
  ["/page/search", { title: "Search", snippet: "Find information on this site." }],
  ["/page/about", { title: "About", snippet: "Learn about our work and services." }],
]);

const server = createServer(async (request, response) => {
  const path = new URL(request.url || "/", `http://${request.headers.host}`).pathname;
  if (request.method === "GET" && path === "/") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(await readFile(resolve(directory, "demo.html")));
    return;
  }
  if (request.method === "GET" && path === "/search.js") {
    try {
      response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      response.end(await readFile(resolve(directory, "dist/search.js")));
    } catch {
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end("Build the embed-search package first.\n");
    }
    return;
  }
  if (request.method === "GET" && pages.has(path)) {
    const page = pages.get(path);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><title>${page.title}</title><h1>${page.title}</h1><p>${page.snippet}</p></html>`);
    return;
  }
  if (request.method === "POST" && path === "/public/search/suggestions") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    let payload;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "unavailable", suggestions: [] }));
      return;
    }
    if (
      request.headers["x-api-key"] !== "fixture-key" ||
      request.headers.origin !== `http://localhost:${port}` ||
      typeof payload.query !== "string" ||
      payload.query.length > 160
    ) {
      response.writeHead(403, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "unavailable", suggestions: [] }));
      return;
    }
    const query = payload.query.toLowerCase();
    if (query === "unavailable") {
      response.writeHead(503, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "unavailable", suggestions: [] }));
      return;
    }
    if (query.includes("zzzz")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "no_results", suggestions: [] }));
      return;
    }
    const suggestions = [...pages.entries()]
      .slice(0, 2)
      .map(([url, page]) => ({ url, ...page }));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "ready", suggestions }));
    return;
  }
  response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  response.end("Not found.\n");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Website search fixture: http://localhost:${port}/`);
});
