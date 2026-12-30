import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { terminalHeldElsewhere } from "@octant/contracts/thread-responses";
import { appendToResultQuoteDraft } from "../composer/resultQuoteDraft";
import { threadDraftScope } from "@octant/client-runtime/typed-composer-text";
import { cleanedUpWorktreeSentence } from "@octant/domain";
import { appendComposerQuote, TERMINAL_QUOTE_SOURCE } from "../composer/composerQuote";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { checkoutUnreadableReason } from "./checkoutUnreadableReason";
import { filesCloseTabScope } from "./filesCloseGuard";
import type { ProjectMemoryProposalClient } from "../projects/ProjectMemoryProposalPrompt";
import { CodeLocalReview } from "./CodeLocalReview";
import type { CodeReviewFileRequest } from "./codeReviewNavigation";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  createProjectRepositoriesClient,
  type ProjectRepositoriesClient,
} from "@octant/client-runtime/project-repositories-client";
import type { CheckoutSubmodulesView } from "@octant/contracts/project-repositories";
import { decodeBrowserThreadId, decodeCodeTerminalId } from "@octant/contracts";
import type { AutoReview } from "./autoReview";
import type { WorkspaceTab } from "@octant/contracts/shell";
import type {
  CodeOperationResult,
  CodeRepositoryTestStatus,
  CodePullRequestReview,
  CodeReviewFinding,
} from "@octant/contracts/code-operations";
import type { CodeRepositoryTestDefinition } from "@octant/contracts/code-test-definitions";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import type { ThreadCheckoutRebindRefusal } from "@octant/contracts/checkout-threads";
import {
  APPLE_INPUT_GRANT_MS,
  appleInputGrantIsLive,
  appleLiveFrameIsStaleAfterRestart,
  decidesCodeEffectsByApproval,
  isAppleSimulatorInputKind,
  isAppleSimulatorOpenInputKind,
  latestAppleScreenshotEvidence,
  presentAppleSimulatorLiveFrame,
  type AppleSimulatorLiveFrameAttach,
} from "@octant/domain";
import { providerTerminalOffer } from "./providerTerminalOffer";
import { noteShellStarted } from "./terminalTabShells";
import { TerminalTabCloseContext } from "./terminalTabClose";
import { TerminalSplitView } from "./TerminalSplitView";
import { DockTerminalProgramKeyContext } from "./terminalRunningPrograms";
import { publishRunningProgram } from "./terminalShellPrograms";
import { Folder, RefreshCw } from "../ui/icons";
import { documentIsVisible } from "../polling/documentVisibility";
import {
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTabActivatedThisSession } from "../shell/TabActivation";
import type { RightUtilityDockSurfaceId } from "../shell/rightUtilityDockModel";
import { ToolUnavailable, toolCannotOpen } from "../shell/ToolUnavailable";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { CheckoutUnreadable } from "./CheckoutUnreadable";
import { CodeGitPane } from "./CodeGitPane";
import { CodeRepositoryPicker } from "./CodeRepositoryPicker";
import { defaultGitCheckoutId, reachableGitRepositoriesForThread } from "./threadRepositories";
import type { CodeEditorFileProjection } from "./MonacoEditorPane";
import { CodeOverview, type CodeOverviewSurfaceKind } from "./CodeOverview";
import { CodePullRequestPane } from "./CodePullRequestPane";
import { CodeReviewPane, type CodeReviewTarget } from "./CodeReviewPane";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { CodeTestPane } from "./CodeTestPane";
import { CheckoutWorkspace, type CheckoutWorkspaceProps } from "./CheckoutWorkspace";
import { composerModeMenu, useHasComposerModeMenu } from "./composerModeMenu";
import type { CoordinatorWorkersSource } from "./CoordinatorWorkersPanel";
import type { CheckoutThreadControllers } from "./checkoutThreadControllers";
import type { CheckoutThreadController } from "./useCheckoutThreadController";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { AndroidEmulatorRequest } from "@octant/contracts/android-toolchain";
import type {
  AppleActionProgress,
  AppleActionRequest,
  AppleBuildEvidence,
  ApplePlatform,
  AppleSimulatorId,
} from "@octant/contracts/apple-toolchain";
import type { DeviceActionFailure } from "../device/deviceModel";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { AutomationClient } from "@octant/client-runtime";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import type { ImageGenerationProfileView } from "@octant/contracts";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { HostId } from "@octant/contracts/host";
import type { CodeTerminalId } from "@octant/contracts/checkout-threads";
import { LOCAL_TOOL_HOST_ID } from "@octant/contracts/tool-actions";
import { AppleWorkbenchPane, type AppleWorkbenchIntent } from "../apple/AppleWorkbenchPane";
import { useAppleSimulatorScreen } from "../apple/useAppleSimulatorScreen";
import { useAppleSimulatorLiveScreen } from "../apple/useAppleSimulatorLiveScreen";
import { useAppleWorkbench } from "../apple/useAppleWorkbench";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";
import { useCloudMachineProjectWakeStatus } from "../projects/useCloudMachineProjectWake";
import { draftStoreProp, editorDraftsOf } from "../editor/editorDraftStore";

const MonacoEditorPane = lazy(() =>
  import("./MonacoEditorPane").then((module) => ({ default: module.MonacoEditorPane })),
);
const CodeTerminalPane = lazy(() =>
  import("./CodeTerminalPane").then((module) => ({ default: module.CodeTerminalPane })),
);

type CodeTab = Extract<WorkspaceTab, { readonly mode: typeof THREAD_ROUTE.checkout }>;
type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;

/** The tabs a thread in a server Project opens; each reads or runs on its server. */
const SERVER_THREAD_TABS: ReadonlySet<CodeTab["kind"]> = new Set([
  "code-terminal",
  "code-git",
  "code-file",
  "code-test",
  "code-pr",
]);
type TerminalResult = Extract<CodeOperationResult, { readonly kind: "terminal-state" }>;
type TestResult = Extract<CodeOperationResult, { readonly kind: "repository-test-state" }>;

export interface CodeWorkspaceProjections {
  readonly file?: CodeEditorFileProjection;
  /** Why the host refused or failed the file's last open, when it answered. */
  readonly fileOpenError?: string;
  readonly findings?: ReadonlyArray<CodeReviewFinding>;
  readonly reviewTarget?: CodeReviewTarget;
  readonly terminal?: TerminalResult;
  readonly tests?: {
    readonly definitions: ReadonlyArray<CodeRepositoryTestDefinition>;
    readonly result?: TestResult;
    /** The run the host is still on, which this panel did not have to start. */
    readonly active?: NonNullable<CodeRepositoryTestStatus["active"]>;
  };
  /** Why the tests could not be listed, when the checkout itself could not be read. */
  readonly testsUnreadable?: { readonly reason: string; readonly onRetry: () => void };
  /** The host is still listing the tests. */
  readonly testsReading?: true;
}

export interface CodeWorkspaceApprovals {
  readonly git?: React.ComponentProps<typeof CodeGitPane>["requestApproval"];
  readonly pullRequest?: React.ComponentProps<typeof CodePullRequestPane>["requestApproval"];
  readonly review?: React.ComponentProps<typeof CodeReviewPane>["requestApproval"];
  readonly test?: React.ComponentProps<typeof CodeTestPane>["requestApproval"];
  /**
   * Native confirmation for one Apple action. Returns the approval the host
   * minted, or undefined when the user refused — the workbench then reports the
   * refusal rather than sending an action the host would deny.
   */
  readonly apple?: (request: AppleActionRequest) => Promise<string | undefined>;
  /**
   * Native confirmation for one Android emulator action. Clicks never use this;
   * Allow input does.
   */
  readonly android?: (request: AndroidEmulatorRequest) => Promise<string | undefined>;
  /** Keeps the desktop-owned approval view anchored to the active composer. */
  readonly updateAnchor?: (bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }) => Promise<void>;
  readonly cancel?: () => Promise<void>;
}

export interface CodeWorkspaceProps {
  readonly transfer?:
    | import("../environment/threadMove/usePersonalMove").PersonalMoveControl
    | undefined;
  readonly appleToolchainClient?: AppleToolchainClient;
  readonly approvals?: CodeWorkspaceApprovals;
  readonly client: CheckoutThreadClient;
  /** Optional lazy client for checkout submodule status and retry init. */
  readonly projectRepositoriesClient?: Pick<
    ProjectRepositoriesClient,
    "listCheckoutSubmodules" | "retryCheckoutSubmodules"
  >;
  readonly controller: CheckoutThreadController;
  /** A search hit's provider turn the thread view brings into view once. */
  readonly revealOperationId?: CheckoutWorkspaceProps["revealOperationId"];
  readonly onTurnRevealed?: () => void;
  readonly holdAccessNotice?: CheckoutThreadControllers["holdAccessNotice"];
  readonly extensionClient?: ExtensionClient;
  readonly automationClient?: AutomationClient;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
  readonly createUuid?: () => string;
  readonly projections?: CodeWorkspaceProjections;
  readonly hostBridge?: OctantHostBridge;
  readonly onOpenBrowser?: () => void;
  /**
   * Pins a terminal this thread owns to the focus zone. Absent on a surface
   * with no focus zone to pin into.
   */
  readonly onPinTerminal?: (request: {
    readonly threadId: import("@octant/contracts/thread-id").ThreadId;
    readonly checkoutId: import("@octant/contracts/checkout-threads").CodeCheckoutId;
    readonly terminalId: CodeTerminalId;
  }) => void;
  /** Opens one changed repository file as a Code file tab, from the diff. */
  readonly onOpenFile?: (relativePath: string) => void;
  /** Re-opens the file projection so the editor can leave a stale revision. */
  readonly onRequestFileRefresh?: () => void;
  readonly onOpenReview?: (request?: CodeReviewFileRequest) => void;
  readonly onOpenSurface?: (
    kind: CodeOverviewSurfaceKind,
    options?: {
      readonly terminalId?: CodeTerminalId;
      /** A terminal tab running the thread's provider's own program, under its name. */
      readonly program?: "provider";
      readonly title?: string;
    },
  ) => void;
  readonly providerGroups?: ReadonlyArray<import("@octant/domain").PickerGroup>;
  readonly harnessAutoReviewSupported?: boolean;
  /** Strict as the thread's Project and Settings set it, for a thread that did not choose. */
  readonly strictDefault?: boolean;
  /** The Project's extra folders, by absolute path, offered by the Terminal tab. */
  readonly projectExtraFolders?: ReadonlyArray<string>;
  /** Who answers the thread's prompts at Auto, or why nobody can. */
  readonly autoReview?: AutoReview;
  readonly tab: CodeTab;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly serviceOfferClient?: ServiceOfferClient;
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  readonly onOpenSettings?: () => void;
  readonly onOpenConnectorSettings?: () => void;
  readonly onOpenImageSettings?: () => void;
  /** Opens Settings at Computer resources, which hold a test that waits to start. */
  readonly onOpenResourceSettings?: () => void;
  readonly hostId?: HostId;
  readonly onOpenCanvas?: (card: CanvasThreadReferenceCard) => void;
  /** Told what a hand-off from the thread's header menu wrote. */
  readonly onThreadHandedOff?: CheckoutWorkspaceProps["onThreadHandedOff"];
  /** The Canvas cards the host lists for this thread, each time they are read. */
  readonly onCanvasReferencesObserved?: (
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ) => void;
  /**
   * Opens a checkout thread this workspace started, such as a fork of the one in
   * view. Absent on a surface with no tab of its own.
   */
  readonly onOpenCheckoutThread?: (
    threadId: import("@octant/contracts/thread-id").ThreadId,
    title: string,
    projectId: import("@octant/contracts/projects").ProjectId,
  ) => void;
  /**
   * Starts a new checkout thread in the same Project — the recovery when the
   * provider refuses to resume this thread's session.
   */
  /**
   * Why the host says this checkout cannot be read — the environment
   * observation's own `reason` (or its refused-read sentence), so a surface
   * shows the real cause rather than a generic line. Undefined when the cause
   * is not yet known; never invented.
   */
  readonly checkoutUnavailableReason?: string;
  /** A coordinator thread's proposed workers, shown above its composer. */
  readonly coordinatorProposals?: ReactNode;
  /** A coordinator thread's workers' pending requests, as rows at the end of its transcript. */
  readonly projectReport?: ReactNode;
  /** The Project's display name for empty Project conversation hero framing. */
  readonly projectName?: string;
  readonly coordinatorWorkerAsks?: ReactNode;
  /** A coordinator thread's workers, as cards in its transcript. */
  readonly coordinatorWorkers?: CoordinatorWorkersSource;
  readonly onNewThreadInProject?: (
    projectId: import("@octant/contracts/projects").ProjectId,
  ) => void;
  /** Reaches the host's `#thread` mention surface from the checkout composer. */
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

/** Adds a request to the thread's unsent message, after what is already written there. */
function addToCheckoutDraft(threadId: string, request: string): void {
  const current = composerThreadDrafts.read(THREAD_ROUTE.checkout, threadId);
  const text =
    current === undefined || current.text.length === 0 ? request : `${current.text}\n\n${request}`;
  composerThreadDrafts.write(THREAD_ROUTE.checkout, threadId, {
    ...(current ?? { stagedDropped: false }),
    text,
    caretIndex: text.length,
  });
}

export function CodeWorkspace(props: CodeWorkspaceProps) {
  const nextUuid = useCallback(
    () => props.createUuid?.() ?? globalThis.crypto.randomUUID(),
    [props.createUuid],
  );
  const serverCheckoutProjects = useServerCodeProjects().projects;
  const view =
    props.controller.activeView?.thread.id === props.tab.threadId
      ? props.controller.activeView
      : undefined;
  const serverProject =
    view?.checkout.kind === "remote-root"
      ? serverCodeProjectFor(serverCheckoutProjects, view.thread.projectId)
      : undefined;
  // CheckoutWorkspace owns wake-on-open for the thread pane; other server
  // thread tabs (Terminal, Git, Files, Tests) wake the machine directly and
  // load automatically once running instead of failing into a suspended error.
  const serverTabWakeStatus = useCloudMachineProjectWakeStatus({
    project: props.tab.kind === "thread" ? undefined : serverProject,
  });
  const hasComposerModeMenu = useHasComposerModeMenu(String(props.tab.threadId));
  const threadForModeMenu = view?.thread;
  const onOpenCheckoutThread = props.onOpenCheckoutThread;
  const openModeMenu = useCallback(() => {
    if (!composerModeMenu.open(String(props.tab.threadId)) && threadForModeMenu !== undefined) {
      onOpenCheckoutThread?.(
        threadForModeMenu.id,
        threadForModeMenu.title,
        threadForModeMenu.projectId,
      );
    }
  }, [onOpenCheckoutThread, props.tab.threadId, threadForModeMenu]);
  const onOpenModeMenu =
    hasComposerModeMenu || (onOpenCheckoutThread !== undefined && threadForModeMenu !== undefined)
      ? openModeMenu
      : undefined;

  if (view === undefined) {
    if (props.tab.threadId === undefined) return null;
    return (
      <CodeOverview
        controller={props.controller}
        {...(props.onOpenReview === undefined ? {} : { onOpenReview: props.onOpenReview })}
        {...(props.onOpenSurface === undefined ? {} : { onOpenSurface: props.onOpenSurface })}
        threadId={props.tab.threadId}
      />
    );
  }

  if (props.tab.kind === "thread") {
    return (
      <CheckoutWorkspace
        transfer={props.transfer}
        {...(props.onOpenReview === undefined ? {} : { onOpenReview: props.onOpenReview })}
        {...(props.revealOperationId === undefined
          ? {}
          : { revealOperationId: props.revealOperationId })}
        {...(props.onTurnRevealed === undefined ? {} : { onTurnRevealed: props.onTurnRevealed })}
        controller={props.controller}
        {...(props.holdAccessNotice === undefined
          ? {}
          : { holdAccessNotice: props.holdAccessNotice })}
        {...(props.extensionClient === undefined ? {} : { extensionClient: props.extensionClient })}
        {...(props.memoryProposalClient === undefined
          ? {}
          : { memoryProposalClient: props.memoryProposalClient })}
        {...(props.automationClient === undefined
          ? {}
          : { automationClient: props.automationClient })}
        {...(props.providerGroups === undefined ? {} : { providerGroups: props.providerGroups })}
        {...(props.harnessAutoReviewSupported === undefined
          ? {}
          : { harnessAutoReviewSupported: props.harnessAutoReviewSupported })}
        {...(props.strictDefault === undefined ? {} : { strictDefault: props.strictDefault })}
        {...(props.autoReview === undefined ? {} : { autoReview: props.autoReview })}
        {...(props.canvasClient === undefined ? {} : { canvasClient: props.canvasClient })}
        {...(props.imageGenerationClient === undefined
          ? {}
          : { imageGenerationClient: props.imageGenerationClient })}
        {...(props.serviceOfferClient === undefined
          ? {}
          : { serviceOfferClient: props.serviceOfferClient })}
        {...(props.imageGenerationProfiles === undefined
          ? {}
          : { imageGenerationProfiles: props.imageGenerationProfiles })}
        {...(props.browserAutomationClient === undefined
          ? {}
          : { browserAutomationClient: props.browserAutomationClient })}
        {...(props.desktopPaneClient === undefined
          ? {}
          : { desktopPaneClient: props.desktopPaneClient })}
        {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
        {...(props.onOpenConnectorSettings === undefined
          ? {}
          : { onOpenConnectorSettings: props.onOpenConnectorSettings })}
        {...(props.onOpenImageSettings === undefined
          ? {}
          : { onOpenImageSettings: props.onOpenImageSettings })}
        {...(props.onOpenSurface === undefined
          ? {}
          : { onCreatePullRequest: () => props.onOpenSurface?.("code-pr") })}
        {...(props.onOpenSurface === undefined
          ? {}
          : { onOpenGit: () => props.onOpenSurface?.("code-git") })}
        {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
        {...(props.onOpenCanvas === undefined ? {} : { onOpenCanvas: props.onOpenCanvas })}
        {...(props.onThreadHandedOff === undefined
          ? {}
          : { onThreadHandedOff: props.onThreadHandedOff })}
        {...(props.onCanvasReferencesObserved === undefined
          ? {}
          : { onCanvasReferencesObserved: props.onCanvasReferencesObserved })}
        {...(props.onOpenCheckoutThread === undefined
          ? {}
          : { onOpenCheckoutThread: props.onOpenCheckoutThread })}
        {...(props.onNewThreadInProject === undefined
          ? {}
          : { onNewThreadInProject: props.onNewThreadInProject })}
        {...(props.coordinatorProposals === undefined
          ? {}
          : { coordinatorProposals: props.coordinatorProposals })}
        {...(props.projectReport === undefined ? {} : { projectReport: props.projectReport })}
        {...(props.projectName === undefined ? {} : { projectName: props.projectName })}
        {...(props.coordinatorWorkerAsks === undefined
          ? {}
          : { coordinatorWorkerAsks: props.coordinatorWorkerAsks })}
        {...(props.coordinatorWorkers === undefined
          ? {}
          : { coordinatorWorkers: props.coordinatorWorkers })}
        {...(props.approvals?.updateAnchor === undefined
          ? {}
          : { updateApprovalAnchor: props.approvals.updateAnchor })}
        {...(props.approvals?.cancel === undefined
          ? {}
          : { cancelApproval: props.approvals.cancel })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
        {...(props.approvals?.git === undefined ? {} : { requestApproval: props.approvals.git })}
        attachmentClient={props.client}
        nextUuid={nextUuid}
        operationClient={props.client}
        threadId={props.tab.threadId}
      />
    );
  }

  // A thread in a server Project keeps its files, Git, and tests on the
  // server. Its terminal is a login there, its file, Git, and test tabs read
  // and run there, and its pull request is opened from the branch it pushed
  // from there; the tabs this host does not offer for it yet say so.
  const serverThread = view.checkout.kind === "remote-root" && serverProject !== undefined;
  if (serverThread && !SERVER_THREAD_TABS.has(props.tab.kind)) {
    return (
      <ToolUnavailable
        reason="It does not work for a Project on a server yet."
        title={`${props.tab.title} can't open here`}
        tool={toolOfTab(props.tab.kind)}
      />
    );
  }

  // A thread from a build that could run on a remote machine keeps that
  // checkout kind. This host reads none of it, so the tab says so.
  if (view.checkout.kind === "remote-root" && !serverThread) {
    return (
      <ToolUnavailable
        reason="This thread's checkout is a folder on a remote computer, which Octant no longer supports."
        title={`${props.tab.title} can't open here`}
        tool={toolOfTab(props.tab.kind)}
      />
    );
  }
  const hasLoadedFile =
    props.tab.kind === "code-file" && props.projections?.file?.path === props.tab.relativePath;
  if (
    serverThread &&
    serverTabWakeStatus !== undefined &&
    !hasLoadedFile &&
    (props.tab.kind === "code-terminal" ||
      props.tab.kind === "code-git" ||
      props.tab.kind === "code-test" ||
      props.tab.kind === "code-file")
  ) {
    return (
      <OctantEmpty
        {...(serverTabWakeStatus.action === undefined
          ? {}
          : { action: serverTabWakeStatus.action })}
        eyebrow="Cloud computer"
        {...(serverTabWakeStatus.kind === "waking" || serverTabWakeStatus.kind === "resuming"
          ? {}
          : { message: serverTabWakeStatus.text })}
        role={serverTabWakeStatus.role}
        state={serverTabWakeStatus.tone === "warning" ? "warning" : "loading"}
        title={
          serverTabWakeStatus.kind === "failed"
            ? `${serverProject.name} could not be woken`
            : serverTabWakeStatus.kind === "suspended"
              ? `${serverProject.name} is suspended`
              : serverTabWakeStatus.text
        }
      />
    );
  }
  const scope = { checkoutId: view.checkout.id, threadId: view.thread.id } as const;
  switch (props.tab.kind) {
    case "code-file": {
      const openExternal = props.hostBridge?.openCodeExternalEditor;
      const file =
        props.projections?.file?.path === props.tab.relativePath
          ? props.projections.file
          : undefined;
      return file !== undefined ? (
        <MonacoEditorPane
          debugProjectId={view.thread.projectId}
          client={props.client}
          filesCloseScope={filesCloseTabScope(
            props.tab.hostId === undefined ? undefined : String(props.tab.hostId),
            String(props.tab.threadId),
            String(props.tab.id),
          )}
          checkoutLabel={
            view.checkout.head.kind === "branch"
              ? view.checkout.head.name
              : view.checkout.head.kind === "detached"
                ? "Detached checkout"
                : "Project folder"
          }
          {...draftStoreProp(editorDraftsOf(props.controller))}
          onAddSelectionToThread={(prompt) =>
            props.controller.setPendingDraft(
              appendToResultQuoteDraft(
                threadDraftScope(THREAD_ROUTE.checkout, String(props.tab.threadId)),
                props.controller.pendingDraft,
                props.controller.pendingDraft === ""
                  ? prompt
                  : `${props.controller.pendingDraft}\n\n${prompt}`,
              ),
            )
          }
          {...(() => {
            const response = props.controller.conversation.findLast(
              (message) =>
                message.role === "assistant" &&
                message.status === "completed" &&
                (message.sourceThreadId === undefined ||
                  message.sourceThreadId === view.thread.id) &&
                (message.checkoutId === undefined || message.checkoutId === view.checkout.id),
            );
            return response === undefined ? {} : { agentResponse: response.text };
          })()}
          file={file}
          {...(props.projections?.fileOpenError === undefined
            ? {}
            : { openError: props.projections.fileOpenError })}
          {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
          {...(props.onRequestFileRefresh === undefined
            ? {}
            : { onRequestRefresh: props.onRequestFileRefresh })}
          {...(openExternal === undefined || serverThread
            ? {}
            : {
                onOpenExternalEditor: () =>
                  openExternal({
                    threadId: file.threadId,
                    checkoutId: file.checkoutId,
                    fileId: file.fileId,
                    line: 1,
                    column: 1,
                  }),
                onOpenInDefaultApp: () =>
                  openExternal({
                    threadId: file.threadId,
                    checkoutId: file.checkoutId,
                    fileId: file.fileId,
                    line: 1,
                    column: 1,
                    defaultApplication: true,
                  }),
              })}
        />
      ) : (
        <ToolUnavailable
          {...(props.onRequestFileRefresh === undefined
            ? {}
            : { action: { label: "Retry", onClick: props.onRequestFileRefresh } })}
          reason={
            props.projections?.fileOpenError ?? "This file cannot be read yet. Your layout is kept."
          }
          title={`${props.tab.relativePath} can't be read`}
          tool="files"
        />
      );
    }
    case "code-git":
      return (
        <GitWorkspaceSurface
          {...props}
          // Pull requests are not offered for a server Project yet.
          offersPullRequest={!serverThread}
          nextUuid={nextUuid}
          {...(onOpenModeMenu === undefined ? {} : { onOpenModeMenu })}
          scope={scope}
          tab={props.tab}
        />
      );
    case "code-terminal": {
      // A tab journaled before terminals carried identities of their own
      // stays bound to the thread's original terminal, so an existing
      // session reattaches to the same process it had.
      const tabTerminalId = props.tab.terminalId ?? (scope.threadId as unknown as CodeTerminalId);
      const terminalProjection = props.projections?.terminal;
      return (
        <TerminalSplitView
          createTerminalId={nextUuid}
          primaryTerminalId={String(tabTerminalId)}
          renderShell={(shell) => (
            <TerminalWorkspaceSurface
              {...props}
              nextUuid={nextUuid}
              {...(onOpenModeMenu === undefined ? {} : { onOpenModeMenu })}
              scope={scope}
              tabTerminalId={tabTerminalId}
              terminalId={decodeCodeTerminalId(shell.terminalId)}
              startsShell={shell.fresh}
              {...(!shell.primary && !shell.fresh ? { restoredSplit: true } : {})}
              // A provider program's tab splits into nothing: each split would
              // start the program again rather than a shell.
              {...(props.tab.kind === "code-terminal" && props.tab.program === "provider"
                ? {}
                : { onSplit: shell.onSplit })}
              {...(shell.onCloseSplit === undefined ? {} : { onCloseSplit: shell.onCloseSplit })}
              {...(!shell.primary || terminalProjection === undefined
                ? {}
                : { terminal: terminalProjection })}
              checkoutAvailability={view.checkout.availability}
              threadPolicy={view.thread.executionPolicy}
              startsIn={String(view.thread.workingDirectory ?? ".")}
              {...(serverThread
                ? { onServer: true }
                : providerTerminalOffer(props.providerGroups, view.thread))}
            />
          )}
          tabId={String(props.tab.id)}
        />
      );
    }
    case "code-test": {
      const tests = props.projections?.tests;
      // A checkout out of reach is said as every checkout tool says it, not as
      // a restored tab with no tests.
      if (view.checkout.availability === "unavailable") {
        return (
          <ThreadCheckoutUnavailable
            controller={props.controller}
            {...(props.checkoutUnavailableReason === undefined
              ? {}
              : { reason: props.checkoutUnavailableReason })}
            threadId={view.thread.id}
            tool="tests"
          />
        );
      }
      const unreadable = props.projections?.testsUnreadable;
      if (tests === undefined && unreadable !== undefined) {
        return (
          <CheckoutUnreadable
            onRetry={unreadable.onRetry}
            reason={unreadable.reason}
            tool="tests"
          />
        );
      }
      if (tests === undefined && props.projections?.testsReading === true) {
        return <OctantEmpty state="loading" title="Loading tests" />;
      }
      if (tests === undefined) {
        return (
          <ToolUnavailable
            reason="This restored tab has no tests to show."
            title={toolCannotOpen("tests")}
            tool="tests"
          />
        );
      }
      if (
        decidesCodeEffectsByApproval(view.thread.executionPolicy) &&
        props.approvals?.test === undefined
      ) {
        return <ApprovalUnavailable tool="tests" />;
      }
      return (
        <CodeTestPane
          client={props.client}
          createOperationId={() => nextUuid() as never}
          createTestRunId={() => nextUuid() as never}
          definitions={tests.definitions}
          executionPolicy={view.thread.executionPolicy}
          {...(props.projectName === undefined ? {} : { folderName: props.projectName })}
          onAskToFix={(request) => addToCheckoutDraft(String(scope.threadId), request)}
          {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
          {...(onOpenModeMenu === undefined ? {} : { onOpenModeMenu })}
          {...(props.approvals?.test === undefined
            ? {}
            : { requestApproval: props.approvals.test })}
          {...(tests.result === undefined ? {} : { result: tests.result })}
          {...(tests.active === undefined ? {} : { active: tests.active })}
          {...(props.onOpenResourceSettings === undefined
            ? {}
            : { onOpenResourceSettings: props.onOpenResourceSettings })}
          scope={scope}
        />
      );
    }
    case "code-pr":
      return (
        <PullRequestWorkspaceSurface
          {...props}
          nextUuid={nextUuid}
          {...(onOpenModeMenu === undefined ? {} : { onOpenModeMenu })}
          scope={scope}
          tab={props.tab}
        />
      );
    case "code-local-review":
      return (
        <CodeLocalReview
          client={props.client}
          scope={scope}
          executionPolicy={view.thread.executionPolicy}
          createUuid={nextUuid}
        />
      );
    case "apple-workbench":
      if (props.appleToolchainClient === undefined) {
        return (
          <ToolUnavailable
            reason="It returns when this window reaches the computer again."
            title={toolCannotOpen("ios-simulator")}
            tool="ios-simulator"
          />
        );
      }
      return (
        <AppleWorkbenchSurface
          {...(props.approvals?.apple === undefined
            ? {}
            : { requestApproval: props.approvals.apple })}
          client={props.appleToolchainClient}
          createUuid={nextUuid}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          tab={props.tab}
          thread={view.thread}
          checkoutId={view.checkout.id}
        />
      );
  }
}

export function AppleWorkbenchSurface(props: {
  readonly client: AppleToolchainClient;
  readonly createUuid: () => string;
  readonly hostBridge?: OctantHostBridge;
  /**
   * A paired device's session opens the live view itself: the host answers
   * the stream, or says the Mac needs its desktop app, so the client need not
   * vouch for a frame it draws from the session.
   */
  readonly liveViewOverSession?: boolean;
  readonly requestApproval?: (request: AppleActionRequest) => Promise<string | undefined>;
  readonly tab: Extract<CodeTab, { readonly kind: "apple-workbench" }>;
  readonly thread: NonNullable<CheckoutThreadController["activeView"]>["thread"];
  readonly checkoutId: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
}) {
  const [identity] = useState(() => ({
    actionId: props.createUuid(),
    correlationId: props.createUuid(),
  }));
  const authority = useMemo(
    () => ({
      hostId: LOCAL_TOOL_HOST_ID,
      mode: THREAD_ROUTE.checkout,
      projectId: props.thread.projectId,
      providerInstanceId: props.thread.providerInstanceId,
      extension: { kind: "core" as const },
    }),
    [props.thread.projectId, props.thread.providerInstanceId],
  );
  const discoveryRequest = useMemo(
    () => ({
      actionId: identity.actionId as never,
      correlationId: identity.correlationId as never,
      authority,
      threadId: props.thread.id,
      checkoutId: props.checkoutId,
      projectPath: props.tab.projectPath,
    }),
    [
      authority,
      identity.actionId,
      identity.correlationId,
      props.checkoutId,
      props.tab.projectPath,
      props.thread.id,
    ],
  );
  const snapshotRequest = useMemo(
    () => ({
      kind: "apple-snapshot-request" as const,
      authority,
      threadId: props.thread.id,
      checkoutId: props.checkoutId,
    }),
    [authority, props.checkoutId, props.thread.id],
  );
  const controller = useAppleWorkbench({
    client: props.client,
    discoveryRequest,
    snapshotRequest,
  });
  const [busy, setBusy] = useState(false);
  const [actionFailure, setActionFailure] = useState<DeviceActionFailure<AppleWorkbenchIntent>>();
  // Which Simulator the person chose to see. An agent's later request to show
  // a device replaces it, so the pane follows the newest ask.
  const [chosenSimulatorId, setChosenSimulatorId] = useState<AppleSimulatorId>();
  const paneOpenRequestId = controller.runtime?.paneOpenRequest?.requestId;
  useEffect(() => setChosenSimulatorId(undefined), [paneOpenRequestId]);
  const [liveViewStopped, setLiveViewStopped] = useState(false);
  const [liveViewAttempt, setLiveViewAttempt] = useState(0);
  // The host says when this person's own clicks run without a card. It decides
  // every request again, so a pane that stops asking only spares a question.
  const approvalGated =
    decidesCodeEffectsByApproval(props.thread.executionPolicy) &&
    controller.runtime?.capabilities?.actsWithoutAsking !== true;
  const simulators = controller.discovery?.simulators ?? [];
  // More than one Simulator runs and nobody said which to show: the pane asks,
  // and nothing streams from one that may belong to another task meanwhile.
  // A choice counts only while that Simulator still runs.
  const chosenRunning =
    chosenSimulatorId !== undefined &&
    simulators.some(
      (simulator) =>
        String(simulator.simulatorId) === String(chosenSimulatorId) &&
        (simulator.state === "booted" || simulator.state === "booting"),
    );
  const awaitingChoice =
    !chosenRunning &&
    paneOpenRequestId === undefined &&
    simulators.filter((simulator) => simulator.state === "booted").length > 1;
  const platform =
    simulators[0]?.platform ?? controller.discovery?.toolchain.sdks[0]?.platform ?? "macos";
  const scheme = controller.discovery?.workspace.schemes[0];
  const createUuid = props.createUuid;
  const requestApproval = props.requestApproval;
  // The host opens a grant as soon as the first input is approved, but the
  // snapshot the pane reads can lag. Observed 2026-09-19: every tap raised
  // another native confirmation while that snapshot was still empty, so the
  // live screen asked for permission in a loop. Remembering the Simulator
  // here skips only what the host would already admit.
  const rememberedInputGrants = useRef(new Map<string, number>());
  const inputFlight = useRef(Promise.resolve());
  // The epoch only wakes this surface after the host records a grant; the
  // per-Simulator expiry stays in rememberedInputGrants.
  const [, setRememberedGrantEpoch] = useState(0);
  const [frameAttach, setFrameAttach] = useState<AppleSimulatorLiveFrameAttach>(
    props.liveViewOverSession === true
      ? { kind: "attachable" }
      : {
          kind: "not-attachable",
          reason:
            "This client cannot attach a live Simulator frame. Open the thread on the Mac that owns the destination.",
        },
  );
  useEffect(() => {
    let active = true;
    void Promise.resolve(props.hostBridge?.getHostCapabilities?.()).then((capabilities) => {
      if (!active) return;
      if (capabilities?.liveSimulatorFrameSupported === true) {
        setFrameAttach({ kind: "attachable" });
      }
    });
    return () => {
      active = false;
    };
  }, [props.hostBridge]);
  const recentEvidence = controller.runtime?.recentEvidence ?? [];
  const latestScreenshot = latestAppleScreenshotEvidence(recentEvidence);
  const liveFrame = presentAppleSimulatorLiveFrame({
    discovering: controller.status === "loading" || controller.status === "waiting",
    interrupted: controller.status === "interrupted",
    toolchainAvailable: controller.discovery?.toolchain.available === true,
    frameAttach,
    simulators: controller.discovery?.simulators ?? controller.runtime?.simulators ?? [],
    boundThreadId: props.thread.id,
    boundCheckoutId: props.checkoutId,
    visibleThreadId: props.thread.id,
    visibleCheckoutId: props.checkoutId,
    restartReconciled: appleLiveFrameIsStaleAfterRestart(recentEvidence),
    ...(latestScreenshot === undefined
      ? {}
      : {
          latestScreenshot: {
            reference: latestScreenshot.reference,
            ...(latestScreenshot.simulatorId === undefined
              ? {}
              : { simulatorId: latestScreenshot.simulatorId }),
          },
        }),
    // A choice whose Simulator stopped no longer outranks an agent's request.
    ...(chosenSimulatorId !== undefined && chosenRunning
      ? { preferredSimulatorId: chosenSimulatorId }
      : controller.runtime?.paneOpenRequest === undefined
        ? {}
        : { preferredSimulatorId: controller.runtime.paneOpenRequest.simulatorId }),
  });
  const screenshotReference =
    liveFrame.status === "live" && liveFrame.screen.kind === "screenshot"
      ? liveFrame.screen.reference
      : undefined;
  const screenshotRequest = useMemo(
    () =>
      screenshotReference === undefined
        ? undefined
        : {
            kind: "apple-artifact-request" as const,
            authority,
            threadId: props.thread.id,
            checkoutId: props.checkoutId,
            reference: screenshotReference,
          },
    [authority, props.checkoutId, props.thread.id, screenshotReference],
  );
  const screenUrl = useAppleSimulatorScreen({
    client: props.client,
    enabled: liveFrame.status === "live",
    ...(screenshotRequest === undefined ? {} : { request: screenshotRequest }),
  });
  const liveSimulatorId = liveFrame.status === "live" ? liveFrame.simulatorId : undefined;
  // A failure belongs to the Simulator it happened on. Once the pane shows
  // another, its line and its Try again would name one device and act on the
  // other, so it is dropped.
  const shownSimulator = liveSimulatorId === undefined ? undefined : String(liveSimulatorId);
  useEffect(() => setActionFailure(undefined), [shownSimulator]);
  const rememberedUntil =
    liveSimulatorId === undefined
      ? 0
      : (rememberedInputGrants.current.get(String(liveSimulatorId)) ?? 0);
  const inputAllowed =
    !approvalGated ||
    (liveSimulatorId !== undefined &&
      (appleInputGrantIsLive(controller.runtime, String(liveSimulatorId), Date.now()) ||
        rememberedUntil > Date.now()));
  const needsAllowInput = approvalGated && !inputAllowed;
  const liveSimulatorOrientation = controller.runtime?.orientations?.find(
    (one) => String(one.simulatorId) === String(liveSimulatorId),
  )?.orientation;
  const screenStreamRequest = useMemo(
    () =>
      liveSimulatorId === undefined
        ? undefined
        : {
            kind: "apple-screen-stream-request" as const,
            authority,
            threadId: props.thread.id,
            checkoutId: props.checkoutId,
            simulatorId: liveSimulatorId,
          },
    [authority, liveSimulatorId, props.checkoutId, props.thread.id],
  );
  // A frame is "live" only on a client that can attach one, so a remote or
  // headless client never opens a stream it could not be given.
  const liveScreen = useAppleSimulatorLiveScreen({
    client: props.client,
    enabled: liveFrame.status === "live" && !liveViewStopped && !awaitingChoice,
    attempt: liveViewAttempt,
    ...(screenStreamRequest === undefined ? {} : { request: screenStreamRequest }),
    ...(liveSimulatorOrientation === undefined ? {} : { orientation: liveSimulatorOrientation }),
  });

  // The host re-reads a Simulator's orientation while a view is open, and the
  // runtime snapshot is where it is reported. The snapshot is otherwise pulled
  // only while an action runs, so a pane the person opened directly would keep
  // drawing a stale orientation after Home, a tap, or a change in the foreground app.
  const followingLiveScreen = liveScreen.status === "connecting" || liveScreen.status === "live";
  const refreshRuntime = controller.refresh;
  useEffect(() => {
    if (!followingLiveScreen) return;
    const abort = new AbortController();
    const stopRefresh = scheduleVisibleInterval(
      () => void refreshRuntime(abort.signal).catch(() => undefined),
      3_000,
    );
    return () => {
      abort.abort();
      stopRefresh();
    };
  }, [followingLiveScreen, refreshRuntime]);

  const run = useCallback(
    async (intent: AppleWorkbenchIntent) => {
      const previous = inputFlight.current;
      let release = () => {};
      inputFlight.current = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      setActionFailure(undefined);
      setBusy(true);
      try {
        const base = appleActionRequest({
          intent,
          actionId: createUuid(),
          correlationId: createUuid(),
          authority,
          threadId: props.thread.id,
          checkoutId: props.checkoutId,
          platform,
          ...(scheme === undefined ? {} : { scheme }),
          projectPath: props.tab.projectPath,
        });
        // A read of the Simulator changes nothing, so it is not put through an
        // approval the host would not ask for. Everything else is an effect on
        // the bound checkout and goes through the same native confirmation the
        // rest of Code uses.
        let request = base;
        const simulatorId = "simulatorId" in intent ? String(intent.simulatorId) : undefined;
        const now = Date.now();
        const rememberedUntil =
          simulatorId === undefined ? 0 : (rememberedInputGrants.current.get(simulatorId) ?? 0);
        const grantLive =
          simulatorId !== undefined &&
          (appleInputGrantIsLive(controller.runtime, simulatorId, now) || rememberedUntil > now);
        // Clicks, typed keys, Home, and Lock never raise a confirmation. They
        // ride a live grant or Full access; without either they do not run.
        if (approvalGated && isAppleSimulatorInputKind(intent.kind) && !grantLive) {
          setActionFailure({ kind: "input-not-allowed" });
          return;
        }
        if (approvalGated && isAppleSimulatorOpenInputKind(intent.kind) && grantLive) {
          return;
        }
        if (
          approvalGated &&
          intent.kind !== "screenshot" &&
          intent.kind !== "stop-recording" &&
          !(isAppleSimulatorInputKind(intent.kind) && grantLive)
        ) {
          if (requestApproval === undefined) {
            setActionFailure({ kind: "cannot-confirm" });
            return;
          }
          const approvalId = await requestApproval(base);
          if (approvalId === undefined) {
            setActionFailure({ kind: "not-approved", intent });
            return;
          }
          request = { ...base, approval: { kind: "approved", approvalId: approvalId as never } };
          if (simulatorId !== undefined && isAppleSimulatorOpenInputKind(intent.kind)) {
            rememberedInputGrants.current.set(simulatorId, Date.now() + APPLE_INPUT_GRANT_MS);
            setRememberedGrantEpoch(Date.now());
          }
        }
        const evidence = await controller.execute(request);
        if (
          evidence.outcome === "succeeded" &&
          isAppleSimulatorOpenInputKind(intent.kind) &&
          simulatorId !== undefined
        ) {
          rememberedInputGrants.current.set(simulatorId, Date.now() + APPLE_INPUT_GRANT_MS);
          setRememberedGrantEpoch(Date.now());
        }
        if (
          evidence.outcome === "succeeded" &&
          intent.kind === "shutdown" &&
          simulatorId !== undefined
        ) {
          rememberedInputGrants.current.delete(simulatorId);
          setRememberedGrantEpoch(Date.now());
        }
        if (
          evidence.outcome !== "succeeded" &&
          "simulatorId" in intent &&
          inputDisconnected(evidence)
        ) {
          setActionFailure({ kind: "refused", intent, reason: "input-disconnected" });
        } else if (
          evidence.outcome !== "succeeded" &&
          intent.kind === "rotate" &&
          evidence.diagnostics.some((diagnostic) =>
            diagnostic.message.includes(": rotate-unavailable: "),
          )
        ) {
          setActionFailure({ kind: "refused", intent, reason: "rotate-unavailable" });
        } else if (evidence.outcome !== "succeeded") {
          setActionFailure({ kind: "outcome", intent, outcome: evidence.outcome });
        }
      } catch {
        setActionFailure({ kind: "no-answer", intent });
      } finally {
        setBusy(false);
        release();
      }
    },
    [
      approvalGated,
      authority,
      controller,
      createUuid,
      platform,
      props.checkoutId,
      props.tab.projectPath,
      props.thread.id,
      requestApproval,
      scheme,
    ],
  );

  const cancel = useCallback(
    async (actionId: AppleActionProgress["actionId"]) => {
      setActionFailure(undefined);
      setBusy(true);
      try {
        const cancelled = await controller.cancel({
          kind: "apple-cancel-request",
          threadId: props.thread.id,
          checkoutId: props.checkoutId,
          cancellation: {
            actionId,
            correlationId: createUuid() as never,
            authority,
            reason: "user-requested",
          },
        } as never);
        if (!cancelled) setActionFailure({ kind: "cancel-finished" });
      } catch {
        setActionFailure({ kind: "cancel-no-answer" });
      } finally {
        setBusy(false);
      }
    },
    [authority, controller, createUuid, props.checkoutId, props.thread.id],
  );

  return (
    <AppleWorkbenchPane
      {...(actionFailure === undefined ? {} : { actionFailure })}
      busy={busy}
      liveFrame={liveFrame}
      {...(screenUrl === undefined ? {} : { screenUrl })}
      liveScreen={liveScreen}
      status={controller.status}
      {...(controller.discovery === undefined ? {} : { discovery: controller.discovery })}
      {...(controller.runtime === undefined ? {} : { runtime: controller.runtime })}
      {...(controller.errorMessage === undefined ? {} : { errorMessage: controller.errorMessage })}
      {...(controller.errorCategory === undefined
        ? {}
        : { errorCategory: controller.errorCategory })}
      {...(controller.errorStep === undefined ? {} : { errorStep: controller.errorStep })}
      onCancel={(actionId) => void cancel(actionId)}
      onRetry={controller.retry}
      onRun={(intent) => void run(intent)}
      inputAllowed={inputAllowed}
      needsAllowInput={needsAllowInput}
      {...(props.tab.pane === "device" ? { variant: "device" as const } : {})}
      liveViewStopped={liveViewStopped}
      onLiveView={(next) => {
        setLiveViewStopped(next === "stop");
        if (next === "reconnect") setLiveViewAttempt((attempt) => attempt + 1);
      }}
      onSelectSimulator={setChosenSimulatorId}
      awaitingChoice={awaitingChoice}
    />
  );
}

/**
 * Turn what the reader chose into the exact request the host authorizes.
 *
 * The timeouts are per action rather than one budget: a build may legitimately
 * take minutes, while a capture that has not answered in seconds has not
 * answered at all.
 */
function appleActionRequest(input: {
  readonly intent: AppleWorkbenchIntent;
  readonly actionId: string;
  readonly correlationId: string;
  readonly authority: AppleActionRequest["authority"];
  readonly threadId: AppleActionRequest["threadId"];
  readonly checkoutId: AppleActionRequest["checkoutId"];
  readonly platform: ApplePlatform;
  readonly scheme?: string;
  readonly projectPath: string;
}): AppleActionRequest {
  const intent = input.intent;
  const base = {
    actionId: input.actionId as never,
    correlationId: input.correlationId as never,
    authority: input.authority,
    threadId: input.threadId,
    checkoutId: input.checkoutId,
    approval: { kind: "not-required" as const },
  };
  switch (intent.kind) {
    case "build":
    case "test":
      return {
        ...base,
        kind: intent.kind,
        platform: input.platform,
        ...(input.scheme === undefined ? {} : { scheme: input.scheme }),
        projectPath: input.projectPath as never,
        timeoutMs: 15 * 60_000,
      };
    case "run":
      return {
        ...base,
        kind: "run",
        platform: input.platform,
        ...(input.scheme === undefined ? {} : { scheme: input.scheme }),
        simulatorId: intent.simulatorId,
        projectPath: input.projectPath as never,
        timeoutMs: 15 * 60_000,
      };
    case "boot":
      return { ...base, kind: "boot", simulatorId: intent.simulatorId, timeoutMs: 120_000 };
    case "shutdown":
      return { ...base, kind: "shutdown", simulatorId: intent.simulatorId, timeoutMs: 30_000 };
    case "screenshot":
      return { ...base, kind: "screenshot", simulatorId: intent.simulatorId, timeoutMs: 30_000 };
    case "open-input":
      return {
        ...base,
        kind: "open-input",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        timeoutMs: 30_000,
      };
    case "tap":
      return {
        ...base,
        kind: "tap",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        point: intent.point,
        ...(intent.target === undefined ? {} : { target: intent.target }),
        timeoutMs: 30_000,
      };
    case "swipe":
      return {
        ...base,
        kind: "swipe",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        point: intent.point,
        toPoint: intent.toPoint,
        durationMs: intent.durationMs,
        timeoutMs: 30_000,
      };
    case "long-press":
      return {
        ...base,
        kind: "long-press",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        point: intent.point,
        durationMs: intent.durationMs,
        timeoutMs: 30_000,
      };
    case "pinch":
      return {
        ...base,
        kind: "pinch",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        point: intent.point,
        scale: intent.scale,
        durationMs: intent.durationMs,
        timeoutMs: 30_000,
      };
    case "fold":
      return {
        ...base,
        kind: "fold",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        degrees: intent.degrees,
        timeoutMs: 30_000,
      };
    case "type-text":
      return {
        ...base,
        kind: "type-text",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        text: intent.text,
        timeoutMs: 30_000,
      };
    case "key-press":
      return {
        ...base,
        kind: "key-press",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        key: intent.key,
        timeoutMs: 30_000,
      };
    case "repair-input":
      return {
        ...base,
        kind: "repair-input",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        timeoutMs: 30_000,
      };
    case "start-recording":
    case "stop-recording":
      return {
        ...base,
        kind: intent.kind,
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        timeoutMs: 60_000,
      };
    case "open-url":
      return {
        ...base,
        kind: "open-url",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        url: intent.url,
        timeoutMs: 30_000,
      };
    case "rotate":
      return {
        ...base,
        kind: "rotate",
        simulatorId: intent.simulatorId,
        requestedBy: localUserActor(),
        ...(intent.orientation === undefined ? {} : { orientation: intent.orientation }),
        timeoutMs: 30_000,
      };
  }
}

/** The desktop names a Simulator whose input Device Hub took by this reason. */
function inputDisconnected(evidence: AppleBuildEvidence): boolean {
  return evidence.diagnostics.some((diagnostic) =>
    diagnostic.message.includes(": input-disconnected: "),
  );
}

/** Matches the local host principal used elsewhere on this Mac. */
function localUserActor(): { readonly kind: "local-user"; readonly actorId: never } {
  return {
    kind: "local-user",
    actorId: "00000000-0000-4000-8000-000000000002" as never,
  };
}

function GitWorkspaceSurface(
  props: CodeWorkspaceProps & {
    readonly nextUuid: () => string;
    readonly onOpenModeMenu?: () => void;
    readonly scope: {
      readonly checkoutId: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
      readonly threadId: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
    };
    readonly tab: Extract<CodeTab, { readonly kind: "code-git" }>;
    readonly offersPullRequest: boolean;
  },
) {
  const activeView = props.controller.activeView;
  const repositories = useMemo(
    () => (activeView === undefined ? [] : reachableGitRepositoriesForThread(activeView)),
    [activeView],
  );
  const defaultCheckout =
    activeView === undefined ? props.scope.checkoutId : defaultGitCheckoutId(activeView);
  const [selectedCheckoutId, setSelectedCheckoutId] = useState(defaultCheckout);
  useEffect(() => {
    setSelectedCheckoutId(defaultCheckout);
  }, [props.scope.threadId, defaultCheckout]);
  const effectiveCheckoutId =
    repositories.length === 0 ||
    repositories.some((repo) => String(repo.checkoutId) === String(selectedCheckoutId))
      ? selectedCheckoutId
      : defaultCheckout;
  const effectiveScope = useMemo(
    () => ({ threadId: props.scope.threadId, checkoutId: effectiveCheckoutId }),
    [props.scope.threadId, effectiveCheckoutId],
  );
  const [observation, setObservation] = useState<GitObservation>();
  const [failure, setFailure] = useState<string>();
  const [submodules, setSubmodules] = useState<CheckoutSubmodulesView>();
  const [retryingSubmodules, setRetryingSubmodules] = useState(false);
  const observationRequestRef = useRef(0);
  const submodulesRequestRef = useRef(0);
  const effectiveRepositoriesClient = useMemo(() => {
    if (props.projectRepositoriesClient !== undefined) return props.projectRepositoriesClient;
    if (props.serverUrl === undefined || props.windowCapability === undefined) return undefined;
    try {
      return createProjectRepositoriesClient({
        baseUrl: props.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: props.windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [props.projectRepositoriesClient, props.serverUrl, props.windowCapability]);
  const observeSubmodules = useCallback(async () => {
    const listSubmodules = effectiveRepositoriesClient?.listCheckoutSubmodules;
    if (listSubmodules === undefined) return;
    const requestId = (submodulesRequestRef.current += 1);
    try {
      const view = await listSubmodules(effectiveScope.threadId, effectiveScope.checkoutId);
      if (submodulesRequestRef.current !== requestId) return;
      setSubmodules(view);
    } catch {
      if (submodulesRequestRef.current !== requestId) return;
      setSubmodules(undefined);
    }
  }, [effectiveRepositoriesClient, effectiveScope]);
  const observe = useCallback(async () => {
    const requestId = (observationRequestRef.current += 1);
    setFailure(undefined);
    try {
      const result = await props.client.executeOperation({
        kind: "observe-git",
        operationId: props.nextUuid() as never,
        gitOperationId: props.nextUuid() as never,
        maxDiffBytes: 1024 * 1024,
        ...effectiveScope,
      });
      if (observationRequestRef.current !== requestId) return;
      if (result.kind === "git-observed") setObservation(result);
      else if (result.kind === "operation-failed") setFailure(result.failure.message);
      else setFailure("Git status could not be read.");
    } catch {
      if (observationRequestRef.current !== requestId) return;
      setFailure("Git status is unavailable. Reconnect and retry.");
    }
  }, [props.client, props.nextUuid, effectiveScope]);

  useEffect(() => {
    setObservation(undefined);
    setSubmodules(undefined);
    void observe();
    void observeSubmodules();
    return () => {
      observationRequestRef.current += 1;
      submodulesRequestRef.current += 1;
    };
  }, [observe, observeSubmodules]);

  const handleRetrySubmodules = useCallback(() => {
    const retry = effectiveRepositoriesClient?.retryCheckoutSubmodules;
    if (retry === undefined) return;
    setRetryingSubmodules(true);
    const requestId = (submodulesRequestRef.current += 1);
    void retry(effectiveScope.threadId, effectiveScope.checkoutId)
      .then((outcome) => {
        if (submodulesRequestRef.current !== requestId) return;
        if (outcome.view !== undefined) setSubmodules(outcome.view);
        if (outcome.kind === "checkout-submodules-initialized") void observe();
      })
      .catch(() => undefined)
      .finally(() => {
        if (submodulesRequestRef.current === requestId) setRetryingSubmodules(false);
      });
  }, [effectiveRepositoriesClient, effectiveScope, observe]);

  const refreshingClient = useMemo(
    (): CheckoutThreadClient => ({
      ...props.client,
      async executeOperation(command) {
        const result = await props.client.executeOperation(command);
        if (result.kind === "git-mutation-state" && result.state === "completed") void observe();
        return result;
      },
    }),
    [observe, props.client],
  );

  if (failure !== undefined) {
    return (
      <>
        {repositories.length > 1 ? (
          <CodeRepositoryPicker
            label="Repository"
            onSelect={setSelectedCheckoutId}
            repositories={repositories}
            selectedCheckoutId={effectiveCheckoutId}
          />
        ) : null}
        <ToolUnavailable
          action={{ label: "Try again", onClick: () => void observe(), glyph: RefreshCw }}
          reason={failure}
          failed
          title="Git can't be read"
          tool="review"
        />
      </>
    );
  }
  if (observation === undefined) {
    return <GitObservationLoading />;
  }
  const policy = props.controller.activeView?.thread.executionPolicy;
  if (policy === undefined) {
    return (
      <ToolUnavailable
        reason="Octant is still reading what this thread may do."
        title="Git can't open yet"
        tool="review"
      />
    );
  }
  if (decidesCodeEffectsByApproval(policy) && props.approvals?.git === undefined) {
    return <ApprovalUnavailable tool="review" />;
  }
  return (
    <CodeGitPane
      key={String(effectiveScope.checkoutId)}
      client={refreshingClient}
      createGitOperationId={() => props.nextUuid() as never}
      createOperationId={() => props.nextUuid() as never}
      executionPolicy={policy}
      observation={observation}
      onRefresh={() => void observe()}
      {...(repositories.length > 1
        ? { repositories, onSelectRepository: setSelectedCheckoutId }
        : {})}
      {...(submodules === undefined
        ? {}
        : {
            submodules,
            onRetrySubmodules: handleRetrySubmodules,
            retryingSubmodules,
          })}
      {...(props.onOpenModeMenu === undefined ? {} : { onOpenModeMenu: props.onOpenModeMenu })}
      {...(props.onOpenSurface === undefined || !props.offersPullRequest
        ? {}
        : { onReviewPullRequest: () => props.onOpenSurface!("code-pr") })}
      {...(props.approvals?.git === undefined ? {} : { requestApproval: props.approvals.git })}
      scope={effectiveScope}
      strict={props.controller.activeView?.thread.strict ?? props.strictDefault ?? true}
    />
  );
}

function PullRequestWorkspaceSurface(
  props: CodeWorkspaceProps & {
    readonly nextUuid: () => string;
    readonly onOpenModeMenu?: () => void;
    readonly scope: {
      readonly checkoutId: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
      readonly threadId: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
    };
    readonly tab: Extract<CodeTab, { readonly kind: "code-pr" }>;
  },
) {
  const activeView = props.controller.activeView;
  const repositories = useMemo(
    () => (activeView === undefined ? [] : reachableGitRepositoriesForThread(activeView)),
    [activeView],
  );
  const defaultCheckout =
    activeView === undefined ? props.scope.checkoutId : defaultGitCheckoutId(activeView);
  const [selectedCheckoutId, setSelectedCheckoutId] = useState(defaultCheckout);
  useEffect(() => {
    setSelectedCheckoutId(defaultCheckout);
  }, [props.scope.threadId, defaultCheckout]);
  const effectiveCheckoutId =
    repositories.length === 0 ||
    repositories.some((repo) => String(repo.checkoutId) === String(selectedCheckoutId))
      ? selectedCheckoutId
      : defaultCheckout;
  const effectiveScope = useMemo(
    () => ({ threadId: props.scope.threadId, checkoutId: effectiveCheckoutId }),
    [props.scope.threadId, effectiveCheckoutId],
  );
  const [review, setReview] = useState<CodePullRequestReview>();
  const [failure, setFailure] = useState<string>();
  const reviewRequestRef = useRef(0);
  const observe = useCallback(async () => {
    const requestId = (reviewRequestRef.current += 1);
    setFailure(undefined);
    try {
      const result = await props.client.executeOperation({
        kind: "observe-pull-request",
        operationId: props.nextUuid() as never,
        maxDiffBytes: 1024 * 1024,
        ...effectiveScope,
      });
      if (reviewRequestRef.current !== requestId) return;
      if (result.kind === "pull-request-review") setReview(result);
      else if (result.kind === "operation-failed") setFailure(result.failure.message);
      else setFailure("The pull request could not be read.");
    } catch {
      if (reviewRequestRef.current !== requestId) return;
      setFailure("The pull request is unavailable. Reconnect and retry.");
    }
  }, [props.client, props.nextUuid, effectiveScope]);

  useEffect(() => {
    setReview(undefined);
    void observe();
    return () => {
      reviewRequestRef.current += 1;
    };
  }, [observe]);
  // The form commits what is staged and pushes the branch before it opens the
  // pull request, so it reads the checkout as the Git pane does. A checkout
  // that cannot be read leaves the form opening the pull request only.
  const [gitObservation, setGitObservation] = useState<GitObservation>();
  const gitRequestRef = useRef(0);
  const observeGit = useCallback(async () => {
    const requestId = (gitRequestRef.current += 1);
    try {
      const result = await props.client.executeOperation({
        kind: "observe-git",
        operationId: props.nextUuid() as never,
        gitOperationId: props.nextUuid() as never,
        maxDiffBytes: 1,
        ...effectiveScope,
      });
      if (gitRequestRef.current !== requestId) return;
      setGitObservation(result.kind === "git-observed" ? result : undefined);
    } catch {
      if (gitRequestRef.current === requestId) setGitObservation(undefined);
    }
  }, [props.client, props.nextUuid, effectiveScope]);
  const createsPullRequest = review !== undefined && review.state !== "observed";
  useEffect(() => {
    setGitObservation(undefined);
    if (createsPullRequest) void observeGit();
    return () => {
      gitRequestRef.current += 1;
    };
  }, [observeGit, createsPullRequest]);

  const picker =
    repositories.length > 1 ? (
      <CodeRepositoryPicker
        label="Repository"
        onSelect={setSelectedCheckoutId}
        repositories={repositories}
        selectedCheckoutId={effectiveCheckoutId}
      />
    ) : null;

  if (failure !== undefined) {
    return (
      <>
        {picker}
        <ToolUnavailable
          action={{ label: "Try again", onClick: () => void observe(), glyph: RefreshCw }}
          reason={failure}
          failed
          title="This pull request can't be read"
          tool="pull-request"
        />
      </>
    );
  }
  if (review === undefined) {
    return (
      <>
        {picker}
        <p role="status">Loading linked pull request…</p>
      </>
    );
  }
  const policy = activeView?.thread.executionPolicy;
  if (policy === undefined) {
    return (
      <ToolUnavailable
        reason="Octant is still reading what this thread may do."
        title="This pull request can't open yet"
        tool="pull-request"
      />
    );
  }
  if (
    review.state !== "observed" &&
    decidesCodeEffectsByApproval(policy) &&
    props.approvals?.pullRequest === undefined
  ) {
    return <ApprovalUnavailable tool="pull-request" />;
  }
  const openSurface = props.onOpenSurface;
  return (
    <>
      {picker}
      <CodePullRequestPane
        key={String(effectiveScope.checkoutId)}
        client={props.client}
        createOperationId={() => props.nextUuid() as never}
        executionPolicy={policy}
        {...(activeView === undefined ? {} : { projectId: activeView.thread.projectId })}
        {...(props.onOpenModeMenu === undefined ? {} : { onOpenModeMenu: props.onOpenModeMenu })}
        {...(props.browserAutomationClient === undefined
          ? {}
          : {
              browserProof: {
                client: props.browserAutomationClient,
                threadId: decodeBrowserThreadId(String(effectiveScope.threadId)),
              },
            })}
        review={review}
        {...(openSurface === undefined
          ? {}
          : { onNavigateWorktree: () => openSurface("code-git") })}
        {...(props.approvals?.pullRequest === undefined
          ? {}
          : { requestApproval: props.approvals.pullRequest })}
        {...(gitObservation === undefined || activeView === undefined
          ? {}
          : {
              git: {
                observation: gitObservation,
                deliveryBranch: activeView.thread.deliveryTarget.branchIntent,
                baseBranch: activeView.thread.deliveryTarget.proposedBaseBranch,
                remote: activeView.thread.deliveryTarget.remoteName,
                createGitOperationId: () => props.nextUuid() as never,
                refresh: observeGit,
                ...(props.approvals?.git === undefined
                  ? {}
                  : { requestApproval: props.approvals.git }),
              },
            })}
        onRefresh={() => {
          void observe();
          if (createsPullRequest) void observeGit();
        }}
        scope={effectiveScope}
      />
    </>
  );
}

function GitObservationLoading() {
  return <OctantEmpty state="loading" title="Loading Git state" />;
}

/**
 * The composer draft with terminal output added as a quote chip.
 *
 * The selection is quoted rather than pasted in as prose: terminal output is
 * full of characters a model would otherwise read as instructions, and the
 * quote's fence keeps what the user is asking about separate from what they
 * are asking. The quote owns the fence rules (see `composerQuoteText`).
 */
export function appendTerminalSelection(
  draft: string,
  selection: string,
  threadId?: string,
): string {
  return appendComposerQuote(
    draft,
    {
      source: TERMINAL_QUOTE_SOURCE,
      text: selection,
      comment: "",
    },
    threadId === undefined
      ? undefined
      : { threadId: threadDraftScope(THREAD_ROUTE.checkout, threadId) },
  );
}

/** What to tell the reader when the host declines to move the thread. */
function checkoutRebindRefusal(reason: ThreadCheckoutRebindRefusal): string {
  switch (reason) {
    case "already-bound":
      return "This thread is already on the checkout its Project binds. Reload the window to pick up the current state.";
    case "managed-worktree":
      return "This thread owns its own worktree, so it cannot take up the Project's checkout. Start a new thread instead.";
    case "checkout-unavailable":
      return "Octant could not read the Project's repository, so there is no checkout to move to. Relink the Project and try again.";
  }
}

/**
 * The checkout tools' one state for a thread whose checkout is out of reach.
 * Reading again cannot bring it back, so its one action is the step that
 * helps: moving the thread onto its Project's checkout. Terminal and Tests
 * draw it; Files, Review and Run and debug draw the same state with Try again.
 */
function ThreadCheckoutUnavailable(props: {
  readonly controller: CheckoutThreadController;
  readonly threadId: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
  readonly reason?: string;
  readonly tool: "terminal" | "tests";
}) {
  const [refusal, setRefusal] = useState<string>();
  const rebind = async () => {
    setRefusal(undefined);
    const outcome = await props.controller.rebindThreadCheckout(props.threadId);
    // A successful rebind reinstalls the thread view, so this surface is
    // replaced by the tool rather than needing to clear anything itself.
    if (outcome === undefined) {
      setRefusal("Octant could not reach this computer. Reconnect and try again.");
      return;
    }
    if (outcome.status === "refused") setRefusal(checkoutRebindRefusal(outcome.reason));
  };
  return (
    <CheckoutUnreadable
      action={{ label: "Use the Project's checkout", onClick: () => void rebind(), glyph: Folder }}
      reason={refusal ?? props.reason ?? "The thread's checkout is unavailable."}
      tool={props.tool}
    />
  );
}

function TerminalWorkspaceSurface(
  props: CodeWorkspaceProps & {
    readonly nextUuid: () => string;
    readonly onOpenModeMenu?: () => void;
    readonly scope: {
      readonly checkoutId: NonNullable<CheckoutThreadController["activeView"]>["checkout"]["id"];
      readonly threadId: NonNullable<CheckoutThreadController["activeView"]>["thread"]["id"];
    };
    readonly checkoutAvailability: "available" | "unavailable" | "waiting";
    readonly terminal?: TerminalResult;
    /** The shell this surface shows: the tab's own, or one of its splits'. */
    readonly terminalId: CodeTerminalId;
    /** The tab's own shell, under which every shell the tab starts is noted. */
    readonly tabTerminalId: CodeTerminalId;
    /** A split the person just made, whose shell starts without a second ask. */
    readonly startsShell?: boolean;
    /**
     * A split that came back with the layout. Bringing its tab forward asks
     * for the tab's own shell, not this one's: it reattaches a shell still
     * running and starts none until the person asks.
     */
    readonly restoredSplit?: boolean;
    readonly onSplit?: (direction: "right" | "down") => void;
    readonly onCloseSplit?: () => void;
    readonly threadPolicy: ProviderExecutionPolicy;
    /** The thread's working directory inside its checkout, where its shell starts. */
    readonly startsIn?: string;
    /** The thread's provider's program, when it has one a terminal tab can open. */
    readonly providerProgramName?: string;
    /** Set for a thread whose Project is on a server. */
    readonly onServer?: boolean;
  },
) {
  const TERMINAL_REATTACH_INITIAL_MS = 500;
  const providerTab = props.tab.kind === "code-terminal" && props.tab.program === "provider";
  const TERMINAL_REATTACH_MAX_MS = 4_000;
  const [terminal, setTerminal] = useState(props.terminal);
  const [terminalId, setTerminalId] = useState(props.terminalId);
  const [failure, setFailure] = useState<string>();
  const [reattaching, setReattaching] = useState(
    props.terminal === undefined && props.checkoutAvailability === "available",
  );
  const [starting, setStarting] = useState(false);
  const startInFlight = useRef(false);
  // The shell this view's own start asked for, whose opening it answers.
  const [startedTerminalId, setStartedTerminalId] = useState<CodeTerminalId>();
  // Restoring a tab may attach a surviving process, but does not authorize a
  // new shell. Only this session's explicit tab activation may start one.
  const tabActivated = useTabActivatedThisSession(props.tab.id);
  const activatedThisSession =
    props.startsShell === true || (tabActivated && props.restoredSplit !== true);
  const closeTab = useContext(TerminalTabCloseContext);
  const dockProgramKey = useContext(DockTerminalProgramKeyContext);
  const programKey = dockProgramKey?.(String(props.tab.id)) ?? String(props.tab.id);
  const autoStarted = useRef(false);
  const startRef = useRef<(terminalId?: CodeTerminalId) => Promise<void>>(async () => {});
  useEffect(() => {
    setTerminalId(props.terminalId);
    autoStarted.current = false;
  }, [props.scope.threadId, props.terminalId]);
  useEffect(() => {
    if (props.terminal !== undefined) {
      setTerminal(props.terminal);
      setReattaching(false);
      return;
    }
    if (props.checkoutAvailability !== "available") {
      setReattaching(false);
      return;
    }
    if (props.threadPolicy === "plan") {
      setReattaching(false);
      return;
    }
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let resumeListener: (() => void) | undefined;
    let absentAttempts = 0;
    setReattaching(true);
    // A terminal that is genuinely gone used to be re-attached every 500 ms
    // forever, including while the window was hidden. Back off on each miss and
    // stop scheduling while hidden; becoming visible resumes the wait.
    const scheduleReattach = () => {
      const delay = Math.min(
        TERMINAL_REATTACH_INITIAL_MS * 2 ** Math.min(absentAttempts, 3),
        TERMINAL_REATTACH_MAX_MS,
      );
      absentAttempts += 1;
      if (documentIsVisible()) {
        refreshTimer = setTimeout(() => void reattach(false), delay);
        return;
      }
      resumeListener = () => {
        resumeListener = undefined;
        refreshTimer = setTimeout(() => void reattach(false), delay);
      };
      document.addEventListener("visibilitychange", resumeListener, { once: true });
    };
    const reattach = async (initial: boolean) => {
      if (startInFlight.current) {
        // The start already under way owns the wait: it shows its own
        // connecting state and installs the terminal it gets. This attach
        // used to leave "reattaching" raised while stepping aside, and no
        // later poll lowered it, so the terminal that start delivered stayed
        // hidden behind a connecting screen for the rest of the session.
        if (initial) setReattaching(false);
        scheduleReattach();
        return;
      }
      let absent = false;
      try {
        const result = await props.client.executeOperation({
          kind: "attach-terminal",
          operationId: props.nextUuid() as never,
          terminalId,
          ...props.scope,
        });
        if (!active) return;
        if (result.kind === "terminal-state" && result.state === "unavailable") {
          // The attach was a probe: the shell was never started, which is a
          // state the host reports, not a failure it journals.
          absent = true;
        } else if (result.kind === "terminal-state") {
          setTerminal(result);
          setFailure(undefined);
          setStarting(false);
          return;
        }
        if (
          result.kind === "operation-failed" &&
          result.failure.category === "unauthorized" &&
          terminalHeldElsewhere(result.failure.message)
        ) {
          const replacementTerminalId = props.nextUuid() as unknown as CodeTerminalId;
          setTerminalId(replacementTerminalId);
          setFailure(undefined);
          setReattaching(false);
          if (activatedThisSession && !autoStarted.current) {
            autoStarted.current = true;
            void startRef.current(replacementTerminalId);
          }
          return;
        }
        if (result.kind === "operation-failed" && result.failure.category !== "unavailable") {
          setFailure(result.failure.message);
          return;
        }
        if (!absent) absent = result.kind === "operation-failed";
      } catch (error) {
        if (active && terminalRecoveryFailureCategory(error) !== "unavailable") {
          setFailure(
            "Terminal recovery is temporarily unavailable. You can start a fresh terminal.",
          );
          return;
        }
        absent = true;
      } finally {
        if (active && initial) setReattaching(false);
      }
      if (
        active &&
        initial &&
        absent &&
        activatedThisSession &&
        !autoStarted.current &&
        props.threadPolicy !== "plan"
      ) {
        autoStarted.current = true;
        void startRef.current();
      }
      if (active) {
        scheduleReattach();
      }
    };
    void reattach(true);
    return () => {
      active = false;
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
      if (resumeListener !== undefined) {
        document.removeEventListener("visibilitychange", resumeListener);
      }
    };
  }, [
    activatedThisSession,
    props.checkoutAvailability,
    props.client,
    props.nextUuid,
    props.scope.checkoutId,
    props.scope.threadId,
    props.tab.id,
    props.terminal,
    terminalId,
    props.threadPolicy,
  ]);

  const start = async (requestedTerminalId: CodeTerminalId = terminalId) => {
    if (startInFlight.current) return;
    startInFlight.current = true;
    setStarting(true);
    const operationId = props.nextUuid() as never;
    const command = {
      kind: "start-terminal",
      operationId,
      terminalId: requestedTerminalId,
      columns: 100,
      rows: 30,
      credentialRefs: [],
      ...(providerTab ? { program: "provider" as const } : {}),
      ...props.scope,
    } as const;
    setFailure(undefined);
    setStartedTerminalId(requestedTerminalId);
    let attachingAcceptedStart = false;
    try {
      // Opening a terminal is the user's own act; the host authorizes it as
      // user-initiated without a prompt (Plan mode still refuses).
      const starting = props.client.executeOperation(command);
      noteShellStarted(props.tabTerminalId, {
        terminalId: requestedTerminalId,
        started: starting,
      });
      const result = await starting;
      if (result.kind === "terminal-state") setTerminal(result);
      else if (result.kind === "operation-accepted") attachingAcceptedStart = true;
      else if (result.kind === "operation-failed") setFailure(result.failure.message);
      else
        setFailure(
          "This computer returned no terminal process. Octant will retry when it is available.",
        );
    } catch {
      setFailure("Terminal start or approval failed. Reconnect, verify the checkout, and retry.");
    } finally {
      startInFlight.current = false;
      if (!attachingAcceptedStart) setStarting(false);
    }
  };
  startRef.current = start;

  if (props.checkoutAvailability === "waiting") {
    return <OctantEmpty state="loading" title="Connecting repository checkout" />;
  }
  if (props.checkoutAvailability === "unavailable") {
    // A cleaned-up worktree is not a broken checkout: moving the thread to the
    // Project's own folder would leave its branch behind, and the way back is
    // the thread's Restore worktree.
    const cleanedUp = props.controller.activeView?.worktreeCleanup;
    if (cleanedUp !== undefined) {
      return (
        <ToolUnavailable
          reason={cleanedUpWorktreeSentence(cleanedUp)}
          title="This worktree was cleaned up"
          tool="terminal"
        />
      );
    }
    return (
      <ThreadCheckoutUnavailable
        controller={props.controller}
        {...(props.checkoutUnavailableReason === undefined
          ? {}
          : { reason: props.checkoutUnavailableReason })}
        threadId={props.scope.threadId}
        tool="terminal"
      />
    );
  }
  if (reattaching || starting) {
    return (
      <OctantEmpty
        state="loading"
        title={reattaching ? "Reattaching repository terminal" : "Starting repository terminal"}
      />
    );
  }
  if (terminal !== undefined) {
    return (
      <CodeTerminalPane
        client={props.client}
        createOperationId={() => props.nextUuid() as never}
        executionPolicy={props.threadPolicy}
        offerBrowserGrant={!providerTab}
        {...(props.onServer === true ? { onServer: true } : {})}
        startedHere={
          startedTerminalId !== undefined &&
          String(startedTerminalId) === String(terminal.terminalId)
        }
        onOpeningDrawn={() => setStartedTerminalId(undefined)}
        onRunningProgram={(program) =>
          publishRunningProgram(programKey, program, String(terminal.terminalId))
        }
        {...(props.startsIn === undefined ? {} : { startsIn: props.startsIn })}
        {...(props.onSplit === undefined ? {} : { onSplit: props.onSplit })}
        {...(props.onCloseSplit === undefined
          ? closeTab === undefined
            ? {}
            : { onCloseTab: closeTab }
          : { onCloseSplit: props.onCloseSplit })}
        {...(providerTab && props.providerProgramName !== undefined
          ? { providerProgramName: props.providerProgramName }
          : {})}
        onAddSelectionToThread={(selection) =>
          props.controller.setPendingDraft(
            appendTerminalSelection(
              props.controller.pendingDraft,
              selection,
              String(props.scope.threadId),
            ),
          )
        }
        {...(props.onOpenModeMenu === undefined ? {} : { onOpenModeMenu: props.onOpenModeMenu })}
        {...(props.onOpenSurface === undefined
          ? {}
          : {
              onOpenAnotherTerminal: () =>
                props.onOpenSurface?.("code-terminal", {
                  terminalId: props.nextUuid() as unknown as CodeTerminalId,
                }),
            })}
        {...(props.onOpenSurface === undefined || props.providerProgramName === undefined
          ? {}
          : {
              onOpenProviderTerminal: {
                name: props.providerProgramName,
                open: () =>
                  props.onOpenSurface?.("code-terminal", {
                    terminalId: decodeCodeTerminalId(props.nextUuid()),
                    program: "provider",
                    title: props.providerProgramName ?? "Terminal",
                  }),
              },
            })}
        {...(props.onPinTerminal === undefined
          ? {}
          : {
              onPinTerminal: () =>
                props.onPinTerminal?.({
                  threadId: props.scope.threadId,
                  checkoutId: props.scope.checkoutId,
                  terminalId,
                }),
            })}
        restart={{
          columns: 100,
          createTerminalId: () => terminalId,
          credentialRefs: [],
          ...(providerTab ? { program: "provider" as const } : {}),
          ...(providerTab ||
          props.projectExtraFolders === undefined ||
          props.projectExtraFolders.length === 0
            ? {}
            : { folders: props.projectExtraFolders }),
          rows: 30,
        }}
        result={terminal}
        scope={props.scope}
      />
    );
  }
  return (
    <ToolUnavailable
      {...(props.threadPolicy === "plan"
        ? props.onOpenModeMenu === undefined
          ? {}
          : { action: { label: "Change access", onClick: props.onOpenModeMenu } }
        : { action: { label: "Start terminal", onClick: () => void start() } })}
      reason={
        (failure === undefined ? undefined : checkoutUnreadableReason(failure)) ??
        (props.threadPolicy === "plan"
          ? "Plan access is read-only, so it can't start a terminal."
          : "Octant never restarts a terminal on its own.")
      }
      failed={failure !== undefined}
      title="No terminal attached"
      tool="terminal"
    />
  );
}

function terminalRecoveryFailureCategory(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "category" in error
    ? String(error.category)
    : undefined;
}

/** This thread asks before it acts, and only the desktop app can show the question. */
function ApprovalUnavailable(props: { readonly tool: "pull-request" | "review" | "tests" }) {
  return (
    <ToolUnavailable
      reason="This thread asks before it acts, and this window can't ask. Open it in the desktop app."
      title={APPROVAL_TITLES[props.tool]}
      tool={props.tool}
    />
  );
}

const APPROVAL_TITLES = {
  "pull-request": "This pull request can't open here",
  review: "Git can't open here",
  tests: "Tests can't open here",
} as const;

/** The panel tool whose mark a restored tab's state wears. */
function toolOfTab(kind: CodeWorkspaceProps["tab"]["kind"]): RightUtilityDockSurfaceId {
  switch (kind) {
    case "code-file":
      return "files";
    case "code-terminal":
      return "terminal";
    case "code-test":
      return "tests";
    case "code-pr":
      return "pull-request";
    case "apple-workbench":
      return "ios-simulator";
    default:
      return "review";
  }
}
