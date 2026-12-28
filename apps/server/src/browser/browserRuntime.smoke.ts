import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BrowserActionRequest, BrowserContextId } from "@octant/contracts";
import { MAX_BROWSER_TABS_PER_CONTEXT } from "@octant/contracts";
import { browserDownloadHoldRoot } from "@octant/host-runtime";
import { createPlaywrightBrowserRuntime } from "./playwrightBrowserRuntime";

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/dynamic") {
      return new Response(
        `<!doctype html><title>Dynamic pending</title><p id="placeholder">pending</p><button id="reveal" onclick="setTimeout(() => { const el = document.getElementById('placeholder'); el.id = 'ready'; el.textContent = 'ready'; document.title = 'Dynamic ready'; }, 300)">Reveal</button>`,
        { headers: { "content-type": "text/html" } },
      );
    }
    if (path === "/form") {
      return new Response(
        `<!doctype html><title>Form</title><form id="f"><input id="name" name="name"><button id="send" type="submit">Send</button></form><p id="echo"></p><script>document.getElementById("name").addEventListener("input", (event) => { document.getElementById("echo").textContent = "typed:" + event.target.value; });document.getElementById("f").addEventListener("submit", (event) => { event.preventDefault(); document.title = "Submitted " + document.getElementById("name").value; });</script>`,
        { headers: { "content-type": "text/html" } },
      );
    }
    if (path === "/broken") {
      // A page that fails a subresource and logs an error: the two things the
      // diagnostics action exists to report.
      return new Response(
        // A refused connection, not a 404: Playwright reports a request that
        // never completed as requestfailed, while a 404 is a completed response.
        '<!doctype html><title>Broken</title><img id="missing" src="http://127.0.0.1:1/x.png">' +
          '<script>console.error("fixture console error")</script><p>broken</p>',
        { headers: { "content-type": "text/html" } },
      );
    }
    if (path === "/missing-resource.png") {
      return new Response("not found", { status: 404 });
    }
    const name = path === "/two" ? "Two" : "One";
    return new Response(
      `<!doctype html><title>${name}</title><button id="go" onclick="document.title='${name} clicked';document.body.dataset.clicked='yes'">Go</button><input id="password" type="password"><p>${name}</p>`,
      { headers: { "content-type": "text/html" } },
    );
  },
});

/** A host of this run's own, so it empties no other host's held downloads. */
const dataDirectory = join(tmpdir(), `octant-browser-runtime-smoke-${randomUUID()}`);
const runtime = createPlaywrightBrowserRuntime(dataDirectory);
const first = randomUUID() as BrowserContextId;
const second = randomUUID() as BrowserContextId;
const controller = new AbortController();
const policy = {
  profileMode: "isolated" as const,
  allowedOrigins: [server.url.origin],
  credentialFieldProtection: true,
  maxConcurrentTabs: MAX_BROWSER_TABS_PER_CONTEXT,
  sessionTimeoutMs: 60_000,
};
const base = {
  actionId: randomUUID(),
  correlationId: randomUUID(),
  authority: {
    hostId: randomUUID(),
    mode: THREAD_ROUTE.folder,
    projectId: randomUUID(),
    rootId: randomUUID(),
    providerInstanceId: randomUUID(),
    extension: { kind: "core" as const },
  },
};

try {
  if (!(await runtime.available())) throw new Error("No supported Chromium executable was found.");
  await runtime.createContext(first, policy, controller.signal);
  await runtime.createContext(second, policy, controller.signal);
  const request = (
    contextId: BrowserContextId,
    kind: BrowserActionRequest["kind"],
    target?: string,
  ): BrowserActionRequest =>
    ({
      ...base,
      contextId,
      kind,
      ...(target === undefined ? {} : { target }),
    }) as BrowserActionRequest;
  await runtime.act(
    first,
    request(first, "navigate", `${server.url.origin}/one`),
    controller.signal,
  );
  await runtime.act(
    second,
    request(second, "navigate", `${server.url.origin}/two`),
    controller.signal,
  );
  const clicked = await runtime.act(first, request(first, "click", "#go"), controller.signal);
  const untouched = await runtime.act(second, request(second, "extract-text"), controller.signal);
  const sensitive = await runtime.inspectTarget(first, "#password", controller.signal);
  if (clicked.title !== "One clicked" || untouched.title !== "Two" || !sensitive.sensitive) {
    throw new Error("Browser runtime smoke assertions failed.");
  }
  // The page settles after load: reading it before the wait sees the placeholder.
  await runtime.act(
    first,
    request(first, "navigate", `${server.url.origin}/dynamic`),
    controller.signal,
  );
  const pending = await runtime.act(first, request(first, "extract-text"), controller.signal);
  if (!pending.extractedText?.includes("pending")) {
    throw new Error("Dynamic fixture did not start in its placeholder state.");
  }
  // The transition is the test's own click, so the pending reading above cannot
  // race a timer, and the wait after the click has something real to wait for.
  await runtime.act(first, request(first, "click", "#reveal"), controller.signal);
  await runtime.act(first, request(first, "wait", "#ready"), controller.signal);
  const settled = await runtime.act(first, request(first, "extract-text"), controller.signal);
  if (!settled.extractedText?.includes("ready") || settled.title !== "Dynamic ready") {
    throw new Error("Dynamic content was not read after it settled.");
  }
  // Semantic type and a form submit, observed through the page's own handlers.
  await runtime.act(
    first,
    request(first, "navigate", `${server.url.origin}/form`),
    controller.signal,
  );
  await runtime.act(
    first,
    { ...request(first, "type", "#name"), value: "Octant" },
    controller.signal,
  );
  const typed = await runtime.act(first, request(first, "extract-text"), controller.signal);
  if (!typed.extractedText?.includes("typed:Octant")) {
    throw new Error("Typing did not reach the page.");
  }
  const submitted = await runtime.act(first, request(first, "click", "#send"), controller.signal);
  if (submitted.title !== "Submitted Octant") {
    throw new Error("Form submit did not take effect.");
  }
  // A screenshot comes back bounded and typed as an image.
  const shot = await runtime.act(first, request(first, "screenshot"), controller.signal);
  if (
    shot.screenshotDataUrl === undefined ||
    !shot.screenshotDataUrl.startsWith("data:image/") ||
    shot.screenshotDataUrl.length > 4_000_000
  ) {
    throw new Error("Screenshot observation was missing or unbounded.");
  }
  // Stop and reconnect: the same context id acts again after a close.
  await runtime.closeContext(first);
  await runtime.createContext(first, policy, controller.signal);
  await runtime.act(
    first,
    request(first, "navigate", `${server.url.origin}/one`),
    controller.signal,
  );
  const reconnected = await runtime.act(first, request(first, "extract-text"), controller.signal);
  if (reconnected.title !== "One") {
    throw new Error("A recreated context did not act.");
  }
  await runtime.closeContext(first);
  await runtime.closeContext(second);
  // Diagnostics: a page that failed a subresource and logged an error reports
  // both, and a second read is empty rather than repeating them.
  await runtime.createContext(first, policy, controller.signal);
  await runtime.act(
    first,
    request(first, "navigate", `${server.url.origin}/broken`),
    controller.signal,
  );
  // The failed subresource settles after the document does; give the listeners
  // a moment to see it rather than reading the instant navigation returns.
  await runtime.act(first, request(first, "wait", "#missing"), controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const diagnostics = await runtime.act(
    first,
    request(first, "observe-diagnostics"),
    controller.signal,
  );
  if (
    diagnostics.consoleErrors === undefined ||
    diagnostics.consoleErrors.length === 0 ||
    diagnostics.failedRequests === undefined ||
    diagnostics.failedRequests.length === 0
  ) {
    throw new Error(
      "Diagnostics did not report the fixture console error and failed request: " +
        JSON.stringify(diagnostics),
    );
  }
  const drained = await runtime.act(
    first,
    {
      ...request(first, "observe-diagnostics"),
      diagnosticsSince: diagnostics.diagnosticsCursor ?? 0,
    },
    controller.signal,
  );
  if ((drained.consoleErrors?.length ?? 0) !== 0 || (drained.failedRequests?.length ?? 0) !== 0) {
    throw new Error("Diagnostics after the cursor repeated evidence already reported.");
  }
  await runtime.closeContext(first);
  console.log(
    JSON.stringify({
      status: "passed",
      isolatedContexts: 2,
      navigation: true,
      representativeInteraction: true,
      sensitiveFieldProtected: true,
      dynamicContentRead: true,
      semanticType: true,
      formSubmit: true,
      boundedScreenshot: true,
      stopAndReconnect: true,
      diagnostics: true,
      cleanup: true,
    }),
  );
} finally {
  await runtime.closeAll();
  server.stop(true);
  await rm(dirname(browserDownloadHoldRoot("headless", dataDirectory)), {
    recursive: true,
    force: true,
  });
}
