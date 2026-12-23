// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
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
    draw(createElement(TurnPlanView, { key, live, plan, testID: "plan" }));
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
