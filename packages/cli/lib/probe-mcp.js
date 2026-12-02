import { createRequire } from "node:module";
import { EventSourceParserStream } from "eventsource-parser/stream";

const { version } = createRequire(import.meta.url)("../package.json");
export const PROBE_ENDPOINT = "https://api.contextrocket.com/mcp";
export const PROTOCOL_VERSION = "2025-11-25";
const REQUEST_TIMEOUT_MS = 40_000;

export class ProbeConnectionError extends Error {}

export class ProbeToolError extends Error {
  constructor(details) {
    super("ContextRocket could not complete the Probe request.");
    this.details = details;
  }
}

async function readReply(response, id, onProgress) {
  function match(message) {
    if (message?.jsonrpc !== "2.0") return false;
    if (message.method === "notifications/progress" && message.params?.progressToken === id) {
      onProgress?.(message.params);
    }
    return message.id === id && (Object.hasOwn(message, "result") || Object.hasOwn(message, "error"));
  }

  const mediaType = response.headers.get("content-type")?.split(";", 1)[0].trim();
  if (mediaType === "application/json") {
    let reply;
    try {
      reply = await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw new ProbeConnectionError("The connection ended before the reply arrived.");
    }
    if (match(reply)) return reply;
    throw new Error("ContextRocket sent an invalid MCP reply.");
  }
  if (mediaType !== "text/event-stream" || !response.body) {
    await response.body?.cancel();
    throw new Error("ContextRocket sent an unexpected MCP response.");
  }

  const reader = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();
  try {
    while (true) {
      let event;
      try {
        event = await reader.read();
      } catch {
        throw new ProbeConnectionError("The connection ended before the reply arrived.");
      }
      if (event.done) throw new ProbeConnectionError("The stream ended before the MCP reply arrived.");
      if (event.value.event && event.value.event !== "message") continue;
      let message;
      try {
        message = JSON.parse(event.value.data);
      } catch {
        throw new Error("ContextRocket sent an invalid MCP event.");
      }
      if (match(message)) return message;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function probeMcpClient(fetchImpl, locale) {
  // The platform's MCP endpoint is stateless. The Probe receipt carries the
  // read identity independently of any one HTTP request or stream.
  let id = 0;
  let protocol;
  async function send(method, params, onProgress) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    if (protocol) headers["mcp-protocol-version"] = protocol;
    if (locale) headers["accept-language"] = locale;
    const message = { jsonrpc: "2.0", method };
    if (!method.startsWith("notifications/")) message.id = ++id;
    if (params) message.params = onProgress ? { ...params, _meta: { progressToken: message.id } } : params;
    let response;
    try {
      response = await fetchImpl(PROBE_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify(message),
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ProbeConnectionError("Can't connect to ContextRocket.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      const reason = `ContextRocket answered HTTP ${response.status}.`;
      if ([408, 500, 502, 503, 504].includes(response.status)) throw new ProbeConnectionError(reason);
      throw new Error(reason);
    }
    if (message.id === undefined) {
      await response.body?.cancel();
      return;
    }
    const reply = await readReply(response, message.id, onProgress);
    if (reply.error) throw new Error("ContextRocket could not complete the MCP request.");
    return reply.result;
  }

  return {
    async connect() {
      const result = await send("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "contextrocket", version },
      });
      if (![PROTOCOL_VERSION, "2025-06-18"].includes(result?.protocolVersion)) {
        throw new Error("ContextRocket did not negotiate a supported MCP version.");
      }
      protocol = result.protocolVersion;
      await send("notifications/initialized");
    },
    async callTool(name, args, onProgress) {
      const result = await send("tools/call", { name, arguments: args }, onProgress);
      const data = result?.structuredContent;
      if (result?.isError) throw new ProbeToolError(data);
      if (!data || !["pending", "partial", "ready", "unavailable"].includes(data.status) ||
        typeof data.terminal !== "boolean" || typeof data.receipt !== "string" || !data.receipt) {
        throw new Error("ContextRocket sent an invalid Probe result.");
      }
      return data;
    },
  };
}
