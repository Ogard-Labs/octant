import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { PairedWaitingRow, UnlistedWaitingThread } from "../notifications/nextWaitingThread";
import { afterDraftKept } from "../composer/newThreadDrafts";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import type { CodeCheckoutIdentity, ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import {
  type CodeBoardQuery,
  type CodeBoardView,
  type ProjectSummary,
  type RunningService,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { DEFAULT_HOME_ACTIVITY } from "@octant/domain/activity-range-policy";
import { readComputerResources as readLoad } from "../host/computerResources";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { PaneId } from "@octant/contracts/shell";
import { localHostDisplayName, type createLocalServerClient } from "@octant/client-runtime";
import { useMemo } from "react";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { BoardEntry } from "../threadBoard/readThreadBoard";
import type { CheckoutThreadNavigationItem } from "../checkout/useCheckoutThreadController";
import type {
  HomeReadSources,
  HomeGitlabPullRequests,
  HomeReadAvailability,
  IssuesReadSource,
  OtherComputerAsk,
  PinnedThreadEntry,
  WorkingThreadsReadSource,
} from "../home/sections/reads/sources";
import { currentCodeProjectBranches } from "../home/ciFailures";
import { computerConnection, sameHostOrigin } from "../home/computers";
import { githubLoginsByProject } from "../home/forgeLogins";
import type { HomeThreadCounts } from "../home/homeCounts";
import type { HomeBoard } from "../home/useHomeBoard";
import {
  isChildPendingRequest,
  type WaitingAskAnswerClients,
} from "../pendingRequests/pendingRequests";
import type { SharedPendingRequestRead } from "../pendingRequests/usePendingRequests";
import {
  pullRequestCardAvailable,
  sharePullRequestRead,
  type PullRequestCardCapability,
  type PullRequestCardRow,
} from "../home/pullRequests";
import { normalizeRepositoryKey, type RepositoryCatalogueCapability } from "../home/repositories";
import type {
  RemoteForwardOutcome,
  RemoteOpenMode,
  RemoteOpenOutcome,
} from "../home/runningServices";
import type { WorkingNowThread } from "../home/workingNow";
import type { useHostFederationLifecycle } from "../host/useHostFederationLifecycle";
import { threadRowActivity, type ThreadProviderIdentity } from "../shell/navigationModel";
import type { useShellController } from "../shell/useShellController";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { ShellActions } from "./shellActions";

type ShellController = ReturnType<typeof useShellController>;
type HostFederation = NonNullable<ReturnType<typeof useHostFederationLifecycle>>;
type LaunchedShellClients = ReturnType<typeof createLaunchedShellClients>;

export interface HomeStartInput {
  readonly routineClient?: import("@octant/client-runtime").AutomationClient;
  readonly onOpenRoutine?: (automationId: string) => void;
  readonly actions: Pick<
    ShellActions,
    | "aimDraftAtThisComputer"
    | "closeWorkspaceReaders"
    | "openAutomationCenter"
    | "openCanvas"
    | "openCodeSurface"
    | "openDraftThread"
    | "openInbox"
    | "openProject"
    | "openProjectCreate"
    | "openReviewForThread"
    | "openRunningService"
    | "openSettings"
    | "openSidebarList"
    | "openSubagentRequest"
    | "openThreadBoard"
    | "openThreadRecord"
    | "resetNewTaskDraft"
    | "selectThread"
    | "selectProjectPullRequestIdentity"
    | "setCodePullRequestsOpen"
    | "setDraftError"
    | "setDraftPendingMessage"
    | "setDraftProjectSelection"
    | "setEnvironmentSelection"
    | "setPendingDraftBranch"
    | "setPendingDraftPrompt"
    | "startNewThread"
    | "updateSettings"
  >;
  readonly activeMode: ThreadRoute;
  /** Every Project name by id across all modes, for Pinned threads and Routines due today. */
  readonly allProjectNames?: ReadonlyMap<string, string> | undefined;
  /** Off when the Board plugin is switched off: Running cards lead to Activity instead. */
  readonly threadBoardAvailable: boolean;
  readonly activePaneId: PaneId | undefined;
  readonly agentRunClient: AgentRunClient;
  readonly browserAutomationClient: BrowserAutomationClient | undefined;
  readonly canvasClient?: CanvasClient | undefined;
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly codeCheckouts: ReadonlyArray<CodeCheckoutIdentity>;
  readonly checkoutThreadClient: CheckoutThreadClient;
  /** Active checkout threads held in window memory across all modes, for Pinned threads. */
  readonly checkoutThreadNavigation?: ReadonlyArray<CheckoutThreadNavigationItem> | undefined;
  /** The Chat and Work rows the window lists, whichever mode is in front, for Pinned threads. */
  readonly pinnableThreads?: ReadonlyArray<WorkingNowThread> | undefined;
  /** Active checkout Projects on this computer: their repositories, and the GitHub login of each. */
  readonly checkoutProjects?:
    | ReadonlyArray<Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }>>
    | undefined;
  readonly checkoutThreads: ReadonlyArray<ThreadWithCheckout>;
  /** The sum of every mode's navigation revision: when a turn starts or ends. */
  readonly feedRevision: number;
  /** GitHub catalogue client while GitHub is effective, for Your repositories. */
  readonly githubClient?: GithubClient | undefined;
  /** Optional managed-clone client for excluding already-completed clones. */
  readonly githubCloneClient?: GithubCloneClient | undefined;
  /** Not known until GitHub has answered whether its pull requests can be read. */
  readonly githubPullRequestCapability: PullRequestCardCapability | undefined;
  /** Not known until GitHub has answered whether repositories can be listed. */
  readonly githubRepositoryCatalogueCapability?: RepositoryCatalogueCapability | undefined;
  /** Whether the person has the bundled GitHub plugin switched on. */
  readonly githubPluginEffective: boolean;
  /**
   * The paired computers as the federation lifecycle last listed them, read by
   * the shell on each lifecycle change so the Computers card re-derives then
   * and not on the next unrelated input.
   */
  readonly computerSnapshots: ReturnType<HostFederation["lifecycle"]["list"]>;
  readonly hostFederationTransports: HostFederation["transports"] | undefined;
  readonly hostResourceClient: LaunchedShellClients["hostResourceClient"];
  /** A desktop window reads this computer; a browser window names its host. */
  readonly isDesktop: boolean;
  readonly windowCapability?: string;
  readonly loadHomePullRequests: ReturnType<typeof sharePullRequestRead>;
  /** GitLab merge requests, in a window on this computer. */
  readonly gitlabPullRequests?: HomeGitlabPullRequests | undefined;
  readonly needsYouCoordinatorTitles: ReadonlyMap<string, string>;
  readonly needsYouThreadProviders: ReadonlyMap<string, ThreadProviderIdentity>;
  /** The clients the Needs you card answers a host-held ask through, kept by identity. */
  readonly needsYouAskClients: WaitingAskAnswerClients;
  /** What the person's other computers hold for them, each opened on its own computer. */
  readonly otherComputerAsks: ReadonlyArray<OtherComputerAsk>;
  readonly pairedWaiting?: readonly PairedWaitingRow[];
  readonly unlistedWaiting?: readonly UnlistedWaitingThread[];
  readonly pairedRequestsUnavailable?: boolean;
  readonly onOpenOtherComputerAsk: (hostId: string, threadId: string) => void;
  readonly now: number;
  /** The shell's safe door for a link the records point at; absent leaves anchors. */
  readonly onOpenExternal?: (url: string) => void;
  readonly openRunningServiceLive:
    | ((service: RunningService, mode: RemoteOpenMode) => Promise<RemoteOpenOutcome>)
    | undefined;
  readonly forwardRunningServicePort:
    | ((service: RunningService) => Promise<RemoteForwardOutcome>)
    | undefined;
  readonly pendingRequestClient: LaunchedShellClients["pendingRequestClient"];
  /**
   * The window's one pending-request read, which the Inbox badge and the
   * sidebar list from: Needs you lists from it too rather than asking again.
   */
  readonly pendingRequestRead: SharedPendingRequestRead;
  readonly remoteRunningServicesClient: ReturnType<typeof createLocalServerClient> | undefined;
  /** The host's usage reads, for today's turns; absent where the window has none. */
  readonly usageClient?: LaunchedShellClients["usageClient"];
  readonly runningServicesClient: ReturnType<typeof createLocalServerClient> | undefined;
  readonly runningServicesRemoteHost:
    | { readonly status: "disconnected"; readonly hostName: string }
    | {
        readonly status: "ready";
        readonly hostName: string;
        /** That computer admitted this device because the hub introduced it. */
        readonly throughHub?: boolean;
      }
    | undefined;
  readonly serverUrl: string;
  readonly settings: ShellController["settings"];
  readonly workingNowBoardFacts: WorkingThreadsReadSource["boardFacts"];
  readonly workingNowHost: string | undefined;
  readonly workingNowModes: WorkingThreadsReadSource["modes"];
  readonly workingNowProjectNames: ReadonlyMap<string, string>;
  readonly workingNowProviders: ReadonlyMap<string, ThreadProviderIdentity>;
  readonly workingNowThreads: ReadonlyArray<WorkingNowThread>;
  /** The threads the sidebar counts as Finished, of every kind. */
  readonly failedThreads: ReadonlyArray<WorkingNowThread>;
  readonly finishedThreads: ReadonlyArray<WorkingNowThread>;
  readonly workRequestClient: LaunchedShellClients["workRequestClient"];
  readonly folderTurnClient: FolderTurnClient;
  readonly workspace: ShellController["workspace"];
  /** The host's board of checkout and folder threads, read while Home is open. */
  readonly board: HomeBoard;
  readonly onOpenBoardEntry: (entry: BoardEntry) => void;
  /** Whether the sidebar is on screen, where the person's threads are listed, if they have any. */
  readonly sidebarListsThreads: boolean;
  /** The open issues' sources, while GitHub or Linear is on. */
  readonly issues?: IssuesReadSource;
}

/**
 * What the window hands Home's page: its clients, its actions and the rows it
 * already holds. The page derives the rest of {@link HomeStartInput} itself and
 * reads Code's board when it opens, so none of that runs while Home is closed.
 */
export type HomeSources = Omit<
  HomeStartInput,
  | "board"
  | "issues"
  | "onOpenBoardEntry"
  | "loadHomePullRequests"
  | "gitlabPullRequests"
  | "needsYouCoordinatorTitles"
  | "needsYouThreadProviders"
  | "workingNowBoardFacts"
  | "workingNowModes"
> & {
  /** Every Project of this computer, for saying which of them the numbers cover. */
  readonly allProjects: ReadonlyArray<ProjectSummary>;
  /** Code's own navigation revision: Home reads the board again when it moves. */
  readonly checkoutThreadNavigationRevision: number;
  /** Work's, for the same read. */
  readonly folderThreadNavigationRevision: number;
  /** What the window's thread lists count, for Home's own line of them. */
  readonly counts: HomeThreadCounts;
  readonly loadCodeBoard: (query: CodeBoardQuery) => Promise<CodeBoardView>;
  /** Absent while folder threads are off. */
  readonly loadWorkBoard: FolderThreadClient["queryBoard"] | undefined;
};

/**
 * Hold sources stable until an input changes. A fresh record on every
 * window render would make every section read again.
 */
export function useHomeReadSources(input: HomeStartInput): HomeReadSources | undefined {
  const retained = useRetainedRecord(input);
  const { isDesktop, serverUrl, windowCapability, workspace } = retained;
  const handovers = useMemo(() => {
    if (!isDesktop || !windowCapability || !workspace) return undefined;
    return async (signal: AbortSignal) => {
      const { readReceivedMoves } =
        await import("@octant/client-runtime/thread-move-request-client");
      return readReceivedMoves(
        { fetch: globalThis.fetch, baseUrl: serverUrl, windowCapability },
        signal,
      );
    };
  }, [isDesktop, serverUrl, windowCapability, workspace]);
  return useMemo(() => buildHomeReadSources(retained, handovers), [retained, handovers]);
}

/** Whether the pull-request snapshot can be read here; not known yet is loading. */
function pullRequestAvailability(input: {
  readonly pluginEffective: boolean;
  readonly capability: PullRequestCardCapability | undefined;
  readonly openSettings: HomeStartInput["actions"]["openSettings"];
}): HomeReadAvailability {
  const settings = (label: string) => ({
    label,
    onSelect: () => void input.openSettings({ section: "github", setting: "github-connection" }),
  });
  if (!input.pluginEffective) return { status: "unavailable", sentence: "GitHub is off." };
  if (input.capability === undefined) return { status: "loading" };
  if (
    pullRequestCardAvailable({
      pluginEffective: input.pluginEffective,
      capability: input.capability,
    })
  ) {
    return { status: "available" };
  }
  switch (input.capability.reason) {
    case "insecure-storage":
      return {
        status: "unavailable",
        sentence: "GitHub sign-in needs secure storage.",
        action: settings("GitHub settings"),
      };
    case "unauthorized":
      return {
        status: "unavailable",
        sentence: "GitHub is not connected.",
        action: settings("Connect"),
      };
    case "scope-limited":
      return {
        status: "unavailable",
        sentence: "GitHub has not granted access to pull requests.",
        action: settings("GitHub settings"),
      };
    case "external-token":
      return {
        status: "unavailable",
        sentence: "An external token is blocking GitHub access.",
        action: settings("GitHub settings"),
      };
    case "rate-limited":
      return {
        status: "unavailable",
        sentence: "GitHub reached its rate limit. Try again later.",
        action: settings("GitHub settings"),
      };
    default:
      return {
        status: "unavailable",
        sentence: "Octant could not check GitHub access.",
        action: settings("GitHub settings"),
      };
  }
}

/** Whether GitHub repositories can be listed here; not known yet is loading. */
function repositoryAvailability(input: {
  readonly pluginEffective: boolean;
  readonly capability: RepositoryCatalogueCapability | undefined;
  readonly client: GithubClient | undefined;
  readonly openSettings: HomeStartInput["actions"]["openSettings"];
}): HomeReadAvailability {
  if (!input.pluginEffective) return { status: "unavailable", sentence: "GitHub is off." };
  if (input.capability === undefined) return { status: "loading" };
  if (!input.capability.readable) {
    return {
      status: "unavailable",
      sentence:
        input.capability.unavailableSentence ?? "Sign in to GitHub to see your repositories.",
      action: {
        label: "Connect",
        onSelect: () =>
          void input.openSettings({ section: "github", setting: "github-connection" }),
      },
    };
  }
  if (input.client === undefined) {
    return {
      status: "unavailable",
      sentence: "GitHub repositories are unavailable on this computer.",
    };
  }
  return { status: "available" };
}

/**
 * Home combines the window's enabled thread kinds. Keep each row's original
 * client and open action, even while a different layout is underneath.
 */
function buildHomeReadSources(
  input: HomeStartInput,
  handovers: HomeReadSources["handovers"],
): HomeReadSources | undefined {
  const {
    actions,
    activeMode,
    threadBoardAvailable,
    activePaneId,
    agentRunClient,
    browserAutomationClient,
    folderlessThreadClient,
    codeCheckouts,
    checkoutThreadClient,
    checkoutThreads,
    feedRevision,
    githubPullRequestCapability,
    githubPluginEffective,
    computerSnapshots,
    hostFederationTransports,
    hostResourceClient,
    isDesktop,
    loadHomePullRequests,
    needsYouCoordinatorTitles,
    needsYouThreadProviders,
    needsYouAskClients,
    otherComputerAsks,
    onOpenOtherComputerAsk,
    now,
    openRunningServiceLive,
    forwardRunningServicePort,
    pendingRequestClient,
    pendingRequestRead,
    remoteRunningServicesClient,
    runningServicesClient,
    runningServicesRemoteHost,
    serverUrl,
    settings,
    workingNowBoardFacts,
    workingNowHost,
    workingNowModes,
    workingNowProjectNames,
    workingNowProviders,
    workingNowThreads,
    workRequestClient,
    folderTurnClient,
    workspace,
    usageClient,
  } = input;
  // Before the shell has its settings and workspace there is no Home to draw.
  if (settings === undefined || workspace === undefined) return undefined;
  const computerLaunchHostId = isDesktop
    ? String(LOCAL_HOST_ID)
    : String(
        computerSnapshots.find(
          (snapshot) => snapshot.origin !== undefined && sameHostOrigin(snapshot.origin, serverUrl),
        )?.hostId ?? LOCAL_HOST_ID,
      );
  const computerHosts =
    computerSnapshots.length === 0
      ? [
          {
            hostId: String(LOCAL_HOST_ID),
            name: localHostDisplayName(),
            connection: "connected" as const,
            figuresAllowed: isDesktop,
          },
        ]
      : computerSnapshots.map((snapshot) => {
          const connection = computerConnection(snapshot.state);
          return {
            hostId: String(snapshot.hostId),
            name: snapshot.displayName,
            connection: connection.connection,
            figuresAllowed: connection.figuresAllowed,
            ...(snapshot.lastReadyAt === undefined ? {} : { lastSeenAt: snapshot.lastReadyAt }),
          };
        });
  const readComputerResources = (hostId: string, signal: AbortSignal) =>
    readLoad(hostResourceClient, hostFederationTransports, computerLaunchHostId, hostId, signal);
  const openThread = (mode: ThreadRoute, threadId: string) => {
    actions.closeWorkspaceReaders();
    actions.selectThread(mode, threadId);
  };
  const openListed = ({ mode, thread }: WorkingNowThread) => openThread(mode, thread.threadId);
  // The Board is one destination regardless of the underlying workspace.
  const openRunning = () => {
    if (!threadBoardAvailable) {
      actions.openSidebarList("working");
      return;
    }
    actions.closeWorkspaceReaders();
    actions.openThreadBoard();
  };
  const workingNow: WorkingThreadsReadSource = {
    agentRunClient,
    boardFacts: workingNowBoardFacts,
    ...(workingNowHost === undefined ? {} : { host: workingNowHost }),
    modes: workingNowModes,
    now,
    onOpenRow: (row) => openThread(row.mode, row.threadId),
    onOpenRunning: openRunning,
    projectNames: workingNowProjectNames,
    providers: workingNowProviders,
    runRevision: feedRevision,
    threads: workingNowThreads,
  };
  const pullRequests = pullRequestAvailability({
    pluginEffective: githubPluginEffective,
    capability: githubPullRequestCapability,
    openSettings: actions.openSettings,
  });
  const repositoriesAvailability = repositoryAvailability({
    pluginEffective: githubPluginEffective,
    capability: input.githubRepositoryCatalogueCapability,
    client: input.githubClient,
    openSettings: actions.openSettings,
  });
  const localRepositoryKeys = new Set<string>();
  for (const project of input.checkoutProjects ?? []) {
    if (project.lifecycle !== "active" || project.connectedRepository === undefined) continue;
    localRepositoryKeys.add(
      normalizeRepositoryKey({
        host: project.connectedRepository.host,
        owner: project.connectedRepository.owner,
        name: project.connectedRepository.repository,
      }),
    );
  }
  const readBranchesToPush =
    workingNowHost === undefined ? checkoutThreadClient.readBranchesToPush : undefined;
  const branchesToPushAvailability: HomeReadAvailability =
    workingNowHost !== undefined
      ? {
          status: "unavailable",
          sentence: "Branches with work to push are only checked on this computer.",
        }
      : readBranchesToPush === undefined
        ? {
            status: "unavailable",
            sentence: "This computer cannot check local branches.",
          }
        : { status: "available" };
  const checkoutBranchById = new Map<string, string>();
  for (const checkout of codeCheckouts) {
    if ("head" in checkout && checkout.head.kind === "branch") {
      checkoutBranchById.set(String(checkout.id), String(checkout.head.name));
    }
  }
  const threadBranchById = new Map<string, string>();
  for (const thread of checkoutThreads) {
    if (thread.checkoutId === undefined) continue;
    const branch = checkoutBranchById.get(String(thread.checkoutId));
    if (branch !== undefined) threadBranchById.set(String(thread.id), branch);
  }
  // A Chat or Work row is already the sidebar's own row, so its state is read
  // the way the sidebar reads it.
  const pinnedModeThreads: ReadonlyArray<PinnedThreadEntry> = (input.pinnableThreads ?? [])
    .filter(({ mode, thread }) => mode !== THREAD_ROUTE.checkout && thread.pinned === true)
    .map(({ mode, thread }) => ({
      mode,
      threadId: thread.threadId,
      title: thread.title,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      pinned: true,
      lifecycle: "active" as const,
      ...(threadRowActivity(thread) === "working" ? { executing: true } : {}),
      ...(thread.awaitingKind === undefined ? {} : { awaitingKind: thread.awaitingKind }),
      ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
      ...(thread.workDone === true ? { markedDone: true } : {}),
      ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
    }));
  const pinnedCheckoutThreads: ReadonlyArray<PinnedThreadEntry> = (
    input.checkoutThreadNavigation ?? []
  ).map((entry) => {
    const branch = entry.checkoutChip?.label ?? threadBranchById.get(String(entry.threadId));
    return {
      threadId: String(entry.threadId),
      title: entry.title,
      projectId: String(entry.projectId),
      ...(entry.pinned === undefined ? {} : { pinned: entry.pinned }),
      lifecycle: entry.lifecycle,
      ...(entry.projectConversation === undefined
        ? {}
        : { projectConversation: entry.projectConversation }),
      ...(entry.executing === undefined ? {} : { executing: entry.executing }),
      ...(entry.awaitingInput === undefined ? {} : { awaitingInput: entry.awaitingInput }),
      ...(entry.awaitingKind === undefined ? {} : { awaitingKind: entry.awaitingKind }),
      ...(entry.completedAt === undefined ? {} : { completedAt: entry.completedAt }),
      ...(entry.markedDone === undefined ? {} : { markedDone: entry.markedDone }),
      ...(branch === undefined ? {} : { branch }),
      ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
    };
  });
  const allProjectNames = input.allProjectNames ?? workingNowProjectNames;
  const viewerLogin = githubPullRequestCapability?.login ?? "";
  const openPullRequests = () => {
    actions.closeWorkspaceReaders();
    actions.setCodePullRequestsOpen(true);
  };
  const readHomeActivity = checkoutThreadClient.readHomeActivity;
  return {
    mode: activeMode,
    handovers,
    ...(handovers && input.windowCapability
      ? {
          gitHandovers: {
            open: (threadId, checkpoint) => {
              if (!checkpoint) return openThread(THREAD_ROUTE.checkout, threadId);
              // Activation can finish before the sidebar has received its new row.
              actions.closeWorkspaceReaders();
              actions.openThreadRecord({ threadId, ...checkpoint });
            },
            send: async (command, signal) => {
              if (!input.windowCapability) return;
              const { requestPersonalMove } =
                await import("@octant/client-runtime/thread-move-request-client");
              return requestPersonalMove(
                {
                  fetch: globalThis.fetch,
                  baseUrl: serverUrl,
                  windowCapability: input.windowCapability,
                },
                command,
                signal,
              );
            },
          },
        }
      : {}),
    now,
    needsYou:
      pendingRequestClient === undefined
        ? undefined
        : {
            answerClients: {
              folderlessThreadClient,
              checkoutThreadClient,
              workRequestClient,
              folderTurnClient,
            },
            askClients: needsYouAskClients,
            onOpenAsk: (ask) => openThread(ask.mode, String(ask.threadId)),
            coordinatorTitles: needsYouCoordinatorTitles,
            feedRevision,
            modes: workingNowModes,
            now,
            onOpenInbox: actions.openInbox,
            otherComputerAsks,
            ...(input.pairedWaiting === undefined ? {} : { pairedWaiting: input.pairedWaiting }),
            ...(input.unlistedWaiting === undefined
              ? {}
              : { unlistedWaiting: input.unlistedWaiting }),
            pairedRequestsUnavailable: input.pairedRequestsUnavailable === true,
            onOpenOtherComputerAsk,
            onOpenThread: (request) => {
              if (isChildPendingRequest(request)) {
                actions.closeWorkspaceReaders();
                actions.openSubagentRequest(request);
                return;
              }
              openThread(request.mode, String(request.threadId));
            },
            pendingRequestClient,
            projectNames: workingNowProjectNames,
            settings,
            shared: pendingRequestRead,
            threadProviders: needsYouThreadProviders,
            workspace,
          },
    workingNow,
    pullRequests: {
      availability: pullRequests,
      viewerLogin,
      projectLogins: githubLoginsByProject(input.checkoutProjects ?? []),
      load: loadHomePullRequests,
      onOpenRow: (row: PullRequestCardRow) => {
        actions.closeWorkspaceReaders();
        actions.selectProjectPullRequestIdentity({
          projectId: row.projectId,
          ...(row.forge === undefined ? {} : { forge: row.forge }),
          repositoryOwner: row.repositoryOwner,
          repositoryName: row.repositoryName,
          number: row.number,
        });
      },
      onOpenAll: openPullRequests,
      ...(input.gitlabPullRequests === undefined ? {} : { gitlab: input.gitlabPullRequests }),
    },
    board: { ...input.board, onOpenEntry: input.onOpenBoardEntry },
    finished: {
      failed: input.failedThreads,
      threads: input.finishedThreads,
      projectNames: workingNowProjectNames,
      onOpenThread: openListed,
      onReview: (entry) => {
        input.onOpenBoardEntry(entry);
        actions.openReviewForThread(String(entry.card.threadId));
      },
      onOpenAll: actions.openInbox,
    },
    recentWork: {
      threads: workingNowThreads,
      projectNames: workingNowProjectNames,
      onOpenThread: openListed,
      listedInSidebar: input.sidebarListsThreads,
    },
    issues: input.issues,
    services:
      runningServicesRemoteHost === undefined || remoteRunningServicesClient === undefined
        ? {
            client: runningServicesClient,
            ...(workingNowHost === undefined ? {} : { host: workingNowHost }),
            // A service on another computer opens only as that thread's Browser tab,
            // which the host itself shows; this window's own browser cannot reach it.
            canOpen: (service) =>
              workingNowHost === undefined ||
              (service.thread !== undefined &&
                browserAutomationClient !== undefined &&
                activePaneId !== undefined),
            onOpenTarget: actions.openRunningService,
          }
        : {
            client: remoteRunningServicesClient,
            host: runningServicesRemoteHost.hostName,
            // This window's Browser tabs belong to its own host, so the other
            // computer's servers open only live, through the desktop's forwarder.
            canOpen: () => false,
            onOpenTarget: actions.openRunningService,
            ...(openRunningServiceLive === undefined ? {} : { openLive: openRunningServiceLive }),
            ...(forwardRunningServicePort === undefined
              ? {}
              : { forwardPort: forwardRunningServicePort }),
            ...(runningServicesRemoteHost.status === "ready" &&
            runningServicesRemoteHost.throughHub === true
              ? { forwardsThreadServersOnly: true as const }
              : {}),
          },
    computers: {
      hosts: computerHosts,
      launchHostId: computerLaunchHostId,
      agentRunClient,
      runRevision: feedRevision,
      now,
      readResources: readComputerResources,
      onOpenRunning: (hostId) => {
        actions.setEnvironmentSelection({ kind: "some", hostIds: new Set([hostId]) });
        openRunning();
      },
      onOpenAll: openRunning,
    },
    automations:
      input.routineClient === undefined
        ? undefined
        : {
            client: input.routineClient,
            projectNames: allProjectNames,
            onOpen: (automationId) => {
              actions.closeWorkspaceReaders();
              input.onOpenRoutine?.(automationId);
            },
            onOpenAll: () => {
              actions.closeWorkspaceReaders();
              actions.openAutomationCenter();
            },
          },
    repositories: {
      availability: repositoriesAvailability,
      client: githubPluginEffective ? input.githubClient : undefined,
      ...(input.githubCloneClient === undefined ? {} : { cloneClient: input.githubCloneClient }),
      localRepositoryKeys,
      onClone: (repository) => {
        actions.openProjectCreate(THREAD_ROUTE.checkout, {
          source: "github",
          bulk: true,
          initialRepository: repository,
        });
      },
      ...(githubPluginEffective
        ? {
            onOpenAll: () => {
              actions.openProjectCreate(THREAD_ROUTE.checkout, { source: "github", bulk: true });
            },
          }
        : {}),
    },
    branchesToPush: {
      availability: branchesToPushAvailability,
      read: readBranchesToPush,
      onPush: (branch) => {
        actions.closeWorkspaceReaders();
        if (branch.threadId !== undefined) {
          void actions.openCodeSurface({
            kind: "code-git",
            threadId: branch.threadId,
            title: "Git",
          });
          return;
        }
        void actions.openProject(branch.projectId, THREAD_ROUTE.checkout, branch.projectName);
      },
    },
    pinnedThreads: {
      threads: [...pinnedCheckoutThreads, ...pinnedModeThreads],
      projectNames: allProjectNames,
      onOpenThread: (threadId, mode) => openThread(mode, threadId),
    },
    failingChecks: {
      availability: pullRequests,
      currentBranches: currentCodeProjectBranches({
        threads: checkoutThreads,
        checkouts: codeCheckouts,
      }),
      now,
      ...(input.onOpenRoutine === undefined
        ? {}
        : {
            onOpenRoutine: (automationId: string) => {
              actions.closeWorkspaceReaders();
              input.onOpenRoutine?.(automationId);
            },
          }),
      onStartFix: (fix) => {
        // A draft only. The person sends it; this never starts a turn.
        void afterDraftKept(actions.resetNewTaskDraft(THREAD_ROUTE.checkout), () => {
          actions.closeWorkspaceReaders();
          actions.setDraftError(undefined, THREAD_ROUTE.checkout);
          actions.setDraftPendingMessage(undefined, THREAD_ROUTE.checkout);
          actions.aimDraftAtThisComputer();
          actions.setPendingDraftPrompt(fix.prompt);
          actions.setPendingDraftBranch(fix.branch);
          actions.setDraftProjectSelection((current) => ({ ...current, code: fix.projectId }));
          void actions.openDraftThread(THREAD_ROUTE.checkout, fix.projectId);
        });
      },
    },
    turns: usageClient === undefined ? undefined : { client: usageClient },
    // Home is one page in every mode (maintainer decision, 2026-12-04), so
    // its week reads wherever the host can.
    activity:
      readHomeActivity === undefined
        ? undefined
        : {
            read: readHomeActivity,
            projectNames: allProjectNames,
            choice: settings.homeCards?.activity ?? DEFAULT_HOME_ACTIVITY,
            onOpenThread: (target) => {
              actions.closeWorkspaceReaders();
              actions.openThreadRecord(target);
            },
            ...(input.onOpenExternal === undefined ? {} : { onOpenExternal: input.onOpenExternal }),
          },
    canvas: {
      client: input.canvasClient,
      onOpenCanvas: (request) => {
        actions.closeWorkspaceReaders();
        void actions.openCanvas(request);
      },
    },
    onOpenUsage: () => void actions.openSettings({ section: "usage" }),
  };
}
