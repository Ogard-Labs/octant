// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../../design-system/theme";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import * as forge from "../pulls/pullRequestPresentation";
import { RootNavigator } from "../navigation/RootNavigator";
import { issueDrafts } from "./issueDrafts";
import { issuesPlace } from "./issuesPlace";
import { forgetUnansweredIssueAnswers } from "./useIssueAnswer";

const context = vi.hoisted(() => {
  Object.assign(globalThis, {
    __DEV__: true,
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  return { session: undefined as unknown };
});

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  listAllHostsMobileInbox: async () => ({ rows: [], failures: [] }),
  fetchMobileFolderProjects: async () => [],
  fetchMobileCheckoutProjects: async () => [],
}));
vi.mock("react-native-screens", () => ({}));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
  ScreenCanvas: (props: { readonly children: unknown }) => props.children,
}));
vi.mock("../appearance/AppearanceContext", () => ({
  useAppearance: () => ({ preferences: { effect: "none", picture: "plain" } }),
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => context.session,
}));
vi.mock("../inbox/usePlacement", () => ({
  usePlacement: () => ({
    placementTransport: undefined,
    staleGate: { allowProductMutations: true },
    models: { options: [] },
    modelLabel: "Host models",
    refreshPlacement: () => undefined,
    setModelOptionId: () => undefined,
    modelOptionValues: {},
    setModelOptionValue: () => undefined,
  }),
}));
vi.mock("../voice/useVoiceDictation", () => ({ useVoiceDictation: () => undefined }));
vi.mock("../inbox/thread/pickAttachment", () => ({
  pickAttachment: async () => ({ status: "canceled" }),
  pasteClipboardImage: async () => ({ status: "empty" }),
  discardPickedCopy: () => undefined,
}));
vi.mock("../notifications/usePhoneNotificationRotation", () => ({
  usePhoneNotificationRotation: () => undefined,
}));
vi.mock("../notifications/mobileNotificationPort", () => ({ mobileNotificationPort: {} }));
vi.mock("../notifications/mobilePushRegistrationBook", () => ({
  mobilePushRegistrationBook: () => ({}),
}));
vi.mock("../hosts/HostsScreen", () => ({ HostsScreen: () => null }));
vi.mock("../hosts/expoOwnerUnlockPorts", () => ({ createExpoPhoneUnlockKey: () => undefined }));
vi.mock("../todos/TodosScreen", () => ({ TodosScreen: () => null }));
vi.mock("../inbox/ThreadRowActionsSheet", () => ({ ThreadRowActionsSheet: () => null }));
vi.mock("../inbox/CodeCheckoutSheet", () => ({ CodeCheckoutSheet: () => null }));
vi.mock("../ui/ModelPickerSheet", () => ({ ModelPickerSheet: () => null }));
vi.mock("../inbox/NewThreadScreen", async () => {
  const { useNewThreadPage } = await import("../inbox/NewThreadContext");
  return {
    NewThreadScreen: () =>
      createElement("div", { "data-testid": "new-thread" }, useNewThreadPage().prompt),
  };
});
vi.mock("../inbox/ThreadScreen", () => ({ ThreadScreen: () => null }));
vi.mock("../ui/CountTile", () => ({ CountTile: () => null }));

type Send = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];
const ACTIONS = "/api/issues/actions";
const CONTEXT = "/api/issues/action-context";

let root: Root;
let commands: Array<Record<string, unknown>>;
/** Answers in the sample computer's place; undefined leaves the request to it. */
let instead: (request: Send) => Promise<Response | undefined> | Response | undefined;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}
function seen(testId: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)].find(
    (element) => {
      for (let node: HTMLElement | null = element; node !== null; node = node.parentElement)
        if (
          node.getAttribute("aria-hidden") === "true" ||
          getComputedStyle(node).display === "none"
        )
          return false;
      return true;
    },
  );
}
async function press(...testIds: ReadonlyArray<string>): Promise<void> {
  for (const testId of testIds) {
    const element = seen(testId);
    if (element === undefined) throw new Error(`${testId} is not shown`);
    await act(async () => element.click());
    await settle();
  }
}
async function write(testId: string, value: string): Promise<void> {
  const element = seen(testId);
  if (element === undefined) throw new Error(`${testId} is not shown`);
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const text = (testId: string): string => seen(testId)?.textContent ?? "";
const rows = (): ReadonlyArray<string> =>
  [...(seen("mobile-issues")?.querySelectorAll("[data-testid^='mobile-issue-row-']") ?? [])].map(
    (row) => (row.getAttribute("data-testid") ?? "").replace("mobile-issue-row-", ""),
  );
async function resize(width: number): Promise<void> {
  await act(async () => {
    Object.defineProperty(document.documentElement, "clientWidth", {
      configurable: true,
      value: width,
    });
    window.dispatchEvent(new Event("resize"));
  });
  await settle();
}

/** Opens the app on the Issues list of the first sample computer. */
async function mount(): Promise<void> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(SafeAreaProvider, {
          initialMetrics: {
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 47, right: 0, bottom: 34, left: 0 },
          },
          children: createElement(RootNavigator, {}),
        }),
      }),
    ),
  );
  await settle();
  await press("mobile-tab-prs");
}

beforeEach(async () => {
  globalThis.localStorage?.clear();
  issuesPlace.reset();
  issueDrafts.clear();
  forgetUnansweredIssueAnswers();
  commands = [];
  instead = () => undefined;
  const scenario = createMobileMockScenario("full");
  const transports = scenario.transports.slice(0, 1).map((transport) => ({
    ...transport,
    authenticatedFetch: async (request: Send) => {
      if (request.path === ACTIONS) commands.push(JSON.parse(String(request.body)));
      return (await instead(request)) ?? transport.authenticatedFetch(request);
    },
  })) as unknown as ReadonlyArray<MobileRemoteTransport>;
  context.session = {
    environment: { kind: "mock", scenarioId: "full", label: "Full", offlineDemo: true },
    hosts: scenario.hosts.slice(0, 1),
    hostsLoaded: true,
    hostsError: undefined,
    health: [],
    transport: transports[0],
    transports,
    transportForHost: (hostId: string) =>
      transports.find((transport) => transport.hostId === hostId),
    inboxHostFilter: "all",
    setInboxHostFilter: () => undefined,
    setPlacementHostId: () => undefined,
    deviceKeyStore: {},
    guestHubStore: {},
  };
  await mount();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe("the phone's issues", { timeout: 30_000 }, () => {
  it("lists issues beside pull requests, by state and repository", async () => {
    expect(seen("mobile-issues")).toBeUndefined();
    await press("mobile-place-list", "mobile-place-list-show-issues");
    expect(rows()).toEqual(["412", "409", "77"]);
    expect(text("mobile-issues-filter-value")).toContain("Open · GitHub");
    expect(seen("mobile-issues-filter-choices")).toBeUndefined();
    await press("mobile-issues-filters", "mobile-issues-state", "mobile-issues-state-closed");
    expect(rows()).toEqual(["398", "371"]);
    await press("mobile-issues-repository", "mobile-issue-repository-acme/octant-site");
    expect(rows()).toEqual([]);
    expect(text("mobile-issues")).toContain("No issues match.");
    await press("mobile-issues-state", "mobile-issues-state-all");
    expect(rows()).toEqual(["77"]);
    await press("mobile-place-list", "mobile-place-list-show-pulls");
    expect(seen("mobile-issues")).toBeUndefined();
    await press("mobile-place-list", "mobile-place-list-show-issues");
    expect(rows()).toEqual(["77"]);
    expect(text("mobile-issues-filters")).toContain("Filters · 2");
    expect(text("mobile-issues-filter-value")).toContain("All · GitHub · octant-site");
    await press("mobile-issues-filter-reset");
    expect(rows()).toEqual(["412", "409", "77"]);
    expect(seen("mobile-issues-filter-choices")).toBeUndefined();
    expect(seen("mobile-issues-filter-reset")).toBeUndefined();
  });

  it("reads an issue, comments, closes it with a reason and opens it again", async () => {
    expect(seen("mobile-place-list")?.getAttribute("aria-label")).toContain(
      "Switch between pull requests and issues",
    );
    await press("mobile-place-list", "mobile-place-list-show-issues", "mobile-issue-row-412");
    const page = text("mobile-issue-detail");
    expect(page).toContain("Sync stops after the laptop wakes from sleep");
    expect(page).toContain("Same here. Closing the window");
    expect(text("mobile-issue-labels")).toContain("bug, sync");
    expect(page).toContain("Posts as alex");
    expect(seen("mobile-issue-links-link-copy")).toBeUndefined();
    await press("mobile-issue-links");
    expect(text("mobile-issue-links-link-open")).toContain("Open on GitHub");
    await press("mobile-issue-links-link-copy");
    await write("mobile-issue-comment-input", "  I can look at this.  ");
    await press("mobile-issue-comment-post");
    expect(commands.at(-1)).toMatchObject({
      kind: "comment",
      forge: "github",
      owner: "acme",
      name: "octant",
      number: 412,
      body: "I can look at this.",
    });
    expect(text("mobile-issue-answer-notice")).toBe("Comment posted.");
    expect(text("mobile-issue-comments")).toContain("I can look at this.");
    expect((seen("mobile-issue-comment-input") as HTMLTextAreaElement).value).toBe("");

    await press("mobile-issue-close", "mobile-issue-close-not-planned");
    expect(commands.at(-1)).toMatchObject({ kind: "close", reason: "not-planned" });
    expect(text("mobile-issue-state")).toBe("Closed as not planned");
    await press("mobile-issue-reopen");
    expect(commands.at(-1)).toMatchObject({ kind: "reopen", number: 412 });
    expect(text("mobile-issue-state")).toBe("Open");
    expect(new Set(commands.map((command) => command.requestId)).size).toBe(3);
  });

  it("changes labels and assignees as one answer each", async () => {
    await press(
      "mobile-place-list",
      "mobile-place-list-show-issues",
      "mobile-issue-row-412",
      "mobile-issue-labels",
    );
    expect(seen("mobile-issue-labels-sheet-save")?.getAttribute("aria-disabled")).toBe("true");
    await press(
      "mobile-issue-labels-sheet-bug",
      "mobile-issue-labels-sheet-docs",
      "mobile-issue-labels-sheet-save",
    );
    expect(commands).toEqual([
      expect.objectContaining({ kind: "labels", add: ["docs"], remove: ["bug"] }),
    ]);
    expect(text("mobile-issue-labels")).toContain("sync, docs");
    expect(text("mobile-issue-answer-notice")).toBe("Labels changed.");
    await press(
      "mobile-issue-people",
      "mobile-issue-assignees-sheet-robin",
      "mobile-issue-assignees-sheet-save",
    );
    expect(commands.at(-1)).toMatchObject({ kind: "assignees", add: ["robin"], remove: [] });
    expect(text("mobile-issue-people")).toContain("alex, robin");
  });

  it("answers a Linear issue with its team's own statuses and people", async () => {
    await press(
      "mobile-place-list",
      "mobile-place-list-show-issues",
      "mobile-issues-filters",
      "mobile-issues-tracker",
      "mobile-issues-tracker-linear",
    );
    expect(rows()).toEqual(["APP-31", "APP-28"]);
    await press("mobile-issues-state", "mobile-issues-state-closed", "mobile-issues-filter-reset");
    expect(text("mobile-issues-filter-value")).toContain("Open · Linear");
    await press("mobile-issue-row-APP-28");
    expect(seen("mobile-issue-close")).toBeUndefined();
    await press("mobile-issue-status", "mobile-issue-status-state-done");
    expect(commands.at(-1)).toMatchObject({
      kind: "set-state",
      forge: "linear",
      issueId: "linear-app-28",
      stateId: "state-done",
    });
    expect(text("mobile-issue-state")).toBe("Done");
    await press("mobile-issue-people", "mobile-issue-assignee-member-robin");
    expect(text("mobile-issue-people")).toContain("Robin Dahl");
    await press("mobile-issue-people", "mobile-issue-assignee-nobody");
    expect(commands.at(-1)).not.toHaveProperty("assigneeId");
    expect(text("mobile-issue-people")).toContain("No assignee");
    await write("mobile-issue-comment-input", "Fixed.");
    await press("mobile-issue-comment-post");
    expect(text("mobile-issue-comments")).toContain("Fixed.");
  });

  it("creates an issue where the list stands and opens it", async () => {
    await press("mobile-place-list", "mobile-place-list-show-issues", "mobile-issues-create");
    expect(seen("mobile-issue-create-send")?.getAttribute("aria-disabled")).toBe("true");
    await press("mobile-issue-create-repository", "mobile-issue-repository-acme/octant");
    await write("mobile-issue-create-title", " Pictures are blurred ");
    await write("mobile-issue-create-body", "Only in dark mode.");
    await press("mobile-issue-create-send");
    expect(commands).toEqual([
      expect.objectContaining({
        kind: "create",
        forge: "github",
        owner: "acme",
        name: "octant",
        title: "Pictures are blurred",
        body: "Only in dark mode.",
      }),
    ]);
    expect(text("mobile-issue-detail")).toContain("Pictures are blurred");
  });

  it("sends the same request again when the answer was lost, and a new one after that", async () => {
    await press("mobile-place-list", "mobile-place-list-show-issues", "mobile-issue-row-409");
    await write("mobile-issue-comment-input", "Yes please");
    instead = (request) =>
      request.path === ACTIONS ? Promise.reject(new Error("offline")) : undefined;
    await press("mobile-issue-comment-post");
    expect(text("mobile-issue-answer-notice")).toContain("it will not be sent twice");
    expect((seen("mobile-issue-comment-input") as HTMLTextAreaElement).value).toBe("Yes please");
    instead = () => undefined;
    await press("mobile-issue-comment-post");
    await write("mobile-issue-comment-input", "Yes please");
    await press("mobile-issue-comment-post");
    const ids = commands.map((command) => command.requestId);
    expect(ids).toHaveLength(3);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("keeps the words and says why when the computer refuses", async () => {
    await press("mobile-place-list", "mobile-place-list-show-issues", "mobile-issue-row-409");
    await write("mobile-issue-comment-input", "Yes please");
    instead = (request) =>
      request.path === ACTIONS ? Response.json({ status: "refused", reason: "locked" }) : undefined;
    await press("mobile-issue-comment-post");
    expect(text("mobile-issue-answer-notice")).toBe(
      "This conversation is locked. Only people with write access can comment.",
    );
    expect((seen("mobile-issue-comment-input") as HTMLTextAreaElement).value).toBe("Yes please");
  });

  it("still reads issues through an older computer, and says answers need an update", async () => {
    instead = (request) =>
      request.path === CONTEXT ? new Response("missing", { status: 404 }) : undefined;
    await press("mobile-place-list", "mobile-place-list-show-issues", "mobile-issue-row-412");
    expect(text("mobile-issue-detail")).toContain("Same here.");
    expect(text("mobile-issue-answer-withheld")).toContain("too old to answer issues");
    expect(seen("mobile-issue-comment-input")).toBeUndefined();
    expect(seen("mobile-issue-close")).toBeUndefined();
    await press("mobile-issue-labels");
    expect(seen("mobile-issue-labels-sheet")).toBeUndefined();
  });

  it("offers only what the account may do", async () => {
    instead = (request) =>
      request.path === CONTEXT
        ? Response.json({
            status: "read",
            forge: "github",
            login: "guest",
            open: true,
            archived: false,
            locked: false,
            canComment: true,
            canChangeState: false,
            canTriage: false,
            labels: ["bug"],
            repositoryLabels: [],
            assignees: [],
            assignable: [],
          })
        : undefined;
    await press("mobile-place-list", "mobile-place-list-show-issues", "mobile-issue-row-412");
    expect(seen("mobile-issue-comment-input")).toBeDefined();
    expect(seen("mobile-issue-close")).toBeUndefined();
    expect(text("mobile-issue-facts")).toContain("may not change labels or assignees");
  });

  it("opens New thread on the issue, and starts nothing by itself", async () => {
    await press(
      "mobile-place-list",
      "mobile-place-list-show-issues",
      "mobile-issue-row-412",
      "mobile-issue-start-thread",
    );
    expect(text("new-thread")).toBe(
      "Work on acme/octant#412: Sync stops after the laptop wakes from sleep",
    );
  });

  it.each(["downgrade", "unpair"])(
    "drops issue content and actions on %s while pull requests are in front",
    async (change) => {
      const width = document.documentElement.clientWidth;
      await resize(1024);
      const access = vi.spyOn(forge, "hasFullForgeAccess");
      try {
        await press(
          "mobile-tab-prs",
          "mobile-place-list",
          "mobile-place-list-show-issues",
          "mobile-issue-row-412",
        );
        expect(text("mobile-issue-detail")).toContain("Sync stops after");
        expect(seen("mobile-issue-comment-input")).toBeDefined();
        await press("mobile-place-list", "mobile-place-list-show-pulls");
        if (change === "downgrade") access.mockReturnValue(false);
        else
          context.session = {
            ...(context.session as object),
            hosts: [],
            transports: [],
            transportForHost: () => undefined,
          };
        await press("mobile-place-list", "mobile-place-list-show-issues");
        expect(rows()).toEqual([]);
        expect(text("mobile-issue-detail")).not.toContain("Sync stops after");
        expect(seen("mobile-issue-comment-input")).toBeUndefined();
        expect(seen("mobile-issue-close")).toBeUndefined();
        if (change === "downgrade") expect(seen("mobile-issue-needs-access")).toBeDefined();
      } finally {
        access.mockRestore();
        await resize(width);
      }
    },
  );

  it("finishes a pending comment when the person switches to pull requests", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    let release: (() => void) | undefined;
    const posted = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await press(
        "mobile-tab-prs",
        "mobile-place-list",
        "mobile-place-list-show-issues",
        "mobile-issue-row-412",
      );
      await write("mobile-issue-comment-input", "Check the wake event");
      instead = (request) => (request.path === ACTIONS ? posted.then(() => undefined) : undefined);
      await press("mobile-issue-comment-post", "mobile-place-list", "mobile-place-list-show-pulls");
      expect(seen("mobile-issue-detail")).toBeUndefined();
      await act(async () => release?.());
      await settle();
      await press("mobile-place-list", "mobile-place-list-show-issues");
      expect(text("mobile-issue-answer-notice")).toBe("Comment posted.");
      const input = seen("mobile-issue-comment-input") as HTMLTextAreaElement;
      expect(input.disabled).toBe(false);
      expect(input.readOnly).toBe(false);
      expect(input.value).toBe("");
      expect(commands).toHaveLength(1);
    } finally {
      release?.();
      await resize(width);
    }
  });

  it("stands beside its list on a wide window, and folds back to the same page", async () => {
    const width = document.documentElement.clientWidth;
    await resize(1024);
    try {
      await press("mobile-tab-prs", "mobile-place-list", "mobile-place-list-show-issues");
      expect(text("mobile-place-columns-empty")).toContain("Select an issue to read it");
      await press("mobile-issue-row-412");
      expect(rows()).toEqual(["412", "409", "77"]);
      expect(text("mobile-issue-detail")).toContain("Sync stops after");
      await press("mobile-issue-row-409");
      expect(text("mobile-issue-detail")).toContain("sorted by Project");
      // The list beside the page follows what the page did.
      await press("mobile-issue-close", "mobile-issue-close-completed");
      expect(rows()).toEqual(["412", "77"]);
      await resize(390);
      expect(text("mobile-issue-detail")).toContain("sorted by Project");
    } finally {
      await resize(width);
    }
  });
});

describe("a phone that may not read issues", { timeout: 30_000 }, () => {
  it("says it needs Full access and asks the computer for nothing", async () => {
    act(() => root.unmount());
    document.body.replaceChildren();
    const asked: string[] = [];
    instead = (request) => {
      asked.push(request.path);
      return request.path === "/api/remote/auth/device"
        ? Response.json({
            deviceId: "85000000-0000-4000-8000-000000000001",
            deviceLabel: "Phone",
            origin: "https://phone.octant.invalid",
            credentialGeneration: 1,
            createdAt: "2026-08-10T09:30:00.000Z",
            expiresAt: "2099-08-10T09:30:00.000Z",
            lastSeenAt: "2026-08-10T09:30:00.000Z",
            state: "active",
            actsAsHostPerson: true,
            accessLevel: "read-only",
          })
        : undefined;
    };
    await mount();
    await press("mobile-place-list", "mobile-place-list-show-issues");
    expect(text("mobile-issues")).toContain("Pair it again with Full access");
    expect(asked.filter((path) => path.startsWith("/api/github/catalogue"))).toEqual([]);
    expect(seen("mobile-issues-create")).toBeUndefined();
  });
});
