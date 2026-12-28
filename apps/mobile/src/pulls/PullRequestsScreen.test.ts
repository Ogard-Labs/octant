// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  listMobilePullRequests,
  loadMobilePullRequestDetail,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { decodeCheckoutThreadBootstrap, decodeCodeProjectPullRequestView } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Alert, AppState } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../../design-system/theme";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import { RootNavigator } from "../navigation/RootNavigator";
import { ThreadPanesContent } from "../panes/ThreadPanesSheet";
import {
  pullRequestMergeWhenReadyOn,
  reconcileHostPullRequestLists,
} from "./pullRequestPresentation";
import { createReviewDrafts, type ReviewDrafts } from "./reviewDrafts";
import { toggleDescriptionTaskItem } from "./pullRequestTaskList";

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
  return {
    session: undefined as unknown,
    rows: [] as ReadonlyArray<unknown>,
    // The pages the phone saved: the demo keeps none, so a test supplies them.
    kept: undefined as unknown,
    reviews: undefined as ReviewDrafts | undefined,
  };
});

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  listAllHostsMobileInbox: async () => ({ rows: context.rows, failures: [] }),
  fetchMobileFolderProjects: async () => [],
  fetchMobileCheckoutProjects: async () => [],
}));
vi.mock("../inbox/MobileThreadsContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../inbox/MobileThreadsContext")>();
  return {
    ...actual,
    useMobileThreads: () => {
      const threads = actual.useMobileThreads();
      return {
        ...threads,
        keptPages: context.kept,
        reviewDrafts: context.reviews ?? threads.reviewDrafts,
      };
    },
  };
});
vi.mock("react-native-screens", () => ({}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    readonly data: ReadonlyArray<unknown>;
    readonly renderItem: (info: { readonly item: unknown; readonly index: number }) => unknown;
    readonly ListHeaderComponent?: unknown;
    readonly ListEmptyComponent?: unknown;
    readonly ListFooterComponent?: unknown;
  }) =>
    createElement(
      "div",
      null,
      props.ListHeaderComponent as never,
      props.data.length === 0
        ? (props.ListEmptyComponent as never)
        : props.data.map((item, index) =>
            createElement("div", { key: index }, props.renderItem({ item, index }) as never),
          ),
      props.ListFooterComponent as never,
    ),
}));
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
// The pickers are the system's own; nothing here picks a file.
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
vi.mock("../inbox/NewThreadScreen", () => ({ NewThreadScreen: () => null }));
vi.mock("../inbox/ThreadScreen", () => ({
  ThreadScreen: (props: {
    readonly selected?: MobileInboxRow;
    readonly onOpenPullRequest?: (pullRequest: unknown) => void;
  }) =>
    createElement(
      "div",
      null,
      createElement("div", { "data-testid": "thread" }, props.selected?.threadId),
      props.selected?.pullRequests !== undefined && props.onOpenPullRequest !== undefined
        ? createElement(
            "button",
            {
              "data-testid": "mobile-thread-pull-request-open",
              onClick: () =>
                props.onOpenPullRequest?.({
                  hostId: props.selected?.hostId ?? "",
                  target: {
                    projectId: props.selected?.pullRequests?.projectId ?? "",
                    repositoryOwner: props.selected?.pullRequests?.repositoryOwner ?? "",
                    repositoryName: props.selected?.pullRequests?.repositoryName ?? "",
                    number: props.selected?.pullRequests?.number ?? 0,
                  },
                }),
            },
            "Open pull request",
          )
        : null,
    ),
}));
vi.mock("../ui/CountTile", () => ({ CountTile: () => null }));

let scenario = createMobileMockScenario("full");
const studio = "11111111-1111-4111-8111-111111111111";
const reviewThread = "60000000-0000-4000-8000-000000000001";
const resumeThread = "60000000-0000-4000-8000-000000000002";
const unlistedThread = "60000000-0000-4000-8000-0000000000ff";

function skipDiff(title: string) {
  return [
    "diff --git a/review.test.ts b/review.test.ts",
    "--- a/review.test.ts",
    "+++ b/review.test.ts",
    "@@ -0,0 +1 @@",
    `+it.skip('${title}', run);`,
  ].join("\n");
}

let root: Root;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}
function seen(testId: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)].find(
    (element) => {
      for (let node: HTMLElement | null = element; node !== null; node = node.parentElement)
        if (
          node.style.display === "none" ||
          node.getAttribute("aria-hidden") === "true" ||
          getComputedStyle(node).display === "none"
        )
          return false;
      return true;
    },
  );
}
async function press(testId: string): Promise<void> {
  const element = seen(testId);
  if (element === undefined) throw new Error(`${testId} is not shown`);
  await act(async () => element.click());
  await settle();
}
const setField = async (testId: string, value: string) => {
  const element = seen(testId) as HTMLTextAreaElement | HTMLInputElement | undefined;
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
};

function rowsIn(group: string): ReadonlyArray<string> {
  return [...(seen(`mobile-pr-group-${group}`)?.querySelectorAll("[data-testid]") ?? [])]
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter((id) => id.startsWith("mobile-pr-row-"));
}

beforeEach(async () => {
  globalThis.localStorage?.clear();
  scenario = createMobileMockScenario("full");
  context.reviews = undefined;
  context.session = {
    environment: { kind: "mock", scenarioId: "full", label: "Full", offlineDemo: true },
    hosts: scenario.hosts,
    hostsLoaded: true,
    hostsError: undefined,
    health: [],
    transport: scenario.transports[0],
    transports: scenario.transports,
    transportForHost: (hostId: string) =>
      scenario.transports.find((transport) => transport.hostId === hostId),
    inboxHostFilter: "all",
    setInboxHostFilter: () => undefined,
    deviceKeyStore: {},
    guestHubStore: {},
  };
  context.rows = [
    {
      hostId: studio,
      mode: "code",
      threadId: reviewThread,
      title: "Polish the mobile review loop",
      status: "active",
      freshness: "2026-08-10T09:30:00.000Z",
      projectId: "20000000-0000-4000-8000-000000000002",
      pullRequests: {
        number: 812,
        count: 1,
        state: "open",
        projectId: "20000000-0000-4000-8000-000000000002",
        repositoryOwner: "acme",
        repositoryName: "octant",
        checks: "passing",
        mergeability: "mergeable",
        readyToMerge: true,
      },
    },
  ];
  await mount();
});

/** Opens the app on the Pull requests place; the sample computers keep their state. */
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
function phoneRestart() {
  let text: string | undefined;
  return async () => {
    act(() => root.unmount());
    document.body.replaceChildren();
    await context.reviews?.flush();
    context.reviews = createReviewDrafts({
      load: async () => text ?? null,
      keep: async (next) => {
        text = next;
      },
    });
    await context.reviews.setPairings(scenario.hosts);
    await mount();
  };
}
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  void context.reviews?.flush();
});

// Each test drives the whole app through many screens. On a busy CI runner the
// longest took 4.0 to 5.4 s against the 5 s default, and a test that runs past
// its limit keeps running and breaks every test after it in this file.
describe("the phone's pull requests", { timeout: 30_000 }, () => {
  it("keeps the full check count when the host names just one run", async () => {
    await press("mobile-pr-row-809");
    expect(seen("mobile-pr-checks")?.textContent).toContain("2 of 6 passed");
    expect(seen("mobile-pr-checks-open-sheet")?.textContent).toBe("Checks");
    await press("mobile-pr-checks-open-sheet");
    const sheet = seen("mobile-pr-checks-sheet")?.textContent;
    expect(sheet).toContain("More checks exist");
    expect(sheet).not.toContain("Checks (1)");
  });

  it("sorts pull requests from both computers by what they wait on, naming each computer", () => {
    expect(rowsIn("needs-you")).toEqual(["mobile-pr-row-815", "mobile-pr-row-47"]);
    expect(rowsIn("ready")).toEqual(["mobile-pr-row-812"]);
    expect(rowsIn("in-progress")).toEqual(["mobile-pr-row-44", "mobile-pr-row-809"]);
    const failing = seen("mobile-pr-row-815")?.getAttribute("aria-label") ?? "";
    expect(failing).toContain("4 of 6 passed");
    expect(failing).toContain("Babysitting");
    expect(failing).toContain("Studio Mac");
    expect(seen("mobile-pr-row-44")?.getAttribute("aria-label")).toContain("Merge queued");
  });

  it("opens a pull request and its thread, while a thread the phone does not list stays unopenable", async () => {
    await press("mobile-pr-row-47");
    expect(seen("mobile-pr-detail")?.textContent).toContain("Changes requested");
    expect(seen(`mobile-pr-thread-${unlistedThread}`)?.getAttribute("role")).not.toBe("button");
    expect(seen(`mobile-pr-thread-${unlistedThread}`)?.textContent).toContain(
      "Not in this phone's thread list",
    );
  });

  it("follows a linked thread from a pull request to the thread itself", async () => {
    await press("mobile-pr-row-812");
    await press(`mobile-pr-thread-${reviewThread}`);
    expect(seen("thread")?.textContent).toBe(reviewThread);
  });

  it("asks before merging, sends the head it re-read, and offers no Merge once merged", async () => {
    await press("mobile-pr-row-812");
    expect(seen("mobile-pr-merge-confirm")).toBeUndefined();
    await press("mobile-pr-merge-open");
    expect(seen("mobile-pr-merge")?.textContent).toContain("Merge #812 now?");
    expect(seen("mobile-pr-merge-confirm")?.textContent).toBe("Merge #812");
    await press("mobile-pr-merge-confirm");
    expect(seen("mobile-pr-merge")).toBeUndefined();
    expect(seen("mobile-pr-detail")?.textContent).toContain("Merged");
  });

  it("offers Merge when ready's off switch once the computer turned it on, and drops it once off", async () => {
    await press("mobile-pr-row-44");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeUndefined();
    await press("mobile-pr-merge-when-ready-open");
    expect(seen("mobile-pr-merge-target")?.textContent).toContain("acme/octant");
    expect(seen("mobile-pr-merge-target")?.textContent).toContain("→ main");
    expect(seen("mobile-pr-merge-recheck")).toBeUndefined();
    await press("mobile-pr-merge-confirm");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeDefined();
    // Opened again, from a list that does not know of the switch yet.
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();
    await press("mobile-pr-row-44");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeDefined();
    await press("mobile-pr-merge-when-ready-off");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeUndefined();
    // Turning Merge when ready off leaves its place in the merge queue alone.
    expect(seen("mobile-pr-detail")?.textContent).toContain("Merge queued");
  });

  it("offers to turn off auto-merge someone turned on in GitHub, though Octant's own switch says off", async () => {
    await press("mobile-pr-row-47");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeDefined();
    await press("mobile-pr-merge-when-ready-off");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeUndefined();
  });

  it("refuses to offer the confirm step for a pull request the computer says is not mergeable", async () => {
    await press("mobile-pr-row-47");
    await press("mobile-pr-merge-open");
    expect(seen("mobile-pr-merge-confirm")).toBeUndefined();
    expect(seen("mobile-pr-merge-notice")?.textContent).toContain("Not ready to merge here");
  });
  it("turns Babysit off, and on again for a linked thread with the checks the person chose", async () => {
    const asked: string[] = [];
    const choose = (button: string) =>
      vi.spyOn(Alert, "alert").mockImplementation((title, _body, buttons) => {
        asked.push(String(title));
        buttons?.find((entry) => entry.text === button)?.onPress?.();
      });
    await press("mobile-pr-row-815");
    expect(seen("mobile-pr-babysit")?.textContent).toBe("Fixing a failing check");
    choose("Turn off Babysit");
    await press(`mobile-pr-babysit-off-${resumeThread}`);
    expect(seen("mobile-pr-babysit")?.textContent).toBe("Off");
    choose("All checks");
    await press(`mobile-pr-babysit-on-${resumeThread}`);
    expect(seen("mobile-pr-babysit")?.textContent).toBe("Checking");
    expect(seen(`mobile-pr-babysit-on-${resumeThread}`)).toBeUndefined();
    expect(asked).toEqual(["Turn off Babysit?", "Turn on Babysit?"]);
    vi.restoreAllMocks();
  });

  it("lists pull requests from two computers in one list, grouped by repository", async () => {
    await press("mobile-prs-filters");
    await press("mobile-prs-group-by");
    await press("mobile-prs-group-by-repository");
    expect(rowsIn("repo-acme-octant")).toEqual([
      "mobile-pr-row-812",
      "mobile-pr-row-815",
      "mobile-pr-row-809",
    ]);
    expect(rowsIn("repo-acme-octant-site")).toEqual(["mobile-pr-row-44", "mobile-pr-row-47"]);
  });

  it("a stale computer's pull requests stay listed, marked stale", async () => {
    const travel = "22222222-2222-4222-8222-222222222222";
    context.session = {
      ...(context.session as Record<string, unknown>),
      health: [{ hostId: travel, kind: "stale", label: "Travel Mac" }],
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();
    expect(seen("mobile-pr-row-44")).toBeDefined();
    expect(seen("mobile-pr-stale-44")?.textContent).toContain("Stale");
    expect(seen("mobile-pr-row-44")?.getAttribute("aria-label")).toContain("Stale");
  });

  it("marks the computers out of reach at the end of the filters, and says which on a press", async () => {
    context.session = {
      ...(context.session as Record<string, unknown>),
      health: scenario.health,
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();
    const sign = seen("mobile-pr-out-of-reach");
    expect(sign?.textContent).toBe("2");
    expect(sign?.getAttribute("aria-label")).toBe(
      "2 computers out of reach · showing their last pull requests",
    );
    expect(seen("mobile-pr-notices")?.textContent ?? "").not.toContain("Devbox");
    await press("mobile-pr-out-of-reach");
    const notices = seen("mobile-pr-notices")?.textContent ?? "";
    expect(notices).toContain("Travel MacBook: This computer is out of reach.");
    expect(notices).toContain("Devbox: This computer is out of reach.");
    await press("mobile-pr-out-of-reach");
    expect(seen("mobile-pr-notices")?.textContent ?? "").not.toContain("Devbox");
  });

  it("a saved view restores its search, filters, sort and scope", async () => {
    await press("mobile-prs-filters");
    await press("mobile-prs-group-by");
    await press("mobile-prs-group-by-repository");
    await press("mobile-prs-filter-state");
    await press("mobile-prs-filter-state-draft");
    expect(seen("mobile-prs-filters")?.textContent).toContain("Filters · 2");
    expect(seen("mobile-prs-filter-value")?.textContent).toContain("Draft");
    await press("mobile-prs-sort");
    await press("mobile-prs-sort-stalest");
    await press("mobile-prs-filter-host");
    await press(`mobile-prs-filter-host-${studio}`);
    expect(seen("mobile-pr-row-809")).toBeDefined();
    expect(seen("mobile-pr-row-812")).toBeUndefined();

    await press("mobile-prs-views");
    const nameInput = seen("mobile-prs-view-name-input") as HTMLInputElement | undefined;
    if (nameInput === undefined) throw new Error("mobile-prs-view-name-input is not shown");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(nameInput, "Studio drafts");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await press("mobile-prs-view-save");

    // Reset back to default, confirming all PRs show again.
    await press("mobile-prs-views");
    await press("mobile-prs-view-reset");
    expect(seen("mobile-pr-row-812")).toBeDefined();
    expect(seen("mobile-pr-row-44")).toBeDefined();

    // Restore the saved view and confirm scope, filter, sort, and grouping return.
    await press("mobile-prs-views");
    await press("mobile-prs-saved-view-0");
    expect(seen("mobile-prs-filters")?.textContent).toContain("Filters · 4");
    expect(seen("mobile-pr-row-809")).toBeDefined();
    expect(seen("mobile-pr-row-812")).toBeUndefined();
    expect(seen("mobile-pr-row-44")).toBeUndefined();
    await press("mobile-prs-filter-reset");
    expect(seen("mobile-pr-row-812")).toBeDefined();
    expect(seen("mobile-prs-filter-reset")).toBeUndefined();
  });

  it("shows the reviewed head before approving and reports the host's answer", async () => {
    await press("mobile-pr-row-815");
    await press("mobile-pr-tab-conversation");
    expect(seen("mobile-pr-tab-conversation")?.getAttribute("aria-label")).toBe("Conversation");
    expect(seen("mobile-pr-review-account")?.textContent).toContain("alex · github.com");
    await press("mobile-pr-action-approve");
    expect(seen("mobile-pr-review-preview")?.textContent).toContain("alex · github.com");
    expect(seen("mobile-pr-review-preview")?.textContent).toContain("bbbbbbb");
    expect(seen("mobile-pr-action-notice")).toBeUndefined();
    await press("mobile-pr-review-confirm");
    expect(seen("mobile-pr-action-notice")?.textContent).toContain("Approved the pull request.");
  });

  it("shows possible skips for the head being confirmed and sends only the merge command", async () => {
    const movedHead = "f".repeat(40);
    const sent: unknown[] = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (request.path.startsWith("/api/code/project-pull-requests/detail")) {
          const response = await baseStudio.authenticatedFetch(request);
          const json = (await response.json()) as {
            detail: Record<string, unknown>;
          };
          if (request.path.endsWith("/refresh")) {
            json.detail.headSha = movedHead;
            json.detail.diff = skipDiff("shows the review");
          } else {
            json.detail.diff = skipDiff("opens the list");
          }
          return Response.json(json);
        }
        if (request.path === "/api/code/project-pull-requests/merge") {
          sent.push(JSON.parse(String(request.body)));
          return Response.json({ status: "refused", reason: "stale" });
        }
        return baseStudio.authenticatedFetch(request);
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();

    await press("mobile-pr-row-812");
    expect(seen("mobile-pr-test-skips")?.textContent).toContain(
      "opens the list (review.test.ts:1)",
    );
    await press("mobile-pr-merge-when-ready-open");
    expect(seen("mobile-pr-merge-skips")?.textContent).toContain("shows the review");
    expect(seen("mobile-pr-merge-recheck")).toBeDefined();
    expect(seen("mobile-pr-detail")?.textContent).not.toContain("opens the list");
    await press("mobile-pr-merge-cancel");
    await press("mobile-pr-merge-open");
    expect(seen("mobile-pr-merge-skips")?.textContent).toContain("shows the review");
    await press("mobile-pr-merge-confirm");
    expect(sent).toEqual([
      {
        projectId: expect.any(String),
        repositoryOwner: "acme",
        repositoryName: expect.any(String),
        number: 812,
        method: "squash",
        headSha: movedHead,
        confirmed: true,
      },
    ]);
    expect(seen("mobile-pr-merge-notice")?.textContent).toContain("changed since you reviewed it");
  });

  it("a thread's linked pull request opens the same page as the PRs tab", async () => {
    await press("mobile-pr-row-812");
    await press(`mobile-pr-thread-${reviewThread}`);
    expect(seen("thread")?.textContent).toContain(reviewThread);
    await press("mobile-thread-pull-request-open");
    expect(seen("mobile-pr-detail")).toBeDefined();
    expect(seen("mobile-pr-detail")?.textContent).toContain("Polish the native mobile review loop");
  });

  it("filters to pull requests waiting on the person's review", async () => {
    await press("mobile-prs-filters");
    await press("mobile-prs-filter-review");
    await press("mobile-prs-filter-review-needs-my-review");
    expect(seen("mobile-pr-row-815")).toBeDefined();
    expect(seen("mobile-pr-row-812")).toBeUndefined();
    expect(seen("mobile-pr-row-44")).toBeUndefined();
  });

  it("returns to All changed files after jumping to the next file from Overview", async () => {
    await press("mobile-pr-row-815");
    await press("mobile-pr-next-review");
    expect(seen("mobile-pr-unified-diff")).toBeDefined();
    await press("mobile-pr-file-diff-back");
    expect(seen("mobile-pr-files")).toBeDefined();
  });

  it("renders the description task list and opens a changed file in the native diff view", async () => {
    await press("mobile-pr-row-812");
    expect(seen("mobile-pr-failed-checks")).toBeUndefined();
    const description = seen("mobile-pr-description")?.textContent ?? "";
    expect(description).toContain("☑");
    expect(description).toContain("☐");
    expect(seen("mobile-pr-start-thread")).toBeDefined();

    await press("mobile-pr-tab-changes");
    expect(seen("mobile-pr-commit-0")).toBeDefined();
    await press("mobile-pr-file-0");
    expect(seen("mobile-pr-unified-diff")).toBeDefined();
    expect(seen("mobile-pr-file-next")).toBeUndefined();
    await press("mobile-pr-file-diff-back");
    expect(seen("mobile-pr-files")).toBeDefined();
  });

  it.each([true, false])(
    "opens a handed-off diff only on its original checkout (matching %s)",
    async (matching) => {
      const transport = scenario.transports[0];
      if (!transport) throw new Error("Missing sample computer");
      const response = await transport.authenticatedFetch({
        method: "GET",
        path: "/api/code/bootstrap",
      });
      const checkoutThread = decodeCheckoutThreadBootstrap(await response.json()).threads[0];
      if (!checkoutThread) throw new Error("Missing sample checkout");
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(ThreadPanesContent, {
              visible: true,
              activePane: "review",
              hasGitCheckout: true,
              mode: "code",
              checkoutThread,
              threadId: checkoutThread.id,
              transport,
              focusDiff: {
                requestId: "request",
                checkoutId: matching ? checkoutThread.checkoutId : "another",
                path: "apps/mobile/src/inbox/ThreadScreen.tsx",
              },
              views: [],
              tools: [],
              agents: { subagents: [], liveTasks: [], refused: false },
              onOpenAgents: vi.fn(),
              onOpenView: vi.fn(),
              onOpenTool: vi.fn(),
            }),
          }),
        ),
      );
      await settle();
      if (matching)
        expect(seen("mobile-pane-review-file")?.textContent).toContain("ThreadScreen.tsx");
      else expect(seen("mobile-pane-review-file")).toBeUndefined();
    },
  );

  async function showChanges(transport: MobileRemoteTransport) {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/code/bootstrap",
    });
    const checkoutThread = decodeCheckoutThreadBootstrap(await response.json()).threads[0];
    if (!checkoutThread) throw new Error("Missing sample checkout");
    const offer = vi.fn();
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ThreadPanesContent, {
            visible: true,
            hostLabel: "Studio Mac",
            activePane: "review",
            hasGitCheckout: true,
            mode: "code",
            checkoutThread,
            threadId: checkoutThread.id,
            transport,
            views: [],
            tools: [],
            agents: { subagents: [], liveTasks: [], refused: false },
            onOpenAgents: vi.fn(),
            onOpenView: vi.fn(),
            onOpenTool: vi.fn(),
            onContinueOnDesktop: offer,
          }),
        }),
      ),
    );
    await settle();
    return { checkoutThread, offer };
  }

  it("offers the working-tree file currently on screen to the desktop after moving between diffs", async () => {
    const transport = scenario.transports[0];
    if (!transport) throw new Error("Missing sample computer");
    const { checkoutThread, offer } = await showChanges(transport);
    await press("mobile-pane-review-file-0");
    await press("mobile-pr-file-next");
    await press("mobile-pane-review-continue-on-desktop");
    expect(offer).toHaveBeenCalledWith({
      diff: {
        checkoutId: checkoutThread.checkoutId,
        path: "apps/mobile/src/inbox/ThreadScreen.tsx",
      },
    });
  });

  it.each(["current host", "older host", "late response"])(
    "opens and pages to tracked files beyond the cut with a %s",
    async (host) => {
      const base = scenario.transports[0];
      if (!base) throw new Error("Missing sample computer");
      const first = "apps/mobile/src/panes/ThreadPanesSheet.tsx";
      const second = "apps/mobile/src/inbox/ThreadScreen.tsx";
      const last = "docs/design/mobile-maturity.md";
      const delayed = Promise.withResolvers<void>();
      const requests: Array<ReadonlyArray<string> | undefined> = [];
      const transport: MobileRemoteTransport = {
        hostId: base.hostId,
        authenticatedFetch: async (request) => {
          if (request.path !== "/api/code/commands") return base.authenticatedFetch(request);
          const command = JSON.parse(String(request.body));
          if (command.kind !== "observe-git") return base.authenticatedFetch(request);
          requests.push(command.diffPaths);
          if (command.diffPaths && host === "older host")
            return new Response(null, { status: 400 });
          if (host === "late response" && command.diffPaths?.[0] === second) await delayed.promise;
          // The initial read ends in the second patch. A separate read of that file also hits the limit.
          const response = await base.authenticatedFetch({
            ...request,
            body: JSON.stringify({ ...command, diffPaths: command.diffPaths ?? [first, second] }),
          });
          const observed = await response.json();
          observed.diff.truncated = command.diffPaths?.[0] !== last;
          return Response.json(observed);
        },
      };
      await showChanges(transport);
      expect(seen("mobile-pane-review-file-3")?.textContent).toContain("New file");
      await press("mobile-pane-review-file-0");
      expect(requests).toEqual([undefined]);
      expect(seen("mobile-pane-review-diff")?.textContent).toContain(first);
      expect(seen("mobile-pane-review-file")?.textContent).not.toContain("cut at");
      await press("mobile-pr-file-next");
      expect(requests).toEqual([undefined, [second]]);
      if (host === "late response") {
        expect(seen("mobile-pane-review-diff")).toBeUndefined();
      } else {
        expect(seen("mobile-pane-review-file")?.textContent).toContain(
          host === "current host" ? "256 KiB" : "Update Octant on Studio Mac to read this file.",
        );
      }
      await press("mobile-pr-file-next");
      expect(requests).toEqual([undefined, [second], [last]]);
      delayed.resolve();
      await settle();
      const diff = seen("mobile-pane-review-diff")?.textContent;
      expect(diff).toContain(last);
      expect(diff).not.toContain(second);
      if (host !== "older host") {
        expect(diff).toContain("Hardening ports");
        expect(diff).not.toContain("cut at");
        await press("mobile-pane-review-back");
        await press("mobile-pane-review-file-2");
        expect(requests).toEqual([undefined, [second], [last]]);
      } else {
        expect(diff).toContain("cut at the phone's limit");
        expect(diff).not.toContain("Hardening ports");
      }
    },
  );

  it("swipes between files without turning a vertical scroll or a back gesture into a file change", async () => {
    await press("mobile-pr-row-815");
    await press("mobile-pr-tab-changes");
    await press("mobile-pr-file-0");
    async function drag(x: number, dx: number, dy: number) {
      const diff = seen("mobile-pr-unified-diff");
      if (diff === undefined) throw new Error("missing diff");
      for (let step = 0; step <= 5; step++) {
        const event = step === 0 ? "mousedown" : step === 5 ? "mouseup" : "mousemove";
        await act(async () => {
          diff.dispatchEvent(
            new MouseEvent(event, {
              bubbles: true,
              buttons: step === 5 ? 0 : 1,
              clientX: x + (step * dx) / 5,
              clientY: 200 + (step * dy) / 5,
            }),
          );
        });
        await settle();
      }
    }
    await drag(250, -40, 150);
    expect(seen("mobile-pr-file-position")?.textContent).toContain("1 of 2");
    await drag(250, -175, 5);
    expect(seen("mobile-pr-file-position")?.textContent).toContain("2 of 2");
    await drag(8, 160, 0);
    expect(seen("mobile-pr-file-position")?.textContent).toContain("2 of 2");
    await drag(90, 160, 0);
    expect(seen("mobile-pr-file-position")?.textContent).toContain("1 of 2");
  });

  it("jumps to failed runs only and asks before opening their details, even with a read-only review", async () => {
    const base = scenario.transports[0];
    if (base === undefined) throw new Error("studio transport missing");
    const restricted = {
      ...base,
      authenticatedFetch: async (request: Parameters<typeof base.authenticatedFetch>[0]) => {
        if (request.path.endsWith("/action-context")) return new Response("", { status: 403 });
        const response = await base.authenticatedFetch(request);
        if (!request.path.includes("project-pull-requests/detail")) return response;
        const page = (await response.json()) as { detail: Record<string, unknown> };
        page.detail.checks = [
          { name: "Unit tests", state: "success" },
          { name: "Build", state: "failure", detailsUrl: "https://ci.example.org/runs/78" },
          { name: "Integration", state: "failure" },
        ];
        return Response.json(page);
      },
    };
    context.session = {
      ...(context.session as object),
      transportForHost: (id: string) => (id === studio ? restricted : undefined),
    };
    context.reviews = createReviewDrafts();
    const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
    try {
      await press("mobile-pr-row-815");
      await press("mobile-pr-tab-changes");
      await press("mobile-pr-file-0");
      expect(seen("mobile-diff-line-LEFT-12")).toBeUndefined();
      expect(seen("mobile-pr-mark-reviewed")).toBeUndefined();
      expect(context.reviews.resumes()).toEqual([]);
      await press("mobile-pr-failed-checks");
      const sheet = seen("mobile-pr-checks-sheet")?.textContent;
      expect(sheet).toContain("Build");
      expect(sheet).toContain("Integration");
      expect(sheet).toContain("2 failed of 6");
      expect(sheet).toContain("No details link");
      expect(sheet).not.toContain("Unit tests");
      await press("mobile-pr-check-row-0");
      expect(alert).toHaveBeenCalledWith(
        "Open check details?",
        expect.stringContaining("ci.example.org"),
        expect.any(Array),
      );
      await press("mobile-pr-checks-show-all");
      expect(seen("mobile-pr-checks-sheet")?.textContent).toContain("Unit tests");
      await press("mobile-pr-checks-open-runs");
      expect(alert).toHaveBeenLastCalledWith(
        "Open check details?",
        expect.stringContaining("github.com"),
        expect.any(Array),
      );
    } finally {
      alert.mockRestore();
    }
  });

  it("merges a pull request stack from the bottom layer with every reviewed head", async () => {
    const stackBodies: Array<Record<string, unknown>> = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (request.path === "/api/code/project-pull-requests") {
          const response = await baseStudio.authenticatedFetch(request);
          const json = (await response.json()) as {
            rows: Array<Record<string, unknown>>;
          };
          for (const entry of json.rows) {
            if (entry.number === 815) {
              entry.baseBranch = "feature/mobile-review-loop";
              entry.mergeability = "mergeable";
            }
          }
          return Response.json(json);
        }
        if (request.path === "/api/code/project-pull-requests/detail/refresh") {
          const response = await baseStudio.authenticatedFetch(request);
          const json = (await response.json()) as {
            detail: Record<string, unknown>;
          };
          const reqBody = JSON.parse(String(request.body ?? "{}")) as { number?: number };
          if (reqBody.number === 815) {
            json.detail.baseBranch = "feature/mobile-review-loop";
            json.detail.mergeability = "mergeable";
            json.detail.checks = [{ name: "CI", state: "success" }];
            json.detail.diff = skipDiff("runs the worker");
          }
          return Response.json(json);
        }
        if (request.path === "/api/code/project-pull-requests/merge-stack") {
          stackBodies.push(JSON.parse(String(request.body ?? "{}")) as Record<string, unknown>);
          return Response.json({ status: "merged", mergedCount: 2, totalCount: 2 });
        }
        return baseStudio.authenticatedFetch(request);
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();

    await press("mobile-pr-row-812");
    expect(seen("mobile-pr-stack")).toBeDefined();
    await press("mobile-pr-merge-stack-open");
    expect(seen("mobile-pr-merge-skips")?.textContent).toContain("#815 runs the worker");
    await press("mobile-pr-merge-stack-confirm");
    expect(stackBodies).toHaveLength(1);
    expect(JSON.stringify(stackBodies)).not.toContain("runs the worker");
    expect(stackBodies[0]?.confirmed).toBe(true);
    expect(stackBodies[0]?.baseBranch).toBe("main");
    const items = stackBodies[0]?.items as ReadonlyArray<Record<string, unknown>> | undefined;
    expect(items?.map((item) => item.number)).toEqual([812, 815]);
    expect(
      items?.every((item) => typeof item.headSha === "string" && item.headSha.length === 40),
    ).toBe(true);
  });

  it("clears staleness and re-enables actions after a fresh refresh on a pull request opened from a stale list", async () => {
    let rateLimited = true;
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        const response = await baseStudio.authenticatedFetch(request);
        if (rateLimited && request.path === "/api/code/project-pull-requests") {
          const json = (await response.json()) as Record<string, unknown>;
          json.freshness = {
            status: "stale",
            staleReason: "rate-limited",
            lastSuccessfulRefreshAt: "2026-08-10T09:20:00.000Z",
          };
          return Response.json(json);
        }
        return response;
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();

    expect(seen("mobile-pr-stale-812")).toBeDefined();
    await press("mobile-pr-row-812");
    expect(seen("mobile-pr-host-stale")).toBeDefined();
    expect(seen("mobile-pr-merge-open")).toBeUndefined();
    expect(seen("mobile-pr-start-thread")).toBeUndefined();

    rateLimited = false;
    await press("mobile-pr-refresh");
    expect(seen("mobile-pr-host-stale")).toBeUndefined();
    expect(seen("mobile-pr-merge-open")).toBeDefined();
    expect(seen("mobile-pr-start-thread")).toBeDefined();

    await press("mobile-pr-tab-conversation");
    await press("mobile-pr-action-approve");
    await press("mobile-pr-review-confirm");
    expect(seen("mobile-pr-action-notice")?.textContent).toContain("Approved the pull request.");
  });

  it("shows a read-only Guided review tab with stops and calm empty state, with no Write or Rewrite actions", async () => {
    const guidePaths: string[] = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (request.path.startsWith("/api/code/pull-request-guides/")) {
          guidePaths.push(request.path);
        }
        return baseStudio.authenticatedFetch(request);
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();

    await press("mobile-pr-row-812");
    await press("mobile-pr-tab-guide");
    expect(seen("mobile-pr-guide-stop-0")?.textContent).toContain(
      "Repository grouping and stale retention",
    );
    expect(seen("mobile-pr-guide-stop-decision-0")?.textContent).toContain("Needs your decision");
    expect(seen("mobile-pr-guide")?.textContent).not.toMatch(/Write guide|Rewrite/i);

    await press("mobile-pr-guide-anchor-0-0");
    expect(seen("mobile-pr-unified-diff")).toBeDefined();
    await press("mobile-pr-file-diff-back");

    // Re-open on #815 which has no guide on the host yet.
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();
    await press("mobile-pr-row-815");
    await press("mobile-pr-tab-guide");
    expect(seen("mobile-pr-guide-empty")?.textContent).toContain(
      "No review guide exists on this computer yet",
    );
    expect(guidePaths.every((path) => path === "/api/code/pull-request-guides/query")).toBe(true);
  });

  // Rebuilding the phone twice or more can exceed the ordinary five-second
  // deadline when the web and server suites run alongside these scenarios.
  const restartTimeout = 15_000;
  it(
    "keeps reviewed progress, hidden files and a half-written line on the selected file when reopening a review",
    async () => {
      const restart = phoneRestart();
      await restart();
      await press("mobile-pr-row-815");
      await press("mobile-pr-tab-changes");
      await press("mobile-pr-file-0");
      await press("mobile-pr-mark-reviewed");
      await press("mobile-pr-file-diff-back");
      expect(seen("mobile-pr-files")?.textContent).toContain("1 of 2 files reviewed");
      await press("mobile-pr-hide-reviewed");
      expect(seen("mobile-pr-files")?.textContent).not.toContain("src/sync/worker.ts");
      await press("mobile-pr-file-0");
      await press("mobile-diff-line-RIGHT-6");
      await setField("mobile-pr-line-comment-input", "Is there a timeout?");
      const diffBefore = seen("mobile-pr-unified-diff");
      await press("mobile-pr-file-focus");
      expect(seen("mobile-pr-unified-diff")).toBe(diffBefore);
      expect((seen("mobile-pr-line-comment-input") as HTMLTextAreaElement)?.value).toBe(
        "Is there a timeout?",
      );
      await press("mobile-pr-file-focus");
      await restart();
      expect(context.reviews?.resumes()).toMatchObject([{ reviewed: 1, total: 2, drafts: 1 }]);
      await press("mobile-pr-row-815");
      expect((seen("mobile-pr-line-comment-input") as HTMLTextAreaElement)?.value).toBe(
        "Is there a timeout?",
      );
      await press("mobile-pr-line-comment-save");
      await press("mobile-pr-mark-reviewed");
      expect(seen("mobile-pr-files")?.textContent).toContain("2 of 2 files reviewed");
      await press("mobile-pr-hide-reviewed");
      expect(seen("mobile-pr-file-1")).toBeDefined();
    },
    restartTimeout,
  );

  it(
    "reopens a pending reply, comment and review note without posting, clearing only what was sent",
    async () => {
      const restart = phoneRestart();
      await restart();
      await press("mobile-pr-row-812");
      await press("mobile-pr-tab-conversation");
      await press("mobile-pr-reply-open-0");
      await setField("mobile-pr-reply-input-0", "Pending reply");
      await setField("mobile-pr-comment-input", "General comment");
      await setField("mobile-pr-review-note-input", "Take another look");
      await press("mobile-pr-action-request-changes");
      await restart();
      await press("mobile-pr-row-812");
      expect(seen("mobile-pr-review-preview")).toBeUndefined();
      expect((seen("mobile-pr-reply-input-0") as HTMLTextAreaElement)?.value).toBe("Pending reply");
      expect((seen("mobile-pr-review-note-input") as HTMLTextAreaElement)?.value).toBe(
        "Take another look",
      );
      expect((seen("mobile-pr-comment-input") as HTMLTextAreaElement)?.value).toBe(
        "General comment",
      );
      await press("mobile-pr-action-comment");
      await restart();
      expect(context.reviews?.resumes()).toMatchObject([{ drafts: 2 }]);
      await press("mobile-pr-row-812");
      expect((seen("mobile-pr-comment-input") as HTMLTextAreaElement)?.value).toBe("");
      await press("mobile-pr-reply-send-0");
      await press("mobile-pr-action-request-changes");
      await press("mobile-pr-review-confirm");
      expect(context.reviews?.resumes()).toEqual([]);
    },
    restartTimeout,
  );

  it("keeps comments on their files and sides and posts the reviewed batch only after confirmation", async () => {
    const sentActions: Array<Record<string, unknown>> = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (request.path === "/api/code/project-pull-requests/actions") {
          sentActions.push(JSON.parse(String(request.body ?? "{}")) as Record<string, unknown>);
        }
        return baseStudio.authenticatedFetch(request);
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount();

    await press("mobile-pr-row-815");
    await press("mobile-pr-tab-changes");
    await press("mobile-pr-file-0");
    expect(seen("mobile-pr-file-position")?.textContent).toContain("1 of 2");
    expect(seen("mobile-pr-file-previous")?.getAttribute("aria-disabled")).toBe("true");
    await press("mobile-diff-line-LEFT-12");
    await setField("mobile-pr-line-comment-input", "Keep a fallback.");
    expect(seen("mobile-pr-line-comment-composer")?.textContent).toContain(
      "return queue.readOne()",
    );
    expect(seen("mobile-pr-file-next")?.getAttribute("aria-disabled")).toBe("true");
    await press("mobile-pr-line-comment-save");
    expect(seen("mobile-pr-diff-draft-summary")?.textContent).toContain("1 draft line comment");
    await press("mobile-pr-file-next");
    expect(seen("mobile-pr-file-position")?.textContent).toContain("2 of 2");
    expect(seen("mobile-pr-file-next")?.getAttribute("aria-disabled")).toBe("true");
    expect(seen("mobile-pr-unified-diff")?.textContent).not.toContain("Keep a fallback.");
    await press("mobile-diff-line-RIGHT-6");
    await setField("mobile-pr-line-comment-input", "Cover an empty queue.");
    await press("mobile-pr-line-comment-save");
    await press("mobile-pr-file-previous");
    expect(seen("mobile-pr-unified-diff")?.textContent).toContain("Keep a fallback.");
    await press("mobile-pr-diff-review-drafts");
    expect(seen("mobile-pr-draft-comments")?.textContent).toContain("Cover an empty queue.");
    await setField("mobile-pr-review-note-input", "Please check both cases.");
    await press("mobile-pr-action-review-comment");
    const preview = seen("mobile-pr-review-preview")?.textContent;
    expect(preview).toContain("bbbbbbb");
    expect(preview).toContain("src/sync/worker.ts:12");
    expect(preview).toContain("src/sync/worker.test.ts:6");
    expect(preview).toContain("Cover an empty queue.");
    expect(preview).toContain("Please check both cases.");
    expect(sentActions).toHaveLength(0);
    await press("mobile-pr-review-cancel");
    expect(seen("mobile-pr-draft-comments")?.textContent).toContain("Keep a fallback.");
    await press("mobile-pr-action-review-comment");
    await press("mobile-pr-review-confirm");
    expect(seen("mobile-pr-action-notice")?.textContent).toContain("Submitted review comments.");
    expect(seen("mobile-pr-draft-comments")).toBeUndefined();
    expect(sentActions).toHaveLength(1);
    expect(sentActions[0]).toMatchObject({
      kind: "review-comment",
      headSha: "b".repeat(40),
      body: "Please check both cases.",
      comments: [
        {
          path: "src/sync/worker.ts",
          side: "LEFT",
          line: 12,
          body: "Keep a fallback.",
        },
        {
          path: "src/sync/worker.test.ts",
          side: "RIGHT",
          line: 6,
          body: "Cover an empty queue.",
        },
      ],
    });
  });

  it("detects new commits on foreground resume and reloads without discarding unsent drafts", async () => {
    let headSha = "a".repeat(40);
    let appStateListener: ((state: string) => void) | undefined;
    const addListenerSpy = vi
      .spyOn(AppState, "addEventListener")
      .mockImplementation((_event, listener) => {
        appStateListener = listener as (state: string) => void;
        return { remove: () => undefined };
      });
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        const response = await baseStudio.authenticatedFetch(request);
        if (
          request.path === "/api/code/project-pull-requests/detail" ||
          request.path === "/api/code/project-pull-requests/detail/refresh"
        ) {
          const json = (await response.json()) as {
            detail: {
              headSha: string;
              diff: string;
              commits: Array<{ oid: string; messageHeadline: string; author: string }>;
            };
          };
          json.detail.headSha = headSha;
          json.detail.diff = skipDiff(
            headSha.startsWith("a") ? "persists comments" : "renders replies",
          );
          json.detail.commits = [
            {
              oid: headSha,
              messageHeadline: `Commit at ${headSha.slice(0, 7)}`,
              author: "octocat",
            },
          ];
          return Response.json(json);
        }
        return response;
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    try {
      act(() => root.unmount());
      document.body.replaceChildren();
      await mount();

      await press("mobile-pr-row-812");
      await press("mobile-pr-merge-open");
      expect(seen("mobile-pr-merge-skips")?.textContent).toContain("persists comments");
      await press("mobile-pr-tab-conversation");
      expect(seen("mobile-pr-test-skips")?.textContent).toContain("persists comments");
      const commentBox = seen("mobile-pr-comment-input") as HTMLTextAreaElement | undefined;
      if (commentBox === undefined) throw new Error("mobile-pr-comment-input missing");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          commentBox,
          "Draft I must not lose",
        );
        commentBox.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();

      // Advance head on GitHub and resume the app to foreground.
      headSha = "9".repeat(40);
      await act(async () => {
        appStateListener?.("active");
      });
      await settle();

      expect(seen("mobile-pr-new-commits-banner")).toBeDefined();
      expect(seen("mobile-pr-test-skips")).toBeUndefined();
      await press("mobile-pr-load-new-commits");
      expect(seen("mobile-pr-new-commits-banner")).toBeUndefined();
      // Unsent comment draft survived the reload intact.
      expect((seen("mobile-pr-comment-input") as HTMLTextAreaElement | undefined)?.value).toBe(
        "Draft I must not lose",
      );
      await press("mobile-pr-tab-changes");
      expect(seen("mobile-pr-commit-0")?.textContent).toContain("9999999");
      await press("mobile-pr-tab-overview");
      expect(seen("mobile-pr-merge-confirm")).toBeUndefined();
      expect(seen("mobile-pr-merge-skips")).toBeUndefined();
      expect(seen("mobile-pr-test-skips")?.textContent).toContain("renders replies");
    } finally {
      addListenerSpy.mockRestore();
    }
  });

  it("requests reviewers, ticks description task lists, edits title and description, toggles reactions, and starts Work on this pull request", async () => {
    await press("mobile-pr-row-812");

    // 1. Toggle a reaction on the PR description.
    expect(seen("mobile-pr-body-reactions-THUMBS_UP")?.textContent).toContain("2");
    await press("mobile-pr-body-reactions-THUMBS_UP");
    expect(seen("mobile-pr-body-reactions-THUMBS_UP")?.textContent).toContain("3");

    // 2. Tick the second task-list checkbox in the description.
    expect(seen("mobile-pr-task-item-1")?.textContent).toContain("☐");
    await press("mobile-pr-task-item-1");
    expect(seen("mobile-pr-task-item-1")?.textContent).toContain("☑");

    // 3. Edit title and description.
    await press("mobile-pr-edit-open");
    const titleInput = seen("mobile-pr-edit-title") as HTMLInputElement | undefined;
    if (titleInput === undefined) throw new Error("mobile-pr-edit-title missing");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        titleInput,
        "Polished mobile review loop v2",
      );
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await press("mobile-pr-edit-save");
    expect(seen("mobile-pr-detail")?.textContent).toContain("Polished mobile review loop v2");

    // 4. Request a candidate reviewer.
    await press("mobile-pr-reviewers-expand");
    await press("mobile-pr-reviewer-add-teammate");
    expect(seen("mobile-pr-reviewer-remove-teammate")).toBeDefined();

    // 5. Toggle a reaction on a conversation comment.
    await press("mobile-pr-tab-conversation");
    await press("mobile-pr-comment-reactions-0-add");
    await press("mobile-pr-comment-reactions-0-pick-EYES");
    expect(seen("mobile-pr-comment-reactions-0-EYES")?.textContent).toContain("1");

    // 6. Start "Work on this pull request" and navigate straight into the new checkout thread.
    await press("mobile-pr-tab-overview");
    await press("mobile-pr-work-on-pr");
    expect(seen("thread")?.textContent).toBe("60000000-0000-4000-8000-000000000812");
  });

  it("binds inline drafts to their source head, blocks submitting stale-head drafts across review actions, and allows submitting after re-anchoring", async () => {
    let appStateListener: ((state: string) => void) | undefined;
    const addListenerSpy = vi.spyOn(AppState, "addEventListener").mockImplementation(((
      _type: string,
      listener: (state: string) => void,
    ) => {
      appStateListener = listener;
      return { remove: vi.fn() };
    }) as typeof AppState.addEventListener);

    let headSha = "a".repeat(40);
    let refreshingHead: Promise<void> | undefined;
    const postedActions: Array<Record<string, unknown>> = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (
          request.path === "/api/code/project-pull-requests/actions" &&
          typeof request.body === "string"
        ) {
          const parsed = JSON.parse(request.body) as Record<string, unknown>;
          postedActions.push(parsed);
          if (parsed.headSha === headSha) {
            return Response.json({ status: "done" });
          }
        }
        const response = await baseStudio.authenticatedFetch(request);
        if (
          (request.path === "/api/code/project-pull-requests/detail" ||
            request.path === "/api/code/project-pull-requests/detail/refresh") &&
          response.ok
        ) {
          const json = (await response.json()) as {
            detail: {
              headSha: string;
              commits: Array<{ oid: string; messageHeadline: string; author: string }>;
            };
          };
          await refreshingHead;
          json.detail.headSha = headSha;
          json.detail.commits = [
            {
              oid: headSha,
              messageHeadline: `Commit at ${headSha.slice(0, 7)}`,
              author: "alex",
            },
          ];
          return Response.json(json);
        }
        return response;
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    try {
      act(() => root.unmount());
      document.body.replaceChildren();
      await mount();

      await press("mobile-pr-row-812");
      await press("mobile-pr-tab-changes");
      await press("mobile-pr-file-0");
      await press("mobile-diff-line-RIGHT-2");
      const input = seen("mobile-pr-line-comment-input") as HTMLTextAreaElement | undefined;
      if (input === undefined) throw new Error("mobile-pr-line-comment-input missing");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          input,
          "Check this boundary",
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      await press("mobile-pr-line-comment-save");
      await press("mobile-pr-mark-reviewed");
      await press("mobile-pr-diff-review-drafts");
      await setField("mobile-pr-review-note-input", "Please check this.");
      await press("mobile-pr-action-request-changes");
      expect(seen("mobile-pr-review-preview")?.textContent).toContain("Check this boundary");

      // A new commit arriving while the confirmation sheet is open invalidates it.
      headSha = "9".repeat(40);
      await act(async () => {
        appStateListener?.("active");
      });
      await settle();
      expect(seen("mobile-pr-review-confirm")?.getAttribute("aria-disabled")).toBe("true");
      expect(seen("mobile-pr-review-preview")?.textContent).toContain("New revision 9999999");
      await press("mobile-pr-review-confirm");
      expect(postedActions).toHaveLength(0);
      await press("mobile-pr-review-cancel");
      expect(seen("mobile-pr-new-commits-banner")).toBeDefined();
      await press("mobile-pr-tab-changes");
      await press("mobile-pr-file-0");
      const refresh = Promise.withResolvers<void>();
      refreshingHead = refresh.promise;
      await press("mobile-pr-load-new-commits");
      expect(seen("mobile-diff-line-RIGHT-2")).toBeUndefined();
      await act(async () => refresh.resolve());
      await settle();
      expect(seen("mobile-diff-line-RIGHT-2")).toBeDefined();
      await press("mobile-pr-file-diff-back");
      expect(seen("mobile-pr-files")?.textContent).toContain("0 of 1 file reviewed");
      await press("mobile-pr-tab-conversation");

      // Draft text stays preserved, flagged as written on the older commit.
      expect(seen("mobile-pr-review-reset")?.textContent).toContain("aaaaaaa → 9999999");
      expect(seen("mobile-pr-draft-comment-0")?.textContent).toContain("Check this boundary");
      expect(seen("mobile-pr-draft-comments-stale-notice")).toBeDefined();
      expect(seen("mobile-pr-draft-comment-stale-0")?.textContent).toContain("aaaaaaa");

      // Comment, Approve, and Request changes must all refuse to submit stale-head drafts.
      await press("mobile-pr-action-review-comment");
      await press("mobile-pr-action-approve");
      await press("mobile-pr-action-request-changes");
      expect(postedActions).toHaveLength(0);

      // Re-anchor the draft on the new diff, moving it to line 3 and confirming on the new head.
      await press("mobile-pr-draft-comment-reanchor-0");
      expect(seen("mobile-pr-line-comment-reanchor-hint")).toBeDefined();
      await press("mobile-diff-line-RIGHT-3");
      await press("mobile-pr-line-comment-save");
      await press("mobile-pr-diff-review-drafts");

      expect(seen("mobile-pr-draft-comments-stale-notice")).toBeUndefined();
      expect(seen("mobile-pr-draft-comment-0")?.textContent).toContain(":3 (RIGHT)");
      expect(seen("mobile-pr-action-request-changes")?.getAttribute("aria-disabled")).toBe("true");
      await press("mobile-pr-keep-review-note");

      // Now submitting the review succeeds against the new head with the re-anchored line.
      await press("mobile-pr-action-review-comment");
      await press("mobile-pr-review-confirm");
      expect(postedActions).toHaveLength(1);
      expect(postedActions[0]).toMatchObject({
        kind: "review-comment",
        headSha: "9".repeat(40),
        comments: [
          {
            path: "apps/mobile/src/pulls/PullRequestsScreen.tsx",
            side: "RIGHT",
            line: 3,
            body: "Check this boundary",
          },
        ],
      });
    } finally {
      addListenerSpy.mockRestore();
    }
  });

  it("snapshots edit base text and conflict tokens on open so remote refreshes do not clobber descriptions or resend untouched bodies", async () => {
    let appStateListener: ((state: string) => void) | undefined;
    const addListenerSpy = vi.spyOn(AppState, "addEventListener").mockImplementation(((
      _type: string,
      listener: (state: string) => void,
    ) => {
      appStateListener = listener;
      return { remove: vi.fn() };
    }) as typeof AppState.addEventListener);

    let headSha = "a".repeat(40);
    let remoteDescription = "Original description";
    let remoteBodySha256 = "1".repeat(64);
    let remoteUpdatedAt = "2026-11-29T10:00:00.000Z";
    const postedEdits: Array<Record<string, unknown>> = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (
          request.path === "/api/code/project-pull-requests/actions" &&
          typeof request.body === "string"
        ) {
          const parsed = JSON.parse(request.body) as Record<string, unknown>;
          if (parsed.kind === "edit") {
            postedEdits.push(parsed);
            if (typeof parsed.body === "string" && parsed.expectedBodySha256 !== remoteBodySha256) {
              return Response.json({ status: "refused", reason: "stale" });
            }
            return Response.json({ status: "done" });
          }
        }
        const response = await baseStudio.authenticatedFetch(request);
        if (
          (request.path === "/api/code/project-pull-requests/detail" ||
            request.path === "/api/code/project-pull-requests/detail/refresh") &&
          response.ok
        ) {
          const json = (await response.json()) as {
            detail: {
              headSha: string;
              description: string;
              bodySha256: string;
              updatedAt: string;
            };
          };
          json.detail.headSha = headSha;
          json.detail.description = remoteDescription;
          json.detail.bodySha256 = remoteBodySha256;
          json.detail.updatedAt = remoteUpdatedAt;
          return Response.json(json);
        }
        return response;
      },
    };
    const nextTransports = [wrappedStudio, ...scenario.transports.slice(1)];
    context.session = {
      ...(context.session as Record<string, unknown>),
      transport: wrappedStudio,
      transports: nextTransports,
      transportForHost: (hostId: string) =>
        nextTransports.find((transport) => transport.hostId === hostId),
    };
    try {
      act(() => root.unmount());
      document.body.replaceChildren();
      await mount();

      await press("mobile-pr-row-812");
      await press("mobile-pr-edit-open");

      // Remote description changes and detail reloads while the edit form is open.
      headSha = "b".repeat(40);
      remoteDescription = "Edited remotely on GitHub";
      remoteBodySha256 = "2".repeat(64);
      remoteUpdatedAt = "2026-11-29T10:05:00.000Z";
      await act(async () => {
        appStateListener?.("active");
      });
      await settle();
      await press("mobile-pr-load-new-commits");

      expect(seen("mobile-pr-edit-remote-changed")).toBeDefined();

      // 1. Editing ONLY the title must not resend the untouched body.
      const titleInput = seen("mobile-pr-edit-title") as HTMLInputElement | undefined;
      if (titleInput === undefined) throw new Error("mobile-pr-edit-title missing");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          titleInput,
          "Title-only edit",
        );
        titleInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      await press("mobile-pr-edit-save");

      expect(postedEdits).toHaveLength(1);
      expect(postedEdits[0]).toMatchObject({
        kind: "edit",
        title: "Title-only edit",
      });
      expect(postedEdits[0]).not.toHaveProperty("body");

      // 2. Re-open editor on the 2222... snapshot, then change remote again before saving a body edit.
      await press("mobile-pr-edit-open");
      headSha = "c".repeat(40);
      remoteDescription = "Another remote edit";
      remoteBodySha256 = "3".repeat(64);
      remoteUpdatedAt = "2026-11-29T10:10:00.000Z";
      await act(async () => {
        appStateListener?.("active");
      });
      await settle();
      await press("mobile-pr-load-new-commits");

      const bodyInput = seen("mobile-pr-edit-body") as HTMLTextAreaElement | undefined;
      if (bodyInput === undefined) throw new Error("mobile-pr-edit-body missing");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          bodyInput,
          "My local body edit",
        );
        bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      await press("mobile-pr-edit-save");

      // Must send the original snapshot's conflict tokens (2222... / 10:05), not the refreshed ones (3333... / 10:10).
      expect(postedEdits).toHaveLength(2);
      expect(postedEdits[1]).toMatchObject({
        kind: "edit",
        body: "My local body edit",
        expectedBodySha256: "2".repeat(64),
        expectedUpdatedAt: "2026-11-29T10:05:00.000Z",
      });
    } finally {
      addListenerSpy.mockRestore();
    }
  });
});

describe("pull request task-list toggle helper", () => {
  it("toggles only real GFM tasks and ignores checkbox text inside fenced code blocks", () => {
    const markdown = ["- [x] First", "```md", "- [ ] Inside fence", "```", "- [ ] Second"].join(
      "\n",
    );
    const toggled = toggleDescriptionTaskItem(markdown, 1);
    expect(toggled).toBe(
      ["- [x] First", "```md", "- [ ] Inside fence", "```", "- [x] Second"].join("\n"),
    );
  });
});

describe("pull requests saved on the phone", () => {
  it.each([
    { number: 812, rowId: "mobile-pr-row-812" },
    { number: 12, rowId: "mobile-mr-row-12" },
  ])(
    "opens the saved detail and diff of $rowId read-only while its computer is out of reach",
    async ({ number, rowId }) => {
      const transport = scenario.transports[0];
      if (transport === undefined) throw new Error("the sample has a computer");
      const list = await listMobilePullRequests(transport, { forges: ["gitlab"] });
      const row =
        list.status === "ready" ? list.rows.find((entry) => entry.number === number) : undefined;
      if (row === undefined) throw new Error("Missing sample row");
      const read = await loadMobilePullRequestDetail(transport, {
        forge: row.forge,
        projectId: row.projectId,
        repositoryOwner: row.repositoryOwner,
        repositoryName: row.repositoryName,
        number: row.number,
      });
      if (read.status !== "ready") throw new Error("Missing sample detail");
      const asked: string[] = [];
      context.kept = {
        noteThreadPage: async () => undefined,
        notePullRequestPage: async () => undefined,
        threadPage: async () => undefined,
        pullRequestRows: (hostId: string) => (hostId === studio ? [row] : []),
        forgetPullRequestPage: async () => undefined,
        whenLoaded: async () => undefined,
        pullRequestPage: async (hostId: string) => {
          asked.push(hostId);
          return {
            page: { view: read.view, row },
            savedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
          };
        },
      };
      // The phone is opened again with no computer in reach.
      act(() => root.unmount());
      document.body.replaceChildren();
      context.session = {
        ...(context.session as object),
        health: scenario.hosts.map((host) => ({
          hostId: String(host.hostId),
          kind: "unavailable",
        })),
        transport: undefined,
        transports: [],
        transportForHost: () => undefined,
      };
      await mount();
      await press(rowId);
      expect(asked).toEqual([studio]);
      expect(seen("mobile-pull-request-saved-page")?.textContent).toContain("Read-only until");
      expect(seen("mobile-pull-request-saved-page")?.textContent).toContain(
        "Last loaded details and diff only.",
      );
      expect(seen("mobile-pr-detail")?.textContent).toContain(row.title);
      expect(seen("mobile-pr-merge-open")).toBeUndefined();
      await press("mobile-pr-tab-changes");
      await press("mobile-pr-file-0");
      expect(seen("mobile-pr-unified-diff")?.textContent).toContain("const groupBy");
      expect(seen("mobile-diff-line-RIGHT-2")).toBeUndefined();
      context.kept = undefined;
    },
  );
});

describe("host pull request reconciliation", () => {
  it("lists a computer's saved pull requests read-only when it is out of reach after a restart", () => {
    const studioHost = "11111111-1111-4111-8111-111111111111";
    const saved = { number: 812, title: "Saved" } as never;
    const reconciled = reconcileHostPullRequestLists({
      previous: new Map(),
      hostIds: [studioHost],
      health: [{ hostId: studioHost, kind: "unavailable" } as never],
      incoming: [],
      savedRows: (hostId) => (hostId === studioHost ? [saved] : []),
    });
    const snapshot = reconciled.get(studioHost);
    expect(snapshot?.rows).toEqual([saved]);
    expect(snapshot?.state).toBe("stale");
    expect(snapshot?.outOfReach).toBe(true);
    expect(snapshot?.notice).toContain("saved on this phone");
  });

  it("keeps a reached computer's own failure in view rather than folding it out of reach", () => {
    // A computer whose pull request service answers 503 was reached; its notice
    // names the real failure, so it stays out of the "out of reach" line.
    const studio = "11111111-1111-4111-8111-111111111111";
    const travel = "22222222-2222-4222-8222-222222222222";
    const reconciled = reconcileHostPullRequestLists({
      previous: new Map(),
      hostIds: [studio, travel],
      health: [],
      incoming: [
        {
          hostId: studio,
          status: "unavailable",
          reason: "unavailable",
          message: "Pull requests are unavailable on this computer right now.",
        },
        {
          hostId: travel,
          status: "unavailable",
          reason: "unreachable",
          message: "This computer could not be reached.",
        },
      ],
    });
    expect(reconciled.get(studio)?.outOfReach).toBe(false);
    expect(reconciled.get(studio)?.notice).toBe(
      "Pull requests are unavailable on this computer right now.",
    );
    expect(reconciled.get(travel)?.outOfReach).toBe(true);
  });

  it("retains previously loaded pull requests as stale when a host hits a rate limit", () => {
    const initialView = decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1 },
      projects: [
        {
          kind: "connected",
          projectId: "20000000-0000-4000-8000-000000000002",
          projectName: "Octant",
          repositoryOwner: "octocat",
          repositoryName: "octant",
        },
      ],
      rows: [
        {
          projectId: "20000000-0000-4000-8000-000000000002",
          projectName: "Octant",
          repositoryOwner: "octocat",
          repositoryName: "octant",
          number: 812,
          title: "Keep stale rows visible",
          author: "octocat",
          baseBranch: "main",
          headBranch: "feat/keep-stale",
          draft: false,
          state: "open",
          checks: "passing",
          mergeability: "mergeable",
          review: "approved",
          updatedAt: "2026-08-10T09:20:00.000Z",
          linkedThreads: [],
        },
      ],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-10T09:30:00.000Z" },
      generatedAt: "2026-08-10T09:30:00.000Z",
    });
    const initial = reconcileHostPullRequestLists({
      previous: new Map(),
      hostIds: [studio],
      health: [],
      incoming: [
        {
          hostId: studio,
          status: "ready",
          projects: initialView.projects,
          rows: initialView.rows,
          freshness: initialView.freshness,
          truncated: false,
        },
      ],
    });
    const rateLimitedView = decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1 },
      projects: [],
      rows: [],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: {
        status: "stale",
        staleReason: "rate-limited",
        lastSuccessfulRefreshAt: "2026-08-10T09:30:00.000Z",
        retryAfter: "2026-08-10T09:45:00.000Z",
      },
      generatedAt: "2026-08-10T09:31:00.000Z",
    });
    const afterRateLimit = reconcileHostPullRequestLists({
      previous: initial,
      hostIds: [studio],
      health: [],
      incoming: [
        {
          hostId: studio,
          status: "ready",
          projects: initialView.projects,
          rows: rateLimitedView.rows,
          freshness: rateLimitedView.freshness,
          truncated: false,
        },
      ],
    });
    const entry = afterRateLimit.get(studio);
    expect(entry?.state).toBe("rate-limited");
    expect(entry?.stale).toBe(true);
    expect(entry?.rows.map((row) => row.number)).toEqual([812]);
  });
});

describe("Merge when ready's off switch", () => {
  it("is offered for auto-merge turned on in GitHub, which Octant's switch does not know of", () => {
    const github = { merging: "auto-merge" as const };
    expect(
      pullRequestMergeWhenReadyOn({ turnedHere: undefined, switchRead: false, row: github }),
    ).toBe(true);
    expect(pullRequestMergeWhenReadyOn({ turnedHere: undefined, switchRead: true, row: {} })).toBe(
      true,
    );
    expect(pullRequestMergeWhenReadyOn({ turnedHere: undefined, switchRead: false, row: {} })).toBe(
      false,
    );
    // What the person just did here wins over a row read before it.
    expect(pullRequestMergeWhenReadyOn({ turnedHere: false, switchRead: true, row: github })).toBe(
      false,
    );
  });
});

it("opens a GitLab merge request from Needs my review, reviews its head and confirms only an allowed method", async () => {
  await press("mobile-prs-filters");
  await press("mobile-prs-filter-review");
  await press("mobile-prs-filter-review-needs-my-review");
  expect(seen("mobile-mr-row-12")?.textContent).toContain("!12");
  await press("mobile-mr-row-12");
  expect(seen("mobile-pr-detail")?.textContent).not.toContain("Open on GitLab");
  await press("mobile-pr-links");
  expect(seen("mobile-pr-links-link-open")?.textContent).toContain("Open on GitLab");
  for (const action of [
    "tab-guide",
    "edit-open",
    "reviewers",
    "work-on-pr",
    "body-reactions",
    "start-code-thread",
  ]) {
    expect(seen("mobile-pr-" + action)).toBeUndefined();
  }
  await press("mobile-pr-tab-conversation");
  expect(seen("mobile-pr-labels")).toBeUndefined();
  await setField("mobile-pr-comment-input", "/merge");
  await press("mobile-pr-action-comment");
  expect(seen("mobile-pr-action-notice")?.textContent).toContain("quick action");
  await setField("mobile-pr-comment-input", "This looks good");
  await press("mobile-pr-action-comment");
  expect(seen("mobile-pr-action-notice")?.textContent).toContain("Posted");
  await press("mobile-pr-reply-open-0");
  await setField("mobile-pr-reply-input-0", "Yes, on a tablet too.");
  await press("mobile-pr-reply-send-0");
  expect(seen("mobile-pr-action-notice")?.textContent).toContain("Posted your reply.");
  await press("mobile-pr-action-approve");
  expect(seen("mobile-pr-review-preview")?.textContent).toContain("!12");
  await press("mobile-pr-review-confirm");
  expect(seen("mobile-pr-action-notice")?.textContent).toContain("Approved the merge request");
  await press("mobile-pr-action-close");
  await press("mobile-pr-action-reopen");
  await press("mobile-pr-tab-overview");
  await press("mobile-pr-merge-when-ready-open");
  expect(seen("mobile-pr-merge")?.textContent).toContain("GitLab");
  await press("mobile-pr-merge-confirm");
  await press("mobile-pr-merge-when-ready-off");
  await press("mobile-pr-merge-open");
  expect(seen("mobile-pr-merge")?.textContent).toContain("Merge !12 now?");
  expect(seen("mobile-pr-merge")?.textContent).toContain("merge commit");
  expect(seen("mobile-pr-merge")?.textContent).not.toContain("Squash");
  await press("mobile-pr-merge-confirm");
  expect(seen("mobile-pr-detail")?.textContent).toContain("Merged");
}, 30000);

it("includes line comments in a GitLab verdict without offering an unsupported comment-only review", async () => {
  await press("mobile-mr-row-12");
  await press("mobile-pr-tab-changes");
  await press("mobile-pr-file-0");
  await press("mobile-diff-line-RIGHT-2");
  await setField("mobile-pr-line-comment-input", "Keep the current grouping.");
  await press("mobile-pr-line-comment-save");
  await press("mobile-pr-diff-review-drafts");
  expect(seen("mobile-pr-action-review-comment")).toBeUndefined();
  await press("mobile-pr-action-request-changes");
  expect(seen("mobile-pr-review-preview")?.textContent).toContain("Keep the current grouping.");
  await press("mobile-pr-review-confirm");
  expect(seen("mobile-pr-action-notice")?.textContent).toContain("Requested changes.");
}, 30000);

it("keeps a read-only pairing out of forge accounts and GitLab writes", async () => {
  act(() => root.unmount());
  document.body.replaceChildren();
  const source = scenario.transports[0];
  if (!source) throw new Error("Missing sample computer");
  const send = source.authenticatedFetch;
  const fetch = vi.spyOn(source, "authenticatedFetch").mockImplementation(async (request) => {
    const response = await send(request);
    if (request.path !== "/api/remote/auth/device") return response;
    const device = (await response.json()) as Record<string, unknown>;
    return Response.json({ ...device, accessLevel: "read-only" });
  });
  try {
    await mount();
    await press("mobile-mr-row-12");
    expect(seen("mobile-pr-links")?.getAttribute("aria-label")).toContain("!12");
    expect(seen("mobile-pr-detail")?.textContent).not.toContain("!12");
    expect(seen("mobile-pr-merge")).toBeUndefined();
    expect(seen(`mobile-mr-auto-fix-on-${unlistedThread}`)).toBeUndefined();
    expect(seen(`mobile-pr-babysit-on-${unlistedThread}`)).toBeUndefined();
    await press("mobile-pr-tab-conversation");
    expect(seen("mobile-pr-action-comment")).toBeUndefined();
    expect(seen("mobile-pr-action-approve")).toBeUndefined();
    expect(fetch.mock.calls.map(([request]) => request.path)).not.toContain(
      "/api/code/forge-accounts",
    );
  } finally {
    fetch.mockRestore();
  }
}, 30000);

it("drops a GitLab confirmation after a refresh and refuses a head the phone has not shown", async () => {
  const source = scenario.transports[0];
  if (!source) throw new Error("Missing sample computer");
  await press("mobile-mr-row-12");
  expect(seen("mobile-pr-merge-open")).toBeUndefined();
  await press("mobile-pr-merge-refresh");
  await press("mobile-pr-merge-open");
  expect(seen("mobile-pr-merge-confirm")).toBeDefined();
  const send = source.authenticatedFetch;
  let head = "a".repeat(40);
  const fetch = vi.spyOn(source, "authenticatedFetch").mockImplementation(async (request) => {
    const response = await send(request);
    if (request.path !== "/api/code/project-pull-requests/detail/refresh") return response;
    const view = (await response.json()) as { detail: Record<string, unknown> };
    return Response.json({
      ...view,
      detail: { ...view.detail, headSha: head, diff: skipDiff("loads labels") },
    });
  });
  try {
    await press("mobile-pr-tab-conversation");
    await setField("mobile-pr-comment-input", "Checking the new changes.");
    await press("mobile-pr-action-comment");
    await press("mobile-pr-tab-overview");
    expect(seen("mobile-pr-merge-confirm")).toBeUndefined();
    await press("mobile-pr-merge-when-ready-open");
    expect(seen("mobile-pr-merge-skips")?.textContent).toContain("loads labels");
    await press("mobile-pr-merge-cancel");
    head = "b".repeat(40);
    await press("mobile-pr-merge-open");
    expect(seen("mobile-pr-merge-confirm")).toBeUndefined();
    expect(seen("mobile-pr-merge-skips")).toBeUndefined();
    expect(seen("mobile-pr-merge-notice")?.textContent).toContain("changed");
  } finally {
    fetch.mockRestore();
  }
}, 30000);

it("requires another review if the same GitLab path and head move to a different address", async () => {
  const source = scenario.transports[0];
  if (!source) throw new Error("Missing sample computer");
  await press("mobile-mr-row-12");
  await press("mobile-pr-merge-refresh");
  const send = source.authenticatedFetch;
  const fetch = vi.spyOn(source, "authenticatedFetch").mockImplementation(async (request) => {
    const response = await send(request);
    if (request.path !== "/api/code/project-pull-requests/detail/refresh") return response;
    const view = (await response.json()) as { detail: { url: string } };
    return Response.json({
      ...view,
      detail: { ...view.detail, url: view.detail.url.replace("gitlab.com", "gitlab.example.org") },
    });
  });
  try {
    await press("mobile-pr-merge-open");
    expect(seen("mobile-pr-merge-confirm")).toBeUndefined();
    expect(seen("mobile-pr-merge-notice")?.textContent).toContain("changed");
    await press("mobile-pr-tab-conversation");
    await setField("mobile-pr-comment-input", "Checking review");
    await press("mobile-pr-action-comment");
    expect(seen("mobile-pr-detail-error")?.textContent).toContain("GitLab address changed");
    expect(seen("mobile-pr-action-approve")).toBeUndefined();
  } finally {
    fetch.mockRestore();
  }
}, 30000);

it("offers separate Auto-fix and Babysit confirmations on a linked GitLab merge request", async () => {
  const choose = (button: string) =>
    vi.spyOn(Alert, "alert").mockImplementation((_title, _body, buttons) => {
      buttons?.find((entry) => entry.text === button)?.onPress?.();
    });
  try {
    await press("mobile-mr-row-12");
    choose("Turn on Auto-fix");
    await press(`mobile-mr-auto-fix-on-${unlistedThread}`);
    expect(seen("mobile-pr-babysit")?.textContent).toContain("Auto-fix");
    choose("Turn off Auto-fix");
    await press(`mobile-mr-auto-fix-off-${unlistedThread}`);
    choose("Required checks");
    await press(`mobile-pr-babysit-on-${unlistedThread}`);
    expect(seen("mobile-pr-babysit")?.textContent).toBe("Checking");
  } finally {
    vi.restoreAllMocks();
  }
}, 30000);

it("confirms a nested GitLab stack with each reviewed head and reports a train hold on the next layer", async () => {
  const source = scenario.transports[0];
  if (!source) throw new Error("Missing sample computer");
  const merges: unknown[] = [];
  const transport: typeof source = {
    ...source,
    authenticatedFetch: async (request) => {
      const body = JSON.parse(String(request.body ?? "{}")) as { number?: number; forge?: string };
      if (request.path === "/api/code/project-pull-requests/merge-stack") {
        merges.push(body);
        return Response.json({
          status: "stopped",
          merged: [12],
          stoppedAt: 13,
          outcome: { status: "not-landed" },
        });
      }
      if (request.path === "/api/code/project-pull-requests/detail/refresh" && body.number === 13) {
        if (body.forge !== "gitlab") return new Response(null, { status: 404 });
        const response = await source.authenticatedFetch({
          ...request,
          body: JSON.stringify({ ...body, number: 12 }),
        });
        const detail = (await response.json()) as { detail: Record<string, unknown> };
        return Response.json({
          ...detail,
          query: body,
          detail: {
            ...detail.detail,
            number: 13,
            url: String(detail.detail.url).replace("merge_requests/12", "merge_requests/13"),
            baseBranch: "feature/review-filters",
            headBranch: "feature/labels",
            headSha: "d".repeat(40),
          },
        });
      }
      const response = await source.authenticatedFetch(request);
      if (
        !["/api/code/project-pull-requests", "/api/code/project-pull-requests/refresh"].includes(
          request.path,
        )
      )
        return response;
      const list = (await response.json()) as { rows: Array<Record<string, unknown>> };
      const bottom = list.rows.find((row) => row.forge === "gitlab");
      if (bottom)
        list.rows.push({
          ...bottom,
          number: 13,
          baseBranch: bottom.headBranch,
          headBranch: "feature/labels",
        });
      return Response.json(list);
    },
  };
  context.session = {
    ...(context.session as Record<string, unknown>),
    transport,
    transports: [transport],
    transportForHost: () => transport,
  };
  act(() => root.unmount());
  document.body.replaceChildren();
  await mount();
  await press("mobile-mr-row-12");
  await press("mobile-pr-merge-refresh");
  expect(seen("mobile-pr-rebase-stack-open")).toBeUndefined();
  await press("mobile-pr-merge-stack-open");
  expect(seen("mobile-pr-stack")?.textContent).toContain(
    "!12 feature/review-filters (fffffff), !13 feature/labels (ddddddd)",
  );
  await press("mobile-pr-merge-stack-confirm");
  expect(merges).toMatchObject([
    {
      forge: "gitlab",
      repositoryOwner: "acme/design",
      repositoryName: "mobile-kit",
      method: "merge",
      baseBranch: "main",
      confirmed: true,
      items: [
        { number: 12, headSha: "f".repeat(40) },
        { number: 13, headSha: "d".repeat(40) },
      ],
    },
  ]);
  expect(seen("mobile-pr-merge-notice")?.textContent).toContain("Merged !12. GitLab accepted !13");
}, 30000);
