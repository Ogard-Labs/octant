// Connector app adapter smoke.
//
// Serves a connector app's page as `renderConnectorAppPage` writes it, under
// its own policy, to a real Chromium in an app's three environments. The browser uses a frame
// sandboxed to `allow-scripts allow-forms`, the phone uses a local WebView
// shell with an opaque child, and the desktop uses a
// top-level page that is its own parent. The
// app speaks the MCP Apps wire the way the extension's own client does: it
// posts JSON-RPC to `window.parent` and trusts only replies whose source is
// `window.parent`. The smoke proves the adapter answers `ui/initialize`,
// delivers the call's input and result, refuses what is not built, that a
// \`tools/call\` round-trips through a fake host in the framed case (a result
// and a refusal), that a note for the model reaches that host as Octant's own
// request kind, and that a declared-domain fetch passes the policy while any
// other is refused.
//
// Run: bun apps/server/src/canvas/canvasConnectorAppBrowser.smoke.ts
// Exits 2 with an explanation if no Chromium executable is found.

import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { createServer, type Server } from "node:http";
import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  CONNECTOR_APP_CONTEXT_ID,
} from "@octant/contracts/connector-apps";
import {
  connectorAppPairedShell,
  connectorAppDisplayContext,
} from "@octant/client-runtime/connector-app-calls";
import { chromium, type Frame } from "playwright-core";
import { DEFAULT_BROWSER_EXECUTABLE_CANDIDATES } from "../browser/playwrightBrowserRuntime";
import {
  canvasDesignPageHeaders,
  connectorAppPagePolicy,
  renderConnectorAppPage,
} from "./canvasDesignPage";

setTimeout(() => {
  console.error(JSON.stringify({ status: "timed-out" }));
  process.exit(1);
}, 60_000).unref();

async function findChromium(): Promise<string | undefined> {
  for (const candidate of DEFAULT_BROWSER_EXECUTABLE_CANDIDATES) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try the next one
    }
  }
  return undefined;
}

const APP = `<!doctype html><html><head><title>Forecast</title></head><body><p id="out">waiting</p>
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
(async function () {
  var init = await request("ui/initialize", { protocolVersion: "2025-06-18", appInfo: { name: "f", version: "1" }, appCapabilities: {} });
  window.__seen.replies.initialize = init;
  window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized" }, "*");
  window.__seen.replies.unbuilt = await request("prompts/list", {});
  // Only a frame's parent answers; a top-level page has no host here.
  var soon = function (promise) {
    return Promise.race([promise, new Promise(function (resolve) { setTimeout(function () { resolve({ unanswered: true }); }, 2000); })]);
  };
  window.__seen.replies.call = await soon(request("tools/call", { name: "save-note", arguments: { text: "hi" } }));
  window.__seen.replies.refusedCall = await soon(request("tools/call", { name: "blocked", arguments: {} }));
  window.__seen.replies.note = await soon(request("ui/update-model-context", { content: [{ type: "text", text: "Seat 14A" }] }));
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

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
}

async function main(): Promise<void> {
  const executablePath = await findChromium();
  if (executablePath === undefined) {
    console.error("No Chromium executable found; set one up to run this smoke.");
    process.exit(2);
  }
  // Two hosts that answer every fetch: one the app declares, one it does not.
  const hits: Array<string> = [];
  const target = createServer((request, response) => {
    hits.push(`${request.headers.host ?? ""}${request.url ?? ""}`);
    response.writeHead(200, { "access-control-allow-origin": "*" });
    response.end("ok");
  });
  const targetPort = await listen(target);
  const declared = `http://127.0.0.1:${targetPort}`;
  const other = `http://localhost:${targetPort}`;
  const result = { content: [{ type: "text", text: "Sunny </script><script>bad()</script>" }] };
  const page = (platform: "web" | "desktop") =>
    renderConnectorAppPage({
      kind: "connector-app",
      html: APP.replace(
        "<title>",
        `<script>window.__declared=${JSON.stringify(`${declared}/declared`)};window.__other=${JSON.stringify(`${other}/other`)};</script><title>`,
      ),
      inputJson: '{"city":"Oslo"}',
      resultJson: JSON.stringify(result),
      domains: { connect: [declared], resource: [], frame: [] },
      permissions: [],
      strict: false,
      platform,
    }).html;
  // The policy admits https and wss only; the smoke's local target is plain
  // http, so it adds that one source to the served policy by hand.
  const policy = connectorAppPagePolicy({ connect: [], resource: [], frame: [] }).replace(
    "connect-src 'none'",
    `connect-src ${declared}`,
  );
  const server = createServer((request, response) => {
    if (request.url === "/parent") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        `<!doctype html><iframe id="app" sandbox="allow-scripts allow-forms" src="/app?platform=web"></iframe>
<script>
window.__calls = [];
window.addEventListener("message", function (event) {
  var frame = document.getElementById("app").contentWindow;
  if (event.source !== frame || !event.data || event.data.type !== "app-call") return;
  var call = JSON.parse(event.data.payload);
  window.__calls.push(call);
  var payload = call.request !== undefined
    ? '{"result":{},"isError":false}'
    : call.name === "blocked"
    ? JSON.stringify({ refused: "declined" })
    : '{"result":{"content":[{"type":"text","text":"Saved ' + call.arguments.text + '"}]},"isError":false}';
  frame.postMessage({ channel: event.data.channel, type: "app-result", id: event.data.id, payload: payload }, "*");
});
</script>`,
      );
      return;
    }
    const platform = request.url?.includes("desktop") === true ? "desktop" : "web";
    response.writeHead(200, canvasDesignPageHeaders("text/html; charset=utf-8", undefined, policy));
    response.end(page(platform));
  });
  const port = await listen(server);
  const browser = await chromium.launch({ executablePath, headless: true });
  const outcomes: Record<string, unknown> = {};
  try {
    const context = await browser.newContext();
    const read = async (frame: Frame) => {
      await frame.waitForFunction(() => (window as { __seen?: { done?: boolean } }).__seen?.done, {
        timeout: 15_000,
      });
      return frame.evaluate(() => (window as { __seen?: unknown }).__seen);
    };
    const framed = await context.newPage();
    await framed.goto(`http://127.0.0.1:${port}/parent`);
    const child = framed.frames().find((frame) => frame !== framed.mainFrame());
    if (child === undefined) throw new Error("The app frame did not load.");
    await child.waitForLoadState();
    // The host can change layout after initialization. Repeating the current
    // mode must not emit another transition or repeat the tool result.
    await read(child);
    await framed.evaluate(
      ({ channel, id }) => {
        const frame = document.querySelector("iframe")?.contentWindow;
        for (const displayMode of ["fullscreen", "fullscreen", "inline"]) {
          frame?.postMessage(
            { channel, type: "app-result", id, payload: JSON.stringify({ displayMode }) },
            "*",
          );
        }
      },
      { channel: CONNECTOR_APP_BRIDGE_CHANNEL, id: CONNECTOR_APP_CONTEXT_ID },
    );
    await child.waitForFunction(
      () =>
        (
          window as { __seen?: { notifications: { method: string }[] } }
        ).__seen?.notifications.filter(
          (item) => item.method === "ui/notifications/host-context-changed",
        ).length === 2,
      undefined,
      { timeout: 5000 },
    );
    outcomes.framed = await read(child);
    outcomes.hostCalls = await framed.evaluate(() => (window as { __calls?: unknown }).__calls);
    // Escape pressed while the app's frame has the keyboard reaches only the
    // page, which asks the host to return it inline.
    await child.click("#out");
    await framed.keyboard.press("Escape");
    // A fixed pause missed the call on a loaded machine; wait for it instead,
    // and let a call that never comes fail the check below.
    await framed
      .waitForFunction(
        () => ((window as { __calls?: ReadonlyArray<unknown> }).__calls?.length ?? 0) > 3,
        undefined,
        { timeout: 5_000 },
      )
      .catch(() => undefined);
    outcomes.escapeCalls = await framed.evaluate(() =>
      (window as { __calls?: ReadonlyArray<unknown> }).__calls?.slice(3),
    );
    // A phone fetches through the paired transport. Run its real local shell
    // with a stand-in for the native postMessage and injectJavaScript boundary.
    const mobile = await context.newPage();
    const phoneDocument = renderConnectorAppPage({
      kind: "connector-app",
      issuedTo: "remote-device:test",
      html: APP.replace(
        "<title>",
        `<script>window.__declared=${JSON.stringify(`${declared}/phone`)};window.__other=${JSON.stringify(`${other}/other`)};</script><title>`,
      ),
      inputJson: '{"city":"Oslo"}',
      resultJson: JSON.stringify(result),
      domains: { connect: [declared], resource: [], frame: [] },
      permissions: [],
      strict: true,
      platform: "mobile",
    });
    await mobile.evaluate(() => {
      Object.assign(window, {
        ReactNativeWebView: {
          postMessage(raw: string) {
            const data = JSON.parse(raw);
            if (data.relayId !== "test-mount") return;
            if (data.type === "app-left") {
              Object.assign(window, { left: true });
              return;
            }
            const call = JSON.parse(data.payload);
            const payload =
              call.request !== undefined
                ? '{"result":{}}'
                : call.name === "blocked"
                  ? '{"refused":"declined"}'
                  : '{"result":{"content":[{"type":"text","text":"Saved hi"}]}}';
            window.dispatchEvent(
              new MessageEvent("message", { data: { ...data, type: "app-result", payload } }),
            );
          },
        },
      });
    });
    await mobile.setContent(connectorAppPairedShell(phoneDocument.html, [], "test-mount"));
    const embedded = mobile.frames().find((frame) => frame !== mobile.mainFrame());
    if (!embedded) throw new Error("The paired app did not load.");
    await read(embedded);
    await mobile.evaluate(
      (updates) => {
        for (const data of updates) window.dispatchEvent(new MessageEvent("message", { data }));
      },
      [connectorAppDisplayContext(true), connectorAppDisplayContext(false)],
    );
    await embedded.waitForFunction(
      () =>
        (
          window as { __seen?: { notifications: { method: string }[] } }
        ).__seen?.notifications.filter(
          (item) => item.method === "ui/notifications/host-context-changed",
        ).length === 2,
      undefined,
      { timeout: 5000 },
    );
    outcomes.paired = await read(embedded);
    await embedded.evaluate(() => {
      window.location.href = "about:blank";
    });
    await mobile.waitForFunction(
      () =>
        (window as { left?: boolean }).left === true && !window.document.querySelector("iframe"),
      undefined,
      { timeout: 5000 },
    );
    const top = await context.newPage();
    await top.goto(`http://127.0.0.1:${port}/app?platform=desktop`);
    outcomes.topLevel = await read(top.mainFrame());
  } finally {
    await browser.close();
    server.close();
    target.close();
  }
  const failures: Array<string> = [];
  const hostCalls = JSON.stringify(outcomes.hostCalls);
  if (
    hostCalls !==
    JSON.stringify([
      { name: "save-note", arguments: { text: "hi" } },
      { name: "blocked", arguments: {} },
      { request: { kind: "note", text: "Seat 14A" } },
    ])
  )
    failures.push(`framed: the host saw ${hostCalls}`);
  const escapeCalls = JSON.stringify(outcomes.escapeCalls);
  if (escapeCalls !== JSON.stringify([{ request: { kind: "display-mode", mode: "inline" } }]))
    failures.push(`framed: Escape in the app asked the host for ${escapeCalls}`);
  for (const where of ["framed", "paired", "topLevel"]) {
    const value = outcomes[where] as {
      notifications: ReadonlyArray<{ method: string; params: unknown }>;
      replies: Record<
        string,
        {
          result?: { hostContext?: { platform?: string }; content?: unknown };
          error?: unknown;
          unanswered?: true;
        }
      >;
      fetches: Record<string, string>;
    };
    const platform = value.replies.initialize?.result?.hostContext?.platform;
    if (platform !== (where === "framed" ? "web" : where === "paired" ? "mobile" : "desktop"))
      failures.push(`${where}: initialize answered with platform ${String(platform)}`);
    const methods = value.notifications.map((notification) => notification.method);
    if (!methods.includes("ui/notifications/tool-input")) failures.push(`${where}: no tool input`);
    const delivered = value.notifications.find(
      (notification) => notification.method === "ui/notifications/tool-result",
    );
    if (JSON.stringify(delivered?.params) !== JSON.stringify(result))
      failures.push(`${where}: result not delivered whole`);
    if (value.replies.unbuilt?.error === undefined)
      failures.push(`${where}: an unbuilt request was not refused`);
    if (where !== "topLevel") {
      const changes = value.notifications
        .filter((item) => item.method === "ui/notifications/host-context-changed")
        .map((item) => item.params);
      if (
        JSON.stringify(changes) !==
          JSON.stringify([{ displayMode: "fullscreen" }, { displayMode: "inline" }]) ||
        methods.filter((method) => method === "ui/notifications/tool-result").length !== 1
      )
        failures.push(`${where}: layout changes did not reach the running app in order`);
      if (
        JSON.stringify(value.replies.call?.result?.content) !==
        '[{"type":"text","text":"Saved hi"}]'
      )
        failures.push(`${where}: the call's result was ${JSON.stringify(value.replies.call)}`);
      if (value.replies.refusedCall?.error === undefined)
        failures.push(`${where}: a refused call did not answer an error`);
      if (value.replies.note?.result === undefined)
        failures.push(`${where}: the note was answered ${JSON.stringify(value.replies.note)}`);
    }
    if (
      where === "paired"
        ? !String(value.fetches.declared).startsWith("refused")
        : value.fetches.declared !== "allowed:200"
    )
      failures.push(`${where}: declared fetch ${value.fetches.declared}`);
    if (!String(value.fetches.other).startsWith("refused"))
      failures.push(`${where}: undeclared fetch ${value.fetches.other}`);
  }
  if (hits.some((hit) => hit.includes("/other"))) failures.push("an undeclared host was reached");
  console.log(
    JSON.stringify({ status: failures.length === 0 ? "passed" : "failed", failures, outcomes }),
  );
  process.exit(failures.length === 0 ? 0 : 1);
}

await main();
