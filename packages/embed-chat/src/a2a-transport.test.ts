import { chromium } from "playwright";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  collectEmbedA2aSubscribe,
  createInMemoryEmbedWidgetA2aPort,
  type EmbedWidgetA2aFetch,
} from "./a2a-transport";
import { parseAgentResponsePart } from "./agent-response";
import type {
  WidgetConfig,
  WidgetDemoCard,
  WidgetTransportEvent,
} from "./types";

/**
 * Wire contract under test: the current A2A 1.0 contract from the CR backend.
 * Golden frames are ported from
 *   backend/tests/modules/agent/agent/a2a/test_endpoint.py
 * and the projection in
 *   backend/app/modules/agent/a2a/current_contract.py
 * (SendStreamingMessage, ROLE_USER, typeless one-of parts, statusUpdate /
 * artifactUpdate envelopes, TASK_STATE_* states, A2A-Version header).
 */

const LIVE_CONFIG: WidgetConfig = {
  mode: "live",
  apiBaseUrl: "https://api.example.com",
  apiKey: "key-1",
  handle: "acme",
};

const SUBMITTED_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    statusUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      status: { state: "TASK_STATE_SUBMITTED" },
      metadata: { thread_id: "thread-1" },
    },
  },
};

const WORKING_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    statusUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      status: { state: "TASK_STATE_WORKING" },
      metadata: { thread_id: "thread-1" },
    },
  },
};

const ARTIFACT_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    artifactUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      append: false,
      lastChunk: false,
      artifact: {
        artifactId: "task-1:artifact:0",
        parts: [{ text: "Hello, " }],
        metadata: { index: 0 },
      },
      metadata: { thread_id: "thread-1" },
    },
  },
};

const FINAL_ARTIFACT_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    artifactUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      append: true,
      lastChunk: true,
      artifact: {
        artifactId: "task-1:artifact:0",
        parts: [{ text: "world!" }],
        metadata: { index: 0 },
      },
      metadata: { thread_id: "thread-1" },
    },
  },
};

const JSON_RENDER_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    artifactUpdate: {
      taskId: "task-1",
      append: false,
      lastChunk: false,
      artifact: {
        parts: [
          {
            data: {
              component: "agent_ui",
              spec: {
                root: "response",
                elements: {
                  response: { type: "Response", props: {}, children: ["progress"] },
                  progress: { type: "Progress", props: { stage: "Searching", completed: 1, total: 2 }, children: [] },
                },
              },
            },
            metadata: { "cr.catalog": "contextrocket.agent.response.v2", "cr.component": "agent_ui" },
          },
        ],
      },
    },
  },
};

const COMPLETED_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    statusUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      status: {
        state: "TASK_STATE_COMPLETED",
        message: {
          role: "ROLE_AGENT",
          parts: [{ text: "Hello, world!" }],
        },
      },
      metadata: { thread_id: "thread-1" },
    },
  },
};

const FAILED_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    statusUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      status: { state: "TASK_STATE_FAILED" },
      metadata: {},
    },
  },
};

const INPUT_REQUIRED_FRAME = {
  jsonrpc: "2.0",
  id: "embed-1",
  result: {
    statusUpdate: {
      taskId: "task-1",
      contextId: "thread-1",
      status: { state: "TASK_STATE_INPUT_REQUIRED" },
      metadata: { thread_id: "thread-1" },
    },
  },
};

function sseBody(frames: unknown[]): string {
  return frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("");
}

function livePortWithFrames(frames: unknown[]) {
  const body = sseBody(frames);
  return createInMemoryEmbedWidgetA2aPort(
    async () =>
      new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
  );
}

function capturePort(): {
  port: ReturnType<typeof createInMemoryEmbedWidgetA2aPort>;
  captured: { url?: string; init?: RequestInit };
} {
  const captured: { url?: string; init?: RequestInit } = {};
  const handler: EmbedWidgetA2aFetch = async (url, init) => {
    captured.url = String(url);
    captured.init = init;
    return new Response(sseBody([WORKING_FRAME, COMPLETED_FRAME]), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  };
  return { port: createInMemoryEmbedWidgetA2aPort(handler), captured };
}

describe("streamEmbedA2aSubscribe (request)", () => {
  it("POSTs SendStreamingMessage with ROLE_USER, typeless parts, and A2A-Version", async () => {
    const { port, captured } = capturePort();
    await collectEmbedA2aSubscribe(LIVE_CONFIG, { message: "hi" }, port);
    expect(captured.url).toBe("https://api.example.com/company/acme/a2a");
    const headers = new Headers(captured.init?.headers);
    expect(headers.get("a2a-version")).toBe("1.0");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("accept")).toBe("text/event-stream");
    expect(headers.get("x-api-key")).toBe("key-1");

    const body = JSON.parse(String(captured.init?.body));
    expect(body.method).toBe("SendStreamingMessage");
    expect(body.params.message.role).toBe("ROLE_USER");
    expect(body.params.message.parts).toEqual([{ text: "hi" }]);
    expect(body.params.metadata.handle).toBe("acme");
  });

  it("routes person traffic to the typed person endpoint", async () => {
    const { port, captured } = capturePort();
    await collectEmbedA2aSubscribe(
      { ...LIVE_CONFIG, subjectKind: "person" },
      { message: "hi" },
      port,
    );

    expect(captured.url).toBe("https://api.example.com/person/acme/a2a");
  });

  it("carries a UUID threadId as message.contextId", async () => {
    const { port, captured } = capturePort();
    const threadId = "11111111-2222-3333-4444-555555555555";
    await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi", threadId },
      port,
    );
    const body = JSON.parse(String(captured.init?.body));
    expect(body.params.message.contextId).toBe(threadId);
  });
});

describe("streamEmbedA2aSubscribe (current-wire frames)", () => {
  it("maps submitted/working statusUpdates to non-terminal meta events", async () => {
    const port = livePortWithFrames([SUBMITTED_FRAME, WORKING_FRAME]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    const meta = events.filter((e) => e.type === "meta");
    expect(meta).toEqual([
      { type: "meta", state: "submitted", terminal: false },
      { type: "meta", state: "working", terminal: false },
    ]);
  });

  it("extracts text from typeless artifact parts and finishes on completed", async () => {
    const port = livePortWithFrames([
      ARTIFACT_FRAME,
      FINAL_ARTIFACT_FRAME,
      COMPLETED_FRAME,
    ]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    const text = events
      .filter(
        (e): e is Extract<WidgetTransportEvent, { type: "delta" }> =>
          e.type === "delta",
      )
      .map((e) => e.text)
      .join("");
    expect(text).toBe("Hello, world!");
    expect(events.at(-1)).toEqual({
      type: "done",
      taskId: "task-1",
    });
  });

  it("preserves validated JSON Render v2 data parts in the stream", async () => {
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      livePortWithFrames([JSON_RENDER_FRAME]),
    );
    expect(events).toContainEqual(expect.objectContaining({
      type: "meta",
      responseSpec: expect.objectContaining({ root: "response" }),
    }));
  });

  it("maps TASK_STATE_FAILED to an error event", async () => {
    const port = livePortWithFrames([FAILED_FRAME]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    expect(events.at(-1)).toMatchObject({
      type: "error",
      reason: "generic",
      message: expect.any(String),
    });
  });

  it("maps TASK_STATE_INPUT_REQUIRED to a terminal done event", async () => {
    const port = livePortWithFrames([INPUT_REQUIRED_FRAME]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    const meta = events.find((e) => e.type === "meta");
    expect(meta).toMatchObject({ state: "input-required", terminal: true });
    expect(events.at(-1)).toEqual({ type: "done", taskId: "task-1" });
  });

  it("surfaces an honest interrupted error when the stream lacks a terminal event", async () => {
    const port = livePortWithFrames([WORKING_FRAME]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    const finalEvent = events.at(-1);
    expect(finalEvent?.type).toBe("error");
    if (finalEvent?.type !== "error") {
      throw new Error("Expected the stream to end with an error event");
    }
    expect(finalEvent.message).toContain("connection ended");
  });

  it("emits a session event when metadata carries a UUID thread_id", async () => {
    const uuid = "11111111-2222-3333-4444-555555555555";
    const withUuidThread = (frame: typeof WORKING_FRAME) =>
      JSON.parse(JSON.stringify(frame).replaceAll("thread-1", uuid));
    const port = livePortWithFrames([
      withUuidThread(WORKING_FRAME),
      withUuidThread(COMPLETED_FRAME),
    ]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    expect(events).toContainEqual({
      type: "session",
      threadId: uuid,
    });
  });
});

describe("streamEmbedA2aSubscribe (unsupported wire shapes)", () => {
  it("surfaces retired result.type frames as unsupported content", async () => {
    const retiredFrame = {
      jsonrpc: "2.0",
      id: "embed-1",
      result: {
        type: "TaskStatusUpdateEvent",
        id: "task-1",
        status: { state: "working" },
        final: false,
      },
    };
    const port = livePortWithFrames([retiredFrame]);
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    expect(events).toContainEqual({
      type: "unsupported",
      message: "This content is not available in this chat. Please try again.",
    });
    expect(events.some((event) => event.type === "delta")).toBe(false);
  });
});

describe("streamEmbedA2aSubscribe (errors)", () => {
  it("maps a JSON-RPC error envelope to an error event", async () => {
    const port = createInMemoryEmbedWidgetA2aPort(
      async () =>
        new Response(
          sseBody([
            {
              jsonrpc: "2.0",
              id: "embed-1",
              error: { code: -32601, message: "Method not found" },
            },
          ]),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    );
    const events = await collectEmbedA2aSubscribe(
      LIVE_CONFIG,
      { message: "hi" },
      port,
    );
    expect(events).toEqual([
      { type: "error", reason: "generic", message: expect.any(String) },
    ]);
  });
});

describe("streamEmbedA2aSubscribe (demo mode)", () => {
  it("streams the canned demo response without touching the network", async () => {
    const port = createInMemoryEmbedWidgetA2aPort(async () => {
      throw new Error("network must not be used in demo mode");
    });
    const events = await collectEmbedA2aSubscribe(
      { mode: "demo" },
      { message: "hi", threadId: "demo-thread" },
      port,
    );
    const text = events
      .filter(
        (e): e is Extract<WidgetTransportEvent, { type: "delta" }> =>
          e.type === "delta",
      )
      .map((e) => e.text)
      .join("");
    expect(text).toContain("sample content");
    const responseEvent = events.find(
      (event) => event.type === "meta" && event.responseSpec,
    );
    expect(responseEvent?.type).toBe("meta");
    if (responseEvent?.type !== "meta" || !responseEvent.responseSpec) {
      throw new Error("Demo response spec was not emitted");
    }
    const spec = responseEvent.responseSpec;
    expect(parseAgentResponsePart({
      metadata: {
        "cr.catalog": "contextrocket.agent.response.v2",
        "cr.component": "agent_ui",
      },
      data: { component: "agent_ui", spec },
    })).toEqual(spec);
    expect(spec.elements.response.children.map((id) => spec.elements[id].type))
      .toEqual([
        "Progress",
        "Evidence",
        "Question",
        "ProposalBatch",
        "Representation",
      ]);
    expect(events.at(-1)).toEqual({ type: "done", taskId: "demo-task" });
  });

  it("focuses the JSON Render preview on the requested response card", async () => {
    const previews: Array<{
      message: string;
      demoCard: WidgetDemoCard;
      type: WidgetDemoCard;
    }> = [
      { message: "Zeig mir eine Quellenkarte", demoCard: "Evidence", type: "Evidence" },
      { message: "Show a progress card", demoCard: "Progress", type: "Progress" },
      { message: "Ver una tarjeta de pregunta", demoCard: "Question", type: "Question" },
      { message: "Show a proposal card", demoCard: "ProposalBatch", type: "ProposalBatch" },
      { message: "Eine Repräsentationskarte ansehen", demoCard: "Representation", type: "Representation" },
    ];

    for (const preview of previews) {
      const events = await collectEmbedA2aSubscribe(
        { mode: "demo" },
        {
          message: preview.message,
          demoCard: preview.demoCard,
        },
        createInMemoryEmbedWidgetA2aPort(async () => {
          throw new Error("network must not be used in demo mode");
        }),
      );
      const responseEvent = events.find(
        (event) => event.type === "meta" && event.responseSpec,
      );
      expect(responseEvent?.type).toBe("meta");
      if (responseEvent?.type !== "meta" || !responseEvent.responseSpec) {
        throw new Error(`No response spec for ${preview.message}`);
      }
      expect(parseAgentResponsePart({
        metadata: {
          "cr.catalog": "contextrocket.agent.response.v2",
          "cr.component": "agent_ui",
        },
        data: { component: "agent_ui", spec: responseEvent.responseSpec },
      })).toEqual(responseEvent.responseSpec);
      const childTypes = responseEvent.responseSpec.elements.response.children
        .map((id) => responseEvent.responseSpec!.elements[id].type);
      expect(childTypes).toEqual([preview.type]);
    }
  });
});

it("delivers streamed content through the real native browser fetch port", async () => {
  const bundle = buildSync({
    entryPoints: [
      fileURLToPath(new URL("./a2a-transport.ts", import.meta.url)),
    ],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "NativeWidgetTransport",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const unexpected: string[] = [];
  let guardedRequests = 0;
  const sent: { id: string; params: { message: { messageId?: string } } }[] =
    [];
  try {
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        url.origin === "http://localhost:39991" &&
        url.pathname === "/" &&
        request.method() === "GET"
      ) {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script>`,
        });
      } else if (
        url.origin === "http://localhost:39991" &&
        url.pathname === "/company/acme/a2a" &&
        request.method() === "POST"
      ) {
        guardedRequests += 1;
        sent.push(request.postDataJSON());
        await route.fulfill({
          contentType: "text/event-stream",
          body: sseBody([WORKING_FRAME, ARTIFACT_FRAME, COMPLETED_FRAME]),
        });
      } else {
        unexpected.push(`${request.method()} ${url.pathname}`);
        await route.abort();
      }
    });
    await page.goto("http://localhost:39991");
    const events = await page.evaluate<WidgetTransportEvent[]>(`(async () => {
      const config = ${JSON.stringify({ mode: "live", apiBaseUrl: "http://localhost:39991", handle: "acme" })};
      const request = Object.freeze({message:"Synthetic native transport test"});
      const events = await NativeWidgetTransport.collectEmbedA2aSubscribe(config, request);
      await NativeWidgetTransport.collectEmbedA2aSubscribe(config, request);
      await NativeWidgetTransport.collectEmbedA2aSubscribe(config, Object.seal({message:request.message}));
      if ('messageId' in request) throw new Error('caller request mutated');
      return events;
    })()`);
    expect(sent[0]?.params.message.messageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1]?.params.message.messageId).toBe(
      sent[0]?.params.message.messageId,
    );
    expect(sent[2]?.params.message.messageId).not.toBe(
      sent[0]?.params.message.messageId,
    );
    expect(new Set(sent.map((request) => request.id)).size).toBe(3);
    expect(unexpected).toEqual([]);
    expect(guardedRequests).toBeGreaterThan(0);
    expect(
      events.some(
        (event) => event.type === "delta" && event.text.includes("Hello"),
      ),
    ).toBe(true);
    expect(events.some((event) => event.type === "done")).toBe(true);
    expect(events.some((event) => event.type === "error")).toBe(false);
  } finally {
    await browser.close();
  }
}, 15000);

it("binds mounted guest continuity to a server-confirmed disclosure and the selected handle", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const sessionId = "abbccdde-0000-4000-8000-000000000001";
  const contextId = "abbccdde-0000-4000-8000-000000000002";
  const provisionalId = "abbccdde-0000-4000-8000-000000000003";
  const website = "http://localhost:39997";
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let platformParams: { sessionId?: string; metadata?: { cr?: unknown } } | undefined;
  const sent: {
    params: {
      sessionId?: string;
      message: { contextId?: string };
      metadata: { cr?: { chatConsent?: { accepted: boolean; copyVersion: string } } };
    };
  }[] = [];
  try {
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === website && url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="live" data-contextrocket-api-base="${website}" data-contextrocket-handle="acme"></contextrocket-chat>`,
        });
        return;
      }
      if (url.origin === website && url.pathname === "/company/acme/a2a") {
        sent.push(request.postDataJSON());
        const completion = {
          ...COMPLETED_FRAME,
          result: {
            statusUpdate: {
              ...COMPLETED_FRAME.result.statusUpdate,
              contextId,
              metadata: {
                sessionId,
                disclosureAccepted: sent.length < 3,
              },
            },
          },
        };
        const artifact = {
          ...FINAL_ARTIFACT_FRAME,
          result: {
            artifactUpdate: {
              ...FINAL_ARTIFACT_FRAME.result.artifactUpdate,
              metadata: { sessionId: provisionalId, disclosureAccepted: true },
            },
          },
        };
        await route.fulfill({
          contentType: "text/event-stream",
          body: sseBody([artifact, completion]),
        });
        return;
      }
      if (url.origin === website && url.pathname === "/a2a") {
        platformParams = request.postDataJSON().params;
        await route.fulfill({
          contentType: "text/event-stream",
          body: sseBody([FINAL_ARTIFACT_FRAME, COMPLETED_FRAME]),
        });
        return;
      }
      await route.fulfill({ status: 404, body: "Not found" });
    });

    const host = page.locator("contextrocket-chat");
    const checkbox = host.locator(".cr-chat-disclosure input");
    const input = host.locator(".cr-input");
    const send = host.locator(".cr-send");
    const open = () => host.locator(".cr-launcher").click();
    const sendQuestion = async (question: string) => {
      await input.fill(question);
      await send.click();
      await host.locator('[data-role="assistant"]').filter({ hasText: "world!" }).last().waitFor();
      await host.locator('.cr-messages[aria-busy="false"]').waitFor();
    };

    await page.goto(website);
    const launcher = host.getByRole("button", { name: "Open chat" });
    await launcher.press("Enter");
    await checkbox.waitFor();
    expect(await checkbox.evaluate(
      (control) => (control.getRootNode() as ShadowRoot).activeElement === control,
    )).toBe(true);
    await page.keyboard.press("Escape");
    expect(await launcher.evaluate(
      (control) => (control.getRootNode() as ShadowRoot).activeElement === control,
    )).toBe(true);
    await open();
    expect(await input.isDisabled()).toBe(true);
    await host.locator("[data-suggestion]").first().click();
    expect(sent).toHaveLength(0);
    expect(await checkbox.isChecked()).toBe(false);
    await checkbox.check();
    await sendQuestion("First question");
    expect(sent[0]?.params).toMatchObject({
      metadata: {
        cr: { chatConsent: { accepted: true, copyVersion: "chat-history-org-read-v1" } },
      },
    });
    expect(sent[0]?.params.sessionId).toBeUndefined();
    expect(await checkbox.isVisible()).toBe(false);

    await sendQuestion("Follow-up");
    expect(sent[1]?.params.sessionId).toBe(sessionId);
    expect(sent[1]?.params.message.contextId).toBe(contextId);
    expect(sent[1]?.params.metadata.cr).toBeUndefined();

    await host.evaluate((widget) => widget.setAttribute("data-contextrocket-handle", "other"));
    expect(await checkbox.isVisible()).toBe(true);
    expect(await input.isDisabled()).toBe(true);
    expect(await host.locator('[data-role="user"]').count()).toBe(0);

    await page.reload();
    await open();
    expect(await checkbox.isVisible()).toBe(false);
    await sendQuestion("Resume after reload");
    expect(sent[2]?.params.sessionId).toBe(sessionId);
    expect(sent[2]?.params.message.contextId).toBeUndefined();
    expect(await checkbox.isVisible()).toBe(true);
    expect(await input.isDisabled()).toBe(true);

    await page.reload();
    await open();
    await checkbox.waitFor();
    expect(await checkbox.isChecked()).toBe(false);
    expect(sent).toHaveLength(3);

    await host.evaluate((widget) => widget.removeAttribute("data-contextrocket-handle"));
    expect(await checkbox.isVisible()).toBe(false);
    await sendQuestion("Platform question");
    expect(platformParams).toBeDefined();
    expect(platformParams?.metadata?.cr).toBeUndefined();
    expect(platformParams?.sessionId).toBeUndefined();
  } finally {
    await browser.close();
  }
}, 15000);

it("keeps the compact demo showcase visible and renders a JSON response card", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://localhost:39995" && url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="demo" data-contextrocket-agent-identity="probe"></contextrocket-chat>`,
        });
      } else {
        await route.abort();
      }
    });
    await page.goto("http://localhost:39995");
    const host = page.locator("contextrocket-chat");
    await host.locator(".cr-launcher").click();
    expect(await host.locator(".cr-launcher").isVisible()).toBe(false);
    await host.locator('[data-suggestion-tab="cards"]').click();

    const geometry = await host.evaluate((element) => {
      const root = element.shadowRoot!;
      const messages = root.querySelector(".cr-messages")!.getBoundingClientRect();
      const probe = root.querySelector(".cr-probe-large")!.getBoundingClientRect();
      const lastSuggestion = root.querySelector(".cr-suggestion-items button:last-child")!.getBoundingClientRect();
      return {
        messagesTop: messages.top,
        messagesBottom: messages.bottom,
        probeTop: probe.top,
        lastSuggestionBottom: lastSuggestion.bottom,
      };
    });
    expect(geometry.probeTop).toBeGreaterThanOrEqual(geometry.messagesTop);
    expect(geometry.lastSuggestionBottom).toBeLessThanOrEqual(geometry.messagesBottom);

    await host.locator('[data-demo-card="Evidence"]').click();
    const responseCard = host.locator(".cr-agent-card-evidence");
    await expect.poll(() => responseCard.count()).toBe(1);
    expect(await responseCard.textContent()).toContain("Evidence");
    await host.locator(".cr-close").click();
    expect(await host.locator(".cr-launcher").isVisible()).toBe(true);
  } finally {
    await browser.close();
  }
}, 15000);

it("keeps chat hidden until the site's consent choice is resolved", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://localhost:39995" && url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="demo" data-contextrocket-consent-gate="true"></contextrocket-chat>`,
        });
      } else {
        await route.abort();
      }
    });
    await page.goto("http://localhost:39995");
    const host = page.locator("contextrocket-chat");
    expect(await host.locator(".cr-root").isVisible()).toBe(false);

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("cr:consent-change", {
        detail: {
          preferences: {
            necessary: true,
            functional: false,
            analytics: false,
            marketing: false,
          },
        },
      }));
    });

    expect(await host.locator(".cr-root").isVisible()).toBe(true);
    expect(await host.locator(".cr-launcher").isVisible()).toBe(true);
  } finally {
    await browser.close();
  }
}, 15000);

it("keeps reading position during streamed answers and follows output near the bottom", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 480 } });
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://localhost:39992" && url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="demo"></contextrocket-chat>`,
        });
      } else {
        await route.abort();
      }
    });
    await page.goto("http://localhost:39992");
    const host = page.locator("contextrocket-chat");
    await host.locator(".cr-launcher").click();
    await host.evaluate((element) => {
      const messages = element.shadowRoot!.querySelector<HTMLElement>(".cr-messages")!;
      messages.style.height = "100px";
      messages.style.flex = "0 0 100px";
    });
    await host.locator('[data-suggestion="What can you help me find?"]').click();

    await expect.poll(() => host.evaluate((element) => {
      const messages = element.shadowRoot!.querySelector<HTMLElement>(".cr-messages")!;
      return messages.scrollHeight - messages.clientHeight;
    })).toBeGreaterThan(60);

    const assistant = host.locator('.cr-message[data-role="assistant"]');
    const lengthBeforePause = (await assistant.textContent())?.length ?? 0;
    await host.evaluate((element) => {
      element.shadowRoot!.querySelector<HTMLElement>(".cr-messages")!.scrollTop = 0;
    });
    await expect.poll(async () => (await assistant.textContent())?.length ?? 0)
      .toBeGreaterThan(lengthBeforePause + 4);
    expect(await host.evaluate((element) =>
      element.shadowRoot!.querySelector<HTMLElement>(".cr-messages")!.scrollTop,
    )).toBe(0);

    await host.evaluate((element) => {
      const messages = element.shadowRoot!.querySelector<HTMLElement>(".cr-messages")!;
      messages.scrollTop = messages.scrollHeight;
    });
    const lengthBeforeFollow = (await assistant.textContent())?.length ?? 0;
    await expect.poll(async () => (await assistant.textContent())?.length ?? 0)
      .toBeGreaterThan(lengthBeforeFollow + 4);
    const scroll = await host.evaluate((element) => {
      const messages = element.shadowRoot!.querySelector<HTMLElement>(".cr-messages")!;
      return messages.scrollHeight - messages.clientHeight - messages.scrollTop;
    });
    expect(scroll).toBeLessThanOrEqual(1);
  } finally {
    await browser.close();
  }
}, 15000);

it("opens full-screen on load, supports resizing, and can be closed and reopened", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://localhost:39993" && url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="demo" data-contextrocket-fullscreen="true" data-contextrocket-fullscreen-on-load="true"></contextrocket-chat>`,
        });
      } else {
        await route.abort();
      }
    });
    await page.goto("http://localhost:39993");
    const host = page.locator("contextrocket-chat");
    const panel = host.locator(".cr-panel");
    const launcher = host.locator(".cr-launcher");
    const fullscreen = host.locator(".cr-fullscreen-toggle");

    await expect.poll(() => panel.getAttribute("data-open")).toBe("true");
    expect(await panel.getAttribute("data-fullscreen")).toBe("true");
    expect(await panel.getAttribute("aria-hidden")).toBe("false");
    expect(await launcher.isHidden()).toBe(true);
    expect(await fullscreen.getAttribute("aria-pressed")).toBe("true");

    await fullscreen.click();
    expect(await panel.getAttribute("data-fullscreen")).toBe("false");
    expect(await launcher.isHidden()).toBe(true);
    expect(await fullscreen.getAttribute("aria-pressed")).toBe("false");

    await host.locator(".cr-close").click();
    expect(await panel.getAttribute("data-open")).toBe("false");
    expect(await panel.getAttribute("aria-hidden")).toBe("true");
    expect(await launcher.getAttribute("aria-expanded")).toBe("false");

    await launcher.click();
    expect(await panel.getAttribute("data-open")).toBe("true");
    expect(await panel.getAttribute("data-fullscreen")).toBe("false");
  } finally {
    await browser.close();
  }
}, 15000);

it("opens full-screen from the launcher when configured and keeps close/reopen usable", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://localhost:39994" && url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="demo" data-contextrocket-fullscreen="true" data-contextrocket-fullscreen-on-open="true"></contextrocket-chat>`,
        });
      } else {
        await route.abort();
      }
    });
    await page.goto("http://localhost:39994");
    const host = page.locator("contextrocket-chat");
    const panel = host.locator(".cr-panel");
    const launcher = host.locator(".cr-launcher");
    const fullscreen = host.locator(".cr-fullscreen-toggle");

    expect(await panel.getAttribute("data-open")).toBe("false");
    expect(await launcher.isHidden()).toBe(false);
    await launcher.click();
    expect(await panel.getAttribute("data-open")).toBe("true");
    expect(await panel.getAttribute("data-fullscreen")).toBe("true");
    expect(await launcher.isHidden()).toBe(true);

    await fullscreen.click();
    expect(await panel.getAttribute("data-fullscreen")).toBe("false");
    await host.locator(".cr-close").click();
    expect(await panel.getAttribute("data-open")).toBe("false");
    expect(await launcher.isHidden()).toBe(false);

    await launcher.click();
    expect(await panel.getAttribute("data-fullscreen")).toBe("true");
  } finally {
    await browser.close();
  }
}, 15000);

it("keeps host-resolved recovery UI localized without changing caller or partial answer text", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  try {
    for (const item of [
      {
        host: "es-ES",
        locale: "auto",
        lang: "es",
        title: "ContextRocket",
        error: "Algo salió mal. Inténtalo de nuevo.",
      },
      {
        host: "de-AT",
        locale: undefined,
        lang: "de",
        title: "ContextRocket",
        error: "Etwas ist schiefgelaufen. Versuch es erneut.",
      },
      {
        host: "es-MX",
        locale: "de",
        lang: "de",
        title: "Caller title",
        error: "Etwas ist schiefgelaufen. Versuch es erneut.",
        custom: true,
      },
      {
        host: "fr-FR",
        locale: undefined,
        lang: "en",
        title: "ContextRocket",
        error: "Something went wrong. Try again.",
      },
    ]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      let attempts = 0;
      const sent: {
        id: string;
        params: {
          message: { messageId?: string };
          metadata: { scope?: { answer_locale?: string } };
        };
        headers: Record<string, string>;
      }[] = [];
      const unexpected: string[] = [];
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === "http://localhost:39992" && url.pathname === "/") {
          await route.fulfill({
            contentType: "text/html",
            body: `<html lang="${item.host}"><script>${bundle}</script><contextrocket-chat data-contextrocket-mode="live" data-contextrocket-api-base="http://localhost:39992" data-contextrocket-handle="acme" data-contextrocket-greeting="Caller greeting" ${item.locale ? `data-contextrocket-locale="${item.locale}"` : ""} ${item.custom ? 'data-contextrocket-title="Caller title"' : ""}></contextrocket-chat></html>`,
          });
        } else if (
          url.origin === "http://localhost:39992" &&
          url.pathname === "/company/acme/a2a" &&
          route.request().method() === "POST"
        ) {
          attempts += 1;
          sent.push({ ...route.request().postDataJSON(), headers: route.request().headers() });
          await route.fulfill(
            attempts === 1
              ? {
                  status: 503,
                  contentType: "application/json",
                  body: '{"error":{"message":"INTERNAL MUST NOT RENDER"}}',
                }
              : {
                  contentType: "text/event-stream",
                  body: sseBody([WORKING_FRAME, ARTIFACT_FRAME, FAILED_FRAME]),
                },
          );
        } else if (
          url.origin === "http://localhost:39992" &&
          url.pathname === "/company/acme/agent-card.json"
        ) {
          await route.fulfill({ status: 404, body: "Not found" });
        } else if (url.pathname === "/brand/cr-icon-red.svg") {
          await route.fulfill({ status: 204, body: "" });
        } else {
          unexpected.push(url.pathname);
          await route.abort();
        }
      });
      await page.goto("http://localhost:39992");
      const host = page.locator("contextrocket-chat");
      expect(await host.getAttribute("lang")).toBe(item.lang);
      await host.locator(".cr-launcher").click();
      const heading = host.locator(".cr-title");
      expect(
        (await heading.getAttribute("aria-label")) ?? (await heading.textContent()),
      ).toBe(item.title);
      expect(await host.locator(".cr-panel").getAttribute("aria-label")).toBe(
        item.title,
      );
      expect(await host.locator('[data-suggestion-tab="questions"]').count()).toBe(1);
      await host.locator(".cr-chat-disclosure input").check();
      await host.locator(".cr-input").fill("Synthetic locale test");
      await host.locator(".cr-send").click();
      await host.locator(".cr-error:not([hidden])").waitFor();
      expect(await host.locator(".cr-error").textContent()).toBe(item.error);
      expect(
        await host
          .locator('.cr-message[data-role="assistant"]')
          .allTextContents(),
      ).toEqual(["Caller greeting"]);
      await host.locator(".cr-retry").click();
      await page.waitForFunction(
        () =>
          document
            .querySelector("contextrocket-chat")
            ?.shadowRoot?.querySelectorAll('.cr-message[data-role="assistant"]')
            .length === 2,
      );
      await host.locator(".cr-error:not([hidden])").waitFor();
      expect(
        await host
          .locator('.cr-message[data-role="assistant"]')
          .allTextContents(),
      ).toEqual(["Caller greeting", "Hello, "]);
      expect(await host.locator(".cr-error").textContent()).toBe(item.error);
      expect(sent[0]?.params.message.messageId).toMatch(/^[0-9a-f-]{36}$/);
      if (item.lang === "es") {
        expect(sent[0]?.params.metadata.scope?.answer_locale).toBe("es");
        expect(sent[0]?.headers["accept-language"]).toBe("es");
      }
      expect(sent[1]?.params.message.messageId).toBe(
        sent[0]?.params.message.messageId,
      );
      expect(sent[1]?.id).not.toBe(sent[0]?.id);
      await host.locator(".cr-input").fill("Synthetic locale test");
      await host.locator(".cr-send").click();
      await page.waitForFunction(
        () =>
          document
            .querySelector("contextrocket-chat")
            ?.shadowRoot?.querySelectorAll('.cr-message[data-role="user"]')
            .length === 3,
      );
      await host.locator(".cr-error:not([hidden])").waitFor();
      expect(sent[2]?.params.message.messageId).toMatch(/^[0-9a-f-]{36}$/);
      expect(sent[2]?.params.message.messageId).not.toBe(
        sent[0]?.params.message.messageId,
      );
      expect(await host.locator(".cr-footer a").getAttribute("aria-label")).toBe(
        item.lang === "es"
          ? "Con tecnología de ContextRocket"
          : item.lang === "de"
            ? "Mit ContextRocket"
            : "Powered by ContextRocket",
      );
      if (item.host === "de-AT") {
        const demo = await page.evaluate<string>(
          "ContextRocketWidget.collectEmbedA2aSubscribe({mode:'demo',locale:'de'},{message:'Synthetic demo'}).then(events => events.filter(event => event.type === 'delta').map(event => event.text).join(''))",
        );
        expect(demo).toContain("Beispieldaten");
      }
      expect(unexpected).toEqual([]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}, 30000);

it("refreshes opening suggestions for a changed organization and ignores stale card responses", async () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ContextRocketWidget",
    platform: "browser",
    target: "es2020",
    loader: { ".svg": "text" },
  }).outputFiles[0]!.text;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  let oldRequestStarted = false;
  let newRequestStarted = false;
  let oldRequestFinished = false;
  let releaseOldRequest!: () => void;
  const oldRequestGate = new Promise<void>((resolve) => {
    releaseOldRequest = resolve;
  });
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost:39996") {
        await route.abort();
      } else if (url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
        body: `<script>${bundle}</script><contextrocket-chat data-contextrocket-mode="live" data-contextrocket-api-base="http://localhost:39996" data-contextrocket-handle="old-org" data-contextrocket-subject-kind="person"></contextrocket-chat>`,
        });
      } else if (url.pathname === "/person/old-org/agent-card.json") {
        oldRequestStarted = true;
        await oldRequestGate;
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ skills: [{ examples: ["Old organization suggestion"] }] }),
        });
        oldRequestFinished = true;
      } else if (url.pathname === "/person/new-org/agent-card.json") {
        newRequestStarted = true;
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ skills: [{ examples: ["New organization suggestion"] }] }),
        });
      } else {
        await route.abort();
      }
    });

    await page.goto("http://localhost:39996");
    const host = page.locator("contextrocket-chat");
    await expect.poll(() => oldRequestStarted).toBe(true);
    await host.evaluate((element) => {
      element.setAttribute("data-contextrocket-handle", "new-org");
    });
    await expect.poll(() => newRequestStarted).toBe(true);
    await expect.poll(
      () => host.locator('[data-suggestion="New organization suggestion"]').count(),
    ).toBe(1);

    releaseOldRequest();
    await expect.poll(() => oldRequestFinished).toBe(true);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(
      await host.locator('[data-suggestion="Old organization suggestion"]').count(),
    ).toBe(0);
  } finally {
    releaseOldRequest();
    await browser.close();
  }
}, 15000);
