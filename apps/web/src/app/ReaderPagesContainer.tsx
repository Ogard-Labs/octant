import { pullRequestDescriptionDraft } from "./projectPullRequestReviewWiring";
import { projectPullRequestKey } from "../code/projectPullRequestKey";
import type { OctantMode } from "@octant/contracts/modes";
import type { WorkflowRunTarget } from "../automation/workflows/workflowRunsAccess";
import { workflowClientOnDemand } from "../automation/workflows/workflowClientOnDemand";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import { gitlabPullRequestReads } from "../code/gitlabPullRequestReads";
import type { ProjectId } from "@octant/contracts/projects";
import { decodeChatThreadId } from "@octant/contracts/chat";
import type { CodeCheckChoice } from "../code/codeThreadCommands";
import { decodeCodeThreadId, type CodeThread } from "@octant/contracts/code";
import {
  decodeUtcTimestamp,
  decodeWorkThreadId,
  type WorkBoardQuery,
  type WorkThread,
} from "@octant/contracts";
import { LOCAL_HOST_ID, type HostPlatform } from "@octant/contracts/host";
import { memo, useMemo, useSyncExternalStore } from "react";
import type { RefreshTicks } from "../host/usePairedComputerReads";
import type { EnvironmentSelection } from "@octant/client-runtime/environment-selection";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { ActiveWorkViewProps } from "../activeWork/ActiveWorkView";
import { canOpenActiveWork, openActiveWork } from "../activeWork/openActiveWork";
import { useActiveWorkHosts, type ActiveWorkHostsInput } from "../activeWork/useActiveWorkHosts";
import type { CodeProjectPullRequestRow } from "@octant/contracts";
import { ProjectReviewModule } from "../dockModules/ProjectReviewModule";
import { afterDraftKept } from "../composer/newThreadDrafts";
import { useMinuteTick } from "../polling/useMinuteTick";
import {
  automationServerProviderChoices,
  automationThreadOptions,
  buildAutomationEditorCatalog,
} from "@octant/domain/automation-editor-catalog";
import type { AgentProfile } from "@octant/contracts/agent-profile";
import type { CodeBootstrap } from "@octant/contracts/code";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import type { CodeThreadProviderChoice } from "../code/codeThreadCreate";
import type { ServerCodeProject, ServerWorkProject } from "../projects/serverProjectEntries";
import type { WindowId } from "@octant/contracts/shell";
import { localHostDisplayName } from "@octant/client-runtime";
import {
  isChildPendingRequest,
  type WaitingAskAnswerClients,
} from "../pendingRequests/pendingRequests";
import type { DecisionAccess } from "../decisions/decisionAccess";
import type { InboxDecisionSource } from "../inbox/InboxView";
import type { buildInboxAttentionItems } from "../inbox/inboxModel";
import { inboxThreadProjectId } from "../inbox/inboxModel";
import { ProjectsDirectory } from "../projects/ProjectsDirectory";
import { projectWork } from "../projects/projectThreadCounts";
import { listedProjects } from "../projects/scratchProject";
import type { useProjectController } from "../projects/useProjectController";
import type { buildModelPickerGroups } from "@octant/domain";
import {
  codeProjectAgentsMayComment,
  codeProjectAgentsMayMerge,
  codeProjectAgentsMayUpdateIssues,
} from "@octant/domain/project-policy";
import type { ReviewActionOutcome, ReviewPageProps } from "../review/ReviewPage";
import type { TodosPageProps } from "../todos/TodosView";
import { githubLoginsByProject } from "../home/forgeLogins";
import type { HomeLinearIssueRow } from "../home/useStartListRows";
import type { buildReviewEntries, ReviewEntry } from "../review/reviewModel";
import type { createReviewSource } from "../review/reviewSource";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { useShellController } from "../shell/useShellController";
import { WorkspaceRailLayers, type WorkspaceRailLayersProps } from "../shell/WorkspaceRailLayers";
import type { useWorkThreadNavigation } from "../work/useWorkThreadNavigation";
import type { CodeController } from "../code/useCodeController";
import { codeBoardCoordinators, coordinatorTitleByWorker } from "../code/codeBoardCoordinators";
import { workerListingFor } from "../code/coordinatorWorkerListing";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { HomePageContainerProps, HomeThreadStart } from "./HomePageContainer";
import type { HomeSources } from "./homeStart";
import type { ShellActions } from "./shellActions";
import { archiveReaderOf } from "./archiveReader";
import { listedThreadSettle } from "./listedThreadSettle";
import type { ThreadRestShellActions } from "./threadRestRowActions";
import type { RailPins } from "./useRailPins";

type ProjectController = ReturnType<typeof useProjectController>;
type ShellController = ReturnType<typeof useShellController>;

export interface AutomationCatalogSource {
  readonly actorId: WindowId;
  readonly localHostDisplayName?: string;
  readonly agentProfiles: ReadonlyArray<AgentProfile>;
  readonly chatProviderChoices: ReadonlyArray<CodeThreadProviderChoice>;
  readonly workProviderChoices: ReadonlyArray<CodeThreadProviderChoice>;
  readonly codeProviderChoices: ReadonlyArray<CodeThreadProviderChoice>;
  readonly codeBootstrap?: CodeBootstrap;
  readonly serverCodeProjects: ReadonlyArray<ServerCodeProject>;
  readonly serverWorkProjects: ReadonlyArray<ServerWorkProject>;
  readonly chatNavigationRows: ReadonlyArray<ChatThreadNavigationItem>;
}

export interface ReaderPagesContainerProps {
  readonly actions: Pick<
    ShellActions,
    | "aimDraftAtThisComputer"
    | "closeWorkspaceReaders"
    | "completeChatThread"
    | "completeCodeThread"
    | "createChat"
    | "markChatThreadRead"
    | "markCodeThreadRead"
    | "markWorkThreadRead"
    | "openArchivedThread"
    | "restoreArchivedThread"
    | "openCanvas"
    | "openChatThread"
    | "openCodeThread"
    | "startArtifact"
    | "openDraftInActiveProject"
    | "openDraftThread"
    | "openInbox"
    | "openLinkedProjectPullRequestThread"
    | "openProjectPullRequestChat"
    | "openProject"
    | "openProjectCreate"
    | "openProjects"
    | "openSelectedProject"
    | "openSettings"
    | "openSubagentRequest"
    | "openThreadBoard"
    | "openWorkThread"
    | "resetNewTaskDraft"
    | "selectChatThread"
    | "startNewThread"
    | "selectCodeThread"
    | "selectProjectPullRequest"
    | "selectProjectPullRequestIdentity"
    | "selectWorkThread"
    | "sendBackChatTurn"
    | "sendBackCodeTurn"
    | "sendPullRequestLineNotes"
    | "setAgentsCenterOpen"
    | "setArtifactLibraryOpen"
    | "setAutomationCenterOpen"
    | "setThreadBoardOpen"
    | "setCodePullRequestBackgroundRefresh"
    | "setCodeAgentMerge"
    | "setCodeAgentPullRequestComments"
    | "setCodeAgentDefaultBranchPush"
    | "setCodeIssueUpdates"
    | "setCodePullRequestsOpen"
    | "setDraftError"
    | "setDraftPendingMessage"
    | "setDraftProjectSelection"
    | "setGithubIssuesOpen"
    | "setImageLibraryOpen"
    | "setInboxOpen"
    | "setLinearIssuesOpen"
    | "setPendingCreateFrom"
    | "setPendingDraftPrompt"
    | "setPendingIssue"
    | "setRailPlaceholder"
    | "setReviewOpen"
    | "snoozeChatThread"
    | "loadPendingChecks"
    | "snoozeCodeThread"
    | "tryWorkRestCommand"
  > &
    ThreadRestShellActions;
  readonly activeProjectId?: ProjectId;
  readonly agentsCenterVisible: boolean;
  readonly allProjects: ProjectController["allProjects"];
  readonly archiveOpen: boolean;
  readonly artifactLibraryOpen: boolean;
  readonly canvasRevisionsById?: WorkspaceRailLayersProps["canvasRevisionsById"];
  readonly automationCenterVisible: boolean;
  readonly automationCenterFocusId?: string;
  /** A linked run or the history requested from Settings, even when Workflows is off. */
  readonly workflowRunFocus?: WorkflowRunTarget | "history";
  readonly hostPlatform: HostPlatform | undefined;
  /** The window's pending-request read: the Workflows page marks a step whose thread waits on the person. */
  readonly windowPendingRequestRead: PendingRequestRead;
  /** Only populated while the Automation center is open. */
  readonly automationCatalogSource?: AutomationCatalogSource;
  readonly availabilityByProject: ProjectController["availabilityByProject"];
  /** Pinning a Project to the icon rail from its card; absent in a window that draws no rail. */
  readonly railPins?: RailPins;
  readonly boundCodeProjectId: ShellController["boundCodeProjectId"];
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  /** The clients the Inbox answers a host-held ask through, kept by identity. */
  readonly needsYouAskClients: WaitingAskAnswerClients;
  readonly threadBoardOpen: boolean;
  /** Off when the Board plugin is switched off. */
  readonly threadBoardAvailable: boolean;
  readonly boardProjects: WorkspaceRailLayersProps["boardProjects"];
  readonly codeNavigationRows: CodeController["navigation"];
  readonly boardCheckouts?: CodeBootstrap["checkouts"] | undefined;
  /** The Show workers choice, so the board lists workers only where it was asked to. */
  readonly codeWorkerListingSettings?: Parameters<typeof workerListingFor>[0];
  readonly codePullRequestsOpen: boolean;
  readonly codeProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly codeThreads: ReadonlyArray<CodeThread> | undefined;
  /** The Chat sidebar's rows, so the Projects page counts a Chat Project's threads too. */
  readonly chatThreadRows?: ReadonlyArray<ChatThreadNavigationItem>;
  readonly environmentNames: ReadonlyMap<string, string>;
  readonly githubClient: import("@octant/client-runtime/github-client").GithubClient;
  /** The signed-in GitHub login; the pull-request list's Involvement choices need it. */
  readonly githubViewerLogin?: string;
  readonly githubIssuesReadAvailable: boolean;
  /** Whether the person has the bundled GitHub plugin switched on; Home lists from it only then. */
  readonly githubPluginEffective: boolean;
  /** Home's page is open: what waits and what works, one board in every mode. */
  readonly homeOpen: boolean;
  /** What Home's reads read from and act through, handed over whole for the page to build them. */
  readonly homeSources: HomeSources;
  /** Open Linear issues nobody is assigned, for Home. */
  readonly loadOpenLinearIssues: () => Promise<{
    readonly rows: ReadonlyArray<HomeLinearIssueRow>;
  }>;
  /** Whether the person has the bundled Linear plugin switched on. */
  readonly linearPluginEffective: boolean;
  readonly hostBridge?: OctantHostBridge;
  readonly imageLibraryOpen: boolean;
  readonly imageProfiles: WorkspaceRailLayersProps["imageProfiles"];
  readonly decisionAccess?: DecisionAccess;
  readonly inboxAttentionItems: ReturnType<typeof buildInboxAttentionItems>;
  readonly inboxOpen: boolean;
  /** Present while the To-dos page is open. */
  readonly todosPage?: TodosPageProps;
  readonly isNarrow: boolean;
  /** The computers this window is paired with, for the Agents page's active work. */
  readonly computerSnapshots: ActiveWorkHostsInput["snapshots"];
  readonly hostFederationTransports?: HostFederationTransports;
  /** Each start of the window's existing refresh of its paired computers. */
  readonly pairedRefreshTicks: RefreshTicks;
  /** The sidebar's Computer filter, which Active work follows. */
  readonly environmentSelection: EnvironmentSelection;
  readonly onOpenPairedComputerThread: (hostId: string, threadId: string) => void;
  readonly linearClient: WorkspaceRailLayersProps["linearClient"];
  readonly linearAccounts?: WorkspaceRailLayersProps["linearAccounts"];
  readonly linearIssuesOpen: boolean;
  readonly linearIssuesRead: boolean;
  readonly loadAssignedGithubWork: NonNullable<WorkspaceRailLayersProps["loadAssignedGithubWork"]>;
  readonly loadAssignedLinearIssues: NonNullable<
    WorkspaceRailLayersProps["loadAssignedLinearIssues"]
  >;
  /** The sum of every mode's navigation revision: when a turn starts or ends. */
  readonly navigationRevision: number;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly projects: ProjectController["projects"];
  readonly projectsListOpen: boolean;
  readonly githubCloneAvailable?: boolean;
  readonly railPlaceholder?: { readonly title: string; readonly message: string };
  readonly reviewEntries: ReturnType<typeof buildReviewEntries>;
  readonly reviewOpen: boolean;
  readonly reviewSource: ReturnType<typeof createReviewSource>;
  readonly selectedProjectPullRequestKey?: string;
  readonly serverUrl: string;
  readonly settings: NonNullable<ShellController["settings"]>;
  readonly windowCapability: string;
  readonly workNavigationRows: ReturnType<typeof useWorkThreadNavigation>["navigation"];
  readonly workProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly workThreads: ReadonlyArray<WorkThread> | undefined;
  readonly workspace: NonNullable<ShellController["workspace"]>;
}

/**
 * A row on Home, the issue Linear is reading, or a workflow to write hands its
 * work to a clean New thread draft, as Start a fix does: the issue to attach,
 * or the words with their Create from and Project. Nothing is sent; the person
 * reads it over and sends it.
 */
function startDraftFromPage(
  actions: ReaderPagesContainerProps["actions"],
  start: HomeThreadStart,
  mode: "work" | "code" = "code",
): void {
  void afterDraftKept(actions.resetNewTaskDraft(mode), () => {
    actions.closeWorkspaceReaders();
    actions.setDraftError(undefined);
    actions.setDraftPendingMessage(undefined);
    actions.aimDraftAtThisComputer();
    // A pull request's review carries no Create from: one left from an
    // earlier pick sent the review off with an unrelated issue attached.
    actions.setPendingIssue(start.kind === "issue" ? start.issue : undefined);
    actions.setPendingCreateFrom(start.kind === "prompt" ? start.createFrom : undefined);
    if (start.kind === "prompt") actions.setPendingDraftPrompt(start.prompt);
    const projectId = start.kind === "prompt" ? start.projectId : undefined;
    if (projectId === undefined) {
      actions.setDraftProjectSelection(({ [mode]: _previous, ...rest }) => rest);
      void actions.openDraftThread(mode);
      return;
    }
    actions.setDraftProjectSelection((current) => ({ ...current, [mode]: projectId }));
    void actions.openDraftThread(mode, projectId);
  });
}

/**
 * The pages about many threads that cover the workspace: the Projects
 * directory, Inbox, Review, the Board, pull requests, Linear issues,
 * archive, the libraries and the Automation and Agents centers. Each is drawn
 * only while open; while all are closed this container renders their closed
 * state and a shell render that changed none of its inputs leaves it alone.
 */
export const ReaderPagesContainer = memo(function ReaderPagesContainer(
  props: ReaderPagesContainerProps,
) {
  const {
    actions,
    threadBoardAvailable,
    activeProjectId,
    agentsCenterVisible,
    allProjects,
    archiveOpen,
    artifactLibraryOpen,
    automationCenterVisible,
    automationCenterFocusId,
    workflowRunFocus,
    hostPlatform,
    windowPendingRequestRead,
    automationCatalogSource,
    availabilityByProject,
    boundCodeProjectId,
    threadBoardOpen,
    boardProjects,
    codeNavigationRows,
    codeWorkerListingSettings,
    codePullRequestsOpen,
    codeProviderGroups,
    codeThreads,
    chatThreadRows,
    environmentNames,
    githubClient,
    githubIssuesReadAvailable,
    githubPluginEffective,
    githubViewerLogin,
    homeOpen,
    homeSources,
    loadOpenLinearIssues,
    linearPluginEffective,
    imageLibraryOpen,
    imageProfiles,
    inboxAttentionItems,
    inboxOpen,
    todosPage,
    isNarrow,
    linearClient,
    linearAccounts,
    linearIssuesOpen,
    linearIssuesRead,
    loadAssignedGithubWork,
    loadAssignedLinearIssues,
    navigationRevision,
    projectNames,
    projects,
    projectsListOpen,
    railPlaceholder,
    reviewEntries,
    reviewOpen,
    reviewSource,
    selectedProjectPullRequestKey,
    serverUrl,
    settings,
    windowCapability,
    workNavigationRows,
    workProviderGroups,
    workThreads,
    workspace,
  } = props;
  // Relative-time labels tick here, so the minute re-renders this subtree
  // rather than the whole shell.
  const now = useMinuteTick().getTime();
  const { openProjectCreate, openSelectedProject } = actions;
  const {
    agentMessageClient,
    agentRunClient,
    automationClient,
    automationNotificationClient,
    chatClient,
    codeClient,
    pullRequestReviewClient,
    imageGenerationClient,
    pendingRequestClient,
    loadScriptedWorkflowClient,
    workRequestClient,
    workThreadClient,
    workTurnClient,
  } = props.clients;
  // Threads with a request waiting for the person, as `mode:threadId` keys, so
  // the Workflows page can tell a step's own turn waiting for the person.
  const workflowThreadsAwaitingPerson = useMemo(
    () =>
      new Set(
        windowPendingRequestRead.status === "ready"
          ? windowPendingRequestRead.requests.map(
              (request) => `${request.mode}:${String(request.threadId)}`,
            )
          : [],
      ),
    [windowPendingRequestRead],
  );
  const { workflowsEnabled, workflowAgentTurnsPerRunLimit } = settings;
  const { openSettings } = actions;
  const scriptedWorkflowClient = useMemo(
    () => workflowClientOnDemand(loadScriptedWorkflowClient),
    [loadScriptedWorkflowClient],
  );
  const automationWorkflows = useMemo(
    () => ({
      client: scriptedWorkflowClient,
      settings: { workflowsEnabled, workflowAgentTurnsPerRunLimit },
      platform: hostPlatform,
      threadsAwaitingPerson: workflowThreadsAwaitingPerson,
      ...(workflowRunFocus === "history"
        ? { openHistory: true }
        : workflowRunFocus === undefined
          ? {}
          : { focusRun: workflowRunFocus }),
      onOpenSettings: (target: "workflows-switch" | "workflow-limits") => {
        void openSettings(
          target === "workflows-switch"
            ? { section: "experimental", setting: "workflows" }
            : { section: "limits", setting: "workflow-steps-per-run" },
        );
      },
      onStartThread: (draft: {
        readonly projectId: string;
        readonly mode: "work" | "code";
        readonly prompt: string;
      }) => {
        const project = allProjects.find((entry) => String(entry.id) === draft.projectId);
        if (project === undefined) return;
        startDraftFromPage(
          actions,
          { kind: "prompt", prompt: draft.prompt, projectId: project.id },
          draft.mode,
        );
      },
    }),
    [
      actions,
      allProjects,
      hostPlatform,
      openSettings,
      scriptedWorkflowClient,
      workflowAgentTurnsPerRunLimit,
      workflowRunFocus,
      workflowThreadsAwaitingPerson,
      workflowsEnabled,
    ],
  );
  const answerClients = useMemo(
    () => ({ chatClient, codeClient, workRequestClient, workTurnClient }),
    [chatClient, codeClient, workRequestClient, workTurnClient],
  );

  // A worker's row names its coordinator, read from the window's thread list.
  const workerCoordinatorTitles = useMemo(
    () => coordinatorTitleByWorker(codeNavigationRows),
    [codeNavigationRows],
  );

  // Build the Automation editor catalog strictly on demand when the Automation
  // center is open so the main shell avoids per-render key building and keeps
  // `automationEditorCatalog` out of the initial entry chunk.
  const automationCatalogProjectKey =
    !automationCenterVisible || automationCatalogSource === undefined
      ? ""
      : allProjects
          .map((project) => {
            const bindingRevision =
              "bindingRevisionId" in project ? String(project.bindingRevisionId) : "";
            return `${String(project.id)}:${project.type}:${project.lifecycle}:${String(project.version)}:${project.name}:${bindingRevision}`;
          })
          .join("\0");
  const automationCatalogProfileKey =
    !automationCenterVisible || automationCatalogSource === undefined
      ? ""
      : automationCatalogSource.agentProfiles
          .map(
            (profile) =>
              `${String(profile.id)}:${String(profile.version)}:${profile.defaultExecutionPolicy}:${profile.compatibleModes.join(",")}:${profile.displayName}`,
          )
          .join("\0");
  const automationCatalogProviderKey =
    !automationCenterVisible || automationCatalogSource === undefined
      ? ""
      : [
          "chat",
          ...automationCatalogSource.chatProviderChoices.map(
            (choice) => `${String(choice.instanceId)}:${String(choice.modelId)}`,
          ),
          "work",
          ...automationCatalogSource.workProviderChoices.map(
            (choice) => `${String(choice.instanceId)}:${String(choice.modelId)}`,
          ),
          "code",
          ...automationCatalogSource.codeProviderChoices.map(
            (choice) => `${String(choice.instanceId)}:${String(choice.modelId)}`,
          ),
          "harness",
          ...[...codeProviderGroups, ...workProviderGroups]
            .filter((group) => group.runtime === "octant-harness")
            .map((group) => String(group.instance.id)),
        ].join("\0");
  const automationCatalogCodeBootstrapKey =
    !automationCenterVisible || automationCatalogSource?.codeBootstrap === undefined
      ? ""
      : [
          String(automationCatalogSource.codeBootstrap.settings.version),
          ...automationCatalogSource.codeBootstrap.threads.map(
            (thread) =>
              `${String(thread.id)}:${String(thread.projectId)}:${String(thread.checkoutId)}:${String(thread.bindingRevisionId)}:${String(thread.repositoryId)}`,
          ),
          ...automationCatalogSource.codeBootstrap.checkouts.map((checkout) => {
            const ownership =
              checkout.kind === "managed-worktree" ? String(checkout.ownershipReceiptId) : "";
            return `${String(checkout.id)}:${checkout.kind}:${checkout.availability}:${ownership}`;
          }),
        ].join("\0");
  const automationEditorCatalogBase = useMemo(() => {
    if (!automationCenterVisible || automationCatalogSource === undefined) return undefined;
    return buildAutomationEditorCatalog({
      hostId: String(LOCAL_HOST_ID),
      hostLabel: automationCatalogSource.localHostDisplayName ?? localHostDisplayName(),
      actorId: String(automationCatalogSource.actorId),
      projects: listedProjects(allProjects),
      profiles: automationCatalogSource.agentProfiles,
      providerChoicesByMode: {
        chat: automationCatalogSource.chatProviderChoices.map((choice) => ({
          providerInstanceId: String(choice.instanceId),
          modelId: String(choice.modelId),
        })),
        work: automationCatalogSource.workProviderChoices.map((choice) => ({
          providerInstanceId: String(choice.instanceId),
          modelId: String(choice.modelId),
        })),
        code: automationCatalogSource.codeProviderChoices.map((choice) => ({
          providerInstanceId: String(choice.instanceId),
          modelId: String(choice.modelId),
        })),
      },
      ...(automationCatalogSource.codeBootstrap === undefined
        ? {}
        : { codeBootstrap: automationCatalogSource.codeBootstrap }),
      serverProjects: {
        code: automationCatalogSource.serverCodeProjects,
        work: automationCatalogSource.serverWorkProjects,
      },
      serverProviderChoicesByMode: automationServerProviderChoices(
        [...codeProviderGroups, ...workProviderGroups],
        {
          work: automationCatalogSource.workProviderChoices,
          code: automationCatalogSource.codeProviderChoices,
        },
      ),
    });
  }, [
    automationCenterVisible,
    automationCatalogCodeBootstrapKey,
    automationCatalogProfileKey,
    automationCatalogProjectKey,
    automationCatalogProviderKey,
    automationCatalogSource?.serverCodeProjects,
    automationCatalogSource?.serverWorkProjects,
    automationCatalogSource?.localHostDisplayName,
    automationCatalogSource?.actorId,
  ]);
  const automationThreadChoices =
    !automationCenterVisible || automationCatalogSource === undefined
      ? undefined
      : automationThreadOptions({
          chat: automationCatalogSource.chatNavigationRows,
          work: workNavigationRows,
          code: codeNavigationRows,
        });
  const automationThreadChoicesKey =
    automationThreadChoices === undefined
      ? ""
      : automationThreadChoices
          .map((thread) => `${thread.mode}:${thread.threadId}:${thread.projectId}:${thread.title}`)
          .join("\0");
  const automationEditorCatalog = useMemo(
    () =>
      automationEditorCatalogBase === undefined || automationThreadChoices === undefined
        ? undefined
        : { ...automationEditorCatalogBase, threads: automationThreadChoices },
    [automationEditorCatalogBase, automationThreadChoicesKey],
  );
  const { onOpenPairedComputerThread } = props;
  const pairedRevision = useSyncExternalStore(
    props.pairedRefreshTicks.subscribe,
    props.pairedRefreshTicks.read,
  );
  const activeWorkHosts = useActiveWorkHosts({
    localName: environmentNames.get(String(LOCAL_HOST_ID)) ?? "This computer",
    local: props.clients.accessActivityPort,
    localRevision: navigationRevision,
    snapshots: props.computerSnapshots,
    transports: props.hostFederationTransports,
    pairedRevision,
    selection: props.environmentSelection,
  });
  // The Board, the Inbox and Active work settle a finished thread as its
  // sidebar row does, and offer it by what that row says now.
  const settleListed = useMemo(
    () => listedThreadSettle(actions, codeNavigationRows, workNavigationRows),
    [actions, codeNavigationRows, workNavigationRows],
  );
  const activeWork = useMemo<ActiveWorkViewProps>(
    () => ({
      hosts: activeWorkHosts,
      settleListed,
      canOpen: canOpenActiveWork,
      onOpen: (host, row) => {
        actions.setAgentsCenterOpen(false);
        openActiveWork(
          {
            selectChatThread: actions.selectChatThread,
            selectWorkThread: actions.selectWorkThread,
            selectCodeThread: actions.selectCodeThread,
            openPairedComputerThread: onOpenPairedComputerThread,
          },
          host,
          row,
        );
      },
      onStartThread: () => {
        actions.closeWorkspaceReaders();
        actions.startNewThread();
      },
    }),
    [actions, activeWorkHosts, onOpenPairedComputerThread, settleListed],
  );
  // The Inbox answers the decisions finished turns asked with the same
  // reader and send clients as the Needs you card.
  const inboxDecisions = useMemo<InboxDecisionSource | undefined>(
    () =>
      pendingRequestClient === undefined
        ? undefined
        : {
            answerClients,
            askClients: props.needsYouAskClients,
            onOpenAsk: (ask) => {
              actions.setInboxOpen(false);
              if (ask.mode === "work") actions.selectWorkThread(ask.threadId);
              else if (ask.mode === "code") actions.selectCodeThread(ask.threadId);
              else actions.selectChatThread(ask.threadId);
            },
            coordinatorTitles: workerCoordinatorTitles,
            feedRevision: navigationRevision,
            modes: DECISION_MODES,
            now,
            onOpenThread: (request) => {
              actions.setInboxOpen(false);
              if ("kind" in request && isChildPendingRequest(request))
                actions.openSubagentRequest(request);
              else if (request.mode === "work") actions.selectWorkThread(String(request.threadId));
              else if (request.mode === "code") actions.selectCodeThread(String(request.threadId));
              else actions.selectChatThread(String(request.threadId));
            },
            pendingRequestClient,
            projectNames,
            settings,
            workspace,
          },
    [
      actions,
      answerClients,
      props.needsYouAskClients,
      navigationRevision,
      now,
      workerCoordinatorTitles,
      pendingRequestClient,
      projectNames,
      settings,
      workspace,
    ],
  );

  // The Review page acts through each thread's own host command, the same one
  // its sidebar row uses, but asks for the host's answer as a value: the page
  // shows a refusal beside the thread it concerns instead of in a shared
  // notice. Each mode keeps its own command, so a Chat thread never reaches a
  // Work or Code command.
  const reviewPageProps = useMemo<ReviewPageProps | undefined>(
    () =>
      reviewOpen
        ? {
            entries: reviewEntries,
            source: reviewSource,
            changeRevision: navigationRevision,
            now,
            onClose: () => actions.setReviewOpen(false),
            onStartThread: () => {
              actions.closeWorkspaceReaders();
              actions.startNewThread();
            },
            ...(inboxDecisions === undefined ? {} : { decisions: inboxDecisions }),
            codeProjectAccess: {
              boundProjectId:
                boundCodeProjectId === undefined ? undefined : String(boundCodeProjectId),
              onOpenProject: (entry: ReviewEntry) => {
                const project = allProjects.find(
                  (candidate) => String(candidate.id) === entry.projectId,
                );
                if (project === undefined || project.lifecycle !== "active") return;
                // Binds the window without closing the page, so the person stays in review.
                void actions.openProject(project.id, "code", project.name);
              },
            },
            onOpen: (entry: ReviewEntry) => {
              if (entry.mode === "chat") actions.selectChatThread(entry.threadId);
              else if (entry.mode === "work") actions.selectWorkThread(entry.threadId);
              else actions.selectCodeThread(entry.threadId);
            },
            onComplete: (entry: ReviewEntry): Promise<ReviewActionOutcome> => {
              if (entry.mode === "code") {
                return actions.completeCodeThread(decodeCodeThreadId(entry.threadId));
              }
              if (entry.mode === "chat") {
                return actions.completeChatThread(decodeChatThreadId(entry.threadId));
              }
              return actions.tryWorkRestCommand(entry.threadId, (expectedVersion) => ({
                kind: "complete-work-thread",
                threadId: decodeWorkThreadId(entry.threadId),
                expectedVersion,
              }));
            },
            loadPendingChecks: actions.loadPendingChecks,
            onSnooze: (
              entry: ReviewEntry,
              until: string | CodeCheckChoice,
            ): Promise<ReviewActionOutcome> => {
              if (entry.mode === "code") {
                const id = decodeCodeThreadId(entry.threadId);
                return typeof until === "string"
                  ? entry.codeVersion === undefined
                    ? actions.snoozeCodeThread(id, until)
                    : actions.snoozeCodeThread(id, until, entry.codeVersion)
                  : actions.snoozeCodeThread(
                      id,
                      until.target,
                      entry.codeVersion ?? until.expectedVersion,
                    );
              }
              if (typeof until !== "string")
                return Promise.resolve({
                  status: "refused",
                  message: "Only a linked code thread can wait for checks.",
                });
              if (entry.mode === "chat") {
                return actions.snoozeChatThread(decodeChatThreadId(entry.threadId), until);
              }
              return actions.tryWorkRestCommand(entry.threadId, (expectedVersion) => ({
                kind: "snooze-work-thread",
                threadId: decodeWorkThreadId(entry.threadId),
                expectedVersion,
                until: decodeUtcTimestamp(until),
              }));
            },
            onSendBack: (entry: ReviewEntry, prompt: string): Promise<ReviewActionOutcome> => {
              if (entry.mode === "code") {
                return actions.sendBackCodeTurn(decodeCodeThreadId(entry.threadId), prompt);
              }
              if (entry.mode === "chat") {
                return actions.sendBackChatTurn(decodeChatThreadId(entry.threadId), prompt);
              }
              return Promise.resolve({
                status: "refused",
                message: "Open this thread to send a follow-up from its composer.",
              });
            },
            onMarkSeen: (entry: ReviewEntry) => {
              if (entry.mode === "code")
                actions.markCodeThreadRead(decodeCodeThreadId(entry.threadId));
              else if (entry.mode === "chat") {
                actions.markChatThreadRead(decodeChatThreadId(entry.threadId));
              } else actions.markWorkThreadRead(entry.threadId);
            },
          }
        : undefined,
    [
      actions,
      allProjects,
      boundCodeProjectId,
      inboxDecisions,
      navigationRevision,
      now,
      reviewEntries,
      reviewOpen,
      reviewSource,
    ],
  );

  const activeProject = allProjects.find(
    (project) => activeProjectId !== undefined && String(project.id) === String(activeProjectId),
  );
  const activeProjectLinearTarget =
    activeProject !== undefined && activeProject.type !== "chat"
      ? activeProject.linearTarget
      : undefined;

  const workByProject = useMemo(
    () =>
      projectWork({
        modeThreads: [...(workThreads ?? []), ...(codeThreads ?? [])],
        navigationRows: [...workNavigationRows, ...codeNavigationRows],
        chatRows: chatThreadRows ?? [],
      }),
    [chatThreadRows, codeNavigationRows, codeThreads, workNavigationRows, workThreads],
  );

  const archiveChatReader = useMemo(() => archiveReaderOf(chatClient), [chatClient]);
  const archiveCodeReader = useMemo(() => archiveReaderOf(codeClient), [codeClient]);
  const archiveWorkReader = useMemo(() => archiveReaderOf(workThreadClient), [workThreadClient]);
  const githubProjectLogins = useMemo(() => githubLoginsByProject(allProjects), [allProjects]);
  const archiveProjects = useMemo(
    () =>
      listedProjects(allProjects).map((project) => ({
        id: String(project.id),
        name: project.name,
      })),
    [allProjects],
  );

  // The pull-request destination reads a pull request beside its list. It is
  // the dock review's loader and commands on a query the page itself holds, so
  // nothing here widens what a pull request lets the person do.
  const homeCodeProjects = useMemo(
    () =>
      allProjects.filter(
        (project): project is Extract<typeof project, { readonly type: "code" }> =>
          project.type === "code" &&
          project.lifecycle === "active" &&
          availabilityByProject.get(project.id)?.status !== "unavailable",
      ),
    [allProjects, availabilityByProject],
  );
  // A window on this computer shows GitLab merge requests beside GitHub's.
  const gitlabPullRequests = useMemo(
    () => gitlabPullRequestReads(props.clients.gitlabPort),
    [props.clients.gitlabPort],
  );

  const homePage = useMemo((): HomePageContainerProps | undefined => {
    if (!homeOpen) return undefined;
    const startThread = (start: HomeThreadStart) => startDraftFromPage(actions, start);
    return {
      sources: homeSources,
      coordinatorTitles: workerCoordinatorTitles,
      // Home is one board in every mode, so its issue rows read in Work too.
      rows: {
        ...(githubPluginEffective ? { githubClient } : {}),
        ...(linearPluginEffective ? { loadOpenLinearIssues } : {}),
        codeProjects: homeCodeProjects,
        onOpenThread: (target) => {
          const thread = codeThreads?.find(
            (candidate) => String(candidate.id) === String(target.threadId),
          );
          // Home covers the workspace, and the thread opened under it
          // was never seen: the click seemed to do nothing.
          actions.closeWorkspaceReaders();
          void actions.openCodeThread(
            target.threadId,
            thread?.title ?? "Thread",
            undefined,
            target.projectId,
          );
        },
        // See all opens the list the rows came from: with GitHub off, Linear's
        // rows went to the GitHub Issues page, which cannot show them.
        onOpenIssues: githubPluginEffective
          ? () => {
              actions.closeWorkspaceReaders();
              actions.setGithubIssuesOpen(true);
            }
          : linearIssuesRead
            ? () => {
                actions.closeWorkspaceReaders();
                actions.setLinearIssuesOpen(true);
              }
            : undefined,
      },
      ...(gitlabPullRequests === undefined ? {} : { gitlab: gitlabPullRequests }),
      onStartThread: startThread,
    };
  }, [
    actions,
    codeThreads,
    gitlabPullRequests,
    githubClient,
    githubPluginEffective,
    homeCodeProjects,
    homeOpen,
    homeSources,
    linearIssuesRead,
    linearPluginEffective,
    loadOpenLinearIssues,
    workerCoordinatorTitles,
  ]);

  const renderProjectPullRequestDetail = (row: CodeProjectPullRequestRow) => {
    const query = {
      projectId: row.projectId,
      repositoryOwner: row.repositoryOwner,
      repositoryName: row.repositoryName,
      number: row.number,
      ...(row.forge === undefined ? {} : { forge: row.forge }),
    };
    return (
      <ProjectReviewModule
        key={projectPullRequestKey(row)}
        layout="page"
        load={(next) => codeClient.queryProjectPullRequestDetail(next)}
        onMerge={(method, headSha) =>
          codeClient.mergeProjectPullRequest === undefined || headSha === ""
            ? Promise.resolve({ status: "unavailable", reason: "unavailable" } as const)
            : codeClient.mergeProjectPullRequest({ ...query, method, headSha, confirmed: true })
        }
        onOpenChat={actions.openProjectPullRequestChat}
        onOpenLinkedThread={(thread) =>
          actions.openLinkedProjectPullRequestThread(thread, row.projectId)
        }
        onSendLineNotes={actions.sendPullRequestLineNotes}
        query={query}
        refresh={(command) => codeClient.refreshProjectPullRequestDetail(command)}
        updatedAt={row.updatedAt}
        loadPullRequests={(next) => codeClient.queryProjectPullRequests(next)}
        {...(codeClient.mergeProjectPullRequestStack === undefined
          ? {}
          : { mergeStack: codeClient.mergeProjectPullRequestStack.bind(codeClient) })}
        {...(codeClient.rebaseProjectPullRequestStack === undefined
          ? {}
          : { rebaseStack: codeClient.rebaseProjectPullRequestStack.bind(codeClient) })}
        {...(codeClient.queryProjectPullRequestSwitches === undefined
          ? {}
          : { loadSwitches: codeClient.queryProjectPullRequestSwitches.bind(codeClient) })}
        {...(codeClient.readProjectPullRequestActionContext === undefined ||
        codeClient.actOnProjectPullRequest === undefined
          ? {}
          : {
              loadActionContext: codeClient.readProjectPullRequestActionContext.bind(codeClient),
              act: codeClient.actOnProjectPullRequest.bind(codeClient),
              draftDescription: pullRequestDescriptionDraft(codeClient),
            })}
        {...(codeClient.setProjectPullRequestMergeWhenReady === undefined
          ? {}
          : {
              setMergeWhenReady: codeClient.setProjectPullRequestMergeWhenReady.bind(codeClient),
            })}
        {...(codeClient.setProjectPullRequestAutoFix === undefined
          ? {}
          : { setAutoFix: codeClient.setProjectPullRequestAutoFix.bind(codeClient) })}
        pullRequestReviewClient={pullRequestReviewClient}
      />
    );
  };

  return (
    <>
      {projectsListOpen ? (
        <div className="projects-page-layer">
          <ProjectsDirectory
            availabilityByProject={availabilityByProject}
            workByProject={workByProject}
            onAddProject={() => openProjectCreate()}
            {...(props.githubCloneAvailable === true
              ? {
                  onCloneRepositories: () =>
                    openProjectCreate("code", { source: "github", bulk: true }),
                }
              : {})}
            onOpenProject={(project) => void openSelectedProject(project)}
            projects={listedProjects(allProjects)}
            {...(props.railPins === undefined ? {} : { railPins: props.railPins })}
            {...(activeProjectId === undefined ? {} : { selectedProjectId: activeProjectId })}
          />
        </div>
      ) : null}
      <WorkspaceRailLayers
        {...(railPlaceholder === undefined ? {} : { railPlaceholder })}
        {...(homePage === undefined ? {} : { homePage })}
        onDismissRailPlaceholder={() => actions.setRailPlaceholder(undefined)}
        inboxOpen={inboxOpen}
        {...(todosPage === undefined ? {} : { todosPage })}
        {...(reviewPageProps === undefined ? {} : { reviewPage: reviewPageProps })}
        inboxAttentionItems={inboxAttentionItems}
        {...(props.decisionAccess === undefined ? {} : { decisionAccess: props.decisionAccess })}
        {...(inboxDecisions === undefined ? {} : { inboxDecisions })}
        onOpenInboxThread={(signal) => {
          actions.setInboxOpen(false);
          const signalProjectId = inboxThreadProjectId(signal);
          if (signal.source === "chat") {
            void actions.openChatThread(
              decodeChatThreadId(signal.threadId),
              signal.title,
              signalProjectId,
            );
            return;
          }
          if (signal.source === "work") {
            void actions.openWorkThread(
              decodeWorkThreadId(signal.threadId),
              signal.title,
              undefined,
              signalProjectId,
            );
            return;
          }
          void actions.openCodeThread(
            decodeCodeThreadId(signal.threadId),
            signal.title,
            undefined,
            signalProjectId,
          );
        }}
        onStartThread={() => {
          actions.closeWorkspaceReaders();
          actions.startNewThread();
        }}
        {...(githubIssuesReadAvailable ? { loadAssignedGithubWork } : {})}
        {...(linearIssuesRead
          ? {
              loadAssignedLinearIssues,
              onOpenLinearIssues: () => {
                actions.setInboxOpen(false);
                actions.setLinearIssuesOpen(true);
              },
            }
          : {})}
        {...(activeProjectLinearTarget === undefined
          ? {}
          : { projectLinearTarget: activeProjectLinearTarget })}
        threadBoardOpen={threadBoardOpen}
        threadBoardAvailable={threadBoardAvailable}
        codePullRequestsOpen={codePullRequestsOpen}
        githubProjectLogins={githubProjectLogins}
        {...(githubViewerLogin === undefined ? {} : { githubViewerLogin })}
        {...(gitlabPullRequests === undefined ? {} : { gitlabPullRequests })}
        renderProjectPullRequestDetail={renderProjectPullRequestDetail}
        linearIssuesOpen={linearIssuesOpen}
        linearClient={linearClient}
        {...(linearAccounts === undefined ? {} : { linearAccounts })}
        onStartLinearThread={(issue) =>
          startDraftFromPage(actions, {
            kind: "prompt",
            prompt: `Work on ${issue.identifier}: ${issue.title}`,
            createFrom: {
              kind: "linear",
              request: {
                id: issue.id,
                ...(issue.accountRef === undefined ? {} : { accountRef: issue.accountRef }),
              },
              label: issue.identifier,
            },
          })
        }
        codeClient={codeClient}
        {...(settings.workEnabled
          ? {
              workBoard: {
                loadBoard: (query: WorkBoardQuery) => workThreadClient.queryBoard(query),
                unreadThreadIds: new Set(
                  workNavigationRows
                    .filter((thread) => thread.unread === true)
                    .map((thread) => String(thread.threadId)),
                ),
              },
            }
          : {})}
        boardProjects={boardProjects}
        boardConflicts={
          threadBoardOpen &&
          activeProject?.type === "code" &&
          activeProject.lifecycle === "active" &&
          codeClient.branchConflicts
            ? {
                projectId: activeProject.id,
                read: codeClient.branchConflicts,
                revision: String(activeProject.version),
                current: {
                  navigation: codeNavigationRows,
                  threads: codeThreads ?? [],
                  checkouts: props.boardCheckouts ?? [],
                },
              }
            : undefined
        }
        onSelectProjectPullRequest={actions.selectProjectPullRequest}
        onAddCodeProject={() => openProjectCreate("code")}
        onOpenProjects={actions.openProjects}
        onStartPullRequestThread={(row) =>
          startDraftFromPage(actions, {
            kind: "prompt",
            prompt: `Babysit ${row.forge === "gitlab" ? "merge request" : "pull request"} ${row.repositoryOwner}/${row.repositoryName}${row.forge === "gitlab" ? "!" : "#"}${String(row.number)}: ${row.title}`,
            projectId: row.projectId,
          })
        }
        onSelectBoardPullRequest={actions.selectProjectPullRequestIdentity}
        settleListed={settleListed}
        pullRequestBackgroundRefresh={{
          enabledFor: (projectId) =>
            projects.some(
              (project) =>
                String(project.id) === String(projectId) &&
                project.type === "code" &&
                project.pullRequestBackgroundRefresh === "enabled",
            ),
          setEnabled: (projectId, enabled) =>
            actions.setCodePullRequestBackgroundRefresh(
              projectId,
              enabled ? "enabled" : "disabled",
            ),
        }}
        agentMerge={{
          enabledFor: (projectId) =>
            projects.some(
              (project) =>
                String(project.id) === String(projectId) && codeProjectAgentsMayMerge(project),
            ),
          setEnabled: (projectId, enabled) =>
            actions.setCodeAgentMerge(projectId, enabled ? "enabled" : "disabled"),
        }}
        agentForgeChoices={{
          comments: {
            enabledFor: (projectId) =>
              projects.some(
                (project) =>
                  String(project.id) === String(projectId) && codeProjectAgentsMayComment(project),
              ),
            setEnabled: (projectId, enabled) =>
              actions.setCodeAgentPullRequestComments(projectId, enabled ? "enabled" : "disabled"),
          },
          defaultBranchPush: {
            enabledFor: (projectId) =>
              projects.some(
                (project) =>
                  String(project.id) === String(projectId) &&
                  project.type === "code" &&
                  project.agentDefaultBranchPush === "enabled",
              ),
            setEnabled: (projectId, enabled) =>
              actions.setCodeAgentDefaultBranchPush(projectId, enabled ? "enabled" : "disabled"),
          },
          keepLinkedIssuesCurrent: {
            enabledFor: (projectId) =>
              projects.some(
                (project) =>
                  String(project.id) === String(projectId) &&
                  project.type === "code" &&
                  project.keepLinkedIssuesCurrent === true,
              ),
            setEnabled: (projectId, enabled) =>
              actions.setCodeIssueUpdates(projectId, { keepLinkedIssuesCurrent: enabled }),
          },
          agentsMayUpdateIssues: {
            enabledFor: (projectId) =>
              projects.some(
                (project) =>
                  String(project.id) === String(projectId) &&
                  codeProjectAgentsMayUpdateIssues(project),
              ),
            setEnabled: (projectId, enabled) =>
              actions.setCodeIssueUpdates(projectId, { agentsMayUpdateIssues: enabled }),
          },
        }}
        {...(selectedProjectPullRequestKey === undefined ? {} : { selectedProjectPullRequestKey })}
        codeBoardCoordinators={codeBoardCoordinators(
          codeNavigationRows,
          (projectId) => workerListingFor(codeWorkerListingSettings, projectId).board,
        )}
        unreadThreadIds={
          new Set(
            codeNavigationRows
              .filter((thread) => thread.unread === true)
              .map((thread) => String(thread.threadId)),
          )
        }
        providerLabels={
          new Map(
            [...workProviderGroups, ...codeProviderGroups].map((group) => [
              String(group.instance.id),
              group.instance.displayName,
            ]),
          )
        }
        boardPendingRequests={{
          answerClients: { chatClient, codeClient, workRequestClient, workTurnClient },
          feedRevision: navigationRevision,
          now,
          onOpenSubagent: actions.openSubagentRequest,
          pendingRequestClient,
          settings,
          workspace,
        }}
        providerKinds={
          new Map(
            [...workProviderGroups, ...codeProviderGroups].map((group) => [
              String(group.instance.id),
              String(group.instance.driverKind),
            ]),
          )
        }
        onOpenCodeBoardThread={(target) => {
          const thread = codeThreads?.find(
            (candidate) => String(candidate.id) === String(target.threadId),
          );
          actions.setThreadBoardOpen(false);
          actions.setCodePullRequestsOpen(false);
          actions.setGithubIssuesOpen(false);
          void actions.openCodeThread(
            target.threadId,
            thread?.title ?? "Thread",
            undefined,
            target.projectId,
          );
        }}
        onOpenWorkBoardThread={(target) => {
          const thread = workThreads?.find(
            (candidate) => String(candidate.id) === String(target.threadId),
          );
          actions.setThreadBoardOpen(false);
          void actions.openWorkThread(
            target.threadId,
            thread?.title ?? "Thread",
            undefined,
            target.projectId,
          );
        }}
        archiveOpen={archiveOpen}
        {...(archiveChatReader === undefined ? {} : { archiveChatClient: archiveChatReader })}
        {...(archiveCodeReader === undefined ? {} : { archiveCodeClient: archiveCodeReader })}
        {...(archiveWorkReader === undefined ? {} : { archiveWorkClient: archiveWorkReader })}
        archiveProjects={archiveProjects}
        onOpenArchivedThread={actions.openArchivedThread}
        onRestoreArchivedThread={actions.restoreArchivedThread}
        artifactLibraryOpen={artifactLibraryOpen}
        canvasRevisionsById={props.canvasRevisionsById}
        imageLibraryOpen={imageLibraryOpen}
        // The Image generator lives under Artifacts, so leaving it lands there.
        onCloseImageLibrary={() => {
          actions.setImageLibraryOpen(false);
          actions.setArtifactLibraryOpen(true);
        }}
        onOpenImageLibrary={() => {
          actions.setArtifactLibraryOpen(false);
          actions.setImageLibraryOpen(true);
        }}
        imageGenerationClient={imageGenerationClient}
        imageProfiles={imageProfiles}
        onOpenImageSettings={() =>
          void actions.openSettings({ section: "voice", setting: "custom-image-sources" })
        }
        onCreateArtifact={() => {
          // An artifact carries the thread it was made in, so there
          // is nowhere to put one that has no origin. Starting a
          // thread is what "new artifact" means here.
          actions.setArtifactLibraryOpen(false);
          actions.createChat();
        }}
        onStartArtifact={(start) => {
          void actions.startArtifact(start);
        }}
        onOpenArtifact={(entry) => {
          actions.setArtifactLibraryOpen(false);
          void actions.openCanvas({
            mode: entry.mode,
            title: entry.title,
            canvasId: entry.canvasId,
            // An entry that names no Project is a Chat Canvas owned by its
            // thread; its tab opens under the same rule the shell restores it.
            projectId: entry.projectId ?? null,
          });
        }}
        serverUrl={serverUrl}
        windowCapability={windowCapability}
        automationCenterVisible={automationCenterVisible}
        {...(automationCenterFocusId === undefined ? {} : { automationCenterFocusId })}
        automationWorkflows={automationWorkflows}
        {...(automationEditorCatalog === undefined ? {} : { automationEditorCatalog })}
        automationClient={automationClient}
        environmentNames={environmentNames}
        localHostId={String(LOCAL_HOST_ID)}
        isNarrow={isNarrow}
        notificationClient={automationNotificationClient}
        onOpenAutomationThread={(target) => {
          actions.setAutomationCenterOpen(false);
          if (target.mode === "chat") {
            void actions.openChatThread(decodeChatThreadId(target.threadId), target.title);
          } else if (target.mode === "code") {
            void actions.openCodeThread(decodeCodeThreadId(target.threadId), target.title);
          } else {
            void actions.openWorkThread(decodeWorkThreadId(target.threadId), target.title);
          }
        }}
        agentsCenterVisible={agentsCenterVisible}
        agentRunClient={agentRunClient}
        agentMessageClient={agentMessageClient}
        projectNames={projectNames}
        activeWork={activeWork}
        onOpenAgentsThread={(target) => {
          actions.setAgentsCenterOpen(false);
          if (target.mode === "chat") {
            void actions.openChatThread(decodeChatThreadId(target.threadId), target.title);
            return;
          }
          if (target.mode === "code") {
            void actions.openCodeThread(
              decodeCodeThreadId(target.childThreadId ?? target.threadId),
              target.title,
            );
            return;
          }
          void actions.openWorkThread(decodeWorkThreadId(target.threadId), target.title);
        }}
        onOpenAgentsCanvas={(tab) => {
          actions.setAgentsCenterOpen(false);
          void actions.openCanvas(tab);
        }}
      />
    </>
  );
});

/**
 * The Inbox reads the requests it lists from every mode: only Work and Code
 * turns ask decisions, but the agent's own approval waits in any of the three.
 * One array, so a read is not redone per render.
 */
const DECISION_MODES: ReadonlyArray<OctantMode> = ["chat", "work", "code"];
