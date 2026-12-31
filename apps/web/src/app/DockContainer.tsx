import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CloudDocuments } from "../cloudDocuments/cloudDocuments";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import { ThreadUsageClientProvider } from "../usage/threadUsageClient";
import { coordinatorWorkersOf } from "../agents/coordinatorWorkers";
import { BOTTOM_TERMINAL_SLOT, dockTerminalSlot, TerminalSlot } from "../shell/terminalSlot";
import { DockTerminalProgramKeyContext } from "../checkout/terminalRunningPrograms";
import { dockTerminalTabKey } from "../dockModules/workspaceDockTab";
import { TerminalTabCloseContext } from "../checkout/terminalTabClose";
import { requestThreadControl } from "../composer/threadControlNavigation";
import type { CodeReviewFileRequest } from "../checkout/codeReviewNavigation";
import type { CitedFile } from "../markdown/citedFile";
import { type ThreadId, decodeThreadId } from "@octant/contracts/thread-id";
import { decodeBrowserThreadId } from "@octant/contracts/browser-automation";
import { useBrowserThreadSnapshot } from "../threadActivity/useBrowserThreadSnapshot";
import { useBrowserSurfaceTabIcons } from "../browser/tabIcons";
import { useAgentDrivenContexts } from "../browser/useAgentDrivenContexts";
import {
  type CodeCheckoutId,
  type CheckoutThreadBootstrap,
  type CheckoutThreadView,
} from "@octant/contracts/checkout-threads";
import type {
  PreviewTarget,
  ProjectSummary,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { buildModelPickerGroups } from "@octant/domain";
import type { SideChatSidecar } from "@octant/contracts";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AgentRunViewRequest } from "../agents/AgentRunHierarchy";
import type { createFolderlessThreadReadCursorStore } from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import {
  useShownCheckoutThreadController,
  type CheckoutThreadControllers,
} from "../checkout/checkoutThreadControllers";
import { HostPullRequestReviewModule } from "../dockModules/HostPullRequestReviewModule";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import { modelDisplayName } from "../providers/providerModelLabel";
import type { ProviderController } from "../providers/useProviderController";
import { BottomUtilityPanel } from "../shell/BottomUtilityPanel";
import { FocusedDockToolContext, type FocusedDockTool } from "../shell/dockBarControls";
import {
  browserTabName,
  browserTabPageOf,
  forgetClosedBrowserTabs,
  useBrowserTabPages,
} from "../browser/browserTabPages";
import type { PageIconState } from "../shell/PageFavicon";
import type { OctantHostBridge } from "../shell/hostBridge";
import { allDockToolButtons, type DockToolButtonsModel } from "../shell/dockToolButtonsModel";
import type { DockUtilityLauncherReference } from "../shell/DockUtilityLauncher";
import type { RightUtilityDockProps } from "../shell/RightUtilityDock";
import type {
  RightUtilityDockResolution,
  RightUtilityDockSurfaceDescriptor,
  RightUtilityDockSurfaceId,
} from "../shell/rightUtilityDockModel";
import { environmentApart } from "../shell/dockEnvironmentCard";
import {
  shownPagePair,
  updateThreadUtilityTabBrowserContext,
  updateUtilityTabBrowserContext,
  type ThreadUtilityDockKey,
  type ThreadUtilityDockState,
  type ThreadUtilityDockTab,
} from "../shell/rightUtilityDockSelection";
import { ThreadUtilityDockContent } from "../shell/ThreadUtilityDockContent";
import type { useThreadUtilityPresentation } from "../shell/useThreadUtilityPresentation";
import type { describeUtilityTabs } from "../shell/utilityTabs";
import type { LocalDocument, WrittenDocumentOffers } from "../shell/writtenDocuments";
import type { NavigatorDockContext } from "../shell/dockModuleContext";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { ShellActions } from "./shellActions";
import { projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import type { ShellNavigationModel } from "./shellNavigationModel";

export interface DockContainerProps {
  readonly decisionAccess?: import("../decisions/decisionAccess").DecisionAccess;
  readonly actions: Pick<
    ShellActions,
    | "addDockTab"
    | "closeBottomPanel"
    | "closeBottomPanelTab"
    | "closeDock"
    | "closeDockTab"
    | "closeToolTab"
    | "chooseDockTool"
    | "moveDockTab"
    | "moveBottomToolToSide"
    | "minimizeBrowserToPictureInPicture"
    | "minimizeBottomBrowserToPictureInPicture"
    | "loadCodeBoard"
    | "mergeProjectPullRequest"
    | "openBottomTool"
    | "resizeDockSplit"
    | "showDockPagesSideBySide"
    | "showDockTabAlone"
    | "showDockTabBeside"
    | "openCitedFileForThread"
    | "openCodeSurface"
    | "openDockTab"
    | "openLinkedProjectPullRequestThread"
    | "openPreview"
    | "openProject"
    | "openProjectPullRequestThread"
    | "openReviewForThread"
    | "openSettings"
    | "openSubagentInAgents"
    | "persistBottomPanelPresentation"
    | "selectThread"
    | "selectDockTab"
    | "selectProjectPullRequest"
    | "selectProjectPullRequestIdentity"
    | "unlinkThreadPullRequest"
    | "sendPullRequestLineNotes"
    | "setDockSidecarsByThread"
    | "setDockStatesByThread"
    | "setFallbackDockState"
    | "setPreviewBottomPanelHeight"
    | "setPreviewContextWidth"
    | "setDockWidthChosen"
    | "setRequestedAgentReview"
    | "setRequestedAgentView"
    | "setSelectedProjectPullRequest"
    | "openLocalDocument"
    | "updateSettings"
  >;
  readonly activeBottomSurface?: RightUtilityDockSurfaceDescriptor;
  readonly activeMode: ThreadRoute;
  readonly activeProjectId?: ProjectId;
  readonly appleProjectPath?: string;
  readonly projectExtraFolders?: ReadonlyArray<string>;
  readonly bottomPanelHeight: number;
  readonly bottomPanelOpen: boolean;
  readonly bottomPanelPresentation: ReturnType<
    typeof useThreadUtilityPresentation
  >["bottomPanelPresentation"];
  readonly bottomPanelDrawn: boolean;
  readonly bottomPanelSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly launchableBottomPanelSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly bottomPanelTabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly canvasRevisionsByThread: ReadonlyMap<ThreadUtilityDockKey, string>;
  readonly folderlessProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly folderlessThreadReadCursorStore: ReturnType<
    typeof createFolderlessThreadReadCursorStore
  >;
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  readonly checkoutThreadNavigationRevision: number;
  readonly checkoutProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly folderProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  /**
   * The active checkout thread's controller, handed over only while a tool that
   * reads it is on screen. The controller is a new object on every event of a
   * streaming turn; with the launcher or nothing showing, no tool is mounted
   * to read it, and withholding it is what lets the dock sit still.
   */
  readonly checkoutThreadController?: CheckoutThreadController;
  /** Registry + thread id subscribed here only while a Code dock tool needs the live controller. */
  readonly checkoutThreadControllers?: CheckoutThreadControllers;
  readonly checkoutThreadId?: ThreadId;
  /** Settings › Editor & terminal's diff layout, for the Review tool's default. */
  readonly codeDiffLayout?: CheckoutThreadBootstrap["settings"]["defaultDiffLayout"];
  /** The active checkout thread as its controller read it, only while a tool that shows it is open. */
  readonly checkoutThreadView?: CheckoutThreadView;
  readonly displayedDockState: ThreadUtilityDockState;
  /** The thread's stored tabs, dock and bottom panel; absent until its state has loaded. */
  readonly storedDockTabs?: ReadonlyArray<{ readonly id: string; readonly surface: string }>;
  readonly dockPresentationWidth: number;
  readonly dockDrawn: boolean;
  /** The side panel's own column is on screen, not Environment's card alone. */
  readonly sidePanelShown: boolean;
  /** The side panel's toggle asked for the panel; beside Environment's card alone it draws its bar. */
  readonly emptyPanelAsked: boolean;
  /** Environment's card shows alone over a side panel the person hid. */
  readonly panelHeld: boolean;
  /** The pull requests the thread is about, listed in More tools. */
  readonly dockReferences: ReadonlyArray<DockUtilityLauncherReference>;
  /** What the row of tool buttons shows and does; see `buildDockToolButtons`. */
  readonly dockToolButtons: DockToolButtonsModel;
  readonly dockResolution: RightUtilityDockResolution;
  /** Whether one tool could be shown for the pane, so each tile answers for itself. */
  readonly dockResolveSurface: (surface: RightUtilityDockSurfaceId) => RightUtilityDockResolution;
  readonly dockSidecarsByThread: ReadonlyMap<ThreadUtilityDockKey, ThreadId>;
  readonly dockTabs: ReturnType<typeof describeUtilityTabs>;
  readonly dockThread?: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly checkoutId?: CodeCheckoutId;
  };
  /** The host id of the dock's thread, resolved as workspace thread tabs carry it. */
  readonly dockThreadHostId?: string;
  /** Whether the dock's thread runs on this computer rather than a paired one. */
  readonly dockThreadOnThisComputer: boolean;
  /** Live title of the dock's active thread, handed to thread-scoped bots. */
  readonly dockThreadTitle?: string;
  readonly dockThreadKey?: ThreadUtilityDockKey;
  readonly hostBridge?: OctantHostBridge;
  /** Navigator context when Navigator is open as a dock tab in this thread. */
  readonly navigatorDock?: NavigatorDockContext;
  readonly isNarrow: boolean;
  /** What the panes of a split keep between them beside the dock. */
  readonly splitPrimaryMinimum?: number | undefined;
  readonly navigation: ShellNavigationModel;
  /** The Project catalogue a docked Code tool resolves its thread's Project from. */
  readonly projects?: ReadonlyArray<ProjectSummary>;
  readonly projectClient?: ProjectClient;
  /** A Work window's Terminal tool opens its folder Project's own terminal. */
  readonly projectTerminalClient?: ProjectTerminalClient;
  /** Like `checkoutThreadController`: only while a tool is on screen. */
  readonly providerController?: ProviderController;
  readonly onFullReview?: () => void;
  readonly requestedCodeReviewFile?: {
    readonly threadKey: string;
    readonly request: CodeReviewFileRequest;
  };
  readonly requestedCitedFile?: {
    readonly threadKey: string;
    readonly request: { readonly file: CitedFile };
  };
  readonly requestedAgentReview?: {
    readonly threadKey: string;
    readonly request: AgentResultReviewRequest;
    readonly fromSubagentTab?: true;
  };
  readonly requestedAgentView?: {
    readonly threadKey: string;
    readonly view: AgentRunViewRequest;
  };
  readonly selectedProjectPullRequestKey?: string;
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly documentScope: string;
  readonly cloudDocuments?: CloudDocuments;
  readonly localDocuments?: ReadonlyArray<LocalDocument>;
  readonly writtenDocumentsByThread: ReadonlyMap<ThreadUtilityDockKey, WrittenDocumentOffers>;
}

/**
 * The right utility dock and the bottom utility panel: the thread's tools,
 * its launcher when no tool is chosen, and the pull-request review. Both read
 * selected facts about the dock's thread rather than the thread's controller,
 * so a streaming turn re-renders them only while a tool that shows the turn
 * is open.
 */
const NO_THREAD = "00000000-0000-4000-8000-000000000000";

function pullRequestLinkedToThread(
  threads: ReadonlyArray<{
    readonly threadId: string;
    readonly pullRequests?: ThreadBoardPullRequestSummaries;
  }>,
  threadId: string,
  pullRequest: ThreadBoardPullRequestIdentity,
): boolean {
  const row = threads.find((candidate) => candidate.threadId === threadId);
  if (row?.pullRequests === undefined) return false;
  return row.pullRequests.items.some(
    (item) =>
      String(item.identity.projectId) === String(pullRequest.projectId) &&
      item.identity.repositoryOwner.toLowerCase() === pullRequest.repositoryOwner.toLowerCase() &&
      item.identity.repositoryName.toLowerCase() === pullRequest.repositoryName.toLowerCase() &&
      item.identity.number === pullRequest.number,
  );
}

const ToolPanel = lazy(async () => ({
  default: (await import("../shell/RightUtilityDock")).RightUtilityDock,
}));

// A closed dock needs none of the tab, split or picker code. Once opened,
// let the panel own its presence so the narrow sheet can finish closing.
function RightUtilityDock(props: RightUtilityDockProps) {
  const [opened, setOpened] = useState(props.open);
  if (!opened && !props.open) return null;
  if (!opened) setOpened(true);
  return (
    <Suspense fallback={null}>
      <ToolPanel {...props} />
    </Suspense>
  );
}

/**
 * What everything the panels hold reads from them: their link actions, and
 * the key a panel Terminal's program goes under, which names the panel's
 * thread (`dockTerminalTabKey`).
 */
function DockProviders(props: {
  readonly fileActions: Parameters<typeof MarkdownFileActionsContext.Provider>[0]["value"];
  readonly terminalProgramKey: (tabId: string) => string;
  readonly children: ReactNode;
}) {
  return (
    <DockTerminalProgramKeyContext value={props.terminalProgramKey}>
      <MarkdownFileActionsContext.Provider value={props.fileActions}>
        {props.children}
      </MarkdownFileActionsContext.Provider>
    </DockTerminalProgramKeyContext>
  );
}

const DockContainerBody = memo(function DockContainerBody(props: DockContainerProps) {
  const {
    actions,
    activeBottomSurface,
    activeMode,
    activeProjectId,
    appleProjectPath,
    projectExtraFolders,
    bottomPanelHeight,
    bottomPanelOpen,
    bottomPanelPresentation,
    bottomPanelDrawn,
    bottomPanelSurfaces,
    launchableBottomPanelSurfaces,
    bottomPanelTabs,
    canvasRevisionsByThread,
    folderlessProviderGroups,
    folderlessThreadReadCursorStore,
    checkoutThreadNavigationRevision,
    checkoutProviderGroups,
    folderProviderGroups,
    checkoutThreadController,
    checkoutThreadControllers,
    checkoutThreadId,
    codeDiffLayout,
    checkoutThreadView,
    displayedDockState,
    dockPresentationWidth,
    dockDrawn,
    sidePanelShown,
    dockReferences,
    dockToolButtons,
    emptyPanelAsked,
    panelHeld,
    dockResolution,
    dockResolveSurface,
    dockSidecarsByThread,
    dockTabs,
    dockThread,
    dockThreadHostId,
    dockThreadKey,
    dockThreadOnThisComputer,
    dockThreadTitle,
    isNarrow,
    navigatorDock,
    splitPrimaryMinimum,
    navigation,
    providerController,
    requestedAgentReview,
    requestedCodeReviewFile,
    requestedCitedFile,
    requestedAgentView,
    selectedProjectPullRequestKey,
    serverUrl,
    windowCapability,
    writtenDocumentsByThread,
  } = props;
  const subscribedCheckoutThreadController = useShownCheckoutThreadController(
    checkoutThreadControllers,
    checkoutThreadId,
  );
  const resolvedCheckoutThreadController =
    checkoutThreadController ?? subscribedCheckoutThreadController;
  const {
    agentRunClient,
    agentRunSettingsClient,
    androidToolchainClient,
    appleToolchainClient,
    browserAutomationClient,
    canvasClient,
    folderlessThreadClient,
    checkoutThreadClient,
    pullRequestReviewClient,
    nativeHarnessClient,
    planClient,
    shipClient,
  } = props.clients;

  const hostBridge = props.hostBridge;

  // A coordinator's workers, from the thread list this window already holds:
  // the Agents tool lists them and asks the host only for their runs.
  const checkoutProjectThreads = navigation.checkoutProjectThreads;
  const threadRows =
    activeMode === THREAD_ROUTE.checkout
      ? checkoutProjectThreads
      : activeMode === THREAD_ROUTE.folder
        ? navigation.folderPaneThreads
        : navigation.markedFolderlessThreadNavigation;
  const coordinatorThreadId =
    dockThread?.mode === THREAD_ROUTE.checkout ? dockThread.threadId : undefined;
  const openCitedFileForThread = actions.openCitedFileForThread;
  // A checkout thread's terminal in the dock opens a printed path in the
  // thread's Files tab, as a reply's cited file does.
  const dockFileActions = useMemo(
    () =>
      coordinatorThreadId === undefined
        ? undefined
        : {
            openCitedFile: (file: CitedFile) => openCitedFileForThread(coordinatorThreadId, file),
          },
    [coordinatorThreadId, openCitedFileForThread],
  );
  const coordinatorWorkers = useMemo(
    () =>
      coordinatorWorkersOf(checkoutProjectThreads, coordinatorThreadId, (worker) =>
        modelDisplayName(checkoutProviderGroups, worker),
      ),
    [checkoutProjectThreads, coordinatorThreadId, checkoutProviderGroups],
  );

  function threadUtility(surface: RightUtilityDockSurfaceId, utilityTab?: ThreadUtilityDockTab) {
    if (dockThread === undefined || dockThreadKey === undefined) return null;
    if (providerController === undefined) return null;
    // Each dock module owns its readiness: a terminal or file tool does not
    // wait on the transcript, and gating every utility on it made those panels
    // show "Loading thread" for work they never read.
    const { checkoutId } = dockThread;
    const sidecarThreadId = dockSidecarsByThread.get(dockThreadKey);
    const writtenDocument = writtenDocumentsByThread.get(dockThreadKey)?.current;
    const writtenDocumentPath = writtenDocument?.kind === "file" ? writtenDocument.path : undefined;
    const writtenCanvasId =
      writtenDocument?.kind === "canvas" ? writtenDocument.canvasId : undefined;
    const canvasRevision = canvasRevisionsByThread.get(dockThreadKey);
    const threadRunning = navigation.runningThreadIds.has(dockThread.threadId);
    return (
      // The Agents tool reads "Used by this thread" with the client the thread
      // pane's popover and Environment use, so the three give one figure.
      <ThreadUsageClientProvider value={props.clients.usageDashboardClient}>
        <ThreadUtilityDockContent
          key={`${dockThreadKey}:${utilityTab?.id ?? surface}`}
          onAgentBrowserRecovery={(reason) => {
            if (reason === "host-lends-no-browser") {
              void actions.openSettings();
              return;
            }
            requestThreadControl(
              dockThread.threadId,
              reason === "no-tool-transport" ? "provider" : "access",
            );
            if (
              dockThread.mode === THREAD_ROUTE.folder ||
              dockThread.mode === THREAD_ROUTE.checkout
            )
              actions.selectThread(dockThread.mode, dockThread.threadId);
          }}
          {...(surface === "decisions" && props.decisionAccess
            ? { decisionAccess: props.decisionAccess }
            : {})}
          agentRunClient={agentRunClient}
          agentRunSettingsClient={agentRunSettingsClient}
          {...(coordinatorWorkers === undefined
            ? {}
            : {
                coordinatorWorkers,
                onOpenCoordinatorWorker: (threadId: string) => {
                  // The shell opens a thread by its navigation id, which differs
                  // from the thread id for a thread on another computer.
                  const row = checkoutProjectThreads.find((thread) => thread.threadId === threadId);
                  if (row !== undefined)
                    actions.selectThread(THREAD_ROUTE.checkout, row.navigationId ?? row.threadId);
                },
              })}
          onReviewAgentChanges={(request) => {
            if (String(request.packet.parentThreadId) !== dockThread.threadId) return;
            actions.setSelectedProjectPullRequest(undefined);
            actions.openDockTab("review");
            actions.setRequestedAgentReview({ threadKey: dockThreadKey, request });
          }}
          {...(requestedCodeReviewFile?.threadKey === dockThreadKey
            ? {
                requestedCodeReviewFile: requestedCodeReviewFile.request,
                ...(props.onFullReview === undefined ? {} : { onFullReview: props.onFullReview }),
              }
            : {})}
          {...(requestedCitedFile?.threadKey === dockThreadKey
            ? { requestedCitedFile: requestedCitedFile.request }
            : {})}
          {...(requestedAgentReview?.threadKey === dockThreadKey
            ? {
                requestedAgentReview: requestedAgentReview.request,
                onAgentReviewBack: () => {
                  // A saved review returns where it was opened: the Agents page,
                  // or, from a subagent's own tab, that tab, still open beside it.
                  if (requestedAgentReview.fromSubagentTab === true) {
                    // The tab is in the workspace beside the dock. Only on a
                    // narrow window, where the dock is a modal over it, does
                    // returning to the tab mean closing the dock; a wide one
                    // keeps the person's other tools in view.
                    if (isNarrow) actions.closeDock();
                  } else {
                    actions.openSubagentInAgents(String(requestedAgentReview.request.packet.runId));
                  }
                  actions.setRequestedAgentReview(undefined);
                },
              }
            : {})}
          {...(requestedAgentView?.threadKey === dockThreadKey
            ? {
                requestedAgentView: requestedAgentView.view,
                onAgentViewRequestHandled: () => actions.setRequestedAgentView(undefined),
              }
            : {})}
          nativeHarnessClient={nativeHarnessClient}
          {...(appleProjectPath === undefined ? {} : { appleProjectPath })}
          {...(projectExtraFolders === undefined ? {} : { projectExtraFolders })}
          appleToolchainClient={appleToolchainClient}
          androidToolchainClient={androidToolchainClient}
          {...(browserAutomationClient === undefined ? {} : { browserAutomationClient })}
          {...(utilityTab?.browserContextId === undefined
            ? {}
            : { browserContextId: utilityTab.browserContextId })}
          canvasClient={canvasClient}
          folderlessThreadClient={folderlessThreadClient}
          folderlessThreadReadCursorStore={folderlessThreadReadCursorStore}
          checkoutThreadClient={checkoutThreadClient}
          onSelectProjectPullRequest={actions.selectProjectPullRequest}
          {...(dockThreadOnThisComputer
            ? {
                previewClient: props.clients.previewClient,
                ...(surface === "document" && props.cloudDocuments !== undefined
                  ? { cloudDocuments: props.cloudDocuments }
                  : {}),
                onOpenDocument: (document: LocalDocument) =>
                  actions.openLocalDocument(props.documentScope, document),
                ...(props.localDocuments === undefined
                  ? {}
                  : { localDocuments: props.localDocuments }),
                onOpenPreview: (target: PreviewTarget) => {
                  const { kind, checkoutThreadId, ...file } = target;
                  void actions.openPreview({
                    ...file,
                    ...(checkoutThreadId === undefined ? {} : { checkoutThreadId }),
                    mode: dockThread.mode,
                    title: target.displayName,
                    targetKind: kind,
                  });
                },
              }
            : {})}
          onOpenWorkFile={(request) => {
            void actions.openPreview({
              mode: THREAD_ROUTE.folder,
              title: request.displayName,
              targetId: request.targetId,
              projectId: request.projectId,
              hostId: request.hostId,
              targetKind: "file",
              opaqueRef: request.opaqueRef,
              displayName: request.displayName,
            });
          }}
          {...(dockThread.mode === THREAD_ROUTE.checkout &&
          resolvedCheckoutThreadController !== undefined
            ? { checkoutThreadController: resolvedCheckoutThreadController }
            : {})}
          {...(dockThread.mode === THREAD_ROUTE.checkout && checkoutThreadView !== undefined
            ? { checkoutThreadView }
            : {})}
          {...(codeDiffLayout === undefined ? {} : { codeDiffLayout })}
          folderlessProviderGroups={folderlessProviderGroups}
          checkoutProviderGroups={checkoutProviderGroups}
          folderProviderGroups={folderProviderGroups}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(navigatorDock === undefined ? {} : { navigator: navigatorDock })}
          planClient={planClient}
          pullRequestReviewClient={pullRequestReviewClient}
          shipClient={shipClient}
          {...(writtenDocumentPath === undefined ? {} : { writtenDocumentPath })}
          {...(writtenCanvasId === undefined ? {} : { writtenCanvasId })}
          {...(canvasRevision === undefined ? {} : { canvasRevision })}
          threadRunning={threadRunning}
          onOpenFile={(relativePath) => {
            if (dockThread.mode !== THREAD_ROUTE.checkout) return;
            void actions.openCodeSurface({
              kind: "code-file",
              threadId: decodeThreadId(dockThread.threadId),
              title: relativePath,
              relativePath,
            });
          }}
          {...(dockThread.mode !== THREAD_ROUTE.checkout
            ? {}
            : {
                ...(checkoutId === undefined
                  ? {}
                  : {
                      onReviewFile: (path: string) =>
                        actions.openReviewForThread(dockThread.threadId, { checkoutId, path }),
                    }),
                onOpenGit: () => {
                  void actions.openCodeSurface({
                    kind: "code-git",
                    threadId: decodeThreadId(dockThread.threadId),
                    title: "Git",
                  });
                },
              })}
          onBrowserContextCreated={(contextId) => {
            if (utilityTab === undefined || utilityTab.surface !== "browser") return;
            if (dockThreadKey === undefined) {
              actions.setFallbackDockState((current) =>
                updateUtilityTabBrowserContext(current, utilityTab.id, contextId),
              );
            } else {
              actions.setDockStatesByThread((current) =>
                updateThreadUtilityTabBrowserContext(
                  current,
                  dockThreadKey,
                  utilityTab.id,
                  contextId,
                ),
              );
            }
          }}
          onSidecarOpened={(sidecar: SideChatSidecar) => {
            actions.setDockSidecarsByThread((current) => {
              if (current.get(dockThreadKey) === sidecar.sidecarThreadId) return current;
              const next = new Map(current);
              next.set(dockThreadKey, sidecar.sidecarThreadId);
              return next;
            });
          }}
          providerController={providerController}
          {...(props.projects === undefined ? {} : { projects: props.projects })}
          onOpenSettings={(target) => void actions.openSettings(target)}
          onOpenProject={(projectId) => {
            const project = props.projects?.find((candidate) => candidate.id === projectId);
            if (project !== undefined)
              void actions.openProject(project.id, project.type, project.name);
          }}
          {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
          {...(props.projectTerminalClient === undefined
            ? {}
            : { projectTerminalClient: props.projectTerminalClient })}
          serverUrl={serverUrl}
          {...(selectedProjectPullRequestKey === undefined
            ? {}
            : { selectedProjectPullRequestKey })}
          {...(sidecarThreadId === undefined ? {} : { sidecarThreadId })}
          subject={{
            mode: dockThread.mode,
            threadId: dockThread.threadId,
            ...(dockThread.checkoutId === undefined ? {} : { checkoutId: dockThread.checkoutId }),
            ...(dockThreadHostId === undefined ? {} : { hostId: dockThreadHostId }),
            ...(activeProjectId === undefined ? {} : { projectId: activeProjectId }),
            ...(dockThreadTitle === undefined ? {} : { threadTitle: dockThreadTitle }),
          }}
          surface={surface}
          {...(utilityTab === undefined ? {} : { utilityTabId: utilityTab.id })}
          windowCapability={windowCapability}
        />
      </ThreadUsageClientProvider>
    );
  }

  function bottomToolContent(surface: RightUtilityDockSurfaceId) {
    if (surface === "terminal") {
      return (
        <TerminalSlot slot={BOTTOM_TERMINAL_SLOT}>
          <TerminalTabCloseContext value={() => actions.closeBottomPanelTab("terminal")}>
            {threadUtility(surface)}
          </TerminalTabCloseContext>
        </TerminalSlot>
      );
    }
    return threadUtility(surface);
  }

  // The pages' icons for the tab row, read from what the host already holds
  // (no new picture, so next to free). A page the read does not list keeps the globe.
  const browserTabCount = displayedDockState.tabs.filter((tab) => tab.surface === "browser").length;
  const pageIconSnapshot = useBrowserThreadSnapshot({
    client: browserAutomationClient,
    enabled:
      browserAutomationClient !== undefined && dockThread !== undefined && browserTabCount > 0,
    liveOnly: false,
    picture: false,
    threadId: decodeBrowserThreadId(dockThread?.threadId ?? NO_THREAD),
  });
  // Only the thread's own tab follows its shared page. A fresh tab has no
  // title or favicon to borrow from that page while it waits for an address.
  const pageContexts = new Map(
    displayedDockState.tabs
      .filter((tab) => tab.surface === "browser")
      .map((tab) => [
        tab.id,
        tab.browserContextId ??
          (tab.id === "browser" ? pageIconSnapshot?.context?.contextId : undefined),
      ]),
  );
  const pageObservation = (tabId: string) => {
    const contextId = pageContexts.get(tabId);
    if (contextId === undefined) return undefined;
    const listed = pageIconSnapshot?.contexts?.find(
      (entry) => String(entry.context.contextId) === contextId,
    )?.observation;
    if (listed !== undefined) return listed;
    // A page opened from a new Browser tab is the thread's current context,
    // which the list of the thread's other contexts does not repeat: the tab
    // kept the name "New tab" over the page it was showing.
    return pageIconSnapshot?.context !== undefined &&
      String(pageIconSnapshot.context.contextId) === contextId
      ? pageIconSnapshot.observation
      : undefined;
  };
  // The pages' icons also come straight from the window's own desktop bridge:
  // a page the server never peeked still shows its icon, and the read carries
  // no image for a page that declared none.
  const browserContextIds = [
    ...new Set(Array.from(pageContexts.values()).filter((id) => id !== undefined)),
  ];
  const browserTabIcons = useBrowserSurfaceTabIcons({
    contextIds: browserContextIds,
    hostBridge,
    refreshKey: pageIconSnapshot,
    threadId: dockThread?.threadId,
  });
  const hostReadsIcons = hostBridge?.readBrowserSurfaceTabIcons !== undefined;
  const pageIcon = (tabId: string): PageIconState | undefined => {
    const contextId = pageContexts.get(tabId);
    if (contextId !== undefined && hostReadsIcons) {
      const icons = browserTabIcons.get(contextId);
      if (icons !== undefined) {
        // The window's own read is authoritative: when it answers, an absent
        // image means the page declared no icon — no stale peeked icon is
        // allowed to dress it instead.
        return {
          ...(icons.activeTabId === undefined ? {} : { src: icons.icons.get(icons.activeTabId) }),
          ...(icons.sleeping === true ? { muted: true } : {}),
        };
      }
    }
    // Older hosts without the tab-icon route, and contexts this window does
    // not own (an agent's pages), only know the server's peeked icon.
    const observed = pageObservation(tabId)?.faviconDataUrl;
    return observed === undefined ? undefined : { src: observed };
  };
  // The tab's name is what the page shows: the pane's live title, else its
  // host; the server's last read only for a tab whose pane has not reported.
  const livePages = useBrowserTabPages();
  const pageThreadId = dockThread?.threadId;
  // Pruned against the stored tabs: the displayed list leaves out tabs the
  // bottom panel holds, and a mounted pane would not republish a forgotten name.
  const storedDockTabs = props.storedDockTabs;
  useEffect(() => {
    if (pageThreadId === undefined) return;
    forgetClosedBrowserTabs(pageThreadId, storedDockTabs);
  }, [pageThreadId, storedDockTabs]);
  const pageTitle = (tabId: string): string | undefined => {
    const live =
      pageThreadId === undefined ? undefined : browserTabPageOf(livePages, pageThreadId, tabId);
    if (live === undefined && pageContexts.get(tabId) === undefined) return undefined;
    return browserTabName(live, pageObservation(tabId));
  };

  const agentContexts = useAgentDrivenContexts(hostBridge);
  const pageUsedByAgent = (tabId: string): boolean => {
    const contextId = pageContexts.get(tabId);
    return contextId !== undefined && agentContexts.has(contextId);
  };
  const pagePair = shownPagePair(environmentApart(displayedDockState));

  const terminalProgramKey = useCallback(
    (tabId: string) => dockTerminalTabKey(tabId, pageThreadId),
    [pageThreadId],
  );
  // A Files tool asks about its drafts, and a Terminal that stops its shell
  // as it closes (one the + added, any in Work) about a busy program, before
  // the tab goes; a checkout thread's own Terminal keeps its shell and just goes.
  const closeDockTab = (tabId: string) => {
    const closed = displayedDockState.tabs.find((tab) => tab.id === tabId);
    actions.closeToolTab(closed?.surface, () => actions.closeDockTab(tabId), [tabId]);
  };
  return (
    <DockProviders fileActions={dockFileActions} terminalProgramKey={terminalProgramKey}>
      <RightUtilityDock
        {...(displayedDockState.active === undefined
          ? {}
          : { activeTabId: displayedDockState.active })}
        agents={
          bottomPanelOpen && activeBottomSurface?.id === "agents"
            ? undefined
            : threadUtility("agents")
        }
        browser={
          bottomPanelOpen && activeBottomSurface?.id === "browser"
            ? undefined
            : threadUtility("browser")
        }
        document={
          bottomPanelOpen && activeBottomSurface?.id === "document"
            ? undefined
            : threadUtility("document")
        }
        review={
          bottomPanelOpen && activeBottomSurface?.id === "review"
            ? undefined
            : threadUtility("review")
        }
        delivery={
          bottomPanelOpen && activeBottomSurface?.id === "delivery"
            ? undefined
            : threadUtility("delivery")
        }
        isNarrow={isNarrow}
        primaryMinimum={splitPrimaryMinimum}
        files={
          bottomPanelOpen && activeBottomSurface?.id === "files"
            ? undefined
            : threadUtility("files")
        }
        iosSimulator={
          bottomPanelOpen && activeBottomSurface?.id === "ios-simulator"
            ? undefined
            : threadUtility("ios-simulator")
        }
        androidEmulator={
          bottomPanelOpen && activeBottomSurface?.id === "android-emulator"
            ? undefined
            : threadUtility("android-emulator")
        }
        desktop={threadUtility("desktop")}
        debug={threadUtility("debug")}
        vitals={threadUtility("vitals")}
        artifacts={
          bottomPanelOpen && activeBottomSurface?.id === "artifacts"
            ? undefined
            : threadUtility("artifacts")
        }
        tasks={threadUtility("tasks")}
        decisions={threadUtility("decisions")}
        onClose={actions.closeDock}
        onCloseTab={closeDockTab}
        onCommitWidth={(width) => {
          actions.setPreviewContextWidth(width);
          actions.setDockWidthChosen(true);
          void actions.updateSettings({ contextSidebarWidth: width });
        }}
        onCancelWidthPreview={() => actions.setPreviewContextWidth(undefined)}
        onPreviewWidth={actions.setPreviewContextWidth}
        onSelectSurface={actions.selectDockTab}
        open={dockDrawn}
        plan={
          bottomPanelOpen && activeBottomSurface?.id === "plan" ? undefined : threadUtility("plan")
        }
        resolution={dockResolution}
        renderTab={(descriptor) => {
          const utilityTab = displayedDockState.tabs.find((tab) => tab.id === descriptor.id);
          if (utilityTab === undefined) return null;
          if (utilityTab.surface === "environment") {
            return threadUtility("environment", utilityTab);
          }
          if (utilityTab.surface === "pull-request" && utilityTab.pullRequest !== undefined) {
            const pullRequest = utilityTab.pullRequest;
            const linkedToActiveCheckoutThread =
              dockThread?.mode === THREAD_ROUTE.checkout &&
              pullRequestLinkedToThread(
                navigation.checkoutProjectThreads,
                dockThread.threadId,
                pullRequest,
              );
            return (
              <HostPullRequestReviewModule
                key={utilityTab.id}
                checkoutThreadClient={checkoutThreadClient}
                layout="side-panel"
                repositoryHost={projectRepositoryHost(props.projects ?? [], pullRequest.projectId)}
                onSendLineNotes={actions.sendPullRequestLineNotes}
                pullRequestReviewClient={pullRequestReviewClient}
                onOpenReviewThread={actions.openProjectPullRequestThread}
                onOpenLinkedThread={(thread) =>
                  actions.openLinkedProjectPullRequestThread(thread, pullRequest.projectId)
                }
                {...(linkedToActiveCheckoutThread && dockThread?.mode === THREAD_ROUTE.checkout
                  ? {
                      onUnlinkFromThread: () =>
                        actions.unlinkThreadPullRequest(
                          decodeThreadId(dockThread.threadId),
                          pullRequest,
                        ),
                    }
                  : {})}
                query={pullRequest}
              />
            );
          }
          if (utilityTab.surface === "terminal") {
            return (
              <TerminalSlot slot={dockTerminalSlot(utilityTab.id)}>
                <TerminalTabCloseContext value={() => closeDockTab(utilityTab.id)}>
                  {threadUtility("terminal", utilityTab)}
                </TerminalTabCloseContext>
              </TerminalSlot>
            );
          }
          return threadUtility(utilityTab.surface, utilityTab);
        }}
        navigator={
          bottomPanelOpen && activeBottomSurface?.id === "navigator"
            ? undefined
            : threadUtility("navigator")
        }
        sideChat={
          bottomPanelOpen && activeBottomSurface?.id === "side-chat"
            ? undefined
            : threadUtility("side-chat")
        }
        {...(bottomPanelOpen && activeBottomSurface?.id === "terminal"
          ? {}
          : { terminal: threadUtility("terminal") })}
        tests={
          bottomPanelOpen && activeBottomSurface?.id === "tests"
            ? undefined
            : threadUtility("tests")
        }
        pageIcon={pageIcon}
        pageTitle={pageTitle}
        pageUsedByAgent={pageUsedByAgent}
        tabs={dockTabs}
        panel={{
          ...(displayedDockState.split === undefined ? {} : { split: displayedDockState.split }),
          ...(pagePair === undefined ? {} : { pagePair }),
          ...(displayedDockState.browserPage === undefined
            ? {}
            : { browserPage: displayedDockState.browserPage }),
          narrow: isNarrow,
          asked: emptyPanelAsked,
          ...(panelHeld ? { held: true } : {}),
          onMoveTab: actions.moveDockTab,
          onShowBeside: actions.showDockTabBeside,
          onShowAlone: actions.showDockTabAlone,
          onPagesSideBySide: actions.showDockPagesSideBySide,
          onResizeSplit: actions.resizeDockSplit,
          bottomSurfaces: bottomPanelSurfaces.map((surface) => surface.id),
          onMoveToBottom: actions.openBottomTool,
          ...(dockThread === undefined
            ? {}
            : { onMinimizeBrowser: actions.minimizeBrowserToPictureInPicture }),
          resolveSurface: dockResolveSurface,
          add: {
            // Environment has its own button in the thread's header, apart
            // from the tools; the narrow window's sheet lists it with them.
            tools: allDockToolButtons(dockToolButtons).filter(
              (tool) => tool !== dockToolButtons.environment,
            ),
            references: dockReferences,
            onChoose: actions.chooseDockTool,
          },
          ...(dockThread === undefined
            ? {}
            : {
                thread: {
                  threadId: dockThread.threadId,
                  row: threadRows.find((row) => row.threadId === dockThread.threadId),
                  loadBoard:
                    activeMode === THREAD_ROUTE.checkout ? actions.loadCodeBoard : undefined,
                  changeRevision: checkoutThreadNavigationRevision,
                  onOpenPullRequest: actions.selectProjectPullRequestIdentity,
                },
              }),
        }}
        width={dockPresentationWidth}
      />
      {bottomPanelDrawn && activeBottomSurface !== undefined ? (
        <BottomUtilityPanel
          activeSurface={activeBottomSurface}
          content={bottomToolContent(activeBottomSurface.id)}
          height={bottomPanelHeight}
          launchableSurfaces={launchableBottomPanelSurfaces}
          onClose={(surface) => {
            if (surface === undefined) {
              actions.closeBottomPanel();
              return;
            }
            actions.closeToolTab(surface, () => actions.closeBottomPanelTab(surface));
          }}
          onCommitHeight={(height) => {
            actions.setPreviewBottomPanelHeight(undefined);
            actions.persistBottomPanelPresentation({
              ...bottomPanelPresentation,
              height,
              open: true,
            });
          }}
          onMoveToSide={actions.moveBottomToolToSide}
          // The card it minimizes to shows only while the side panel is hidden.
          {...(dockThread === undefined || sidePanelShown
            ? {}
            : { onMinimizeBrowser: actions.minimizeBottomBrowserToPictureInPicture })}
          onOpenTool={actions.openBottomTool}
          onPreviewHeight={actions.setPreviewBottomPanelHeight}
          tabs={bottomPanelTabs}
        />
      ) : null}
    </DockProviders>
  );
});

/**
 * The dock plus the focused-tool publication its inner panes register on: kept
 * as the outer wrapper so callers pass `focusedTool` like any other prop and
 * never wrap the body themselves.
 */
export function DockContainer(
  props: DockContainerProps & { readonly focusedTool: FocusedDockTool },
) {
  const { focusedTool, ...rest } = props;
  return (
    <FocusedDockToolContext.Provider value={focusedTool}>
      <DockContainerBody {...rest} />
    </FocusedDockToolContext.Provider>
  );
}
