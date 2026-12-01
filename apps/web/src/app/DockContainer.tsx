import { coordinatorWorkersOf } from "../agents/coordinatorWorkers";
import { BOTTOM_TERMINAL_SLOT, dockTerminalSlot, TerminalSlot } from "../shell/terminalSlot";
import { confirmFilesClose, filesCloseScope } from "../code/filesCloseGuard";
import { requestThreadControl } from "../composer/threadControlNavigation";
import type { CodeReviewFileRequest } from "../code/codeReviewNavigation";
import type { CitedFile } from "../markdown/citedFile";
import type { ChatThreadId } from "@octant/contracts/chat";
import { decodeBrowserThreadId } from "@octant/contracts/browser-automation";
import { useBrowserThreadSnapshot } from "../threadActivity/useBrowserThreadSnapshot";
import { useBrowserSurfaceTabIcons } from "../browser/tabIcons";
import {
  decodeCodeThreadId,
  type CodeCheckoutId,
  type CodeBootstrap,
  type CodeThreadView,
} from "@octant/contracts/code";
import type { CodeProjectPullRequestDetailQuery, ProjectSummary } from "@octant/contracts";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ContextInspectorSnapshot } from "@octant/contracts/context-rpc";
import type { OctantMode } from "@octant/contracts/modes";
import type { ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { buildModelPickerGroups } from "@octant/domain";
import type { SideChatSidecar } from "@octant/contracts";
import { memo, useEffect, useMemo, useRef } from "react";
import { useMinuteTick } from "../polling/useMinuteTick";
import type { AgentRunViewRequest } from "../agents/AgentRunHierarchy";
import type { createChatReadCursorStore } from "../chat/useChatController";
import type { CodeController } from "../code/useCodeController";
import { composerContextOccupancy } from "../context/composerContextMeterReading";
import type { ComposerContextMeterProvider } from "../context/composerContextMeterScope";
import { HostPullRequestReviewModule } from "../dockModules/HostPullRequestReviewModule";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import { modelDisplayName } from "../providers/providerModelLabel";
import type { ProviderController } from "../providers/useProviderController";
import { BottomUtilityPanel } from "../shell/BottomUtilityPanel";
import { FocusedDockToolContext, type FocusedDockTool } from "../shell/dockBarControls";
import { DockBrowserCard } from "../shell/DockBrowserCard";
import {
  browserTabName,
  browserTabPageOf,
  forgetClosedBrowserTabs,
  useBrowserTabPages,
} from "../browser/browserTabPages";
import { PageFavicon, type PageIconState } from "../shell/PageFavicon";
import { dockShelfEntries, type DockShelfEntry } from "../shell/DockShelf";
import type { DockCardControls } from "../shell/RightUtilityDockSurface";
import { DockTerminalCard } from "../shell/DockTerminalCard";
import { dismissLiveBrowserCard, useAgentBrowserCard } from "../threadActivity/browserCardActivity";
import { DockThreadOverviewContent } from "../shell/DockThreadOverviewContent";
import { runningNowThreads } from "../shell/dockThreadOverviewModel";
import { remoteAccessAdministrationOf, type OctantHostBridge } from "../shell/hostBridge";
import type { DockToolButtonsModel } from "../shell/dockToolButtonsModel";
import type { DockUtilityLauncherReference } from "../shell/DockUtilityLauncher";
import { RightUtilityDock } from "../shell/RightUtilityDock";
import type {
  RightUtilityDockResolution,
  RightUtilityDockSurfaceDescriptor,
  RightUtilityDockSurfaceId,
} from "../shell/rightUtilityDockModel";
import {
  minimisedUtilityTabIds,
  updateThreadUtilityTabBrowserContext,
  updateUtilityTabBrowserContext,
  type ThreadUtilityDockKey,
  type ThreadUtilityDockState,
  type ThreadUtilityDockTab,
} from "../shell/rightUtilityDockSelection";
import { ThreadUtilityDockContent } from "../shell/ThreadUtilityDockContent";
import type { useThreadUtilityPresentation } from "../shell/useThreadUtilityPresentation";
import type { describeUtilityTabs } from "../shell/utilityTabs";
import type { WrittenDocumentOffers } from "../shell/writtenDocuments";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { ShellActions } from "./shellActions";
import type { ShellNavigationModel } from "./shellNavigationModel";

/** What the dock's thread overview says about the thread, selected down to the words it shows. */
export interface DockOverviewThread {
  readonly access: string | undefined;
  readonly modelId: ProviderModelId;
  readonly projectId: ProjectId;
  readonly providerInstanceId: ProviderInstanceId;
}

export interface DockContainerProps {
  readonly actions: Pick<
    ShellActions,
    | "addDockTab"
    | "closeBottomPanel"
    | "closeBottomPanelTab"
    | "closeDock"
    | "closeDockTab"
    | "hideDockCard"
    | "hideDockTile"
    | "minimiseDockTool"
    | "restoreDockTool"
    | "previewDockCardPage"
    | "runDockToolMenu"
    | "toggleDockTool"
    | "moveDockTile"
    | "placeDockTile"
    | "openDockTabBeside"
    | "loadCodeBoard"
    | "mergeProjectPullRequest"
    | "openBottomTool"
    | "resizeDockTileColumn"
    | "resizeDockTileColumns"
    | "showDockTabAlone"
    | "showDockTabBelow"
    | "showDockTabBeside"
    | "openCodeSurface"
    | "openDockTab"
    | "openLinkedProjectPullRequestThread"
    | "openPreview"
    | "openProjectPullRequestChat"
    | "openSettings"
    | "openSubagent"
    | "openSubagentInAgents"
    | "persistBottomPanelPresentation"
    | "selectChatThread"
    | "selectCodeThread"
    | "selectDockTab"
    | "selectProjectPullRequest"
    | "selectProjectPullRequestIdentity"
    | "selectWorkThread"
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
    | "openWrittenDocument"
    | "updateSettings"
  >;
  readonly activeBottomSurface?: RightUtilityDockSurfaceDescriptor;
  readonly activeCodeThreadUsageFallback: Parameters<
    typeof ComposerContextMeterProvider
  >[0]["fallback"];
  readonly activeMode: OctantMode;
  readonly activeProjectId?: ProjectId;
  readonly appleProjectPath?: string;
  readonly projectExtraFolders?: ReadonlyArray<string>;
  readonly bottomPanelHeight: number;
  readonly bottomPanelOpen: boolean;
  readonly bottomPanelPresentation: ReturnType<
    typeof useThreadUtilityPresentation
  >["bottomPanelPresentation"];
  readonly bottomPanelPresentedOpen: boolean;
  readonly bottomPanelSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly bottomPanelTabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly canvasRevisionsByThread: ReadonlyMap<ThreadUtilityDockKey, string>;
  readonly chatReadCursorStore: ReturnType<typeof createChatReadCursorStore>;
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  readonly codeNavigationRevision: number;
  readonly codeProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  /**
   * The active Code thread's controller, handed over only while a tool that
   * reads it is on screen. The controller is a new object on every event of a
   * streaming turn; with the overview or nothing showing, no tool is mounted
   * to read it, and withholding it is what lets the dock sit still.
   */
  readonly codeThreadController?: CodeController;
  /** Settings › Code's diff layout, for the Review tool's default. */
  readonly codeDiffLayout?: CodeBootstrap["settings"]["defaultDiffLayout"];
  /** The active Code thread as its controller read it, only while a tool that shows it is open. */
  readonly codeThreadView?: CodeThreadView;
  readonly contextSnapshot?: ContextInspectorSnapshot;
  readonly displayedDockState: ThreadUtilityDockState;
  /** The thread's stored tabs, dock and bottom panel; absent until its state has loaded. */
  readonly storedDockTabs?: ReadonlyArray<{ readonly id: string; readonly surface: string }>;
  readonly dockPresentationWidth: number;
  readonly dockPresentedOpen: boolean;
  /** The pull requests the thread is about, listed in More tools. */
  readonly dockReferences: ReadonlyArray<DockUtilityLauncherReference>;
  /** What the row of tool buttons shows and does; see `buildDockToolButtons`. */
  readonly dockToolButtons: DockToolButtonsModel;
  readonly dockResolution: RightUtilityDockResolution;
  /** Whether one tool could be shown for the pane, so each tile answers for itself. */
  readonly dockResolveSurface: (surface: RightUtilityDockSurfaceId) => RightUtilityDockResolution;
  readonly dockSidecarsByThread: ReadonlyMap<ThreadUtilityDockKey, ChatThreadId>;
  readonly dockTabs: ReturnType<typeof describeUtilityTabs>;
  readonly dockThread?: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly checkoutId?: CodeCheckoutId;
  };
  /** The host id of the dock's thread, resolved as workspace thread tabs carry it. */
  readonly dockThreadHostId?: string;
  readonly dockThreadHost?: string;
  /** Whether the dock's thread runs on this computer rather than a paired one. */
  readonly dockThreadOnThisComputer: boolean;
  readonly dockThreadKey?: ThreadUtilityDockKey;
  readonly hostBridge?: OctantHostBridge;
  readonly isNarrow: boolean;
  /** What the panes of a split keep between them beside the dock. */
  readonly splitPrimaryMinimum?: number | undefined;
  readonly navigation: ShellNavigationModel;
  readonly overviewThread?: DockOverviewThread;
  readonly projectNames: ReadonlyMap<string, string>;
  /** The Project catalogue a docked Code tool resolves its thread's Project from. */
  readonly projects?: ReadonlyArray<ProjectSummary>;
  readonly projectClient?: ProjectClient;
  readonly projectPullRequestReviewOpen: boolean;
  /** Like `codeThreadController`: only while a tool is on screen. */
  readonly providerController?: ProviderController;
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
  readonly selectedProjectPullRequest?: CodeProjectPullRequestDetailQuery;
  readonly selectedProjectPullRequestKey?: string;
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly writtenDocumentsByThread: ReadonlyMap<ThreadUtilityDockKey, WrittenDocumentOffers>;
}

/**
 * The right utility dock and the bottom utility panel: the thread's tools,
 * its overview when no tool is chosen, and the pull-request review. Both read
 * selected facts about the dock's thread rather than the thread's controller,
 * so a streaming turn re-renders them only while a tool that shows the turn
 * is open.
 */
const NO_THREAD = "00000000-0000-4000-8000-000000000000";

const DockContainerBody = memo(function DockContainerBody(props: DockContainerProps) {
  const {
    actions,
    activeBottomSurface,
    activeCodeThreadUsageFallback,
    activeMode,
    activeProjectId,
    appleProjectPath,
    projectExtraFolders,
    bottomPanelHeight,
    bottomPanelOpen,
    bottomPanelPresentation,
    bottomPanelPresentedOpen,
    bottomPanelSurfaces,
    bottomPanelTabs,
    canvasRevisionsByThread,
    chatReadCursorStore,
    codeNavigationRevision,
    codeProviderGroups,
    codeThreadController,
    codeDiffLayout,
    codeThreadView,
    contextSnapshot,
    displayedDockState,
    dockPresentationWidth,
    dockPresentedOpen,
    dockReferences,
    dockToolButtons,
    dockResolution,
    dockResolveSurface,
    dockSidecarsByThread,
    dockTabs,
    dockThread,
    dockThreadHostId,
    dockThreadHost,
    dockThreadKey,
    dockThreadOnThisComputer,
    isNarrow,
    splitPrimaryMinimum,
    navigation,
    overviewThread,
    projectNames,
    projectPullRequestReviewOpen,
    providerController,
    requestedAgentReview,
    requestedCodeReviewFile,
    requestedCitedFile,
    requestedAgentView,
    selectedProjectPullRequest,
    selectedProjectPullRequestKey,
    serverUrl,
    windowCapability,
    writtenDocumentsByThread,
  } = props;
  // A Files close prompt resolves after focus may have moved the dock to
  // another thread; the answer must never act on that other thread's tabs.
  const dockThreadKeyRef = useRef(dockThreadKey);
  dockThreadKeyRef.current = dockThreadKey;
  // Relative-time labels tick here, so the minute re-renders this subtree
  // rather than the whole shell.
  const now = useMinuteTick().getTime();
  const {
    agentRunClient,
    agentRunSettingsClient,
    androidToolchainClient,
    appleToolchainClient,
    browserAutomationClient,
    canvasClient,
    chatClient,
    codeClient,
    pullRequestReviewClient,
    nativeHarnessClient,
    planClient,
    shipClient,
  } = props.clients;

  // The pull requests the active Code thread is already about, offered where a
  // reader adds a tab. Read from the same catalogue the Environment panel uses,
  // so the two never disagree.
  // This computer's listener, administered only from the desktop app's own
  // window; the host refuses these actions for a paired client, which never
  // holds the bridge.
  const hostBridge = props.hostBridge;
  const remoteAccessAdministration = useMemo(
    () => remoteAccessAdministrationOf(hostBridge),
    [hostBridge],
  );

  // A coordinator's workers, from the thread list this window already holds:
  // the Agents tool lists them and asks the host only for their runs.
  const codeProjectThreads = navigation.codeProjectThreads;
  const coordinatorThreadId = dockThread?.mode === "code" ? dockThread.threadId : undefined;
  const coordinatorWorkers = useMemo(
    () =>
      coordinatorWorkersOf(codeProjectThreads, coordinatorThreadId, (worker) =>
        modelDisplayName(codeProviderGroups, worker),
      ),
    [codeProjectThreads, coordinatorThreadId, codeProviderGroups],
  );

  function threadUtility(surface: RightUtilityDockSurfaceId, utilityTab?: ThreadUtilityDockTab) {
    if (dockThread === undefined || dockThreadKey === undefined) return null;
    if (providerController === undefined) return null;
    // Each dock module owns its readiness: a terminal or file tool does not
    // wait on the transcript, and gating every utility on it made those panels
    // show "Loading thread" for work they never read.
    const sidecarThreadId = dockSidecarsByThread.get(dockThreadKey);
    const writtenDocument = writtenDocumentsByThread.get(dockThreadKey)?.current;
    const writtenDocumentPath = writtenDocument?.kind === "file" ? writtenDocument.path : undefined;
    const writtenCanvasId =
      writtenDocument?.kind === "canvas" ? writtenDocument.canvasId : undefined;
    const canvasRevision = canvasRevisionsByThread.get(dockThreadKey);
    const threadRunning = navigation.runningThreadIds.has(dockThread.threadId);
    return (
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
          if (dockThread.mode === "work") actions.selectWorkThread(dockThread.threadId);
          else if (dockThread.mode === "code") actions.selectCodeThread(dockThread.threadId);
        }}
        agentRunClient={agentRunClient}
        agentRunSettingsClient={agentRunSettingsClient}
        {...(coordinatorWorkers === undefined
          ? {}
          : {
              coordinatorWorkers,
              onOpenCoordinatorWorker: (threadId: string) => {
                // The shell opens a thread by its navigation id, which differs
                // from the thread id for a thread on another computer.
                const row = codeProjectThreads.find((thread) => thread.threadId === threadId);
                if (row !== undefined) actions.selectCodeThread(row.navigationId ?? row.threadId);
              },
            })}
        onReviewAgentChanges={(request) => {
          if (String(request.packet.parentThreadId) !== dockThread.threadId) return;
          actions.setSelectedProjectPullRequest(undefined);
          actions.openDockTab("review");
          actions.setRequestedAgentReview({ threadKey: dockThreadKey, request });
        }}
        {...(requestedCodeReviewFile?.threadKey === dockThreadKey
          ? { requestedCodeReviewFile: requestedCodeReviewFile.request }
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
        chatClient={chatClient}
        chatReadCursorStore={chatReadCursorStore}
        codeClient={codeClient}
        onSelectProjectPullRequest={actions.selectProjectPullRequest}
        onOpenWorkFile={(request) => {
          void actions.openPreview({
            mode: "work",
            title: request.displayName,
            targetId: request.targetId,
            projectId: request.projectId,
            hostId: request.hostId,
            targetKind: "file",
            opaqueRef: request.opaqueRef,
            displayName: request.displayName,
          });
        }}
        {...(dockThread.mode === "code" && codeThreadController !== undefined
          ? { codeController: codeThreadController }
          : {})}
        {...(dockThread.mode === "code" && codeThreadView !== undefined ? { codeThreadView } : {})}
        {...(codeDiffLayout === undefined ? {} : { codeDiffLayout })}
        codeProviderGroups={codeProviderGroups}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        planClient={planClient}
        pullRequestReviewClient={pullRequestReviewClient}
        shipClient={shipClient}
        {...(writtenDocumentPath === undefined ? {} : { writtenDocumentPath })}
        {...(writtenCanvasId === undefined ? {} : { writtenCanvasId })}
        {...(canvasRevision === undefined ? {} : { canvasRevision })}
        threadRunning={threadRunning}
        onOpenFile={(relativePath) => {
          if (dockThread.mode !== "code") return;
          void actions.openCodeSurface({
            kind: "code-file",
            threadId: decodeCodeThreadId(dockThread.threadId),
            title: relativePath,
            relativePath,
          });
        }}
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
        {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
        serverUrl={serverUrl}
        {...(selectedProjectPullRequestKey === undefined ? {} : { selectedProjectPullRequestKey })}
        {...(sidecarThreadId === undefined ? {} : { sidecarThreadId })}
        subject={{
          mode: dockThread.mode,
          threadId: dockThread.threadId,
          ...(dockThread.checkoutId === undefined ? {} : { checkoutId: dockThread.checkoutId }),
          ...(dockThreadHostId === undefined ? {} : { hostId: dockThreadHostId }),
          ...(activeProjectId === undefined ? {} : { projectId: activeProjectId }),
        }}
        surface={surface}
        {...(utilityTab === undefined ? {} : { utilityTabId: utilityTab.id })}
        windowCapability={windowCapability}
      />
    );
  }

  function bottomToolContent(surface: RightUtilityDockSurfaceId) {
    if (surface === "review" && projectPullRequestReviewOpen && selectedProjectPullRequest) {
      return (
        <HostPullRequestReviewModule
          key={`${String(selectedProjectPullRequest.projectId)}:${selectedProjectPullRequest.repositoryOwner}/${selectedProjectPullRequest.repositoryName}#${selectedProjectPullRequest.number}`}
          codeClient={codeClient}
          onMerge={actions.mergeProjectPullRequest}
          onSendLineNotes={actions.sendPullRequestLineNotes}
          pullRequestReviewClient={pullRequestReviewClient}
          onOpenChat={actions.openProjectPullRequestChat}
          onOpenLinkedThread={(thread) =>
            actions.openLinkedProjectPullRequestThread(thread, selectedProjectPullRequest.projectId)
          }
          query={selectedProjectPullRequest}
        />
      );
    }
    if (surface === "terminal") {
      return <TerminalSlot slot={BOTTOM_TERMINAL_SLOT}>{threadUtility(surface)}</TerminalSlot>;
    }
    return threadUtility(surface);
  }

  // The overview shows only while no tool is chosen, so its facts are gathered
  // from rows the window already holds.
  const dockOverview = (() => {
    if (!dockPresentedOpen || dockResolution.kind !== "closed") return undefined;
    if (dockThread === undefined) return undefined;
    // Chat's Agents-only dock has no Work or Code thread overview.
    const mode = activeMode;
    if (mode === "chat") return undefined;
    const thread = overviewThread;
    const projectName =
      thread === undefined ? undefined : projectNames.get(String(thread.projectId));
    const occupancy = composerContextOccupancy({
      snapshot: contextSnapshot,
      fallback: mode === "code" ? activeCodeThreadUsageFallback : undefined,
    });
    const codeRow =
      mode === "code"
        ? navigation.codeProjectThreads.find((row) => row.threadId === dockThread.threadId)
        : undefined;
    return (
      <DockThreadOverviewContent
        boardRevision={codeNavigationRevision}
        {...(occupancy === undefined
          ? {}
          : { context: { label: occupancy.label, percent: occupancy.percent } })}
        {...(codeRow?.checkoutChip === undefined
          ? {}
          : { branchFallback: codeRow.checkoutChip.label })}
        {...(dockThreadHost === undefined ? {} : { host: dockThreadHost })}
        loadBoard={actions.loadCodeBoard}
        mode={mode}
        onOpenEnvironment={() => actions.addDockTab("environment")}
        onOpenReview={() => actions.addDockTab("review")}
        onOpenRunning={(running) => {
          if (running.mode === "chat") actions.selectChatThread(running.threadId);
          else if (running.mode === "work") actions.selectWorkThread(running.threadId);
          else actions.selectCodeThread(running.threadId);
        }}
        projectId={thread?.projectId}
        projectName={projectName}
        agentRunClient={agentRunClient}
        documents={
          dockThreadKey === undefined
            ? undefined
            : writtenDocumentsByThread.get(dockThreadKey)?.documents
        }
        onOpenDocument={actions.openWrittenDocument}
        onOpenRemoteAccessSettings={() => void actions.openSettings({ section: "remote-access" })}
        onOpenSubagent={actions.openSubagent}
        {...(dockThreadOnThisComputer && remoteAccessAdministration !== undefined
          ? { remoteAccess: remoteAccessAdministration }
          : {})}
        serverUrl={serverUrl}
        windowCapability={windowCapability}
        running={runningNowThreads({
          rows: {
            chat: navigation.markedChatNavigation,
            work: navigation.workProjectThreads,
            code: navigation.codeProjectThreads,
          },
          active: { mode, threadId: dockThread.threadId },
          projectNames,
          now,
        })}
        threadId={dockThread.threadId}
        // Only a worktree Octant made is a worktree to the person: the
        // Project's own folder also carries a chip (as an existing checkout).
        worktree={codeRow?.checkoutChip?.checkoutKind === "managed-worktree"}
      />
    );
  })();

  // The shelf: a card for each minimised tool, and for the agent's live Browser
  // while it is out of sight. A Browser card is only a preview: it never counts
  // as the Browser being in sight, which is the pane's and the tiles' to say.
  const agentBrowserContext = useAgentBrowserCard(
    activeMode === "chat" ? undefined : dockThread?.threadId,
  );
  const agentBrowserLive = agentBrowserContext !== undefined;
  const shelfEntries = useMemo(
    () =>
      dockShelfEntries(displayedDockState, {
        agentBrowserLive,
        terminalPossible: activeMode === "code",
      }),
    [activeMode, agentBrowserLive, displayedDockState],
  );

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
  const pageObservation = (tabId: string) => {
    const contextId = displayedDockState.tabs.find((tab) => tab.id === tabId)?.browserContextId;
    if (contextId === undefined) return pageIconSnapshot?.observation;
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
    ...new Set(
      displayedDockState.tabs.flatMap((tab) => {
        if (tab.surface !== "browser") return [];
        // A dock tab with no context id is the thread's default Browser tab:
        // its context is whichever the server now calls the thread's current
        // one — the same lookup pageIcon makes below.
        const contextId = tab.browserContextId ?? pageIconSnapshot?.context?.contextId;
        return contextId === undefined ? [] : [String(contextId)];
      }),
    ),
  ];
  const browserTabIcons = useBrowserSurfaceTabIcons({
    contextIds: browserContextIds,
    hostBridge,
    refreshKey: pageIconSnapshot,
    threadId: dockThread?.threadId,
  });
  const hostReadsIcons = hostBridge?.readBrowserSurfaceTabIcons !== undefined;
  const pageIcon = (tabId: string): PageIconState | undefined => {
    // A dock tab with no context id is the thread's default Browser tab:
    // its context is whichever the server now calls the thread's current one.
    const contextId =
      displayedDockState.tabs.find((tab) => tab.id === tabId)?.browserContextId ??
      pageIconSnapshot?.context?.contextId;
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
  const pageTitle = (tabId: string): string =>
    browserTabName(
      pageThreadId === undefined ? undefined : browserTabPageOf(livePages, pageThreadId, tabId),
      pageObservation(tabId),
    );

  /** The Browser context of the page a card stands for, when that page has one of its own. */
  function contextOf(entry: DockShelfEntry): string | undefined {
    return displayedDockState.tabs.find((tab) => tab.id === entry.tabId)?.browserContextId;
  }

  function hideCard(entry: DockShelfEntry) {
    // The card goes and nothing else: the tool stays open, its button in the row,
    // and no page or shell is closed or stopped. A card that showed because the
    // agent's session is live is also dismissed for that session.
    actions.hideDockCard(entry.tabId);
    if (entry.surface === "browser" && dockThread !== undefined) {
      dismissLiveBrowserCard(dockThread.threadId);
    }
  }

  return (
    <>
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
          bottomPanelOpen &&
          activeBottomSurface?.id === "review" ? undefined : projectPullRequestReviewOpen &&
            selectedProjectPullRequest !== undefined ? (
            <HostPullRequestReviewModule
              key={`${String(selectedProjectPullRequest.projectId)}:${selectedProjectPullRequest.repositoryOwner}/${selectedProjectPullRequest.repositoryName}#${selectedProjectPullRequest.number}`}
              codeClient={codeClient}
              onMerge={actions.mergeProjectPullRequest}
              onSendLineNotes={actions.sendPullRequestLineNotes}
              pullRequestReviewClient={pullRequestReviewClient}
              onOpenChat={actions.openProjectPullRequestChat}
              onOpenLinkedThread={(thread) =>
                actions.openLinkedProjectPullRequestThread(
                  thread,
                  selectedProjectPullRequest.projectId,
                )
              }
              query={selectedProjectPullRequest}
            />
          ) : (
            threadUtility("review")
          )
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
        {...(isNarrow
          ? {
              toolRow: {
                dragSource: false,
                model: dockToolButtons,
                onMenuAction: actions.runDockToolMenu,
                onPress: actions.toggleDockTool,
                references: dockReferences,
              },
            }
          : {})}
        onClose={actions.closeDock}
        onCloseTab={(tabId) => {
          // Closing the Browser tab dismisses the live session's card too, so
          // reopening the tab and hiding it again does not bring the card back.
          const closed = displayedDockState.tabs.find((tab) => tab.id === tabId);
          if (closed?.surface === "browser" && dockThread !== undefined) {
            dismissLiveBrowserCard(dockThread.threadId);
          }
          if (closed?.surface === "files") {
            // A Files tool with unsaved edits asks per file before it goes.
            if (dockThread === undefined) {
              actions.closeDockTab(tabId);
              return;
            }
            const asked = dockThreadKey;
            void confirmFilesClose(filesCloseScope(dockThreadHostId, dockThread.threadId)).then(
              (proceed) => {
                if (proceed && dockThreadKeyRef.current === asked) actions.closeDockTab(tabId);
              },
            );
            return;
          }
          actions.closeDockTab(tabId);
        }}
        onCommitWidth={(width) => {
          actions.setPreviewContextWidth(width);
          actions.setDockWidthChosen(true);
          void actions.updateSettings({ contextSidebarWidth: width });
        }}
        onCancelWidthPreview={() => actions.setPreviewContextWidth(undefined)}
        onPreviewWidth={actions.setPreviewContextWidth}
        onOpenTab={actions.addDockTab}
        onSelectSurface={actions.selectDockTab}
        open={dockPresentedOpen}
        overview={dockOverview}
        plan={
          bottomPanelOpen && activeBottomSurface?.id === "plan" ? undefined : threadUtility("plan")
        }
        resolution={dockResolution}
        {...(dockThread === undefined || activeMode === "chat"
          ? {}
          : {
              shelf: {
                entries: shelfEntries,
                onHide: (tabId: string) => {
                  const entry = shelfEntries.find((candidate) => candidate.tabId === tabId);
                  if (entry !== undefined) hideCard(entry);
                },
                onShow: actions.restoreDockTool,
                // Keyed by thread and checkout: a card belongs to one shell and
                // never shows another thread's under its own name.
                renderCard: (entry: DockShelfEntry, controls: DockCardControls) => {
                  const contextId = contextOf(entry);
                  return entry.surface === "browser" ? (
                    <DockBrowserCard
                      client={browserAutomationClient}
                      {...(contextId === undefined ? {} : { contextId })}
                      {...(hostBridge === undefined ? {} : { hostBridge })}
                      key={`browser:${dockThread.threadId}:${contextId ?? ""}`}
                      onClose={controls.onClose}
                      onExpand={controls.onShow}
                      pageName={pageTitle(entry.tabId)}
                      pages={{
                        label: "Browser pages",
                        items: displayedDockState.tabs
                          .filter((tab) => tab.surface === "browser")
                          .map((tab) => ({
                            id: tab.id,
                            label: pageTitle(tab.id),
                            icon: <PageFavicon {...(pageIcon(tab.id) ?? {})} />,
                            current: tab.id === entry.tabId,
                          })),
                        onChoose: actions.previewDockCardPage,
                      }}
                      threadId={decodeBrowserThreadId(dockThread.threadId)}
                    />
                  ) : dockThread.mode === "code" ? (
                    <DockTerminalCard
                      checkoutId={dockThread.checkoutId}
                      client={codeClient}
                      key={`terminal:${dockThread.threadId}:${String(dockThread.checkoutId)}`}
                      onExpand={controls.onShow}
                      onHide={controls.onHide}
                      sessions={{
                        label: "Terminal sessions",
                        items: displayedDockState.tabs
                          .filter((tab) => tab.surface === "terminal")
                          .map((tab, index) => ({
                            id: tab.id,
                            label:
                              dockTabs.find((candidate) => candidate.id === tab.id)?.label ??
                              "Terminal",
                            current: index === 0,
                          })),
                        // The card follows the thread's first shell; another
                        // session is shown in its pane, not in the card.
                        onChoose: actions.selectDockTab,
                      }}
                      threadId={decodeCodeThreadId(dockThread.threadId)}
                    />
                  ) : null;
                },
              },
            })}
        renderTab={(descriptor) => {
          const utilityTab = displayedDockState.tabs.find((tab) => tab.id === descriptor.id);
          if (utilityTab === undefined) return null;
          if (utilityTab.surface === "environment") {
            return threadUtility("environment", utilityTab);
          }
          if (
            utilityTab.surface === "review" &&
            projectPullRequestReviewOpen &&
            selectedProjectPullRequest !== undefined
          ) {
            return (
              <HostPullRequestReviewModule
                key={`${String(selectedProjectPullRequest.projectId)}:${selectedProjectPullRequest.repositoryOwner}/${selectedProjectPullRequest.repositoryName}#${selectedProjectPullRequest.number}`}
                codeClient={codeClient}
                onMerge={actions.mergeProjectPullRequest}
                onSendLineNotes={actions.sendPullRequestLineNotes}
                pullRequestReviewClient={pullRequestReviewClient}
                onOpenChat={actions.openProjectPullRequestChat}
                onOpenLinkedThread={(thread) =>
                  actions.openLinkedProjectPullRequestThread(
                    thread,
                    selectedProjectPullRequest.projectId,
                  )
                }
                query={selectedProjectPullRequest}
              />
            );
          }
          if (utilityTab.surface === "terminal") {
            return (
              <TerminalSlot slot={dockTerminalSlot(utilityTab.id)}>
                {threadUtility("terminal", utilityTab)}
              </TerminalSlot>
            );
          }
          return threadUtility(utilityTab.surface, utilityTab);
        }}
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
        tabs={dockTabs}
        tiles={{
          ...(displayedDockState.layout === undefined ? {} : { layout: displayedDockState.layout }),
          minimised: minimisedUtilityTabIds(displayedDockState),
          narrow: isNarrow,
          onHideTile: actions.hideDockTile,
          onMinimise: actions.minimiseDockTool,
          onMove: actions.moveDockTile,
          onPlace: actions.placeDockTile,
          onResizeColumn: actions.resizeDockTileColumn,
          onResizeColumns: actions.resizeDockTileColumns,
          onShowAlone: actions.showDockTabAlone,
          onShowBelow: actions.showDockTabBelow,
          onShowBeside: actions.showDockTabBeside,
          bottomSurfaces: bottomPanelSurfaces.map((surface) => surface.id),
          onMoveToBottom: actions.openBottomTool,
          resolveSurface: dockResolveSurface,
        }}
        width={dockPresentationWidth}
      />
      {bottomPanelPresentedOpen && activeBottomSurface !== undefined ? (
        <BottomUtilityPanel
          activeSurface={activeBottomSurface}
          content={bottomToolContent(activeBottomSurface.id)}
          height={bottomPanelHeight}
          launchableSurfaces={bottomPanelSurfaces}
          onClose={(surface) => {
            if (surface === undefined) {
              actions.closeBottomPanel();
              return;
            }
            if (surface === "files" && dockThread !== undefined) {
              const asked = dockThreadKey;
              void confirmFilesClose(filesCloseScope(dockThreadHostId, dockThread.threadId)).then(
                (proceed) => {
                  if (proceed && dockThreadKeyRef.current === asked)
                    actions.closeBottomPanelTab(surface);
                },
              );
              return;
            }
            actions.closeBottomPanelTab(surface);
          }}
          onCommitHeight={(height) => {
            actions.setPreviewBottomPanelHeight(undefined);
            actions.persistBottomPanelPresentation({
              ...bottomPanelPresentation,
              height,
              open: true,
            });
          }}
          onOpenTool={actions.openBottomTool}
          onPreviewHeight={actions.setPreviewBottomPanelHeight}
          tabs={bottomPanelTabs}
        />
      ) : null}
    </>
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
