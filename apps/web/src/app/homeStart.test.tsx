import { render, renderHook, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { codeShellBootstrap, settingsPastFirstRun } from "../App.test-fixtures";
import { HomeBoard } from "../home/board/HomeBoard";
import { turnsReport } from "../home/board/HomeBoard.test-fixtures";
import { workApproval } from "../palette/pendingRequests.test-fixtures";
import type { SharedPendingRequestRead } from "../pendingRequests/usePendingRequests";
import { useHomeBoardSources, type HomeStartInput } from "./homeStart";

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
const nothingWaiting: SharedPendingRequestRead = {
  read: { status: "ready", requests: [], asks: [], lostOfferModes: new Set(), read: 1 },
  refresh: () => undefined,
};

/** Every input but the computers held constant, so only they can move the model. */
function input(computerSnapshots: HomeStartInput["computerSnapshots"]): HomeStartInput {
  return {
    actions: noActions,
    activeMode: "code",
    threadBoardAvailable: true,
    activePaneId: undefined,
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

describe("Home's board sources", () => {
  it("keeps its identity across renders that change nothing", () => {
    const { result, rerender } = renderHook(
      ({ snapshots }: { readonly snapshots: HomeStartInput["computerSnapshots"] }) =>
        useHomeBoardSources(input(snapshots)),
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
        useHomeBoardSources(input(snapshots)),
      { initialProps: { snapshots: [] as HomeStartInput["computerSnapshots"] } },
    );
    const before = result.current;
    expect(before?.computers.hosts.map((host) => host.name)).toHaveLength(1);

    rerender({ snapshots: [devbox] });
    expect(result.current).not.toBe(before);
    expect(result.current?.computers.hosts.map((host) => host.name)).toEqual(["Devbox"]);
  });

  it("reads the window's own pending-request list instead of asking again", async () => {
    const list = vi.fn(async () => ({ requests: [], truncated: false }));
    const read: SharedPendingRequestRead = {
      read: {
        status: "ready",
        requests: [workApproval()],
        asks: [],
        lostOfferModes: new Set(),
        read: 1,
      },
      refresh: vi.fn(),
    };
    const sources = renderHook(() =>
      useHomeBoardSources({
        ...input(none),
        activeMode: "work",
        pendingRequestClient: { list },
        pendingRequestRead: read,
        workingNowModes: ["chat", "work"],
      }),
    ).result.current;
    if (sources === undefined) throw new Error("Home had no sources.");
    render(
      <HomeBoard
        counts={{ needYou: 1, working: 0 }}
        generation={0}
        placements={[{ id: "needs-you", size: "wide" }]}
        pullRequestsPart={false}
        sources={sources}
      />,
    );

    expect(
      await screen.findByRole("group", { name: "Quarterly report is waiting for you" }),
    ).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });

  it("reads today's turns once while Home's sources are rebuilt around the same usage client", async () => {
    const diagnostics = vi.fn(async () => turnsReport([]));
    const usageClient = { diagnostics } as never;
    const { result, rerender } = renderHook(
      ({ feedRevision }: { readonly feedRevision: number }) =>
        useHomeBoardSources({ ...input(none), feedRevision, usageClient }),
      { initialProps: { feedRevision: 0 } },
    );
    const board = (sources: ReturnType<typeof useHomeBoardSources>) => {
      if (sources === undefined) throw new Error("Home had no sources.");
      return (
        <HomeBoard
          counts={{ needYou: 0, working: 0 }}
          generation={0}
          placements={[{ id: "today", size: "wide" }]}
          pullRequestsPart={false}
          sources={sources}
        />
      );
    };
    const view = render(board(result.current));
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByText("No turns yet today.")).toBeVisible();

    // A run's progress rebuilds the sources; the turns have not changed.
    const before = result.current;
    rerender({ feedRevision: 1 });
    expect(result.current).not.toBe(before);
    view.rerender(board(result.current));

    expect(diagnostics).toHaveBeenCalledTimes(1);
  });

  it("waits for GitHub's answer before saying whether pull requests can be read, in any mode", () => {
    const sources = (overrides: Partial<HomeStartInput>) =>
      renderHook(() => useHomeBoardSources({ ...input(none), ...overrides })).result.current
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
});
