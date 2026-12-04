import { createHandoversCard } from "../home/HandoversCard";
import type { ThreadMoveClient } from "../environment/threadMove/threadMoveClient";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ChatClient } from "@octant/client-runtime/chat-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { WorkTurnClient } from "@octant/client-runtime/work-turn-client";
import type { CodeCheckoutIdentity, CodeThread } from "@octant/contracts/code";
import {
  decodeHostAnswer,
  type CodeBoardQuery,
  type CodeBoardView,
  type RunningService,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { HostResourceSnapshot } from "@octant/contracts/host-resources";
import type { OctantMode } from "@octant/contracts/modes";
import type { PaneId } from "@octant/contracts/shell";
import { localHostDisplayName, type createLocalServerClient } from "@octant/client-runtime";
import { useMemo } from "react";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import { createCiFailuresCard } from "../home/CiFailuresCard";
import { currentCodeProjectBranches } from "../home/ciFailures";
import { createComputersCard } from "../home/ComputersCard";
import { computerConnection, sameHostOrigin } from "../home/computers";
import { createNeedsYouCard, type OtherComputerAsk } from "../home/NeedsYouCard";
import {
  isChildPendingRequest,
  type WaitingAskAnswerClients,
} from "../pendingRequests/pendingRequests";
import {
  pullRequestCardAvailable,
  sharePullRequestRead,
  type PullRequestCardCapability,
  type PullRequestCardRow,
} from "../home/pullRequests";
import { createPullRequestsCard } from "../home/PullRequestsCard";
import type {
  RemoteForwardOutcome,
  RemoteOpenMode,
  RemoteOpenOutcome,
} from "../home/runningServices";
import { createRunningServicesCard } from "../home/RunningServicesCard";
import { createWorkingNowCard, type WorkingNowCardSource } from "../home/WorkingNowCard";
import type { WorkingNowThread } from "../home/workingNow";
import type { useHostFederationLifecycle } from "../host/useHostFederationLifecycle";
import type { ThreadProviderIdentity } from "../shell/navigationModel";
import type { HomeStartModel } from "../shell/HomeStart";
import type { useShellController } from "../shell/useShellController";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { ShellActions } from "./shellActions";

type ShellController = ReturnType<typeof useShellController>;
type HostFederation = NonNullable<ReturnType<typeof useHostFederationLifecycle>>;
type LaunchedShellClients = ReturnType<typeof createLaunchedShellClients>;

export interface HomeStartInput {
  readonly routineClient?: import("@octant/client-runtime").AutomationClient;
  readonly onOpenRoutine?: (automationId: string) => void;
  /** The move routes, for Handovers; absent outside a local desktop window. */
  readonly threadMoveClient?: ThreadMoveClient;
  readonly actions: Pick<
    ShellActions,
    | "aimDraftAtThisComputer"
    | "closeWorkspaceReaders"
    | "openDraftThread"
    | "openInbox"
    | "openRunningService"
    | "openSidebarList"
    | "openSubagentRequest"
    | "openThreadBoard"
    | "openThreadRecord"
    | "resetNewTaskDraft"
    | "selectChatThread"
    | "selectCodeThread"
    | "selectProjectPullRequestIdentity"
    | "selectWorkThread"
    | "setCodePullRequestsOpen"
    | "setDraftError"
    | "setDraftPendingMessage"
    | "setDraftProjectSelection"
    | "setEnvironmentSelection"
    | "setPendingDraftBranch"
    | "setPendingDraftPrompt"
    | "updateSettings"
  >;
  readonly activeMode: OctantMode;
  /** Off when the Board plugin is switched off: Running cards lead to Activity instead. */
  readonly threadBoardAvailable: boolean;
  readonly activePaneId: PaneId | undefined;
  readonly agentRunClient: AgentRunClient;
  readonly browserAutomationClient: BrowserAutomationClient | undefined;
  readonly chatClient: ChatClient;
  readonly codeCheckouts: ReadonlyArray<CodeCheckoutIdentity>;
  readonly codeClient: CodeClient;
  readonly codeThreads: ReadonlyArray<CodeThread>;
  /** The sum of every mode's navigation revision: when a turn starts or ends. */
  readonly feedRevision: number;
  readonly githubPullRequestCapability: PullRequestCardCapability;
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
  readonly loadHomePullRequests: ReturnType<typeof sharePullRequestRead>;
  readonly needsYouCoordinatorTitles: ReadonlyMap<string, string>;
  readonly needsYouThreadProviders: ReadonlyMap<string, ThreadProviderIdentity>;
  /** The clients the Needs you card answers a host-held ask through, kept by identity. */
  readonly needsYouAskClients: WaitingAskAnswerClients;
  /** What the person's other computers hold for them, each opened on its own computer. */
  readonly otherComputerAsks: ReadonlyArray<OtherComputerAsk>;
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
  readonly remoteRunningServicesClient: ReturnType<typeof createLocalServerClient> | undefined;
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
  readonly workingNowBoardFacts: WorkingNowCardSource["boardFacts"];
  readonly workingNowHost: string | undefined;
  readonly workingNowModes: WorkingNowCardSource["modes"];
  readonly workingNowProjectNames: ReadonlyMap<string, string>;
  readonly workingNowProviders: ReadonlyMap<string, ThreadProviderIdentity>;
  readonly workingNowThreads: ReadonlyArray<WorkingNowThread>;
  readonly workRequestClient: LaunchedShellClients["workRequestClient"];
  readonly workTurnClient: WorkTurnClient;
  readonly workspace: ShellController["workspace"];
}

/**
 * What the window hands Home's page: its clients, its actions and the rows it
 * already holds. The page derives the rest of {@link HomeStartInput} itself and
 * reads Code's board when it opens, so none of that runs while Home is closed.
 */
export type HomeSources = Omit<
  HomeStartInput,
  | "loadHomePullRequests"
  | "needsYouCoordinatorTitles"
  | "needsYouThreadProviders"
  | "workingNowBoardFacts"
  | "workingNowModes"
> & {
  /** Code's own navigation revision: Continue reads the board again when it moves. */
  readonly codeNavigationRevision: number;
  readonly loadCodeBoard: (query: CodeBoardQuery) => Promise<CodeBoardView>;
};

/**
 * The start screen model for the active mode, rebuilt only when one of its
 * inputs changes. Home arranges its cards and their list from the model, and
 * a model rebuilt on every window render would redo that each time.
 */
export function useHomeStart(input: HomeStartInput): HomeStartModel | undefined {
  const retained = useRetainedRecord(input);
  return useMemo(() => buildHomeStart(retained), [retained]);
}

/**
 * The start screen's cards for the active mode: Needs you, Working now,
 * Running services, Pull requests, CI failures and Computers. The card list
 * is rebuilt on each call and is cheap: each card's own rows are memoized from
 * the inputs, which keep their identity between renders.
 */
function buildHomeStart(input: HomeStartInput): HomeStartModel | undefined {
  const {
    actions,
    activeMode,
    threadBoardAvailable,
    activePaneId,
    agentRunClient,
    browserAutomationClient,
    chatClient,
    codeCheckouts,
    codeClient,
    codeThreads,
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
    workTurnClient,
    workspace,
  } = input;
  // Before the shell has its settings and workspace there is no start screen to draw.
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
  const readComputerResources = async (hostId: string, signal: AbortSignal) => {
    if (hostId === computerLaunchHostId) return hostResourceClient.read(signal);
    const transport = hostFederationTransports?.remoteTransportFor(hostId);
    if (transport === undefined) return { status: "refused" as const };
    try {
      const response = await transport.authenticatedFetch({
        method: "GET",
        path: "/api/host/resources",
        signal,
      });
      if (response.status === 401 || response.status === 403) return { status: "refused" as const };
      if (!response.ok) return { status: "unavailable" as const };
      return {
        status: "ready" as const,
        snapshot: decodeHostAnswer(HostResourceSnapshot)(await response.json()),
      };
    } catch {
      return { status: "unavailable" as const };
    }
  };
  // The card list is rebuilt each render and is cheap: each card's own rows are
  // memoized from the inputs above, which keep their identity between renders.
  const workingNowSource: WorkingNowCardSource = {
    agentRunClient,
    boardFacts: workingNowBoardFacts,
    ...(workingNowHost === undefined ? {} : { host: workingNowHost }),
    modes: workingNowModes,
    now: now,
    onOpenRow: (row) => {
      actions.closeWorkspaceReaders();
      if (row.mode === "chat") actions.selectChatThread(row.threadId);
      else if (row.mode === "work") actions.selectWorkThread(row.threadId);
      else actions.selectCodeThread(row.threadId);
    },
    // The same place the sidebar's Running tile goes: Chat has no board, so
    // its running threads lead the Activity feed instead.
    onOpenRunning: () => {
      if (activeMode === "chat" || !threadBoardAvailable) {
        actions.openSidebarList("activity");
        return;
      }
      actions.closeWorkspaceReaders();
      actions.openThreadBoard();
    },
    projectNames: workingNowProjectNames,
    providers: workingNowProviders,
    runRevision: feedRevision,
    threads: workingNowThreads,
  };
  const homeCards = [
    createNeedsYouCard({
      answerClients: { chatClient, codeClient, workRequestClient, workTurnClient },
      askClients: needsYouAskClients,
      onOpenAsk: (ask) => {
        actions.closeWorkspaceReaders();
        if (ask.mode === "chat") actions.selectChatThread(ask.threadId);
        else if (ask.mode === "work") actions.selectWorkThread(ask.threadId);
        else actions.selectCodeThread(ask.threadId);
      },
      coordinatorTitles: needsYouCoordinatorTitles,
      feedRevision,
      modes: workingNowModes,
      now: now,
      onOpenInbox: actions.openInbox,
      ...(activeMode === "code" ? { otherComputerAsks, onOpenOtherComputerAsk } : {}),
      onOpenThread: (request) => {
        actions.closeWorkspaceReaders();
        if (isChildPendingRequest(request)) actions.openSubagentRequest(request);
        else if (request.mode === "chat") actions.selectChatThread(String(request.threadId));
        else if (request.mode === "work") actions.selectWorkThread(String(request.threadId));
        else actions.selectCodeThread(String(request.threadId));
      },
      pendingRequestClient,
      projectNames: workingNowProjectNames,
      settings: settings,
      threadProviders: needsYouThreadProviders,
      workspace: workspace,
    }),
    createWorkingNowCard(workingNowSource),
    runningServicesRemoteHost === undefined || remoteRunningServicesClient === undefined
      ? createRunningServicesCard({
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
        })
      : createRunningServicesCard({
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
            ? { forwardsThreadServersOnly: true }
            : {}),
        }),
    createPullRequestsCard({
      available: pullRequestCardAvailable({
        mode: activeMode,
        pluginEffective: githubPluginEffective,
        capability: githubPullRequestCapability,
      }),
      viewerLogin: githubPullRequestCapability.login ?? "",
      load: loadHomePullRequests,
      now: now,
      onOpenRow: (row: PullRequestCardRow) => {
        actions.closeWorkspaceReaders();
        actions.selectProjectPullRequestIdentity({
          projectId: row.projectId,
          repositoryOwner: row.repositoryOwner,
          repositoryName: row.repositoryName,
          number: row.number,
        });
      },
      onOpenAll: () => {
        actions.closeWorkspaceReaders();
        actions.setCodePullRequestsOpen(true);
      },
    }),
    createCiFailuresCard({
      ...(input.routineClient === undefined ? {} : { routines: input.routineClient }),
      ...(input.onOpenRoutine === undefined ? {} : { onOpenRoutine: input.onOpenRoutine }),
      available: pullRequestCardAvailable({
        mode: activeMode,
        pluginEffective: githubPluginEffective,
        capability: githubPullRequestCapability,
      }),
      viewerLogin: githubPullRequestCapability.login ?? "",
      currentBranches: currentCodeProjectBranches({
        threads: codeThreads,
        checkouts: codeCheckouts,
      }),
      load: loadHomePullRequests,
      now: now,
      onStartFix: (fix) => {
        // A draft only. The person sends it; this never starts a turn.
        actions.closeWorkspaceReaders();
        actions.aimDraftAtThisComputer();
        actions.setDraftError(undefined);
        actions.setDraftPendingMessage(undefined);
        actions.resetNewTaskDraft("code");
        actions.setPendingDraftPrompt(fix.prompt);
        actions.setPendingDraftBranch(fix.branch);
        actions.setDraftProjectSelection((current) => ({ ...current, code: fix.projectId }));
        void actions.openDraftThread("code", fix.projectId);
      },
    }),
    createHandoversCard({
      client: input.threadMoveClient,
      onOpenThread: (threadId) => {
        actions.closeWorkspaceReaders();
        actions.selectCodeThread(threadId);
      },
    }),
    createComputersCard({
      hosts: computerHosts,
      launchHostId: computerLaunchHostId,
      agentRunClient,
      runRevision: feedRevision,
      now: now,
      readResources: readComputerResources,
      onOpenRunning: (hostId) => {
        actions.setEnvironmentSelection({ kind: "some", hostIds: new Set([hostId]) });
        if (activeMode === "chat" || !threadBoardAvailable) {
          actions.openSidebarList("activity");
          return;
        }
        actions.closeWorkspaceReaders();
        actions.openThreadBoard();
      },
    }),
  ];
  const readHomeActivity = codeClient.readHomeActivity;
  const homeStart: HomeStartModel | undefined =
    activeMode === "chat" || activeMode === "code" || activeMode === "work"
      ? {
          cards: homeCards,
          cardCustomization: settings.homeCards,
          onCardCustomizationChange: (homeCardChoice) =>
            void actions.updateSettings({ homeCards: homeCardChoice }),
          // Only Home's page mounts the activity panel, and only in Code.
          ...(activeMode === "code" && readHomeActivity !== undefined
            ? {
                codeActivity: {
                  read: readHomeActivity,
                  openThread: (target) => {
                    actions.closeWorkspaceReaders();
                    actions.openThreadRecord(target);
                  },
                  ...(input.onOpenExternal === undefined
                    ? {}
                    : { openExternal: input.onOpenExternal }),
                },
              }
            : {}),
        }
      : undefined;
  return homeStart;
}
