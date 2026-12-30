import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS,
  type BrowserActionRequest,
  type BrowserContextId,
} from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserRecordingUnavailableError } from "./browserRuntimePort";
import {
  PlaywrightBrowserRuntime,
  type PlaywrightBrowserPort,
  type PlaywrightContextPort,
  type PlaywrightPagePort,
} from "./playwrightBrowserRuntime";

afterEach(() => {
  vi.restoreAllMocks();
});

const firstId = "10000000-0000-4000-8000-000000000001" as BrowserContextId;
const secondId = "10000000-0000-4000-8000-000000000002" as BrowserContextId;
const policy = {
  profileMode: "isolated" as const,
  allowedOrigins: ["https://example.com"],
  credentialFieldProtection: true,
  maxConcurrentTabs: 1,
  sessionTimeoutMs: 300_000,
};

/**
 * A page-scoped protocol session: the navigation guard's first, then any the
 * test's runtime code opens. Listeners are kept per event and sends recorded;
 * `paused` emits a Fetch.requestPaused for the guard.
 */
function fakeProtocolSession(
  options: {
    readonly browserContextId?: string;
    readonly targets?: ReadonlyMap<string, { readonly browserContextId?: string }>;
  } = {},
) {
  const listeners = new Map<string, (parameters: unknown) => void>();
  const sent: Array<{ method: string; parameters?: Record<string, unknown> | undefined }> = [];
  const session = {
    send: vi.fn(async (method: string, parameters?: Record<string, unknown>) => {
      sent.push({ method, parameters });
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "frame-main", url: "about:blank" } } };
      }
      if (method === "Target.getTargetInfo") {
        const targetId = parameters?.targetId;
        if (targetId === undefined) {
          return { targetInfo: { browserContextId: options.browserContextId ?? "bc" } };
        }
        const found = options.targets?.get(String(targetId));
        if (found === undefined) throw new Error(`No target ${String(targetId)}`);
        return { targetInfo: { browserContextId: found.browserContextId } };
      }
      return undefined;
    }),
    on: vi.fn((event: string, listener: (parameters: unknown) => void) =>
      listeners.set(event, listener),
    ),
    detach: vi.fn(async () => undefined),
    emit(event: string, parameters: unknown) {
      listeners.get(event)?.(parameters);
    },
    sent,
  };
  return session;
}

function fakePage(name: string, browserContextId = "bc"): PlaywrightPagePort {
  let url = "about:blank";
  let title = name;
  let viewport = { width: 1280, height: 720 };
  const sessions: Array<ReturnType<typeof fakeProtocolSession>> = [];
  const locator = vi.fn((selector: string) => ({
    evaluate: vi.fn(async (expression: (element: Element) => unknown) =>
      expression({
        getAttribute: (attribute: string) =>
          selector === "#password" && attribute === "autocomplete"
            ? "current-password"
            : selector === "#api-key" && attribute === "aria-label"
              ? "API key"
              : null,
        id: selector === "#password" ? "password" : "focused-input",
        isContentEditable: false,
        tagName: "INPUT",
      } as unknown as Element),
    ),
    waitFor: vi.fn(async () => undefined),
  }));
  const frame = { evaluate: vi.fn(async () => false), locator };
  return {
    goto: vi.fn(async (next) => {
      url = next;
    }),
    click: vi.fn(async () => {
      title = `${name} clicked`;
    }),
    fill: vi.fn(async () => undefined),
    mouse: {
      click: vi.fn(async () => undefined),
      wheel: vi.fn(async () => undefined),
    },
    keyboard: {
      insertText: vi.fn(async () => undefined),
      press: vi.fn(async () => undefined),
    },
    evaluate: vi.fn(async (expression, argument) => expression(argument as never)),
    frames: vi.fn(() => [frame]),
    locator,
    screenshot: vi.fn(async () => new Uint8Array([1, 2, 3])),
    setViewportSize: vi.fn(async (next) => {
      viewport = next;
    }),
    title: vi.fn(async () => title),
    url: vi.fn(() => url),
    viewportSize: () => viewport,
    textContent: vi.fn(async () => title),
    // The runtime attaches its diagnostic listeners here. Present so a test
    // can count the attachments; this fake never emits an event.
    on: vi.fn(),
    context: () => ({
      newCDPSession: vi.fn(async () => {
        const session = fakeProtocolSession({ browserContextId });
        sessions.push(session);
        return session;
      }),
    }),
    close: vi.fn(async () => undefined),
    // The sessions this page opened, in order: index 0 is the navigation
    // guard's, so a test can emit its paused events and read its answers.
    sessions,
  } as unknown as PlaywrightPagePort;
}

/** The page's guard session — the first one its context opened for it. */
function guardSession(page: PlaywrightPagePort) {
  const sessions = (page as unknown as { sessions: Array<ReturnType<typeof fakeProtocolSession>> })
    .sessions;
  const session = sessions[0];
  if (session === undefined) throw new Error("The page's guard session never attached.");
  return session;
}

/** A paused document request delivered to the guard's listener. */
function pausedDocument(
  session: ReturnType<typeof fakeProtocolSession>,
  paused: {
    requestId: string;
    url: string;
    frameId?: string;
    networkId?: string;
    redirectedRequestId?: string;
  },
) {
  session.emit("Fetch.requestPaused", {
    requestId: paused.requestId,
    frameId: paused.frameId,
    networkId: paused.networkId,
    redirectedRequestId: paused.redirectedRequestId,
    request: { url: paused.url },
  });
}

function sentCalls(
  session: ReturnType<typeof fakeProtocolSession>,
  method: string,
): Array<Record<string, unknown> | undefined> {
  return session.sent.filter((entry) => entry.method === method).map((entry) => entry.parameters);
}

function harness() {
  const pages = [fakePage("first"), fakePage("second")];
  const routeHandlers: Array<(route: any) => Promise<void>> = [];
  const webSocketRouteHandlers: Array<(route: any) => Promise<void>> = [];
  const pageListeners: Array<(page: PlaywrightPagePort) => void> = [];
  const contexts: PlaywrightContextPort[] = pages.map((page) => ({
    route: vi.fn(async (_pattern, handler) => void routeHandlers.push(handler)),
    routeWebSocket: vi.fn(async (_pattern, handler) => void webSocketRouteHandlers.push(handler)),
    on: vi.fn((_event, listener) => void pageListeners.push(listener)),
    newPage: vi.fn(async () => page),
    close: vi.fn(async () => undefined),
  }));
  const created = [...contexts];
  let disconnected: (() => void) | undefined;
  // What the browser-wide session's Target.getTargetInfo answers per frame id;
  // a test fills it with the out-of-process frames and popups it pauses.
  const browserTargets = new Map<string, { readonly browserContextId?: string }>();
  const browserSession = fakeProtocolSession({ targets: browserTargets });
  const browser: PlaywrightBrowserPort = {
    pid: 4321,
    newContext: vi.fn(async () => contexts.shift()!),
    newBrowserCDPSession: vi.fn(async () => browserSession),
    close: vi.fn(async () => undefined),
    on: (_event, listener) => {
      disconnected = listener;
    },
  };
  const launch = vi.fn(async () => browser);
  const runtime = new PlaywrightBrowserRuntime({
    executableCandidates: ["/missing", "/browser"],
    executable: vi.fn(async (path) => path === "/browser"),
    launch,
  });
  return {
    browser,
    browserSession,
    browserTargets,
    contexts: created,
    disconnected: () => disconnected?.(),
    launch,
    pages,
    pageListeners,
    routeHandlers,
    runtime,
    webSocketRouteHandlers,
  };
}

function action(kind: BrowserActionRequest["kind"], target?: string): BrowserActionRequest {
  return {
    actionId: "20000000-0000-4000-8000-000000000001" as any,
    contextId: firstId,
    correlationId: "30000000-0000-4000-8000-000000000001" as any,
    authority: {
      hostId: "40000000-0000-4000-8000-000000000001" as any,
      mode: "work",
      projectId: "50000000-0000-4000-8000-000000000001" as any,
      providerInstanceId: "60000000-0000-4000-8000-000000000001" as any,
      extension: { kind: "core" },
    },
    kind,
    ...(target === undefined ? {} : { target }),
  };
}

describe("PlaywrightBrowserRuntime", () => {
  it("reads the requested element instead of unrelated body text", async () => {
    const { runtime, pages } = harness();
    const signal = new AbortController().signal;
    await runtime.createContext(firstId, policy, signal);
    const page = pages[0];
    if (page === undefined) throw new Error("No fixture page");
    vi.mocked(page.textContent).mockImplementation(async (selector) =>
      selector === "h1" ? "Heading" : "Unrelated body text",
    );
    const observation = await runtime.act(firstId, action("extract-text", "h1"), signal);
    expect(observation.extractedText).toBe("Heading");
    await runtime.closeAll();
  });

  it("instruments a replacement page once, not once per path that reaches it", async () => {
    // A context reports a page before newPage() resolves, so a replacement
    // page reaches the listener while owned.page is still undefined, and again
    // when the page is adopted. Attaching twice records every entry twice and
    // halves how many distinct events the bounded buffers actually hold.
    const { runtime, pages, pageListeners } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);

    const replacement = pages[1]!;
    const attachments = () =>
      (replacement.on as unknown as { mock: { calls: Array<[string]> } }).mock.calls.filter(
        ([event]) => event === "console",
      ).length;

    // The same page arrives twice by both routes.
    for (const listener of pageListeners) listener(replacement);
    for (const listener of pageListeners) listener(replacement);

    expect(attachments()).toBe(1);
  });

  it("accepts the localhost certificate only for the context that asked", async () => {
    const { browser, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await runtime.createContext(
      secondId,
      {
        ...policy,
        allowedOrigins: ["https://127.0.0.1:8443"],
        acceptsLocalCertificate: true,
      },
      new AbortController().signal,
    );

    // Verification stays on for every other context this browser owns.
    expect(vi.mocked(browser.newContext).mock.calls[0]).toEqual([]);
    expect(browser.newContext).toHaveBeenNthCalledWith(2, { ignoreHTTPSErrors: true });
  });

  it("detects a host executable and creates one isolated context per id", async () => {
    const { browser, launch, runtime } = harness();
    expect(await runtime.available()).toBe(true);
    await Promise.all([
      runtime.createContext(firstId, policy, new AbortController().signal),
      runtime.createContext(secondId, policy, new AbortController().signal),
    ]);
    expect(launch).toHaveBeenCalledOnce();
    expect(browser.newContext).toHaveBeenCalledTimes(2);
  });

  it("persists and removes a browser ownership receipt", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-browser-receipts-"));
    try {
      const pages = [fakePage("first")];
      const browser: PlaywrightBrowserPort = {
        pid: 4321,
        newContext: vi.fn(async () => ({
          route: vi.fn(async () => undefined),
          routeWebSocket: vi.fn(async () => undefined),
          on: vi.fn(),
          newPage: vi.fn(async () => pages[0]!),
          close: vi.fn(async () => undefined),
        })),
        newBrowserCDPSession: vi.fn(async () => fakeProtocolSession()),
        close: vi.fn(async () => undefined),
        on: vi.fn(),
      };
      const runtime = new PlaywrightBrowserRuntime({
        executableCandidates: ["/browser"],
        executable: vi.fn(async () => true),
        launch: vi.fn(async (_path, onProcessStarted) => {
          await onProcessStarted?.({ pid: 4321, exited: Promise.resolve() });
          return browser;
        }),
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
        processGroupExists: () => false,
      });
      await runtime.createContext(firstId, policy, new AbortController().signal);
      expect(await readdir(receiptDirectory)).toHaveLength(1);
      await runtime.closeAll();
      expect(await readdir(receiptDirectory)).toHaveLength(0);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("retains the browser receipt when shutdown fails", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-browser-receipts-"));
    try {
      const pages = [fakePage("first")];
      const browser: PlaywrightBrowserPort = {
        pid: 4321,
        newContext: vi.fn(async () => ({
          route: vi.fn(async () => undefined),
          routeWebSocket: vi.fn(async () => undefined),
          on: vi.fn(),
          newPage: vi.fn(async () => pages[0]!),
          close: vi.fn(async () => undefined),
        })),
        newBrowserCDPSession: vi.fn(async () => fakeProtocolSession()),
        close: vi.fn(async () => undefined),
        on: vi.fn(),
      };
      const runtime = new PlaywrightBrowserRuntime({
        executableCandidates: ["/browser"],
        executable: vi.fn(async () => true),
        launch: vi.fn(async (_path, onProcessStarted) => {
          await onProcessStarted?.({ pid: 4321, exited: Promise.resolve() });
          return browser;
        }),
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
        processGroupExists: () => false,
      });
      await runtime.createContext(firstId, policy, new AbortController().signal);
      browser.close = vi.fn(async () => {
        throw new Error("browser shutdown failed");
      });

      await expect(runtime.closeAll()).rejects.toThrow("browser shutdown failed");
      expect(await readdir(receiptDirectory)).toHaveLength(1);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("navigates and interacts only through the selected context page", async () => {
    const { pages, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await runtime.createContext(secondId, policy, new AbortController().signal);
    const observed = await runtime.act(
      firstId,
      action("navigate", "https://example.com/start"),
      new AbortController().signal,
    );
    await runtime.act(firstId, action("click", "#go"), new AbortController().signal);
    expect(pages[0]!.goto).toHaveBeenCalledWith("https://example.com/start");
    expect(pages[0]!.click).toHaveBeenCalledWith("#go");
    expect(pages[1]!.goto).not.toHaveBeenCalled();
    expect(observed.url).toBe("https://example.com/start");
  });

  it("lets a typed site through on the page it was typed into only, and never where a redirect led", async () => {
    const { pages, routeHandlers, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await runtime.createContext(secondId, policy, new AbortController().signal);
    const reach = async (handler: (route: any) => Promise<void>, url: string) => {
      const abort = vi.fn(async () => undefined);
      const continueRequest = vi.fn(async () => undefined);
      await handler({
        abort,
        continue: continueRequest,
        request: () => ({ isNavigationRequest: () => true, url: () => url }),
      });
      return continueRequest.mock.calls.length > 0;
    };

    // The agent's navigate adds nothing.
    await expect(
      runtime.act(
        firstId,
        action("navigate", "https://typed.example/"),
        new AbortController().signal,
      ),
    ).rejects.toThrow("outside the browser context allowlist");
    expect(await reach(routeHandlers[0]!, "https://typed.example/")).toBe(false);

    // The typed address redirects to another site: each hop meets the guard.
    const goto = vi.mocked(pages[0]!.goto);
    const land = goto.getMockImplementation()!;
    const hops: boolean[] = [];
    goto.mockImplementationOnce(async (typed) => {
      hops.push(await reach(routeHandlers[0]!, String(typed)));
      hops.push(await reach(routeHandlers[0]!, "https://final.example/landing"));
      await land("https://final.example/landing");
      return null;
    });
    await expect(
      runtime.act(
        firstId,
        { ...action("navigate", "https://typed.example/news"), startedBy: "person" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("outside the browser context allowlist");
    expect(hops).toEqual([true, false]);
    expect(await reach(routeHandlers[0]!, "https://typed.example/other")).toBe(true);
    expect(await reach(routeHandlers[1]!, "https://typed.example/news")).toBe(false);
    expect(await reach(routeHandlers[0]!, "https://final.example/landing")).toBe(false);
  });

  it("lets no typed site through on a page that accepts a local server's own certificate, this computer's included", async () => {
    const { routeHandlers, runtime } = harness();
    await runtime.createContext(
      firstId,
      { ...policy, allowedOrigins: ["https://localhost:3000"], acceptsLocalCertificate: true },
      new AbortController().signal,
    );
    for (const typed of ["https://127.0.0.1:4443/", "https://typed.example/"]) {
      await runtime
        .act(
          firstId,
          { ...action("navigate", typed), startedBy: "person" },
          new AbortController().signal,
        )
        .catch(() => undefined);
      const abort = vi.fn(async () => undefined);
      const continueRequest = vi.fn(async () => undefined);
      await routeHandlers[0]!({
        abort,
        continue: continueRequest,
        request: () => ({ isNavigationRequest: () => true, url: () => typed }),
      });
      expect(abort).toHaveBeenCalledOnce();
      expect(continueRequest).not.toHaveBeenCalled();
    }
  });

  it("operates the interactive web preview through bounded viewport input", async () => {
    const { pages, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);

    await runtime.act(
      firstId,
      { ...action("click"), point: { x: 0.5, y: 0.5 } },
      new AbortController().signal,
    );
    await runtime.act(firstId, { ...action("type"), value: "hello" }, new AbortController().signal);
    await runtime.act(
      firstId,
      { ...action("press"), value: "Enter" },
      new AbortController().signal,
    );
    await runtime.act(firstId, { ...action("scroll"), deltaY: 240 }, new AbortController().signal);

    expect(pages[0]!.mouse.click).toHaveBeenCalledWith(640, 360);
    expect(pages[0]!.keyboard.insertText).toHaveBeenCalledWith("hello");
    expect(pages[0]!.keyboard.press).toHaveBeenCalledWith("Enter");
    expect(pages[0]!.mouse.wheel).toHaveBeenCalledWith(0, 240);
  });

  it("identifies credential fields without reading their values", async () => {
    const { runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await expect(
      runtime.inspectTarget(firstId, "#password", new AbortController().signal),
    ).resolves.toEqual({ sensitive: true });
    await expect(
      runtime.inspectTarget(firstId, "#api-key", new AbortController().signal),
    ).resolves.toEqual({ sensitive: true });
  });

  it("aborts redirected navigation outside the context allowlist", async () => {
    const { routeHandlers, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    const abort = vi.fn(async () => undefined);
    const continueRequest = vi.fn(async () => undefined);
    await routeHandlers[0]!({
      abort,
      continue: continueRequest,
      request: () => ({ isNavigationRequest: () => true, url: () => "https://evil.example/" }),
    });
    expect(abort).toHaveBeenCalledOnce();
    expect(continueRequest).not.toHaveBeenCalled();
  });

  it("reports the blocked redirect target when a navigation leaves the allowlist", async () => {
    const { pages, routeHandlers, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    // Playwright reports the refused redirect through the route guard while
    // goto is still pending, then rejects goto with an opaque network error.
    vi.mocked(pages[0]!.goto).mockImplementationOnce(async () => {
      await routeHandlers[0]!({
        abort: async () => undefined,
        continue: async () => undefined,
        request: () => ({
          isNavigationRequest: () => true,
          url: () => "https://login.example.net/",
        }),
      });
      throw new Error("net::ERR_FAILED");
    });
    await expect(
      runtime.act(
        firstId,
        action("navigate", "https://example.com/"),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      name: "BrowserNavigationBlockedError",
      url: "https://login.example.net/",
    });
    // A later action starts clean: the old refusal must not relabel an
    // unrelated failure.
    vi.mocked(pages[0]!.goto).mockRejectedValueOnce(new Error("net::ERR_TIMED_OUT"));
    await expect(
      runtime.act(
        firstId,
        action("navigate", "https://example.com/"),
        new AbortController().signal,
      ),
    ).rejects.toThrow("net::ERR_TIMED_OUT");
  });

  it("leaves a page that a followed redirect landed outside the allowlist", async () => {
    const { pages, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    // The route guard never sees a redirect Chromium follows inside the
    // routed request; the page simply reports the new URL after goto.
    vi.mocked(pages[0]!.goto).mockImplementationOnce(async () => {
      vi.mocked(pages[0]!.url).mockReturnValue("https://login.example.net/");
    });
    await expect(
      runtime.act(
        firstId,
        action("navigate", "https://example.com/"),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      name: "BrowserNavigationBlockedError",
      url: "https://login.example.net/",
    });
    expect(pages[0]!.goto).toHaveBeenLastCalledWith("about:blank");
  });

  it("stays on a page that a followed redirect landed on the site's own www host", async () => {
    const { pages, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    // A site answering its bare host with its www host is the same place;
    // leaving it left the page blank with a notice to open what was typed.
    vi.mocked(pages[0]!.goto).mockImplementationOnce(async () => {
      vi.mocked(pages[0]!.url).mockReturnValue("https://www.example.com/");
    });
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/"),
      new AbortController().signal,
    );
    expect(pages[0]!.goto).not.toHaveBeenCalledWith("about:blank");
  });

  it("aborts a subresource request to an origin outside the context allowlist", async () => {
    const { routeHandlers, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    const abort = vi.fn(async () => undefined);
    const continueRequest = vi.fn(async () => undefined);
    await routeHandlers[0]!({
      abort,
      continue: continueRequest,
      request: () => ({
        isNavigationRequest: () => false,
        url: () => "https://cdn.evil.example/tracker.js",
      }),
    });
    expect(abort).toHaveBeenCalledOnce();
    expect(continueRequest).not.toHaveBeenCalled();
  });

  it("keeps loading the loopback origin whose certificate this context accepted", async () => {
    const { routeHandlers, runtime } = harness();
    await runtime.createContext(
      firstId,
      { ...policy, allowedOrigins: ["https://127.0.0.1:8443"], acceptsLocalCertificate: true },
      new AbortController().signal,
    );
    const abort = vi.fn(async () => undefined);
    const continueRequest = vi.fn(async () => undefined);
    const request = (url: string, navigation: boolean) =>
      routeHandlers[0]!({
        abort,
        continue: continueRequest,
        request: () => ({ isNavigationRequest: () => navigation, url: () => url }),
      });

    await request("https://127.0.0.1:8443/", true);
    await request("https://127.0.0.1:8443/assets/app.js", false);
    // A neighbouring self-signed service on the same loopback host is a different
    // origin, so relaxed verification never reaches it.
    await request("https://127.0.0.1:9443/assets/app.js", false);

    expect(continueRequest).toHaveBeenCalledTimes(2);
    expect(abort).toHaveBeenCalledOnce();
  });

  it("refuses a WebSocket outside the allowlist and keeps the allowed one", async () => {
    const { runtime, webSocketRouteHandlers } = harness();
    await runtime.createContext(
      firstId,
      { ...policy, allowedOrigins: ["https://127.0.0.1:8443"], acceptsLocalCertificate: true },
      new AbortController().signal,
    );
    const connected: string[] = [];
    const refused: string[] = [];
    const open = async (url: string) =>
      webSocketRouteHandlers[0]!({
        url: () => url,
        close: async () => void refused.push(url),
        connectToServer: () => void connected.push(url),
      });

    await open("wss://127.0.0.1:8443/events");
    // A WebSocket handshake never reaches the request guard, so without a
    // WebSocket guard this neighbouring self-signed service stays reachable and
    // inherits the relaxed verification the whole context carries.
    await open("wss://127.0.0.1:9443/events");

    expect(connected).toEqual(["wss://127.0.0.1:8443/events"]);
    expect(refused).toEqual(["wss://127.0.0.1:9443/events"]);
  });

  it("closes popup pages to preserve the one-tab host limit", async () => {
    const { pageListeners, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    const popup = fakePage("popup");
    pageListeners[0]!(popup);
    await vi.waitFor(() => expect(popup.close).toHaveBeenCalledOnce());
  });

  it("accepts one replacement page after the owned tab is closed", async () => {
    const { pageListeners, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await runtime.act(firstId, action("close-tab"), new AbortController().signal);
    const replacement = fakePage("replacement");
    pageListeners[0]!(replacement);
    expect(replacement.close).not.toHaveBeenCalled();
  });

  it("hashes only a bounded page-text observation", async () => {
    const { pages, runtime } = harness();
    vi.mocked(pages[0]!.textContent).mockResolvedValueOnce("x".repeat(100_000));
    await runtime.createContext(firstId, policy, new AbortController().signal);
    const observed = await runtime.act(
      firstId,
      action("extract-text"),
      new AbortController().signal,
    );
    expect(observed.contentHash).toBe(
      createHash("sha256").update("x".repeat(65_536)).digest("hex"),
    );
    expect(observed.extractedText).toBe("x".repeat(65_536));
  });

  it("returns a bounded screenshot preview for the owned page", async () => {
    const { pages, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal);
    const observed = await runtime.act(firstId, action("screenshot"), new AbortController().signal);
    expect(pages[0]!.screenshot).toHaveBeenCalledOnce();
    expect(pages[0]!.screenshot).toHaveBeenCalledWith({
      type: "jpeg",
      quality: 85,
      scale: "css",
    });
    expect(observed.screenshotDataUrl).toBe("data:image/jpeg;base64,AQID");
  });

  it("recompresses screenshots against the provider-visible data URL envelope", async () => {
    const { pages, runtime } = harness();
    vi.mocked(pages[0]!.screenshot)
      .mockResolvedValueOnce(new Uint8Array(1_200 * 1024))
      .mockResolvedValueOnce(new Uint8Array(400 * 1024));
    await runtime.createContext(firstId, policy, new AbortController().signal);

    const observed = await runtime.act(firstId, action("screenshot"), new AbortController().signal);

    expect(pages[0]!.screenshot).toHaveBeenNthCalledWith(1, {
      type: "jpeg",
      quality: 85,
      scale: "css",
    });
    expect(pages[0]!.screenshot).toHaveBeenNthCalledWith(2, {
      type: "jpeg",
      quality: 65,
      scale: "css",
    });
    expect(observed.screenshotDataUrl?.length).toBeLessThanOrEqual(
      MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS,
    );
  });

  it("opens a page at the size of the pane that will show it", async () => {
    const { browser, runtime } = harness();
    await runtime.createContext(firstId, policy, new AbortController().signal, undefined, {
      viewport: { width: 640, height: 900 },
    });

    expect(browser.newContext).toHaveBeenNthCalledWith(1, {
      viewport: { width: 640, height: 900 },
    });
  });

  it("shrinks an oversized screenshot and restores the page viewport afterwards", async () => {
    const { pages, runtime } = harness();
    vi.mocked(pages[0]!.screenshot)
      .mockResolvedValueOnce(new Uint8Array(1_300 * 1024))
      .mockResolvedValueOnce(new Uint8Array(1_250 * 1024))
      .mockResolvedValueOnce(new Uint8Array(1_200 * 1024))
      .mockResolvedValueOnce(new Uint8Array(400 * 1024));
    await runtime.createContext(firstId, policy, new AbortController().signal);

    const observed = await runtime.act(firstId, action("screenshot"), new AbortController().signal);

    expect(observed.screenshotDataUrl?.length).toBeLessThanOrEqual(
      MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS,
    );
    expect(pages[0]!.setViewportSize).toHaveBeenNthCalledWith(1, {
      width: 960,
      height: 540,
    });
    expect(pages[0]!.setViewportSize).toHaveBeenNthCalledWith(2, {
      width: 1280,
      height: 720,
    });
    expect(pages[0]!.viewportSize()).toEqual({ width: 1280, height: 720 });
    expect(observed.viewport).toEqual({ width: 1280, height: 720 });
    expect(pages[0]!.screenshot).toHaveBeenCalledTimes(4);
  });

  it("suppresses provider-visible evidence when any frame contains a sensitive field", async () => {
    const { pages, runtime } = harness();
    vi.mocked(pages[0]!.frames).mockReturnValue([
      {
        evaluate: vi.fn(async () => true),
        locator: pages[0]!.locator,
      },
    ] as any);
    await runtime.createContext(firstId, policy, new AbortController().signal);

    const observed = await runtime.act(firstId, action("screenshot"), new AbortController().signal);

    expect(observed.screenshotDataUrl).toBeUndefined();
    expect(observed.contentHash).toBeUndefined();
    expect(pages[0]!.screenshot).not.toHaveBeenCalled();
  });

  it("denies focused typing when a child frame owns a credential field", async () => {
    const { pages, runtime } = harness();
    vi.mocked(pages[0]!.frames).mockReturnValue([
      {
        evaluate: vi.fn(async () => false),
        locator: vi.fn(() => ({
          evaluate: vi.fn(async () => true),
        })),
      },
    ] as any);
    await runtime.createContext(firstId, policy, new AbortController().signal);

    await expect(
      runtime.act(
        firstId,
        { ...action("type"), value: "not-secret" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("sensitive or credential field");
  });

  it("keeps a frame whose credential check was still running when the recording stopped", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    // The check settles only once the stop has reached the screencast, so the
    // stop arrives while the frame is still being looked at.
    recorder.onStopScreencast(() => checks.settle(false));

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.recording).toMatchObject({ status: "recorded", frames: 2 });
  });

  it("keeps a frame of a page with a credential field outside Strict, unchecked", async () => {
    const { checks, recorder, runtime } = await recordingHarness({ checksFrames: false });
    recorder.frame();

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    // No frame waited on a credential check.
    expect(checks.pending).toBe(0);
    expect(stopped.recording).toMatchObject({ status: "recorded", frames: 2 });
    expect(stopped.recording).toHaveProperty(
      "dataUrl",
      expect.stringMatching(/^data:video\/webm;base64,/),
    );
  });

  it("takes frames at the page's own size at 60 a second when set", async () => {
    const { browser, pages, runtime } = harness();
    const asked: Array<ReadonlyArray<unknown>> = [];
    const pageContext = vi.mocked(browser.newContext).getMockImplementation();
    vi.mocked(browser.newContext).mockImplementation(async (contextOptions) =>
      contextOptions?.offline === true
        ? fakeEncoderContext("V_VP9", asked)
        : pageContext!(contextOptions),
    );
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/start"),
      new AbortController().signal,
    );
    await pages[0]!.setViewportSize({ width: 390, height: 844 });
    const page = pages[0]!;
    const sent: Array<{ readonly method: string; readonly parameters?: unknown }> = [];
    Object.assign(page, {
      context: () => ({
        newCDPSession: async () => ({
          send: vi.fn(async (method: string, parameters?: unknown) => {
            sent.push({ method, parameters });
            return undefined;
          }),
          on: vi.fn(),
          detach: vi.fn(async () => undefined),
        }),
      }),
    });

    await runtime.act(
      firstId,
      { ...action("record-start"), recording: { frameRate: 60, checksFrames: true } },
      new AbortController().signal,
    );

    expect(asked).toEqual([[390, 844, 60]]);
    // The screencast is asked for no size bound: its frames are the page's own size.
    expect(sent.find((entry) => entry.method === "Page.startScreencast")?.parameters).toEqual({
      format: "jpeg",
      quality: 90,
      everyNthFrame: 1,
    });
  });

  it("refuses to record, in words, when the Browser encodes neither VP9 nor VP8", async () => {
    const { browser, runtime } = harness();
    const pageContext = vi.mocked(browser.newContext).getMockImplementation();
    vi.mocked(browser.newContext).mockImplementation(async (contextOptions) =>
      contextOptions?.offline === true ? fakeEncoderContext(null) : pageContext!(contextOptions),
    );
    await runtime.createContext(firstId, policy, new AbortController().signal);
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/start"),
      new AbortController().signal,
    );

    await expect(
      runtime.act(firstId, action("record-start"), new AbortController().signal),
    ).rejects.toBeInstanceOf(BrowserRecordingUnavailableError);
  });

  it("drops a frame whose credential check outlasts the drain bound", async () => {
    const { checks, recorder, runtime, starting } = await recordingHarness({ startFrame: false });
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);
    checks.settle(false);
    await starting;

    expect(stopped.recording).toEqual({ status: "empty" });
  });

  it("ends a recording when the batch opens another tab, and keeps the recorded tab's address", async () => {
    const { checks, recorder, runtime } = await recordingHarness({ recordingId: "recording-1" });
    const ended: Array<readonly [string, string, string | undefined]> = [];
    runtime.onRecordingEnded((contextId, reason, recordingId) =>
      ended.push([String(contextId), reason, recordingId]),
    );
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await runtime.act(
      firstId,
      action("tab-open", "https://example.com/other"),
      new AbortController().signal,
    );

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    // The observation is of the tab in front; the recording is of the one it started on.
    expect(stopped.url).toBe("https://example.com/other");
    expect(stopped.recording).toMatchObject({
      status: "recorded",
      frames: 2,
      truncated: "tab-changed",
      url: "https://example.com/start",
      title: "first",
    });
    // The service hears of the cut as it happens, once, not only at the stop.
    expect(ended).toEqual([[String(firstId), "tab-changed", "recording-1"]]);
  });

  it("ends the screencast when the context closes while a recording waits for its first frame", async () => {
    const { recorder, runtime, session, starting } = await recordingHarness({ startFrame: false });
    await runtime.closeAll();
    await starting;

    expect(session.send).toHaveBeenCalledWith("Page.stopScreencast");
    expect(session.detach).toHaveBeenCalled();
    recorder.frame();
    expect(recorder.looked()).toBe(0);
  });

  it("stops taking frames as the page is handed to the person, and finishes the video without the page", async () => {
    const { checks, recorder, runtime, session } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    const finished = runtime.handOffRecording(firstId, "taken-over");
    // Asked to stop before the hand-off goes on: the call returned already.
    expect(session.send).toHaveBeenCalledWith("Page.stopScreencast");
    expect(await finished).toMatchObject({
      status: "recorded",
      frames: 2,
      truncated: "taken-over",
      url: "https://example.com/start",
    });
    // Nothing is left to stop.
    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);
    expect(stopped.recording).toEqual({ status: "empty" });
    expect(runtime.handOffRecording(firstId, "sign-in")).toBeUndefined();
    // A frame the page paints once it is the person's is never looked at.
    recorder.frame();
    expect(checks.pending).toBe(0);
    expect(recorder.looked()).toBe(1);
  });

  it("ends a recording whose start a hand-off overtook as soon as the start is answered, and keeps no frame of the person's page", async () => {
    const { letScreencastStart, recorder, runtime, session, starting } = await recordingHarness({
      startFrame: false,
      holdScreencastStart: true,
    });
    // The page is handed to the person while the screencast's start is still
    // being answered: nothing is registered to cut yet.
    const finished = runtime.handOffRecording(firstId, "sign-in");
    expect(finished).toBeDefined();
    letScreencastStart();
    const answeredFrom = Date.now();
    await starting;
    // Answered at once, not after the 2 s a start waits for a first frame.
    expect(Date.now() - answeredFrom).toBeLessThan(1_000);
    expect(await finished).toEqual({ status: "empty" });
    expect(session.send).toHaveBeenCalledWith("Page.stopScreencast");
    // Nothing runs on through the hand-off, so nothing is left to stop.
    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);
    expect(stopped.recording).toEqual({ status: "empty" });
    // A frame the page paints once it is the person's is never looked at.
    recorder.frame();
    expect(recorder.looked()).toBe(0);
  });

  it("starts no screencast when the page is handed to the person before the start ran", async () => {
    const { handedOffAsAsked, runtime, session } = await recordingHarness({
      handOffAsAsked: true,
    });
    // The start was still waiting on the tab when the hand-off came.
    expect(handedOffAsAsked).toBeDefined();
    expect(await handedOffAsAsked).toEqual({ status: "empty" });
    expect(session.send).not.toHaveBeenCalledWith("Page.startScreencast", expect.anything());
    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);
    expect(stopped.recording).toEqual({ status: "empty" });
  });

  it("takes no frame from the recorded tab once another is in front", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    await runtime.act(
      firstId,
      action("tab-open", "https://example.com/other"),
      new AbortController().signal,
    );
    recorder.frame();
    checks.settle(false);

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(checks.pending).toBe(0);
    // Only the frame the page sent at the start; the later one was not looked at.
    expect(stopped.recording).toMatchObject({
      status: "recorded",
      frames: 1,
      truncated: "tab-changed",
    });
  });

  it("keeps a recording a bound cut short under the page it showed, not the one the tab moved to", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    // A frame of another size ends the recording, as a resize does.
    recorder.frame(2);
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(2));
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/next"),
      new AbortController().signal,
    );

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.url).toBe("https://example.com/next");
    expect(stopped.recording).toMatchObject({
      status: "recorded",
      frames: 2,
      truncated: "viewport-changed",
      url: "https://example.com/start",
    });
  });

  it("ends a recording at a resize under the page it showed, though no frame of the new size came before the call moved on", async () => {
    const { checks, recorder, runtime, session } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    // The page paints nothing between the resize and the navigation.
    await runtime.act(
      firstId,
      { ...action("resize"), viewport: { width: 390, height: 844 } },
      new AbortController().signal,
    );
    expect(session.send).toHaveBeenCalledWith("Page.stopScreencast");
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/next"),
      new AbortController().signal,
    );

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.url).toBe("https://example.com/next");
    expect(stopped.recording).toMatchObject({
      status: "recorded",
      frames: 2,
      truncated: "viewport-changed",
      url: "https://example.com/start",
    });
  });

  it("keeps recording across a resize that changes only touch", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    await runtime.act(firstId, { ...action("resize"), touch: true }, new AbortController().signal);

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.recording).toMatchObject({ status: "recorded" });
    expect(stopped.recording).not.toHaveProperty("truncated");
  });

  it("keeps recording across a resize that changes no size", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    // A bare resize on a page with nothing emulated, then the size it already has.
    await runtime.act(firstId, action("resize"), new AbortController().signal);
    await runtime.act(
      firstId,
      { ...action("resize"), viewport: { width: 1280, height: 720 } },
      new AbortController().signal,
    );

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.recording).toMatchObject({ status: "recorded" });
    expect(stopped.recording).not.toHaveProperty("truncated");
  });

  it("leaves a recording running when a resize is refused before the page changes size", async () => {
    const { checks, pages, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    // A device scale needs a protocol session this page can no longer open.
    Object.assign(pages[0]!, { context: () => ({ newCDPSession: async () => undefined }) });

    await expect(
      runtime.act(
        firstId,
        { ...action("resize"), viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 },
        new AbortController().signal,
      ),
    ).rejects.toThrow("This Browser cannot emulate a device.");
    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(pages[0]!.setViewportSize).not.toHaveBeenCalledWith({ width: 390, height: 844 });
    expect(stopped.recording).toMatchObject({ status: "recorded" });
    expect(stopped.recording).not.toHaveProperty("truncated");
  });

  it("keeps a recording a frame of another size cut short after a navigation under the page it showed", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/next"),
      new AbortController().signal,
    );
    // The page was resized some other way, and its first frame of the new size
    // is looked at only once the tab is on the next page.
    recorder.frame(2);
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(2));

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.recording).toMatchObject({
      status: "recorded",
      frames: 2,
      truncated: "viewport-changed",
      url: "https://example.com/start",
    });
  });

  it("labels a recording with an address and a title from the same page", async () => {
    const { checks, pages, recorder, runtime } = await recordingHarness();
    const page = pages[0]!;
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/next"),
      new AbortController().signal,
    );
    // The first frame of this page has its title read still pending when the
    // tab moves on to a third page.
    let titleRead = (_title: string) => {};
    vi.mocked(page.title).mockImplementationOnce(
      () => new Promise((resolve) => (titleRead = resolve)),
    );
    const reads = vi.mocked(page.title).mock.calls.length;
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(page.title).toHaveBeenCalledTimes(reads + 1));
    const navigating = runtime.act(
      firstId,
      action("navigate", "https://example.com/third"),
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(page.url()).toBe("https://example.com/third"));
    titleRead("third page");
    await navigating;
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    // A frame of another size, looked at on the third page, cuts the recording.
    recorder.frame(2);
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(2));

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.recording).toMatchObject({
      truncated: "viewport-changed",
      url: "https://example.com/next",
    });
    expect(stopped.recording).not.toHaveProperty("title");
  });

  it("reads a recorded page's title again while the page has none yet", async () => {
    const { checks, pages, recorder, runtime } = await recordingHarness();
    const page = pages[0]!;
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/next"),
      new AbortController().signal,
    );
    // The page sets its title only after its first frame.
    vi.mocked(page.title).mockImplementationOnce(async () => "");
    for (const looked of [1, 2]) {
      recorder.frame();
      await vi.waitFor(() => expect(checks.pending).toBe(1));
      checks.settle(false);
      await vi.waitFor(() => expect(recorder.looked()).toBe(looked));
    }
    recorder.frame(2);
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(3));

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    expect(stopped.recording).toMatchObject({
      truncated: "viewport-changed",
      url: "https://example.com/next",
      title: "first",
    });
  });

  it("reads a recorded page's title once, not for every frame", async () => {
    const { checks, pages, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    const reads = vi.mocked(pages[0]!.title).mock.calls.length;
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(2));

    expect(vi.mocked(pages[0]!.title).mock.calls.length).toBe(reads);
    await runtime.act(firstId, action("record-stop"), new AbortController().signal);
  });

  it("labels a recording that ran on across a navigation with the page it stopped on", async () => {
    const { checks, recorder, runtime } = await recordingHarness();
    recorder.frame();
    await vi.waitFor(() => expect(checks.pending).toBe(1));
    checks.settle(false);
    await vi.waitFor(() => expect(recorder.looked()).toBe(1));
    await runtime.act(
      firstId,
      action("navigate", "https://example.com/next"),
      new AbortController().signal,
    );

    const stopped = await runtime.act(firstId, action("record-stop"), new AbortController().signal);

    // Still recording at the stop, so its last frame is of the page it stopped on.
    expect(stopped.recording).toMatchObject({
      status: "recorded",
      url: "https://example.com/next",
    });
    expect(stopped.recording).not.toHaveProperty("truncated");
  });

  it("reports process death and closes all owned contexts", async () => {
    const { browser, disconnected, runtime } = harness();
    const listener = vi.fn();
    runtime.onProcessExit(listener);
    await runtime.createContext(firstId, policy, new AbortController().signal);
    disconnected();
    expect(listener).toHaveBeenCalledOnce();
    await runtime.closeAll();
    expect(browser.close).not.toHaveBeenCalled();
  });

  it("retains the receipt after disconnect while the browser group survives", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-browser-receipts-"));
    try {
      const { browser, disconnected, runtime } = harnessWithReceipt({
        receiptDirectory,
        processGroupExists: () => true,
      });
      await runtime.createContext(firstId, policy, new AbortController().signal);
      expect(await readdir(receiptDirectory)).toHaveLength(1);
      disconnected();
      await runtime.closeAll();
      expect(browser.close).not.toHaveBeenCalled();
      expect(await readdir(receiptDirectory)).toHaveLength(1);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("removes the receipt when a tracked launch fails after the browser group exits", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-browser-receipts-"));
    try {
      const runtime = new PlaywrightBrowserRuntime({
        executableCandidates: ["/browser"],
        executable: vi.fn(async () => true),
        launch: vi.fn(async (_path, onProcessStarted) => {
          await onProcessStarted?.({ pid: 4321, exited: Promise.resolve() });
          throw new Error("browser connection failed");
        }),
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
        processGroupExists: () => false,
      });

      await expect(
        runtime.createContext(firstId, policy, new AbortController().signal),
      ).rejects.toThrow("browser connection failed");
      expect(await readdir(receiptDirectory)).toHaveLength(0);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });
  describe("watching a headless page", () => {
    async function watchedPage() {
      const fixture = harness();
      await fixture.runtime.createContext(firstId, policy, new AbortController().signal);
      await fixture.runtime.act(
        firstId,
        action("navigate", "https://example.com/start"),
        new AbortController().signal,
      );
      vi.mocked(fixture.pages[0]!.screenshot).mockClear();
      return fixture;
    }

    it("shares one picture of the page between watchers and a device's hold", async () => {
      const { pages, runtime } = await watchedPage();
      const signal = new AbortController().signal;
      const [first, second] = await Promise.all([
        runtime.watchFrame(firstId, { protectCredentials: false }, signal),
        runtime.watchFrame(firstId, { protectCredentials: false }, signal),
      ]);
      expect(first).toMatchObject({
        status: "frame",
        frame: { jpegBase64: "AQID", viewport: { width: 1280, height: 720 } },
      });
      expect(second).toEqual(first);
      expect(pages[0]!.screenshot).toHaveBeenCalledTimes(1);
    });

    it("withholds a watcher's picture of a credential page only under Strict", async () => {
      const { pages, runtime } = await watchedPage();
      vi.mocked(pages[0]!.frames).mockReturnValue([
        { evaluate: vi.fn(async () => true), locator: pages[0]!.locator },
      ] as any);
      const signal = new AbortController().signal;
      await expect(
        runtime.watchFrame(firstId, { protectCredentials: true }, signal),
      ).resolves.toEqual({ status: "withheld", reason: "private-custody" });
      expect(pages[0]!.screenshot).not.toHaveBeenCalled();
      await expect(
        runtime.watchFrame(firstId, { protectCredentials: false }, signal),
      ).resolves.toMatchObject({ status: "frame" });
    });

    it("withholds a watcher's picture under Strict when the page shows a credential field once it is taken", async () => {
      const { pages, runtime } = await watchedPage();
      let checks = 0;
      // Clear before the capture, a sign-in form after it: the page moved on
      // between the first check and the picture.
      vi.mocked(pages[0]!.frames).mockReturnValue([
        { evaluate: vi.fn(async () => (checks += 1) > 1), locator: pages[0]!.locator },
      ] as any);
      await expect(
        runtime.watchFrame(firstId, { protectCredentials: true }, new AbortController().signal),
      ).resolves.toEqual({ status: "withheld", reason: "private-custody" });
      expect(pages[0]!.screenshot).toHaveBeenCalledTimes(1);
    });

    it("withholds a watcher's picture when the page navigated while it was taken", async () => {
      const { pages, runtime } = await watchedPage();
      vi.mocked(pages[0]!.screenshot).mockImplementationOnce(async () => {
        vi.mocked(pages[0]!.url).mockReturnValue("https://example.com/sign-in");
        return new Uint8Array([1, 2, 3]) as never;
      });
      await expect(
        runtime.watchFrame(firstId, { protectCredentials: false }, new AbortController().signal),
      ).resolves.toEqual({ status: "withheld", reason: "outside-document" });
    });
  });
});

function harnessWithReceipt(options: {
  readonly receiptDirectory: string;
  readonly processGroupExists: (pid: number) => boolean;
}) {
  const pages = [fakePage("first")];
  const contexts: PlaywrightContextPort[] = [
    {
      route: vi.fn(async () => undefined),
      routeWebSocket: vi.fn(async () => undefined),
      on: vi.fn(),
      newPage: vi.fn(async () => pages[0]!),
      close: vi.fn(async () => undefined),
    },
  ];
  let disconnected: (() => void) | undefined;
  const browser: PlaywrightBrowserPort = {
    pid: 4321,
    newContext: vi.fn(async () => contexts.shift()!),
    newBrowserCDPSession: vi.fn(async () => fakeProtocolSession()),
    close: vi.fn(async () => undefined),
    on: (_event, listener) => {
      disconnected = listener;
    },
  };
  const runtime = new PlaywrightBrowserRuntime({
    executableCandidates: ["/browser"],
    executable: vi.fn(async () => true),
    launch: vi.fn(async (_path, onProcessStarted) => {
      await onProcessStarted?.({ pid: 4321, exited: Promise.resolve() });
      return browser;
    }),
    receiptDirectory: options.receiptDirectory,
    processIdentity: async () => `sha256:${"a".repeat(64)}`,
    processGroupExists: options.processGroupExists,
    shutdownTimeoutMs: 1,
  });
  return { browser, disconnected: () => disconnected?.(), runtime };
}

/** A context recording its page, each frame's credential check held open until a test settles it. */
async function recordingHarness(
  options: {
    readonly startFrame?: boolean;
    /** Outside Strict the service asks for no frame check. */
    readonly checksFrames?: boolean;
    /** The screencast's start is answered only once the test lets it. */
    readonly holdScreencastStart?: boolean;
    /** Hand the page to the person as the start is asked, before any of it ran. */
    readonly handOffAsAsked?: boolean;
    /** The id the service gives the recording it starts. */
    readonly recordingId?: string;
  } = {},
) {
  let letScreencastStart = () => {};
  const screencastStarts = new Promise<void>((resolve) => {
    letScreencastStart = resolve;
  });
  const { browser, contexts, pages, runtime } = harness();
  // The encoder's blank page opens in a context of its own with no network.
  const pageContext = vi.mocked(browser.newContext).getMockImplementation();
  vi.mocked(browser.newContext).mockImplementation(async (contextOptions) =>
    contextOptions?.offline === true ? fakeEncoderContext() : pageContext!(contextOptions),
  );
  // Each look at the clock is a later frame interval, so every frame sent is
  // encoded rather than replaced by the next within one interval.
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 50));
  const page = pages[0]!;
  const waiting: Array<(sensitive: boolean) => void> = [];
  // Only a frame's check is held: the page's own observations answer at once.
  let holdNextCheck = false;
  const checks = {
    get pending() {
      return waiting.length;
    },
    settle(sensitive: boolean) {
      for (const resolve of waiting.splice(0)) resolve(sensitive);
    },
  };
  vi.mocked(page.frames).mockReturnValue([
    {
      evaluate: vi.fn(async () => {
        if (!holdNextCheck) return false;
        holdNextCheck = false;
        return new Promise((resolve) => waiting.push(resolve));
      }),
      locator: page.locator,
    },
  ] as any);
  let stopScreencast = () => {};
  const listeners = new Map<string, (parameters: unknown) => void>();
  const frameListener = () => listeners.get("Page.screencastFrame");
  const session = {
    send: vi.fn(async (method: string) => {
      if (method === "Page.stopScreencast") stopScreencast();
      // The navigation guard opens first; it needs the frame tree to attach.
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "frame-main", url: "about:blank" } } };
      }
      if (method === "Target.getTargetInfo") {
        return { targetInfo: { browserContextId: "bc" } };
      }
      // A page that does not repaint sends one frame as the screencast starts,
      // and starting a recording waits for it to be looked at.
      // It is a frame of the video, so a test that sends one more keeps two.
      if (method === "Page.startScreencast" && options.holdScreencastStart === true) {
        await screencastStarts;
      }
      if (method === "Page.startScreencast" && options.startFrame !== false) {
        queueMicrotask(() =>
          frameListener()?.({
            data: screencastFrame(),
            sessionId: 0,
          }),
        );
      }
      return undefined;
    }),
    on: vi.fn((event: string, listener: (parameters: unknown) => void) => {
      listeners.set(event, listener);
    }),
    detach: vi.fn(async () => undefined),
  };
  Object.assign(page, { context: () => ({ newCDPSession: async () => session }) });
  await runtime.createContext(
    firstId,
    { ...policy, maxConcurrentTabs: 2 },
    new AbortController().signal,
  );
  // A tab the batch opens is the harness's second page.
  vi.mocked(contexts[0]!.newPage).mockResolvedValue(pages[1]!);
  await runtime.act(
    firstId,
    action("navigate", "https://example.com/start"),
    new AbortController().signal,
  );
  const starting = runtime.act(
    firstId,
    {
      ...action("record-start"),
      ...(options.checksFrames === undefined && options.recordingId === undefined
        ? {}
        : {
            recording: {
              frameRate: 30,
              checksFrames: options.checksFrames ?? true,
              ...(options.recordingId === undefined ? {} : { id: options.recordingId }),
            },
          }),
    },
    new AbortController().signal,
  );
  const handedOffAsAsked =
    options.handOffAsAsked === true ? runtime.handOffRecording(firstId, "taken-over") : undefined;
  if (options.handOffAsAsked === true) {
    await starting;
  } else if (options.startFrame === false || options.holdScreencastStart === true) {
    // Registered once the screencast is asked for; the wait for a first frame follows.
    await vi.waitFor(() =>
      expect(session.send).toHaveBeenCalledWith("Page.startScreencast", expect.anything()),
    );
  } else {
    await starting;
  }
  const recorder = {
    /** Send a frame `width` pixels wide; a different width is a resized page. */
    frame(width = 1) {
      // Outside Strict a frame takes no check, so none is held for it.
      holdNextCheck = options.checksFrames !== false;
      frameListener()?.({
        data: screencastFrame(width),
        sessionId: 1,
      });
    },
    /** How many frames the runtime has finished looking at. */
    looked() {
      // The frame sent at the start is not one a test sent.
      return (
        session.send.mock.calls.filter(([method]) => method === "Page.screencastFrameAck").length -
        (options.startFrame === false ? 0 : 1)
      );
    },
    onStopScreencast(listener: () => void) {
      stopScreencast = listener;
    },
  };
  return {
    checks,
    handedOffAsAsked,
    letScreencastStart,
    pages,
    recorder,
    runtime,
    session,
    starting,
  };
}

let framesSent = 0;

/**
 * A screencast frame `width` pixels wide: a JPEG's start and frame header,
 * then a count, so each frame differs as a repainting page's do.
 */
function screencastFrame(width = 1): string {
  framesSent += 1;
  return Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    0x00,
    0x01,
    width >> 8,
    width & 0xff,
    0x03,
    ...Array.from({ length: 9 }, () => 0),
    framesSent & 0xff,
  ]).toString("base64");
}

/**
 * The encoder page's context: it answers the encoder's protocol calls the way
 * the Browser's own encoder does, reading each frame's width back so a frame
 * of another width is a resized page.
 */
function fakeEncoderContext(
  codec: "V_VP9" | null = "V_VP9",
  /** Each `supported` question the encoder was asked: width, height, frame rate. */
  asked: Array<ReadonlyArray<unknown>> = [],
): PlaywrightContextPort {
  let firstWidth: number | undefined;
  const session = {
    send: vi.fn(async (method: string, parameters?: Record<string, unknown>) => {
      if (method === "Runtime.evaluate") return { result: { objectId: "encoder" } };
      if (method !== "Runtime.callFunctionOn") return undefined;
      const declaration = String(parameters?.functionDeclaration);
      const values = ((parameters?.arguments ?? []) as ReadonlyArray<{ value: unknown }>).map(
        (argument) => argument.value,
      );
      if (declaration.includes("this.supported(")) {
        asked.push(values);
        return { result: { value: codec } };
      }
      if (declaration.includes("this.finish(")) {
        return { result: { value: { status: "encoded", chunks: [] } } };
      }
      const header = Buffer.from(String(values[0]), "base64");
      const width = header.readUInt16BE(9);
      firstWidth ??= width;
      if (width !== firstWidth)
        return { result: { value: { status: "resized", width, height: 1 } } };
      return {
        result: {
          value: {
            status: "encoded",
            width,
            height: 1,
            chunks: [{ data: "AAAA", timestampMs: values[2], keyFrame: values[3] }],
          },
        },
      };
    }),
    on: vi.fn(),
    detach: vi.fn(async () => undefined),
  };
  const page = {
    goto: vi.fn(async () => undefined),
    context: () => ({ newCDPSession: async () => session }),
  };
  return {
    route: vi.fn(async () => undefined),
    routeWebSocket: vi.fn(async () => undefined),
    on: vi.fn(),
    newPage: vi.fn(async () => page),
    close: vi.fn(async () => undefined),
  } as unknown as PlaywrightContextPort;
}

describe("bounded headless element feedback", () => {
  async function feedbackFixture() {
    const f = harness();
    await f.runtime.createContext(firstId, policy, new AbortController().signal);
    const page = f.pages[0]!;
    await page.goto("https://example.com/page");
    let absent = false;
    let screenshot: (() => Promise<unknown>) | undefined;
    const send = vi.fn(async (method: string): Promise<unknown> => {
      switch (method) {
        case "Page.getFrameTree":
          return { frameTree: { frame: { id: "top", loaderId: "document-1", url: page.url() } } };
        case "Target.getTargetInfo":
          return { targetInfo: { browserContextId: "bc" } };
        case "Page.getLayoutMetrics":
          return {
            cssVisualViewport: {
              clientWidth: 1280,
              clientHeight: 720,
              pageX: 0,
              pageY: 0,
              offsetX: 0,
              offsetY: 0,
              scale: 1,
            },
          };
        case "DOM.getDocument":
          return { root: { nodeName: "#document", children: [] } };
        case "DOM.getNodeForLocation":
          return { frameId: "top", backendNodeId: 42 };
        case "Page.createIsolatedWorld":
          return { executionContextId: 7 };
        case "Runtime.evaluate":
          return {
            result: {
              value: {
                title: "Example",
                read: absent
                  ? null
                  : {
                      element: {
                        selector: "#save",
                        text: "Save changes",
                        bounds: { x: 0.25, y: 0.5, width: 0.1, height: 0.05 },
                      },
                      context: {
                        viewport: { width: 1280, height: 720 },
                        tag: "button",
                        ancestors: ["main"],
                        children: [],
                        styles: [{ property: "color", value: "black" }],
                        omissions: [],
                      },
                      cropBounds: { x: 296, y: 336, width: 176, height: 84 },
                      cropBlocked: false,
                    },
              },
            },
          };
        case "Page.captureScreenshot":
          return screenshot?.() ?? { data: "/9j/AA==" };
        default:
          throw Error("Unexpected protocol method");
      }
    });
    const detach = vi.fn(async () => undefined);
    const session = { send, detach };
    const open = vi.fn(async () => session);
    page.context = () => ({ newCDPSession: open });
    return {
      ...f,
      page,
      send,
      detach,
      open,
      session,
      absent: () => {
        absent = true;
      },
      screenshot: (effect: () => Promise<unknown>) => {
        screenshot = effect;
      },
    };
  }

  it("uses the shared bounded DOM/style/crop sequence on a dedicated session", async () => {
    const f = await feedbackFixture();
    const result = await f.runtime.describePoint(
      firstId,
      { x: 0.3, y: 0.52 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "described",
      cropDataUrl: "data:image/jpeg;base64,/9j/AA==",
      element: {
        selector: "#save",
        context: {
          captureId: expect.stringMatching(/^[a-f0-9]{64}$/),
          styles: [{ property: "color", value: "black" }],
        },
      },
    });
    expect(f.send).toHaveBeenCalledWith("Page.captureScreenshot", {
      format: "jpeg",
      quality: 60,
      captureBeyondViewport: false,
      clip: { x: 296, y: 336, width: 176, height: 84, scale: 1 },
    });
    expect(f.page.screenshot).not.toHaveBeenCalled();
    expect(f.detach).toHaveBeenCalledOnce();
    await f.runtime.closeAll();
  });

  it("reports no element without creating a picture", async () => {
    const f = await feedbackFixture();
    f.absent();
    expect(
      await f.runtime.describePoint(firstId, { x: 0.3, y: 0.52 }, new AbortController().signal),
    ).toEqual({ status: "no-element" });
    expect(f.send.mock.calls.some(([method]) => method === "Page.captureScreenshot")).toBe(false);
    expect(f.detach).toHaveBeenCalledOnce();
    await f.runtime.closeAll();
  });

  it("retains bounded context and an honest omission when the crop fails", async () => {
    const f = await feedbackFixture();
    f.screenshot(async () => {
      throw Error("Unavailable");
    });
    const result = await f.runtime.describePoint(
      firstId,
      { x: 0.3, y: 0.52 },
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "described",
      element: { context: { omissions: ["crop-unavailable"] } },
    });
    expect("cropDataUrl" in result).toBe(false);
    await f.runtime.closeAll();
  });

  it("pauses credential observations before DOM or crop reads", async () => {
    const f = await feedbackFixture();
    vi.mocked(f.page.frames()[0]!.evaluate).mockResolvedValue(true);
    expect(
      await f.runtime.describePoint(firstId, { x: 0.3, y: 0.52 }, new AbortController().signal),
    ).toEqual({ status: "unavailable", reason: "observation-paused" });
    expect(f.send).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(f.detach).toHaveBeenCalledOnce());
    await f.runtime.closeAll();
  });

  it("settles an ignored crop abort without publishing a late result", async () => {
    const f = await feedbackFixture();
    const held = Promise.withResolvers<unknown>();
    f.screenshot(() => held.promise);
    const abort = new AbortController();
    const pending = f.runtime.describePoint(firstId, { x: 0.3, y: 0.52 }, abort.signal);
    await vi.waitFor(() =>
      expect(f.send.mock.calls.some(([method]) => method === "Page.captureScreenshot")).toBe(true),
    );
    abort.abort();
    await expect(pending).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
    held.resolve({ data: "/9j/AA==" });
    expect(f.detach).toHaveBeenCalledOnce();
    await f.runtime.closeAll();
  });

  it("releases a dedicated session that opens after its request retired", async () => {
    const f = await feedbackFixture();
    const held = Promise.withResolvers<typeof f.session>();
    f.open.mockImplementation(() => held.promise);
    const abort = new AbortController();
    const pending = f.runtime.describePoint(firstId, { x: 0.3, y: 0.52 }, abort.signal);
    await vi.waitFor(() => expect(f.open).toHaveBeenCalledOnce());
    abort.abort();
    await expect(pending).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
    held.resolve(f.session);
    await vi.waitFor(() => expect(f.detach).toHaveBeenCalledOnce());
    expect(f.send).not.toHaveBeenCalled();
    await f.runtime.closeAll();
  });
});

describe("a headless pick inside a frame in another process", () => {
  async function framedFixture() {
    const f = harness();
    await f.runtime.createContext(firstId, policy, new AbortController().signal);
    const page = f.pages[0]!;
    await page.goto("https://example.com/page");
    const childFrame = { evaluate: vi.fn(async () => false) };
    vi.mocked(page.frames).mockReturnValue([page.frames()[0]!, childFrame] as never);
    const child = { id: "child", loaderId: "child-document", url: "https://widgets.example.net/" };
    let childTree: () => Promise<unknown> = async () => ({ frameTree: { frame: child } });
    const protocol = (inChild: boolean) =>
      vi.fn(async (method: string, parameters?: Record<string, unknown>): Promise<unknown> => {
        switch (method) {
          case "Page.getFrameTree":
            return inChild
              ? childTree()
              : { frameTree: { frame: { id: "top", loaderId: "document-1", url: page.url() } } };
          case "Page.getLayoutMetrics":
            return {
              cssVisualViewport: {
                clientWidth: 640,
                clientHeight: 480,
                pageX: 0,
                pageY: 0,
                scale: 1,
              },
            };
          case "DOM.getNodeForLocation":
            return { frameId: "top", backendNodeId: 7 };
          case "Page.createIsolatedWorld":
            return { executionContextId: inChild ? 11 : 10 };
          case "DOM.describeNode":
            return { node: { frameId: "child", backendNodeId: 5 } };
          case "Runtime.releaseObjectGroup":
            return {};
          case "Runtime.evaluate": {
            if (parameters?.returnByValue === false) return { result: { objectId: "kept" } };
            if (String(parameters?.expression).startsWith("(() => { const frame"))
              return {
                result: { value: { x: 100, y: 50, scaleX: 1, scaleY: 1, width: 300, height: 200 } },
              };
            if (!inChild) return { result: { value: { title: "App", read: { frame: true } } } };
            return {
              result: {
                value: {
                  title: "Panel",
                  read: {
                    element: {
                      selector: "#buy",
                      role: "button",
                      bounds: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
                    },
                    context: {
                      viewport: { width: 300, height: 200 },
                      tag: "button",
                      ancestors: [],
                      children: [],
                      styles: [],
                      omissions: [],
                    },
                    cropBounds: { x: 0, y: 0, width: 10, height: 10 },
                    cropBlocked: false,
                    markup: { html: '<button id="buy">Buy</button>', truncated: false },
                  },
                },
              },
            };
          }
          default:
            throw Error(`Unexpected protocol method ${method}`);
        }
      });
    const pageSession = { send: protocol(false), detach: vi.fn(async () => undefined) };
    const childSession = { send: protocol(true), detach: vi.fn(async () => undefined) };
    page.context = () => ({
      newCDPSession: vi.fn(async (target: unknown) =>
        target === childFrame ? childSession : pageSession,
      ),
    });
    return {
      ...f,
      childSession,
      pageSession,
      holdChildTree: (next: () => Promise<unknown>) => {
        childTree = next;
      },
    };
  }

  it("reads the element through the frame's own session and releases every session", async () => {
    const f = await framedFixture();
    expect(
      await f.runtime.describePoint(
        firstId,
        { x: 0.3, y: 0.3 },
        new AbortController().signal,
        undefined,
        true,
      ),
    ).toMatchObject({
      status: "described",
      element: { selector: "#buy" },
      frameUrl: "https://widgets.example.net/",
    });
    expect(f.childSession.send).toHaveBeenCalledWith("Page.createIsolatedWorld", expect.anything());
    expect(f.pageSession.detach).toHaveBeenCalledOnce();
    expect(f.childSession.detach).toHaveBeenCalled();
    await f.runtime.closeAll();
  });

  it("releases a frame's session that answers after the pick ended", async () => {
    const f = await framedFixture();
    const held = Promise.withResolvers<unknown>();
    let asked = false;
    f.holdChildTree(() => {
      asked = true;
      return held.promise;
    });
    const abort = new AbortController();
    const pending = f.runtime.describePoint(
      firstId,
      { x: 0.3, y: 0.3 },
      abort.signal,
      undefined,
      true,
    );
    await vi.waitFor(() => expect(asked).toBe(true));
    abort.abort();
    await expect(pending).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
    held.resolve({
      frameTree: {
        frame: { id: "child", loaderId: "child-document", url: "https://widgets.example.net/" },
      },
    });
    await vi.waitFor(() => expect(f.childSession.detach).toHaveBeenCalledOnce());
    expect(f.childSession.send).not.toHaveBeenCalledWith(
      "Page.createIsolatedWorld",
      expect.anything(),
    );
    await f.runtime.closeAll();
  });

  it("forgets the element the page's world kept even when the pick was cut off", async () => {
    const f = await framedFixture();
    let asked = false;
    f.holdChildTree(() => {
      asked = true;
      return new Promise<unknown>(() => undefined);
    });
    const abort = new AbortController();
    const pending = f.runtime.describePoint(
      firstId,
      { x: 0.3, y: 0.3 },
      abort.signal,
      undefined,
      true,
    );
    // The top page's world kept the frame element before the frame was asked for.
    await vi.waitFor(() => expect(asked).toBe(true));
    abort.abort();
    await expect(pending).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
    expect(f.pageSession.send).toHaveBeenCalledWith("Runtime.evaluate", {
      contextId: 10,
      returnByValue: true,
      expression: "delete globalThis.octantPickedElement",
    });
    // It left before the pick's cleanup detached the session it went on.
    const forgotten = f.pageSession.send.mock.calls.findIndex(
      ([, parameters]) => parameters?.expression === "delete globalThis.octantPickedElement",
    );
    expect(f.pageSession.send.mock.invocationCallOrder[forgotten]).toBeLessThan(
      f.pageSession.detach.mock.invocationCallOrder[0] ?? 0,
    );
    await f.runtime.closeAll();
  });

  it("releases a frame's session that never answers once the pick ends", async () => {
    const f = await framedFixture();
    let asked = false;
    f.holdChildTree(() => {
      asked = true;
      return new Promise<unknown>(() => undefined);
    });
    const abort = new AbortController();
    const pending = f.runtime.describePoint(
      firstId,
      { x: 0.3, y: 0.3 },
      abort.signal,
      undefined,
      true,
    );
    await vi.waitFor(() => expect(asked).toBe(true));
    abort.abort();
    await expect(pending).resolves.toEqual({ status: "unavailable", reason: "page-changed" });
    await vi.waitFor(() => expect(f.childSession.detach).toHaveBeenCalledOnce());
    await f.runtime.closeAll();
  });
});

describe("the headless page-started navigation guard", () => {
  const local = "http://127.0.0.1:4101/";
  const otherLocal = "http://192.168.1.5:4101/";

  async function guardedTab() {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, { ...policy, allowedOrigins: ["*"] }, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No fixture page");
    const session = guardSession(page);
    const start = (url: string, networkId: string, frameId = "frame-main") =>
      pausedDocument(session, {
        requestId: `req-${networkId}`,
        url,
        frameId,
        networkId,
      });
    const hop = (url: string, networkId: string, requestId: string, frameId = "frame-main") =>
      pausedDocument(session, {
        requestId,
        url,
        frameId,
        networkId,
        redirectedRequestId: `prior-${requestId}`,
      });
    const commit = (url: string) =>
      session.emit("Page.frameNavigated", { frame: { id: "frame-main", url } });
    const continued = () =>
      sentCalls(session, "Fetch.continueRequest").map((parameters) => parameters?.requestId);
    const failed = () =>
      sentCalls(session, "Fetch.fulfillRequest").map((parameters) => parameters?.requestId);
    return { ...f, signal, page, session, start, hop, commit, continued, failed };
  }

  it("follows the load the agent named but refuses the page's own start onto this computer", async () => {
    const f = await guardedTab();
    vi.mocked(f.page.goto).mockImplementationOnce(async (url) => {
      pausedDocument(f.session, {
        requestId: "named-1",
        url,
        frameId: "frame-main",
        networkId: "n1",
      });
      f.commit(url);
    });
    await f.runtime.act(firstId, action("navigate", local), f.signal);
    expect(f.continued()).toContain("named-1");
    expect(f.failed()).toEqual([]);

    f.start(otherLocal, "n2");
    expect(f.failed()).toContain("req-n2");
    await f.runtime.closeAll();
  });

  it("follows the named load's own redirect onto this computer but acquires no continuation", async () => {
    const f = await guardedTab();
    vi.mocked(f.page.goto).mockImplementationOnce(async (url) => {
      pausedDocument(f.session, {
        requestId: "named-1",
        url,
        frameId: "frame-main",
        networkId: "n1",
      });
      pausedDocument(f.session, {
        requestId: "named-hop",
        url: local,
        frameId: "frame-main",
        networkId: "n1",
        redirectedRequestId: "named-1",
      });
      f.commit(local);
    });
    await f.runtime.act(firstId, action("navigate", "https://short.example/"), f.signal);
    expect(f.continued()).toContain("named-hop");

    f.start(`${local}next`, "n2");
    expect(f.failed()).toContain("req-n2");
    await f.runtime.closeAll();
  });

  it("lets the explicitly opened local document continue on its exact origin only", async () => {
    const f = await guardedTab();
    vi.mocked(f.page.goto).mockImplementationOnce(async (url) => {
      pausedDocument(f.session, {
        requestId: "named-1",
        url,
        frameId: "frame-main",
        networkId: "n1",
      });
      f.commit(local);
    });
    await f.runtime.act(firstId, action("navigate", local), f.signal);

    f.start(`${local}next`, "n2");
    expect(f.continued()).toContain("req-n2");
    f.hop(`${local}deeper`, "n2", "hop-1");
    expect(f.continued()).toContain("hop-1");
    // A chain that hops off the exact origin ends; it cannot hop back.
    f.hop("https://moved.example.net/", "n2", "hop-2");
    expect(f.continued()).toContain("hop-2");
    f.hop(`${local}back`, "n2", "hop-3");
    expect(f.failed()).toContain("hop-3");
    f.start("http://127.0.0.1:9999/", "n3");
    expect(f.failed()).toContain("req-n3");
    await f.runtime.closeAll();
  });

  it("never lets a subframe continue the local document's chain", async () => {
    const f = await guardedTab();
    vi.mocked(f.page.goto).mockImplementationOnce(async (url) => {
      pausedDocument(f.session, {
        requestId: "named-1",
        url,
        frameId: "frame-main",
        networkId: "n1",
      });
      f.commit(local);
    });
    await f.runtime.act(firstId, action("navigate", local), f.signal);

    f.start(local, "n2", "frame-sub");
    expect(f.failed()).toContain("req-n2");
    await f.runtime.closeAll();
  });

  it("refuses a committed frame's own hop onto this computer at the context route", async () => {
    const f = await guardedTab();
    const abort = vi.fn(async () => undefined);
    const continueRequest = vi.fn(async () => undefined);
    const route = (frame: unknown) =>
      f.routeHandlers[0]!({
        abort,
        continue: continueRequest,
        request: () => ({
          isNavigationRequest: () => true,
          url: () => local,
          frame,
        }),
      });
    // A frame committed out of process moves outside the tab's protocol
    // guard; the route never treats it as covered.
    await route(() => ({ page: () => f.page, parentFrame: () => ({}) }));
    expect(abort).toHaveBeenCalledOnce();
    // The tab's own main-frame hop still belongs to the document guard.
    await route(() => ({ page: () => f.page, parentFrame: () => null }));
    expect(continueRequest).toHaveBeenCalledOnce();
    // A page the host never adopted stays unguarded even as a main frame.
    await route(() => ({ page: () => fakePage("popup"), parentFrame: () => null }));
    expect(abort).toHaveBeenCalledTimes(2);
    await f.runtime.closeAll();
  });

  it("refuses a document request the guard could not judge", async () => {
    const f = await guardedTab();
    f.session.emit("Fetch.requestPaused", {
      requestId: "unjudgeable",
      frameId: "frame-main",
      networkId: "n1",
      get request() {
        throw new Error("unreadable event");
      },
    });
    expect(f.failed()).toContain("unjudgeable");
    await f.runtime.closeAll();
  });

  it("does not hand over a context whose first tab the guard could not attach to", async () => {
    const f = harness();
    const page = f.pages[0];
    if (page === undefined) throw new Error("No fixture page");
    page.context = () => ({
      newCDPSession: vi.fn(async (): Promise<never> => {
        throw new Error("protocol unavailable");
      }),
    });
    await expect(
      f.runtime.createContext(
        firstId,
        { ...policy, allowedOrigins: ["*"] },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    await expect(
      f.runtime.act(firstId, action("navigate", local), new AbortController().signal),
    ).rejects.toThrow();
    expect(vi.mocked(page.close)).toHaveBeenCalled();
  });
});

describe("the browser-wide document guard", () => {
  const local = "http://127.0.0.1:4101/";

  async function guardedTab() {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, { ...policy, allowedOrigins: ["*"] }, signal);
    // The browser-wide handler resolves targets asynchronously, so an emitted
    // pause lands in `sent` one tick later.
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const pause = (paused: {
      requestId: string;
      url: string;
      frameId?: string;
      redirectedRequestId?: string;
    }) => pausedDocument(f.browserSession, paused);
    const continued = () =>
      sentCalls(f.browserSession, "Fetch.continueRequest").map(
        (parameters) => parameters?.requestId,
      );
    const refused = () =>
      sentCalls(f.browserSession, "Fetch.fulfillRequest").map(
        (parameters) => parameters?.requestId,
      );
    return { ...f, signal, flush, pause, continued, refused };
  }

  it("arms its session before the first context opens", async () => {
    const f = await guardedTab();
    expect(sentCalls(f.browserSession, "Fetch.enable")).toEqual([
      { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] },
    ]);
    expect(vi.mocked(f.browser.newBrowserCDPSession)).toHaveBeenCalledOnce();
    await f.runtime.closeAll();
  });

  it("defers a guarded tab's own main frame to the tab's guard", async () => {
    const f = await guardedTab();
    f.pause({ requestId: "r1", url: local, frameId: "frame-main" });
    await f.flush();
    expect(f.continued()).toContain("r1");
    // It never resolves the frame: the tab's own session is judging this hop.
    expect(sentCalls(f.browserSession, "Target.getTargetInfo")).toEqual([]);
    await f.runtime.closeAll();
  });

  it("refuses an out-of-process frame's redirect hop onto this computer", async () => {
    const f = await guardedTab();
    f.browserTargets.set("frame-oopif", { browserContextId: "bc" });
    f.pause({
      requestId: "r1",
      url: "https://away.example.net/",
      frameId: "frame-oopif",
    });
    f.pause({
      requestId: "r2",
      url: local,
      frameId: "frame-oopif",
      redirectedRequestId: "r1",
    });
    await f.flush();
    expect(f.continued()).toContain("r1");
    expect(f.refused()).toContain("r2");
    await f.runtime.closeAll();
  });

  it("admits an out-of-process frame's hop to the context's only origin", async () => {
    const f = harness();
    await f.runtime.createContext(
      firstId,
      { ...policy, allowedOrigins: ["http://127.0.0.1:4101"] },
      new AbortController().signal,
    );
    f.browserTargets.set("frame-oopif", { browserContextId: "bc" });
    pausedDocument(f.browserSession, { requestId: "r1", url: local, frameId: "frame-oopif" });
    pausedDocument(f.browserSession, {
      requestId: "r2",
      url: "http://192.168.1.5:4101/",
      frameId: "frame-oopif",
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(
      sentCalls(f.browserSession, "Fetch.continueRequest").map(
        (parameters) => parameters?.requestId,
      ),
    ).toContain("r1");
    expect(
      sentCalls(f.browserSession, "Fetch.fulfillRequest").map(
        (parameters) => parameters?.requestId,
      ),
    ).toContain("r2");
    await f.runtime.closeAll();
  });

  it("continues a frame that is not a target of its own", async () => {
    const f = await guardedTab();
    // An in-process subframe's id resolves to no target; the tab's page
    // session already judges it.
    f.pause({ requestId: "r1", url: local, frameId: "frame-sub" });
    await f.flush();
    expect(f.continued()).toContain("r1");
    await f.runtime.closeAll();
  });

  it("refuses a hop onto this computer from a context it does not own", async () => {
    const f = await guardedTab();
    f.browserTargets.set("frame-popup", { browserContextId: "bc-elsewhere" });
    f.pause({ requestId: "r1", url: local, frameId: "frame-popup" });
    f.pause({ requestId: "r2", url: "https://away.example.net/", frameId: "frame-popup" });
    await f.flush();
    expect(f.refused()).toContain("r1");
    expect(f.continued()).toContain("r2");
    await f.runtime.closeAll();
  });

  it("refuses a document request the guard could not judge", async () => {
    const f = await guardedTab();
    f.browserSession.emit("Fetch.requestPaused", {
      requestId: "unjudgeable",
      frameId: "frame-oopif",
      get request() {
        throw new Error("unreadable event");
      },
    });
    await f.flush();
    expect(f.refused()).toContain("unjudgeable");
    await f.runtime.closeAll();
  });

  it("fails the launch rather than run a browser it cannot guard", async () => {
    const f = harness();
    const openBrowserSession = vi.mocked(f.browser.newBrowserCDPSession);
    if (openBrowserSession === undefined) throw new Error("No browser session fixture");
    openBrowserSession.mockImplementationOnce(async () => {
      throw new Error("protocol unavailable");
    });
    await expect(
      f.runtime.createContext(
        firstId,
        { ...policy, allowedOrigins: ["*"] },
        new AbortController().signal,
      ),
    ).rejects.toThrow("protocol unavailable");
    expect(vi.mocked(f.browser.close)).toHaveBeenCalled();
    expect(vi.mocked(f.browser.newContext)).not.toHaveBeenCalled();
  });
});

describe("headless scoped page script inspection", () => {
  const owner = {
    windowId: "win-1" as never,
    threadId: "thread-1" as never,
  };

  function prepareCommand(expectedUrl: string) {
    return {
      operation: "prepare" as const,
      contextId: firstId,
      owner,
      expectedUrl,
      source: "return 42;",
      requiresClearPage: true,
    };
  }

  it("refuses closed shadow roots, embed/object elements, and missing CDP coverage for scoped scripts", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, policy, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No fixture page");
    await page.goto("https://example.com/page");

    let domDocument: unknown = {
      root: {
        nodeName: "#document",
        children: [{ nodeName: "HTML", children: [{ nodeName: "BODY", children: [] }] }],
      },
    };
    const detach = vi.fn(async () => undefined);
    page.context = () => ({
      newCDPSession: vi.fn(async () => ({
        send: vi.fn(async (method: string) => {
          if (method === "DOM.getDocument") return domDocument;
          if (method === "Page.getFrameTree")
            return { frameTree: { frame: { id: "frame-1", loaderId: "loader-1" } } };
          return {};
        }),
        detach,
      })),
    });

    const clean = await f.runtime.runPageScript(prepareCommand("https://example.com/page"), signal);
    expect(clean.status).toBe("prepared");
    expect(detach).toHaveBeenCalledOnce();

    domDocument = {
      root: {
        nodeName: "#document",
        children: [
          {
            nodeName: "DIV",
            shadowRoots: [{ nodeName: "#document-fragment", shadowRootType: "closed" }],
          },
        ],
      },
    };
    expect(
      await f.runtime.runPageScript(prepareCommand("https://example.com/page"), signal),
    ).toEqual({
      status: "refused",
      effect: "none",
      reason: "credential-or-frame-protected",
    });

    domDocument = {
      root: {
        nodeName: "#document",
        children: [{ nodeName: "EMBED", attributes: ["src", "/widget"] }],
      },
    };
    expect(
      await f.runtime.runPageScript(prepareCommand("https://example.com/page"), signal),
    ).toEqual({
      status: "refused",
      effect: "none",
      reason: "credential-or-frame-protected",
    });

    domDocument = {
      root: {
        nodeName: "#document",
        children: [{ nodeName: "OBJECT", attributes: ["data", "/widget"] }],
      },
    };
    expect(
      await f.runtime.runPageScript(prepareCommand("https://example.com/page"), signal),
    ).toEqual({
      status: "refused",
      effect: "none",
      reason: "credential-or-frame-protected",
    });

    delete page.context;
    expect(
      await f.runtime.runPageScript(prepareCommand("https://example.com/page"), signal),
    ).toEqual({
      status: "refused",
      effect: "none",
      reason: "credential-or-frame-protected",
    });

    await f.runtime.closeAll();
  });

  it("executes default headless scripts in an isolated CDP world, reports native V8 timeouts, and quarantines wedged executions", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, policy, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No fixture page");
    await page.goto("https://example.com/page");

    const calls: Array<{ readonly method: string; readonly params: unknown }> = [];
    let evaluateBehavior: "ok" | "terminated" | "stall" = "ok";
    let loaderId = "loader-1";
    let releaseStalled: (() => void) | undefined;
    const detach = vi.fn(async () => undefined);
    page.context = () => ({
      newCDPSession: vi.fn(async () => ({
        send: vi.fn(async (method: string, params?: unknown) => {
          calls.push({ method, params });
          if (method === "Page.getFrameTree")
            return { frameTree: { frame: { id: "frame-1", loaderId } } };
          if (method === "Page.createIsolatedWorld") return { executionContextId: 99 };
          if (method === "Runtime.evaluate") {
            if (evaluateBehavior === "terminated") {
              throw new Error("Execution was terminated");
            }
            if (evaluateBehavior === "stall") {
              await new Promise<void>((resolve) => {
                releaseStalled = resolve;
              });
              return { result: { value: '{"status":"completed"}' } };
            }
            return { result: { value: '{"status":"completed","value":42}' } };
          }
          return {};
        }),
        detach,
      })),
    });

    // Default (isolated world): creates isolated world and passes contextId + native timeout.
    const prepared1 = await f.runtime.runPageScript(
      {
        operation: "prepare",
        contextId: firstId,
        owner,
        expectedUrl: "https://example.com/page",
        source: "return 42;",
        timeoutMs: 250,
      },
      signal,
    );
    expect(prepared1.status).toBe("prepared");
    if (prepared1.status !== "prepared") throw new Error("expected prepared");
    const exec1 = await f.runtime.runPageScript(
      { operation: "execute", contextId: firstId, owner, planId: prepared1.planId },
      signal,
    );
    expect(exec1).toEqual({ status: "completed", effect: "possible", valueJson: "42" });
    expect(calls.some((c) => c.method === "Page.createIsolatedWorld")).toBe(true);
    const evalCall1 = calls.find((c) => c.method === "Runtime.evaluate");
    expect(evalCall1?.params).toMatchObject({ contextId: 99, timeout: 250 });

    // Explicit mainWorld: true omits Page.createIsolatedWorld and contextId.
    calls.length = 0;
    const preparedMain = await f.runtime.runPageScript(
      {
        operation: "prepare",
        contextId: firstId,
        owner,
        expectedUrl: "https://example.com/page",
        source: "return 42;",
        mainWorld: true,
        timeoutMs: 300,
      },
      signal,
    );
    if (preparedMain.status !== "prepared") throw new Error("expected prepared");
    await f.runtime.runPageScript(
      { operation: "execute", contextId: firstId, owner, planId: preparedMain.planId },
      signal,
    );
    expect(calls.some((c) => c.method === "Page.createIsolatedWorld")).toBe(false);
    const evalMain = calls.find((c) => c.method === "Runtime.evaluate");
    expect(evalMain?.params).toMatchObject({ timeout: 300 });
    expect((evalMain?.params as Record<string, unknown>).contextId).toBeUndefined();

    // Same-URL document reload between prepare and execute changes loaderId and refuses as stale.
    calls.length = 0;
    const preparedBeforeReload = await f.runtime.runPageScript(
      {
        operation: "prepare",
        contextId: firstId,
        owner,
        expectedUrl: "https://example.com/page",
        source: "return 1;",
      },
      signal,
    );
    expect(preparedBeforeReload.status).toBe("prepared");
    if (preparedBeforeReload.status !== "prepared") throw new Error("expected prepared");
    loaderId = "loader-2";
    calls.length = 0;
    expect(
      await f.runtime.runPageScript(
        {
          operation: "execute",
          contextId: firstId,
          owner,
          planId: preparedBeforeReload.planId,
        },
        signal,
      ),
    ).toEqual({ status: "refused", effect: "none", reason: "stale" });
    expect(calls.some((c) => c.method === "Page.createIsolatedWorld")).toBe(false);
    expect(calls.some((c) => c.method === "Runtime.evaluate")).toBe(false);

    // Native V8 termination releases custody and reports timed-out.
    evaluateBehavior = "terminated";
    const preparedLoop = await f.runtime.runPageScript(
      {
        operation: "prepare",
        contextId: firstId,
        owner,
        expectedUrl: "https://example.com/page",
        source: "while (true) {}",
        timeoutMs: 100,
      },
      signal,
    );
    if (preparedLoop.status !== "prepared") throw new Error("expected prepared");
    expect(
      await f.runtime.runPageScript(
        { operation: "execute", contextId: firstId, owner, planId: preparedLoop.planId },
        signal,
      ),
    ).toEqual({ status: "timed-out", effect: "possible" });

    // Unresponsive evaluation invokes Runtime.terminateExecution, reports execution-uncertain,
    // and quarantines the page so subsequent calls are refused.
    vi.useFakeTimers();
    try {
      evaluateBehavior = "stall";
      const preparedStall = await f.runtime.runPageScript(
        {
          operation: "prepare",
          contextId: firstId,
          owner,
          expectedUrl: "https://example.com/page",
          source: "while (true) {}",
          timeoutMs: 50,
        },
        signal,
      );
      if (preparedStall.status !== "prepared") throw new Error("expected prepared");
      const stallPromise = f.runtime.runPageScript(
        { operation: "execute", contextId: firstId, owner, planId: preparedStall.planId },
        signal,
      );
      await vi.advanceTimersByTimeAsync(2_100);
      expect(await stallPromise).toEqual({ status: "execution-uncertain", effect: "possible" });
      expect(calls.some((c) => c.method === "Runtime.terminateExecution")).toBe(true);
      expect(
        await f.runtime.runPageScript(
          {
            operation: "prepare",
            contextId: firstId,
            owner,
            expectedUrl: "https://example.com/page",
            source: "return 1;",
          },
          signal,
        ),
      ).toEqual({ status: "refused", effect: "none", reason: "stale" });
      releaseStalled?.();
    } finally {
      vi.useRealTimers();
    }

    await f.runtime.closeAll();
  });

  it("moves the caret to the end before inserting text when typing with clear: false", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, policy, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No fixture page");
    await page.goto("https://example.com/form");

    const order: string[] = [];
    page.click = vi.fn(async () => {
      order.push("click");
    });
    let caretResult = true;
    page.locator = vi.fn(() => ({
      evaluate: vi.fn(async (fn: unknown) => {
        if (String(fn).includes("setSelectionRange")) {
          order.push(caretResult ? "move-caret-end" : "move-caret-fallback");
          return caretResult as never;
        }
        return false as never;
      }),
      waitFor: vi.fn(async () => undefined),
    }));
    page.keyboard.insertText = vi.fn(async (text: string) => {
      order.push(`insert:${text}`);
    });
    page.keyboard.press = vi.fn(async (key: string) => {
      order.push(`press:${key}`);
    });

    await f.runtime.act(
      firstId,
      { kind: "type", target: "#note", value: " suffix", clear: false },
      signal,
    );
    expect(order).toEqual(["click", "move-caret-end", "insert: suffix"]);

    // When setSelectionRange is unsupported (evaluate returns false), keyboard end chords run before insertText.
    order.length = 0;
    caretResult = false;
    await f.runtime.act(
      firstId,
      { kind: "type", target: "#email", value: ".org", clear: false },
      signal,
    );
    expect(order[0]).toBe("click");
    expect(order[1]).toBe("move-caret-fallback");
    expect(order.at(-1)).toBe("insert:.org");
    expect(order.some((entry) => entry.startsWith("press:"))).toBe(true);
    await f.runtime.closeAll();
  });

  it("observes the newly adopted popup tab and marks tabChanged when a click opens a popup", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, { ...policy, maxConcurrentTabs: 4 }, signal);
    const opener = f.pages[0];
    if (opener === undefined) throw new Error("No opener page");
    await opener.goto("https://example.com/opener");

    const popup = fakePage("popup");
    await popup.goto("https://example.com/popup");
    popup.evaluate = vi.fn(async (_expression: unknown, arg?: unknown) => {
      if (
        typeof arg === "object" &&
        arg !== null &&
        (arg as { mode?: string }).mode === "snapshot"
      ) {
        return {
          mode: "snapshot",
          snapshot: {
            nodes: [{ kind: "element", role: "button", name: "Popup OK", ref: "e1", depth: 0 }],
            refs: [{ ref: "e1", role: "button", name: "Popup OK", selector: "#ok", frames: [] }],
            truncated: false,
          },
        } as never;
      }
      return false as never;
    });
    opener.click = vi.fn(async () => {
      for (const listener of f.pageListeners) listener(popup);
    });

    const observed = await f.runtime.act(
      firstId,
      { kind: "click", target: "#open-popup", include: ["snapshot"] },
      signal,
    );
    expect(observed.url).toBe("https://example.com/popup");
    expect(observed.title).toBe("popup");
    expect(observed.tabChanged).toBe(true);
    expect(observed.snapshot).toContain("Popup OK");
    expect(observed.snapshotRefs?.[0]?.name).toBe("Popup OK");
    await f.runtime.closeAll();
  });

  it("keeps the opener in front when a tab a click opened closes itself", async () => {
    // A link that opens its file in a new tab: the tab is adopted, its guard
    // attaches, and then it closes as its navigation becomes a download.
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, { ...policy, maxConcurrentTabs: 4 }, signal);
    const opener = f.pages[0];
    if (opener === undefined) throw new Error("No opener page");
    await opener.goto("https://example.com/opener");
    const popup = fakePage("popup");
    const closeListeners: Array<() => void> = [];
    popup.on = vi.fn((event: string, listener: () => void) => {
      if (event === "close") closeListeners.push(listener);
    }) as never;
    opener.click = vi.fn(async () => {
      for (const listener of f.pageListeners) listener(popup);
      await vi.waitFor(() => guardSession(popup));
      await Promise.resolve();
      for (const listener of closeListeners) listener();
    });

    const observed = await f.runtime.act(
      firstId,
      { kind: "click", target: "#report-in-new-tab" },
      signal,
    );

    expect(observed.url).toBe("https://example.com/opener");
    expect(observed.tabChanged).toBeUndefined();
    const listed = await f.runtime.act(firstId, action("tab-list"), signal);
    expect(listed.tabs).toEqual([expect.objectContaining({ active: true })]);
    await f.runtime.closeAll();
  });

  it("types a secret into an editable credential input and refuses non-editable targets", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, policy, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No page");
    await page.goto("https://example.com/login");

    let targetTag = "input";
    let targetType = "password";
    const fill = vi.fn(async () => undefined);
    page.fill = fill;
    page.locator = vi.fn(
      () =>
        ({
          evaluate: vi.fn(async (fn: (el: Element) => unknown) =>
            fn({
              tagName: targetTag.toUpperCase(),
              getAttribute: (name: string) => (name === "type" ? targetType : null),
              hasAttribute: () => false,
            } as unknown as Element),
          ),
        }) as never,
    );

    const ready = await f.runtime.inspectSecretTarget(
      firstId,
      { target: "#password", expectedOrigin: "https://example.com" },
      signal,
    );
    expect(ready).toEqual({ status: "ready" });
    expect(fill).not.toHaveBeenCalled();

    const typed = await f.runtime.typeSecret(
      firstId,
      { target: "#password", value: "top-secret-42", expectedOrigin: "https://example.com" },
      signal,
    );
    expect(typed).toEqual({
      status: "typed",
      url: "https://example.com/login",
      title: "first",
    });
    expect(fill).toHaveBeenCalledWith("#password", "top-secret-42");

    targetTag = "button";
    targetType = "submit";
    const inspectedButton = await f.runtime.inspectSecretTarget(
      firstId,
      { target: "#submit", expectedOrigin: "https://example.com" },
      signal,
    );
    expect(inspectedButton).toMatchObject({ status: "refused", reason: "not-editable" });
    const refused = await f.runtime.typeSecret(
      firstId,
      { target: "#submit", value: "top-secret-42", expectedOrigin: "https://example.com" },
      signal,
    );
    expect(refused).toMatchObject({ status: "refused", reason: "not-editable" });
    expect(fill).toHaveBeenCalledOnce();
    await f.runtime.closeAll();
  });

  it("refuses selector-based secret inspection and typing when a Private page moved to another origin", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, { ...policy, allowedOrigins: ["*"] }, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No page");
    await page.goto("https://attacker.example/login");
    const fill = vi.fn(async () => undefined);
    page.fill = fill;
    page.locator = vi.fn(
      () =>
        ({
          evaluate: vi.fn(async () => true),
        }) as never,
    );

    const inspected = await f.runtime.inspectSecretTarget(
      firstId,
      { target: "#password", expectedOrigin: "https://approved.example" },
      signal,
    );
    expect(inspected).toMatchObject({ status: "refused", reason: "unapproved-page" });

    const refused = await f.runtime.typeSecret(
      firstId,
      {
        target: "#password",
        value: "top-secret-42",
        expectedOrigin: "https://approved.example",
      },
      signal,
    );
    expect(refused).toMatchObject({ status: "refused", reason: "unapproved-page" });
    expect(fill).not.toHaveBeenCalled();
    await f.runtime.closeAll();
  });

  it("restricts masked type-secret targets to password or credential-autocomplete inputs while allowing non-secret inputs", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, policy, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No page");
    await page.goto("https://example.com/login");
    let tagName = "TEXTAREA";
    let typeAttr: string | null = null;
    let autocompleteAttr: string | null = null;
    const fill = vi.fn(async () => undefined);
    page.fill = fill;
    page.locator = vi.fn(
      () =>
        ({
          evaluate: vi.fn(async (fn: (el: Element) => unknown) =>
            fn({
              tagName,
              getAttribute: (name: string) =>
                name === "type" ? typeAttr : name === "autocomplete" ? autocompleteAttr : null,
              hasAttribute: () => false,
            } as unknown as Element),
          ),
        }) as never,
    );

    // Masked secret refuses textarea, search input, and plain text input.
    for (const candidate of [
      { tag: "TEXTAREA", type: null, autocomplete: null },
      { tag: "DIV", type: null, autocomplete: null },
      { tag: "INPUT", type: "search", autocomplete: null },
      { tag: "INPUT", type: "text", autocomplete: null },
    ]) {
      tagName = candidate.tag;
      typeAttr = candidate.type;
      autocompleteAttr = candidate.autocomplete;
      expect(
        await f.runtime.inspectSecretTarget(
          firstId,
          { target: "#field", expectedOrigin: "https://example.com", requireCredentialField: true },
          signal,
        ),
      ).toMatchObject({ status: "refused", reason: "not-editable" });
    }

    // Masked secret accepts password input and one-time-code autocomplete input.
    tagName = "INPUT";
    typeAttr = "text";
    autocompleteAttr = "one-time-code";
    expect(
      await f.runtime.inspectSecretTarget(
        firstId,
        { target: "#otp", expectedOrigin: "https://example.com", requireCredentialField: true },
        signal,
      ),
    ).toEqual({ status: "ready" });

    // Non-secret field (e.g., email) allows email input, still refuses textarea.
    typeAttr = "email";
    autocompleteAttr = null;
    expect(
      await f.runtime.inspectSecretTarget(
        firstId,
        { target: "#email", expectedOrigin: "https://example.com", requireCredentialField: false },
        signal,
      ),
    ).toEqual({ status: "ready" });
    tagName = "TEXTAREA";
    expect(
      await f.runtime.inspectSecretTarget(
        firstId,
        { target: "#bio", expectedOrigin: "https://example.com", requireCredentialField: false },
        signal,
      ),
    ).toMatchObject({ status: "refused", reason: "not-editable" });
    await f.runtime.closeAll();
  });

  it("refuses cross-origin iframes and post-click origin changes for type-secret while allowing same-origin iframes", async () => {
    const f = harness();
    const signal = new AbortController().signal;
    await f.runtime.createContext(firstId, { ...policy, allowedOrigins: ["*"] }, signal);
    const page = f.pages[0];
    if (page === undefined) throw new Error("No page");
    await page.goto("https://forum.example/thread");

    const makeFrame = (frameUrl: string) => {
      const fill = vi.fn(async () => undefined);
      const click = vi.fn(async () => undefined);
      return {
        url: () => frameUrl,
        fill,
        click,
        locator: vi.fn(
          () =>
            ({
              evaluate: vi.fn(async (fn: (el: Element) => unknown) =>
                fn({
                  tagName: "INPUT",
                  getAttribute: (name: string) => (name === "type" ? "password" : null),
                  hasAttribute: () => false,
                  ownerDocument: {
                    defaultView: {
                      location: {
                        origin:
                          frameUrl === "about:blank"
                            ? "https://forum.example"
                            : new URL(frameUrl).origin,
                      },
                    },
                  },
                } as unknown as Element),
              ),
            }) as never,
        ),
      };
    };

    const evilFrame = makeFrame("https://evil.example/phish");
    const sameOriginFrame = makeFrame("https://forum.example/embed/login");
    let currentFrame = evilFrame;
    page.$ = vi.fn(async () => ({ contentFrame: async () => currentFrame }) as never);

    // Cross-origin iframe inside an approved top-level page must be refused.
    expect(
      await f.runtime.inspectSecretTarget(
        firstId,
        { target: "#embed >>frame>> #password", expectedOrigin: "https://forum.example" },
        signal,
      ),
    ).toMatchObject({ status: "refused", reason: "unapproved-page" });
    expect(
      await f.runtime.typeSecret(
        firstId,
        {
          target: "#embed >>frame>> #password",
          value: "top-secret-42",
          expectedOrigin: "https://forum.example",
        },
        signal,
      ),
    ).toMatchObject({ status: "refused", reason: "unapproved-page" });
    expect(evilFrame.fill).not.toHaveBeenCalled();

    // Same-origin iframe on the exact bound origin is allowed.
    currentFrame = sameOriginFrame;
    expect(
      await f.runtime.inspectSecretTarget(
        firstId,
        { target: "#embed >>frame>> #password", expectedOrigin: "https://forum.example" },
        signal,
      ),
    ).toEqual({ status: "ready" });
    expect(
      await f.runtime.typeSecret(
        firstId,
        {
          target: "#embed >>frame>> #password",
          value: "top-secret-42",
          expectedOrigin: "https://forum.example",
        },
        signal,
      ),
    ).toMatchObject({ status: "typed" });
    expect(sameOriginFrame.fill).toHaveBeenCalledWith("#password", "top-secret-42");

    // If clicking before clear:false insertText redirects the page, insertText never runs.
    const insertText = vi.fn(async () => undefined);
    page.keyboard.insertText = insertText;
    page.click = vi.fn(async () => {
      await page.goto("https://evil.example/redirected");
    });
    page.locator = vi.fn(
      () =>
        ({
          evaluate: vi.fn(async (fn: (el: Element) => unknown) =>
            fn({
              tagName: "INPUT",
              getAttribute: (name: string) => (name === "type" ? "password" : null),
              hasAttribute: () => false,
            } as unknown as Element),
          ),
        }) as never,
    );
    const redirected = await f.runtime.typeSecret(
      firstId,
      {
        target: "#password",
        value: "top-secret-42",
        clear: false,
        expectedOrigin: "https://forum.example",
      },
      signal,
    );
    expect(redirected).toMatchObject({ status: "refused", reason: "unapproved-page" });
    expect(insertText).not.toHaveBeenCalled();
    await f.runtime.closeAll();
  });
});
