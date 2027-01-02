import {
  bindStorageFiles,
  StorageSelectionError,
  type CancelStorageLinks,
} from "../storage/storageDraft";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  appendToResultQuoteDraft,
  observeResultQuoteSend,
  rememberSentResultQuotes,
  resultQuotePlaces,
} from "../composer/resultQuoteDraft";
import { useArtifactCommandStep } from "../composer/artifactCommands";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { ComposerWorkPills } from "../composer/ComposerWorkPills";
import { ComposerNoticePill } from "../composer/ComposerNoticePill";
import { draftKeepNotices } from "../composer/draftKeepNotices";
import { useDismissibleMessage } from "../composer/useDismissibleMessage";
import { ThreadHeaderActionsContext } from "../shell/draftHeaderTools";
import { useRegisterVoiceCallTarget, type VoiceCallThreadBridge } from "../voice/VoiceCallContext";
import { useThreadNotices } from "../shell/threadNotices";
import { threadDraftScope, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import { settledThreadNotice } from "../composer/settledThreadNotice";
import {
  ARCHIVED_THREAD_SEND_REASON,
  archivedThreadNotice,
  useArchivedThreadRestore,
} from "../composer/archivedThreadNotice";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  ProjectMemoryProposalPrompt,
  type ProjectMemoryProposalClient,
} from "../projects/ProjectMemoryProposalPrompt";
import { toolCatalogContinuationNotice } from "../providers/ToolCatalogContinuation";
import { ContinueElsewhere } from "../continuity/ContinueElsewhere";
import { ThreadInfo, ThreadInfoGroup } from "../composer/ThreadInfo";
import { ThreadAccountControl } from "../providers/ThreadAccountControl";
import { draftWithNote } from "../threadNotes/ThreadNotes";
import { ThreadNativeSetupControl } from "../providers/ThreadNativeSetupControl";
import { useContinuationInputPolicy } from "../continuity/useContinuationInputPolicy";
import { sideChatDraftNotice } from "../composer/sideChatDraftNotice";
import type {
  ProviderInstanceId,
  ProviderModelOptionValues,
  ThreadCanvasPreviewReceipt,
  AggregateVersion,
} from "@octant/contracts";
import {
  decodeFolderlessAttachmentId,
  decodeFolderlessTurnId,
  type FolderlessAttachmentId,
  type FolderlessAttempt,
  type FolderlessResearchRouting,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type FolderlessTurnId,
} from "@octant/contracts/folderless-threads";
import type {
  ImageGenerationProfileView,
  MentionableThreadId,
  SideChatSidecar,
} from "@octant/contracts";
import type { AutomationClient, ThreadMentionClient } from "@octant/client-runtime";
import { RoutineProposalPrompt } from "../automation/RoutineProposalPrompt";
import {
  buildImageAttachmentCapability,
  folderlessFileRefusal,
  COMPOSER_IMAGE_MEDIA_TYPES,
  supportsAttachmentFile,
} from "./composerAttachmentCapability";
import { attachmentMediaType, isImageAttachment } from "../composer/attachmentMediaType";
import { useSeesImages } from "../harness/useSeesImages";
import { pastedImageName } from "./composerImagePaste";
import { RewindDialog, composerAfterRewind } from "../transcript/RewindDialog";
import { useThreadMentions } from "./useThreadMentions";
import { useComposerThreadDropRegistration } from "./composerThreadDrop";
import type { CanvasContextSelection } from "@octant/contracts/canvasContext";
import type { PreviewContextSelection } from "@octant/contracts/previews";
import type {
  ProviderObservedState,
  ProviderRegistrySnapshot,
  ProviderModelId,
} from "@octant/contracts/providers";
import { decodeProviderModelId } from "@octant/contracts/providers";
import {
  parkedStopReleased,
  currentUsageLimitStop,
  providerAccountMoveTargets,
  startedConversationPickerGroups,
  type PickerGroup,
} from "@octant/domain";
import { buildComposerPoolModel } from "@octant/domain/composer-pool-policy";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useThreadMessageQueue } from "../messageQueue/useThreadMessageQueue";
import { ThreadMessageQueue } from "../messageQueue/ThreadMessageQueue";
import { messageTiming, useTurnSendPreference } from "../messageQueue/turnSendPreference";
import { useQueueComposerKeys } from "../messageQueue/useQueueComposerKeys";
import type { ThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import { ComposerPoolControl } from "../providers/ComposerPoolControl";
import {
  accountMoveContinuesOn,
  accountMoveCopiesSession,
  folderlessSessionTail,
  pendingThreadHandoff,
  undeliveredHandoff,
} from "../providers/conversationHandoff";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import {
  FolderlessComposer,
  type FolderlessComposerAttachmentCapability,
  type FolderlessComposerExtensionSelection,
  type FolderlessComposerThreadMentionChip,
  type FolderlessComposerModelOption,
  type FolderlessComposerOption,
  type FolderlessComposerProps,
  type FolderlessComposerResearchBackend,
} from "./FolderlessComposer";
import { attemptCanForceStop } from "./attemptForceStop";
import { FolderlessThreadActionsMenu } from "./FolderlessThreadActionsMenu";
import { ThreadReplyDetailMenu } from "../transcript/ThreadReplyDetail";
import { ThreadTranscriptScope } from "../transcript/ThreadTranscriptScope";
import type { CitedFile } from "../markdown/citedFile";
import {
  FolderlessPendingQuestions,
  FolderlessTranscript,
  type FolderlessTranscriptProps,
} from "./FolderlessTranscript";
import { useFolderlessTurnSender, type FolderlessTurnSender } from "./folderlessTurnSender";
import { PendingRequests } from "../transcript/PendingRequests";
import { ThreadFoot } from "../transcript/ThreadFoot";
import { canvasCardsForShownRun, madeInShownRun } from "./folderlessTranscriptWindow";
import {
  LEGACY_RESULT_REFERENCE_MARK,
  loadComposerQuoteTools,
  promptWithReadableResultSources,
  REPLY_QUOTE_SOURCE,
} from "../composer/composerQuoteMark";
import { promptsToRecall, sentPromptsNewestFirst, type SentPrompt } from "../composer/sentPrompts";
import { useThreadCheckpoints } from "../checkpoints/useThreadCheckpoints";
import { ThreadWorkShelf } from "./ThreadWorkShelf";
import type { FolderlessThreadController } from "./useFolderlessThreadController";
import { ToolsOffConversation } from "./ToolsOffConversation";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ExtensionProviderFamily } from "@octant/contracts/extensions";
import type { BrowserToolApproval } from "@octant/contracts/browser-automation-rpc";
import { browserApprovalDetail, browserApprovalSummary } from "../browser/browserProfileCopy";
import { useExtensionDraftSelections } from "./useExtensionDraftSelections";
import { useFolderlessHarnessHold } from "./useFolderlessHarnessHold";
import { LinkedThreadParallelReviewFlow } from "../linkedThread/LinkedThreadParallelReviewFlow";
import { useLinkedThreadParallelReview } from "../linkedThread/useLinkedThreadParallelReview";
import { isReviewInParallelReference } from "../linkedThread/parseReviewInParallelDraft";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  ImageGenerationClient,
  ThreadImageResults,
} from "@octant/client-runtime/image-generation-client";
import { BrowserCaptureList } from "../browser/BrowserCaptureList";
import { GeneratedImageJobs, useGeneratedImageJobs } from "../image/GeneratedImageList";
import { ServiceOfferPrompt } from "../offers/ServiceOfferPrompt";
import { ThreadVideoClips } from "../video/ThreadVideoClips";
import {
  decodeBrowserThreadId,
  decodeImageGenerationScopeId,
  decodeMentionableThreadId,
  MAX_THREAD_MENTIONS_PER_TURN,
} from "@octant/contracts";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import type { HostId } from "@octant/contracts/host";
import { MAX_FOLDERLESS_TURN_ATTACHMENTS } from "@octant/contracts/folderless-threads";
import { MAX_COMPOSER_ATTACHMENT_BYTES } from "./composerAttachmentCapability";
import {
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
} from "../composer/attachmentImageFit";
import { useOutsideContentMarked } from "../composer/OutsideContentNotice";
import { prepareComposerStashFiles } from "../composer/prepareComposerStashFiles";
import {
  composerStashContextValues,
  recoveredComposerThreadDraft,
} from "../composer/composerStashDraft";
import { withStashedQuotesInText } from "../composer/composerStashRestore";
import type { ComposerStashBinding, ComposerStashSubmission } from "../composer/useComposerStash";
import type { ProjectId } from "@octant/contracts/projects";
import type { MoveToProjectChoice } from "./MoveToProjectDialog";
import {
  activeFolderlessTurns,
  selectedModelOptionValue,
  standingAttemptOutcome,
  withModelOptionValue,
} from "@octant/domain/folderless-thread-policy";
import { reportedProviderRunsThreads } from "@octant/domain/octant-harness-policy";
import {
  decideHarnessProviderSearch,
  providerOwnSearchOrigin,
} from "@octant/domain/provider-web-search-policy";
import { resolveResearchBackend } from "@octant/domain/research-policy";
import { providerInstanceLabel, usageLimitStripNotice } from "../transcript/usageLimitStrip";
import { CanvasCreatePanel } from "../canvas/CanvasCreatePanel";
import { CanvasThreadReferenceCardList } from "../canvas/CanvasThreadReferenceCardList";
import { ThreadCanvases } from "../canvas/InlineThreadCanvas";
import { CanvasPreviewMiniature } from "../canvas/CanvasPreviewMiniature";
import { placeByTurn, placeThreadCanvases, threadTurnSpans } from "../canvas/threadCanvasPlacement";
import { useThreadCanvasCards } from "../canvas/useThreadCanvasCards";
import { buildCanvasCreationContext } from "../canvas/buildCanvasCreationContext";
import { canvasRecipeFillTurn } from "../canvas/canvasRecipeFill";
import { AskAnswer, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { ExtensionToolApprovalPrompt } from "../extensions/ExtensionToolApprovalPrompt";
import { McpSignInNotice } from "../transcript/McpSignInNotice";
import { ThreadConnectorsPopover } from "../extensions/ThreadConnectorsPopover";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { useComposerCompactionSend } from "../context/composerContextMeterScope";
import { useComposerReturnCompaction } from "../context/returnCompaction";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  ThreadConnectionLostContext,
  onAnotherComputer,
  useThreadConnectionNotice,
  useWindowSaysConnection,
} from "../transcript/ThreadConnectionNotice";

export interface FolderlessWorkspaceProps {
  readonly readOnly?: boolean;
  readonly moveNotice?: string;
  readonly controller: FolderlessThreadController;
  readonly onReturnSideChatReply?: import("./FolderlessTranscript").FolderlessTranscriptProps["onReturnSideChatReply"];
  readonly sideChatReturnPending?: boolean;
  /** What the empty composer says until the thread's first message. */
  readonly firstMessagePlaceholder?: string;
  /** What the composer asks for once the conversation has begun; "Reply…" without it. */
  readonly replyPlaceholder?: string;
  /**
   * Whether Strict is on for this computer's text conversations. Left out where
   * the window does not hold both defaults it comes from.
   */
  readonly strict?: boolean;
  /** This conversation is a Side Chat, which is never offered a provider's own search. */
  readonly sideChat?: boolean;
  /** What stands where the first message will, as Side Chat says what it can read. */
  readonly emptyConversation?: import("./FolderlessTranscript").EmptyConversation;
  readonly extensionClient?: ExtensionClient;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
  /**
   * A waiting ask owned by the surface that hosts this thread, shown with the
   * thread's other approval cards above the composer.
   */
  readonly hostPrompt?: (context: {
    readonly turnActive: boolean;
    readonly className: string;
  }) => ReactNode;
  /** Answers a follow-up this thread's agent proposed; nothing exists until the person confirms. */
  readonly automationClient?: AutomationClient;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly narrow?: boolean;
  readonly onAttachCanvasContext?: (selection: CanvasContextSelection) => void;
  readonly onClearCanvasSelections?: () => void;
  readonly onRemoveCanvasSelection?: FolderlessComposerProps["onRemoveCanvasSelection"];
  readonly pendingCanvasSelections?: ReadonlyArray<CanvasContextSelection>;
  readonly providerSnapshot?: ProviderRegistrySnapshot;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly onOpenSettings?: () => void;
  /** Opens Settings at Connectors, where MCP servers and Project overrides live. */
  readonly onOpenConnectorSettings?: () => void;
  /** Opens Settings at Image generation, where an image profile is added. */
  readonly onOpenImageSettings?: () => void;
  readonly pendingExtensionSelections?: ReadonlyArray<FolderlessComposerExtensionSelection>;
  readonly onRemoveExtensionSelection?: FolderlessComposerProps["onRemoveExtensionSelection"];
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly messageQueueClient?: ThreadMessageQueueClient;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly imageResults?: ThreadImageResults;
  readonly serviceOfferClient?: ServiceOfferClient;
  /** Every image profile, custom image sources included, computed once by the shell. */
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  readonly hostId?: HostId;
  readonly onOpenCanvas?: (card: CanvasThreadReferenceCard) => void;
  /** Opens a file cited in a reply in this thread's read-only Files preview. */
  readonly onOpenCitedFile?: (file: CitedFile) => void;
  /** Told which Canvas the host wrote when the thread is handed off. */
  readonly onThreadHandedOff?: (threadId: string, outcome: ThreadHandOffOutcome) => void;
  /** The memory Projects a No-project thread may be filed into, and how to make a new one. */
  readonly moveToProject?: {
    readonly projects: ReadonlyArray<MoveToProjectChoice>;
    readonly onCreateProject?: (name: string) => Promise<ProjectId | undefined>;
  };
  /** The Canvas cards the host lists for this thread, each time they are read. */
  readonly onCanvasReferencesObserved?: (
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ) => void;
  /** Injected thread-mention client; otherwise built from serverUrl. */
  readonly threadMentionClient?: ThreadMentionClient;
  /**
   * The thread the window is showing, for Navigator alone: shown as a chip,
   * and carried with the next message as a `#thread` mention unless the
   * person removes it. No other Chat surface passes one.
   */
  readonly pageThread?: FolderlessWorkspacePageThread;
  /** Called with the host's sidecar linkage so the shell can open its tab. */
  readonly onOpenSideChat?: (sidecar: SideChatSidecar) => void;
  /** Called with the thread a branch command created, so the shell can open it. */
  readonly onThreadBranched?: (thread: ThreadWithoutFolder) => void;
  /** Scroll the transcript to this turn when the thread view is ready. */
  readonly revealTurnId?: FolderlessTurnId;
  /** Called once `revealTurnId` is on screen, so the shell can spend the jump. */
  readonly onTurnRevealed?: () => void;
}

export interface FolderlessWorkspacePageThread {
  readonly threadId: MentionableThreadId;
  readonly title: string;
}

/**
 * The composer's single message slot. Uploads are tracked separately, because
 * one paste can start several at once and a single slot cannot say when the
 * last of them has settled.
 */
type AttachmentStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "removing"; readonly fileName: string }
  | { readonly kind: "failed"; readonly message: string };

interface PendingAttachment {
  readonly id: FolderlessAttachmentId;
  readonly displayName: string;
  readonly file: File;
}

interface FolderlessSendContext {
  readonly attachmentIds: ReadonlyArray<FolderlessAttachmentId>;
  readonly previewSelections: ReadonlyArray<PreviewContextSelection>;
  readonly canvasSelections: ReadonlyArray<CanvasContextSelection>;
  readonly extensionReceipts: ReadonlyArray<FolderlessComposerExtensionSelection>;
  readonly threadMentionIds: ReadonlyArray<MentionableThreadId>;
  readonly threadMentionChips: ReadonlyArray<FolderlessComposerThreadMentionChip>;
}

/**
 * The authoritative thread state a queued model option change builds on.
 *
 * The provider and model travel with the version because an option control is
 * rendered against one model. A queued command that assumes a different model
 * than the one the thread has actually reached cannot be applied as written.
 */
interface ModelOptionBase {
  readonly threadId: string;
  readonly version: AggregateVersion;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly values: Readonly<Record<string, string>>;
}

const ACTIVE_TOOL_APPROVAL_POLL_MS = 500;
const IDLE_TOOL_APPROVAL_POLL_MS = 5_000;

export function FolderlessWorkspace(props: FolderlessWorkspaceProps) {
  const view = props.controller.activeView;
  if (view === undefined) {
    return (
      <section aria-label="Thread workspace" className="conversation-workspace">
        <div className="conversation-workspace__load-state">
          <OctantEmpty
            action={{ label: "Retry connection", onClick: props.controller.retry }}
            {...(props.controller.errorMessage !== undefined
              ? { message: props.controller.errorMessage }
              : props.controller.status === "disconnected"
                ? { message: "The connection to this computer is unavailable." }
                : {})}
            role={props.controller.status === "disconnected" ? "alert" : "status"}
            state={props.controller.status === "disconnected" ? "disconnected" : "loading"}
            title={
              props.controller.status === "disconnected"
                ? "Thread disconnected"
                : "Loading conversation"
            }
          />
        </div>
      </section>
    );
  }
  if (view.thread.toolsOff === true) {
    return (
      <ToolsOffConversation
        key={view.thread.id}
        controller={props.controller}
        view={view}
        readOnly={props.readOnly === true || onAnotherComputer(props.hostId)}
        revealTurnId={props.revealTurnId}
        onTurnRevealed={props.onTurnRevealed}
      />
    );
  }
  return <OrdinaryFolderlessWorkspace {...props} view={view} />;
}

// Load context and tool integrations only after the host identifies ordinary Chat.
function OrdinaryFolderlessWorkspace(
  props: FolderlessWorkspaceProps & { readonly view: FolderlessThreadView },
) {
  const readOnly = props.readOnly === true;
  const view = props.view;
  const archiveRestore = useArchivedThreadRestore();
  const continuation = useContinuationInputPolicy(
    THREAD_ROUTE.text,
    String(view?.thread.id ?? ""),
    props.serverUrl,
  );
  const [pendingAttachments, setPendingAttachments] = useState<ReadonlyArray<PendingAttachment>>(
    [],
  );
  const [pendingPreviewSelections, setPendingPreviewSelections] = useState<
    ReadonlyArray<PreviewContextSelection>
  >([]);
  const [localCanvasSelections, setLocalCanvasSelections] = useState<
    ReadonlyArray<CanvasContextSelection>
  >([]);
  const [canvasRefreshKey, setCanvasRefreshKey] = useState(0);
  const settledTurnCount =
    view === undefined
      ? 0
      : view.turns.filter((turn) => {
          const attempt = turn.attempts.at(-1);
          return (
            attempt !== undefined && attempt.outcome !== "queued" && attempt.outcome !== "streaming"
          );
        }).length;
  const folderlessStarted =
    view !== undefined && view.turns.some((turn) => turn.attempts.length > 0);
  const accountMoveTargets =
    view === undefined || props.providerGroups === undefined
      ? []
      : providerAccountMoveTargets(props.providerGroups, {
          providerInstanceId: view.thread.providerInstanceId,
          modelId: view.thread.modelId,
        });
  // The next message starts a new session with the conversation handed over as
  // text when the selected provider keeps its own session and the conversation
  // so far is not in one of its sessions; the person sees that boundary above
  // the composer before sending.
  const sessionTail = folderlessSessionTail(view?.turns ?? []);
  // A branch whose turns are all copies of its original's has no session of
  // its own: its first message starts one from text, and no move copies one.
  const branchWithoutOwnTurn =
    view?.thread.branchedFrom !== undefined &&
    sessionTail.turn !== undefined &&
    sessionTail.turn.sequence <= view.thread.branchedFrom.carriedTurnCount;
  const sessionAttempt = sessionTail.attempt;
  const undelivered = undeliveredHandoff(
    sessionAttempt && {
      handoff: sessionAttempt.handoff,
      completed: sessionAttempt.outcome === "completed",
    },
  );
  // The session the next message would take up, which is also the one a move
  // to another account could copy: the latest attempt's own, started, whole,
  // and not one a rewind left holding removed turns.
  const continuableSession =
    sessionAttempt === undefined ||
    sessionAttempt.resumeCursor === undefined ||
    branchWithoutOwnTurn ||
    sessionTail.rewound ||
    undelivered !== undefined
      ? undefined
      : sessionAttempt;
  const pendingHandoff =
    view === undefined || props.providerGroups === undefined
      ? undefined
      : pendingThreadHandoff({
          groups: props.providerGroups,
          selected: view.thread,
          latest: sessionAttempt,
          copyWithoutSession: branchWithoutOwnTurn ? "branch" : undefined,
          undelivered,
          // Queued, streaming, or parked and still holding the thread.
          turnGoing:
            sessionAttempt !== undefined &&
            (sessionAttempt.outcome === "queued" ||
              sessionAttempt.outcome === "streaming" ||
              (standingAttemptOutcome(sessionAttempt) === "waiting" &&
                !parkedStopReleased(view.thread, String(sessionAttempt.id)))),
          noSessionToCopy: continuableSession === undefined,
          modelPool: view.thread.multiModelPool,
        });
  const hostAccounts = useHostProviderAccounts();
  // The dialog promises a copied session only where the host will try one.
  const moveCopiesSession = accountMoveCopiesSession({
    groups: props.providerGroups ?? [],
    accounts: hostAccounts,
    sessionAccountId: continuableSession?.providerInstanceId,
    targets: accountMoveTargets,
  });
  const moveContinuesOn = accountMoveContinuesOn({
    session: continuableSession,
    modelId: view?.thread.modelId,
    targets: accountMoveTargets,
  });
  const [canvasPanelOpen, setCanvasPanelOpen] = useState(false);
  const [browserApprovals, setBrowserApprovals] = useState<ReadonlyArray<BrowserToolApproval>>([]);
  const [toolApprovalBusy, setToolApprovalBusy] = useState(false);
  const [browserApprovalMessage, setBrowserApprovalMessage] = useState<string | undefined>(
    undefined,
  );
  // One branch dispatch at a time: a second click while the server is still
  // creating the first branch would mint a second thread, not retry the first.
  const [branchPending, setBranchPending] = useState(false);
  // The rewind the person is being asked about. Chat has no files, so the
  // dialog only ever offers the conversation; the removed message returns to
  // the composer once the host has journaled the rewind.
  const [rewind, setRewind] = useState<{
    readonly turnId: FolderlessTurnId;
    readonly prompt: string | undefined;
    readonly removedTurns: number;
    /** The conversation's last turn when the question was asked. */
    readonly tailTurnId: string | undefined;
    readonly busy: boolean;
    readonly message?: string;
  }>();
  const pendingCanvasSelections = props.pendingCanvasSelections ?? localCanvasSelections;
  const [attachmentStatus, setAttachmentStatus] = useState<AttachmentStatus>({ kind: "idle" });
  // A send refused before the host saw it explains itself beside the composer,
  // since no turn exists to carry a reason.
  const [sendNotice, setSendNotice] = useState<string>();
  const [pendingUserMessage, setPendingUserMessage] = useState<{
    readonly threadId: string;
    readonly text: string;
    readonly lastTurnIdAtSend: string;
  }>();
  // The message the person just sent is drawn before the host has a turn for it.
  const messageCrossing =
    pendingUserMessage !== undefined &&
    view !== undefined &&
    pendingUserMessage.threadId === String(view.thread.id) &&
    String(view.turns.at(-1)?.id ?? "") === pendingUserMessage.lastTurnIdAtSend;
  // Every upload still in flight, so the composer's busy state describes the
  // whole batch a multi-image paste starts. Releasing Send when the first one
  // lands would let a later arrival join the pending list after the turn was
  // sent, and be attached to the *next* message.
  const [uploadingAttachments, setUploadingAttachments] = useState<
    ReadonlyArray<PendingAttachment>
  >([]);
  const activeThread = view?.thread;
  const activeThreadId = activeThread?.id;
  // Tool approvals only arrive while a turn is running, so the fast poll is
  // reserved for that; an idle thread checks rarely. At a flat 500ms every
  // open text thread kept two requests a second going for as long as it was
  // on screen.
  const turnActive = view !== undefined && latestActiveAttempt(view) !== undefined;
  const transcriptWindow = props.controller.transcriptWindow;
  const revealTurn = props.controller.revealTurn;
  const loadResultRow = useCallback(
    (row: string) => revealTurn(decodeFolderlessTurnId(row)),
    [revealTurn],
  );
  // A jump target on a page that is not loaded asks the controller for that
  // page; one already loaded is revealed by the transcript without a read.
  useEffect(() => {
    const target = props.revealTurnId;
    if (target === undefined || transcriptWindow?.windowed !== true) return;
    void revealTurn(target);
    // Keyed on the thread and the target, not the window object: a page
    // arriving must not ask for the same target again.
  }, [props.revealTurnId, revealTurn, transcriptWindow?.threadKey, transcriptWindow?.windowed]);
  const pendingAttachmentsRef = useRef<ReadonlyArray<PendingAttachment>>([]);
  // Attachments captured by a queue submission stay visible in the composer,
  // but their cleanup ownership moves here until that message is accepted or
  // abandoned. This keeps unmount cleanup from purging bytes the host accepted.
  const deferredAttachmentsRef = useRef<ReadonlyArray<PendingAttachment>>([]);
  const cancelledUploadsRef = useRef(new Set<string>());
  const uploadingAttachmentsRef = useRef<ReadonlyArray<PendingAttachment>>([]);
  // The scaled size of each upload that passed the message's total and is
  // still on its way. A multi-image paste starts every upload in one tick, so
  // without these each would be judged against the same finished files.
  const reservedUploadBytesRef = useRef(new Map<string, number>());
  const pendingExtensionRef = useRef<ReadonlyArray<FolderlessComposerExtensionSelection>>([]);
  const threadMentionChipsRef = useRef<ReadonlyArray<FolderlessComposerThreadMentionChip>>([]);
  const pendingCanvasRef = useRef<ReadonlyArray<CanvasContextSelection>>([]);
  const pendingPreviewRef = useRef<ReadonlyArray<PreviewContextSelection>>([]);
  const discardAttachmentRef = useRef(props.controller.discard);
  const stashSubmission = useRef<ComposerStashSubmission>(undefined);
  const markDraftStagedDroppedRef = useRef(props.controller.markDraftStagedDropped);
  const mountedRef = useRef(true);
  const activeThreadIdRef = useRef<string | undefined>(
    activeThread === undefined ? undefined : String(activeThread.id),
  );
  const draftEditRevisionRef = useRef(0);
  const latestDraftRef = useRef(props.controller.pendingDraft);
  latestDraftRef.current = props.controller.pendingDraft;
  const messageQueue = useThreadMessageQueue({
    mode: THREAD_ROUTE.text,
    hostId: props.hostId,
    draft: {
      text: props.controller.pendingDraft,
      revision: props.controller.draftRevision ?? draftEditRevisionRef.current,
      clear: () => props.controller.setPendingDraft(""),
    },
    onRecoveredRefused: async (command) => {
      if (
        command.kind !== "enqueue" ||
        command.payload.mode !== THREAD_ROUTE.text ||
        activeThreadId === undefined
      )
        return;
      await Promise.allSettled(
        (command.payload.attachmentIds ?? []).map((attachmentId) =>
          props.controller.discard({ threadId: activeThreadId, attachmentId }),
        ),
      );
    },
    threadId: activeThreadId === undefined ? undefined : String(activeThreadId),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    client: props.messageQueueClient,
  });
  const turnSendPreference = useTurnSendPreference();
  const queueKeys = useQueueComposerKeys(messageQueue);
  const checkpoints = useThreadCheckpoints({
    threadId: String(activeThreadId ?? ""),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  // Every composer command that carries the thread's expected version shares
  // one queue. Two of them dispatched before the first round trip returns
  // would otherwise both send the rendered version, so the second is rejected
  // as stale and its payload omits the first choice. Queued instead, each one
  // waits for the previous command's authoritative thread and builds on it.
  const threadCommandQueueRef = useRef<Promise<ModelOptionBase | undefined>>(
    Promise.resolve(undefined),
  );
  discardAttachmentRef.current = props.controller.discard;
  markDraftStagedDroppedRef.current = props.controller.markDraftStagedDropped;
  activeThreadIdRef.current = activeThread === undefined ? undefined : String(activeThread.id);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    const threadId = activeThread?.id;
    if (threadId === undefined) return;
    return () => {
      const abandoned = pendingAttachmentsRef.current;
      pendingAttachmentsRef.current = [];
      // Keep the visible chips in step with the cleared ledger; on unmount
      // this is a no-op, on a thread change it drops the old thread's chips.
      setPendingAttachments([]);
      const droppedStagedContext =
        abandoned.length > 0 ||
        uploadingAttachmentsRef.current.length > 0 ||
        pendingExtensionRef.current.length > 0 ||
        pendingCanvasRef.current.length > 0 ||
        pendingPreviewRef.current.length > 0;
      if (droppedStagedContext) {
        markDraftStagedDroppedRef.current?.(String(threadId));
      }
      for (const attachment of abandoned) {
        void discardAttachmentRef
          .current({ threadId, attachmentId: attachment.id })
          .catch(() => undefined);
      }
    };
  }, [activeThread?.id]);
  const activeProvider = props.providerSnapshot?.instances.find(
    (instance) => String(instance.id) === String(activeThread?.providerInstanceId),
  );
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    ...(activeProvider === undefined
      ? {}
      : { providerFamily: activeProvider.driverKind as ExtensionProviderFamily }),
    ...(activeThread === undefined ? {} : { thread: activeThread }),
  });
  const browserApprovalRevision = useThreadActivityRevision("toolApprovals");
  // A different thread starts clean; a notice never clears the list.
  useEffect(() => {
    setBrowserApprovals([]);
  }, [activeThreadId, props.browserAutomationClient]);
  const refreshBrowserApprovals = useCallback(
    async (signal: AbortSignal) => {
      const client = props.browserAutomationClient;
      const listApprovals = client?.listApprovals;
      if (listApprovals === undefined || activeThreadId === undefined) return;
      try {
        const approvals = await listApprovals.call(client, signal);
        if (signal.aborted) return;
        setBrowserApprovals((current) => {
          const next = approvals.filter(
            (approval) => String(approval.threadId) === String(activeThreadId),
          );
          return samePollingData(current, next) ? current : next;
        });
      } catch {
        if (!signal.aborted) setBrowserApprovals([]);
      }
    },
    [activeThreadId, props.browserAutomationClient],
  );
  useVisibleRefresh(
    refreshBrowserApprovals,
    browserApprovalRevision,
    useRequestRereadMs(
      browserApprovalRevision === undefined
        ? turnActive
          ? ACTIVE_TOOL_APPROVAL_POLL_MS
          : IDLE_TOOL_APPROVAL_POLL_MS
        : THREAD_ACTIVITY_RECOVERY_MS,
    ),
  );
  const threadMentions = useThreadMentions({
    ...(props.threadMentionClient === undefined ? {} : { client: props.threadMentionClient }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    draft: props.controller.pendingDraft,
    dialogueEnabled: true,
    ...(props.onOpenSideChat === undefined ? {} : { onSideChatOpened: props.onOpenSideChat }),
    // The host lists and accepts only what this thread's own Project reaches,
    // the same set a send resolves, so a pick is never refused at send.
    ...(activeThreadId === undefined
      ? {}
      : { readerThreadId: decodeMentionableThreadId(String(activeThreadId)) }),
    ...(activeThreadId === undefined ? {} : { trackerThreadId: String(activeThreadId) }),
  });
  threadMentionChipsRef.current = threadMentions.chips;
  // The thread the window shows goes with each message as a `#thread` mention,
  // the path a typed one takes, until the person removes its chip. The chip
  // describes the page, not the draft, so a send leaves it in place. Removing
  // it holds until the window shows a different thread; a page with no thread
  // in between (Settings, the start screen) is not a different one. A
  // conversation is never offered itself.
  const shownPageThread =
    props.pageThread === undefined ||
    String(props.pageThread.threadId) === String(activeThreadId ?? "")
      ? undefined
      : props.pageThread;
  const [removedPageThreadId, setRemovedPageThreadId] = useState<string>();
  if (
    shownPageThread !== undefined &&
    removedPageThreadId !== undefined &&
    String(shownPageThread.threadId) !== removedPageThreadId
  ) {
    setRemovedPageThreadId(undefined);
  }
  const pageThread =
    shownPageThread === undefined || String(shownPageThread.threadId) === removedPageThreadId
      ? undefined
      : shownPageThread;
  // The threads the person typed come first: when they already fill a turn's
  // mentions, the page's thread is left out, and its chip says so.
  const pageThreadLeftOut =
    pageThread !== undefined &&
    threadMentions.chips.length >= MAX_THREAD_MENTIONS_PER_TURN &&
    !threadMentions.chips.some((chip) => String(chip.threadId) === String(pageThread.threadId));
  const withPageThread = (
    threadIds: ReadonlyArray<MentionableThreadId>,
  ): ReadonlyArray<MentionableThreadId> =>
    pageThread === undefined ||
    threadIds.length >= MAX_THREAD_MENTIONS_PER_TURN ||
    threadIds.some((threadId) => String(threadId) === String(pageThread.threadId))
      ? threadIds
      : [...threadIds, pageThread.threadId];
  const folderlessTurnSender = useFolderlessTurnSender();
  const threadNotices = useThreadNotices(
    activeThreadId === undefined ? "" : String(activeThreadId),
  );
  const threadDropKey = useComposerThreadDropRegistration({
    enabled: threadMentions.composer !== undefined,
    ...(activeThreadId === undefined ? {} : { currentThreadId: String(activeThreadId) }),
    onDraftChange: (draft, caretIndex) => {
      draftEditRevisionRef.current += 1;
      props.controller.setPendingDraft(draft, caretIndex);
    },
    attachDroppedThread: threadMentions.attachDroppedThread,
  });
  const parallelReview = useLinkedThreadParallelReview({
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    ...(activeThread === undefined ? {} : { thread: activeThread }),
  });
  uploadingAttachmentsRef.current = uploadingAttachments;
  pendingCanvasRef.current = pendingCanvasSelections;
  pendingPreviewRef.current = pendingPreviewSelections;
  pendingExtensionRef.current = props.pendingExtensionSelections ?? extensionDraft.receipts;
  // Read before the early return below, which would otherwise change the hook
  // order. The transcript draws the inline Canvases; the Canvas tools panel
  // lists the rest.
  const threadCanvases = useThreadCanvasCards({
    client: props.canvasClient,
    mode: THREAD_ROUTE.text,
    threadId: view?.thread.id,
    projectId: view?.thread.projectId ?? null,
    // A settled turn may have authored a Canvas; re-read the cards so the
    // document appears without reopening the thread.
    refreshKey: canvasRefreshKey + settledTurnCount,
    ...(props.onCanvasReferencesObserved === undefined || view === undefined
      ? {}
      : {
          onCardsObserved: (cards: ReadonlyArray<CanvasThreadReferenceCard>) =>
            props.onCanvasReferencesObserved?.(String(view.thread.id), cards),
        }),
  });
  // Read before the early return too: the transcript draws each image after
  // the turn that made it, and the list below the transcript shows the rest.
  const threadImages = useGeneratedImageJobs({
    client: props.imageGenerationClient ?? props.imageResults,
    threadKind: "thread.text",
    scopeId: view === undefined ? undefined : decodeImageGenerationScopeId(String(view.thread.id)),
  });
  // Force stop appears when a Stop pressed on this attempt has not ended it
  // after the grace period, and only for a provider that can kill one turn's
  // process alone; any other provider keeps just Stop. These hooks sit above
  // the unloaded-view return so their order never changes between renders.
  const [stopRequestedFor, setStopRequestedFor] = useState<string | undefined>(undefined);
  const [stopGraceElapsed, setStopGraceElapsed] = useState(false);
  // The pane's header offers a place for the thread's menu; with none (a side
  // chat, the paired web client) the menu keeps the row under the header.
  const headerActionsPlace = useContext(ThreadHeaderActionsContext);
  const runningAttempt = view === undefined ? undefined : latestActiveAttempt(view);
  const stoppingAttemptId =
    runningAttempt !== undefined && stopRequestedFor === String(runningAttempt.id)
      ? stopRequestedFor
      : undefined;
  useEffect(() => {
    setStopGraceElapsed(false);
    if (stoppingAttemptId === undefined) return;
    const timer = setTimeout(() => setStopGraceElapsed(true), FORCE_STOP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [stoppingAttemptId]);
  // A model that cannot read images may still take one when Sees images can
  // describe it; the host decides again when the turn starts.
  const threadObservation =
    view === undefined
      ? undefined
      : props.providerSnapshot?.observedStates.find(
          (observation) =>
            String(observation.instanceId) === String(view.thread.providerInstanceId),
        );
  const providerBeingChecked =
    props.providerSnapshot === undefined || threadObservation?.readiness === "checking";
  const seesImages = useSeesImages({
    readsImages:
      view === undefined
        ? undefined
        : supportsAttachmentFile(threadObservation, view.thread.modelId, { type: "image/png" }),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    projectId: view?.thread.projectId === undefined ? undefined : String(view.thread.projectId),
    providerInstanceId: view === undefined ? undefined : String(view.thread.providerInstanceId),
    modelId: view === undefined ? undefined : String(view.thread.modelId),
  });
  const describesImages =
    view !== undefined &&
    seesImages.takesImages === true &&
    !supportsAttachmentFile(threadObservation, view.thread.modelId, { type: "image/png" });
  // Stable for the client's lifetime: every memoized attempt row receives it.
  const previewCanvasClient = props.canvasClient;
  const drawCanvasPreview = useCallback(
    (preview: ThreadCanvasPreviewReceipt) =>
      previewCanvasClient === undefined ? null : (
        <CanvasPreviewMiniature client={previewCanvasClient} preview={preview} />
      ),
    [previewCanvasClient],
  );
  // A file dropped on this thread's sidebar row waits here for the composer
  // and takes the same path as one chosen in it, with the same limits.
  // The offer store loads on its own, so Chat's first load does not carry it.
  // A failed load says nothing here: a drop loads the same module first and
  // says so itself when it cannot, so a failure here, with nothing dropped,
  // would only warn on every text thread opened.
  const takeOfferedFile = useRef<
    (
      file: File,
    ) => Promise<
      { readonly status: "accepted" } | { readonly status: "refused"; readonly reason: string }
    >
  >(async () => ({ status: "refused", reason: "The conversation is not ready." }));
  // Offers also wait while the host is asked whether Sees images can describe
  // a picture, so one is not refused on the picker's word alone.
  const offeredThreadId =
    view === undefined || seesImages.pending === true ? undefined : String(view.thread.id);
  useEffect(() => {
    if (offeredThreadId === undefined) return;
    let stop: (() => void) | undefined;
    let closed = false;
    void import("../composer/threadFileOffers").then(
      ({ takeFolderlessFiles }) => {
        if (!closed)
          stop = takeFolderlessFiles(offeredThreadId, (file) => takeOfferedFile.current(file));
      },
      () => {},
    );
    return () => {
      closed = true;
      stop?.();
    };
  }, [offeredThreadId]);
  // A message that leaves the queue while a turn runs may have gone into that
  // turn, which the reply's own stream never says; the journaled turn does,
  // so the open thread is read again and the streamed reply is kept.
  const replyRunning = view !== undefined && turnTakesMessages(view);
  const queuedIdsRef = useRef<
    { readonly threadId: string; readonly ids: ReadonlySet<string> } | undefined
  >(undefined);
  const queueSnapshot = messageQueue.snapshot;
  const returnCompaction = useComposerReturnCompaction();
  // A compaction a rule started takes the message into the queue, which
  // sends it when the compaction ends.
  const compactionQueues = useComposerCompactionSend() === "queues";
  const refreshOpenThread = props.controller.refreshOpenThread;
  useEffect(() => {
    if (queueSnapshot === undefined) return;
    const threadId = String(queueSnapshot.scope.threadId);
    const ids = new Set(queueSnapshot.items.map((item) => String(item.messageId)));
    const previous = queuedIdsRef.current;
    queuedIdsRef.current = { threadId, ids };
    if (previous === undefined || previous.threadId !== threadId || !replyRunning) return;
    if ([...previous.ids].some((id) => !ids.has(id))) void refreshOpenThread?.();
  }, [queueSnapshot, replyRunning, refreshOpenThread]);
  const anotherComputer = onAnotherComputer(props.hostId);
  const windowSaysConnection = useWindowSaysConnection(anotherComputer);
  const connectionNotice = useThreadConnectionNotice({
    anotherComputer,
    connected: props.controller.status !== "disconnected",
    onRetry: props.controller.retry,
  });
  const failure = useDismissibleMessage(props.controller.errorMessage);
  const [signInNotices, setSignInNotices] = useState<ReadonlyArray<ComposerNoticeItem>>([]);
  const thread = view.thread;
  // An archived thread is read here and takes no turn until it is restored.
  // Restore goes to this window's own host, so another computer's thread
  // shows the notice without it.
  const archived = thread.lifecycle === "archived";
  const restoreArchived = archiveRestore.restore;
  const restoreThread =
    readOnly || anotherComputer || restoreArchived === undefined
      ? undefined
      : () =>
          restoreArchived({
            mode: THREAD_ROUTE.text,
            threadId: String(thread.id),
            title: thread.title,
          });
  // Resolves with an explicit accepted/refused outcome, at once or while it
  // uploaded, so a row drop can name refusals after a later file clears the
  // composer's warning and a large paste only names a file that Chat took.
  // A discard of a file not kept is never awaited: a row drop hands over its
  // next file only once this one has a verdict, and Send is enabled again as
  // soon as no upload is in flight, so waiting on the host's discard left a
  // gap in which a message went out without the rest of the drop.
  const attachFolderlessFile = (
    file: File,
  ): Promise<
    { readonly status: "accepted" } | { readonly status: "refused"; readonly reason: string }
  > => {
    // A pasted image usually has no file name; name it once so the chip,
    // its remove control, and any failure message all agree.
    const displayName = pastedImageName(file);
    const mediaType = attachmentMediaType(file);
    const describedImage = describesImages && COMPOSER_IMAGE_MEDIA_TYPES.includes(mediaType);
    if (
      isImageAttachment(file) &&
      !describedImage &&
      !supportsAttachmentFile(answering.observation, answering.modelId, { type: mediaType })
    ) {
      const message = `${displayName} is unavailable to the selected provider and model.`;
      setAttachmentStatus({ kind: "failed", message });
      return Promise.resolve({ status: "refused", reason: message });
    }
    // A turn takes at most MAX_FOLDERLESS_TURN_ATTACHMENTS files and the host
    // refuses a send with more, so a draft past it could not go out until the
    // person removed some. Files still uploading count, and the uploading ref
    // is kept current here: a drop hands its files over in one tick, before
    // the state that renders their chips does.
    if (
      pendingAttachmentsRef.current.length + uploadingAttachmentsRef.current.length >=
      MAX_FOLDERLESS_TURN_ATTACHMENTS
    ) {
      const message = attachmentCountRefusal(MAX_FOLDERLESS_TURN_ATTACHMENTS);
      setAttachmentStatus({ kind: "failed", message });
      return Promise.resolve({ status: "refused", reason: message });
    }
    const attachmentId = decodeFolderlessAttachmentId(crypto.randomUUID());
    // A new attempt supersedes whatever an earlier one reported; a
    // sibling upload's failure in this batch is set after this point and
    // therefore survives until the batch drains.
    setAttachmentStatus({ kind: "idle" });
    uploadingAttachmentsRef.current = [
      ...uploadingAttachmentsRef.current,
      { id: attachmentId, displayName, file },
    ];
    setUploadingAttachments((current) => [...current, { id: attachmentId, displayName, file }]);
    // An upload that ends without its chip gives back what it reserved; one
    // that is accepted gives it back as its chip joins the message's files.
    const settleUpload = () => {
      reservedUploadBytesRef.current.delete(String(attachmentId));
      setUploadingAttachments((current) => current.filter((upload) => upload.id !== attachmentId));
    };
    return (async (): Promise<
      { readonly status: "accepted" } | { readonly status: "refused"; readonly reason: string }
    > => {
      try {
        // A large picture is scaled down before it is uploaded; the chip
        // and the message's total then hold the file that is sent.
        const sent = await fitAttachmentImage(file);
        const buffer = await sent.arrayBuffer();
        // A file that is not an image goes to the model natively or
        // as text; one that is neither is refused before upload.
        const attachedBytes =
          pendingAttachmentsRef.current.reduce(
            (bytes, pending) => bytes + (pending.file?.size ?? 0),
            0,
          ) + [...reservedUploadBytesRef.current.values()].reduce((bytes, size) => bytes + size, 0);
        const refusal =
          (isImageAttachment(file)
            ? undefined
            : folderlessFileRefusal(
                answering.observation,
                answering.modelId,
                { type: mediaType },
                new Uint8Array(buffer),
                displayName,
              )) ?? attachmentTotalRefusal(attachedBytes, { name: displayName, size: sent.size });
        // Reserved in the same tick as the check, so the next upload counts it.
        if (refusal === undefined)
          reservedUploadBytesRef.current.set(String(attachmentId), sent.size);
        if (refusal !== undefined) {
          cancelledUploadsRef.current.delete(String(attachmentId));
          settleUpload();
          if (mountedRef.current && activeThreadIdRef.current === String(view.thread.id))
            setAttachmentStatus({ kind: "failed", message: refusal });
          return { status: "refused", reason: refusal };
        }
        if (
          !mountedRef.current ||
          activeThreadIdRef.current !== String(view.thread.id) ||
          cancelledUploadsRef.current.has(String(attachmentId))
        ) {
          cancelledUploadsRef.current.delete(String(attachmentId));
          settleUpload();
          void discardAttachmentRef
            .current({ threadId: view.thread.id, attachmentId })
            .catch(() => undefined);
          return { status: "refused", reason: "The attachment was cancelled." };
        }
        await props.controller.upload({
          threadId: view.thread.id,
          attachmentId,
          displayName,
          mediaType,
          bytes: new Uint8Array(buffer),
        });
        if (
          !mountedRef.current ||
          activeThreadIdRef.current !== String(view.thread.id) ||
          cancelledUploadsRef.current.has(String(attachmentId))
        ) {
          cancelledUploadsRef.current.delete(String(attachmentId));
          settleUpload();
          void discardAttachmentRef
            .current({ threadId: view.thread.id, attachmentId })
            .catch(() => undefined);
          return { status: "refused", reason: "The attachment was cancelled." };
        }
        appendPendingAttachment({ id: attachmentId, displayName, file: sent });
        setUploadingAttachments((current) =>
          current.filter((upload) => upload.id !== attachmentId),
        );
        return { status: "accepted" };
      } catch {
        settleUpload();
        void discardAttachmentRef
          .current({ threadId: view.thread.id, attachmentId })
          .catch(() => undefined);
        const message = `${displayName} could not be attached. Paste or choose it again to retry.`;
        if (mountedRef.current && activeThreadIdRef.current === String(view.thread.id)) {
          setAttachmentStatus({ kind: "failed", message });
        }
        return { status: "refused", reason: message };
      }
    })();
  };
  takeOfferedFile.current = attachFolderlessFile;
  const connectionLost = props.controller.status === "disconnected";
  const canvasClient = props.canvasClient;
  const imageClient = props.imageGenerationClient ?? props.imageResults;
  // A Canvas sits inline after the turn that wrote it, in whichever run the
  // transcript shows: the newest turns, or a run the reader jumped to.
  const shownRun = transcriptWindow?.detached;
  const canvasPlacement = placeThreadCanvases(
    threadTurnSpans(
      activeFolderlessTurns((shownRun?.view ?? view).turns),
      (turn) => String(turn.id),
      (turn) => turn.createdAt,
      (turn) => turn.attempts.length > 0,
    ),
    shownRun === undefined
      ? threadCanvases.cards
      : canvasCardsForShownRun(threadCanvases.cards, shownRun.view, shownRun.hasLater),
  );
  // "Show canvas" opens the thread's newest Canvas where this window can open
  // one; a thread without one, or a window that cannot, gets the create
  // dialog, which lists any Canvas it has.
  const latestCanvas =
    props.onOpenCanvas === undefined
      ? undefined
      : threadCanvases.cards.reduce<CanvasThreadReferenceCard | undefined>(
          (latest, card) =>
            latest === undefined || card.createdAt > latest.createdAt ? card : latest,
          undefined,
        );
  const imagePlacement = placeByTurn(
    threadTurnSpans(
      activeFolderlessTurns((shownRun?.view ?? view).turns),
      (turn) => String(turn.id),
      (turn) => turn.createdAt,
    ),
    shownRun === undefined
      ? threadImages.jobs
      : madeInShownRun(
          threadImages.jobs,
          (job) => String(job.createdAt),
          shownRun.view,
          shownRun.hasLater,
        ),
    (job) => String(job.createdAt),
    (job) => String(job.id),
  );
  const attachGeneratedImage = (file: File) => {
    const displayName = file.name;
    const attachmentId = decodeFolderlessAttachmentId(crypto.randomUUID());
    const threadId = view.thread.id;
    void (async () => {
      try {
        const buffer = await file.arrayBuffer();
        if (!mountedRef.current || activeThreadIdRef.current !== String(threadId)) {
          return;
        }
        await props.controller.upload({
          threadId,
          attachmentId,
          displayName,
          mediaType: file.type || "image/png",
          bytes: new Uint8Array(buffer),
        });
        if (!mountedRef.current || activeThreadIdRef.current !== String(threadId)) {
          await discardAttachmentRef.current({ threadId, attachmentId }).catch(() => undefined);
          return;
        }
        appendPendingAttachment({ id: attachmentId, displayName, file });
      } catch {
        await discardAttachmentRef.current({ threadId, attachmentId }).catch(() => undefined);
        if (mountedRef.current && activeThreadIdRef.current === String(threadId)) {
          setAttachmentStatus({
            kind: "failed",
            message: `${displayName} could not be attached. Try again.`,
          });
        }
      }
    })();
  };
  const canvasPanelId = `text-canvas-panel-${thread.id}`;
  const pendingExtensionSelections = props.pendingExtensionSelections ?? extensionDraft.receipts;
  const removeExtensionSelection = props.onRemoveExtensionSelection ?? extensionDraft.remove;
  const pendingBrowserApproval = browserApprovals[0];

  async function decideBrowserApproval(decision: "approved" | "denied") {
    if (
      pendingBrowserApproval === undefined ||
      props.browserAutomationClient?.decideApproval === undefined ||
      toolApprovalBusy
    ) {
      return;
    }
    setToolApprovalBusy(true);
    setBrowserApprovalMessage(undefined);
    try {
      await props.browserAutomationClient.decideApproval({
        approvalId: pendingBrowserApproval.approvalId,
        decision,
      });
      setBrowserApprovals((current) =>
        current.filter((approval) => approval.approvalId !== pendingBrowserApproval.approvalId),
      );
    } catch {
      setBrowserApprovalMessage(
        "Could not send the browser approval. Keep this open and try again.",
      );
    } finally {
      setToolApprovalBusy(false);
    }
  }

  const providerState = providerPresentation(props.providerSnapshot, view);
  const harnessOff = useFolderlessHarnessHold({
    thread: view.thread,
    open: !readOnly && view.thread.lifecycle === "active",
    snapshot: props.providerSnapshot,
    providerFallback: props.controller.bootstrap?.settings.providerFallback,
    webSearchReady: webSearchReadyOf(props.controller),
  });
  // The next message goes to this model, so what it reads and searches with counts.
  const answering = harnessOff.standIn ?? {
    instance: providerState.instance,
    observation: providerState.observation,
    modelId: view.thread.modelId,
  };
  const outsideContent = useOutsideContentMarked();
  const activeAttempt = latestActiveAttempt(view);
  const isSending = activeAttempt !== undefined;
  const forceStopOffered =
    stoppingAttemptId !== undefined &&
    stopGraceElapsed &&
    attemptCanForceStop(props.providerSnapshot, activeAttempt);
  // The host would refuse to clear a thread's outside-content mark in any of
  // these states; a paused queue with nothing waiting does not stop it.
  // An attempt parked on a usage limit stops holding the thread once it has
  // moved off that account: the host records the released attempt on the
  // move, and the queue reads the same record.
  const tailAttempt = view.turns.at(-1)?.attempts.at(-1);
  const tailWaiting =
    tailAttempt !== undefined &&
    standingAttemptOutcome(tailAttempt) === "waiting" &&
    !parkedStopReleased(view.thread, String(tailAttempt.id));
  const turnRunning = turnTakesMessages(view);
  const threadBusy = isSending || tailWaiting || (messageQueue.snapshot?.items.length ?? 0) > 0;
  const queueFollowUp =
    isSending ||
    tailWaiting ||
    compactionQueues ||
    messageQueue.busy ||
    messageQueue.uncertain ||
    (messageQueue.snapshot?.items.length ?? 0) > 0 ||
    messageQueue.snapshot?.paused === true ||
    messageQueue.snapshot?.holdReason !== undefined;
  // Chat pool routing is server-owned and evaluated against LOCAL_HOST_ID, so
  // composer pool candidates always carry the "local" host.
  const composerPoolModel = buildComposerPoolModel({
    snapshot: props.providerSnapshot,
    hostId: "local" as HostId,
    mode: THREAD_ROUTE.text,
    current: {
      providerInstanceId: view.thread.providerInstanceId,
      modelId: view.thread.modelId,
    },
  });
  // Chat takes a file of any type: the model gets it natively where it takes
  // the type, and otherwise as text when it is text, which any model reads.
  const attachmentCapability: FolderlessComposerAttachmentCapability = { kind: "supported" };
  // Images ride the ordinary attachment path but need their own honest check:
  // a provider can accept documents while the selected model rejects images.
  const imageAttachmentCapability: FolderlessComposerAttachmentCapability = describesImages
    ? { kind: "supported" }
    : buildImageAttachmentCapability(answering.observation, answering.modelId);
  const firstUpload = uploadingAttachments[0];
  const uploadingMessage =
    firstUpload === undefined
      ? undefined
      : uploadingAttachments.length === 1
        ? `Uploading ${firstUpload.displayName}.`
        : `Uploading ${uploadingAttachments.length} attachments.`;

  const canvasCanMove =
    props.pendingCanvasSelections === undefined ||
    (props.onClearCanvasSelections !== undefined && props.onAttachCanvasContext !== undefined);
  const typedScope = threadDraftScope(THREAD_ROUTE.text, String(thread.id));
  const artifactStep = useArtifactCommandStep(
    { mode: THREAD_ROUTE.text, threadId: thread.id, projectId: thread.projectId ?? null },
    typedScope,
  );
  const stash: ComposerStashBinding = {
    typedScope,
    link: thread,
    submission: stashSubmission,
    target: {
      location: {
        host: props.hostId ?? "local",
        extensionScope: extensionDraft.scopeKey,
        mode: THREAD_ROUTE.text,
        projectId: thread.projectId ?? null,
        composerId: thread.id,
        threadId: thread.id,
      },
      attachmentLimit: MAX_FOLDERLESS_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_COMPOSER_ATTACHMENT_BYTES,
      readsImages: imageAttachmentCapability.kind === "supported",
      context: [
        // Only a draft stashed before quotes moved into the prompt's text.
        "quote",
        "preview",
        "thread",
        "side-chat",
        "continuation",
        ...(canvasCanMove ? ["canvas" as const] : []),
        ...(props.pendingExtensionSelections === undefined ? ["extension" as const] : []),
      ],
    },
    draft: {
      text: props.controller.pendingDraft,
      caret: props.controller.pendingDraftCaret ?? props.controller.pendingDraft.length,
      files: pendingAttachments.map((attachment) => attachment.file),
      context: [
        ...pendingPreviewSelections.map((value) => ({ kind: "preview" as const, value })),
        ...pendingCanvasSelections.map((value) => ({ kind: "canvas" as const, value })),
        ...threadMentions.chips.map((value) => ({ kind: "thread" as const, value })),
        ...pendingExtensionSelections.map((value) => ({ kind: "extension" as const, value })),
        ...(props.controller.draftSideChatReturns ?? []).map((value) => ({
          kind: "side-chat" as const,
          value,
        })),
        ...(props.controller.draftSideChatReturnsInvalid
          ? [{ kind: "side-chat" as const, value: null }]
          : []),
        ...(continuation.policy === "text-only"
          ? [{ kind: "continuation" as const, value: continuation.policy }]
          : []),
      ],
    },
    unavailable:
      uploadingMessage !== undefined ||
      attachmentStatus.kind === "removing" ||
      messageQueue.busy ||
      messageQueue.uncertain
        ? "Wait for the current attachment or queue action to finish."
        : undefined,
    prepare: async (stashed) => {
      // Quotes a draft kept beside the prompt before they lived in its text.
      const next = await withStashedQuotesInText(stashed);
      const canvas = composerStashContextValues(next, "canvas");
      const extensions = composerStashContextValues(next, "extension");
      if (!canvasCanMove || props.pendingExtensionSelections !== undefined) {
        return {
          kind: "refused",
          reason: "Some selected context is still owned by another panel.",
        };
      }
      const files = await prepareComposerStashFiles({
        current: pendingAttachmentsRef.current,
        files: next.files,
        stage: async (file) => {
          const id = decodeFolderlessAttachmentId(crypto.randomUUID());
          const displayName = pastedImageName(file);
          const mediaType = attachmentMediaType(file);
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!isImageAttachment(file)) {
            const refusal = folderlessFileRefusal(
              answering.observation,
              answering.modelId,
              { type: mediaType },
              bytes,
              displayName,
            );
            if (refusal !== undefined) return { kind: "refused", reason: refusal };
          } else if (imageAttachmentCapability.kind !== "supported") {
            return { kind: "refused", reason: "This model cannot read images." };
          }
          try {
            await props.controller.upload({
              threadId: thread.id,
              attachmentId: id,
              displayName,
              mediaType,
              bytes,
            });
          } catch (error) {
            await discardAttachmentRef
              .current({ threadId: thread.id, attachmentId: id })
              .catch(() => undefined);
            throw error;
          }
          return { kind: "staged", entry: { id, displayName, file } };
        },
        discard: (attachment) => {
          void discardAttachmentRef
            .current({ threadId: thread.id, attachmentId: attachment.id })
            .catch(() => undefined);
        },
        apply: (attachments) => {
          pendingAttachmentsRef.current = attachments;
          setPendingAttachments(attachments);
        },
      });
      if (files.kind === "refused") return files;
      return {
        ...files,
        apply: () => {
          files.apply();
          setPendingPreviewSelections(composerStashContextValues(next, "preview"));
          if (props.pendingCanvasSelections === undefined) setLocalCanvasSelections(canvas);
          else {
            props.onClearCanvasSelections?.();
            for (const selection of canvas) props.onAttachCanvasContext?.(selection);
          }
          threadMentions.restore(composerStashContextValues(next, "thread"));
          extensionDraft.restore(extensions);
          continuation.change(composerStashContextValues(next, "continuation")[0] ?? "preserve");
          draftEditRevisionRef.current += 1;
          if (props.controller.restoreComposerDraft === undefined) {
            props.controller.setPendingDraft(next.text, next.caret);
          } else {
            props.controller.restoreComposerDraft(thread.id, recoveredComposerThreadDraft(next));
          }
        },
      };
    },
  };

  /**
   * Run one thread command after every command already queued.
   *
   * `run` receives the authoritative thread state the previous command
   * reported, when it reported one, and returns the state the next command
   * should build on. A command that moves the thread's version for a reason
   * this queue cannot describe returns no base, so the next one starts from
   * the rendered thread instead of a version the server has moved past.
   */
  function enqueueThreadCommand<T>(
    run: (previous: ModelOptionBase | undefined) => Promise<{
      readonly value: T;
      readonly base?: ModelOptionBase | undefined;
    }>,
  ): Promise<T> {
    const queued = threadCommandQueueRef.current;
    const settled = (async () => {
      const previous = await queued;
      return await run(previous);
    })();
    // A refused command leaves the queue empty so the next one starts from the
    // reloaded thread rather than a version the server rejected.
    threadCommandQueueRef.current = settled.then(
      (outcome) => outcome.base,
      () => undefined,
    );
    return settled.then((outcome) => outcome.value);
  }

  function baseFromResult(
    result: Awaited<ReturnType<typeof props.controller.execute>>,
  ): ModelOptionBase | undefined {
    return result?.kind === "thread-updated" || result?.kind === "thread-rewound"
      ? {
          threadId: String(result.thread.id),
          version: result.thread.version,
          providerInstanceId: result.thread.providerInstanceId,
          modelId: result.thread.modelId,
          values: result.thread.modelOptionValues ?? {},
        }
      : undefined;
  }

  /**
   * The authoritative thread state the next queued command builds on: the one a
   * command already in flight produced, or the rendered thread's when the queue
   * is empty. Reading the rendered state while another command is settling is
   * what makes the second command stale, so every versioned thread mutation
   * goes through here.
   */
  function queuedBase(previous: ModelOptionBase | undefined): ModelOptionBase {
    return previous !== undefined && previous.threadId === String(thread.id)
      ? previous
      : {
          threadId: String(thread.id),
          version: thread.version,
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          values: thread.modelOptionValues ?? {},
        };
  }

  function queuedVersion(previous: ModelOptionBase | undefined): AggregateVersion {
    return queuedBase(previous).version;
  }

  /**
   * Rewind the thread in place to just before the chosen turn. Behind the same
   * queue as a model or option change: a rewind sent on the rendered version
   * while one of those is settling is refused as stale. The host journals the
   * removal; the person's message returns to the composer, which is how a sent
   * message is changed in Chat, and a draft already there stays below it.
   */
  async function runRewind() {
    const open = rewind;
    if (open === undefined) return;
    // The dialog named the turns it would remove. A turn that arrived since
    // (from another window) is not among them, so ask again rather than take
    // it out unseen.
    if (String(activeFolderlessTurns(view?.turns ?? []).at(-1)?.id) !== open.tailTurnId) {
      setRewind({
        ...open,
        message: "The conversation changed. Close this and try again.",
      });
      return;
    }
    setRewind({ ...open, busy: true });
    const result = await enqueueThreadCommand(async (previous) => {
      const outcome = await props.controller.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId: thread.id,
        expectedVersion: queuedVersion(previous),
        turnId: open.turnId,
      });
      return { value: outcome, base: baseFromResult(outcome) };
    }).catch(() => undefined);
    if (!mountedRef.current) return;
    if (result?.kind !== "thread-rewound") {
      setRewind({
        ...open,
        busy: false,
        message: "The rewind did not go through. Nothing changed.",
      });
      return;
    }
    setRewind(undefined);
    if (open.prompt !== undefined) {
      props.controller.setPendingDraft(
        composerAfterRewind(open.prompt, props.controller.pendingDraft),
        open.prompt.length,
      );
    }
  }

  function changeModelOption(optionId: string, value: string | undefined) {
    // The control carries the provider and model it was rendered for. A model
    // switch still settling ahead of this change moves the thread off them, and
    // `thread.text.changeProvider` names the model it applies to — re-sending the
    // rendered one on the authoritative version would silently switch the
    // thread back. An option for a model the thread has left has nothing left
    // to apply to, so it is dropped rather than reinterpreted.
    const renderedProviderInstanceId = String(thread.providerInstanceId);
    const renderedModelId = String(thread.modelId);
    void enqueueThreadCommand(async (previous) => {
      const base = queuedBase(previous);
      if (
        String(base.providerInstanceId) !== renderedProviderInstanceId ||
        String(base.modelId) !== renderedModelId
      ) {
        return { value: undefined, base: previous };
      }
      const driverKind =
        (props.providerGroups ?? []).find(
          (group) => String(group.instance.id) === String(base.providerInstanceId),
        )?.instance.driverKind ??
        props.providerSnapshot?.instances.find(
          (instance) => String(instance.id) === String(base.providerInstanceId),
        )?.driverKind;
      const result = await props.controller.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: thread.id,
        expectedVersion: base.version,
        providerInstanceId: base.providerInstanceId,
        modelId: base.modelId,
        modelOptionValues: withModelOptionValue(base.values, optionId, value, driverKind),
      });
      return { value: undefined, base: baseFromResult(result) };
    }).catch(() => undefined);
  }

  /** Select a provider/model behind the same queue an option change uses. */
  function selectProviderModel(selection: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly modelOptionValues?: ProviderModelOptionValues;
  }) {
    return enqueueThreadCommand(async (previous) => {
      const result = await props.controller.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: thread.id,
        expectedVersion: queuedVersion(previous),
        providerInstanceId: selection.providerInstanceId,
        modelId: selection.modelId,
        ...(selection.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: selection.modelOptionValues }),
      });
      return { value: undefined, base: baseFromResult(result) };
    }).catch(() => undefined);
  }

  /** Save the thread's choice of its agents' model behind the same queue. */
  function changeHelperModel(helperModel: ThreadWithoutFolder["helperModel"]) {
    return enqueueThreadCommand(async (previous) => {
      const result = await props.controller.execute({
        kind: THREAD_COMMAND.text.setHelperModel,
        threadId: thread.id,
        expectedVersion: queuedVersion(previous),
        ...(helperModel === undefined ? {} : { helperModel }),
      });
      return { value: undefined, base: baseFromResult(result) };
    }).catch(() => undefined);
  }

  async function changeResearch(input: {
    readonly enabled: boolean;
    readonly routing: FolderlessResearchRouting;
  }) {
    await enqueueThreadCommand(async (previous) => {
      const result = await props.controller.execute({
        kind: THREAD_COMMAND.text.changeResearch,
        threadId: thread.id,
        expectedVersion: queuedVersion(previous),
        researchEnabled: input.enabled,
        researchRouting: input.routing,
      });
      return { value: undefined, base: baseFromResult(result) };
    }).catch(() => undefined);
  }

  function deferredAttachmentIds(): Set<string> {
    return new Set(deferredAttachmentsRef.current.map((attachment) => String(attachment.id)));
  }

  function appendPendingAttachment(attachment: PendingAttachment): void {
    setPendingAttachments((current) => {
      const next = [...current, attachment];
      const deferredIds = deferredAttachmentIds();
      pendingAttachmentsRef.current = next.filter(
        (candidate) => !deferredIds.has(String(candidate.id)),
      );
      // Counted from here as a pending file, no longer as a reserved upload.
      reservedUploadBytesRef.current.delete(String(attachment.id));
      return next;
    });
  }

  function consumeContext(context: FolderlessSendContext): void {
    const attachmentIds = new Set(context.attachmentIds.map((id) => String(id)));
    setPendingAttachments((current) => {
      const next = current.filter((attachment) => !attachmentIds.has(String(attachment.id)));
      pendingAttachmentsRef.current = next;
      return next;
    });
    const previewIds = new Set(context.previewSelections.map((selection) => String(selection.id)));
    setPendingPreviewSelections((current) =>
      current.filter((selection) => !previewIds.has(String(selection.id))),
    );
    const canvasIds = new Set(context.canvasSelections.map((selection) => String(selection.id)));
    if (props.pendingCanvasSelections === undefined) {
      setLocalCanvasSelections((current) =>
        current.filter((selection) => !canvasIds.has(String(selection.id))),
      );
    } else if (props.onRemoveCanvasSelection !== undefined) {
      for (const selection of context.canvasSelections) {
        props.onRemoveCanvasSelection(selection.id);
      }
    } else if (
      props.onClearCanvasSelections !== undefined &&
      pendingCanvasSelections.length === context.canvasSelections.length &&
      pendingCanvasSelections.every((selection) => canvasIds.has(String(selection.id)))
    ) {
      // Keep the legacy all-clear fallback only when no newer selection exists
      // and this send owns every controlled selection.
      props.onClearCanvasSelections();
    }
    const currentExtensionSelections = pendingExtensionRef.current;
    if (props.pendingExtensionSelections === undefined) {
      for (const receipt of context.extensionReceipts) {
        // Remove only the receipt object this send captured. A newer draft may
        // have removed and re-added the same reference; deleting by reference
        // alone would steal that newer context.
        if (currentExtensionSelections.some((candidate) => candidate === receipt)) {
          extensionDraft.remove(receipt.reference);
        }
      }
    } else if (props.onRemoveExtensionSelection !== undefined) {
      for (const receipt of context.extensionReceipts) {
        if (currentExtensionSelections.some((candidate) => candidate === receipt)) {
          props.onRemoveExtensionSelection(receipt.reference);
        }
      }
    }
    const mentionComposer = threadMentions.composer;
    if (mentionComposer !== undefined) {
      for (const chip of context.threadMentionChips) {
        // `onRemoveChip` accepts an id for user interactions, but a send owns
        // one concrete chip instance. Check identity first so an older send
        // cannot remove a same-id chip re-added to a newer draft.
        if (threadMentionChipsRef.current.some((candidate) => candidate === chip)) {
          mentionComposer.onRemoveChip(chip.threadId);
        }
      }
    }
  }

  const submitTurn = async (draft: string, toolCatalogHandoff = false): Promise<boolean> => {
    if (props.controller.draftSideChatReturnsInvalid) {
      setSendNotice(
        "The Side Chat link is broken. Clear this draft and return the reply again before sending.",
      );
      return false;
    }
    const sideChatReturns = props.controller.draftSideChatReturns ?? [];
    const onQuoteSend = observeResultQuoteSend(typedScope, draft);
    const retireStashRecovery = stashSubmission.current?.();
    const sendingDraftRevision = props.controller.draftRevision;
    const extensionReceiptsForSend = pendingExtensionRef.current;
    setSendNotice(undefined);
    const claimedAttachments = pendingAttachmentsRef.current;
    pendingAttachmentsRef.current = [];
    const previewSelectionsForSend = pendingPreviewSelections;
    const canvasSelectionsForSend = pendingCanvasSelections;
    const threadMentionChipsForSend = [...threadMentions.chips];
    // A `#thread` chip names a thread; it never carries one. The turn
    // sends chip ids and the host resolves each one as the turn runs,
    // re-checking that the sender may still open it, so the message
    // stays exactly what the user typed and no later turn replays a
    // thread they pointed at once. This check is the composer's own
    // report: a chip the host refuses is shown as unavailable rather
    // than silently dropped.
    const sendingThreadId = String(view.thread.id);
    const trimmedPreview = draft.trim();
    const lastTurnIdAtSend = String(view.turns.at(-1)?.id ?? "");
    if (trimmedPreview.length > 0) {
      setPendingUserMessage({
        threadId: sendingThreadId,
        text: trimmedPreview,
        lastTurnIdAtSend,
      });
    }
    try {
      const threadMentionIds = withPageThread(await threadMentions.resolveForSend());
      if (activeThreadIdRef.current !== sendingThreadId) return false;
      const outgoing = (
        draft.includes(LEGACY_RESULT_REFERENCE_MARK)
          ? await promptWithReadableResultSources(draft)
          : draft
      ).trim();
      const attachmentIds = claimedAttachments.map((attachment) => attachment.id);
      if (outgoing.trim().length === 0 && attachmentIds.length === 0) return false;
      const context: FolderlessSendContext = {
        attachmentIds,
        canvasSelections: canvasSelectionsForSend,
        extensionReceipts: extensionReceiptsForSend,
        previewSelections: previewSelectionsForSend,
        threadMentionIds,
        threadMentionChips: threadMentionChipsForSend,
      };
      let sent = false;
      let cancelLinks: CancelStorageLinks;
      try {
        // Behind the same queue as a model or option change: a turn sent
        // in the same breath as one of those must run the settings the
        // person just chose, not the ones the composer last rendered. The
        // version the earlier command reached travels with the send, since
        // this closure still holds the view from the render that made it.
        // The turn moves the version itself, so it carries no base forward.
        sent = await enqueueThreadCommand(async (previous) => {
          const args: Parameters<typeof props.controller.sendTurn> = [
            outgoing,
            attachmentIds,
            previewSelectionsForSend,
            canvasSelectionsForSend,
            extensionReceiptsForSend.flatMap((item) =>
              item.selection === undefined ? [] : [item.selection],
            ),
            threadMentionIds,
          ];
          if (previous !== undefined && previous.threadId === String(thread.id))
            args[6] = previous.version;
          // A quote the person selected from the transcript is another party's
          // text inside the message, so the prompt never counts a draft that
          // carries one as typed.
          const typed = typedClaimFor(typedScope, draft);
          if (
            sendingDraftRevision !== undefined ||
            continuation.policy === "text-only" ||
            retireStashRecovery !== undefined ||
            typed.typedByPerson === true ||
            onQuoteSend !== undefined
          )
            args[7] = {
              composerDraft:
                retireStashRecovery === undefined ? "consume" : "consume-on-acceptance",
              ...(continuation.policy === "text-only"
                ? { contextInputPolicy: continuation.policy }
                : {}),
              ...(sendingDraftRevision === undefined
                ? {}
                : { draftRevision: sendingDraftRevision }),
              ...typed,
              ...(onQuoteSend === undefined ? {} : { onQuoteSend }),
            };
          if (sideChatReturns.length > 0) args[8] = sideChatReturns;
          if (toolCatalogHandoff) args[9] = true;
          if (attachmentIds.length)
            cancelLinks = await bindStorageFiles(
              claimedAttachments.map((a) => a.file),
              sendingThreadId,
              attachmentIds,
              thread,
            );
          if (cancelLinks && activeThreadIdRef.current !== sendingThreadId) return { value: false };
          return { value: await props.controller.sendTurn(...args) };
        });
      } catch (error) {
        {
          recoverClaimedAttachments(
            claimedAttachments,
            mountedRef.current,
            view.thread.id,
            pendingAttachmentsRef,
            discardAttachmentRef,
          );
        }
        if (error instanceof StorageSelectionError) {
          setSendNotice(error.message);
          return false;
        }
        throw error;
      } finally {
        if (!sent && cancelLinks) await cancelLinks();
      }
      if (sent) {
        retireStashRecovery?.();
        continuation.reset();
        consumeContext(context);
      } else {
        recoverClaimedAttachments(
          claimedAttachments,
          mountedRef.current,
          view.thread.id,
          pendingAttachmentsRef,
          discardAttachmentRef,
        );
      }
      return sent;
    } finally {
      setPendingUserMessage((current) =>
        current?.threadId === sendingThreadId ? undefined : current,
      );
    }
  };

  // The strip above the composer while the conversation's tail is parked on a
  // provider's usage limit. Every action rides the ordinary serialized command
  // path, so the line changes only from what the host journaled. Only a move
  // to another account releases a Chat stop, and Resume now retries the parked
  // attempt on its own account, the one the thread left, so a released stop
  // keeps the strip only while a resume is still scheduled for it, offering
  // Cancel alone.
  const stoppedAttempt = activeFolderlessTurns(view.turns).at(-1)?.attempts.at(-1);
  const currentStop = currentUsageLimitStop(
    view.thread,
    stoppedAttempt === undefined
      ? undefined
      : {
          state: stoppedAttempt.outcome,
          limit: stoppedAttempt.usageLimit,
          turnId: String(stoppedAttempt.turnId),
          attemptId: String(stoppedAttempt.id),
        },
  );
  const cancelFolderlessUsageResume = () => {
    void enqueueThreadCommand(async (previous) => {
      const result = await props.controller.execute({
        kind: THREAD_COMMAND.text.cancelUsageResume,
        threadId: view.thread.id,
        expectedVersion: queuedVersion(previous),
      });
      return { value: undefined, base: baseFromResult(result) };
    }).catch(() => undefined);
  };
  const usageLimitNotice =
    stoppedAttempt === undefined || currentStop === undefined
      ? undefined
      : usageLimitStripNotice({
          limit: currentStop.limit,
          provider:
            props.providerGroups === undefined
              ? "The provider"
              : providerInstanceLabel(
                  props.providerGroups,
                  hostAccounts,
                  stoppedAttempt.providerInstanceId,
                ),
          usageResume: currentStop.resume,
          ...(readOnly
            ? {}
            : currentStop.released
              ? { onCancelResume: cancelFolderlessUsageResume }
              : {
                  onResumeNow: () => {
                    void enqueueThreadCommand(async (previous) => {
                      const result = await props.controller.execute({
                        kind: THREAD_COMMAND.text.retryTurn,
                        threadId: view.thread.id,
                        expectedVersion: queuedVersion(previous),
                        turnId: stoppedAttempt.turnId,
                        attemptId: stoppedAttempt.id,
                      });
                      return { value: undefined, base: baseFromResult(result) };
                    }).catch(() => undefined);
                  },
                  onScheduleResume: () => {
                    void enqueueThreadCommand(async (previous) => {
                      const result = await props.controller.execute({
                        kind: THREAD_COMMAND.text.scheduleUsageResume,
                        threadId: view.thread.id,
                        expectedVersion: queuedVersion(previous),
                        turnId: stoppedAttempt.turnId,
                        attemptId: stoppedAttempt.id,
                      });
                      return { value: undefined, base: baseFromResult(result) };
                    }).catch(() => undefined);
                  },
                  onCancelResume: cancelFolderlessUsageResume,
                  ...(view.thread.snooze === undefined
                    ? {
                        onSnoozeAtReset: () => {
                          void enqueueThreadCommand(async (previous) => {
                            const result = await props.controller.execute({
                              kind: THREAD_COMMAND.text.snoozeAtUsageReset,
                              threadId: view.thread.id,
                              expectedVersion: queuedVersion(previous),
                            });
                            return { value: undefined, base: baseFromResult(result) };
                          }).catch(() => undefined);
                        },
                      }
                    : {}),
                }),
        });

  // While the connection is lost, the failure the controller recorded is that
  // loss, which its own notice already says. When tools changed, that notice
  // carries the explanation and the way on instead of repeating it.
  const paneNotices: ReadonlyArray<ComposerNoticeItem> = [
    ...(connectionNotice === undefined ? [] : [connectionNotice]),
    ...(props.moveNotice === undefined
      ? []
      : [{ key: "personal-move", tone: "neutral" as const, text: props.moveNotice }]),
    ...(failure.message === undefined ||
    connectionLost ||
    (!readOnly && props.controller.toolCatalogHandoffRequired === true)
      ? []
      : [
          {
            key: "error",
            tone: "danger" as const,
            role: "alert" as const,
            text: failure.message,
            onDismiss: failure.dismiss,
          },
        ]),
    ...threadNotices,
  ];

  const sideChatNotice = sideChatDraftNotice({
    count: props.controller.draftSideChatReturns?.length ?? 0,
    invalid: props.controller.draftSideChatReturnsInvalid === true,
    onClear: () => props.controller.setPendingDraft(""),
  });

  const voiceLatestCommittedReply = useMemo(() => {
    const assistantContent = new Map<string, string>();
    for (const content of view.contents ?? []) {
      if (content.role === "assistant") {
        assistantContent.set(String(content.contentId), content.body);
      }
    }
    const turns = view.turns ?? [];
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i];
      const attempts = turn?.attempts ?? [];
      for (let j = attempts.length - 1; j >= 0; j -= 1) {
        const attempt = attempts[j];
        const refs = attempt?.responseRefs ?? [];
        if (attempt === undefined || attempt.outcome !== "completed" || refs.length === 0) {
          continue;
        }
        const text = refs
          .map((ref) => assistantContent.get(String(ref.contentId)) ?? "")
          .join("\n")
          .trim();
        if (text.length > 0) return { key: String(attempt.id), text };
      }
    }
    return undefined;
  }, [view.turns, view.contents]);
  const voicePendingQuestions = useMemo(
    () =>
      (view.turns ?? []).filter((turn) =>
        (turn.attempts ?? []).some((attempt) => attempt.pendingQuestion !== undefined),
      ).length,
    [view.turns],
  );
  const voiceThreadOpen =
    !readOnly && !archived && !anotherComputer && view.thread.lifecycle === "active";
  // What holds Send over the message box holds a spoken message too.
  const voiceHeldReason = voiceThreadOpen ? harnessOff.reason : undefined;
  const voiceCanSubmit = voiceThreadOpen && voiceHeldReason === undefined;
  const voiceCallBridge = useMemo<VoiceCallThreadBridge>(
    () => ({
      target: {
        mode: THREAD_ROUTE.text,
        threadId: String(view.thread.id),
        ...(view.thread.projectId === undefined
          ? {}
          : { projectId: String(view.thread.projectId) }),
        title: view.thread.title,
        agentLabel: "Chat agent",
        hostLabel: anotherComputer ? "Remote computer" : "This computer",
      },
      canSubmit: voiceCanSubmit,
      heldReason: voiceHeldReason,
      pendingDecisions: browserApprovals.length + voicePendingQuestions,
      ...(voiceLatestCommittedReply === undefined
        ? {}
        : { latestCommittedReply: voiceLatestCommittedReply }),
      submitUtterance: async (_utteranceId, text) => {
        if (!voiceCanSubmit) {
          return {
            ok: false,
            message: voiceHeldReason ?? "This thread cannot accept voice turns right now.",
          };
        }
        const trimmedText = text.trim();
        if (trimmedText.length === 0) {
          return { ok: false, message: "Nothing was heard in that turn." };
        }
        try {
          if (queueFollowUp) {
            if (!messageQueue.available || messageQueue.busy || messageQueue.uncertain) {
              return { ok: false, message: "Wait for the queue before sending another turn." };
            }
            const enqueued = await messageQueue.enqueue({
              mode: THREAD_ROUTE.text,
              prompt: trimmedText,
              attachmentIds: [],
              previewSelections: [],
              canvasSelections: [],
              extensionSelections: [],
              threadMentionIds: [],
            });
            return enqueued === "accepted"
              ? { ok: true }
              : { ok: false, message: "Could not queue that spoken turn." };
          }
          // Preserve any unsent typed composer draft while sending the spoken turn.
          const ok = await props.controller.sendTurn(trimmedText, [], [], [], [], [], undefined, {
            composerDraft: "keep",
          });
          return ok
            ? { ok: true }
            : { ok: false, message: "This thread did not accept that spoken turn." };
        } catch (error) {
          return {
            ok: false,
            message: error instanceof Error ? error.message : "Could not send that spoken turn.",
          };
        }
      },
    }),
    [
      view.thread.id,
      view.thread.projectId,
      view.thread.title,
      anotherComputer,
      voiceCanSubmit,
      voiceHeldReason,
      browserApprovals.length,
      voicePendingQuestions,
      voiceLatestCommittedReply,
      queueFollowUp,
      messageQueue,
      props.controller,
    ],
  );
  useRegisterVoiceCallTarget(voiceCallBridge);

  return (
    <ThreadTranscriptScope thread={{ mode: THREAD_ROUTE.text, threadId: String(view.thread.id) }}>
      <ThreadConnectionLostContext value={connectionLost}>
        <section
          aria-label="Thread workspace"
          className="conversation-workspace"
          {...(connectionLost && windowSaysConnection ? { "data-connection-lost": "true" } : {})}
        >
          <div className="conversation-workspace__conversation">
            <header
              className="conversation-workspace__header"
              {...(headerActionsPlace === undefined ? {} : { "data-menu-in-pane-header": "true" })}
            >
              <h1 className="sr-only">{view.thread.title}</h1>
              <FolderlessThreadActionsMenu
                {...(headerActionsPlace === undefined ? {} : { triggerPlace: headerActionsPlace })}
                {...(readOnly || !props.onOpenCanvas ? {} : { onOpenCanvas: props.onOpenCanvas })}
                {...(readOnly || props.moveToProject === undefined
                  ? {}
                  : {
                      moveToProject: {
                        projects: props.moveToProject.projects,
                        ...(props.moveToProject.onCreateProject === undefined
                          ? {}
                          : { onCreateProject: props.moveToProject.onCreateProject }),
                        onMove: async (projectId: ProjectId) => {
                          const result = await props.controller.execute({
                            kind: THREAD_COMMAND.text.move,
                            threadId: view.thread.id,
                            expectedVersion: view.thread.version,
                            projectId,
                          });
                          return result?.kind === "thread-updated";
                        },
                      },
                    })}
                {...(readOnly || accountMoveTargets.length === 0
                  ? {}
                  : {
                      moveToAccount: {
                        // The host refuses this move too; the reason is the
                        // same sentence so the menu says why before a click.
                        ...(view.thread.multiModelPool === undefined
                          ? {}
                          : {
                              unavailableReason:
                                "Turn off the model pool first. Its models stay on this account.",
                            }),
                        accounts: accountMoveTargets.map((group) => ({
                          id: group.instance.id,
                          name: group.instance.displayName,
                        })),
                        copiesSession: moveCopiesSession,
                        continuesOn: moveContinuesOn,
                        onMove: async (providerInstanceId: ProviderInstanceId) => {
                          const result = await props.controller.execute({
                            kind: THREAD_COMMAND.text.moveAccount,
                            threadId: view.thread.id,
                            expectedVersion: view.thread.version,
                            providerInstanceId,
                          });
                          return result?.kind === "thread-updated"
                            ? undefined
                            : "The conversation could not be moved. Nothing changed.";
                        },
                      },
                    })}
                connectionStatus={
                  props.controller.status === "disconnected" ? "disconnected" : "connected"
                }
                {...(props.onThreadHandedOff === undefined
                  ? {}
                  : {
                      onHandedOff: (outcome: ThreadHandOffOutcome) =>
                        props.onThreadHandedOff?.(String(view.thread.id), outcome),
                    })}
                view={view}
                {...(transcriptWindow === undefined
                  ? {}
                  : { readWholeView: () => props.controller.readWholeThread(view.thread.id) })}
                {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
                {...(props.windowCapability === undefined
                  ? {}
                  : { windowCapability: props.windowCapability })}
                {...(props.canvasClient === undefined
                  ? {}
                  : {
                      canvas: {
                        existing: latestCanvas !== undefined,
                        onSelect: () => {
                          if (latestCanvas === undefined) setCanvasPanelOpen(true);
                          else props.onOpenCanvas?.(latestCanvas);
                        },
                      },
                    })}
              />
            </header>
            {/* Show canvas opens a dialog over the thread; the create form
                was pushed into the conversation's column. */}
            <OctantDialogPresence>
              {props.canvasClient === undefined || !canvasPanelOpen ? null : (
                <OctantDialog
                  className="conversation-workspace__canvas-dialog"
                  label="New"
                  labelledBy={`${canvasPanelId}-title`}
                  onClose={() => setCanvasPanelOpen(false)}
                  open
                >
                  <section
                    aria-label="Artifact tools"
                    className="conversation-workspace__canvas"
                    id={canvasPanelId}
                  >
                    <OctantDialogHeader title="New" titleId={`${canvasPanelId}-title`} />
                    {readOnly ? null : (
                      <CanvasCreatePanel
                        client={props.canvasClient}
                        onCancel={() => setCanvasPanelOpen(false)}
                        context={buildCanvasCreationContext({
                          hostId: props.hostId ?? ("local" as HostId),
                          mode: THREAD_ROUTE.text,
                          originThreadId: thread.id,
                          projectId: thread.projectId ?? null,
                        })}
                        onAskAgentToFill={async (request) => {
                          const turn = canvasRecipeFillTurn(request);
                          let asked: boolean;
                          if (queueFollowUp) {
                            // A response is running or messages are already waiting:
                            // the ask joins the durable queue behind them, as a typed
                            // follow-up would, rather than being refused or jumping it.
                            // It passes no draft, so the person's composer is untouched.
                            asked =
                              messageQueue.available &&
                              !messageQueue.busy &&
                              !messageQueue.uncertain &&
                              (await messageQueue.enqueue({
                                mode: THREAD_ROUTE.text,
                                prompt: turn.message,
                                attachmentIds: [],
                                previewSelections: [],
                                canvasSelections: [turn.selection],
                                extensionSelections: [],
                                threadMentionIds: [],
                              })) === "accepted";
                          } else {
                            // The ordinary send, behind the same command queue as the
                            // composer's, so it runs on the thread's current model and
                            // authority. It keeps the composer's draft: this turn is
                            // not the text the person was writing.
                            asked = await enqueueThreadCommand(async (previous) => ({
                              value: await props.controller.sendTurn(
                                turn.message,
                                [],
                                [],
                                [turn.selection],
                                [],
                                [],
                                previous !== undefined && previous.threadId === String(thread.id)
                                  ? previous.version
                                  : undefined,
                                { composerDraft: "keep" },
                              ),
                            }));
                          }
                          // The panel closes on creation, so a refused ask is said
                          // beside the composer, where the person can ask by hand.
                          if (!asked) {
                            setSendNotice(
                              `“${request.receipt.title}” is ready, but its agent could not be asked to fill it. Ask in this thread.`,
                            );
                          }
                          return asked;
                        }}
                        onCreated={() => {
                          setCanvasRefreshKey((current) => current + 1);
                          setCanvasPanelOpen(false);
                        }}
                        // The panel stays open after an import, on what was taken out
                        // of the page; the thread shows the new Canvas meanwhile.
                        onImported={() => setCanvasRefreshKey((current) => current + 1)}
                        onDocumentImported={() => setCanvasRefreshKey((current) => current + 1)}
                      />
                    )}
                    <CanvasThreadReferenceCardList
                      cards={threadCanvases.cards.filter(
                        (card) => !canvasPlacement.placed.has(String(card.canvasId)),
                      )}
                      error={threadCanvases.error}
                      {...(props.onOpenCanvas === undefined
                        ? {}
                        : {
                            onOpen: (card: CanvasThreadReferenceCard) => {
                              setCanvasPanelOpen(false);
                              props.onOpenCanvas?.(card);
                            },
                          })}
                    />
                  </section>
                </OctantDialog>
              )}
            </OctantDialogPresence>
            {imageClient === undefined ? null : (
              <GeneratedImageJobs
                client={imageClient}
                jobs={threadImages.jobs.filter((job) => !imagePlacement.placed.has(String(job.id)))}
                onAttach={attachGeneratedImage}
                onEnqueued={threadImages.refresh}
                profiles={props.imageGenerationProfiles ?? []}
                scopeId={decodeImageGenerationScopeId(String(thread.id))}
                threadKind="thread.text"
              />
            )}
            {props.browserAutomationClient === undefined ? null : (
              <BrowserCaptureList
                className="thread-column"
                client={props.browserAutomationClient}
                threadId={decodeBrowserThreadId(String(thread.id))}
              />
            )}
            <FolderlessTranscript
              {...(props.emptyConversation === undefined
                ? {}
                : { emptyConversation: props.emptyConversation })}
              {...(readOnly
                ? {}
                : {
                    onUseExample: (question) => {
                      const written = latestDraftRef.current;
                      const next = written.trim() === "" ? question : `${written}\n${question}`;
                      draftEditRevisionRef.current += 1;
                      props.controller.setPendingDraft(next, next.length);
                    },
                  })}
              readAttachment={props.controller.readAttachment}
              readAttachmentThumbnail={props.controller.readAttachmentThumbnail}
              {...(props.onOpenCitedFile === undefined
                ? {}
                : { onOpenCitedFile: props.onOpenCitedFile })}
              serverUrl={props.serverUrl}
              windowCapability={props.windowCapability}
              {...(props.onReturnSideChatReply === undefined
                ? {}
                : { onReturnSideChatReply: props.onReturnSideChatReply })}
              {...(props.sideChatReturnPending === undefined
                ? {}
                : { sideChatReturnPending: props.sideChatReturnPending })}
              {...(canvasClient === undefined ? {} : { canvasPreview: drawCanvasPreview })}
              connectorAppClient={canvasClient}
              {...(canvasClient === undefined
                ? {}
                : {
                    beforeReply: (turn: FolderlessThreadView["turns"][number]) => {
                      const cards = canvasPlacement.beforeReply.get(String(turn.id));
                      return cards === undefined ? undefined : (
                        <ThreadCanvases
                          cards={cards}
                          client={canvasClient}
                          {...(props.onOpenCanvas === undefined
                            ? {}
                            : { onOpen: props.onOpenCanvas })}
                          openLabel="Open artifact"
                          {...(messageQueue.client === undefined
                            ? {}
                            : {
                                thread: {
                                  mode: THREAD_ROUTE.text,
                                  threadId: String(thread.id),
                                  queueClient: messageQueue.client,
                                },
                              })}
                        />
                      );
                    },
                  })}
              {...(canvasClient === undefined && imageClient === undefined
                ? {}
                : {
                    afterTurn: (turn: FolderlessThreadView["turns"][number]) => (
                      <>
                        {canvasClient === undefined ? null : (
                          <ThreadCanvases
                            cards={canvasPlacement.byRow.get(String(turn.id))}
                            client={canvasClient}
                            // Chat's dock admits only Agents, so a Canvas opens as a content tab
                            // beside the thread instead.
                            {...(props.onOpenCanvas === undefined
                              ? {}
                              : { onOpen: props.onOpenCanvas })}
                            openLabel="Open artifact"
                            {...(messageQueue.client === undefined
                              ? {}
                              : {
                                  thread: {
                                    mode: THREAD_ROUTE.text,
                                    threadId: String(thread.id),
                                    queueClient: messageQueue.client,
                                  },
                                })}
                          />
                        )}
                        {imageClient === undefined ? null : (
                          <GeneratedImageJobs
                            client={imageClient}
                            jobs={imagePlacement.byRow.get(String(turn.id)) ?? []}
                            label="Images from this turn"
                            onAttach={attachGeneratedImage}
                            onEnqueued={threadImages.refresh}
                            profiles={props.imageGenerationProfiles ?? []}
                            scopeId={decodeImageGenerationScopeId(String(thread.id))}
                            threadKind="thread.text"
                          />
                        )}
                      </>
                    ),
                  })}
              busy={isSending || branchPending}
              {...(pendingUserMessage !== undefined && messageCrossing
                ? { pendingUserMessage: pendingUserMessage.text }
                : {})}
              {...(readOnly || activeAttempt === undefined
                ? {}
                : {
                    stoppingTurn: stoppingAttemptId !== undefined,
                    onStopTurn: () => {
                      const stopping = String(activeAttempt.id);
                      setStopRequestedFor(stopping);
                      void props.controller
                        .execute({
                          kind: THREAD_COMMAND.text.interruptTurn,
                          threadId: view.thread.id,
                          expectedVersion: view.thread.version,
                          turnId: activeAttempt.turnId,
                          attemptId: activeAttempt.id,
                        })
                        .then((result) => {
                          if (result === undefined)
                            setStopRequestedFor((current) =>
                              current === stopping ? undefined : current,
                            );
                        });
                    },
                  })}
              {...(props.revealTurnId === undefined ? {} : { revealTurnId: props.revealTurnId })}
              {...(props.onTurnRevealed === undefined
                ? {}
                : { onTurnRevealed: props.onTurnRevealed })}
              {...(transcriptWindow === undefined
                ? {}
                : {
                    transcriptWindow: {
                      state: transcriptWindow,
                      onLoadEarlier: () => void props.controller.loadEarlier(),
                      onLoadLater: () => void props.controller.loadLater(),
                      onJumpToLatest: props.controller.jumpToLatest,
                      loadResultRow,
                    },
                  })}
              {...(!readOnly && checkpoints.available
                ? {
                    checkpoints: {
                      byTurnId: checkpoints.byAnchor,
                      busy: checkpoints.busy,
                      ...(checkpoints.message === undefined
                        ? {}
                        : { message: checkpoints.message }),
                      onForget: (checkpoint) => void checkpoints.forget(checkpoint),
                      onMark: (turnId, label) =>
                        void checkpoints.mark(
                          { mode: THREAD_ROUTE.text, threadId: view.thread.id, turnId },
                          label,
                        ),
                      onRestore: (checkpoint, title) => {
                        void (async () => {
                          const restored = await checkpoints.restore(checkpoint, title);
                          // The host owns the new thread; refreshing navigation is
                          // what puts it in front of the user rather than leaving it
                          // somewhere only the journal knows about.
                          if (restored !== undefined) await props.controller.refreshNavigation();
                        })();
                      },
                    },
                  }
                : {})}
              {...(props.providerGroups === undefined
                ? {}
                : { providerGroups: props.providerGroups })}
              {...(readOnly
                ? {}
                : ({
                    onQuoteSelection: ({ text, source }) => {
                      void loadComposerQuoteTools().then(({ appendComposerQuote }) => {
                        // The draft as it stands once the quote code has loaded.
                        const next = appendComposerQuote(
                          latestDraftRef.current,
                          {
                            source: source?.label ?? REPLY_QUOTE_SOURCE,
                            text,
                            comment: "",
                          },
                          { threadId: typedScope, result: source },
                        );
                        draftEditRevisionRef.current += 1;
                        props.controller.setPendingDraft(next, next.length);
                      });
                    },
                    onBranchTurn: (turnId) => {
                      if (branchPending) return;
                      setBranchPending(true);
                      void (async () => {
                        try {
                          const result = await props.controller.execute({
                            kind: THREAD_COMMAND.text.branch,
                            threadId: view.thread.id,
                            expectedVersion: view.thread.version,
                            turnId,
                            title: branchTitle(view.thread.title),
                          });
                          // The server owns the branch; opening it is the only honest
                          // acknowledgement — silence here left the thread invisible.
                          if (result?.kind === "thread-created")
                            props.onThreadBranched?.(result.thread);
                        } finally {
                          if (mountedRef.current) setBranchPending(false);
                        }
                      })();
                    },
                    onRewindTurn: ({ turnId, prompt, removedTurns }) =>
                      setRewind({
                        turnId,
                        prompt,
                        removedTurns,
                        tailTurnId: String(activeFolderlessTurns(view.turns).at(-1)?.id),
                        busy: false,
                      }),
                    onRetryAttempt: (turnId, attemptId) => {
                      void enqueueThreadCommand(async (previous) => {
                        const result = await props.controller.execute({
                          kind: THREAD_COMMAND.text.retryTurn,
                          threadId: view.thread.id,
                          expectedVersion: queuedVersion(previous),
                          turnId,
                          attemptId,
                        });
                        return { value: undefined, base: baseFromResult(result) };
                      }).catch(() => undefined);
                    },
                  } satisfies Partial<FolderlessTranscriptProps>))}
              readOnly={readOnly}
              view={view}
            />
          </div>
          {view.workItems.length === 0 && view.followUp?.state !== "open" ? null : (
            <ThreadWorkShelf
              aggregateVersion={view.workListVersion}
              followUpVersion={view.followUpVersion}
              {...(view.followUp === undefined ? {} : { followUp: view.followUp })}
              items={view.workItems}
              {...(props.narrow === undefined ? {} : { narrow: props.narrow })}
              onCancel={readOnly ? undefined : (command) => void props.controller.execute(command)}
              onComplete={
                readOnly ? undefined : (command) => void props.controller.execute(command)
              }
              onCompleteFollowUp={
                readOnly ? undefined : (command) => void props.controller.execute(command)
              }
              onEdit={readOnly ? undefined : (command) => void props.controller.execute(command)}
            />
          )}
          <ThreadFoot>
            <ThreadVideoClips
              scopeId={
                activeThreadId === undefined
                  ? undefined
                  : decodeImageGenerationScopeId(String(activeThreadId))
              }
              threadKind="thread.text"
            />
          </ThreadFoot>
          <LinkedThreadParallelReviewFlow
            controller={parallelReview}
            {...(view?.thread.projectId === undefined ? {} : { projectId: view.thread.projectId })}
            {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
            {...(props.windowCapability === undefined
              ? {}
              : { windowCapability: props.windowCapability })}
          />
          <OctantDialogPresence>
            {!readOnly && rewind !== undefined ? (
              <RewindDialog
                busy={rewind?.busy === true}
                files={{
                  kind: "unavailable",
                  reason: "This thread has no files. Rewind changes the conversation only.",
                }}
                {...(rewind?.message === undefined ? {} : { message: rewind.message })}
                onClose={() => {
                  if (rewind?.busy !== true) setRewind(undefined);
                }}
                onRewind={() => void runRewind()}
                open
                returnsMessage={rewind?.prompt !== undefined}
                removedTurns={rewind?.removedTurns}
              />
            ) : null}
          </OctantDialogPresence>
          {/* A server's sign-in is a notice of the composer's, not a card in
              the stack: nothing waits on the answer, and dismissing it asks
              the host nothing. */}
          <McpSignInNotice
            client={readOnly ? undefined : props.extensionClient}
            mode={THREAD_ROUTE.text}
            onNotices={setSignInNotices}
            receipts={pendingExtensionSelections}
            onResolveReference={extensionDraft.resolveReference}
            queued={messageQueue.snapshot?.items}
            // Retry and Regenerate send the latest turn's selections again.
            selections={activeFolderlessTurns(view.turns).at(-1)?.extensionSelections ?? []}
            threadId={activeThreadId === undefined ? undefined : String(activeThreadId)}
            turnActive={turnActive}
          />
          {/* Every card that asks stands in the one stack above the composer, in
              one order: the provider's own questions, then the tool, sign-in and
              proposal cards. It draws nothing while nothing asks. */}
          <PendingRequests>
            {readOnly || archived ? null : (
              <FolderlessPendingQuestions
                onAnswerQuestion={({
                  turnId,
                  attemptId,
                  requestId,
                  answer,
                  secret,
                  attachments,
                }) => {
                  return enqueueThreadCommand(async (previous) => {
                    const result = await props.controller.execute({
                      kind: THREAD_COMMAND.text.answerTurnQuestion,
                      threadId: view.thread.id,
                      expectedVersion: queuedVersion(previous),
                      turnId,
                      attemptId,
                      requestId,
                      // A secret question's answer rides in the command only.
                      ...(secret === true
                        ? { secretAnswer: answer }
                        : { answer, ...(attachments === undefined ? {} : { attachments }) }),
                    });
                    return {
                      value:
                        result?.kind === "attempt-updated" && attachments?.length
                          ? {
                              acceptedFiles:
                                result.attempt.answeredQuestions?.find(
                                  (item) => item.requestId === requestId,
                                )?.answerAttachments ?? [],
                            }
                          : result?.kind === "attempt-updated",
                      base: baseFromResult(result),
                    };
                  }).catch(() => false);
                }}
                onDismissQuestion={(turnId, attemptId) => {
                  void enqueueThreadCommand(async (previous) => {
                    const result = await props.controller.execute({
                      kind: THREAD_COMMAND.text.interruptTurn,
                      threadId: view.thread.id,
                      expectedVersion: queuedVersion(previous),
                      turnId,
                      attemptId,
                    });
                    return { value: undefined, base: baseFromResult(result) };
                  }).catch(() => undefined);
                }}
                view={view}
              />
            )}
            {readOnly || pendingBrowserApproval === undefined ? null : (
              <OctantApprovalCard
                actions={
                  <>
                    <AskAnswer
                      disabled={toolApprovalBusy}
                      onClick={() => void decideBrowserApproval("denied")}
                      tone="way-out"
                    >
                      Deny
                    </AskAnswer>
                    <AskAnswer
                      grantsAccess
                      disabled={toolApprovalBusy}
                      onClick={() => void decideBrowserApproval("approved")}
                      tone="proceed"
                    >
                      Approve once
                    </AskAnswer>
                  </>
                }
                detail={browserApprovalDetail(pendingBrowserApproval)}
                error={browserApprovalMessage}
                kind="permission"
                label="Browser origin approval"
                summary={browserApprovalSummary(pendingBrowserApproval)}
              />
            )}
            <ExtensionToolApprovalPrompt
              client={readOnly ? undefined : props.extensionClient}
              threadId={activeThreadId === undefined ? undefined : String(activeThreadId)}
              turnActive={turnActive}
            />
            <ProjectMemoryProposalPrompt
              client={props.memoryProposalClient}
              threadId={activeThreadId === undefined ? undefined : String(activeThreadId)}
              turnActive={turnActive}
            />
            {props.hostPrompt?.({
              turnActive,
              className: "",
            })}
            <RoutineProposalPrompt
              client={props.automationClient}
              threadId={activeThreadId === undefined ? undefined : String(activeThreadId)}
              turnActive={turnActive}
            />
            <ServiceOfferPrompt
              client={props.serviceOfferClient}
              keptIn={view?.thread.projectId === undefined ? "thread" : "project"}
              profiles={props.imageGenerationProfiles ?? []}
              scopeId={
                activeThreadId === undefined
                  ? undefined
                  : decodeImageGenerationScopeId(String(activeThreadId))
              }
              threadKind="thread.text"
              turnActive={turnActive}
            />
          </PendingRequests>
          {readOnly ? (
            <ComposerNoticePill alone idPrefix="text-read-only" notices={paneNotices} />
          ) : null}
          <FolderlessComposer
            storage={
              readOnly ||
              anotherComputer ||
              props.sideChat ||
              props.onReturnSideChatReply ||
              archived
                ? undefined
                : {
                    threadId: thread.id,
                    groups: props.providerGroups,
                    projectId: thread.projectId,
                    model: thread.modelId,
                    provider: thread.providerInstanceId,
                  }
            }
            agentThreadId={
              props.onReturnSideChatReply === undefined ? String(view.thread.id) : null
            }
            {...((view?.turns.length ?? 0) > 0
              ? props.replyPlaceholder === undefined
                ? {}
                : { messagePlaceholder: props.replyPlaceholder }
              : props.firstMessagePlaceholder === undefined
                ? {}
                : { messagePlaceholder: props.firstMessagePlaceholder })}
            typedScope={typedScope}
            recall={promptsToRecall(
              {
                attachments: pendingAttachments.length,
                uploads: uploadingAttachments.length,
                previews: pendingPreviewSelections.length,
                canvas: pendingCanvasSelections.length,
                receipts: pendingExtensionSelections.length,
              },
              () => folderlessPromptsNewestFirst(view, folderlessTurnSender),
            )}
            stash={stash}
            readOnly={readOnly}
            notices={[
              ...paneNotices,
              ...harnessOff.notices,
              archivedThreadNotice({
                archived,
                awaitingAnswer: view.turns.some((turn) =>
                  turn.attempts.some((attempt) => attempt.pendingQuestion !== undefined),
                ),
                busy: archiveRestore.busy,
                onRestore: restoreThread,
              }),
              !readOnly && props.controller.toolCatalogHandoffRequired === true
                ? toolCatalogContinuationNotice({
                    disabled: connectionLost || props.controller.pendingDraft.trim().length === 0,
                    onContinue: () => void submitTurn(props.controller.pendingDraft, true),
                  })
                : undefined,
              // While archived its own notice stands alone; Restore comes first.
              archived
                ? undefined
                : settledThreadNotice({
                    settledAt: thread.completedAt,
                    settledBy: thread.settledBy,
                    onUnsettle: readOnly
                      ? undefined
                      : () => void props.controller.reopenThread(thread.id),
                  }),
              sideChatNotice,
              usageLimitNotice,
              attachmentStatus.kind === "failed"
                ? {
                    key: "attachment",
                    tone: "warning" as const,
                    text: attachmentStatus.message,
                    onDismiss: () => setAttachmentStatus({ kind: "idle" }),
                  }
                : undefined,
              sendNotice === undefined
                ? undefined
                : {
                    key: "send",
                    tone: "warning" as const,
                    text: sendNotice,
                    onDismiss: () => setSendNotice(undefined),
                  },
              ...draftKeepNotices({
                stagedDropped: props.controller.draftStagedDropped,
                persistError: props.controller.draftPersistError,
              }),
              ...signInNotices,
            ].filter((notice) => notice !== undefined)}
            key={String(thread.id)}
            info={
              <ThreadInfo
                notes={{
                  threadId: String(view.thread.id),
                  onInsert: (note) => {
                    const next = appendToResultQuoteDraft(
                      typedScope,
                      props.controller.pendingDraft,
                      draftWithNote(props.controller.pendingDraft, note),
                    );
                    draftEditRevisionRef.current += 1;
                    props.controller.setPendingDraft(next, next.length);
                  },
                }}
              >
                <ThreadInfoGroup label="Replies and tools">
                  <ThreadReplyDetailMenu labelled />
                  <ThreadNativeSetupControl
                    disabled={isSending}
                    providerInstanceId={view.thread.providerInstanceId}
                    threadId={String(view.thread.id)}
                  />
                  <ThreadConnectorsPopover
                    client={props.extensionClient}
                    mode={THREAD_ROUTE.text}
                    projectId={
                      view.thread.projectId === undefined ? null : String(view.thread.projectId)
                    }
                    receipts={pendingExtensionSelections}
                    threadId={String(view.thread.id)}
                    {...(props.onOpenConnectorSettings !== undefined ||
                    props.onOpenSettings !== undefined
                      ? {
                          onOpenConnectorSettings:
                            props.onOpenConnectorSettings ?? props.onOpenSettings,
                        }
                      : {})}
                  />
                </ThreadInfoGroup>
                <ThreadInfoGroup label="Continue">
                  <ContinueElsewhere
                    mode={THREAD_ROUTE.text}
                    threadId={String(view.thread.id)}
                    groups={props.providerGroups ?? []}
                    selected={view.thread}
                    policy={continuation.policy}
                    onPolicyChange={continuation.change}
                    onProviderChange={(selection) => selectProviderModel(selection)}
                    disabled={isSending || branchPending}
                  />
                  {/* Move to account stays in the thread's actions menu. */}
                  <ThreadAccountControl
                    groups={props.providerGroups ?? []}
                    providerInstanceId={view.thread.providerInstanceId}
                    modelId={view.thread.modelId}
                    usageLimitHandoff={view.thread.usageLimitHandoff}
                    {...(view.thread.multiModelPool === undefined
                      ? {}
                      : {
                          unavailableReason:
                            "Turn off the model pool first. Its models stay on this account.",
                        })}
                    onUsageLimitHandoffChange={async (providerInstanceId, continuesTurn) => {
                      const result = await props.controller.execute({
                        kind: THREAD_COMMAND.text.setUsageLimitHandoff,
                        threadId: view.thread.id,
                        expectedVersion: view.thread.version,
                        ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
                        ...(continuesTurn === undefined ? {} : { continuesTurn }),
                      });
                      return result?.kind === "thread-updated"
                        ? undefined
                        : "The choice could not be saved. Nothing changed.";
                    }}
                  />
                </ThreadInfoGroup>
              </ThreadInfo>
            }
            attachment={attachmentCapability}
            attachmentBusy={uploadingMessage !== undefined || attachmentStatus.kind === "removing"}
            {...(props.onOpenSettings === undefined
              ? {}
              : { onOpenSettings: props.onOpenSettings })}
            {...(props.providerSnapshot === undefined || props.imageGenerationClient === undefined
              ? {}
              : {
                  imageGeneration: {
                    profiles: props.imageGenerationProfiles ?? [],
                    scopeId: decodeImageGenerationScopeId(String(thread.id)),
                    client: props.imageGenerationClient,
                    ...(props.onOpenImageSettings === undefined
                      ? {}
                      : { onOpenSettings: props.onOpenImageSettings }),
                  },
                })}
            draft={props.controller.pendingDraft}
            caretRestoreKey={String(thread.id)}
            {...(props.controller.pendingDraftCaret === undefined
              ? {}
              : { caretIndex: props.controller.pendingDraftCaret })}
            {...(props.controller.setPendingDraftCaret === undefined
              ? {}
              : { onCaretIndexChange: props.controller.setPendingDraftCaret })}
            isSending={isSending}
            {...(turnRunning ? { whileTurnRuns: turnSendPreference } : {})}
            onQueueKey={(event) => queueKeys.takeKey(event, connectionLost)}
            queueing={queueFollowUp}
            threadBusy={threadBusy}
            queue={
              <>
                <ComposerWorkPills threadId={String(thread.id)} working />
                <ThreadMessageQueue
                  interrupted={stoppedAttempt?.outcome === "interrupted"}
                  connectionLost={connectionLost}
                  queue={messageQueue}
                  onRegisterEditLast={queueKeys.registerEditLast}
                  showUnavailable={queueFollowUp}
                />
              </>
            }
            model={{
              // Without picker groups there is no ownership to reason about, so a
              // started thread's fallback keeps only its own model.
              options: folderlessStarted
                ? providerState.modelOptions.filter(
                    (option) => option.id === String(view.thread.modelId),
                  )
                : providerState.modelOptions,
              value: view.thread.modelId,
            }}
            onDraftChange={(draft, caretIndex) => {
              draftEditRevisionRef.current += 1;
              props.controller.setPendingDraft(draft, caretIndex);
            }}
            imageAttachment={imageAttachmentCapability}
            onImagePasteRejected={(reason) =>
              setAttachmentStatus({ kind: "failed", message: reason })
            }
            {...(threadMentions.composer === undefined
              ? {}
              : { threadMentions: threadMentions.composer })}
            {...(pageThread === undefined
              ? {}
              : {
                  pageThread: {
                    title: pageThread.title,
                    ...(pageThreadLeftOut
                      ? {
                          leftOut: `Left out: this message already mentions ${String(
                            MAX_THREAD_MENTIONS_PER_TURN,
                          )} threads`,
                        }
                      : {}),
                    onRemove: () => setRemovedPageThreadId(String(pageThread.threadId)),
                  },
                })}
            {...(threadDropKey === undefined ? {} : { threadDropKey })}
            onFileSelected={attachFolderlessFile}
            onModelChange={(modelId) => {
              // The same queue as the picker rail's selection: a model switch the
              // queue cannot see is one an option change cannot know it has to
              // stand down for.
              selectProviderModel({
                providerInstanceId: view.thread.providerInstanceId,
                modelId: decodeProviderModelId(modelId),
              });
            }}
            modelOptions={providerState.declaredModelOptions}
            onModelOptionChange={changeModelOption}
            agentsChoice={{ choice: view.thread.helperModel, onChange: changeHelperModel }}
            {...(props.providerGroups === undefined
              ? {}
              : {
                  // Any earlier attempt ties the thread to its provider's
                  // session, if the provider keeps one. See
                  // startedConversationPickerGroups for which moves stay open.
                  providerGroups: folderlessStarted
                    ? startedConversationPickerGroups(props.providerGroups, {
                        providerInstanceId: view.thread.providerInstanceId,
                        modelId: view.thread.modelId,
                      })
                    : props.providerGroups,
                  selectedProviderInstanceId: view.thread.providerInstanceId,
                  selectedModelId: view.thread.modelId,
                  onSelectModel: (selection: {
                    readonly providerInstanceId: (typeof view.thread)["providerInstanceId"];
                    readonly modelId: (typeof view.thread)["modelId"];
                    readonly modelOptionValues?: ProviderModelOptionValues;
                  }) => selectProviderModel(selection),
                })}
            onProviderChange={(providerId) => {
              const selection = providerState.available.find(
                (candidate) => String(candidate.instance.id) === providerId,
              );
              const model = selection?.observation.models[0];
              if (selection === undefined || model === undefined) return;
              selectProviderModel({
                providerInstanceId: selection.instance.id,
                modelId: model.id,
              });
            }}
            onResearchChange={(research) => void changeResearch(research)}
            onSend={async (written, opposite) => {
              // `/deck` and its kin open the thread's artifact, or become a
              // plain request, before anything else reads the draft. A bare
              // one empties the composer at once, and its draft comes back
              // when the thread's artifacts cannot be read.
              const holdOrigin = String(view.thread.id);
              const revisionNow = () =>
                props.controller.readDraftRevision?.(holdOrigin) ?? draftEditRevisionRef.current;
              let cleared: number | undefined;
              const step = await artifactStep(written, {
                clear: () => {
                  draftEditRevisionRef.current += 1;
                  props.controller.setPendingDraft("");
                  cleared = revisionNow();
                },
                restore: () => {
                  if (revisionNow() !== cleared) return;
                  draftEditRevisionRef.current += 1;
                  props.controller.setPendingDraft(written);
                },
              });
              if (step.kind === "opened") return true;
              if (step.kind === "refused") {
                setSendNotice(step.message);
                return false;
              }
              const draft = step.text;
              // "Compact first" on a thread whose cache has expired: the
              // message waits in the queue, which the host holds until the
              // compaction ends.
              if (
                !queueFollowUp &&
                (await returnCompaction.beforeSend(
                  messageQueue.available && !messageQueue.busy && !messageQueue.uncertain,
                )) !== "compacting"
              )
                return await submitTurn(draft);
              if (!messageQueue.available || messageQueue.busy || messageQueue.uncertain)
                return false;
              const retireStashRecovery = stashSubmission.current?.();
              const revision = props.controller.draftRevision ?? draftEditRevisionRef.current;
              const origin = String(view.thread.id);
              const claimed = [...pendingAttachmentsRef.current];
              const context = {
                attachmentIds: claimed.map((attachment) => attachment.id),
                previewSelections: [...pendingPreviewRef.current],
                canvasSelections: [...pendingCanvasRef.current],
                extensionReceipts: [...pendingExtensionRef.current],
                threadMentionChips: [...threadMentions.chips],
              };
              pendingAttachmentsRef.current = [];
              deferredAttachmentsRef.current = claimed;
              const releaseClaim = () => {
                const ids = new Set(claimed.map((entry) => String(entry.id)));
                deferredAttachmentsRef.current = deferredAttachmentsRef.current.filter(
                  (entry) => !ids.has(String(entry.id)),
                );
              };
              const restoreClaim = () => {
                releaseClaim();
                recoverClaimedAttachments(
                  claimed,
                  mountedRef.current && activeThreadIdRef.current === origin,
                  view.thread.id,
                  pendingAttachmentsRef,
                  discardAttachmentRef,
                );
              };
              let cancelLinks: CancelStorageLinks;
              try {
                if (props.controller.draftSideChatReturnsInvalid)
                  throw new Error("The saved Side Chat reference is unreadable.");
                const sideChatReturns = props.controller.draftSideChatReturns ?? [];
                const threadMentionIds = withPageThread(await threadMentions.resolveForSend());
                if (!mountedRef.current || activeThreadIdRef.current !== origin) {
                  restoreClaim();
                  return false;
                }
                const resultQuotes = resultQuotePlaces(typedScope, draft);
                if (claimed.length)
                  cancelLinks = await bindStorageFiles(
                    claimed.map((a) => a.file),
                    origin,
                    context.attachmentIds,
                    thread,
                  );
                if (cancelLinks && (!mountedRef.current || activeThreadIdRef.current !== origin)) {
                  restoreClaim();
                  return false;
                }
                const result = await messageQueue.enqueue(
                  {
                    mode: THREAD_ROUTE.text,
                    ...(continuation.policy === "text-only"
                      ? { contextInputPolicy: continuation.policy }
                      : {}),
                    prompt: (draft.includes(LEGACY_RESULT_REFERENCE_MARK)
                      ? await promptWithReadableResultSources(draft)
                      : draft
                    ).trim(),
                    attachmentIds: context.attachmentIds,
                    previewSelections: context.previewSelections,
                    canvasSelections: context.canvasSelections,
                    extensionSelections: context.extensionReceipts.flatMap((receipt) =>
                      receipt.selection === undefined ? [] : [receipt.selection],
                    ),
                    threadMentionIds,
                    ...(sideChatReturns.length === 0 ? {} : { sideChatReturns }),
                    ...typedClaimFor(typedScope, draft),
                  },
                  (messageId) => {
                    rememberSentResultQuotes(typedScope, messageId, draft, resultQuotes);
                    retireStashRecovery?.();
                    releaseClaim();
                    continuation.reset();
                    if (!mountedRef.current || activeThreadIdRef.current !== origin) return;
                    consumeContext({ ...context, threadMentionIds });
                    if (
                      (props.controller.readDraftRevision?.(origin) ??
                        draftEditRevisionRef.current) === revision
                    )
                      props.controller.setPendingDraft("");
                  },
                  restoreClaim,
                  { text: draft, revision },
                  // The choice is for messages sent while a turn runs; one
                  // queued behind a paused or held queue, or behind a turn
                  // parked on a usage limit, keeps its default.
                  turnRunning ? messageTiming(turnSendPreference, opposite === true) : undefined,
                );
                if (result === "accepted") cancelLinks = undefined;
                return result === "accepted";
              } catch (error) {
                restoreClaim();
                if (error instanceof StorageSelectionError) setSendNotice(error.message);
                return false;
              } finally {
                if (cancelLinks) await cancelLinks();
              }
            }}
            pendingCanvasSelections={pendingCanvasSelections}
            pendingAttachments={pendingAttachments}
            attachmentRemovalDisabled={messageQueue.busy || messageQueue.uncertain}
            pendingPreviewSelections={pendingPreviewSelections}
            pendingExtensionSelections={pendingExtensionSelections}
            {...(!queueFollowUp ||
            (messageQueue.available && !messageQueue.uncertain && !messageQueue.busy)
              ? {}
              : {
                  sendDisabledReason: !messageQueue.available
                    ? connectionLost
                      ? "Waiting to reconnect to this computer."
                      : "This computer's message queue is unavailable."
                    : messageQueue.uncertain
                      ? "Check the last queue change before sending another message."
                      : "Waiting for the message queue…",
                })}
            onRemoveExtensionSelection={removeExtensionSelection}
            onRemoveAttachment={(attachmentId) => {
              const attachment = pendingAttachmentsRef.current.find(
                (candidate) => candidate.id === attachmentId,
              );
              if (attachment === undefined) return;
              setAttachmentStatus({ kind: "removing", fileName: attachment.displayName });
              void props.controller
                .discard({ threadId: view.thread.id, attachmentId })
                .then(() => {
                  setPendingAttachments((current) => {
                    const next = current.filter((candidate) => candidate.id !== attachmentId);
                    pendingAttachmentsRef.current = next;
                    return next;
                  });
                  setAttachmentStatus({ kind: "idle" });
                })
                .catch(() => {
                  setAttachmentStatus({
                    kind: "failed",
                    message: `${attachment.displayName} could not be removed. Try again.`,
                  });
                });
            }}
            onResolveExtensionReference={async (draft) => {
              if (isReviewInParallelReference(draft)) {
                const started = await parallelReview.startFromDraft(draft);
                if (started) props.controller.setPendingDraft("");
                return started;
              }
              const resolved = await extensionDraft.resolveReference(draft);
              if (resolved) props.controller.setPendingDraft("");
              return resolved;
            }}
            onRemoveCanvasSelection={
              props.onRemoveCanvasSelection ??
              ((selectionId) =>
                setLocalCanvasSelections((current) =>
                  current.filter((selection) => selection.id !== selectionId),
                ))
            }
            onRemovePreviewSelection={(selectionId) =>
              setPendingPreviewSelections((current) =>
                current.filter((selection) => selection.id !== selectionId),
              )
            }
            {...(activeAttempt === undefined
              ? {}
              : {
                  stopping: stoppingAttemptId !== undefined,
                  onStop: () => {
                    const stopping = String(activeAttempt.id);
                    setStopRequestedFor(stopping);
                    void props.controller
                      .execute({
                        kind: THREAD_COMMAND.text.interruptTurn,
                        threadId: view.thread.id,
                        expectedVersion: view.thread.version,
                        turnId: activeAttempt.turnId,
                        attemptId: activeAttempt.id,
                      })
                      .then((result) => {
                        // No result means the Stop never reached the host, so
                        // nothing is stopping and Stop must stay usable.
                        if (result === undefined)
                          setStopRequestedFor((current) =>
                            current === stopping ? undefined : current,
                          );
                      });
                  },
                  ...(forceStopOffered
                    ? {
                        onForceStop: () => {
                          void props.controller.execute({
                            kind: THREAD_COMMAND.text.forceStopTurn,
                            threadId: view.thread.id,
                            expectedVersion: view.thread.version,
                            turnId: activeAttempt.turnId,
                            attemptId: activeAttempt.id,
                          });
                        },
                      }
                    : {}),
                })}
            // With fewer than two models to route across and no pool on, the
            // control had nothing to choose: Model options opened onto one
            // disabled button, so it is not offered.
            {...(composerPoolModel.kind === "unavailable" &&
            view.thread.multiModelPool === undefined
              ? {}
              : {
                  poolActive: view.thread.multiModelPool !== undefined,
                  poolControl: (
                    <ComposerPoolControl
                      model={composerPoolModel}
                      onApply={async (pool) =>
                        await enqueueThreadCommand(async (previous) => {
                          const result = await props.controller.execute({
                            kind: THREAD_COMMAND.text.selectMultiModelPool,
                            threadId: view.thread.id,
                            expectedVersion: queuedVersion(previous),
                            pool,
                          });
                          return {
                            value: result?.kind === "thread-updated",
                            base: baseFromResult(result),
                          };
                        }).catch(() => false)
                      }
                      pool={view.thread.multiModelPool}
                    />
                  ),
                })}
            // A message already on its way is crossing the boundary: drawn
            // under it, the line still said "your next message".
            {...(pendingHandoff === undefined || !providerState.selectionReady || messageCrossing
              ? {}
              : {
                  pendingHandoff: {
                    entry: pendingHandoff,
                    providerGroups: props.providerGroups ?? [],
                  },
                })}
            provider={{
              options: folderlessStarted
                ? providerState.providerOptions.filter(
                    (option) => option.id === String(view.thread.providerInstanceId),
                  )
                : providerState.providerOptions,
              value: String(view.thread.providerInstanceId),
            }}
            research={{
              backend: researchBackend(props.controller, answering, view, {
                outsideContent,
                sideChat: props.sideChat === true,
                strict: props.strict === true,
              }),
              enabled: view.thread.researchEnabled,
              routing: view.thread.researchRouting,
            }}
            {...(uploadingMessage !== undefined
              ? { sendDisabledReason: uploadingMessage }
              : attachmentStatus.kind === "removing"
                ? { sendDisabledReason: `Removing ${attachmentStatus.fileName}.` }
                : {})}
            {...(harnessOff.reason !== undefined
              ? { providerDisabledReason: harnessOff.reason, sendDisabledStands: true }
              : providerState.selectionReady || harnessOff.standIn !== undefined
                ? {}
                : {
                    providerDisabledReason: providerBeingChecked
                      ? "Checking the selected provider…"
                      : providerState.available.length === 0
                        ? "Set up a provider before sending."
                        : "Choose an available provider and model before sending.",
                    // A check settles by itself, and the pill would come and go as
                    // a thread opens.
                    sendDisabledStands: !providerBeingChecked,
                  })}
            {...(archived
              ? {
                  archived: true,
                  sendDisabledReason: ARCHIVED_THREAD_SEND_REASON,
                  sendDisabledStands: false,
                }
              : {})}
          />
        </section>
      </ThreadConnectionLostContext>
    </ThreadTranscriptScope>
  );
}

function recoverClaimedAttachments(
  attachments: ReadonlyArray<PendingAttachment>,
  mounted: boolean,
  threadId: FolderlessThreadView["thread"]["id"],
  pendingRef: React.MutableRefObject<ReadonlyArray<PendingAttachment>>,
  discardRef: React.MutableRefObject<FolderlessThreadController["discard"]>,
): void {
  if (mounted) {
    // An upload that settled during the failed send already appended itself to
    // the ref; overwriting with only the claimed batch would orphan it from
    // the ledger while its chip stays visible. Merge instead, claimed first,
    // matching the visible chip order the state still holds.
    const claimed = new Set(attachments.map((attachment) => String(attachment.id)));
    pendingRef.current = [
      ...attachments,
      ...pendingRef.current.filter((attachment) => !claimed.has(String(attachment.id))),
    ];
    return;
  }
  for (const attachment of attachments) {
    void discardRef.current({ threadId, attachmentId: attachment.id }).catch(() => undefined);
  }
}

/**
 * Title for a branch. The server owns the branch's scope and provenance; only
 * its human-readable name comes from here, and it stays inside the title bound
 * the contract enforces.
 */
function branchTitle(sourceTitle: string): string {
  const suffix = " (branch)";
  const trimmed = sourceTitle.trim();
  const base = trimmed.length === 0 ? "Thread" : trimmed;
  return `${base.slice(0, 200 - suffix.length)}${suffix}`;
}

/** How long a Stop may take before the person is offered Force stop. */
const FORCE_STOP_AFTER_MS = 10_000;

/**
 * Whether a message sent now meets a running turn: a reply streaming, or one
 * waiting on the person's answer, which the host counts as running too. So
 * the While a turn runs choice applies, and a message that leaves the queue
 * may have gone into that turn. A turn parked on a usage limit runs nothing a
 * message could go into.
 */
function turnTakesMessages(view: FolderlessThreadView): boolean {
  if (latestActiveAttempt(view) !== undefined) return true;
  const tail = view.turns.at(-1)?.attempts.at(-1);
  return tail?.outcome === "waiting" && tail.pendingQuestion !== undefined;
}

function latestActiveAttempt(view: FolderlessThreadView): FolderlessAttempt | undefined {
  for (let turnIndex = view.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
    const turn = view.turns[turnIndex];
    if (turn === undefined) continue;
    const attempts = turn.attempts;
    for (let attemptIndex = attempts.length - 1; attemptIndex >= 0; attemptIndex -= 1) {
      const attempt = attempts[attemptIndex];
      if (attempt === undefined) continue;
      if (attempt.outcome === "queued" || attempt.outcome === "streaming") return attempt;
    }
  }
  return undefined;
}

function providerPresentation(
  snapshot: ProviderRegistrySnapshot | undefined,
  view: FolderlessThreadView,
) {
  const available: Array<{
    readonly instance: ProviderRegistrySnapshot["instances"][number];
    readonly observation: ProviderObservedState;
  }> = [];
  for (const instance of snapshot?.instances ?? []) {
    if (instance.enabled) {
      const observation = snapshot?.observedStates.find(
        (candidate) =>
          candidate.instanceId === instance.id &&
          (candidate.readiness === "ready" || candidate.readiness === "degraded"),
      );
      if (observation !== undefined && reportedProviderRunsThreads(instance, observation)) {
        available.push({ instance, observation });
      }
    }
  }
  const selected = available.find(
    (candidate) => candidate.instance.id === view.thread.providerInstanceId,
  );
  const selectedModel = selected?.observation.models.find(
    (model) => model.id === view.thread.modelId,
  );
  const configuredSelected = snapshot?.instances.find(
    (instance) => instance.id === view.thread.providerInstanceId,
  );
  const providerOptions: ReadonlyArray<FolderlessComposerOption> = available.map(
    ({ instance }) => ({
      id: String(instance.id),
      label: instance.displayName,
    }),
  );
  const modelOptions: ReadonlyArray<FolderlessComposerOption> = (
    selected?.observation.models ?? []
  ).map((model) => ({ id: model.id, label: model.displayName }));
  const modelOptionValues = view.thread.modelOptionValues ?? {};
  const selectedDriverKind = selected?.instance.driverKind ?? configuredSelected?.driverKind;
  const declaredModelOptions: ReadonlyArray<FolderlessComposerModelOption> = (
    selectedModel?.options ?? []
  ).flatMap((option) => {
    if (option.kind !== "selection") return [];
    const selectedValue = selectedModelOptionValue(
      modelOptionValues,
      option.id,
      selectedDriverKind,
    );
    return [
      {
        id: option.id,
        displayName: option.displayName,
        values: option.values,
        ...(selectedValue === undefined ? {} : { value: selectedValue }),
      },
    ];
  });
  return {
    available,
    declaredModelOptions,
    instance: selected?.instance,
    observation: selectedModel === undefined ? undefined : selected?.observation,
    providerLabel:
      selected?.instance.displayName ?? configuredSelected?.displayName ?? "Provider unavailable",
    modelLabel: selectedModel?.displayName ?? `${view.thread.modelId} unavailable`,
    providerOptions:
      selected === undefined
        ? [
            {
              id: String(view.thread.providerInstanceId),
              label: `${configuredSelected?.displayName ?? "Provider"} (unavailable)`,
              disabled: true,
            },
            ...providerOptions,
          ]
        : providerOptions,
    modelOptions:
      selectedModel === undefined
        ? [
            {
              id: view.thread.modelId,
              label: `${view.thread.modelId} (unavailable)`,
              disabled: true,
            },
            ...modelOptions,
          ]
        : modelOptions,
    selectionReady: selected !== undefined && selectedModel !== undefined,
  };
}

const NO_SEARCH_SERVICE =
  "No search service is ready. Add one, or check the data policy, in Settings › Integrations.";
const NO_SEARCH_WITH_MODEL = "Web search is not available with this provider and model.";

/**
 * Whether the host's data policy leaves a web search backend eligible, as it
 * says itself; a host that predates the backend list has only Chat's address.
 */
function webSearchReadyOf({ bootstrap }: FolderlessThreadController): boolean {
  return bootstrap?.webSearchReady ?? bootstrap?.settings.searxngBaseUrl !== undefined;
}

/**
 * The search the thread's next query goes to, by the host's own rules: the
 * route the thread chose, then the rule for a search that Octant Harness offers
 * on Anthropic's and OpenAI's own APIs. The second needs the thread's mark and
 * Strict. Where the window does not hold both (a paired browser, a Zen card and
 * Navigator's panel) the line names the provider's search although Strict may
 * withhold it.
 */
function researchBackend(
  controller: FolderlessThreadController,
  provider: Pick<ReturnType<typeof providerPresentation>, "instance" | "observation"> & {
    readonly modelId: string;
  },
  view: FolderlessThreadView,
  thread: {
    readonly outsideContent: boolean;
    readonly sideChat: boolean;
    readonly strict: boolean;
  },
): FolderlessComposerResearchBackend {
  const { instance, observation, modelId } = provider;
  if (!view.thread.researchEnabled) return { kind: "disabled" };
  // Nothing is known of a model's search before its account has answered.
  if (observation === undefined || observation.readiness === "checking") {
    return { kind: "disabled" };
  }
  // For Foundry, the provider-level appManagedTools stays "unsupported" and
  // tools are gated per-model via verifiedToolModelIds. Use the same
  // effective tool-support check as the server: provider-level "supported"
  // OR the selected model is in verifiedToolModelIds.
  const effectiveAppManagedTools =
    observation.capabilities.appManagedTools === "supported" ||
    (observation.verifiedToolModelIds?.some((id) => String(id) === modelId) ?? false);
  const webSearchReady = webSearchReadyOf(controller);
  // Automatic takes the provider's own search where it has one.
  const decision = resolveResearchBackend({
    researchEnabled: true,
    routing: view.thread.researchRouting,
    webSearchReady,
    appManagedTools: effectiveAppManagedTools ? "supported" : "unsupported",
    nativeResearch: observation.capabilities.nativeWebResearch,
  });
  const origin = instance === undefined ? undefined : providerOwnSearchOrigin(instance);
  if (
    decision.kind === "selected" &&
    decision.backend === "provider-native" &&
    origin !== undefined
  ) {
    // Octant Harness offers this search among its tools, so a model that takes
    // none of them has no search at all.
    if (!effectiveAppManagedTools) return { kind: "unavailable", reason: NO_SEARCH_WITH_MODEL };
    const offered =
      !thread.sideChat &&
      decideHarnessProviderSearch({
        research: true,
        routing: view.thread.researchRouting,
        origin,
        webSearchReady,
        tainted: thread.outsideContent,
        // A text conversation never runs at Full access.
        fullAccess: false,
        strict: thread.strict,
      }) !== undefined;
    if (offered) return decision;
    // Octant's web search stands in, whichever route the thread chose.
    if (webSearchReady) return { kind: "selected", backend: "searxng" };
    return {
      kind: "unavailable",
      reason: thread.sideChat
        ? NO_SEARCH_SERVICE
        : "With Strict on, a thread that has read outside content cannot use the provider's own search. Add a search service in Settings › Integrations.",
    };
  }
  if (decision.kind !== "unavailable") return decision;
  if (decision.reason === "native-research-unsupported") {
    return { kind: "unavailable", reason: "Provider-native research is unsupported." };
  }
  // The provider comes first: a search service cannot help one that cannot use it.
  return {
    kind: "unavailable",
    reason: effectiveAppManagedTools ? NO_SEARCH_SERVICE : NO_SEARCH_WITH_MODEL,
  };
}

/** The person's own prompts in a text thread, newest first: none that anyone else sent. */
function folderlessPromptsNewestFirst(
  view: FolderlessThreadView,
  senderOf: FolderlessTurnSender,
): ReadonlyArray<SentPrompt> {
  const bodies = new Map(
    view.contents.flatMap((content) =>
      content.role === "user" ? [[String(content.contentId), content.body] as const] : [],
    ),
  );
  return sentPromptsNewestFirst(activeFolderlessTurns(view.turns), (turn) => {
    const body = bodies.get(String(turn.userMessageRef.contentId));
    return body === undefined ||
      turn.delivery !== undefined ||
      senderOf(view.thread, turn, body) !== undefined
      ? undefined
      : { id: String(turn.submissionId ?? turn.id), text: body };
  });
}
