import type { CloudDocuments } from "../cloudDocuments/cloudDocuments";
import type { LocalDocument } from "./writtenDocuments";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import type { PreviewTarget } from "@octant/contracts/previews";
import type { CodeReviewFileRequest } from "../checkout/codeReviewNavigation";
import type { CitedFile } from "../markdown/citedFile";
import type { WorkFileOpenRequest } from "../folder/WorkFilesPanel";
import type { SubagentWorkerThread } from "../agents/AgentHierarchyPanel";
import type { AgentRunViewRequest } from "../agents/AgentRunHierarchy";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeProjectPullRequestRow } from "@octant/contracts";
import type { NavigatorAssistantModelRef, SettingsDeepLink } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { AndroidToolchainClient } from "@octant/client-runtime/android-toolchain-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { PlanClient } from "@octant/client-runtime/plan-client";
import type { PullRequestReviewClient } from "@octant/client-runtime/pull-request-review-client";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import type { WorkFileListingClient } from "@octant/client-runtime/work-file-listing-client";
import type {
  CheckoutThreadBootstrap,
  CodeCheckoutId,
  CodeRelativePath,
  CheckoutThreadView,
} from "@octant/contracts/checkout-threads";
import type { ProjectSummary } from "@octant/contracts";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { FolderlessThreadReadCursorStore } from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { PickerGroup } from "@octant/domain";
import type { ProviderController } from "../providers/useProviderController";
import type { OctantHostBridge } from "./hostBridge";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";
import type { SideChatSidecar } from "@octant/contracts";
import type {
  NavigatorConversationActivity,
  NavigatorConversationClients,
} from "../navigator/NavigatorPanel";
import type { NavigatorAssistantController } from "../navigator/useNavigatorAssistant";

export interface NavigatorDockContext {
  readonly controller: NavigatorAssistantController;
  readonly conversation?: NavigatorConversationClients;
  readonly onChooseModel?: (model: NavigatorAssistantModelRef) => void;
  readonly onOpenSettings: (target: SettingsDeepLink) => void;
  readonly onActivity?: (activity: NavigatorConversationActivity | undefined) => void;
}

export interface ThreadUtilityDockSubject {
  readonly checkoutId?: CodeCheckoutId;
  /** Where the thread runs, as workspace checkout thread tabs carry it; absent means this computer. */
  readonly hostId?: string;
  readonly mode: ThreadRoute;
  readonly projectId?: ProjectId;
  readonly threadId: string;
  /** Live title of the thread, handed to thread-scoped bots such as Navigator. */
  readonly threadTitle?: string;
}

export interface ThreadUtilityDockContentProps {
  readonly decisionAccess?: import("../decisions/decisionAccess").DecisionAccess;
  readonly agentRunClient?: AgentRunClient;
  readonly agentRunSettingsClient?: AgentRunSettingsClient;
  /** A fresh request to show the Agents list or one child's detail. */
  readonly requestedAgentView?: AgentRunViewRequest;
  /** Clears that request when the reader returns from a child's detail. */
  readonly onAgentViewRequestHandled?: () => void;
  /**
   * On a coordinator thread's dock: the workers it started, as this window's
   * own thread list names them, for the Agents tool.
   */
  readonly coordinatorWorkers?: ReadonlyArray<SubagentWorkerThread>;
  readonly onOpenCoordinatorWorker?: (threadId: string) => void;
  readonly requestedAgentReview?: AgentResultReviewRequest;
  readonly requestedCodeReviewFile?: CodeReviewFileRequest;
  /** A file a reply cited, for the Files tool to open; a new object asks again. */
  readonly requestedCitedFile?: { readonly file: CitedFile };
  readonly onAgentReviewBack?: () => void;
  readonly onFullReview?: () => void;
  readonly onReviewAgentChanges?: (request: AgentResultReviewRequest) => void;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly appleProjectPath?: string;
  /** The active checkout Project's extra folders, by absolute path, for the Files tool. */
  readonly projectExtraFolders?: ReadonlyArray<string>;
  readonly appleToolchainClient?: AppleToolchainClient;
  readonly androidToolchainClient?: AndroidToolchainClient;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly browserContextId?: string;
  readonly onAgentBrowserRecovery?: (
    reason: "no-tool-transport" | "excluded-by-thread-constraints" | "host-lends-no-browser",
  ) => void;
  readonly canvasClient?: CanvasClient;
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly folderlessThreadReadCursorStore: FolderlessThreadReadCursorStore;
  readonly checkoutThreadClient?: CheckoutThreadClient;
  /**
   * The checkout thread's own controller, for the tools built on the Code workspace
   * tab (Terminal, Tests, iOS Simulator). Every other tool reads the view and
   * the client, so a streaming turn redraws only the tools that show it.
   */
  readonly checkoutThreadController?: CheckoutThreadController;
  /** The checkout thread as its own controller last read it. */
  readonly checkoutThreadView?: CheckoutThreadView;
  /** Settings › Editor & terminal's diff layout, the default while the thread has no stored choice. */
  readonly codeDiffLayout?: CheckoutThreadBootstrap["settings"]["defaultDiffLayout"];
  readonly checkoutProviderGroups?: ReadonlyArray<PickerGroup>;
  /**
   * Chat's and Work's picker groups, beside Code's, so a Canvas the Artifacts
   * tool opens reads the picker of its own mode, which is its owning thread's.
   */
  readonly folderlessProviderGroups?: ReadonlyArray<PickerGroup>;
  readonly folderProviderGroups?: ReadonlyArray<PickerGroup>;
  readonly hostBridge?: OctantHostBridge;
  /** Navigator context when the host serves Navigator, for the thread dock tab. */
  readonly navigator?: NavigatorDockContext;
  readonly onOpenFile: (relativePath: CodeRelativePath) => void;
  /** Shows one changed file's changes in the thread's Review. */
  readonly onReviewFile?: (relativePath: CodeRelativePath) => void;
  /** Opens the checkout thread's Git view, where its changes are committed. */
  readonly onOpenGit?: () => void;
  readonly onBrowserContextCreated?: (contextId: string) => void;
  /** Selects one of the active Project's pull requests for the dock's Review pane. */
  readonly onSelectProjectPullRequest?: (row: CodeProjectPullRequestRow) => void;
  readonly onSidecarOpened: (sidecar: SideChatSidecar) => void;
  readonly planClient?: PlanClient;
  readonly pullRequestReviewClient?: PullRequestReviewClient;
  readonly providerController?: ProviderController;
  /** Marks the row the shell currently shows in Review, wherever it was chosen. */
  readonly selectedProjectPullRequestKey?: string;
  readonly serverUrl?: string;
  readonly shipClient?: ShipClient;
  readonly workFileListingClient?: WorkFileListingClient;
  /** Opens one listed Work file in the preview surface. */
  readonly onOpenWorkFile?: (request: WorkFileOpenRequest) => void;
  readonly sidecarThreadId?: ThreadId;
  // A docked Code tool names the reason a checkout is unreadable with the same
  // Project summary and project client the workspace tab uses; resolved by the
  // module against the thread's own Project, never assumed to be the active one.
  readonly projects?: ReadonlyArray<ProjectSummary>;
  readonly projectClient?: ProjectClient;
  /** Opens one Settings section, for a tool whose empty state is set up there. */
  readonly onOpenSettings?: (target: SettingsDeepLink) => void;
  /** Opens the thread's Project page, where its own settings such as Disposable desktop live. */
  readonly onOpenProject?: (projectId: ProjectId) => void;
  /** Opens a folder Project's own terminal, for a Work window's Terminal tool. */
  readonly projectTerminalClient?: ProjectTerminalClient;
  readonly subject: ThreadUtilityDockSubject;
  readonly surface: RightUtilityDockSurfaceId;
  readonly utilityTabId?: string;
  readonly windowCapability?: string;
  /** Checkout-relative path of the document the thread most recently wrote. */
  readonly writtenDocumentPath?: string;
  readonly previewClient?: PreviewClient;
  readonly onOpenDocument?: (document: LocalDocument) => void;
  readonly onOpenPreview?: (target: PreviewTarget) => void;
  readonly cloudDocuments?: CloudDocuments;
  readonly localDocuments?: ReadonlyArray<LocalDocument>;
  /** The Canvas the thread most recently wrote or handed off. */
  readonly writtenCanvasId?: string;
  /** Changes whenever a Canvas the thread references gains a new version. */
  readonly canvasRevision?: string;
  /** Whether the dock's thread is currently running an agent turn. */
  readonly threadRunning?: boolean;
}
