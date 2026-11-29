// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow } from "@octant/client-runtime";
import { decodeCodeProjectPullRequestView } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../../design-system/theme";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import { RootNavigator } from "../navigation/RootNavigator";
import {
  pullRequestMergeWhenReadyOn,
  reconcileHostPullRequestLists,
} from "./pullRequestPresentation";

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
  return { session: undefined as unknown, rows: [] as ReadonlyArray<unknown> };
});

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  listAllHostsMobileInbox: async () => ({ rows: context.rows, failures: [] }),
  fetchMobileWorkProjects: async () => [],
  fetchMobileCodeProjects: async () => [],
}));
vi.mock("react-native-screens", () => ({}));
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
vi.mock("../inbox/CodeDeliveryTargetSheet", () => ({ CodeDeliveryTargetSheet: () => null }));
vi.mock("../ui/ModelPickerSheet", () => ({ ModelPickerSheet: () => null }));
vi.mock("../inbox/HomeComposerSheet", () => ({ HomeComposerSheet: () => null }));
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
function rowsIn(group: string): ReadonlyArray<string> {
  return [...(seen(`mobile-pr-group-${group}`)?.querySelectorAll("[data-testid]") ?? [])]
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter((id) => id.startsWith("mobile-pr-row-"));
}

beforeEach(async () => {
  globalThis.localStorage?.clear();
  scenario = createMobileMockScenario("full");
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
        repositoryOwner: "octocat",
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
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe("the phone's pull requests", () => {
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
    await press("mobile-pr-merge-confirm");
    expect(seen("mobile-pr-merge")).toBeUndefined();
    expect(seen("mobile-pr-detail")?.textContent).toContain("Merged");
  });

  it("offers Merge when ready's off switch once the computer turned it on, and drops it once off", async () => {
    await press("mobile-pr-row-44");
    expect(seen("mobile-pr-merge-when-ready-off")).toBeUndefined();
    await press("mobile-pr-merge-when-ready-open");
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
    await press("mobile-prs-group-by");
    await press("mobile-prs-group-by-repository");
    expect(rowsIn("repo-octocat-octant")).toEqual([
      "mobile-pr-row-812",
      "mobile-pr-row-815",
      "mobile-pr-row-809",
    ]);
    expect(rowsIn("repo-octocat-octant-site")).toEqual(["mobile-pr-row-44", "mobile-pr-row-47"]);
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

  it("a saved view restores its search, filters, sort and scope", async () => {
    await press("mobile-prs-group-by");
    await press("mobile-prs-group-by-repository");
    await press("mobile-prs-filter-state");
    await press("mobile-prs-filter-state-draft");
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
    expect(seen("mobile-pr-row-809")).toBeDefined();
    expect(seen("mobile-pr-row-812")).toBeUndefined();
    expect(seen("mobile-pr-row-44")).toBeUndefined();
  });

  it("approving sends the approve action and shows the host's answer", async () => {
    await press("mobile-pr-row-815");
    await press("mobile-pr-tab-conversation");
    await press("mobile-pr-action-approve");
    expect(seen("mobile-pr-action-notice")?.textContent).toContain("Approved the pull request.");
  });

  it("merge sends the head the person reviewed, and a moved head is refused with the reason", async () => {
    const movedHead = "f".repeat(40);
    const sentHeads: string[] = [];
    const baseStudio = scenario.transports[0];
    if (baseStudio === undefined) throw new Error("studio transport missing");
    const wrappedStudio = {
      ...baseStudio,
      authenticatedFetch: async (request: Parameters<typeof baseStudio.authenticatedFetch>[0]) => {
        if (request.path === "/api/code/project-pull-requests/detail/refresh") {
          const response = await baseStudio.authenticatedFetch(request);
          const json = (await response.json()) as {
            detail: Record<string, unknown>;
          };
          json.detail.headSha = movedHead;
          return Response.json(json);
        }
        if (request.path === "/api/code/project-pull-requests/merge") {
          const parsed = JSON.parse(String(request.body ?? "{}")) as { headSha?: string };
          if (parsed.headSha !== undefined) sentHeads.push(parsed.headSha);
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
    await press("mobile-pr-merge-open");
    await press("mobile-pr-merge-confirm");
    expect(sentHeads).toEqual([movedHead]);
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
    await press("mobile-prs-filter-review");
    await press("mobile-prs-filter-review-needs-my-review");
    expect(seen("mobile-pr-row-815")).toBeDefined();
    expect(seen("mobile-pr-row-812")).toBeUndefined();
    expect(seen("mobile-pr-row-44")).toBeUndefined();
  });

  it("renders the description task list and opens a changed file in the native diff view", async () => {
    await press("mobile-pr-row-812");
    const description = seen("mobile-pr-description")?.textContent ?? "";
    expect(description).toContain("☑");
    expect(description).toContain("☐");
    expect(seen("mobile-pr-start-code-thread")).toBeDefined();

    await press("mobile-pr-tab-changes");
    expect(seen("mobile-pr-commit-0")).toBeDefined();
    await press("mobile-pr-file-0");
    expect(seen("mobile-pr-unified-diff")).toBeDefined();
    await press("mobile-pr-file-diff-back");
    expect(seen("mobile-pr-files")).toBeDefined();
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
              entry.baseBranch = "feature/issue-812-mobile-polish-mock";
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
            json.detail.baseBranch = "feature/issue-812-mobile-polish-mock";
            json.detail.mergeability = "mergeable";
            json.detail.checks = [{ name: "CI", state: "success" }];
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
    await press("mobile-pr-merge-stack-confirm");
    expect(stackBodies).toHaveLength(1);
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
    expect(seen("mobile-pr-start-code-thread")).toBeUndefined();

    rateLimited = false;
    await press("mobile-pr-refresh");
    expect(seen("mobile-pr-host-stale")).toBeUndefined();
    expect(seen("mobile-pr-merge-open")).toBeDefined();
    expect(seen("mobile-pr-start-code-thread")).toBeDefined();

    await press("mobile-pr-tab-conversation");
    await press("mobile-pr-action-approve");
    expect(seen("mobile-pr-action-notice")?.textContent).toContain("Approved the pull request.");
  });
});

describe("host pull request reconciliation", () => {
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
