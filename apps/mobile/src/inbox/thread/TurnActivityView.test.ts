// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../../design-system/theme";
import type { ConnectorAppTurn } from "./connectorApp";
import type { TurnActivity } from "./turnActivity";
import { TurnActivityView } from "./TurnActivityView";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
}));
// The WebView, as a plain element: the phone's build draws the real one.
vi.mock("./ConnectorAppPage", () => ({
  ConnectorAppPage: (props: { readonly src: string }) =>
    createElement("iframe", { "data-testid": "app-webview", src: props.src }),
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
    { name: "forecast", status: "done", summary: "Forecast for Oslo." },
  ],
  apps: [{ toolCallId: "call-app", toolName: "forecast" }],
  callsTruncated: false,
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
  vi.clearAllMocks();
});
const seen = (testId: string) =>
  host.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? undefined;
const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 20)));

function renderActivity(activity: TurnActivity, live: boolean) {
  act(() =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(TurnActivityView, {
          activity,
          live,
          replyDetail: "low",
          testID: "activity",
        }),
      ),
    ),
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
