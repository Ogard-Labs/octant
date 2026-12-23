import type { WhatsNewController } from "../settings/useWhatsNewAfterUpdate";
import { couldNot, LazyPartBoundary } from "../shell/windowNotice";
import { computerGroupId } from "../shell/sidebarFolds";
import type { ContextHealth } from "@octant/contracts/context";
import type { OctantMode } from "@octant/contracts/modes";
import { decodeProjectId, type ProjectId } from "@octant/contracts/projects";
import { decodeChatThreadId, type ChatThreadId } from "@octant/contracts/chat";
import { decodeCodeThreadId, type CodeThreadId } from "@octant/contracts/code";
import { decodeWorkThreadId } from "@octant/contracts";
import { decodePersonMemoryCommand } from "@octant/contracts/person-memory";
import {
  isEnvironmentSelected,
  type EnvironmentSelection,
} from "@octant/client-runtime/environment-selection";
import { enabledModes } from "@octant/domain/mode-policy";
import type { PersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  ChatController,
  ChatThreadRestOutcome,
  createChatReadCursorStore,
} from "../chat/useChatController";
import { deliverComposerThreadDrop } from "../chat/composerThreadDrop";
import { projectViewEnvironmentOptionsFromHosts } from "../code/codeProjectViewModel";
import type { CodeControllerStatus, CodeReadCursorStore } from "../code/useCodeController";
import {
  codeThreadCoordinatorActions,
  RESTART_ACT,
  WAKE_ACT,
} from "./codeThreadCoordinatorActions";
import { AUTO_SETTLE_ACT, threadRestRowActions } from "./threadRestRowActions";
import { sidebarThreadKey } from "../projects/projectThreadGrouping";
import { sidebarProjects, sidebarSearchRows, sidebarThreads } from "./sidebarThreads";
import {
  resolveSidebarRowLayouts,
  sidebarRowLayoutHasField,
  sidebarRowPropertiesFromLayouts,
} from "@octant/domain";
import {
  SidebarRowLayoutContext,
  SidebarRowPropertiesContext,
} from "../shell/sidebarRowProperties";
import {
  ProjectSidebarSection,
  type ThreadFoldersSidebarBinding,
} from "../projects/ProjectSidebarSection";
import { ProjectThreadStatus, type ProjectThreadSource } from "../projects/ProjectThreadList";
import { isScratchProject } from "../projects/scratchProject";
import { useServerCodeProjects } from "../projects/serverProjectEntries";
import type { FederatedReadItem } from "@octant/client-runtime/host-federation-merged-reads";
import type { PairedComputerThreadPayload } from "@octant/client-runtime/paired-computer-reads";
import type { ThreadRowActions } from "../projects/ThreadRowMenu";
import type { useProjectController } from "../projects/useProjectController";
import { resolveSidebarDestinationContributions } from "../shell/contributionRegistry";
import { describeChord } from "@octant/domain";
import { isApplePlatform } from "../platform";
import { useFirstPartyPluginsEffective } from "../shell/firstPartyPluginsEffective";
import type { OctantHostBridge } from "../shell/hostBridge";
import { threadRowActivity, type SidebarNavigationDescriptorId } from "../shell/navigationModel";
import { threadRowState } from "../projects/threadRowState";
import {
  useSidebarSearchListing,
  type SidebarThreadSearchModel,
} from "../shell/SidebarThreadSearch";
import { openExternalUrl } from "../shell/openExternalUrl";
import {
  loadPluginSidebarDestinationAction,
  type SidebarDestinationActionContext,
} from "../shell/pluginSidebarDestinationRegistry";
import { ShellSidebar, type ShellSidebarProps } from "../shell/ShellSidebar";
import { resolveRailPins } from "../shell/SidebarRail";
import { useRailPinSetter } from "../shell/useRailPinSetter";
import { githubPullRequestUrl, projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import {
  prepareThreadSnapshot,
  exportThreadBundle,
  type resolveThreadExportClient,
} from "../thread/threadExport";
import { ThreadVideoArchiveConfirmation } from "../thread/ThreadVideoArchiveConfirmation";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { SHARE_AS_LINK_LEAD } from "../chat/shareAsLink";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import { threadHandOffMessage, type resolveThreadHandOffClient } from "../thread/threadHandOff";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import type { useWorkThreadNavigation } from "../work/useWorkThreadNavigation";
import type { ShellActions, ThreadMoveRequest } from "./shellActions";
import type { ShellNavigationModel } from "./shellNavigationModel";

const NO_TRACE_ACT = "leave the thread out of memory";

// The steps and their stylesheet load with the question, not with the window.
const ShareAsLinkSteps = lazy(() =>
  import("../chat/ShareAsLinkSteps").then(({ ShareAsLinkSteps }) => ({
    default: ShareAsLinkSteps,
  })),
);
// Hand off's dialog loads when a row asks for it, not with the window.
const ThreadHandOffDialog = lazy(() =>
  import("../thread/ThreadHandOffDialog").then(({ ThreadHandOffDialog }) => ({
    default: ThreadHandOffDialog,
  })),
);
// The groups on other computers load where there is one to show.
const ServerProjectsSidebarGroup = lazy(() =>
  import("../projects/ServerProjectsSidebarGroup").then((module) => ({
    default: module.ServerProjectsSidebarGroup,
  })),
);
const PairedComputersSidebarGroup = lazy(() =>
  import("../projects/PairedComputersSidebarGroup").then((module) => ({
    default: module.PairedComputersSidebarGroup,
  })),
);

type ProjectController = ReturnType<typeof useProjectController>;

export interface SidebarContainerProps {
  /** New thread's kept drafts, for the sidebar to list. */
  readonly drafts?: ReactNode;
  /** False when the Zen plugin is off: the profile menu offers no Zen row. */
  readonly zenEnabled: boolean;
  readonly actions: Pick<
    ShellActions,
    | "archiveChatThread"
    | "archiveCodeThread"
    | "restoreChatThread"
    | "restoreCodeThread"
    | "closeWorkspaceReaders"
    | "completeChatThread"
    | "completeCodeFollowUp"
    | "completeCodeThread"
    | "editCodeThreadCoordinatorBounds"
    | "enterZen"
    | "setCoordinatorFilter"
    | "startNewCoordinator"
    | "markChatThreadRead"
    | "markCodeFollowUp"
    | "markCodeThreadDone"
    | "markCodeThreadRead"
    | "markWorkThreadRead"
    | "markWorkThreadUnread"
    | "moveProject"
    | "openCanvas"
    | "noteHandedOffDocument"
    | "openAgentsCenter"
    | "openArchive"
    | "openArtifactLibrary"
    | "openAutomationCenter"
    | "openCoordinatorDraftInProject"
    | "startNewThread"
    | "openDraftInProject"
    | "openGithubIssues"
    | "openHome"
    | "openImageLibrary"
    | "openInbox"
    | "openLinearIssues"
    | "openNavigator"
    | "openProjectContextHealth"
    | "openProjectCreate"
    | "openProjects"
    | "openPullRequests"
    | "openSelectedProject"
    | "openSearchResult"
    | "openSettings"
    | "openThreadBoard"
    | "openTodos"
    | "pinChatThreadInPane"
    | "pinCodeThreadInPane"
    | "pinWorkThreadInPane"
    | "renameCodeThread"
    | "reopenChatThread"
    | "reopenCodeThread"
    | "requestMoveToProject"
    | "requestPromoteScratchProject"
    | "retryChat"
    | "retryCode"
    | "retryProjects"
    | "retryWork"
    | "runWorkRestCommand"
    | "searchEveryThread"
    | "searchThreads"
    | "selectChatThread"
    | "selectCodeThread"
    | "selectProjectPullRequestIdentity"
    | "selectWorkThread"
    | "setChatThreadAutoSettle"
    | "setCodeThreadAutoSettle"
    | "setChatThreadRestartContinuation"
    | "setCodeThreadCoordinator"
    | "setCodeThreadCoordinatorWake"
    | "setCodeThreadMessageWake"
    | "setCodeThreadRestartContinuation"
    | "setProjectArchived"
    | "setProjectColor"
    | "setCodeThreadPin"
    | "setChatThreadPin"
    | "setWindowNotice"
    | "snoozeChatThread"
    | "snoozeCodeThread"
    | "threadRestRow"
    | "tryWorkRestCommand"
    | "updateSettings"
    | "wakeChatThread"
    | "wakeCodeThread"
  >;
  readonly activeChatThreadId?: ChatThreadId;
  readonly activeCodeThreadId?: CodeThreadId;
  readonly activeMode: OctantMode;
  readonly coordinatorFilter: boolean;
  readonly activeProjectId?: ProjectId;
  readonly activeSidebarDestination?: SidebarNavigationDescriptorId;
  /** Whether Home's page is open over the workspace. */
  readonly homeActive: boolean;
  /** Whether any page is open over the workspace, so the rail marks the page and no Project. */
  readonly pageOpen: boolean;
  /** Whether the Archive, opened from the account menu, is open. */
  readonly archiveActive?: boolean;
  readonly activeWorkThreadId?: string;
  readonly allProjects: ProjectController["allProjects"];
  readonly availabilityByProject: ProjectController["availabilityByProject"];
  readonly chatErrorMessage?: string;
  readonly chatProjectThreadListRequest?: {
    readonly projectId: ProjectId;
    readonly sequence: number;
  };
  readonly chatReadCursorStore: ReturnType<typeof createChatReadCursorStore>;
  readonly chatStatus: ChatController["status"];
  readonly codeReadCursorStore: CodeReadCursorStore;
  readonly codeStatus: CodeControllerStatus;
  readonly codeErrorMessage?: string | undefined;
  readonly workErrorMessage?: string | undefined;
  readonly contextHealthByProject: ReadonlyMap<ProjectId, ContextHealth>;
  readonly environmentSelection: EnvironmentSelection;
  /** Code threads on the person's other computers, each opened there. */
  readonly pairedComputerThreads?: ReadonlyArray<FederatedReadItem<PairedComputerThreadPayload>>;
  readonly onOpenPairedComputerThread?: (hostId: string, threadId: string) => void;
  readonly federatedHostStates: NonNullable<ShellSidebarProps["environments"]>["hostStates"];
  readonly githubIssuesReadAvailable: boolean;
  readonly hostBridge?: OctantHostBridge;
  readonly hosts: Parameters<typeof projectViewEnvironmentOptionsFromHosts>[0];
  readonly imageLibraryAvailable: boolean;
  readonly inboxCount: number;
  readonly todosCount: number;
  readonly linearIssuesRead: boolean;
  readonly navigation: ShellNavigationModel;
  readonly navigatorAvailable: boolean;
  readonly navigatorRail: NonNullable<ShellSidebarProps["navigatorRail"]>;
  readonly openSidebarThreadIds?: ReadonlyArray<string>;
  readonly projectErrorMessage?: string;
  readonly projectStatus: ProjectController["status"];
  readonly resolvedSidebarBackground: ShellSidebarProps["resolvedSidebarBackground"];
  readonly setEnvironmentSelection: (selection: EnvironmentSelection) => void;
  readonly setSidebarFilterQuery: (query: string) => void;
  readonly settings: ShellSidebarProps["settings"];
  readonly shellBackdropCoversSidebar: boolean;
  readonly sidebarBackgroundFetcher: ShellSidebarProps["backgroundFetcher"];
  readonly sidebarFilterQuery: string;
  /** Each new number puts the keyboard in the sidebar's search field. */
  readonly threadSearchFocusRequest: number;
  readonly sidebarListRequest?: {
    readonly view: "working" | "completed";
    readonly sequence: number;
  };
  readonly sidebarRail: boolean;
  readonly sidebarRailBeside: boolean;
  /** The update card at the sidebar's foot; the rail never draws it. */
  readonly whatsNew: WhatsNewController;
  readonly threadExportClient: ReturnType<typeof resolveThreadExportClient>;
  readonly threadHandOffClient: ReturnType<typeof resolveThreadHandOffClient>;
  /** Absent where this window cannot change memory, which hides Leave no trace. */
  readonly personMemoryClient?: PersonMemoryClient;
  readonly threadFolders?: ThreadFoldersSidebarBinding;
  readonly workStatus: ReturnType<typeof useWorkThreadNavigation>["status"];
  readonly workspace: ShellSidebarProps["workspace"];
}

/**
 * The left sidebar: its two-row head, destinations, the Project tree
 * with its thread rows, and the profile row. It reads the shell's navigation
 * model and primitives, never a controller, so a streaming turn that moves
 * only a transcript leaves it alone; a row's menu acts through the shell's
 * actions, which keep their identity across renders.
 */
export const SidebarContainer = memo(function SidebarContainer(props: SidebarContainerProps) {
  const [archive, setArchive] = useState<ThreadVideoArchiveDownload>();
  // A row's Share as link asks before it makes anything, as the thread's own
  // menu does: it made the private Canvas at once.
  const [sharing, setSharing] = useState<{
    readonly mode: OctantMode;
    readonly threadId: string;
  }>();
  // Hand off asks first too, in the same dialog the thread's own menu opens.
  const [handingOff, setHandingOff] = useState<{
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly inProject: boolean;
  }>();
  const firstPartyPluginsEffective = useFirstPartyPluginsEffective();
  const {
    actions,
    activeChatThreadId,
    activeCodeThreadId,
    activeMode,
    activeProjectId,
    activeSidebarDestination,
    activeWorkThreadId,
    allProjects,
    availabilityByProject,
    chatErrorMessage,
    chatProjectThreadListRequest,
    chatReadCursorStore,
    chatStatus,
    codeReadCursorStore,
    codeStatus,
    contextHealthByProject,
    environmentSelection,
    pairedComputerThreads,
    onOpenPairedComputerThread,
    federatedHostStates,
    githubIssuesReadAvailable,
    hostBridge,
    hosts,
    imageLibraryAvailable,
    inboxCount,
    todosCount,
    linearIssuesRead,
    navigation,
    navigatorAvailable,
    navigatorRail,
    openSidebarThreadIds,
    projectErrorMessage,
    projectStatus,
    resolvedSidebarBackground,
    setEnvironmentSelection,
    setSidebarFilterQuery,
    settings,
    shellBackdropCoversSidebar,
    sidebarBackgroundFetcher,
    sidebarFilterQuery,
    threadSearchFocusRequest,
    sidebarListRequest,
    sidebarRail,
    sidebarRailBeside,
    homeActive,
    whatsNew,
    threadExportClient,
    threadHandOffClient,
    personMemoryClient,
    workStatus,
    workspace,
  } = props;
  const {
    enterZen,
    openAgentsCenter,
    openArchive,
    openArtifactLibrary,
    openAutomationCenter,
    openDraftInProject,
    openImageLibrary,
    openHome,
    openInbox,
    openTodos,
    openNavigator,
    openProjectContextHealth,
    openProjectCreate,
    openProjects,
    openSelectedProject,
    openSettings,
    renameCodeThread,
    retryChat,
    retryProjects,
    searchEveryThread,
    updateSettings,
  } = actions;

  // The thread whose Move to Project choice is open. Work and Code rows ask
  // for it from their right-click menu and the Environment asks through the
  // same action; the app-level host draws the dialog so it stays mounted
  // wherever the asking surface is.
  const setMoveRequest = (request: ThreadMoveRequest | undefined) =>
    actions.requestMoveToProject(request);

  // The plugin-contributed destinations act through the same overlay and board
  // openers the first-party rows use; resolved here, where the rows are drawn.
  const pluginSidebarDestinationActions = useMemo(() => {
    const context: SidebarDestinationActionContext = {
      closeOverlays: actions.closeWorkspaceReaders,
      openThreadBoard: actions.openThreadBoard,
      openPullRequests: actions.openPullRequests,
      openGithubIssues: actions.openGithubIssues,
      openLinearIssues: actions.openLinearIssues,
    };
    const resolved: Record<string, () => void> = {};
    // Every contributed place, whichever kind of thread is in front, so the
    // rail stays as it is when a Chat or Work thread opens.
    for (const contribution of resolveSidebarDestinationContributions(
      "code",
      firstPartyPluginsEffective,
    )) {
      if (contribution.entryPoint === undefined) continue;
      if (contribution.destinationId === "linear-issues" && !linearIssuesRead) continue;
      const result = loadPluginSidebarDestinationAction(contribution.entryPoint);
      if (result.kind !== "ready") continue;
      resolved[contribution.destinationId] = () => result.action(context);
    }
    return resolved;
  }, [actions, firstPartyPluginsEffective, linearIssuesRead]);

  // What a thread row offers on right-click, per mode. Export and Hand off
  // appear only where this window resolved a client for them, the same test
  // the chat thread-actions menu applies. A rest command runs from a row,
  // which has nowhere of its own to report a refusal, so the host's answer
  // reads where thread notices already appear.
  const allProjectsRef = useRef(allProjects);
  allProjectsRef.current = allProjects;

  const rowActions = useMemo(() => {
    const exportThreadFromRow = (
      mode: OctantMode,
    ): ((threadId: string, title: string) => void) | undefined => {
      const client = threadExportClient;
      if (client === undefined) return undefined;
      return (threadId, title) => {
        actions.setWindowNotice({
          title: "Exporting thread",
          detail: `Exporting ${title}…`,
        });
        void exportThreadBundle(client, { mode, threadId, title }).then((result) => {
          if (result.kind === "archive-ready") {
            actions.setWindowNotice(undefined);
            setArchive(result);
          } else {
            actions.setWindowNotice(
              result.kind === "saved"
                ? { title: "Thread exported", detail: result.message, tone: "success" }
                : couldNot("export the thread", result.message),
            );
          }
        });
      };
    };
    const shareThreadFromRow = (mode: OctantMode): Pick<ThreadRowActions, "onShareThread"> => {
      const prepare = threadExportClient?.shareSnapshot;
      if (!prepare) return {};
      return { onShareThread: (threadId) => setSharing({ mode, threadId }) };
    };
    const handOffThreadFromRow = (
      mode: OctantMode,
    ): ((threadId: string, title: string, projectId: string | undefined) => void) | undefined => {
      if (threadHandOffClient === undefined) return undefined;
      // A Chat thread can stand outside a Project, and the dialog says so
      // before anything is written, as the thread's own menu does. A Code or
      // Work row is taken as filed; a refusal from the host reads in the dialog.
      return (threadId, _title, projectId) =>
        setHandingOff({ mode, threadId, inProject: mode !== "chat" || projectId !== undefined });
    };
    // Settle, reopen, snooze, wake, pin and Mark done are shared with the
    // command palette and with rows dragged within the sidebar.
    const rest = threadRestRowActions(actions);
    const noteChatThreadRest =
      (act: string) =>
      (outcome: ChatThreadRestOutcome): void => {
        if (outcome.status === "refused") actions.setWindowNotice(couldNot(act, outcome.message));
      };
    const leaveNoTraceFromRow = (mode: OctantMode): Pick<ThreadRowActions, "onLeaveNoTrace"> => {
      const client = personMemoryClient;
      if (client === undefined) return {};
      return {
        onLeaveNoTrace: (threadId, title) => {
          let command;
          try {
            command = decodePersonMemoryCommand({
              kind: "set-thread-leaves-no-trace",
              mode,
              threadId,
              ...(title.trim() === "" ? {} : { title: title.trim().slice(0, 200) }),
              leavesNoTrace: true,
            });
          } catch {
            return;
          }
          void client.change(command).then(
            (result) =>
              actions.setWindowNotice(
                result.kind === "person-memory"
                  ? {
                      title: "Leaves no trace",
                      detail: `${
                        title.trim() === "" ? "This thread" : `“${title.trim()}”`
                      } leaves no trace in memory.`,
                      tone: "success",
                      // Undone where it is kept, so the notice's one button goes there.
                      action: {
                        label: "Undo in Settings",
                        onSelect: () => void actions.openSettings({ section: "memory" }),
                      },
                    }
                  : couldNot(NO_TRACE_ACT, result.message),
              ),
            () => actions.setWindowNotice(couldNot(NO_TRACE_ACT, "This computer did not answer.")),
          );
        },
      };
    };
    const exportCodeThread = exportThreadFromRow("code");
    const exportChatThread = exportThreadFromRow("chat");
    const exportWorkThread = exportThreadFromRow("work");
    const handOffCodeThread = handOffThreadFromRow("code");
    const handOffChatThread = handOffThreadFromRow("chat");
    const handOffWorkThread = handOffThreadFromRow("work");
    const promotion: ThreadRowActions = {
      onTurnIntoProject: (_threadId, title, projectId) => {
        if (projectId === undefined) return;
        const project = allProjectsRef.current.find(
          (candidate) => String(candidate.id) === projectId && isScratchProject(candidate),
        );
        if (project !== undefined) {
          actions.requestPromoteScratchProject({
            projectId: decodeProjectId(projectId),
            threadTitle: title,
          });
        }
      },
      canTurnIntoProject: (_threadId, projectId) =>
        projectId !== undefined &&
        allProjectsRef.current.some(
          (candidate) => String(candidate.id) === projectId && isScratchProject(candidate),
        ),
    };
    const code: ThreadRowActions = {
      ...promotion,
      ...shareThreadFromRow("code"),
      ...leaveNoTraceFromRow("code"),
      ...(exportCodeThread === undefined ? {} : { onExportThread: exportCodeThread }),
      ...(handOffCodeThread === undefined ? {} : { onHandOffThread: handOffCodeThread }),
      // Archive is a row change with Undo, as are pin, settle and snooze.
      ...rest.code,
      onCompleteFollowUp: (threadId) =>
        void actions.completeCodeFollowUp(decodeCodeThreadId(threadId)),
      onMarkFollowUp: (threadId) => void actions.markCodeFollowUp(decodeCodeThreadId(threadId)),
      onMarkThreadRead: (threadId) => actions.markCodeThreadRead(decodeCodeThreadId(threadId)),
      onMarkThreadUnread: (threadId) => codeReadCursorStore.unmark(decodeCodeThreadId(threadId)),
      onPinInPane: actions.pinCodeThreadInPane,
      onAttachAsContext: (threadId) => {
        void deliverComposerThreadDrop({ threadId });
      },
      ...codeThreadCoordinatorActions(actions),
      onOpenPullRequest: actions.selectProjectPullRequestIdentity,
      onOpenPullRequestOnGithub: (identity) => {
        const url = githubPullRequestUrl(
          identity,
          projectRepositoryHost(allProjectsRef.current, identity.projectId),
        );
        if (url !== undefined) openExternalUrl(hostBridge, url);
      },
      onMoveToProject: (threadId, title, projectId) => {
        if (projectId !== undefined) setMoveRequest({ mode: "code", threadId, title, projectId });
      },
    };
    // Chat and Work rows pin and archive as Code rows do, each through its
    // own mode's command. A row has nowhere of its own to report a refusal,
    // so one the host refuses reads where thread notices appear.
    const chat: ThreadRowActions = {
      ...shareThreadFromRow("chat"),
      ...leaveNoTraceFromRow("chat"),
      ...(exportChatThread === undefined ? {} : { onExportThread: exportChatThread }),
      ...(handOffChatThread === undefined ? {} : { onHandOffThread: handOffChatThread }),
      ...rest.chat,
      onSetAutoSettle: (threadId, autoSettle) =>
        void actions
          .setChatThreadAutoSettle(decodeChatThreadId(threadId), autoSettle)
          .then(noteChatThreadRest(AUTO_SETTLE_ACT)),
      onSetRestartContinuation: (threadId, continueAfterRestart) =>
        void actions
          .setChatThreadRestartContinuation(decodeChatThreadId(threadId), continueAfterRestart)
          .then(noteChatThreadRest(RESTART_ACT)),
      onMarkThreadRead: (threadId) => actions.markChatThreadRead(decodeChatThreadId(threadId)),
      onMarkThreadUnread: (threadId) => chatReadCursorStore.unmark(decodeChatThreadId(threadId)),
      onPinInPane: actions.pinChatThreadInPane,
      onAttachAsContext: (threadId) => {
        void deliverComposerThreadDrop({ threadId });
      },
    };
    // Work has no controller of its own for thread metadata: a rest command
    // goes straight to the client with the version the sidebar last saw.
    const work: ThreadRowActions = {
      ...promotion,
      ...shareThreadFromRow("work"),
      ...leaveNoTraceFromRow("work"),
      ...(exportWorkThread === undefined ? {} : { onExportThread: exportWorkThread }),
      ...(handOffWorkThread === undefined ? {} : { onHandOffThread: handOffWorkThread }),
      ...rest.work,
      onSetAutoSettle: (threadId, autoSettle) =>
        void actions.runWorkRestCommand(threadId, AUTO_SETTLE_ACT, (expectedVersion) => ({
          kind: "set-work-thread-auto-settle",
          threadId: decodeWorkThreadId(threadId),
          expectedVersion,
          autoSettle,
        })),
      onSetRestartContinuation: (threadId, continueAfterRestart) =>
        void actions.runWorkRestCommand(threadId, RESTART_ACT, (expectedVersion) => ({
          kind: "set-work-thread-restart-continuation",
          threadId: decodeWorkThreadId(threadId),
          expectedVersion,
          continueAfterRestart,
        })),
      onSetMessageWake: (threadId, wake) =>
        void actions.runWorkRestCommand(threadId, WAKE_ACT, (expectedVersion) => ({
          kind: "set-work-thread-message-wake",
          threadId: decodeWorkThreadId(threadId),
          expectedVersion,
          wake,
        })),
      onSetCoordinatorWake: (threadId, wake) =>
        void actions.runWorkRestCommand(threadId, WAKE_ACT, (expectedVersion) => ({
          kind: "set-work-thread-coordinator-wake",
          threadId: decodeWorkThreadId(threadId),
          expectedVersion,
          wake,
        })),
      onMarkThreadRead: (threadId) => actions.markWorkThreadRead(threadId),
      onMarkThreadUnread: (threadId) => actions.markWorkThreadUnread(threadId),
      onPinInPane: actions.pinWorkThreadInPane,
      onAttachAsContext: (threadId) => {
        void deliverComposerThreadDrop({ threadId });
      },
      onMoveToProject: (threadId, title, projectId) => {
        if (projectId !== undefined) setMoveRequest({ mode: "work", threadId, title, projectId });
      },
    };
    return { byMode: { chat, code, work } };
  }, [
    actions,
    chatReadCursorStore,
    codeReadCursorStore,
    hostBridge,
    threadExportClient,
    threadHandOffClient,
    personMemoryClient,
  ]);

  const { chatEnabled, workEnabled } = settings;
  const modes = useMemo(
    () => enabledModes({ chatEnabled, workEnabled }),
    [chatEnabled, workEnabled],
  );
  const projects = useMemo(() => sidebarProjects(allProjects, modes), [allProjects, modes]);
  const showLocal =
    federatedHostStates.length < 2 ||
    isEnvironmentSelected(environmentSelection, String(LOCAL_HOST_ID));
  const readyModes = useMemo(() => {
    const status = { chat: chatStatus, work: workStatus, code: codeStatus };
    return modes.filter((mode) => showLocal && status[mode] === "ready");
  }, [chatStatus, codeStatus, modes, showLocal, workStatus]);
  const pendingThreadSources: ProjectThreadSource[] = [];
  if (codeStatus !== "ready") {
    pendingThreadSources.push({
      status: codeStatus === "disconnected" ? "unavailable" : "loading",
      errorMessage: props.codeErrorMessage,
      onRetry: actions.retryCode,
    });
  }
  if (workEnabled && workStatus !== "ready") {
    pendingThreadSources.push({
      status: workStatus,
      errorMessage: props.workErrorMessage,
      onRetry: actions.retryWork,
    });
  }
  // Only expose a folder list for the pane that owns its commands.
  const threadFolders =
    props.threadFolders?.controller.state.mode === (activeMode === "code" ? "code" : "work")
      ? props.threadFolders
      : undefined;
  const server = useServerCodeProjects();
  const rows = useMemo(
    () =>
      sidebarThreads({
        allProjects,
        readyModes,
        navigation,
        server,
        coordinators: props.coordinatorFilter,
      }),
    [allProjects, readyModes, navigation, server, props.coordinatorFilter],
  );
  const selectThread = useCallback(
    (threadId: string, mode?: OctantMode) => {
      if (mode === undefined || !readyModes.includes(mode)) return;
      if (mode === "chat") actions.selectChatThread(threadId);
      else if (mode === "code") actions.selectCodeThread(threadId);
      else actions.selectWorkThread(threadId);
    },
    [actions, readyModes],
  );
  const activeThreadId =
    activeSidebarDestination !== undefined || !readyModes.includes(activeMode)
      ? undefined
      : { chat: activeChatThreadId, code: activeCodeThreadId, work: activeWorkThreadId }[
          activeMode
        ];

  // Pins are saved by Project id and resolve against every active Project, in
  // any mode: opening one is the same action as clicking it in the Projects
  // page, and a pin must survive a visit to a mode that does not list it. A pin
  // for a Project that no longer exists draws nothing, and is dropped from the
  // next saved list.
  const railPinnedSetting = settings.sidebarPinnedProjects;
  const railPinnedProjects = useMemo(
    () => resolveRailPins(railPinnedSetting, projects.active),
    [projects.active, railPinnedSetting],
  );
  // The Project list starts empty and is replaced wholesale on each load, so
  // only a "ready" list may prune pins; otherwise a pin saved during a load
  // would drop every other one.
  const completeProjectIds = useMemo(
    () =>
      projectStatus === "ready"
        ? new Set<string>(
            allProjects
              .filter((project) => !isScratchProject(project))
              .map((project) => project.id),
          )
        : undefined,
    [projectStatus, allProjects],
  );
  const setRailPin = useRailPinSetter<ProjectId>(
    railPinnedSetting,
    completeProjectIds,
    (sidebarPinnedProjects) => updateSettings({ sidebarPinnedProjects }),
  );
  // The host and the immediate title matches share the same authorized modes
  // and Project scope. Changing the focused pane never changes a search.
  const [searchScope, setSearchScope] = useState<ReadonlyArray<string> | undefined>(undefined);
  const { titles, states } = useMemo(
    () => sidebarSearchRows([...rows.local, ...rows.remote], searchScope),
    [rows, searchScope],
  );
  const { searchThreads } = actions;
  const searchInScope = useCallback(
    (query: string, signal: AbortSignal) =>
      searchThreads({
        query,
        modes: readyModes,
        ...(searchScope === undefined ? {} : { projectIds: searchScope }),
        signal,
      }),
    [readyModes, searchScope, searchThreads],
  );
  const searchProjects = useMemo(
    () => [
      ...[...projects.active, ...projects.archived].map((project) => ({
        id: String(project.id),
        name: project.name,
      })),
      ...rows.serverProjects.map((project) => ({
        id: String(project.projectId),
        name: `${project.name} · ${project.location}`,
      })),
    ],
    [projects, rows.serverProjects],
  );
  const listing = useSidebarSearchListing({
    search: searchInScope,
    query: sidebarFilterQuery,
    onQueryChange: setSidebarFilterQuery,
    threads: titles,
    projects: searchProjects,
    ...(props.coordinatorFilter ? { listedKeys: states } : {}),
  });
  // Only UI state uses row keys. The host commands still receive the original ID.
  const openThreadKey =
    activeThreadId === undefined ? undefined : sidebarThreadKey(activeMode, activeThreadId);
  const openThreadKeys = useMemo(
    () => openSidebarThreadIds?.map((id) => sidebarThreadKey(activeMode, id)),
    [activeMode, openSidebarThreadIds],
  );
  const threadSearch: SidebarThreadSearchModel = {
    ...listing,
    ...(openThreadKey === undefined ? {} : { openThreadKey }),
    onOpen: (row) => actions.openSearchResult(row.opens, row.findText),
    onShowAll: searchEveryThread,
    focusRequest: threadSearchFocusRequest,
    stateOf: (row) => {
      const item = states.get(row.key);
      return item === undefined
        ? undefined
        : threadRowState({
            activity: threadRowActivity(item),
            unread: item.unread === true,
            woke: item.woke === true,
            followUp: item.followUp === true,
            startedAt: item.turnStartedAt,
            waitingSince: item.waitingSince,
            awaitingKind: item.awaitingKind,
            limited: item.limited,
            failed: item.latestTurnFailed === true,
            shelf: item.shelf,
            updatedAt: item.updatedAt,
          }).state;
    },
  };

  // Settings' key belongs to the Mac app's own menu; a browser has none, so it
  // is named only where it works.
  const settingsShortcut =
    hostBridge !== undefined && isApplePlatform()
      ? describeChord({ key: ",", mod: true, alt: false, shift: false }, true)
      : undefined;
  const resolvedProjectsRowLayout = useMemo(
    () =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: settings.sidebarRowLayouts,
        sidebarRowProperties: settings.sidebarRowProperties,
        showThreadProviderIcons: settings.showThreadProviderIcons,
      }).projects,
    [settings.showThreadProviderIcons, settings.sidebarRowLayouts, settings.sidebarRowProperties],
  );
  const projectViewEnvironmentOptions = useMemo(
    () => projectViewEnvironmentOptionsFromHosts(hosts),
    [hosts],
  );
  const railPins = useMemo(
    () => ({
      pinnedIds: new Set(railPinnedProjects.map((project) => String(project.id))),
      onChange: setRailPin,
    }),
    [railPinnedProjects, setRailPin],
  );

  const shareConfirmed = (): void => {
    const prepare = threadExportClient?.shareSnapshot;
    if (sharing === undefined || prepare === undefined) return;
    const { mode, threadId } = sharing;
    setSharing(undefined);
    actions.setWindowNotice({
      title: "Making a private copy",
      detail: "It opens as a Canvas when it is ready.",
    });
    void prepareThreadSnapshot(prepare, mode, threadId, (card) => {
      void actions.openCanvas({
        mode,
        canvasId: card.canvasId,
        title: card.title,
        projectId: card.scope.workspace.projectId,
      });
    }).then((outcome) =>
      actions.setWindowNotice(
        outcome.kind === "prepared"
          ? {
              title: "Private copy saved",
              detail: "Review the text before you share it. Nothing was published.",
              tone: "success",
            }
          : couldNot("make the private copy", outcome.message),
      ),
    );
  };

  // The groups on other computers stand under this computer's list and fold
  // with it; a window that shows no local list keeps them on their own.
  const listShown = showLocal && projectStatus !== "loading" && projectStatus !== "disconnected";
  const pairedShown =
    (searchScope === undefined || !showLocal) &&
    (!showLocal || !props.coordinatorFilter) &&
    onOpenPairedComputerThread !== undefined
      ? (pairedComputerThreads ?? []).filter((item) =>
          isEnvironmentSelected(environmentSelection, String(item.ref.hostId)),
        )
      : [];
  const pairedComputers =
    pairedShown.length === 0 || onOpenPairedComputerThread === undefined ? null : (
      <LazyPartBoundary what="threads on your other computers">
        <Suspense fallback={null}>
          <PairedComputersSidebarGroup
            onOpenThread={onOpenPairedComputerThread}
            selection={environmentSelection}
            threads={pairedShown}
          />
        </Suspense>
      </LazyPartBoundary>
    );
  const serverProjects = searchScope === undefined ? rows.serverProjects : [];

  return (
    <>
      {sharing === undefined ? null : (
        <OctantConfirmDialog
          title="Make a private copy to share?"
          confirmLabel="Make a private copy"
          details={
            <Suspense fallback={null}>
              <ShareAsLinkSteps what="thread" />
            </Suspense>
          }
          onCancel={() => setSharing(undefined)}
          onConfirm={shareConfirmed}
        >
          {SHARE_AS_LINK_LEAD}
        </OctantConfirmDialog>
      )}
      {handingOff === undefined || threadHandOffClient === undefined ? null : (
        <Suspense fallback={null}>
          <ThreadHandOffDialog
            client={threadHandOffClient}
            inProject={handingOff.inProject}
            mode={handingOff.mode}
            threadId={handingOff.threadId}
            onCancel={() => setHandingOff(undefined)}
            onHandedOff={(outcome) => {
              setHandingOff(undefined);
              actions.setWindowNotice({
                title: "Hand-off written",
                detail: threadHandOffMessage(outcome),
                tone: "success",
              });
              actions.noteHandedOffDocument(handingOff.mode, handingOff.threadId, outcome.canvasId);
            }}
          />
        </Suspense>
      )}
      <ThreadVideoArchiveConfirmation
        archive={archive}
        onClose={() => setArchive(undefined)}
        onDownload={() => {
          setArchive(undefined);
          actions.setWindowNotice({
            title: "Download started",
            detail: "Started the thread archive download.",
            tone: "success",
          });
        }}
      />
      <ShellSidebar
        accountCurrent={props.archiveActive === true}
        drafts={props.drafts}
        onNewCoordinator={actions.startNewCoordinator}
        {...(activeSidebarDestination === undefined
          ? {}
          : {
              // The Image generator is no place of its own: its page is
              // Artifacts', so Artifacts is marked while it shows.
              activeDestination:
                activeSidebarDestination === "image-library"
                  ? "artifact-library"
                  : activeSidebarDestination,
            })}
        imageLibraryAvailable={imageLibraryAvailable}
        {...(federatedHostStates.length < 2
          ? {}
          : {
              environments: {
                hostStates: federatedHostStates,
                selection: environmentSelection,
                localHostId: String(LOCAL_HOST_ID),
                onSelectionChange: setEnvironmentSelection,
              },
            })}
        {...(showLocal && chatEnabled
          ? {
              ...(chatErrorMessage === undefined ? {} : { chatErrorMessage }),
              ...(chatStatus === "ready" ? {} : { chatStatus }),
            }
          : {})}
        {...(activeMode === "chat"
          ? {
              chatNavigation: {
                actions: {
                  "new-chat": actions.startNewThread,
                  inbox: openInbox,
                  todos: openTodos,
                  agents: openAgentsCenter,
                  "artifact-library": openArtifactLibrary,
                  "image-library": openImageLibrary,
                  projects: openProjects,
                  ...pluginSidebarDestinationActions,
                },
              },
            }
          : {})}
        {...(activeMode === "code"
          ? {
              codeNavigation: {
                actions: {
                  "new-code-thread": actions.startNewThread,
                  inbox: openInbox,
                  todos: openTodos,
                  agents: openAgentsCenter,
                  automations: openAutomationCenter,
                  "artifact-library": openArtifactLibrary,
                  "image-library": openImageLibrary,
                  projects: openProjects,
                  ...pluginSidebarDestinationActions,
                },
              },
            }
          : {})}
        {...(activeMode === "work"
          ? {
              workNavigation: {
                actions: {
                  "new-work-thread": actions.startNewThread,
                  inbox: openInbox,
                  todos: openTodos,
                  agents: openAgentsCenter,
                  automations: openAutomationCenter,
                  "artifact-library": openArtifactLibrary,
                  "image-library": openImageLibrary,
                  projects: openProjects,
                  ...pluginSidebarDestinationActions,
                },
              },
            }
          : {})}
        home={{ onOpen: openHome, active: homeActive }}
        onAddFolder={() => openProjectCreate("code")}
        onOpenArchive={openArchive}
        navigatorAvailable={navigatorAvailable}
        navigatorRail={navigatorRail}
        onOpenNavigator={openNavigator}
        onOpenSettings={(deepLink) => void openSettings(deepLink)}
        {...(props.zenEnabled ? { onOpenZen: () => void enterZen() } : {})}
        onRetryChat={retryChat}
        {...(githubIssuesReadAvailable ? { githubIssuesReadAvailable: true } : {})}
        inboxCount={inboxCount}
        todosCount={todosCount}
        {...(sidebarRail || sidebarRailBeside
          ? {
              railPins: {
                projects: railPinnedProjects.map((project) => ({
                  unread: props.navigation.unreadCodeProjects.has(String(project.id)),
                  id: String(project.id),
                  name: project.name,
                  active: !props.pageOpen && String(activeProjectId) === String(project.id),
                  onOpen: () => void openSelectedProject(project, "conversation"),
                })),
                onUnpin: (projectId: string) => {
                  const project = railPinnedProjects.find((p) => String(p.id) === projectId);
                  if (project !== undefined) setRailPin(project.id, false);
                },
              },
            }
          : {})}
        railBeside={sidebarRailBeside}
        {...(settingsShortcut === undefined ? {} : { settingsShortcut })}
        {...(whatsNew.card === undefined
          ? {}
          : {
              whatsNew: {
                content: whatsNew.card,
                onDismiss: whatsNew.dismiss,
                onOpenNotes: whatsNew.openNotes,
              },
            })}
        {...(sidebarRail
          ? {
              rail: {
                projects: projects.active.map((project) => ({
                  id: String(project.id),
                  name: project.name,
                  active: !props.pageOpen && String(activeProjectId) === String(project.id),
                  onOpen: () => void openSelectedProject(project),
                })),
              },
            }
          : {})}
        threadSearch={threadSearch}
        settings={settings}
        workspace={workspace}
        backgroundCoveredByWorkspace={shellBackdropCoversSidebar}
        resolvedSidebarBackground={resolvedSidebarBackground}
        backgroundFetcher={sidebarBackgroundFetcher}
        projectSection={
          <>
            {!showLocal ? null : projectStatus === "loading" ? (
              <p className="project-nav__status" role="status">
                Loading Projects…
              </p>
            ) : projectStatus === "disconnected" ? (
              <OctantAlert className="project-nav__status" tone="warning">
                <span>{projectErrorMessage}</span>
                <OctantButton onClick={retryProjects} type="button" variant="secondary">
                  Retry
                </OctantButton>
              </OctantAlert>
            ) : (
              <SidebarRowLayoutContext.Provider value={resolvedProjectsRowLayout}>
                <SidebarRowPropertiesContext.Provider
                  value={settings.sidebarRowProperties.projects}
                >
                  <ProjectSidebarSection
                    projectViewsEnabled
                    onOpenArchive={openArchive}
                    sharedViews={{
                      views: settings.mobileThreadViews,
                      save: (mobileThreadViews) => updateSettings({ mobileThreadViews }),
                    }}
                    coordinatorFilter={{
                      active: props.coordinatorFilter,
                      onChange: actions.setCoordinatorFilter,
                    }}
                    statusHeadings={settings.sidebarListHeadings !== false}
                    groupsBelow={{
                      ids: [
                        ...serverProjects
                          .map((project) => String(project.projectId))
                          .filter((id) => rows.remote.some((thread) => thread.projectId === id)),
                        ...new Set(
                          pairedShown.map((item) => computerGroupId(String(item.ref.hostId))),
                        ),
                      ],
                      content: (
                        <>
                          {serverProjects.length === 0 ? null : (
                            <LazyPartBoundary what="Projects on your servers">
                              <Suspense fallback={null}>
                                <ServerProjectsSidebarGroup
                                  actions={rowActions}
                                  {...(activeProjectId === undefined ? {} : { activeProjectId })}
                                  {...(openThreadKey === undefined
                                    ? {}
                                    : { activeThreadId: openThreadKey })}
                                  {...(openThreadKeys === undefined
                                    ? {}
                                    : { openThreadIds: openThreadKeys })}
                                  onOpenProject={(projectId) => void openDraftInProject(projectId)}
                                  onSelectThread={selectThread}
                                  onRenameThread={renameCodeThread}
                                  projects={serverProjects}
                                  threads={rows.remote}
                                />
                              </Suspense>
                            </LazyPartBoundary>
                          )}
                          {pairedComputers}
                        </>
                      ),
                    }}
                    {...(threadFolders === undefined ? {} : { threadFolders })}
                    projectViewsMode="all"
                    projectViewSwitcherPresentation={settings.projectViewSwitcherPresentation}
                    onProjectViewSwitcherPresentationChange={(presentation) =>
                      void updateSettings({
                        projectViewSwitcherPresentation: presentation,
                      })
                    }
                    projectViewEnvironmentOptions={projectViewEnvironmentOptions}
                    activityMode="all"
                    onSearchScopeChange={setSearchScope}
                    {...(sidebarListRequest === undefined
                      ? {}
                      : { listRequest: sidebarListRequest })}
                    railPins={railPins}
                    rowProperties={settings.sidebarRowProperties}
                    onRowPropertiesChange={(sidebarRowProperties) => {
                      void updateSettings({ sidebarRowProperties });
                    }}
                    {...(settings.sidebarRowLayouts === undefined
                      ? {}
                      : { rowLayouts: settings.sidebarRowLayouts })}
                    showThreadProviderIcons={settings.showThreadProviderIcons}
                    onRowLayoutsChange={(sidebarRowLayouts) => {
                      void updateSettings({
                        sidebarRowLayouts,
                        sidebarRowProperties: sidebarRowPropertiesFromLayouts(sidebarRowLayouts),
                        showThreadProviderIcons:
                          sidebarRowLayoutHasField(sidebarRowLayouts.projects, "provider") ||
                          sidebarRowLayoutHasField(sidebarRowLayouts.activity, "provider"),
                      });
                    }}
                    {...(activeProjectId === undefined ? {} : { activeProjectId })}
                    {...(activeMode === "chat" && chatProjectThreadListRequest !== undefined
                      ? { expandProjectThreadsRequest: chatProjectThreadListRequest }
                      : {})}
                    {...(openThreadKey === undefined ? {} : { activeThreadId: openThreadKey })}
                    {...(openThreadKeys === undefined || openThreadKeys.length === 0
                      ? {}
                      : { openThreadIds: openThreadKeys })}
                    hiddenProjectWorkers={navigation.hiddenProjectWorkers}
                    archivedProjects={projects.archived}
                    availabilityByProject={availabilityByProject}
                    contextHealthByProject={contextHealthByProject}
                    onOpenContextHealth={(projectId) => void openProjectContextHealth(projectId)}
                    onAddProject={() => openProjectCreate("code")}
                    unfiledLabel="No Project"
                    onArchive={(projectId) => void actions.setProjectArchived(projectId, true)}
                    onColorChange={(projectId, color) => {
                      void actions.setProjectColor(projectId, color);
                    }}
                    onMove={(projectId, pinned) => void actions.moveProject(projectId, pinned)}
                    newThreadVerb="thread"
                    onNewThreadInProject={(projectId) => void openDraftInProject(projectId)}
                    onNewCoordinatorInProject={(projectId) =>
                      void actions.openCoordinatorDraftInProject(projectId)
                    }
                    onReorder={(projectId, pinned, beforeProjectId, afterProjectId) =>
                      void actions.moveProject(projectId, pinned, beforeProjectId, afterProjectId)
                    }
                    onRestore={(projectId) => void actions.setProjectArchived(projectId, false)}
                    onProjectOpen={openSelectedProject}
                    onSelectThread={selectThread}
                    threadActions={rowActions}
                    onRenameThread={renameCodeThread}
                    threads={rows.local}
                    projects={projects.active}
                    threadsPending={readyModes.length !== modes.length}
                    threadNotices={<ProjectThreadStatus sources={pendingThreadSources} />}
                  />
                </SidebarRowPropertiesContext.Provider>
              </SidebarRowLayoutContext.Provider>
            )}
            {listShown ? null : pairedComputers}
          </>
        }
      />
    </>
  );
});
