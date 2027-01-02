import type { AutomationEditorCatalog } from "@octant/domain/automation-center-model";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { pullRequestDescriptionDraft } from "./projectPullRequestReviewWiring";
import { projectPullRequestKey } from "../checkout/projectPullRequestKey";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type { WorkflowRunTarget } from "../automation/workflows/workflowRunsAccess";
import { workflowClientOnDemand } from "../automation/workflows/workflowClientOnDemand";
import type { PendingRequestRead } from "../pendingRequests/usePendingRequests";
import { gitlabPullRequestReads } from "../checkout/gitlabPullRequestReads";
import { decodeProjectId, type ProjectId } from "@octant/contracts/projects";
import type { CodeCheckChoice } from "../checkout/checkoutThreadCommands";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import {
  decodeUtcTimestamp,
  type WorkBoardQuery,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { LOCAL_HOST_ID, type HostPlatform } from "@octant/contracts/host";
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { RefreshTicks } from "../host/usePairedComputerReads";
import type { EnvironmentSelection } from "@octant/client-runtime/environment-selection";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { ActiveWorkViewProps } from "../activeWork/ActiveWorkView";
import type { ActiveWorkWaiting } from "../activeWork/activeWorkRows";
import { canOpenActiveWork, openActiveWork } from "../activeWork/openActiveWork";
import { useActiveWorkHosts, type ActiveWorkHostsInput } from "../activeWork/useActiveWorkHosts";
import type {
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestRow,
} from "@octant/contracts";
import { ProjectReviewModule } from "../dockModules/ProjectReviewModule";
import { afterDraftKept } from "../composer/newThreadDrafts";
import { useMinuteTick } from "../polling/useMinuteTick";
import {
  automationCoordinatorOptions,
  automationServerProviderChoices,
  automationThreadOptions,
  buildAutomationEditorCatalog,
} from "@octant/domain/automation-editor-catalog";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import type { AgentProfile } from "@octant/contracts/agent-profile";
import type { CheckoutThreadBootstrap } from "@octant/contracts/checkout-threads";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { CheckoutProviderChoice } from "../checkout/checkoutThreadCreate";
import type { ServerCheckoutProject, ServerFolderProject } from "../projects/serverProjectEntries";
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
  codeProjectAgentsMayReplaceOwnBranch,
  codeProjectAgentsMayMerge,
  codeProjectAgentsMayUpdateIssues,
} from "@octant/domain/project-policy";
import type { ReviewActionOutcome, ReviewPageProps } from "../review/ReviewPage";
import type { TodosPageProps } from "../todos/TodosPage";
import { githubLoginsByProject } from "../home/forgeLogins";
import type { HomeLinearIssueRow } from "../home/useStartListRows";
import type { buildReviewEntries, ReviewEntry } from "../review/reviewModel";
import type { createReviewSource } from "../review/reviewSource";
import type { ConnectSharedPageTarget } from "@octant/contracts/connect-shared-host";
import { hubAdministrationOf, type OctantHostBridge } from "../shell/hostBridge";
import type { useShellController } from "../shell/useShellController";
import { WorkspaceRailLayers, type WorkspaceRailLayersProps } from "../shell/WorkspaceRailLayers";
import type { useFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { codeBoardCoordinators, coordinatorTitleByWorker } from "../checkout/codeBoardCoordinators";
import { workerListingFor } from "../checkout/coordinatorWorkerListing";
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
  readonly folderlessProviderChoices: ReadonlyArray<CheckoutProviderChoice>;
  readonly workProviderChoices: ReadonlyArray<CheckoutProviderChoice>;
  readonly codeProviderChoices: ReadonlyArray<CheckoutProviderChoice>;
  readonly defaultModels?: AutomationEditorCatalog["defaultModels"];
  readonly checkoutThreadBootstrap?: CheckoutThreadBootstrap;
  readonly serverCheckoutProjects: ReadonlyArray<ServerCheckoutProject>;
  readonly serverFolderProjects: ReadonlyArray<ServerFolderProject>;
  readonly folderlessThreadNavigationRows: ReadonlyArray<ThreadNavigationItem>;
}

export interface ReaderPagesContainerProps {
  readonly actions: Pick<
    ShellActions,
    | "aimDraftAtThisComputer"
    | "closeWorkspaceReaders"
    | "completeFolderlessThread"
    | "completeCheckoutThread"
    | "createFolderlessThread"
    | "markFolderlessThreadRead"
    | "markCheckoutThreadRead"
    | "markFolderThreadRead"
    | "openArchivedThread"
    | "restoreArchivedThread"
    | "setProjectArchived"
    | "openCanvas"
    | "openThread"
    | "startArtifact"
    | "openDraftInActiveProject"
    | "openDraftThread"
    | "openInbox"
    | "openLinkedProjectPullRequestThread"
    | "openProjectPullRequestThread"
    | "openProject"
    | "openProjectCreate"
    | "openProjects"
    | "openSelectedProject"
    | "openSettings"
    | "openSubagentRequest"
    | "openThreadBoard"
    | "resetNewTaskDraft"
    | "selectThread"
    | "startNewThread"
    | "selectProjectPullRequest"
    | "selectProjectPullRequestIdentity"
    | "sendBackFolderlessTurn"
    | "sendBackCheckoutTurn"
    | "sendPullRequestLineNotes"
    | "setAgentsCenterOpen"
    | "setArtifactLibraryOpen"
    | "setAutomationCenterOpen"
    | "setThreadBoardOpen"
    | "setCodePullRequestBackgroundRefresh"
    | "setCodeAgentMerge"
    | "setCodeAgentPullRequestComments"
    | "setCodeAgentDefaultBranchPush"
    | "setCodeAgentOwnBranchReplace"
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
    | "snoozeFolderlessThread"
    | "loadPendingChecks"
    | "snoozeCheckoutThread"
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
  readonly boundCheckoutProjectId: ShellController["boundCheckoutProjectId"];
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  /** The clients the Inbox answers a host-held ask through, kept by identity. */
  readonly needsYouAskClients: WaitingAskAnswerClients;
  readonly threadBoardOpen: boolean;
  /** Off when the Board plugin is switched off. */
  readonly threadBoardAvailable: boolean;
  readonly boardProjects: WorkspaceRailLayersProps["boardProjects"];
  readonly checkoutThreadNavigationRows: CheckoutThreadController["navigation"];
  readonly boardCheckouts?: CheckoutThreadBootstrap["checkouts"] | undefined;
  /** The Show workers choice, so the board lists workers only where it was asked to. */
  readonly codeWorkerListingSettings?: Parameters<typeof workerListingFor>[0];
  readonly codePullRequestsOpen: boolean;
  readonly checkoutProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly checkoutThreads: ReadonlyArray<ThreadWithCheckout> | undefined;
  /** The Chat sidebar's rows, so the Projects page counts a memory Project's threads too. */
  readonly folderlessThreadRows?: ReadonlyArray<ThreadNavigationItem>;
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
  /** Present while Notebook is open. */
  readonly todosPage?: TodosPageProps;
  readonly isNarrow: boolean;
  /** The computers this window is paired with, for the Agents page's active work. */
  readonly computerSnapshots: ActiveWorkHostsInput["snapshots"];
  /** What the Inbox lists as waiting, so the Agents page files a thread as it does. */
  readonly activeWorkInbox: ActiveWorkWaiting;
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
  readonly folderThreadNavigationRows: ReturnType<typeof useFolderThreadNavigation>["navigation"];
  readonly folderProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly folderThreads: ReadonlyArray<ThreadWithFolderGrant> | undefined;
  readonly workspace: NonNullable<ShellController["workspace"]>;
}

function automationModelChoice(choice: CheckoutProviderChoice) {
  return {
    providerInstanceId: String(choice.instanceId),
    modelId: String(choice.modelId),
    label: choice.label,
  };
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
  mode: FolderBoundRoute = THREAD_ROUTE.checkout,
): void {
  void afterDraftKept(actions.resetNewTaskDraft(mode), () => {
    actions.closeWorkspaceReaders();
    actions.setDraftError(undefined, mode);
    actions.setDraftPendingMessage(undefined, mode);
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
  const connectHub = useMemo(
    () =>
      props.hostBridge?.managedInOctant === true
        ? undefined
        : hubAdministrationOf(props.hostBridge),
    [props.hostBridge],
  );
  const [openedSharedTarget, setOpenedSharedTarget] = useState<ConnectSharedPageTarget>();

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
    boundCheckoutProjectId,
    threadBoardOpen,
    boardProjects,
    checkoutThreadNavigationRows,
    codeWorkerListingSettings,
    codePullRequestsOpen,
    checkoutProviderGroups,
    checkoutThreads,
    folderlessThreadRows,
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
    folderThreadNavigationRows,
    folderProviderGroups,
    folderThreads,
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
    folderlessThreadClient,
    checkoutThreadClient,
    pullRequestReviewClient,
    imageGenerationClient,
    pendingRequestClient,
    loadScriptedWorkflowClient,
    workRequestClient,
    folderThreadClient,
    folderTurnClient,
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
        readonly mode: FolderBoundRoute;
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
      heldProjectIds: new Set(
        allProjects.flatMap((project) =>
          windowAdmitsProject(workspace, project.type, project.id) ? [String(project.id)] : [],
        ),
      ),
      onOpenProject: (projectId: string) => {
        const project = allProjects.find((entry) => String(entry.id) === projectId);
        if (project !== undefined) void openSelectedProject(project, "conversation");
      },
    }),
    [
      actions,
      allProjects,
      hostPlatform,
      openSelectedProject,
      openSettings,
      scriptedWorkflowClient,
      workflowAgentTurnsPerRunLimit,
      workflowRunFocus,
      workflowThreadsAwaitingPerson,
      workflowsEnabled,
      workspace,
    ],
  );
  const answerClients = useMemo(
    () => ({ folderlessThreadClient, checkoutThreadClient, workRequestClient, folderTurnClient }),
    [folderlessThreadClient, checkoutThreadClient, workRequestClient, folderTurnClient],
  );

  // A worker's row names its coordinator, read from the window's thread list.
  const workerCoordinatorTitles = useMemo(
    () => coordinatorTitleByWorker(checkoutThreadNavigationRows),
    [checkoutThreadNavigationRows],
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
          THREAD_ROUTE.text,
          ...automationCatalogSource.folderlessProviderChoices.map(
            (choice) => `${String(choice.instanceId)}:${String(choice.modelId)}:${choice.label}`,
          ),
          THREAD_ROUTE.folder,
          ...automationCatalogSource.workProviderChoices.map(
            (choice) => `${String(choice.instanceId)}:${String(choice.modelId)}:${choice.label}`,
          ),
          THREAD_ROUTE.checkout,
          ...automationCatalogSource.codeProviderChoices.map(
            (choice) => `${String(choice.instanceId)}:${String(choice.modelId)}:${choice.label}`,
          ),
          "harness",
          ...[...checkoutProviderGroups, ...folderProviderGroups]
            .filter((group) => group.runtime === "octant-harness")
            .map((group) => String(group.instance.id)),
        ].join("\0");
  const automationCatalogCheckoutThreadBootstrapKey =
    !automationCenterVisible || automationCatalogSource?.checkoutThreadBootstrap === undefined
      ? ""
      : [
          String(automationCatalogSource.checkoutThreadBootstrap.settings.version),
          ...automationCatalogSource.checkoutThreadBootstrap.threads.map(
            (thread) =>
              `${String(thread.id)}:${String(thread.projectId)}:${String(thread.checkoutId)}:${String(thread.bindingRevisionId)}:${String(thread.repositoryId)}`,
          ),
          ...automationCatalogSource.checkoutThreadBootstrap.checkouts.map((checkout) => {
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
        [THREAD_ROUTE.text]:
          automationCatalogSource.folderlessProviderChoices.map(automationModelChoice),
        [THREAD_ROUTE.folder]:
          automationCatalogSource.workProviderChoices.map(automationModelChoice),
        [THREAD_ROUTE.checkout]:
          automationCatalogSource.codeProviderChoices.map(automationModelChoice),
      },
      ...(automationCatalogSource.checkoutThreadBootstrap === undefined
        ? {}
        : { checkoutThreadBootstrap: automationCatalogSource.checkoutThreadBootstrap }),
      serverProjects: {
        code: automationCatalogSource.serverCheckoutProjects,
        work: automationCatalogSource.serverFolderProjects,
      },
      serverProviderChoicesByMode: automationServerProviderChoices(
        [...checkoutProviderGroups, ...folderProviderGroups],
        {
          work: automationCatalogSource.workProviderChoices,
          code: automationCatalogSource.codeProviderChoices,
        },
      ),
    });
  }, [
    automationCenterVisible,
    automationCatalogCheckoutThreadBootstrapKey,
    automationCatalogProfileKey,
    automationCatalogProjectKey,
    automationCatalogProviderKey,
    automationCatalogSource?.serverCheckoutProjects,
    automationCatalogSource?.serverFolderProjects,
    automationCatalogSource?.localHostDisplayName,
    automationCatalogSource?.actorId,
  ]);
  const automationThreadChoices =
    !automationCenterVisible || automationCatalogSource === undefined
      ? undefined
      : automationThreadOptions({
          [THREAD_ROUTE.text]: automationCatalogSource.folderlessThreadNavigationRows,
          [THREAD_ROUTE.folder]: folderThreadNavigationRows,
          [THREAD_ROUTE.checkout]: checkoutThreadNavigationRows,
        });
  const automationThreadChoicesKey =
    automationThreadChoices === undefined
      ? ""
      : automationThreadChoices
          .map((thread) => `${thread.mode}:${thread.threadId}:${thread.projectId}:${thread.title}`)
          .join("\0");
  const automationCoordinatorChoices =
    !automationCenterVisible || automationCatalogSource === undefined
      ? undefined
      : automationCoordinatorOptions({
          hostId: String(LOCAL_HOST_ID),
          threads: checkoutThreadNavigationRows,
          accessibleProjectIds: new Set(
            allProjects.flatMap((project) =>
              project.type === THREAD_ROUTE.checkout &&
              project.lifecycle === "active" &&
              availabilityByProject.get(project.id)?.status !== "unavailable" &&
              windowAdmitsProject(workspace, THREAD_ROUTE.checkout, project.id)
                ? [String(project.id)]
                : [],
            ),
          ),
          projectNames,
          projectConversationIds: new Set(
            (automationCatalogSource.checkoutThreadBootstrap?.projectConversationIds ?? []).map(
              String,
            ),
          ),
        });
  const automationCoordinatorChoicesKey =
    automationCoordinatorChoices === undefined
      ? ""
      : automationCoordinatorChoices
          .map(
            (coordinator) =>
              `${coordinator.hostId}:${coordinator.projectId}:${coordinator.projectName}:${coordinator.threadId}:${coordinator.title}`,
          )
          .join("\0");
  const automationEditorCatalog = useMemo(
    () =>
      automationEditorCatalogBase === undefined || automationThreadChoices === undefined
        ? undefined
        : {
            ...automationEditorCatalogBase,
            threads: automationThreadChoices,
            ...(automationCatalogSource?.defaultModels === undefined
              ? {}
              : { defaultModels: automationCatalogSource.defaultModels }),
            ...(automationCoordinatorChoices === undefined
              ? {}
              : { coordinators: automationCoordinatorChoices }),
          },
    [
      automationEditorCatalogBase,
      automationThreadChoicesKey,
      automationCoordinatorChoicesKey,
      automationCatalogSource?.defaultModels,
    ],
  );
  const { activeWorkInbox, onOpenPairedComputerThread } = props;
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
    () => listedThreadSettle(actions, checkoutThreadNavigationRows, folderThreadNavigationRows),
    [actions, checkoutThreadNavigationRows, folderThreadNavigationRows],
  );
  const activeWork = useMemo<ActiveWorkViewProps>(
    () => ({
      hosts: activeWorkHosts,
      inbox: activeWorkInbox,
      settleListed,
      canOpen: canOpenActiveWork,
      onOpen: (host, row) => {
        actions.setAgentsCenterOpen(false);
        openActiveWork(
          {
            selectThread: actions.selectThread,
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
    [actions, activeWorkHosts, activeWorkInbox, onOpenPairedComputerThread, settleListed],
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
              actions.selectThread(ask.mode, ask.threadId);
            },
            coordinatorTitles: workerCoordinatorTitles,
            feedRevision: navigationRevision,
            modes: DECISION_MODES,
            now,
            onOpenThread: (request) => {
              actions.setInboxOpen(false);
              if ("kind" in request && isChildPendingRequest(request))
                actions.openSubagentRequest(request);
              else actions.selectThread(request.mode, String(request.threadId));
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
  // notice. Each mode keeps its own command, so a text thread never reaches a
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
                boundCheckoutProjectId === undefined ? undefined : String(boundCheckoutProjectId),
              onOpenProject: (entry: ReviewEntry) => {
                const project = allProjects.find(
                  (candidate) => String(candidate.id) === entry.projectId,
                );
                if (project === undefined || project.lifecycle !== "active") return;
                // Binds the window without closing the page, so the person stays in review.
                void actions.openProject(project.id, THREAD_ROUTE.checkout, project.name);
              },
            },
            onOpen: (entry: ReviewEntry) => {
              actions.selectThread(entry.mode, entry.threadId);
            },
            onComplete: (entry: ReviewEntry): Promise<ReviewActionOutcome> => {
              if (entry.mode === THREAD_ROUTE.checkout) {
                return actions.completeCheckoutThread(decodeThreadId(entry.threadId));
              }
              if (entry.mode === THREAD_ROUTE.text) {
                return actions.completeFolderlessThread(decodeThreadId(entry.threadId));
              }
              return actions.tryWorkRestCommand(entry.threadId, (expectedVersion) => ({
                kind: THREAD_COMMAND.folder.complete,
                threadId: decodeThreadId(entry.threadId),
                expectedVersion,
              }));
            },
            loadPendingChecks: actions.loadPendingChecks,
            onSnooze: (
              entry: ReviewEntry,
              until: string | CodeCheckChoice,
            ): Promise<ReviewActionOutcome> => {
              if (entry.mode === THREAD_ROUTE.checkout) {
                const id = decodeThreadId(entry.threadId);
                return typeof until === "string"
                  ? entry.codeVersion === undefined
                    ? actions.snoozeCheckoutThread(id, until)
                    : actions.snoozeCheckoutThread(id, until, entry.codeVersion)
                  : actions.snoozeCheckoutThread(
                      id,
                      until.target,
                      entry.codeVersion ?? until.expectedVersion,
                    );
              }
              if (typeof until !== "string")
                return Promise.resolve({
                  status: "refused",
                  message: "Link a thread to wait for checks.",
                });
              if (entry.mode === THREAD_ROUTE.text) {
                return actions.snoozeFolderlessThread(decodeThreadId(entry.threadId), until);
              }
              return actions.tryWorkRestCommand(entry.threadId, (expectedVersion) => ({
                kind: THREAD_COMMAND.folder.snooze,
                threadId: decodeThreadId(entry.threadId),
                expectedVersion,
                until: decodeUtcTimestamp(until),
              }));
            },
            onSendBack: (entry: ReviewEntry, prompt: string): Promise<ReviewActionOutcome> => {
              if (entry.mode === THREAD_ROUTE.checkout) {
                return actions.sendBackCheckoutTurn(decodeThreadId(entry.threadId), prompt);
              }
              if (entry.mode === THREAD_ROUTE.text) {
                return actions.sendBackFolderlessTurn(decodeThreadId(entry.threadId), prompt);
              }
              return Promise.resolve({
                status: "refused",
                message: "Open this thread to send a follow-up from its composer.",
              });
            },
            onMarkSeen: (entry: ReviewEntry) => {
              if (entry.mode === THREAD_ROUTE.checkout)
                actions.markCheckoutThreadRead(decodeThreadId(entry.threadId));
              else if (entry.mode === THREAD_ROUTE.text) {
                actions.markFolderlessThreadRead(decodeThreadId(entry.threadId));
              } else actions.markFolderThreadRead(entry.threadId);
            },
          }
        : undefined,
    [
      actions,
      allProjects,
      boundCheckoutProjectId,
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
    activeProject !== undefined && activeProject.type !== THREAD_ROUTE.text
      ? activeProject.linearTarget
      : undefined;

  const workByProject = useMemo(
    () =>
      projectWork({
        modeThreads: [...(folderThreads ?? []), ...(checkoutThreads ?? [])],
        navigationRows: [...folderThreadNavigationRows, ...checkoutThreadNavigationRows],
        textThreadRows: folderlessThreadRows ?? [],
      }),
    [
      folderlessThreadRows,
      checkoutThreadNavigationRows,
      checkoutThreads,
      folderThreadNavigationRows,
      folderThreads,
    ],
  );

  // The Archive page's own reads follow what leaves or joins these lists. Read
  // only while it is open: every other page would pay for the join.
  const archiveRevision = useMemo(
    () =>
      archiveOpen
        ? [
            ...(folderlessThreadRows ?? []),
            ...folderThreadNavigationRows,
            ...checkoutThreadNavigationRows,
          ]
            .map((thread) => String(thread.threadId))
            .sort()
            .join(" ")
        : "",
    [archiveOpen, folderlessThreadRows, folderThreadNavigationRows, checkoutThreadNavigationRows],
  );
  const archiveFolderlessReader = useMemo(
    () => archiveReaderOf(folderlessThreadClient),
    [folderlessThreadClient],
  );
  const archiveCodeReader = useMemo(
    () => archiveReaderOf(checkoutThreadClient),
    [checkoutThreadClient],
  );
  const archiveWorkReader = useMemo(
    () => archiveReaderOf(folderThreadClient),
    [folderThreadClient],
  );
  const githubProjectLogins = useMemo(() => githubLoginsByProject(allProjects), [allProjects]);
  const archiveProjects = useMemo(
    () =>
      listedProjects(allProjects).map((project) => ({
        id: String(project.id),
        name: project.name,
      })),
    [allProjects],
  );
  const archivedProjects = useMemo(
    () =>
      listedProjects(allProjects)
        .filter((project) => project.lifecycle === "archived")
        .map((project) => ({ id: String(project.id), name: project.name })),
    [allProjects],
  );

  // The pull-request destination reads a pull request beside its list. It is
  // the dock review's loader and commands on a query the page itself holds, so
  // nothing here widens what a pull request lets the person do.
  const homeCodeProjects = useMemo(
    () =>
      allProjects.filter(
        (
          project,
        ): project is Extract<typeof project, { readonly type: typeof THREAD_ROUTE.checkout }> =>
          project.type === THREAD_ROUTE.checkout &&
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
        checkoutProjects: homeCodeProjects,
        onOpenThread: (target) => {
          const thread = checkoutThreads?.find(
            (candidate) => String(candidate.id) === String(target.threadId),
          );
          // Home covers the workspace, and the thread opened under it
          // was never seen: the click seemed to do nothing.
          actions.closeWorkspaceReaders();
          void actions.openThread(THREAD_ROUTE.checkout, {
            id: target.threadId,
            title: thread?.title ?? "Thread",
            projectId: target.projectId,
          });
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
    checkoutThreads,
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

  const renderProjectPullRequestDetail = (
    row: CodeProjectPullRequestRow,
    onRead: (read: CodeProjectPullRequestDetailView) => void,
  ) => {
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
        load={(next) => checkoutThreadClient.queryProjectPullRequestDetail(next)}
        onMerge={(method, headSha) =>
          checkoutThreadClient.mergeProjectPullRequest === undefined || headSha === ""
            ? Promise.resolve({ status: "unavailable", reason: "unavailable" } as const)
            : checkoutThreadClient.mergeProjectPullRequest({
                ...query,
                method,
                headSha,
                confirmed: true,
              })
        }
        onOpenReviewThread={actions.openProjectPullRequestThread}
        onOpenLinkedThread={(thread) =>
          actions.openLinkedProjectPullRequestThread(thread, row.projectId)
        }
        onSendLineNotes={actions.sendPullRequestLineNotes}
        query={query}
        refresh={async (command) => {
          const read = await checkoutThreadClient.refreshProjectPullRequestDetail(command);
          onRead(read);
          return read;
        }}
        unlisted={row.state === "unknown"}
        updatedAt={row.updatedAt}
        loadPullRequests={(next) => checkoutThreadClient.queryProjectPullRequests(next)}
        {...(checkoutThreadClient.mergeProjectPullRequestStack === undefined
          ? {}
          : {
              mergeStack:
                checkoutThreadClient.mergeProjectPullRequestStack.bind(checkoutThreadClient),
            })}
        {...(checkoutThreadClient.rebaseProjectPullRequestStack === undefined
          ? {}
          : {
              rebaseStack:
                checkoutThreadClient.rebaseProjectPullRequestStack.bind(checkoutThreadClient),
            })}
        {...(checkoutThreadClient.queryProjectPullRequestSwitches === undefined
          ? {}
          : {
              loadSwitches:
                checkoutThreadClient.queryProjectPullRequestSwitches.bind(checkoutThreadClient),
            })}
        {...(checkoutThreadClient.readProjectPullRequestActionContext === undefined ||
        checkoutThreadClient.actOnProjectPullRequest === undefined
          ? {}
          : {
              loadActionContext:
                checkoutThreadClient.readProjectPullRequestActionContext.bind(checkoutThreadClient),
              act: checkoutThreadClient.actOnProjectPullRequest.bind(checkoutThreadClient),
              draftDescription: pullRequestDescriptionDraft(checkoutThreadClient),
            })}
        {...(checkoutThreadClient.setProjectPullRequestMergeWhenReady === undefined
          ? {}
          : {
              setMergeWhenReady:
                checkoutThreadClient.setProjectPullRequestMergeWhenReady.bind(checkoutThreadClient),
            })}
        {...(checkoutThreadClient.setProjectPullRequestAutoFix === undefined
          ? {}
          : {
              setAutoFix:
                checkoutThreadClient.setProjectPullRequestAutoFix.bind(checkoutThreadClient),
            })}
        pullRequestReviewClient={pullRequestReviewClient}
      />
    );
  };

  useEffect(() => {
    if (!artifactLibraryOpen) setOpenedSharedTarget(undefined);
  }, [artifactLibraryOpen]);
  const activeSharedTarget = artifactLibraryOpen ? openedSharedTarget : undefined;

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
                    openProjectCreate(THREAD_ROUTE.checkout, { source: "github", bulk: true }),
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
          void actions.openThread(signal.source, {
            id: decodeThreadId(signal.threadId),
            title: signal.title,
            projectId: inboxThreadProjectId(signal),
          });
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
        checkoutThreadClient={checkoutThreadClient}
        {...(settings.folderThreadsEnabled
          ? {
              folderBoard: {
                loadBoard: (query: WorkBoardQuery) => folderThreadClient.queryBoard(query),
                unreadThreadIds: new Set(
                  folderThreadNavigationRows
                    .filter((thread) => thread.unread === true)
                    .map((thread) => String(thread.threadId)),
                ),
              },
            }
          : {})}
        boardProjects={boardProjects}
        boardConflicts={
          threadBoardOpen &&
          activeProject?.type === THREAD_ROUTE.checkout &&
          activeProject.lifecycle === "active" &&
          checkoutThreadClient.branchConflicts
            ? {
                projectId: activeProject.id,
                read: checkoutThreadClient.branchConflicts,
                revision: String(activeProject.version),
                current: {
                  navigation: checkoutThreadNavigationRows,
                  threads: checkoutThreads ?? [],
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
                project.type === THREAD_ROUTE.checkout &&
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
                  project.type === THREAD_ROUTE.checkout &&
                  project.agentDefaultBranchPush === "enabled",
              ),
            setEnabled: (projectId, enabled) =>
              actions.setCodeAgentDefaultBranchPush(projectId, enabled ? "enabled" : "disabled"),
          },
          ownBranchReplace: {
            enabledFor: (projectId) =>
              projects.some(
                (project) =>
                  String(project.id) === String(projectId) &&
                  codeProjectAgentsMayReplaceOwnBranch(project),
              ),
            setEnabled: (projectId, enabled) =>
              actions.setCodeAgentOwnBranchReplace(projectId, enabled ? "enabled" : "disabled"),
          },
          keepLinkedIssuesCurrent: {
            enabledFor: (projectId) =>
              projects.some(
                (project) =>
                  String(project.id) === String(projectId) &&
                  project.type === THREAD_ROUTE.checkout &&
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
          checkoutThreadNavigationRows,
          (projectId) => workerListingFor(codeWorkerListingSettings, projectId).board,
        )}
        unreadThreadIds={
          new Set(
            checkoutThreadNavigationRows
              .filter((thread) => thread.unread === true)
              .map((thread) => String(thread.threadId)),
          )
        }
        providerLabels={
          new Map(
            [...folderProviderGroups, ...checkoutProviderGroups].map((group) => [
              String(group.instance.id),
              group.instance.displayName,
            ]),
          )
        }
        boardPendingRequests={{
          answerClients: {
            folderlessThreadClient,
            checkoutThreadClient,
            workRequestClient,
            folderTurnClient,
          },
          feedRevision: navigationRevision,
          now,
          onOpenSubagent: actions.openSubagentRequest,
          pendingRequestClient,
          settings,
          workspace,
        }}
        providerKinds={
          new Map(
            [...folderProviderGroups, ...checkoutProviderGroups].map((group) => [
              String(group.instance.id),
              String(group.instance.driverKind),
            ]),
          )
        }
        onOpenCodeBoardThread={(target) => {
          const thread = checkoutThreads?.find(
            (candidate) => String(candidate.id) === String(target.threadId),
          );
          actions.setThreadBoardOpen(false);
          actions.setCodePullRequestsOpen(false);
          actions.setGithubIssuesOpen(false);
          void actions.openThread(THREAD_ROUTE.checkout, {
            id: target.threadId,
            title: thread?.title ?? "Thread",
            projectId: target.projectId,
          });
        }}
        onOpenFolderBoardThread={(target) => {
          const thread = folderThreads?.find(
            (candidate) => String(candidate.id) === String(target.threadId),
          );
          actions.setThreadBoardOpen(false);
          void actions.openThread(THREAD_ROUTE.folder, {
            id: target.threadId,
            title: thread?.title ?? "Thread",
            projectId: target.projectId,
          });
        }}
        archiveOpen={archiveOpen}
        {...(archiveFolderlessReader === undefined
          ? {}
          : { archiveFolderlessThreadClient: archiveFolderlessReader })}
        {...(archiveCodeReader === undefined
          ? {}
          : { archiveCheckoutThreadClient: archiveCodeReader })}
        {...(archiveWorkReader === undefined
          ? {}
          : { archiveFolderThreadClient: archiveWorkReader })}
        archiveProjects={archiveProjects}
        archiveRevision={archiveRevision}
        archivedProjects={archivedProjects}
        onRestoreArchivedProject={(id) => actions.setProjectArchived(decodeProjectId(id), false)}
        onOpenArchivedThread={actions.openArchivedThread}
        onRestoreArchivedThread={actions.restoreArchivedThread}
        artifactLibraryOpen={artifactLibraryOpen}
        {...(connectHub === undefined ? {} : { connectHub })}
        {...(activeSharedTarget === undefined ? {} : { openedSharedTarget: activeSharedTarget })}
        onOpenShared={(target) => {
          setOpenedSharedTarget(target);
        }}
        onCloseShared={() => {
          setOpenedSharedTarget(undefined);
        }}
        onOpenCopiedShared={(copied) => {
          setOpenedSharedTarget(undefined);
          actions.setArtifactLibraryOpen(false);
          void actions.openCanvas({
            mode: THREAD_ROUTE.text,
            title: copied.title,
            canvasId: copied.canvasId,
            projectId: null,
          });
        }}
        onOpenConnectSettings={() => {
          setOpenedSharedTarget(undefined);
          void actions.openSettings({ section: "octant-connect", setting: "connect-address" });
        }}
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
          actions.createFolderlessThread();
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
          void actions.openThread(target.mode, {
            id: decodeThreadId(target.threadId),
            title: target.title,
          });
        }}
        agentsCenterVisible={agentsCenterVisible}
        agentRunClient={agentRunClient}
        agentMessageClient={agentMessageClient}
        projectNames={projectNames}
        activeWork={activeWork}
        onOpenAgentsThread={(target) => {
          actions.setAgentsCenterOpen(false);
          const id =
            target.mode === THREAD_ROUTE.checkout
              ? (target.childThreadId ?? target.threadId)
              : target.threadId;
          void actions.openThread(target.mode, { id: decodeThreadId(id), title: target.title });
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
const DECISION_MODES: ReadonlyArray<ThreadRoute> = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
];
