// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CONNECTOR_APP_BRIDGE_CHANNEL } from "@octant/contracts/connector-apps";
import { markCarriedByRelay, type MobileRemoteTransport } from "@octant/client-runtime";
import type { ReplyDetailLevel } from "@octant/contracts";
import { ThemeProvider } from "../../../design-system/theme";
import { ConnectorAppStage } from "./ConnectorAppStage";
import type { ConnectorAppTurn } from "./connectorApp";
import type { TurnActivity, TurnReview } from "./turnActivity";
import { TurnActivityView, TurnFilesView, TurnPlanView } from "./TurnActivityView";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
}));
// Render the native wrapper and replace only the platform WebView.
interface ShownPage {
  readonly source: { readonly uri?: string; readonly html?: string; readonly baseUrl?: string };
  readonly onMessage: (event: {
    readonly nativeEvent: { readonly url: string; readonly data: string };
  }) => void;
  readonly onShouldStartLoadWithRequest: (request: {
    readonly url: string;
    readonly isTopFrame: boolean;
  }) => boolean;
}
let shownPage: ShownPage | undefined;
vi.mock("./ConnectorAppPage", () => import("./ConnectorAppPage.native"));
vi.mock("expo-file-system", () => ({}));
vi.mock("react-native-webview", () => ({
  WebView: (props: ShownPage) => {
    shownPage = props;
    return createElement("iframe", { "data-testid": "app-webview", src: props.source.uri });
  },
}));

const PAGE = `/api/canvas/design-page?ticket=${"T".repeat(43)}`;
const authenticatedFetch = vi.fn(
  async (request: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) => {
    const asked = JSON.parse(typeof request.body === "string" ? request.body : "{}") as {
      readonly run?: boolean;
    };
    return new Response(
      JSON.stringify({
        kind: "ready",
        serverName: "weather",
        resourceUri: "ui://weather/forecast",
        pageBytes: 1_024,
        leftOut: [],
        strict: false,
        permissions: [],
        hosts: [],
        frameOrigins: [],
        ...(asked.run === true ? { page: PAGE } : {}),
      }),
      { headers: { "content-type": "application/json" } },
    );
  },
);
const transport: MobileRemoteTransport = {
  hostId: "11111111-1111-4111-8111-111111111111",
  authenticatedFetch,
};
const turn: ConnectorAppTurn = {
  transport,
  origin: "https://mac.tail1.ts.net",
  mode: "work",
  threadId: "thread-1",
  turnId: "turn-1",
};
const settled: TurnActivity = {
  calls: [
    { name: "Bash", status: "done", summary: "exit 0" },
    {
      toolCallId: "call-app",
      name: "forecast",
      status: "done",
      summary: "Forecast for Oslo.",
    },
  ],
  reviews: [],
  apps: [{ toolCallId: "call-app", toolName: "forecast" }],
  callsTruncated: false,
  sent: [],
  plan: [],
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  shownPage = undefined;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const seen = (testId: string) =>
  host.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? undefined;
const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 20)));

const draw = (node: ReactElement) =>
  act(() => root.render(createElement(ThemeProvider, null, node)));

function renderActivity(activity: TurnActivity, live: boolean, workedFor?: string) {
  draw(
    createElement(TurnActivityView, {
      activity,
      live,
      replyDetail: "low",
      testID: "activity",
      workedFor,
    }),
  );
}

it("shows a new running call immediately and folds the settled run back into its count at Low", () => {
  renderActivity(settled, true);
  expect(seen("mobile-tool-activity-toggle")).toBeDefined();
  const call = { name: "Read", summary: "Reading notes" };
  renderActivity({ ...settled, calls: [...settled.calls, { ...call, status: "running" }] }, true);
  expect(host.textContent).toContain("Reading notes");
  renderActivity({ ...settled, calls: [...settled.calls, { ...call, status: "done" }] }, false);
  expect(seen("mobile-tool-activity-toggle")?.textContent).toContain("3 tool calls");
});

it("keeps details the person opened while another tool was running", async () => {
  const call = { name: "Read", summary: "Reading notes" };
  renderActivity({ ...settled, calls: [...settled.calls, { ...call, status: "running" }] }, true);
  await act(async () => seen("mobile-tool-part-toggle")?.click());
  renderActivity({ ...settled, calls: [...settled.calls, { ...call, status: "done" }] }, false);
  expect(host.textContent).toContain("exit 0");
});

it("keeps the thinking time and failed count together when folded and exposes each call on expansion", async () => {
  renderActivity(
    {
      ...settled,
      reasoningMs: 12_400,
      calls: [...settled.calls, { name: "Read", status: "failed", summary: "File unavailable" }],
    },
    false,
  );
  const fold = seen("mobile-tool-activity-toggle");
  const line = seen("activity-thinking")?.parentElement;
  if (!fold || !line) throw new Error("Missing activity");
  expect(line.contains(fold)).toBe(true);
  const layout = getComputedStyle(line);
  expect(layout.flexDirection).toBe("row");
  expect(layout.flexWrap).toBe("wrap");
  expect(parseFloat(getComputedStyle(fold).minHeight)).toBeGreaterThanOrEqual(44);
  expect(fold.getAttribute("aria-label")).toBe("3 tool calls, 1 failed");
  expect(fold.textContent).toContain("1 failed");
  expect(host.textContent).not.toContain("File unavailable");
  await act(async () => fold.click());
  expect(host.textContent).toContain("File unavailable");
  const call = seen("mobile-tool-part-toggle");
  if (!call) throw new Error("Missing tool toggle");
  expect(parseFloat(getComputedStyle(call).minHeight)).toBeGreaterThanOrEqual(44);
  await act(async () => call.click());
  expect(host.textContent).toContain("exit 0");
});

it("an app in a collapsed row on the phone asks for no page and starts no WebView until it is opened", async () => {
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(TurnActivityView, {
          activity: settled,
          connectorApps: turn,
          live: false,
          replyDetail: "low",
          testID: "activity",
        }),
      ),
    ),
  );
  await settle();
  const fold = seen("mobile-tool-activity-toggle");
  // The run is folded behind "2 tool calls".
  expect(fold?.textContent).toContain("2");
  expect(authenticatedFetch).not.toHaveBeenCalled();
  expect(seen("app-webview")).toBeUndefined();

  await act(async () => fold?.click());
  await settle();
  expect(authenticatedFetch).toHaveBeenCalled();
  expect(seen("app-webview")?.getAttribute("src")).toBe(`https://mac.tail1.ts.net${PAGE}`);
});

const pairedTransport = (status: number) => {
  const fetch = vi.fn(
    async (request: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) => {
      if (request.method === "GET")
        return new Response("<p>Oslo temperature</p>", {
          status,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      const old = await authenticatedFetch(request);
      const app = (await old.json()) as { page?: string };
      return Response.json(app.page ? { ...app, pairedPage: true } : app);
    },
  );
  return { ...transport, authenticatedFetch: fetch };
};

const openApp = async (target: ConnectorAppTurn) => {
  draw(
    createElement(TurnActivityView, {
      activity: settled,
      connectorApps: target,
      live: false,
      replyDetail: "low",
      testID: "activity",
    }),
  );
  await act(async () => seen("mobile-tool-activity-toggle")?.click());
  await settle();
};

it.each(["row", "ticket", "document", "document-timeout"])(
  "reopens a saved app after a disconnected %s read",
  async (read) => {
    const paired = pairedTransport(200);
    const fetch = paired.authenticatedFetch;
    if (read.startsWith("document")) {
      const respond = fetch.getMockImplementation();
      if (!respond) throw new Error("Missing paired transport");
      fetch.mockImplementationOnce(respond).mockImplementationOnce(respond);
      if (read === "document") fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
      else fetch.mockRejectedValueOnce(new TypeError("offline"));
    } else if (read === "ticket") {
      fetch
        .mockImplementationOnce(authenticatedFetch)
        .mockResolvedValueOnce(new Response(null, { status: 503 }));
    } else {
      fetch.mockRejectedValueOnce(new TypeError("offline"));
    }
    await openApp({ ...turn, origin: undefined, transport: paired });
    expect(seen("app-webview")).toBeUndefined();
    const retry = seen("activity-app-call-app-retry");
    expect(retry?.textContent).toBe("Retry");
    expect(fetch).toHaveBeenCalledTimes(read === "row" ? 1 : read === "ticket" ? 2 : 3);
    fetch.mockClear();
    await act(async () => retry?.click());
    expect(shownPage?.source.html).toContain("Oslo temperature");
    expect(fetch.mock.calls.map(([request]) => request.path)).toEqual([
      "/api/canvas/connector-app-run",
      "/api/canvas/connector-app-run",
      "/api/canvas/design-page-document",
    ]);
    expect(fetch.mock.calls[0]?.[0].body).toContain('"run":false');
    expect(fetch.mock.calls[1]?.[0].body).toContain('"run":true');
  },
);

it("waits for Run if Strict turns on while retrying a phone app", async () => {
  const fetch = vi
    .fn(async (request: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) => {
      const previous = await authenticatedFetch(request);
      return Response.json({ ...(await previous.json()), strict: true });
    })
    .mockRejectedValueOnce(new TypeError("offline"));
  await openApp({ ...turn, transport: { ...transport, authenticatedFetch: fetch } });
  await act(async () => seen("activity-app-call-app-retry")?.click());
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(seen("app-webview")).toBeUndefined();
  await act(async () => seen("activity-app-call-app-run")?.click());
  expect(seen("app-webview")).toBeDefined();
});

it("cancels a pending retry when the view closes and ignores its late answer", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockReturnValueOnce(pending.promise);
  await openApp({ ...turn, transport: { ...transport, authenticatedFetch: fetch } });
  await act(async () => seen("activity-app-call-app-retry")?.click());
  expect(seen("activity-app-call-app-retry")).toBeUndefined();
  const request = fetch.mock.calls[1]?.[0];
  if (!request?.signal) throw new Error("No pending retry");
  expect(request.signal.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(request.signal.aborted).toBe(true);
  await act(async () => pending.resolve(await authenticatedFetch(request)));
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not offer a retry for a refused app", async () => {
  const fetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await openApp({ ...turn, transport: { ...transport, authenticatedFetch: fetch } });
  expect(seen("activity-app-call-app-unavailable")).toBeDefined();
  expect(seen("activity-app-call-app-retry")).toBeUndefined();
  expect(seen("app-webview")).toBeUndefined();
});

it("loads a paired Chat app without an address and stops the frame when its document changes", async () => {
  const paired = pairedTransport(200);
  const id = "00000000-0000-4000-8000-000000000123";
  vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(id);
  await openApp({ ...turn, mode: "chat", origin: undefined, transport: paired });
  expect(paired.authenticatedFetch).toHaveBeenCalledTimes(3);
  expect(paired.authenticatedFetch).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      body: expect.stringContaining('"pairedPage":true'),
    }),
  );
  expect(paired.authenticatedFetch).toHaveBeenNthCalledWith(
    3,
    expect.objectContaining({
      method: "GET",
      path: "/api/canvas/design-page-document",
      query: PAGE.slice(PAGE.indexOf("?")),
    }),
  );
  const view = shownPage;
  if (!view) throw new Error("The paired document was not loaded.");
  expect(view.source.baseUrl).toBe("about:blank");
  expect(view.source.uri).toBeUndefined();
  expect(view.source.html).toContain("Oslo temperature");
  expect(view.source.html).toContain('frame.setAttribute("sandbox"');
  expect(view.source.html).not.toContain("ticket=");
  expect(view.onShouldStartLoadWithRequest({ url: "about:srcdoc", isTopFrame: false })).toBe(true);
  expect(view.source.html).toContain(id);
  const left = (url: string, relayId?: string) =>
    view.onMessage({
      nativeEvent: {
        url,
        data: JSON.stringify({
          channel: CONNECTOR_APP_BRIDGE_CHANNEL,
          type: "app-left",
          relayId,
        }),
      },
    });
  await act(async () => left("https://outside.test", id));
  await act(async () => left("about:blank"));
  await act(async () => left("null", "some-other-page"));
  expect(seen("app-webview")).toBeDefined();
  await act(async () => left("null", id));
  expect(seen("app-webview")).toBeUndefined();
  expect(seen("activity-app-call-app-run")).toBeDefined();
});

it("stops a paired app before navigating the top document away", async () => {
  await openApp({ ...turn, transport: pairedTransport(200) });
  const view = shownPage;
  if (!view) throw new Error("The paired document was not loaded.");
  await act(async () => {
    expect(
      view.onShouldStartLoadWithRequest({ url: "https://outside.test/", isTopFrame: true }),
    ).toBe(false);
  });
  expect(seen("app-webview")).toBeUndefined();
  expect(seen("activity-app-call-app-run")).toBeDefined();
});

it("withdraws a pending page read on Stop and ignores a late response", async () => {
  const paired = pairedTransport(200);
  let signal: AbortSignal | undefined;
  let finish: ((response: Response) => void) | undefined;
  const delayed: MobileRemoteTransport = {
    ...paired,
    authenticatedFetch: (request) => {
      if (request.method !== "GET") return paired.authenticatedFetch(request);
      signal = request.signal;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    },
  };
  await openApp({ ...turn, transport: delayed });
  expect(signal?.aborted).toBe(false);
  await act(async () => seen("activity-app-call-app-stop")?.click());
  expect(signal?.aborted).toBe(true);
  await act(async () =>
    finish?.(new Response("<p>Late</p>", { headers: { "content-type": "text/html" } })),
  );
  expect(seen("app-webview")).toBeUndefined();
  expect(seen("activity-app-call-app-run")).toBeDefined();
});

it("never retries a refused paired ticket at the direct page address", async () => {
  const paired = pairedTransport(404);
  await openApp({ ...turn, transport: paired });
  expect(paired.authenticatedFetch).toHaveBeenCalledTimes(3);
  expect(seen("app-webview")).toBeUndefined();
  expect(seen("activity-app-call-app-run")).toBeDefined();
});

it("can retry a rejected request shape on an older direct host before a ticket is issued", async () => {
  const fetch = vi.fn(async (request: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) =>
    typeof request.body === "string" && request.body.includes("pairedPage")
      ? new Response(null, { status: 400 })
      : authenticatedFetch(request),
  );
  await openApp({ ...turn, transport: { ...transport, authenticatedFetch: fetch } });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(shownPage?.source).toEqual({ uri: `https://mac.tail1.ts.net${PAGE}` });
});

it.each([200, 400])(
  "does not use a saved direct address for a legacy relay response (%s)",
  async (status) => {
    const fetch = vi.fn(
      async (request: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) => {
        if (
          status === 400 &&
          typeof request.body === "string" &&
          request.body.includes("pairedPage")
        ) {
          return markCarriedByRelay(new Response(null, { status }));
        }
        return markCarriedByRelay(await authenticatedFetch(request));
      },
    );
    await openApp({ ...turn, transport: { ...transport, authenticatedFetch: fetch } });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(shownPage).toBeUndefined();
  },
);

it("does not retry a request shape or load a direct page when the relay has no address", async () => {
  const fetch = vi.fn(async (request: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) =>
    typeof request.body === "string" && request.body.includes("pairedPage")
      ? new Response(null, { status: 400 })
      : authenticatedFetch(request),
  );
  await openApp({
    ...turn,
    origin: undefined,
    transport: { ...transport, authenticatedFetch: fetch },
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(shownPage).toBeUndefined();
});

it("keeps the Chat page mounted when it expands, exits, or gives way to an approval", async () => {
  const show = (blocked: boolean) =>
    draw(
      createElement(ConnectorAppStage, {
        blocked,
        top: 0,
        bottom: 0,
        children: createElement(TurnActivityView, {
          activity: settled,
          connectorApps: { ...turn, mode: "chat" },
          live: false,
          replyDetail: "low",
          testID: "activity",
        }),
      }),
    );
  show(false);
  await act(async () => seen("mobile-tool-activity-toggle")?.click());
  await settle();
  const page = seen("app-webview");
  expect(page).toBeDefined();
  expect(authenticatedFetch).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.stringContaining('"mode":"chat"'),
    }),
  );
  const expand = () => seen("activity-app-call-app-fullscreen")?.click();
  await act(async () => expand());
  expect(seen("mobile-app-exit-fullscreen")).toBeDefined();
  expect(seen("app-webview")).toBe(page);
  await act(async () => seen("mobile-app-exit-fullscreen")?.click());
  expect(seen("mobile-app-exit-fullscreen")).toBeUndefined();
  await act(async () => expand());
  show(true);
  expect(seen("mobile-app-exit-fullscreen")).toBeUndefined();
  await act(async () => expand());
  expect(seen("mobile-app-exit-fullscreen")).toBeUndefined();
  expect(seen("app-webview")).toBe(page);
  expect(authenticatedFetch).toHaveBeenCalledTimes(2);
  show(false);
  await act(async () => expand());
  await act(async () => seen("mobile-app-stop")?.click());
  expect(seen("app-webview")).toBeUndefined();
  expect(seen("mobile-app-exit-fullscreen")).toBeUndefined();
});

it("draws a denied call as its review and never as a call that was done", () => {
  renderActivity(
    {
      ...settled,
      calls: [
        { name: "Read", status: "done", summary: "" },
        { name: "Edit", status: "done", summary: "" },
      ],
      reviews: [
        {
          callsBefore: 1,
          summary: "rm -rf build",
          decision: {
            reviewer: "provider",
            verdict: "deny",
            reason: "Outside the Project",
          } as TurnReview["decision"],
        },
      ],
    },
    false,
  );
  const review = seen("activity-review");
  expect(review?.textContent).toContain("Denied by the provider's review rm -rf build");
  expect(review?.textContent).toContain("Outside the Project");
  // It opens nothing, so it is not offered as a button.
  expect(review?.getAttribute("role")).not.toBe("button");
  const folds = [...host.querySelectorAll('[data-testid="mobile-tool-activity-toggle"]')];
  expect(folds.map((fold) => fold.textContent)).toEqual(["1 tool call", "1 tool call"]);
});

it("names a call in words with what it was asked, and never shows its raw arguments", () => {
  const { calls: _calls, ...rest } = settled;
  renderActivity(
    {
      ...rest,
      calls: [
        {
          name: "Bash",
          status: "done",
          summary: "exit 0",
          argument: "bun run test",
          timing: "12 s",
        },
        { name: "mcp__weather__forecast", status: "done", summary: '{"days":3}' },
        { name: "Read", status: "running", summary: "" },
      ],
    },
    true,
  );
  const rows = [...host.querySelectorAll('[data-testid="mobile-tool-part-toggle"]')];
  expect(rows[0]?.textContent).toContain("bun run test");
  expect(rows[0]?.getAttribute("aria-label")).toContain("bun run test, Done, 12 s");
  expect(host.textContent).not.toContain("mcp__");
  expect(host.textContent).not.toContain('{"days"');
});

it("tells a call, a denied one, a task and a file with a full path from the next, without the home folder", () => {
  const activity: TurnActivity = {
    ...settled,
    calls: [
      { name: "Bash", status: "running", summary: "", argument: "cat /Users/me/app/package.json" },
      { name: "Bash", status: "running", summary: "", argument: "ls /tmp/build" },
      { name: "Bash", status: "running", summary: "", argument: "grep -r password src" },
    ],
    reviews: [
      {
        callsBefore: 3,
        summary: "rm -rf /Users/me/app/dist",
        decision: {
          reviewer: "octant-shield",
          stage: "deny-rule",
          verdict: "deny",
          reason: "/tmp/keys holds a bearer token.",
        } as TurnReview["decision"],
      },
    ],
  };
  renderActivity(activity, true);
  const previews = [...host.querySelectorAll('[data-testid="mobile-tool-part-preview"]')];
  expect(previews.map((preview) => preview.textContent)).toEqual([
    "cat ~/app/package.json",
    "ls /tmp/build",
    "grep -r password src",
  ]);
  expect(seen("activity-review")?.textContent).toMatch(
    /^Octant Shield denied rm -rf ~\/app\/dist\/tmp\/keys holds a bearer token\.$/,
  );
  draw(
    createElement(TurnPlanView, {
      live: true,
      plan: [{ id: "1", state: "running", text: "Reset the password form" }],
      replyDetail: "low",
      testID: "plan",
    }),
  );
  expect(host.textContent).toContain("Reset the password form");
  draw(
    createElement(TurnFilesView, {
      files: { files: [{ path: "/home/me/notes/password.md" }], total: 1, truncated: false },
      testID: "files",
    }),
  );
  expect(host.textContent).toContain("~/notes/password.md");
});

it("opens a call to what it was asked, line by line", async () => {
  renderActivity(
    {
      ...settled,
      calls: [
        { name: "Bash", status: "done", summary: "", argument: "cd /Users/me/app\nbun run test" },
      ],
    },
    false,
  );
  await act(async () => seen("mobile-tool-activity-toggle")?.click());
  await act(async () => seen("mobile-tool-part-toggle")?.click());
  expect(host.textContent).toContain("cd ~/app\nbun run test");
});

it("neither counts nor marks as failed a call the person stopped or a turn left behind", async () => {
  renderActivity(
    {
      ...settled,
      calls: [
        { name: "Bash", status: "stopped", summary: "App-managed action was cancelled." },
        { name: "Read", status: "unfinished", summary: "" },
      ],
    },
    false,
  );
  const fold = seen("mobile-tool-activity-toggle");
  expect(fold?.getAttribute("aria-label")).toBe("2 tool calls");
  await act(async () => fold?.click());
  expect(host.textContent).toMatch(/stopped/i);
  expect(host.textContent).not.toMatch(/failed|cancelled/i);
});

it("says a denied call was denied, with the reason, and counts no failure", async () => {
  renderActivity(
    {
      ...settled,
      calls: [
        { name: "Bash", status: "denied", summary: "Ask Sam first.", argument: "rm -rf build" },
      ],
    },
    false,
  );
  const fold = seen("mobile-tool-activity-toggle");
  expect(fold?.getAttribute("aria-label")).toBe("1 tool call");
  await act(async () => fold?.click());
  expect(host.textContent).toContain("Denied");
  expect(host.textContent).toContain("Ask Sam first.");
  expect(host.textContent).not.toMatch(/failed/i);
});

it("says how long a finished turn worked, before its calls or alone when it made none", () => {
  renderActivity(settled, false, "Worked for 1m 5s");
  expect(seen("mobile-tool-activity-toggle")?.textContent).toBe("Worked for 1m 5s · 2 tool calls");
  expect(seen("activity-worked")).toBeUndefined();
  renderActivity({ ...settled, calls: [] }, false, "Worked for 1m 5s");
  expect(seen("activity-worked")?.textContent).toBe("Worked for 1m 5s");
});

it("opens a running turn's plan, folds it when the turn ends, and keeps the person's choice", async () => {
  const plan = [
    { id: "1", state: "completed" as const, text: "Read the code" },
    { id: "2", state: "running" as const, text: "Running the tests" },
  ];
  const show = (live: boolean, key: string) =>
    draw(createElement(TurnPlanView, { key, live, plan, replyDetail: "low", testID: "plan" }));
  show(true, "a");
  expect(host.textContent).toContain("Running the tests");
  show(false, "a");
  expect(host.textContent).not.toContain("Running the tests");
  expect(seen("plan-toggle")?.textContent).toContain("1 of 2");
  show(true, "b");
  await act(async () => seen("plan-toggle")?.click());
  expect(host.textContent).not.toContain("Running the tests");
  await act(async () => seen("plan-toggle")?.click());
  show(false, "b");
  expect(host.textContent).toContain("Running the tests");
});

it("counts only the lines a file gained or lost, and folds a long list of files", async () => {
  const show = (files: NonNullable<TurnActivity["files"]>["files"]) =>
    draw(
      createElement(TurnFilesView, {
        files: { files, total: files.length, truncated: false },
        testID: "files",
      }),
    );
  show([{ path: "src/new.ts", insertions: 1_200, deletions: 0 }]);
  expect(host.textContent).toContain("+1,200");
  expect(host.textContent).not.toContain("−0");
  show([{ path: "src/old.ts", insertions: 0, deletions: 4 }]);
  expect(host.textContent).toContain("−4");
  expect(host.textContent).not.toContain("+0");
  show([{ path: "logo.png", binary: true }]);
  expect(host.textContent).toContain("Binary");
  show([
    { path: "a.ts", repository: "app", insertions: 1, deletions: 0 },
    { path: "b.ts", repository: "site", insertions: 1, deletions: 0 },
  ]);
  expect(host.textContent).toMatch(/app.*a\.ts.*site.*b\.ts/s);
  show(Array.from({ length: 6 }, (_, index) => ({ path: `f${index}.ts` })));
  expect(host.textContent).not.toContain("f5.ts");
  const rest = [...host.querySelectorAll<HTMLElement>('[role="button"]')].at(-1);
  await act(async () => rest?.click());
  expect(host.textContent).toContain("f5.ts");
});

it("leaves only failed and unfinished calls at Failures only, and opens the rest from one line", async () => {
  const activity: TurnActivity = {
    ...settled,
    reasoningMs: 12_400,
    calls: [
      { name: "Bash", status: "done", summary: "Listed the folder" },
      { name: "Read", status: "failed", summary: "File unavailable" },
      { name: "Read", status: "unfinished", summary: "" },
    ],
  };
  const show = (replyDetail: ReplyDetailLevel, live = false) =>
    draw(
      createElement(TurnActivityView, {
        activity,
        live,
        replyDetail,
        testID: "activity",
        workedFor: live ? undefined : "Worked for 5s",
      }),
    );
  show("failures");
  expect(seen("activity-thinking")).toBeDefined();
  expect(seen("activity-hidden")?.textContent).toBe("Worked for 5s · 1 step hidden");
  expect(host.textContent).toContain("File unavailable");
  expect(host.textContent).not.toContain("Listed the folder");
  // Never behind the "3 tool calls" fold, or a failure would be out of sight.
  expect(seen("mobile-tool-activity-toggle")).toBeUndefined();

  await act(async () => seen("activity-hidden")?.click());
  expect(host.textContent).toContain("Listed the folder");
  expect(seen("activity-hidden")?.textContent).toBe("Hide steps");

  // Steps opened by hand go away again when the level changes.
  show("answers");
  expect(seen("activity-thinking")).toBeUndefined();
  expect(seen("activity-hidden")?.textContent).toBe("Worked for 5s · 2 steps hidden");
  expect(host.textContent).toContain("File unavailable");
});

it("shows no step of a running turn at Answers only, but every decision and failure", () => {
  const review: TurnReview = {
    callsBefore: 1,
    summary: "rm -rf dist",
    decision: { reviewer: "provider", verdict: "deny" } as TurnReview["decision"],
  };
  const show = (activity: TurnActivity) =>
    draw(
      createElement(TurnActivityView, {
        activity,
        live: true,
        replyDetail: "answers",
        testID: "activity",
      }),
    );
  const calls = [
    { name: "Bash", status: "done" as const, summary: "Listed the folder" },
    { name: "Read", status: "running" as const, summary: "Reading notes" },
  ];
  show({ ...settled, calls, reviews: [] });
  expect(host.textContent).toBe("");
  show({
    ...settled,
    calls: [...calls, { name: "Read", status: "failed", summary: "File unavailable" }],
    reviews: [review],
  });
  expect(seen("activity-review")?.textContent).toContain("rm -rf dist");
  expect(host.textContent).toContain("File unavailable");
  expect(host.textContent).not.toMatch(/Listed the folder|Reading notes|hidden/);
});

it("keeps the task in hand at Answers only, and puts a finished list behind one line", async () => {
  const plan = [
    { id: "1", state: "completed" as const, text: "Read the code" },
    { id: "2", state: "running" as const, text: "Running the tests" },
    { id: "3", state: "failed" as const, text: "Publish the page" },
  ];
  const show = (live: boolean) =>
    draw(createElement(TurnPlanView, { live, plan, replyDetail: "answers", testID: "plan" }));
  show(true);
  expect(host.textContent).toBe("Running the testsPublish the page");
  show(false);
  expect(host.textContent).toBe("2 tasks hiddenPublish the page");
  await act(async () => seen("plan-hidden")?.click());
  expect(host.textContent).toContain("Hide tasks");
  expect(host.textContent).toContain("Read the code");
});
