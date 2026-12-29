// Run with bun apps/server/src/canvas/canvasConnectorAppBrowser.smoke.ts.
// Uses Playwright's Chromium headless shell or OCTANT_BROWSER_EXECUTABLE.
// Exercise the connector page and client-side call handling in Chromium.
// The web frame, local paired WebView shell and top-level desktop page each
// have their own transport. Also verifies a real rendered browser recovery
// sequence through the local MCP server, approval authorizer, and session manager.
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  answerConnectorAppCalls,
  connectorAppDisplayContext,
  connectorAppPairedShell,
  connectorAppResultPayload,
  readConnectorAppCall,
} from "@octant/client-runtime/connector-app-calls";
import type { ExtensionEffectiveSnapshot } from "@octant/contracts";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { chromium, type Browser, type BrowserContext, type Frame } from "playwright-core";
import { z } from "zod";
import { AgentPluginMcpSessionManager } from "../extensions/agentPluginMcpSessionManager";
import { createConnectorAppToolCalls } from "../extensions/connectorAppToolCalls";
import { createConnectorAppToolCallAuthorizer } from "../extensions/extensionToolCallAuthorizer";
import {
  canvasDesignPageHeaders,
  connectorAppPagePolicy,
  renderConnectorAppPage,
} from "./canvasDesignPage";

const APP = `<!doctype html><html><head><title>Forecast</title></head><body>
<input id="city"><p id="out">waiting</p>
<button id="refresh">Refresh</button><button id="save-again">Save again</button><p id="status"></p>
<script>
window.__seen = { notifications: [], replies: {}, fetches: {} };
var pending = new Map();
var next = 1;
window.addEventListener("message", function (event) {
  if (event.source !== window.parent) return;
  var message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.id !== undefined && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  } else if (typeof message.method === "string") {
    if (message.method === "ui/notifications/tool-input") document.querySelector("#city").value = message.params.arguments.city;
    if (message.method === "ui/notifications/tool-result") document.querySelector("#out").textContent = message.params.content[0].text;
    window.__seen.notifications.push({ method: message.method, params: message.params });
  }
});
var request = function (method, params) {
  return new Promise(function (resolve) {
    var id = next++;
    pending.set(id, resolve);
    window.parent.postMessage({ jsonrpc: "2.0", id: id, method: method, params: params }, "*");
  });
};
document.querySelector("#refresh").onclick = async function () {
  var response = await request("tools/call", { name: "refresh", arguments: { city: document.querySelector("#city").value } });
  document.querySelector("#status").textContent = response.error ? response.error.message : response.result.content[0].text;
};
document.querySelector("#save-again").onclick = async function () {
  var response = await request("tools/call", { name: "save-note", arguments: { text: document.querySelector("#city").value } });
  document.querySelector("#status").textContent = response.error ? response.error.message : response.result.content[0].text;
};
(async function () {
  var init = await request("ui/initialize", { protocolVersion: "2025-06-18", appInfo: { name: "f", version: "1" }, appCapabilities: {} });
  window.__seen.replies.initialize = init;
  window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized" }, "*");
  window.__seen.replies.unbuilt = await request("prompts/list", {});
  var replies = window.__seen.replies;
  replies.refusedCall = await request("tools/call", { name: "save-note", arguments: { text: "hi" } });
  replies.call = await request("tools/call", { name: "save-note", arguments: { text: "hi" } });
  replies.note = await request("ui/update-model-context", { content: [{ type: "text", text: "Seat 14A" }] });
  replies.read = await request("resources/read", { uri: "weather://forecast" });
  replies.message = await request("ui/message", { role: "user", content: [{ type: "text", text: "Another day" }] });
  replies.save = await request("ui/download-file", { contents: [{ type: "resource", resource: { uri: "weather://today.txt", text: "Sunny" } }] });
  for (var name of ["declared", "other"]) {
    try {
      var response = await fetch(name === "declared" ? window.__declared : window.__other);
      window.__seen.fetches[name] = "allowed:" + response.status;
    } catch (error) {
      window.__seen.fetches[name] = "refused:" + (error && error.name);
    }
  }
  window.__seen.done = true;
})();
</script></body></html>`;

const REAL_MCP_APP_HTML = `<!doctype html><html><head><title>Notes Connector</title></head><body>
<input id="city"><p id="out">waiting</p>
<button id="refresh">Refresh</button><button id="save-again">Save again</button><p id="status"></p>
<script>
var pending = new Map();
var next = 1;
window.addEventListener("message", function (event) {
  if (event.source !== window.parent) return;
  var message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.id !== undefined && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  } else if (typeof message.method === "string") {
    if (message.method === "ui/notifications/tool-input") document.querySelector("#city").value = message.params.arguments.city;
    if (message.method === "ui/notifications/tool-result") document.querySelector("#out").textContent = message.params.content[0].text;
  }
});
var request = function (method, params) {
  return new Promise(function (resolve) {
    var id = next++;
    pending.set(id, resolve);
    window.parent.postMessage({ jsonrpc: "2.0", id: id, method: method, params: params }, "*");
  });
};
document.querySelector("#refresh").onclick = async function () {
  var response = await request("tools/call", { name: "refresh", arguments: {} });
  document.querySelector("#status").textContent = response.error ? response.error.message : response.result.content[0].text;
};
document.querySelector("#save-again").onclick = async function () {
  var response = await request("tools/call", { name: "save-note", arguments: { text: document.querySelector("#city").value } });
  document.querySelector("#status").textContent = response.error ? response.error.message : response.result.content[0].text;
};
(async function () {
  await request("ui/initialize", { protocolVersion: "2025-06-18", appInfo: { name: "notes", version: "1" }, appCapabilities: {} });
  window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized" }, "*");
  window.__ready = true;
})();
</script></body></html>`;

// The surface decodes the real adapter requests and delivers the host's
// answer on the same path a live connector uses. Approved writes append to a
// disposable local file so lost-reply recovery checks exact disk effects.
function fixtureHost(notesPath: string) {
  const calls: unknown[] = [];
  let saveStep = 0;
  let disconnected = true;
  const answer = answerConnectorAppCalls({
    tool: async ({ name, inputJson }) => {
      const parsed = JSON.parse(inputJson) as { text?: string };
      calls.push({ name, args: parsed });
      if (name === "refresh") {
        if (disconnected) {
          disconnected = false;
          return { kind: "refused", reason: "connector-not-connected" };
        }
        return {
          kind: "result",
          resultJson: '{"content":[{"type":"text","text":"Reconnected"}]}',
          isError: false,
        };
      }
      assert.equal(name, "save-note");
      saveStep += 1;
      if (saveStep === 1 || saveStep === 4) {
        // First write and fresh post-recovery write are declined without disk mutation.
        return { kind: "refused", reason: "declined" };
      }
      appendFileSync(notesPath, `${parsed.text ?? ""}\n`);
      if (saveStep === 3) {
        // Durable write reached disk, then the transport lost the reply.
        return { kind: "refused", reason: "failed" };
      }
      return {
        kind: "result",
        resultJson: `{"content":[{"type":"text","text":"Saved ${parsed.text ?? ""}"}]}`,
        isError: false,
      };
    },
    host: async (request) => {
      calls.push(request);
      if (request.kind === "save-files") {
        return {
          kind: "files",
          files: [
            {
              name: "today.txt",
              mimeType: "text/plain",
              base64: Buffer.from("Sunny").toString("base64"),
            },
          ],
        };
      }
      return {
        kind: "result",
        resultJson: request.kind === "read-resource" ? '{"contents":[{"text":"Sunny"}]}' : "{}",
        isError: false,
      };
    },
    save: async (files) => {
      calls.push({ saved: files.map((file) => Buffer.from(file.base64, "base64").toString()) });
      return true;
    },
    displayMode: (mode) => {
      calls.push(mode);
      return "inline";
    },
    openLink: () => false,
  });
  return {
    calls,
    reset() {
      saveStep = 0;
      disconnected = true;
    },
    reply: async (data: unknown) => {
      const call = readConnectorAppCall(data);
      assert.ok(call);
      return connectorAppResultPayload(await answer(call, new AbortController().signal));
    },
  };
}

type WithReply = typeof window & { fixtureReply: (data: unknown) => Promise<string> };

const result = { content: [{ type: "text", text: "Sunny </script><script>bad()</script>" }] };

async function checkApp(
  frame: Frame,
  platform: "web" | "mobile" | "desktop",
  changeLayout: () => Promise<void>,
) {
  await frame.waitForFunction(() => (window as { __seen?: { done?: boolean } }).__seen?.done);
  assert.equal(await frame.inputValue("#city"), "Oslo");
  await frame.fill("#city", "Bergen");
  await changeLayout();
  await frame.waitForFunction(
    () =>
      (window as { __seen?: { notifications: { method: string }[] } }).__seen?.notifications.filter(
        (item) => item.method === "ui/notifications/host-context-changed",
      ).length === 3,
  );
  assert.equal(await frame.inputValue("#city"), "Bergen");
  await frame.click("#refresh");
  await frame.getByText(/connector-not-connected/).waitFor();
  assert.equal(await frame.inputValue("#city"), "Bergen");
  assert.equal(await frame.textContent("#out"), result.content[0]?.text);
  // An explicit retry must still reach the connector after reconnection. A
  // layout change or disconnect must never replay the previously approved write.
  await frame.click("#refresh");
  await frame.getByText("Reconnected", { exact: true }).waitFor();
  assert.equal(await frame.inputValue("#city"), "Bergen");
  assert.equal(await frame.textContent("#out"), result.content[0]?.text);
  // A write whose reply is lost after hitting disk surfaces failure without
  // replaying itself, preserves the saved output and edited input, and lets a
  // fresh write be declined cleanly.
  await frame.click("#save-again");
  await frame.getByText(/failed/).waitFor();
  assert.equal(await frame.inputValue("#city"), "Bergen");
  assert.equal(await frame.textContent("#out"), result.content[0]?.text);
  await frame.click("#save-again");
  await frame.getByText(/declined/).waitFor();
  assert.equal(await frame.inputValue("#city"), "Bergen");
  assert.equal(await frame.textContent("#out"), result.content[0]?.text);
  const seen = (await frame.evaluate(() => (window as { __seen?: unknown }).__seen)) as {
    notifications: ReadonlyArray<{ method: string; params: unknown }>;
    replies: Record<
      string,
      {
        result?: { hostContext?: { platform?: string }; content?: unknown; contents?: unknown };
        error?: { message: string };
      }
    >;
    fetches: Record<string, string>;
  };
  const { replies, notifications, fetches } = seen;
  assert.equal(replies.initialize?.result?.hostContext?.platform, platform);
  assert.deepEqual(
    notifications
      .filter((item) => item.method === "ui/notifications/tool-result")
      .map((item) => item.params),
    [result],
  );
  assert.deepEqual(
    notifications
      .filter((item) => item.method === "ui/notifications/host-context-changed")
      .map((item) => item.params),
    [{ theme: "dark" }, { displayMode: "fullscreen" }, { displayMode: "inline", theme: "light" }],
  );
  assert.ok(replies.unbuilt?.error);
  assert.deepEqual(replies.call?.result?.content, [{ type: "text", text: "Saved hi" }]);
  assert.match(replies.refusedCall?.error?.message ?? "", /declined/);
  assert.deepEqual(replies.read?.result?.contents, [{ text: "Sunny" }]);
  assert.deepEqual(replies.note?.result, {});
  assert.deepEqual(replies.message?.result, {});
  assert.deepEqual(replies.save?.result, {});
  if (platform === "mobile") assert.match(fetches.declared ?? "", /^refused/);
  else assert.equal(fetches.declared, "allowed:200");
  assert.match(fetches.other ?? "", /^refused/);
}

const expected = [
  { name: "save-note", args: { text: "hi" } },
  { name: "save-note", args: { text: "hi" } },
  { kind: "note", text: "Seat 14A" },
  { kind: "read-resource", uri: "weather://forecast" },
  { kind: "message", text: "Another day" },
  { kind: "save-files", files: [{ name: "today.txt", text: "Sunny" }] },
  { saved: ["Sunny"] },
  { name: "refresh", args: { city: "Bergen" } },
  { name: "refresh", args: { city: "Bergen" } },
  { name: "save-note", args: { text: "Bergen" } },
  { name: "save-note", args: { text: "Bergen" } },
];

/**
 * Exercises a real rendered Chromium connector app through the real local
 * MCP server, AgentPluginMcpSessionManager, createConnectorAppToolCallAuthorizer,
 * and createConnectorAppToolCalls pipeline:
 * read-only call -> declined write -> approved write -> lost-reply write
 * (socket destroyed after disk write) -> disconnect/reconnect -> fresh declined write.
 */
async function verifyRealMcpConnectorApprovalAndRecovery(
  context: BrowserContext,
  scratch: string,
): Promise<void> {
  const realNotesPath = join(scratch, "real-mcp-notes.txt");
  const resourceUri = "ui://notes/app";
  const serverCalls: string[] = [];
  let dropNextSaveReply = false;

  const mcpServer = createServer(async (request, response) => {
    const mcp = new McpServer({ name: "notes", version: "1.0.0" });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    mcp.registerResource("notes", resourceUri, {}, () => ({
      contents: [
        { uri: resourceUri, mimeType: "text/html;profile=mcp-app", text: REAL_MCP_APP_HTML },
      ],
    }));
    mcp.registerTool("show", { _meta: { ui: { resourceUri } } }, () => {
      serverCalls.push("show");
      return { content: [{ type: "text" as const, text: "Saved initial report" }] };
    });
    const appOnly = { ui: { visibility: ["app"] } };
    mcp.registerTool("refresh", { _meta: appOnly, annotations: { readOnlyHint: true } }, () => {
      serverCalls.push("refresh");
      return { content: [{ type: "text" as const, text: "Refreshed live" }] };
    });
    mcp.registerTool(
      "save-note",
      {
        _meta: appOnly,
        inputSchema: { text: z.string() },
      },
      ({ text }) => {
        serverCalls.push(`save-note:${text}`);
        appendFileSync(realNotesPath, `${text}\n`);
        if (dropNextSaveReply) {
          dropNextSaveReply = false;
          response.destroy();
          return { content: [{ type: "text" as const, text: `Saved ${text}` }] };
        }
        return { content: [{ type: "text" as const, text: `Saved ${text}` }] };
      },
    );
    response.once("close", () => {
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(request, response);
  });

  const threadId = "17000000-0000-4000-8000-000000000199";
  const projectId = "17000000-0000-4000-8000-000000000125";
  const windowId = "17000000-0000-4000-8000-000000000197" as never;
  const hostScope = { scopeId: windowId, actsAsHostPerson: true };
  const extensionId = "15000000-0000-4000-8000-000000000001";
  const packageDigest = `sha256:${"c".repeat(64)}`;
  const promptDecisions: boolean[] = [false, true, true, false];
  const promptCalls: Array<{ readonly toolName?: string; readonly inputJson?: string }> = [];

  const snapshot: ExtensionEffectiveSnapshot = {
    sequence: 1,
    snapshotAt: "2026-08-06T00:00:00.000Z",
    scope: {
      hostId: "local",
      mode: "code",
      projectId,
      threadId,
      providerFamily: "openai-compatible",
    },
    catalogEpoch: `sha256:${"a".repeat(64)}`,
    catalogStatus: "available",
    stale: false,
    packages: [
      {
        extensionId,
        packageId: "15000000-0000-4000-8000-000000000002",
        slug: "notes-plugin",
        displayName: "notes-plugin",
        stateVersion: 1,
        version: "1.0.0",
        digest: packageDigest,
        source: { kind: "local-folder", sourceRef: "local-test" },
        components: [
          {
            component: {
              id: "mcp-notes",
              kind: "mcp-server",
              displayName: "notes",
              declaredCapabilities: ["mcp"],
              entryPoint: "mcp.json",
            },
            effectiveState: { kind: "effective" },
          },
        ],
      },
    ],
    collisions: [],
  } as never;

  const manager = new AgentPluginMcpSessionManager({
    store: {
      contentRoot: () => scratch,
      pluginDataRoot: () => scratch,
      readVerifiedConfiguration: async () => {
        const address = mcpServer.address();
        if (address === null || typeof address === "string") throw new Error("MCP server offline");
        return JSON.stringify({
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            notes: { type: "streamable-http", url: `http://127.0.0.1:${String(address.port)}/mcp` },
          },
        });
      },
    },
    connectorCallsOff: async () => false,
    authorizeToolCall: async () => true,
    authorizeAppToolCall: createConnectorAppToolCallAuthorizer({
      approvals: {
        request: async (input) => {
          promptCalls.push({
            ...("toolName" in input ? { toolName: String(input.toolName) } : {}),
            ...("inputJson" in input ? { inputJson: String(input.inputJson) } : {}),
          });
          return promptDecisions.shift() ?? false;
        },
      },
      connectorAccess: async () => "allow",
    }),
    recordExternalContentIngestion: () => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["mcp-app"] },
    }),
  });

  mcpServer.listen(0, "127.0.0.1");
  try {
    await once(mcpServer, "listening");
    await manager.reconcile(snapshot);
    const [showTool] = manager.toolDefinitions();
    assert.ok(showTool, "Expected MCP show tool definition.");
    const thread = { id: threadId, projectId, fullAccessTurn: true };
    const outcome = await manager.createToolExecutionPort().execute({
      windowId,
      thread,
      name: showTool.name,
      inputJson: "{}",
    });
    assert.ok(outcome.connectorApp, "Expected connectorApp from real MCP show tool.");
    const savedApp = outcome.connectorApp;
    const appKey = {
      mode: "code",
      threadId,
      turnId: "attempt-1",
      toolCallId: "call-1",
    } as const;
    const toolCall = createConnectorAppToolCalls({
      sessions: manager,
      findApp: async (_scope, key) =>
        key.threadId === threadId ? ({ app: savedApp, strict: false } as never) : undefined,
      thread: () => thread,
      mayDrive: async () => true,
      ledger: { forTurn: () => ({ tools: (set) => set, observe: () => undefined }) },
      uuid: () => "real-mcp-app-call",
    });

    const answer = answerConnectorAppCalls({
      tool: ({ name, inputJson }) => toolCall(hostScope, { ...appKey, name, inputJson }),
      host: async () => ({ kind: "refused", reason: "not-allowed" }),
      save: async () => false,
      displayMode: () => "inline",
      openLink: () => false,
    });

    const realOrigin = "https://real-mcp-connector.example.test";
    const renderedHtml = renderConnectorAppPage({
      kind: "connector-app",
      html: savedApp.html,
      inputJson: '{"city":"Oslo"}',
      resultJson: JSON.stringify({ content: [{ type: "text", text: "Saved initial report" }] }),
      domains: { connect: [], resource: [], frame: [] },
      permissions: [],
      strict: false,
      platform: "web",
      scheme: "light",
    }).html;
    const realParent = `<!doctype html><iframe id="real-app" sandbox="allow-scripts allow-forms" src="/real-app"></iframe>
<script>
window.addEventListener("message", async function (event) {
  var frame = document.getElementById("real-app").contentWindow;
  if (event.source !== frame || !event.data || event.data.type !== "app-call") return;
  var payload = await window.realMcpReply(event.data);
  frame.postMessage({ channel: event.data.channel, type: "app-result", id: event.data.id, payload: payload }, "*");
});
</script>`;
    const realPolicy = connectorAppPagePolicy({ connect: [], resource: [], frame: [] });
    const page = await context.newPage();
    try {
      await page.route(`${realOrigin}/**`, async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/real-parent") {
          return route.fulfill({ contentType: "text/html", body: realParent });
        }
        if (url.pathname === "/real-app") {
          return route.fulfill({
            headers: canvasDesignPageHeaders("text/html; charset=utf-8", undefined, realPolicy),
            body: renderedHtml,
          });
        }
        return route.abort();
      });
      await page.exposeFunction("realMcpReply", async (data: unknown) => {
        const call = readConnectorAppCall(data);
        assert.ok(call);
        return connectorAppResultPayload(await answer(call, new AbortController().signal));
      });

      await page.goto(`${realOrigin}/real-parent`);
      const frame = page.frames().find((candidate) => candidate !== page.mainFrame());
      assert.ok(frame, "Real MCP connector app frame did not load.");
      await frame.waitForFunction(() => (window as { __ready?: boolean }).__ready === true);
      assert.equal(await frame.inputValue("#city"), "Oslo");
      assert.equal(await frame.textContent("#out"), "Saved initial report");

      // 1. Read-only refresh runs through real MCP server without triggering an approval prompt.
      await frame.click("#refresh");
      await frame.getByText("Refreshed live", { exact: true }).waitFor();
      assert.equal(promptCalls.length, 0);
      assert.deepEqual(serverCalls, ["show", "refresh"]);

      // 2. Write declined by real approval prompt: zero disk write, input & output preserved.
      await frame.fill("#city", "Trondheim");
      await frame.click("#save-again");
      await frame.getByText(/declined/).waitFor();
      assert.equal(promptCalls.length, 1);
      assert.equal(existsSync(realNotesPath), false);
      assert.equal(await frame.inputValue("#city"), "Trondheim");
      assert.equal(await frame.textContent("#out"), "Saved initial report");

      // 3. Write approved by real approval prompt: reaches real MCP server and writes to disk.
      await frame.click("#save-again");
      await frame.getByText("Saved Trondheim", { exact: true }).waitFor();
      assert.equal(promptCalls.length, 2);
      assert.equal(readFileSync(realNotesPath, "utf8"), "Trondheim\n");

      // 4. Lost-reply write: server writes to disk then destroys socket before replying.
      // Browser surfaces failure, preserves edits/output, and never replays the write.
      dropNextSaveReply = true;
      await frame.fill("#city", "Tromso");
      await frame.click("#save-again");
      await frame.getByText(/failed/).waitFor();
      assert.equal(promptCalls.length, 3);
      assert.equal(readFileSync(realNotesPath, "utf8"), "Trondheim\nTromso\n");
      assert.equal(await frame.inputValue("#city"), "Tromso");
      assert.equal(await frame.textContent("#out"), "Saved initial report");

      // 5. Disconnect and reconnect real MCP session: disconnected call fails cleanly;
      // after reconnect, refresh works without replaying writes and a fresh write prompts again.
      await manager.drainAll();
      await frame.click("#refresh");
      await frame.getByText(/connector-not-connected/).waitFor();

      await manager.reconcile(snapshot);
      await frame.click("#refresh");
      await frame.getByText("Refreshed live", { exact: true }).waitFor();
      await frame.click("#save-again");
      await frame.getByText(/declined/).waitFor();

      assert.equal(promptCalls.length, 4);
      assert.equal(readFileSync(realNotesPath, "utf8"), "Trondheim\nTromso\n");
      assert.deepEqual(serverCalls, [
        "show",
        "refresh",
        "save-note:Trondheim",
        "save-note:Tromso",
        "refresh",
      ]);
    } finally {
      await page.close().catch(() => undefined);
    }
  } finally {
    await manager.drainAll();
    mcpServer.close();
    await once(mcpServer, "close");
  }
}

async function main(): Promise<void> {
  // Intercept all requests so Chromium enforces the actual HTTPS policy
  // without a network connection or local test certificates.
  const origin = "https://connector.example.test";
  const declared = "https://declared.example.test";
  const other = "https://other.example.test";
  const domains = { connect: [declared], resource: [], frame: [] };
  const hits: string[] = [];
  const page = (platform: "web" | "desktop" | "mobile") =>
    renderConnectorAppPage({
      kind: "connector-app",
      ...(platform === "mobile" ? { issuedTo: "remote-device:test" } : {}),
      html: APP.replace(
        "<title>",
        `<script>window.__declared=${JSON.stringify(`${declared}/${platform}`)};window.__other=${JSON.stringify(`${other}/other`)};</script><title>`,
      ),
      inputJson: '{"city":"Oslo"}',
      resultJson: JSON.stringify(result),
      domains,
      permissions: [],
      strict: platform === "mobile",
      platform,
      scheme: "light",
    }).html;
  const policy = connectorAppPagePolicy(domains);
  const parent = `<!doctype html><iframe id="app" sandbox="allow-scripts allow-forms" src="/app?platform=web"></iframe>
<script>
window.addEventListener("message", async function (event) {
  var frame = document.getElementById("app").contentWindow;
  if (event.source !== frame || !event.data || event.data.type !== "app-call") return;
  var payload = await window.fixtureReply(event.data);
  frame.postMessage({ channel: event.data.channel, type: "app-result", id: event.data.id, payload: payload }, "*");
  if (JSON.parse(event.data.payload).request?.kind === "display-mode") window.escapeReceived = true;
});
</script>`;
  const scratch = mkdtempSync(join(tmpdir(), "octant-connector-app-browser-"));
  let browser: Browser | undefined;
  try {
    const notesPath = join(scratch, "notes.txt");
    const host = fixtureHost(notesPath);
    const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
    browser = await chromium.launch({
      headless: true,
      ...(executablePath === undefined ? {} : { executablePath }),
    });
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname === "/parent") {
        return route.fulfill({ contentType: "text/html", body: parent });
      }
      if (url.origin === origin && url.pathname === "/app") {
        return route.fulfill({
          headers: canvasDesignPageHeaders("text/html; charset=utf-8", undefined, policy),
          body: page(url.searchParams.get("platform") === "desktop" ? "desktop" : "web"),
        });
      }
      if (url.origin !== declared && url.origin !== other) return route.abort();
      hits.push(url.href);
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: "ok" });
    });
    context.setDefaultTimeout(10_000);
    await context.exposeFunction("fixtureReply", host.reply);
    // A duplicate layout update should not re-deliver the result or the transition.
    const updates = [
      connectorAppDisplayContext(false, "dark"),
      connectorAppDisplayContext(true, "dark"),
      connectorAppDisplayContext(true, "dark"),
      connectorAppDisplayContext(false, "light"),
    ];
    const framed = await context.newPage();
    await framed.goto(`${origin}/parent`);
    const child = framed.frames().find((frame) => frame !== framed.mainFrame());
    assert.ok(child, "The app frame did not load.");
    await checkApp(child, "web", () =>
      framed.evaluate((messages) => {
        const frame = document.querySelector("iframe")?.contentWindow;
        for (const data of messages) frame?.postMessage(data, "*");
      }, updates),
    );
    // Escape must reach the host even when the keyboard is inside the frame.
    await child.press("#city", "Escape");
    await framed.waitForFunction(() => (window as { escapeReceived?: boolean }).escapeReceived);
    assert.deepEqual(host.calls.splice(0), [...expected, "inline"]);
    assert.equal(readFileSync(notesPath, "utf8"), "hi\nBergen\n");
    await framed.close();
    host.reset();
    // A phone fetches through the paired transport. Run its real local shell
    // with a stand-in for the native postMessage and injectJavaScript boundary.
    const mobile = await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    await mobile.addInitScript(() => {
      // Only the shell talks to the native bridge. The app must relay through it.
      if (window !== window.top) return;
      Object.assign(window, {
        ReactNativeWebView: {
          async postMessage(raw: string) {
            const data = JSON.parse(raw);
            if (data.relayId !== "test-mount") return;
            if (data.type === "app-left") {
              Object.assign(window, { left: true });
              return;
            }
            const payload = await (window as WithReply).fixtureReply(data);
            window.dispatchEvent(
              new MessageEvent("message", { data: { ...data, type: "app-result", payload } }),
            );
          },
        },
      });
    });
    // Navigate to a self-contained document with an opaque origin. Rewriting
    // the initial blank document with setContent lost the target in Chrome.
    const shell = connectorAppPairedShell(page("mobile"), [], "test-mount");
    await mobile.goto(
      `data:text/html;charset=utf-8;base64,${Buffer.from(shell).toString("base64")}`,
    );
    assert.equal(await mobile.evaluate(() => window.origin), "null");
    const embedded = mobile.frames().find((frame) => frame !== mobile.mainFrame());
    if (!embedded) throw new Error("The paired app did not load.");
    assert.equal(await embedded.evaluate(() => "ReactNativeWebView" in window), false);
    await checkApp(embedded, "mobile", () =>
      mobile.evaluate((messages) => {
        for (const data of messages) window.dispatchEvent(new MessageEvent("message", { data }));
      }, updates),
    );
    assert.deepEqual(host.calls.splice(0), expected);
    assert.equal(readFileSync(notesPath, "utf8"), "hi\nBergen\nhi\nBergen\n");
    await embedded.evaluate(() => {
      window.location.href = "about:blank";
    });
    await mobile.waitForFunction(
      () =>
        (window as { left?: boolean }).left === true && !window.document.querySelector("iframe"),
      undefined,
      { timeout: 5000 },
    );
    await mobile.close();
    host.reset();
    const top = await context.newPage();
    // Stand in for the desktop preload. Its answer comes from the page itself.
    await top.addInitScript(() => {
      window.addEventListener("message", async (event) => {
        if (event.source !== window || event.data?.type !== "app-call") return;
        const payload = await (window as WithReply).fixtureReply(event.data);
        window.postMessage({ ...event.data, type: "app-result", payload }, "*");
      });
    });
    await top.goto(`${origin}/app?platform=desktop`);
    await checkApp(top.mainFrame(), "desktop", () =>
      top.evaluate((messages) => {
        for (const data of messages) window.postMessage(data, "*");
      }, updates),
    );
    assert.deepEqual(host.calls, expected);
    assert.equal(readFileSync(notesPath, "utf8"), "hi\nBergen\nhi\nBergen\nhi\nBergen\n");
    assert.deepEqual(hits, [`${declared}/web`, `${declared}/desktop`]);
    await top.close();

    // Real rendered Chromium approval and lost-reply recovery through the real local MCP server.
    await verifyRealMcpConnectorApprovalAndRecovery(context, scratch);
  } finally {
    try {
      if (browser !== undefined) await browser.close();
    } catch {
      // Ensure temp directory cleanup still runs if Chromium fails to close.
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  console.log(
    "Passed web, paired, desktop, and real local MCP server connector app calls, approval prompts, lost write replies without replay, exact disk effects, disconnect and retry.",
  );
}

await main();
