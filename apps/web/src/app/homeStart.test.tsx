import {
  decodeCodeBranchToPush,
  decodeCodeThreadId,
  decodeProjectId,
  type GithubRepositoryRow,
} from "@octant/contracts";
import { render, renderHook, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { codeShellBootstrap, settingsPastFirstRun } from "../App.test-fixtures";
import { HomeSectionsView } from "../home/sections/HomeSectionsView";
import { todayAt, turnsReport } from "../home/sections/HomeSectionsView.test-fixtures";
import { pullRequestCardCapability } from "../home/pullRequests";
import { workApproval } from "../palette/pendingRequests.test-fixtures";
import type { SharedPendingRequestRead } from "../pendingRequests/usePendingRequests";
import { useHomeReadSources, type HomeStartInput } from "./homeStart";

const settings = settingsPastFirstRun();
const workspace = codeShellBootstrap().workspace;
const emptyMap = new Map<string, never>();
const noAskClients = {};
const none: ReadonlyArray<never> = [];
const codeOnly: HomeStartInput["workingNowModes"] = ["code"];
const noPullRequests: HomeStartInput["githubPullRequestCapability"] = { readable: false };
const noActions = {} as never;
const stubClient = {} as never;
const openNothing = () => undefined;
const hostResourceClient = { read: async () => ({ status: "refused" as const }) } as never;
const loadHomePullRequests = (async () => undefined) as never;
const unreadBoard: HomeStartInput["board"] = {
  status: "loading",
  entries: [],
  reread: openNothing,
};
const nothingWaiting: SharedPendingRequestRead = {
  read: {
    status: "ready",
    requests: [],
    workflowQuestions: [],
    asks: [],
    lostOfferModes: new Set(),
    read: 1,
  },
  refresh: () => undefined,
};

/** Every input but the computers held constant, so only they can move the model. */
function input(computerSnapshots: HomeStartInput["computerSnapshots"]): HomeStartInput {
  return {
    actions: noActions,
    activeMode: "code",
    threadBoardAvailable: true,
    activePaneId: undefined,
    board: unreadBoard,
    onOpenBoardEntry: openNothing,
    sidebarListsThreads: false,
    noThreadsYet: true,
    agentRunClient: undefined as never,
    browserAutomationClient: undefined,
    chatClient: stubClient,
    codeCheckouts: none,
    codeClient: stubClient,
    codeThreads: none,
    computerSnapshots,
    feedRevision: 0,
    githubPullRequestCapability: noPullRequests,
    githubPluginEffective: true,
    hostFederationTransports: undefined,
    hostResourceClient,
    isDesktop: false,
    loadHomePullRequests,
    needsYouCoordinatorTitles: emptyMap,
    needsYouThreadProviders: emptyMap,
    otherComputerAsks: none,
    onOpenOtherComputerAsk: openNothing,
    needsYouAskClients: noAskClients,
    now: 0,
    openRunningServiceLive: undefined,
    forwardRunningServicePort: undefined,
    pendingRequestClient: undefined,
    pendingRequestRead: nothingWaiting,
    remoteRunningServicesClient: undefined,
    runningServicesClient: undefined,
    runningServicesRemoteHost: undefined,
    serverUrl: "http://127.0.0.1:13773",
    settings,
    workingNowBoardFacts: emptyMap,
    workingNowHost: undefined,
    workingNowModes: codeOnly,
    workingNowProjectNames: emptyMap,
    workingNowProviders: emptyMap,
    workingNowThreads: none,
    finishedThreads: none,
    workRequestClient: undefined as never,
    workTurnClient: stubClient,
    workspace,
  };
}

const devbox = {
  hostId: "10000000-0000-4000-8000-000000000042",
  kind: "remote",
  displayName: "Devbox",
  origin: "https://devbox.example",
  // Connected but not readable, so the card lists it without asking it for load.
  state: "unauthorized",
  health: "unauthorized",
  actions: {},
} as never;

describe("Home's sources", () => {
  it.each(["chat", "work", "code"] as const)(
    "opens the shared Board from Home over a %s thread unless the plugin is off",
    (activeMode) => {
      const openThreadBoard = vi.fn();
      const openSidebarList = vi.fn();
      const actions = { openThreadBoard, openSidebarList, closeWorkspaceReaders: vi.fn() };
      const { result, rerender } = renderHook(
        (threadBoardAvailable: boolean) =>
          useHomeReadSources({
            ...input(none),
            activeMode,
            threadBoardAvailable,
            actions: actions as never,
          }),
        { initialProps: true },
      );
      result.current?.workingNow.onOpenRunning();
      expect(openThreadBoard).toHaveBeenCalledOnce();
      expect(openSidebarList).not.toHaveBeenCalled();
      rerender(false);
      result.current?.workingNow.onOpenRunning();
      expect(openThreadBoard).toHaveBeenCalledOnce();
      expect(openSidebarList).toHaveBeenCalledWith("working");
    },
  );

  it("keeps its identity across renders that change nothing", () => {
    const { result, rerender } = renderHook(
      ({ snapshots }: { readonly snapshots: HomeStartInput["computerSnapshots"] }) =>
        useHomeReadSources(input(snapshots)),
      { initialProps: { snapshots: none } },
    );
    const first = result.current;
    expect(first).toBeDefined();
    rerender({ snapshots: none });
    expect(result.current).toBe(first);
  });

  it("re-derives the computers Home lists when a paired computer joins, with no other input changing", () => {
    const { result, rerender } = renderHook(
      ({ snapshots }: { readonly snapshots: HomeStartInput["computerSnapshots"] }) =>
        useHomeReadSources(input(snapshots)),
      { initialProps: { snapshots: [] as HomeStartInput["computerSnapshots"] } },
    );
    const before = result.current;
    expect(before?.computers.hosts.map((host) => host.name)).toHaveLength(1);

    rerender({ snapshots: [devbox] });
    expect(result.current).not.toBe(before);
    expect(result.current?.computers.hosts.map((host) => host.name)).toEqual(["Devbox"]);
  });

  it("says yet only while every paired computer answers, since one that is off may hold threads", () => {
    type State = HomeStartInput["computerSnapshots"][number]["state"];
    const yet = (state: State, rest: Partial<HomeStartInput> = {}) =>
      renderHook(() =>
        useHomeReadSources({ ...input([{ ...(devbox as object), state } as never]), ...rest }),
      ).result.current?.noThreadsYet;
    expect(yet("ready")).toBe(true);
    expect(yet("ready", { noThreadsYet: false })).toBe(false);
    expect(yet("ready", { pairedRequestsUnavailable: true })).toBe(false);
    const away: ReadonlyArray<State> = [
      "connecting",
      "stale",
      "unavailable",
      "unauthorized",
      "incompatible",
    ];
    for (const state of away) expect(yet(state)).toBe(false);
  });

  it("reads the window's own pending-request list instead of asking again", async () => {
    const list = vi.fn(async () => ({ requests: [], truncated: false }));
    const read: SharedPendingRequestRead = {
      read: {
        status: "ready",
        requests: [workApproval()],
        workflowQuestions: [],
        asks: [],
        lostOfferModes: new Set(),
        read: 1,
      },
      refresh: vi.fn(),
    };
    const sources = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        activeMode: "work",
        pendingRequestClient: { list },
        pendingRequestRead: read,
        workingNowModes: ["chat", "work"],
      }),
    ).result.current;
    if (sources === undefined) throw new Error("Home had no sources.");
    render(
      <HomeSectionsView
        counts={{ needYou: 1, working: 0, finished: 0 }}
        generation={0}
        onRefresh={openNothing}
        sections={[{ id: "needs-you", column: "main" }]}
        sources={sources}
      />,
    );

    expect(
      await screen.findByRole("group", { name: "Quarterly report is waiting for you" }),
    ).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });

  it("reads today's turns once while Home's sources are rebuilt around the same usage client", async () => {
    const diagnostics = vi.fn(async () =>
      turnsReport([{ at: todayAt(0), stopReason: "end-of-turn" }]),
    );
    const usageClient = { diagnostics } as never;
    const { result, rerender } = renderHook(
      ({ feedRevision }: { readonly feedRevision: number }) =>
        useHomeReadSources({ ...input(none), feedRevision, usageClient }),
      { initialProps: { feedRevision: 0 } },
    );
    const page = (sources: ReturnType<typeof useHomeReadSources>) => {
      if (sources === undefined) throw new Error("Home had no sources.");
      return (
        <HomeSectionsView
          counts={{ needYou: 0, working: 0, finished: 0 }}
          generation={0}
          onRefresh={openNothing}
          sections={[{ id: "activity", column: "side" }]}
          sources={sources}
        />
      );
    };
    const view = render(page(result.current));
    const today = await screen.findByRole("region", { name: "Today" });
    expect(within(today).getByRole("listitem")).toHaveTextContent("1 turn today");

    // A run's progress rebuilds the sources; the turns have not changed.
    const before = result.current;
    rerender({ feedRevision: 1 });
    expect(result.current).not.toBe(before);
    view.rerender(page(result.current));

    expect(diagnostics).toHaveBeenCalledTimes(1);
  });

  it("waits for GitHub's answer before saying whether pull requests can be read, in any mode", () => {
    const sources = (overrides: Partial<HomeStartInput>) =>
      renderHook(() => useHomeReadSources({ ...input(none), ...overrides })).result.current
        ?.pullRequests.availability;
    expect(sources({ githubPullRequestCapability: undefined })).toEqual({ status: "loading" });
    expect(
      sources({
        activeMode: "work",
        githubPullRequestCapability: { readable: true, login: "ada" },
      }),
    ).toEqual({ status: "available" });
    expect(sources({ githubPluginEffective: false })).toEqual({
      status: "unavailable",
      sentence: "GitHub is off.",
    });
  });

  it("offers one route to GitHub settings when secure storage blocks pull requests and checks", () => {
    const openSettings = vi.fn();
    const start = input(none);
    const sources = renderHook(() =>
      useHomeReadSources({
        ...start,
        actions: { ...start.actions, openSettings },
        githubPullRequestCapability: pullRequestCardCapability({
          state: "insecure-storage",
          capabilities: [],
        }),
      }),
    ).result.current;
    if (sources === undefined) throw new Error("Home had no sources.");
    const page = render(
      <HomeSectionsView
        counts={{ needYou: 1, working: 0, finished: 0 }}
        generation={0}
        onRefresh={openNothing}
        sections={[
          { id: "pull-requests", column: "main" },
          { id: "ci-failures", column: "main" },
        ]}
        sources={sources}
      />,
    );

    expect(screen.getByText(/GitHub sign-in needs secure storage/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
    screen.getByRole("button", { name: "GitHub settings" }).click();
    expect(openSettings).toHaveBeenCalledExactlyOnceWith({
      section: "github",
      setting: "github-connection",
    });
    page.rerender(
      <HomeSectionsView
        counts={{ needYou: 1, working: 0, finished: 0 }}
        generation={0}
        onRefresh={openNothing}
        sections={[{ id: "ci-failures", column: "main" }]}
        sources={sources}
      />,
    );
    expect(screen.getByRole("button", { name: "GitHub settings" })).toBeVisible();
  });

  it("wires Clone and See all on Your repositories through openProjectCreate and excludes active Code Projects", () => {
    const openProjectCreate = vi.fn();
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000011");
    const archivedProjectId = decodeProjectId("10000000-0000-4000-8000-000000000012");
    const row: GithubRepositoryRow = {
      nodeId: "R_home_repo",
      owner: "octant",
      name: "starter",
      visibility: "public",
      viewerPermission: "admin",
      capabilities: [],
    };
    const built = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        actions: { openProjectCreate } as never,
        githubClient: { readCatalogue: vi.fn() } as never,
        githubRepositoryCatalogueCapability: { readable: true },
        codeProjects: [
          {
            id: projectId,
            type: "code",
            name: "Octant",
            lifecycle: "active",
            connectedRepository: { host: "GitHub.com", owner: "Octant", repository: "Octant" },
          } as never,
          {
            id: archivedProjectId,
            type: "code",
            name: "Old",
            lifecycle: "archived",
            connectedRepository: { host: "github.com", owner: "octant", repository: "old" },
          } as never,
        ],
      }),
    ).result.current;

    expect(built?.repositories.availability).toEqual({ status: "available" });
    expect(built?.repositories.localRepositoryKeys.has("github.com/octant/octant")).toBe(true);
    expect(built?.repositories.localRepositoryKeys.has("github.com/octant/old")).toBe(false);

    built?.repositories.onClone(row);
    expect(openProjectCreate).toHaveBeenCalledWith("code", {
      source: "github",
      bulk: true,
      initialRepository: row,
    });

    built?.repositories.onOpenAll?.();
    expect(openProjectCreate).toHaveBeenLastCalledWith("code", {
      source: "github",
      bulk: true,
    });
  });

  it("closes Home and opens code-git for thread-owned branches or openProject for Project-only branches", () => {
    const closeWorkspaceReaders = vi.fn();
    const openCodeSurface = vi.fn(async () => undefined);
    const openProject = vi.fn(async () => undefined);
    const readBranchesToPush = vi.fn();
    const built = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        actions: { closeWorkspaceReaders, openCodeSurface, openProject } as never,
        codeClient: { readBranchesToPush } as never,
      }),
    ).result.current;

    expect(built?.branchesToPush.availability).toEqual({ status: "available" });

    const threadOwned = decodeCodeBranchToPush({
      checkoutId: "10000000-0000-4000-8000-000000000021",
      projectId: "10000000-0000-4000-8000-000000000001",
      projectName: "Octant",
      branch: "feature/widgets",
      upstream: "origin/feature/widgets",
      commitsAhead: 3,
      threadId: "20000000-0000-4000-8000-000000000021",
      threadTitle: "Widgets",
      observedAt: "2026-12-06T10:00:00.000Z",
    });
    built?.branchesToPush.onPush(threadOwned);
    expect(closeWorkspaceReaders).toHaveBeenCalledTimes(1);
    expect(openCodeSurface).toHaveBeenCalledExactlyOnceWith({
      kind: "code-git",
      threadId: threadOwned.threadId,
      title: "Git",
    });

    const projectOnly = decodeCodeBranchToPush({
      checkoutId: "10000000-0000-4000-8000-000000000022",
      projectId: "10000000-0000-4000-8000-000000000001",
      projectName: "Octant",
      branch: "main",
      upstream: "origin/main",
      commitsAhead: 1,
      observedAt: "2026-12-06T10:00:00.000Z",
    });
    built?.branchesToPush.onPush(projectOnly);
    expect(closeWorkspaceReaders).toHaveBeenCalledTimes(2);
    expect(openProject).toHaveBeenCalledExactlyOnceWith(
      projectOnly.projectId,
      "code",
      projectOnly.projectName,
    );

    // Remote host marks Branches with work to push unavailable.
    const remoteBuilt = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        codeClient: { readBranchesToPush } as never,
        workingNowHost: "Studio Mac",
      }),
    ).result.current;
    expect(remoteBuilt?.branchesToPush.availability).toEqual({
      status: "unavailable",
      sentence: "Branches with work to push are only checked on this computer.",
    });
    expect(remoteBuilt?.branchesToPush.read).toBeUndefined();
  });

  it("lists pinned active Code threads from every Project, whichever mode the window is in", () => {
    const closeWorkspaceReaders = vi.fn();
    const selectCodeThread = vi.fn();
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000031");
    const threadId = decodeCodeThreadId("20000000-0000-4000-8000-000000000031");
    const built = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        activeMode: "chat",
        allProjectNames: new Map([[String(projectId), "Octant"]]),
        actions: { closeWorkspaceReaders, selectCodeThread } as never,
        codeNavigation: [
          {
            threadId,
            title: "Pinned code thread",
            projectId,
            pinned: true,
            lifecycle: "active",
            checkoutChip: { checkoutKind: "managed-worktree", label: "feature/pin" },
            executionPolicy: "approval-gated",
            providerInstanceId: "40000000-0000-4000-8000-000000000001" as never,
          },
        ],
      }),
    ).result.current;

    expect(built?.pinnedThreads.threads).toEqual([
      expect.objectContaining({
        threadId: String(threadId),
        title: "Pinned code thread",
        pinned: true,
        branch: "feature/pin",
      }),
    ]);
    expect(built?.pinnedThreads.projectNames.get(String(projectId))).toBe("Octant");

    built?.pinnedThreads.onOpenThread(String(threadId), "code");
    expect(closeWorkspaceReaders).toHaveBeenCalledTimes(1);
    expect(selectCodeThread).toHaveBeenCalledExactlyOnceWith(String(threadId));
  });

  it("adds the pinned Chat and Work rows the window lists, and opens each in its own mode", () => {
    const selectChatThread = vi.fn();
    const selectWorkThread = vi.fn();
    const built = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        activeMode: "code",
        actions: { closeWorkspaceReaders: vi.fn(), selectChatThread, selectWorkThread } as never,
        pinnableThreads: [
          {
            mode: "chat",
            thread: { threadId: "chat-1", title: "Pinned chat", pinned: true, activity: "working" },
          },
          {
            mode: "work",
            thread: {
              threadId: "work-1",
              title: "Pinned brief",
              pinned: true,
              projectId: "work-project",
              awaitingKind: "user-input",
            },
          },
          { mode: "chat", thread: { threadId: "chat-2", title: "Not pinned" } },
        ],
      }),
    ).result.current;

    expect(built?.pinnedThreads.threads).toEqual([
      {
        mode: "chat",
        threadId: "chat-1",
        title: "Pinned chat",
        pinned: true,
        lifecycle: "active",
        executing: true,
      },
      {
        mode: "work",
        threadId: "work-1",
        title: "Pinned brief",
        projectId: "work-project",
        pinned: true,
        lifecycle: "active",
        awaitingKind: "user-input",
      },
    ]);

    built?.pinnedThreads.onOpenThread("chat-1", "chat");
    built?.pinnedThreads.onOpenThread("work-1", "work");
    expect(selectChatThread).toHaveBeenCalledExactlyOnceWith("chat-1");
    expect(selectWorkThread).toHaveBeenCalledExactlyOnceWith("work-1");
  });
});

it.each(["work", "code"] as const)(
  "opens a continued %s thread before navigation refreshes",
  (mode) => {
    const openThreadRecord = vi.fn();
    const closeWorkspaceReaders = vi.fn();
    const source = renderHook(() =>
      useHomeReadSources({
        ...input(none),
        isDesktop: true,
        windowCapability: "local",
        actions: { closeWorkspaceReaders, openThreadRecord } as never,
      }),
    ).result.current;
    const checkpoint = {
      mode,
      title: "Project plan",
      projectId: "10000000-0000-4000-8000-000000000011",
    };
    const threadId = "20000000-0000-4000-8000-000000000031";
    source?.gitHandovers?.open(threadId, checkpoint);
    expect(closeWorkspaceReaders).toHaveBeenCalledOnce();
    expect(openThreadRecord).toHaveBeenCalledExactlyOnceWith({ ...checkpoint, threadId });
  },
);
