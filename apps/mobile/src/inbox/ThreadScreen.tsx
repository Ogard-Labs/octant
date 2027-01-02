import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { type ThreadRoute, THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import {
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Text } from "../ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../ui/Icon";
import {
  clearMobileProjectGenerationChoice,
  fetchMobileProjectSummary,
  listMobilePullRequests,
  loadMobileThreadTurnMetrics,
  mobileAttachmentOffer,
  mobileModeAttachmentOffer,
  mobileThreadLevel,
  mobileThreadHasDoneMark,
  queueMobileMessage,
  readMobileNextMessages,
  readMobileThreadExternalContent,
  revokeMobileTerminalBrowserGrant,
  setMobileThreadRest,
  setMobileThreadRestartContinuation,
  setMobileUsageResume,
  stopMobileCheckoutTurn,
  stopMobileFolderTurn,
  type MobileAttachmentSource,
  type MobileInboxRow,
  type MobileMentionFileScope,
  type RemoteSessionStanding,
  type ThreadExternalContentState,
  stopMobileLiveTasks,
  steerMobileSubagent,
  stopMobileSubagent,
  createMobileArchivedWorktreesClient,
  createMobileCodeOperationApprovalClient,
} from "@octant/client-runtime";
import {
  CanvasWorkspaceScope,
  type ProjectSummary,
  type SideChatDraftReturnReference,
} from "@octant/contracts";
import { Option, Schema } from "effect";
import type { CleanedUpWorktree } from "@octant/contracts/cleaned-up-worktrees";
import { ScreenHeader, type ScreenHeaderAction } from "../navigation/ScreenHeader";
import { FootGround, type FootSize } from "../navigation/pageScenery";
import { StageHeaderBar, UnderBarFade, type StageBarControls } from "../navigation/StageHeaderBar";
import { useOptionalAppearance } from "../appearance/AppearanceContext";
import { messageTiming } from "@octant/client-runtime/thread-queue-rules";
import { STEERING_COPY } from "./thread/steeringCopy";
import { queueSummaryWords, turnSend } from "./thread/turnSend";
import {
  inspectorColumnWidth,
  showsInspectorColumn,
  STAGE_BAR_HEIGHT,
  STAGE_COLUMN_WIDTH,
} from "../navigation/columns";
import { useThreadKeyboardShortcuts } from "../navigation/keyboardShortcuts";
import type { MobilePullRequestRouteParams } from "../navigation/routes";
import { BottomSheet } from "../ui/BottomSheet";
import { IconButton } from "../ui/IconButton";
import type { ContinuationMessage, ContinuationLine } from "@octant/contracts/continue-on-desktop";
import { WorkspaceContinuityRows } from "./WorkspaceContinuity";
import { confirmDesktopOffer, desktopOfferSent } from "./desktopOffer";
import {
  phoneWorkspace,
  requestDesktopContinuation,
} from "@octant/client-runtime/continue-on-desktop";
import { useConnectionStatus } from "@octant/client-runtime/use-connection-status";
import type { MessageThread } from "@octant/client-runtime/message-sender-words";
import { accessLevelName, parkedStopReleased, presentStaleHostSecurity } from "@octant/domain";
import type { RemoteThreadSurfaceKind } from "@octant/client-runtime";
import { MemoryProposalCard, RoutineProposalCard } from "../surfaces/AgentProposalCards";
import { AndroidEmulatorSurfacePanel } from "../surfaces/AndroidEmulatorSurfacePanel";
import { BrowserSurfacePanel } from "../surfaces/BrowserSurfacePanel";
import type { RemoteTarget } from "../surfaces/useRemoteTarget";
import { DesktopSurfacePanel } from "../surfaces/DesktopSurfacePanel";
import { InlineThreadPlan, useMobileThreadPlan } from "../surfaces/InlineThreadPlan";
import { SimulatorSurfacePanel } from "../surfaces/SimulatorSurfacePanel";
import { useMobileDesktopDestination } from "../surfaces/useMobileDesktopDestination";
import { useCloudMachineWake } from "../hosts/useCloudMachineWake";
import { ChoicePill } from "../ui/ChoicePill";
import {
  confirmAndroidOnPhone,
  confirmCodeOperationOnPhone,
  confirmOnPhone,
} from "../surfaces/confirmOnPhone";
import { openCachedNativePreview } from "../surfaces/presentFilePreview";
import { useCitedFiles } from "../surfaces/useCitedFiles";
import { ImagePreviewModal } from "../ui/ImagePreviewModal";
import type { StartedFollowUpThread } from "../surfaces/NativeHarnessFollowUps";
import {
  NativeHarnessSessionPanel,
  type HarnessRecoveryNotice,
} from "../surfaces/NativeHarnessSessionPanel";
import { NativeSessionBanner } from "../surfaces/NativeSessionBanner";
import { OutsideContentReviewSheet } from "../surfaces/OutsideContentReviewSheet";
import { ThreadWaitsBar } from "../surfaces/ThreadWaitsBar";
import { BrowserApprovalCard } from "../surfaces/BrowserApprovalCard";
import { CodeApprovalCards } from "../surfaces/CodeApprovalCards";
import { ExtensionToolApprovalCard } from "../surfaces/ExtensionToolApprovalCard";
import { ThreadSecretCards } from "../surfaces/ThreadSecretCard";
import { CommandCredentialCards, CredentialRequestCards } from "../surfaces/CredentialRequestCards";
import { ServiceOfferCard } from "../surfaces/ServiceOfferCard";
import { ThreadMoveRequestCards } from "../surfaces/ThreadMoveRequestCards";
import { ThreadImageArtifacts } from "../surfaces/ThreadImageArtifacts";
import { ThreadVideoClips } from "../surfaces/ThreadVideoClips";
import { PendingQuestionCards } from "../surfaces/PendingQuestionCards";
import { WorkRequestCards } from "../surfaces/WorkRequestCards";
import {
  conversationComposerAccess,
  listMobileThreadSurfaces,
} from "../surfaces/threadSurfacePresentation";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES, mobileThreadHint } from "../copy";
import { PullRequestReviewPanel } from "../review/PullRequestReviewPanel";
import { CoordinatorProposalsPanel } from "../review/CoordinatorProposalsPanel";
import { CoordinatorWorkerAsksBar } from "../review/CoordinatorWorkerAsksBar";
import { CoordinatorPlaybooksSheet, PlaybookAskCards } from "../review/CoordinatorPlaybooksSheet";
import { useCoordinatorPlaybooks } from "../review/useCoordinatorPlaybooks";
import { ThreadRoutinesPanel } from "../review/ThreadRoutinesPanel";
import { GOAL_COPY } from "../goal/goalCopy";
import { goalRowDetail } from "../goal/goalReading";
import { ThreadGoalLine } from "../goal/ThreadGoalLine";
import { ThreadGoalSheet } from "../goal/ThreadGoalSheet";
import { useThreadGoal } from "../goal/useThreadGoal";
import { SIDE_CHAT_COPY } from "../sideChat/sideChatCopy";
import { forkSourceRow } from "./thread/forkSource";
import { sideChatSourceRow } from "../sideChat/sideChatRow";
import { useSideChatEntry, useSideChatReturn } from "../sideChat/useSideChat";
import { OpenBesideContext } from "./openBeside";
import { messageIdentity } from "./threadDrafts";
import { useDraftAttachments } from "./useDraftAttachments";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { chosenReasoningLabel, selectableModelSettings } from "./modelSettings";
import { usePlacementHostModels } from "../session/usePlacementHostModels";
import { mobileSpacing } from "../theme/tokens";
import { hasActiveGroundPicture, radii, typography, useTheme } from "../../design-system";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { useKeepScreenOn } from "../ui/keepScreenOn";
import { useReduceMotion } from "../ui/useReduceMotion";
import { useWhileHere } from "../ui/useWhileHere";
import { KeyboardRoom } from "../ui/KeyboardRoom";
import { AttachSourceSheet } from "../ui/AttachSourceSheet";
import { pruneFileMentionPaths, recordFileMentionPath } from "../ui/fileMentions";
import { providerMeta } from "../ui/transcriptHandoffPresentation";
import { FloatingComposer } from "../ui/FloatingComposer";
import { usageLimitWait } from "../ui/turnTime";
import { SubagentsPill, SubagentsSheet } from "../agents/SubagentsSheet";
import { useThreadSubagents } from "../agents/useThreadSubagents";
import type { MobileDesignFocus, MobileDiffFocus } from "../navigation/routes";
import type { MobileThreadPaneId } from "../panes/threadPanesPresentation";
import { ThreadPanesContent, ThreadPanesSheet, type ThreadTool } from "../panes/ThreadPanesSheet";
import { createThreadPanePaths, listMobileThreadTools } from "../panes/threadPanesPresentation";
import { usePublishThreadSearch } from "../panes/threadSearchActions";
import { CanvasLibrarySheet } from "../canvas/CanvasLibrarySheet";
import { ThreadInlineCanvases, ThreadCanvasSlot } from "../canvas/ThreadInlineCanvases";
import { CanvasHtmlImportSheet } from "../surfaces/CanvasHtmlImportSheet";
import { ProjectActionsSheet } from "../surfaces/ProjectActionsSheet";
import { ProjectPageSheet, ProjectTerminalSheet } from "../surfaces/ProjectToolSheets";
import { PromoteScratchProjectSheet } from "./PromoteScratchProjectSheet";
import { ModelPickerSheet, type ModelSearch } from "../ui/ModelPickerSheet";
import { RewindSheet } from "../ui/RewindSheet";
import { modelOptionForThread } from "./thread/pendingAttachments";
import { ComposerAttachments } from "./thread/ComposerAttachments";
import { MobileVoiceCallBar } from "../voice/MobileVoiceCallBar";
import { ReadAloudStage } from "../voice/ReadAloudStage";
import { mockReadAloud } from "../dev/mobileMockReadAloud";
import { useMobileReadAloud } from "../voice/useMobileReadAloud";
import { useMobileVoiceCall } from "../voice/useMobileVoiceCall";
import { useVoiceDictation } from "../voice/useVoiceDictation";
import { appendTranscript } from "../voice/voiceDictation";
import { isCheckoutTurnUnderWay } from "./thread/checkoutConversationPage";
import { folderlessTranscriptMessages } from "./thread/folderlessTranscriptMessages";
import { DefaultLevelsPanel } from "./thread/DefaultLevelsPanel";
import { createSelectedThreadGuard } from "./thread/selectedThreadGuard";
import { ThreadLevelPanel } from "./thread/ThreadLevelPanel";
import { MobileProjectHookResults } from "./thread/ProjectHookResults";
import { useThreadTranscriptRows } from "./thread/ThreadTranscript";
import { ThreadTranscriptList, type SenderThreads } from "./thread/senderThreads";
import { useThreadLinks } from "../ui/threadLinks";
import { useKeptThreadPage } from "./thread/useKeptThreadPage";
import { relativeTimeLabel } from "../hosts/accessActivityPresentation";
import { hostHealthIsStale } from "../pulls/pullRequestPresentation";
import { JumpToLatest, TranscriptFootFade } from "./thread/JumpToLatest";
import type { AnswerFocus } from "../surfaces/AskSlot";
import { WaitingAsks } from "../surfaces/WaitingAsks";
import { readingKey } from "./thread/readingPositions";
import { useFindInThread } from "./thread/FindInThread";
import { useThreadReading } from "./thread/useThreadReading";
import { CATCH_UP_HEIGHT, ThreadCatchUp } from "./thread/ThreadCatchUp";
import { ConnectorAppStage, ConnectorAppViewport } from "./thread/ConnectorAppStage";
import type { TranscriptListRef } from "./thread/transcriptListShape";
import { ResumeBar, type ThreadNotice } from "./thread/ResumeBar";
import { threadConnectionNotice, useFirstConnection } from "./thread/threadConnectionNotice";
import {
  turnEnding,
  useNoticeAnnouncement,
  useTurnAnnouncements,
} from "./thread/useTurnAnnouncements";
import { workingPill } from "./thread/workingPillState";
import { ThreadReplyDetailChoice } from "./ReplyDetailChoice";
import { useThreadReplyDetail } from "./thread/useThreadReplyDetail";
import type { ThreadHookInput, ThreadTarget, ThreadUi } from "./thread/threadTypes";
import { ThreadViewsContext } from "./useThreadViews";
import { useMobileThreads } from "./MobileThreadsContext";
import { nextThreadNeedingYou } from "./inboxFilters";
import {
  NEXT_THREAD_ACTION,
  NextThreadBar,
  NextThreadButton,
  DecisionReviewHint,
  DecisionReviewBar,
  type DecisionReviewControl,
  useJustAnswered,
} from "./NextThreadBar";
import { useOutbox } from "../outbox/OutboxContext";
import { WaitingMessages } from "../outbox/WaitingMessages";
import { filesToWait, takeFilesBack } from "../outbox/composerFiles";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";
import { QueuedMessages } from "./thread/QueuedMessages";
import { threadQueueActions } from "./thread/queuedMessageRows";
import {
  settledThreadNoticeText,
  threadPullRequestMarks,
  threadPullRequestStatus,
} from "./threadRowState";
import { isLiveFolderTurn, turnSubagents } from "./thread/turnActivity";
import { folderTurnUnderWay } from "./thread/folderTurnRun";
import { runMutation } from "./thread/runMutation";
import { orSilent } from "./thread/silence";
import { useTurnControl } from "./thread/useTurnControl";
import { useFolderlessThread } from "./thread/useFolderlessThread";
import { useCheckoutThread } from "./thread/useCheckoutThread";
import { useThreadModelPicker } from "./thread/useThreadModelPicker";
import { useThreadSheet } from "./thread/ThreadSheetProvider";
import { useThreadTurnActions } from "./thread/useThreadTurnActions";
import { useFolderThread } from "./thread/useFolderThread";
import { composerTextReplaced, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { useMobileShare } from "../share/ShareContext";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { TaskFollowSheet } from "./TaskFollowSheet";
import { useForegroundThread } from "../notifications/useForegroundThread";
import { threadEntryFocus } from "../notifications/threadEntryFocus";
import type { AutomationTarget } from "../automations/automationsPresentation";
import { combineComposerWithSharedText } from "../share/shareDestinations";
import {
  INITIAL_LIVE_REFRESH_PACE,
  RECONNECTING_LIVE_REFRESH_PACE,
  MOBILE_FOLDERLESS_IDLE_REFRESH_MAX_DELAY_MS,
  enteredMobileForeground,
  nextLiveRefreshPace,
  nextTranscriptReadPace,
  type LiveRefreshOutcome,
  type TranscriptReadPace,
} from "./threadRefreshPolicy";
import { useRemoteSessionStanding } from "./useRemoteSessionStanding";
import { useThreadMoveAndShare } from "../threadMove/useThreadMoveAndShare";
import { MOVE_COPY } from "../threadMove/moveCopy";
import { readThreadMovePrompt } from "@octant/domain/thread-move-prompt";
import { pollWhileActive } from "../runtime/pollWhileActive";
import { nativeAppActivity, usePolledResource } from "../runtime/usePolledResource";
import { ScreenBody } from "../navigation/ScreenBody";
import { SkeletonRows } from "../ui/SkeletonRows";
import { ThreadWorkShelf } from "../ui/ThreadWorkShelf";
import { spokenLocale, t, tShared } from "../language/translate";

// One function for a page whose turns offer nothing, so a keystroke does not
// give the transcript a new one and rebuild every row.
const NO_TURN_ACTIONS: ReturnType<typeof useThreadTurnActions>["actionsFor"] = () => [];
const MIN_TARGET = Platform.OS === "android" ? 48 : 44;
const OUTPUT_LIMIT_CONTINUE_DRAFT = t("Continue from where you left off.");

/** Allows a surrounding split host to render the thread's inspector in its own column. */
export interface ThreadInspectorHost {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly setContent: (node: ReactNode | null) => void;
}

export interface ThreadScreenProps {
  readonly decisionReview?: DecisionReviewControl | undefined;
  readonly selected: MobileInboxRow | undefined;
  /** Opens the thread a fork made. */
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** Opens the thread's Side Chat where a second thread has no room beside it; `onOpenThread` otherwise. */
  readonly onOpenSideChat?: ((row: MobileInboxRow) => void) | undefined;
  /** Opens the thread's linked pull request on the same PR page as the PRs tab. */
  readonly onOpenPullRequest?: ((params: MobilePullRequestRouteParams) => void) | undefined;
  /** Opens the page of an automation this thread set up. */
  readonly onOpenAutomation?: ((target: AutomationTarget) => void) | undefined;
  /** A turn a message search matched; the thread opens scrolled to it. */
  readonly focusTurnId?: string | undefined;
  readonly focusVisualId?: string | undefined;
  readonly focusMessage?: ContinuationMessage | undefined;
  readonly focusDiff?: MobileDiffFocus | undefined;
  /** A design sent from the computer; its Canvas opens once, read under this pairing. */
  readonly focusDesign?: MobileDesignFocus | undefined;
  /** Incremented on each tap in a column so tapping the same hit or row again still scrolls. */
  readonly focusNonce?: number | undefined;
  /** When inside a wide split host, thread panes render in its inspector column. */
  readonly inspectorHost?: ThreadInspectorHost | undefined;
  /** When at the root of the iPad/tablet workbench stage, draws the quiet stage header bar. */
  readonly stageBar?: StageBarControls | undefined;
  /**
   * False while a page pushed over the thread (Settings, a pull request) keeps
   * it mounted but out of sight. Defaults to true.
   */
  readonly onScreen?: boolean | undefined;
}

export function ThreadScreen(props: ThreadScreenProps) {
  const { colors, increasedContrast } = useTheme();
  const appearance = useOptionalAppearance();
  const { environment, transportForHost, hosts, health, hub, fullAccessWarnings, resumeHost } =
    useMobileSession();
  const offlineDemo = environment.kind === "mock" && environment.offlineDemo;
  const selected = props.selected;
  const hostId = selected?.hostId;
  const settledNotice =
    selected === undefined ? undefined : settledThreadNoticeText(selected, new Date());
  const transport = useMemo(
    () => (hostId === undefined ? undefined : transportForHost(hostId)),
    [hostId, transportForHost],
  );
  const hostHealth =
    hostId === undefined
      ? "idle"
      : (health.find((entry) => entry.hostId === hostId)?.kind ?? "idle");
  const selectedHost = hosts.find((host) => host.hostId === hostId);
  const hostLabel = selectedHost?.label;
  const selectedOrigin = selectedHost?.origin;
  const supervisor = useMemo(
    () => (selectedOrigin === undefined ? undefined : hub.supervisorForOrigin(selectedOrigin)),
    [hub, selectedOrigin],
  );
  const connectionStatus = useConnectionStatus(supervisor);
  const firstConnection = useFirstConnection({
    health: hostHealth,
    attempts: connectionStatus.attempts,
  });
  const reduceMotion = useReduceMotion();
  const hostGate = useMemo(() => presentStaleHostSecurity(hostHealth), [hostHealth]);
  const models = usePlacementHostModels(transport);
  // The page already ends above the bar, which the keyboard covers, so the
  // composer rises and the transcript makes room by the rest of it.
  const insets = useSafeAreaInsets();
  const {
    drafts,
    composerInserts,
    readingPositions,
    modelPreferences,
    currentLists,
    isScratchProject,
    keptPages,
    recentViews,
    lastStanding: standingKept,
    noteStanding,
    noteToolsOff,
    knownToolsOff,
    projectFor,
    projectName,
    refresh: refreshThreads,
    rows: allThreadRows,
  } = useMobileThreads();
  const draftKey =
    // With the computer's own key: another under its id starts from nothing.
    selected === undefined
      ? ""
      : `${selectedHost?.hostKeyFingerprint ?? ""}:${selected.hostId}:${selected.mode}:${selected.threadId}`;
  const [prompt, setPrompt] = useState(() => drafts.read(draftKey));
  const [harnessQuestionIds, setHarnessQuestionIds] = useState<ReadonlyArray<string>>([]);
  const [harnessRecovery, setHarnessRecovery] = useState<HarnessRecoveryNotice>();
  const [harnessRetry, setHarnessRetry] = useState<string | undefined>();
  const [selectedFileMentions, setSelectedFileMentions] = useState<ReadonlyArray<string>>(() =>
    pruneFileMentionPaths(drafts.read(draftKey), drafts.readFileMentions(draftKey)),
  );
  const fileMentionPaths = useMemo(
    () => pruneFileMentionPaths(prompt, selectedFileMentions),
    [prompt, selectedFileMentions],
  );
  useEffect(() => {
    if (fileMentionPaths !== selectedFileMentions) setSelectedFileMentions(fileMentionPaths);
  }, [fileMentionPaths, selectedFileMentions]);
  const { handoffVersion, takeThreadHandoff, completeStagedShare, releaseStagedShare } =
    useMobileShare();
  const activeShareIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    return () => {
      const unsentShareId = activeShareIdRef.current;
      if (unsentShareId !== undefined) {
        activeShareIdRef.current = undefined;
        releaseStagedShare(unsentShareId);
      }
    };
  }, [draftKey, releaseStagedShare]);
  // A send can land after this screen is gone, on the draft or on a later screen
  // of the same thread, so the words are cleared by what was sent.
  const followSend = useRef(false);
  const sentPrompt = (next: string, queued = false) => {
    if (next === "") {
      // A sent message stands at the end of the transcript, so the reader goes
      // there; a queued one stands over the composer, already in sight.
      if (!queued) followSend.current = true;
      drafts.sent(draftKey, prompt);
      setSelectedFileMentions([]);
      const completedShareId = activeShareIdRef.current;
      if (completedShareId !== undefined) {
        activeShareIdRef.current = undefined;
        completeStagedShare(completedShareId);
      }
    } else {
      setPrompt(next);
    }
  };
  useEffect(
    () =>
      drafts.onSent((thread, text) => {
        if (thread === draftKey) {
          setPrompt((current) => {
            if (current === text) {
              setSelectedFileMentions([]);
              return "";
            }
            return current;
          });
        }
      }),
    [draftKey, drafts],
  );
  // The kept drafts are read after the app starts, which a thread opened from a
  // notification can beat: the words arrive later, and only into an empty composer.
  const promptNow = useRef(prompt);
  promptNow.current = prompt;
  useEffect(
    () =>
      drafts.onChange(() => {
        const kept = drafts.read(draftKey);
        if (kept === "" || promptNow.current !== "") return;
        promptNow.current = kept;
        setPrompt(kept);
        setSelectedFileMentions(pruneFileMentionPaths(kept, drafts.readFileMentions(draftKey)));
      }),
    [draftKey, drafts],
  );
  // A Side Chat beside this thread, or over it, puts a reply into its draft.
  useEffect(
    () =>
      drafts.onPutIn((thread, text) => {
        if (thread !== draftKey) return;
        promptNow.current = text;
        setPrompt(text);
      }),
    [draftKey, drafts],
  );
  const heldSideChatReturns = useSyncExternalStore(
    drafts.onChange,
    () => drafts.readSideChatReturns(draftKey),
    () => drafts.readSideChatReturns(draftKey),
  );
  const sideChatReturns = heldSideChatReturns.length === 0 ? undefined : heldSideChatReturns;
  useEffect(() => drafts.keep(draftKey, prompt), [draftKey, drafts, prompt]);
  useEffect(
    () => drafts.keepFileMentions(draftKey, fileMentionPaths),
    [draftKey, drafts, fileMentionPaths],
  );
  const [actionError, setActionError] = useState<string | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  // Acting again, or dismissing the strip, takes back whatever it said.
  const setError = useCallback((message: string | undefined) => {
    setActionError(message);
    setLoadError(undefined);
  }, []);
  const error = actionError ?? loadError;
  // A send or another change in flight, apart from reading the thread and from
  // a file on its way: only the first may say "Working" and hold the draft.
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [keepingFiles, setKeepingFiles] = useState(false);
  const [folderlessModelOpen, setFolderlessModelOpen] = useState(false);
  const modelSearch = useRef<ModelSearch | undefined>(undefined);
  const [attachOpen, setAttachOpen] = useState(false);
  const openInsertRef = useRef<(() => void) | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  // A beside thread shares the stage side-by-side with the main thread, so it
  // does not have room for an inline inspector column and uses the sheet instead.
  const usesInspectorColumn =
    showsInspectorColumn(windowWidth) && props.stageBar?.onCloseBeside === undefined;
  const [reviewFocus, setReviewFocus] = useState<MobileDiffFocus>();
  const [localPanesOpen, setLocalPanesOpen] = useState(false);
  const inspectorHost = props.inspectorHost;
  const panesOpen = inspectorHost !== undefined ? inspectorHost.open : localPanesOpen;
  const setPanesOpen = useCallback(
    (next: boolean) => {
      if (!next) setReviewFocus(undefined);
      setLocalPanesOpen(next);
      inspectorHost?.setOpen(next);
    },
    [inspectorHost],
  );
  // Keep open state aligned when resizing across the inspector width threshold.
  useEffect(() => {
    if (inspectorHost !== undefined && localPanesOpen && !inspectorHost.open) {
      inspectorHost.setOpen(true);
    }
  }, [inspectorHost, localPanesOpen]);
  const [initialPane, setInitialPane] = useState<MobileThreadPaneId | undefined>();
  const [activePane, setActivePane] = useState<MobileThreadPaneId | undefined>();
  const openPanes = useCallback(
    (pane: MobileThreadPaneId | undefined) => {
      setInitialPane(pane);
      if (pane !== undefined) setActivePane(pane);
      setPanesOpen(true);
    },
    [setPanesOpen],
  );
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const [detailsProjectSummary, setDetailsProjectSummary] = useState<ProjectSummary | undefined>();
  const [generationChoiceBusy, setGenerationChoiceBusy] = useState<"image" | "video" | undefined>();
  // The composer's chip names the mode the next turn runs under and opens
  // only that: it opened the whole of Thread details, where the modes stood
  // under the panes and above the routines.
  const [levelOpen, setLevelOpen] = useState(false);
  const listRef = useRef<TranscriptListRef>(null);
  const [surface, setSurface] = useState<RemoteThreadSurfaceKind>("conversation");
  // The surfaces on offer come from the shared remote matrix, so a host that
  // would refuse one never has it shown here.
  const outbox = useOutbox();
  const whileHere = useWhileHere();
  const noteAnswered = useCallback(
    (answered: RemoteSessionStanding) => {
      if (hostId !== undefined) noteStanding(hostId, answered);
    },
    [hostId, noteStanding],
  );
  const standing = useRemoteSessionStanding(transport, offlineDemo, 0, noteAnswered);
  const sheetSession = standing.checking
    ? undefined
    : JSON.stringify([
        selectedHost?.keyId,
        selectedHost?.credentialGeneration,
        standing.actsAsHostPerson,
        standing.accessLevel,
      ]);
  const watchingOnly = standing.accessLevel === "read-only";
  // A phone its person paired at Full or at Approve and steer confirms its
  // own Simulator actions here, where a window would confirm natively.
  const confirmsOwnActions =
    standing.actsAsHostPerson || standing.accessLevel === "approve-and-steer";
  const confirmSimulatorAction = useMemo(
    () =>
      transport === undefined || !confirmsOwnActions
        ? undefined
        : confirmOnPhone(createMobileCodeOperationApprovalClient(transport), Alert.alert),
    [confirmsOwnActions, transport],
  );
  const confirmAndroidAction = useMemo(
    () =>
      transport === undefined || !confirmsOwnActions
        ? undefined
        : confirmAndroidOnPhone(createMobileCodeOperationApprovalClient(transport), Alert.alert),
    [confirmsOwnActions, transport],
  );
  const confirmCodeOperation = useMemo(
    () =>
      transport === undefined || !confirmsOwnActions
        ? undefined
        : confirmCodeOperationOnPhone(
            createMobileCodeOperationApprovalClient(transport),
            Alert.alert,
          ),
    [confirmsOwnActions, transport],
  );
  const [cleanedUpWorktree, setCleanedUpWorktree] = useState<CleanedUpWorktree | undefined>();
  const [restoringWorktree, setRestoringWorktree] = useState(false);
  const [worktreeRestoreNotice, setWorktreeRestoreNotice] = useState<string | undefined>();
  useEffect(() => {
    setCleanedUpWorktree(undefined);
    setRestoringWorktree(false);
    setWorktreeRestoreNotice(undefined);
    if (
      offlineDemo ||
      transport === undefined ||
      selected?.mode !== THREAD_ROUTE.checkout ||
      !standing.actsAsHostPerson
    ) {
      return;
    }
    const controller = new AbortController();
    const targetThreadId = selected.threadId;
    void createMobileArchivedWorktreesClient(transport)
      .listCleanedUp(controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setCleanedUpWorktree(items.find((entry) => String(entry.threadId) === targetThreadId));
      })
      .catch(() => {
        if (!controller.signal.aborted) setCleanedUpWorktree(undefined);
      });
    return () => controller.abort();
  }, [offlineDemo, selected?.mode, selected?.threadId, standing.actsAsHostPerson, transport]);
  const surfaces = useMemo(
    () =>
      listMobileThreadSurfaces({
        mode: selected?.mode ?? THREAD_ROUTE.text,
        session: standing,
      }),
    [selected?.mode, standing.accessLevel, standing.actsAsHostPerson],
  );
  const activeSurface = surfaces.some((entry) => entry.id === surface) ? surface : "conversation";
  const [reportedTarget, setReportedTarget] = useState<RemoteTarget>();
  const remoteTarget = reportedTarget?.surface === activeSurface ? reportedTarget : undefined;
  // A view can shrink to a small card over the conversation, so the person can
  // read the reply and watch the page at once; a view always opens full size.
  const [viewFloating, setViewFloating] = useState(false);
  const openSurface = (next: RemoteThreadSurfaceKind) => {
    setViewFloating(false);
    setSurface(next);
  };
  const browserReach = surfaces.find((entry) => entry.id === "browser")?.reach ?? "unavailable";
  const desktopReach = surfaces.find((entry) => entry.id === "desktop")?.reach ?? "unavailable";
  // While a finger is on the Simulator's screen the list holds still, so a
  // swipe reaches the device instead of scrolling the view away.
  const [touchingSimulator, setTouchingSimulator] = useState(false);

  const mode = selected?.mode;
  const threadId = selected?.threadId;
  // Reads and the pages they can join belong to this pairing. Another
  // pairing may use exactly the same host and thread ids.
  const identity = selected && selectedHost ? readingKey(selectedHost, selected) : undefined;
  const guardRef = useRef(createSelectedThreadGuard());
  const guard = guardRef.current;
  guard.select(identity);
  const waitingForLive = useRef(false);
  const [reopenRefused, setReopenRefused] = useState(false);
  const ui = useMemo<ThreadUi>(
    () => ({
      setBusy,
      setLoading,
      setUploading,
      setError,
      setLoadError: (message) => {
        setLoadError(message);
        // The computer answers for the thread after all.
        if (message === undefined) setReopenRefused(false);
      },
      onReadRefused: (message) => {
        if (!waitingForLive.current || !hostId || !mode || !threadId) return;
        recentViews?.forgetThread(hostId, mode, threadId);
        setReopenRefused(true);
        setLoadError(message);
      },
    }),
    [hostId, mode, recentViews, setError, threadId],
  );
  const targetFor = (wanted: ThreadTarget["mode"]) =>
    identity === undefined || hostId === undefined || threadId === undefined || mode !== wanted
      ? undefined
      : { identity, hostId, threadId, mode };
  const typedScope = hostId === undefined ? "thread:none" : `thread:${hostId}:${threadId}`;
  const unreachable = transport === undefined || hostHealthIsStale(selected?.hostId ?? "", health);
  const shared = (target: ThreadTarget | undefined): ThreadHookInput => ({
    transport,
    target,
    guard,
    ui,
    gate: hostGate,
    filesWait: unreachable && !offlineDemo && hostHealth !== "unauthorized",
    recent:
      !offlineDemo && !reopenRefused && selectedHost && recentViews
        ? { pairing: selectedHost, views: recentViews, unreachable }
        : undefined,
    prompt,
    ...(fileMentionPaths.length === 0 ? {} : { fileMentionPaths }),
    ...(sideChatReturns === undefined ? {} : { sideChatReturns }),
    typedScope,
    setPrompt: sentPrompt,
    shown: props.onScreen !== false,
  });

  const currentRow =
    selected === undefined
      ? undefined
      : allThreadRows.find(
          (row) =>
            row.hostId === selected.hostId &&
            row.mode === selected.mode &&
            row.threadId === selected.threadId,
        );
  const listedToolsOff =
    mode === THREAD_ROUTE.text &&
    selected !== undefined &&
    (selected.toolsOff === true ||
      currentRow?.toolsOff === true ||
      knownToolsOff?.(selected.hostId, selected.threadId) === true);
  const textState = useFolderlessThread({
    ...shared(targetFor(THREAD_ROUTE.text)),
    toolsOff: listedToolsOff,
    modelOptions: models.options,
    modelSession: hostGate.allowProductMutations ? sheetSession : undefined,
    ...(props.focusTurnId === undefined ? {} : { focusTurnId: props.focusTurnId }),
  });
  const folderState = useFolderThread(shared(targetFor(THREAD_ROUTE.folder)), props.focusTurnId);
  const checkoutState = useCheckoutThread(
    shared(targetFor(THREAD_ROUTE.checkout)),
    props.focusTurnId,
    props.focusNonce,
  );
  const fromMemory = textState.fromMemory || folderState.fromMemory || checkoutState.fromMemory;
  const awaitingLiveRead = fromMemory || reopenRefused;
  const staleGate = awaitingLiveRead ? { ...hostGate, allowProductMutations: false } : hostGate;
  // Saved while read, and drawn from the saved page while the computer is out of reach.
  const livePage = useMemo(() => {
    if (selected === undefined || fromMemory) return undefined;
    if (selected.mode === THREAD_ROUTE.text)
      return textState.view === undefined
        ? undefined
        : ({ mode: THREAD_ROUTE.text, view: textState.view } as const);
    if (selected.mode === THREAD_ROUTE.folder)
      return folderState.turns === undefined
        ? undefined
        : ({ mode: THREAD_ROUTE.folder, turns: folderState.turns } as const);
    return checkoutState.conversation === undefined
      ? undefined
      : ({ mode: THREAD_ROUTE.checkout, conversation: checkoutState.conversation } as const);
  }, [textState.view, checkoutState.conversation, fromMemory, selected, folderState.turns]);
  const saved = useKeptThreadPage({
    selected,
    keptPages: offlineDemo ? undefined : keptPages,
    live: livePage,
    unreachable,
  });
  const lastStanding = hostId === undefined ? undefined : standingKept(hostId);
  const shownFolderlessThread =
    saved.shown?.mode === THREAD_ROUTE.text ? saved.shown.view : textState.view;
  const confirmedToolsOff =
    mode === THREAD_ROUTE.text && shownFolderlessThread?.thread.toolsOff === true;
  useEffect(() => {
    if (
      confirmedToolsOff &&
      hostId !== undefined &&
      threadId !== undefined &&
      hostHealth !== "unauthorized"
    )
      noteToolsOff(hostId, threadId);
  }, [confirmedToolsOff, hostHealth, hostId, noteToolsOff, threadId]);
  const toolsOff = listedToolsOff || confirmedToolsOff;
  // A search hit or older list can lack the flag. Wait for the thread itself,
  // including a saved page, before offering a composer or accepting a share.
  const checkingFolderlessThread =
    mode === THREAD_ROUTE.text &&
    !toolsOff &&
    !offlineDemo &&
    !shownFolderlessThread &&
    (!unreachable || saved.checking);
  const historyOnly = toolsOff || checkingFolderlessThread || awaitingLiveRead;
  const fullView = !historyOnly && activeSurface !== "conversation" && !viewFloating;
  const reader = unreachable ? lastStanding : standing;
  const unavailable =
    toolsOff &&
    (hostHealth === "unauthorized" ||
      !reader?.actsAsHostPerson ||
      (reader.accessLevel !== undefined && reader.accessLevel !== "full"));
  const hasGitCheckout =
    mode === THREAD_ROUTE.checkout &&
    String(checkoutState.thread?.id) === threadId &&
    (checkoutState.checkoutKind === "existing-worktree" ||
      checkoutState.checkoutKind === "managed-worktree");
  // The Project the selected folder or checkout thread belongs to, once it has loaded.
  const routinesProjectId =
    mode === THREAD_ROUTE.folder
      ? folderState.thread === undefined
        ? undefined
        : String(folderState.thread.projectId)
      : mode === THREAD_ROUTE.checkout
        ? checkoutState.thread === undefined
          ? undefined
          : String(checkoutState.thread.projectId)
        : undefined;
  const refreshers = {
    [THREAD_ROUTE.text]: textState.refresh,
    [THREAD_ROUTE.folder]: folderState.refresh,
    [THREAD_ROUTE.checkout]: checkoutState.refresh,
  };
  const refreshSelected = refreshers[mode ?? THREAD_ROUTE.text];
  const refresh = useCallback(
    async (options?: {
      readonly quiet?: boolean;
      readonly transcriptOnly?: boolean;
    }): Promise<LiveRefreshOutcome | undefined> =>
      identity === undefined ? undefined : ((await refreshSelected(options)) ?? undefined),
    [identity, refreshSelected],
  );

  const [openTool, setOpenTool] = useState<ThreadTool>();
  const panePaths = useMemo(
    () => createThreadPanePaths(),
    [identity, routinesProjectId, checkoutState.thread?.checkoutId],
  );
  const [canvasesOpen, setCanvasesOpen] = useState(false);
  const [openingCanvas, setOpeningCanvas] = useState<{
    readonly canvasId: string;
    readonly blockId?: string;
  }>();
  const [promoteOpen, setPromoteOpen] = useState(false);
  const threadProject =
    selected === undefined || routinesProjectId === undefined || typeof projectFor !== "function"
      ? undefined
      : projectFor(selected.hostId, routinesProjectId);
  const cloudWake = useCloudMachineWake({
    transport: offlineDemo ? undefined : transport,
    projectId: routinesProjectId,
    cloudMachine: threadProject?.cloudMachine,
    actsAsHostPerson: standing.actsAsHostPerson,
    watchingOnly,
    onWoke: () => {
      void refreshThreads();
      void refresh({ quiet: true });
    },
  });
  const threadIsScratch =
    selected !== undefined && typeof isScratchProject === "function" && isScratchProject(selected);
  const threadTools = useMemo(
    () =>
      listMobileThreadTools({
        mode: mode ?? THREAD_ROUTE.text,
        actsAsHostPerson: standing.actsAsHostPerson,
        projectId: routinesProjectId,
        hasSavedActions: (threadProject?.actions?.length ?? 0) > 0,
      }),
    [mode, standing.actsAsHostPerson, routinesProjectId, threadProject?.actions?.length],
  );

  useEffect(() => {
    setError(undefined);
    setBusy(false);
    setLoading(false);
    setUploading(false);
    followSend.current = false;
    setReopenRefused(false);
    setPanesOpen(false);
    setOpenTool(undefined);
    setCanvasesOpen(false);
    setOpeningCanvas(undefined);
    setPromoteOpen(false);
    setDetailsProjectSummary(undefined);
    setGenerationChoiceBusy(undefined);
  }, [identity]);

  useEffect(() => {
    if (
      !detailsOpen ||
      offlineDemo ||
      transport === undefined ||
      routinesProjectId === undefined ||
      !standing.actsAsHostPerson ||
      watchingOnly
    ) {
      return;
    }
    let active = true;
    void fetchMobileProjectSummary(transport, routinesProjectId)
      .then((summary) => {
        if (active) setDetailsProjectSummary(summary);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [
    detailsOpen,
    offlineDemo,
    routinesProjectId,
    standing.actsAsHostPerson,
    transport,
    watchingOnly,
  ]);

  // Becoming live must not trigger a second open. While waiting, retry a
  // missed read quietly with the same backoff as the live transcript.
  waitingForLive.current = fromMemory;
  useEffect(() => {
    if (!waitingForLive.current) void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!fromMemory) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pace = INITIAL_LIVE_REFRESH_PACE;
    const reopen = async () => {
      if (stopped || !waitingForLive.current) return;
      const outcome = await orSilent(refresh({ quiet: true }), "failed" as const);
      if (stopped || outcome !== "failed") return;
      pace = nextLiveRefreshPace(pace, outcome);
      timer = setTimeout(() => void reopen(), pace.delayMs);
    };
    void reopen();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [fromMemory, refresh]);

  // Never keep a previously quiet page's long delay after sending or returning.
  const [liveReadKick, setLiveReadKick] = useState(0);
  useEffect(() => {
    if (identity === undefined) return;
    let previous = AppState.currentState ?? null;
    const subscription = AppState.addEventListener("change", (next) => {
      const returnedToForeground = enteredMobileForeground(previous, next);
      previous = next;
      if (returnedToForeground) {
        setLiveReadKick((count) => count + 1);
        supervisor?.wake();
        void refresh({ quiet: true });
      }
    });
    return () => subscription.remove();
  }, [identity, refresh, supervisor]);

  // Folderless replies stream from thread events. Folder and checkout replies
  // use live frames from useFolderThread and useCheckoutThread. Poll while a
  // turn is waiting or the host cannot send live frames. Stop when the turn
  // settles or another screen covers this one.
  const folderTurnLive = folderState.live;
  const checkoutTurnLive = checkoutState.live;
  const turnRereads =
    props.onScreen !== false &&
    (mode === THREAD_ROUTE.folder
      ? folderState.rereads
      : mode === THREAD_ROUTE.checkout && checkoutState.rereads);
  const turnOutOfReach =
    mode === THREAD_ROUTE.folder
      ? folderState.outOfReach
      : mode === THREAD_ROUTE.checkout && checkoutState.outOfReach;
  const writing =
    mode === THREAD_ROUTE.folder
      ? folderState.turns?.some(folderTurnUnderWay) === true
      : checkoutState.runningTurn?.status === "incomplete";
  const [liveReadsFailing, setLiveReadsFailing] = useState(false);
  useEffect(() => {
    if (!turnRereads) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The frames' own loop waited out the silence before it gave way.
    let pace: TranscriptReadPace = turnOutOfReach
      ? RECONNECTING_LIVE_REFRESH_PACE
      : INITIAL_LIVE_REFRESH_PACE;
    setLiveReadsFailing(pace.reconnecting);
    const schedule = () => {
      timer = setTimeout(() => void tick(), pace.delayMs);
    };
    const tick = async () => {
      if (stopped) return;
      if (AppState.currentState !== "active") return schedule();
      const outcome = await orSilent(
        refresh({ quiet: true, transcriptOnly: true }),
        "failed" as const,
      ).catch(() => "failed" as const);
      if (stopped) return;
      // A read that was dropped for another thread says nothing about this one.
      if (outcome !== undefined) {
        pace = nextTranscriptReadPace(pace, outcome, writing, Date.now());
        setLiveReadsFailing(pace.reconnecting);
      }
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      setLiveReadsFailing(false);
    };
  }, [liveReadKick, refresh, turnOutOfReach, turnRereads, writing]);

  // An idle checkout page checks the newest turn for activity from other
  // devices. Refresh once for a new turn, even if it has already finished.
  // A running turn then uses the more frequent reads above.
  const checkoutLooksForNewTurn = mode === THREAD_ROUTE.checkout && checkoutState.looksForNewTurn;
  const noticeCheckoutTurn = checkoutState.noticeTurnStartedElsewhere;
  useEffect(() => {
    if (!checkoutLooksForNewTurn) return;
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight || AppState.currentState !== "active") return;
      inFlight = true;
      const done = () => {
        inFlight = false;
      };
      void orSilent(noticeCheckoutTurn(), undefined).then(done, done);
    }, MOBILE_FOLDERLESS_IDLE_REFRESH_MAX_DELAY_MS);
    return () => clearInterval(timer);
  }, [checkoutLooksForNewTurn, noticeCheckoutTurn]);

  const turnActions = useThreadTurnActions({
    transport,
    target:
      historyOnly ||
      identity === undefined ||
      hostId === undefined ||
      threadId === undefined ||
      mode === undefined
        ? undefined
        : { identity, hostId, threadId, mode },
    guard,
    ui,
    gate: staleGate,
    prompt,
    setPrompt,
    turnLive: textState.activeAttempt !== undefined || folderTurnLive || checkoutTurnLive,
    refresh,
    onOpenThread: props.onOpenThread,
    folderlessThread: textState.view?.thread,
    folderThread: folderState.thread,
    checkoutThread: checkoutState.thread,
    confirmCodeOperation,
  });

  const sideChatReturn = useSideChatReturn({
    transport,
    row: selected,
    hostKeyFingerprint: selectedHost?.hostKeyFingerprint,
    enabled: !historyOnly && standing.actsAsHostPerson && staleGate.allowProductMutations,
    drafts,
  });
  const forkOrRewind = turnActions.actionsFor;
  const useReply = sideChatReturn.actionsFor;
  const turnActionsFor = useCallback<typeof forkOrRewind>(
    (targets) => {
      const reply = useReply(targets);
      return reply.length === 0 ? forkOrRewind(targets) : [...reply, ...forkOrRewind(targets)];
    },
    [forkOrRewind, useReply],
  );

  const selectedModel = useMemo(
    () => models.options.find((option) => option.id === textState.modelOptionId),
    [textState.modelOptionId, models.options],
  );
  // What this thread may be sent, judged against the model its next turn runs
  // on: the host's own capability record, never a guess from the file.
  const threadChoice =
    mode === THREAD_ROUTE.text
      ? textState.view?.thread
      : mode === THREAD_ROUTE.folder
        ? folderState.thread
        : checkoutState.thread;
  const attachmentModel =
    (mode === THREAD_ROUTE.text ? selectedModel : undefined) ??
    (threadChoice === undefined ? undefined : modelOptionForThread(models.options, threadChoice));
  // Its models may not have been read since the app opened; the computer says
  // then whether this one takes the file.
  const attachmentOffer =
    attachmentModel === undefined && unreachable
      ? mobileModeAttachmentOffer(mode ?? THREAD_ROUTE.text)
      : mobileAttachmentOffer(mode ?? THREAD_ROUTE.text, attachmentModel);
  const threadAttachments =
    mode === THREAD_ROUTE.folder
      ? folderState
      : mode === THREAD_ROUTE.checkout
        ? checkoutState
        : textState;
  const pendingAttachments = threadAttachments.pendingAttachments;
  const draftFiles = useDraftAttachments(drafts, draftKey, pendingAttachments);
  const receiveStagedAttachments = threadAttachments.receiveStagedAttachments;
  useEffect(() => {
    void handoffVersion;
    if (selected === undefined || checkingFolderlessThread || fromMemory || reopenRefused) return;
    const handoff = takeThreadHandoff({
      hostId: selected.hostId,
      mode: selected.mode,
      threadId: selected.threadId,
    });
    if (handoff === undefined) return;
    if (toolsOff) {
      releaseStagedShare(handoff.shareId);
      return;
    }
    activeShareIdRef.current = handoff.shareId;
    if (handoff.text.trim().length > 0) {
      setPrompt((current) => {
        const combined = combineComposerWithSharedText(current, handoff.text);
        // Shared text is never marked typed by the person until they edit it themselves.
        composerTextReplaced(typedScope, combined);
        return combined;
      });
    }
    if (handoff.attachments.length > 0) {
      receiveStagedAttachments(handoff.attachments);
    }
  }, [
    checkingFolderlessThread,
    fromMemory,
    handoffVersion,
    reopenRefused,
    receiveStagedAttachments,
    releaseStagedShare,
    selected,
    takeThreadHandoff,
    toolsOff,
    typedScope,
  ]);
  const attachFrom = (source: MobileAttachmentSource) => {
    if (offlineDemo || !(composerAccess.editable || unreached)) return;
    setAttachOpen(false);
    void threadAttachments.attach(source, attachmentOffer);
  };
  const pasteImageFromClipboard = () => {
    if (offlineDemo || !(composerAccess.editable || unreached)) return;
    setAttachOpen(false);
    void threadAttachments.pasteImage(attachmentOffer);
  };
  const fileMentionScope: MobileMentionFileScope | undefined = useMemo(() => {
    if (offlineDemo || transport === undefined) return undefined;
    if (selected?.mode === THREAD_ROUTE.checkout && checkoutState.thread !== undefined) {
      return {
        mode: THREAD_ROUTE.checkout,
        threadId: String(checkoutState.thread.id),
        checkoutId: String(checkoutState.thread.checkoutId),
      };
    }
    if (selected?.mode === THREAD_ROUTE.folder && folderState.thread !== undefined) {
      return {
        mode: THREAD_ROUTE.folder,
        threadId: String(folderState.thread.id),
        projectId: String(folderState.thread.projectId),
      };
    }
    return undefined;
  }, [checkoutState.thread, offlineDemo, selected?.mode, transport, folderState.thread]);
  const [playbooksOpen, setPlaybooksOpen] = useState(false);
  const isCoordinator =
    selected?.coordinator === true ||
    (selected?.mode === THREAD_ROUTE.checkout && checkoutState.thread?.coordinator === true);
  const playbooks = useCoordinatorPlaybooks({
    transport,
    threadId: selected?.threadId,
    enabled: !offlineDemo && selected?.mode === THREAD_ROUTE.checkout && isCoordinator,
    allowMutations: staleGate.allowProductMutations && standing.actsAsHostPerson && !watchingOnly,
    ...(staleGate.message === undefined ? {} : { blockedMessage: staleGate.message }),
  });
  const threadPlan = useMobileThreadPlan({
    transport,
    threadId: selected?.threadId,
    enabled:
      !offlineDemo &&
      transport !== undefined &&
      selected !== undefined &&
      selected.mode !== THREAD_ROUTE.text,
  });
  const conversationRefreshKey =
    selected?.mode === THREAD_ROUTE.text
      ? `thread.text:${String(textState.view?.lastSequence ?? 0)}`
      : selected?.mode === THREAD_ROUTE.folder
        ? `thread.folder:${String(folderState.thread?.version ?? 0)}:${String(folderState.turns?.length ?? 0)}:${folderState.turns?.at(-1)?.status ?? ""}`
        : selected?.mode === THREAD_ROUTE.checkout
          ? `thread.checkout:${String(checkoutState.thread?.version ?? 0)}:${String(checkoutState.conversation?.turns.length ?? 0)}:${checkoutState.conversation?.turns.at(-1)?.status ?? ""}`
          : undefined;
  // What a turn makes is listed again as an attempt starts or ends. A text thread's
  // sequence moves with every streamed frame, and each move would drop the
  // read under way and ask again.
  const newestFolderlessAttempt = textState.view?.turns.at(-1)?.attempts.at(-1);
  const turnRefreshKey =
    selected?.mode === THREAD_ROUTE.text
      ? `thread.text:${String(textState.view?.turns.length ?? 0)}:${String(newestFolderlessAttempt?.id ?? "")}:${newestFolderlessAttempt?.outcome ?? ""}`
      : conversationRefreshKey;
  const moveAndShare = useThreadMoveAndShare({
    transport:
      !historyOnly &&
      saved.shown === undefined &&
      standing.actsAsHostPerson &&
      (standing.accessLevel === undefined || standing.accessLevel === "full") &&
      staleGate.allowProductMutations
        ? transport
        : undefined,
    thread: selected && { mode: selected.mode, threadId: selected.threadId },
    title: selected?.title ?? "",
    host: hostLabel,
    offlineDemo,
    connectedTo: (id) =>
      health.some((entry) => entry.hostId === id && entry.kind === "ready")
        ? transportForHost(id)
        : undefined,
    onOpenThread: props.onOpenThread,
    onOpenCanvas: (canvasId) => {
      setOpeningCanvas({ canvasId });
      setCanvasesOpen(true);
    },
  });
  const heldByMove = moveAndShare.heldReason !== undefined;
  // A read-only pairing has no composer, so it has nothing to attach to either.
  const composerAccess = historyOnly
    ? { editable: false, reason: MOBILE_COPY.toolsOffReadOnly }
    : heldByMove
      ? { editable: false, reason: moveAndShare.heldReason }
      : conversationComposerAccess(surfaces);
  // Only a computer that cannot be reached right now is written to for later;
  // one that rejected this phone, or that the phone may only watch, is not.
  // Which of the two it is, is what that computer last said of this session.
  const lastAccess =
    lastStanding === undefined
      ? undefined
      : conversationComposerAccess(
          listMobileThreadSurfaces({ mode: mode ?? THREAD_ROUTE.text, session: lastStanding }),
        );
  const unreached =
    !historyOnly &&
    !offlineDemo &&
    lastAccess?.editable === true &&
    ["idle", "connecting", "stale", "unavailable"].includes(hostHealth);
  const attachProps =
    !offlineDemo &&
    (unreached || (composerAccess.editable && staleGate.allowProductMutations)) &&
    attachmentOffer.sources.length > 0
      ? { onPressAttach: () => setAttachOpen(true) }
      : {};
  // The computer still counts as reached, but has not said what this session
  // may do: it is being asked, or missed the last question. Nothing is allowed
  // until it answers. The words stay open where its last answer took them.
  const accessHeld =
    hostHealth === "ready" &&
    !historyOnly &&
    !offlineDemo &&
    !heldByMove &&
    !composerAccess.editable &&
    lastAccess?.editable === true;
  const waiting =
    selected === undefined
      ? []
      : outbox.waitingFor({
          hostId: selected.hostId,
          mode: selected.mode,
          threadId: selected.threadId,
        });
  const keepForLater = (
    text: string,
    typedByPerson: boolean,
    unansweredId?: string,
    mentionPaths?: ReadonlyArray<string>,
    returns?: ReadonlyArray<SideChatDraftReturnReference>,
  ): boolean | Promise<boolean> => {
    if (historyOnly || selected === undefined) return false;
    const keptMentions =
      (selected.mode === THREAD_ROUTE.folder || selected.mode === THREAD_ROUTE.checkout) &&
      mentionPaths !== undefined &&
      mentionPaths.length > 0
        ? mentionPaths
        : undefined;
    const message = {
      id: unansweredId ?? globalThis.crypto.randomUUID(),
      hostId: selected.hostId,
      mode: selected.mode,
      threadId: selected.threadId,
      text,
      writtenAt: new Date().toISOString(),
      ...(unansweredId === undefined ? {} : { attempted: true }),
      ...(typedByPerson ? { typedByPerson: true } : {}),
      ...(keptMentions === undefined ? {} : { fileMentionPaths: keptMentions }),
      ...(returns === undefined ? {} : { sideChatReturns: returns }),
    };
    const answer = (refused: string | undefined) => {
      if (refused !== undefined && refused !== "") ui.setError(refused);
      return refused === undefined;
    };
    if (pendingAttachments.length === 0) return answer(outbox.keep(message));
    setKeepingFiles(true);
    return threadAttachments
      .whileFilesKept(() =>
        outbox.keepWithFiles(message, filesToWait(pendingAttachments)).then(answer),
      )
      .finally(() => setKeepingFiles(false));
  };
  const sendLater = () => {
    const keepIt = () => {
      const typed = typedClaimFor(typedScope, prompt).typedByPerson === true;
      const settle = (kept: boolean) => {
        if (!kept) return;
        drafts.noteUnanswered(draftKey, undefined);
        drafts.noteMayBeSent(draftKey, undefined);
        ui.setError(undefined);
        sentPrompt("");
      };
      const kept = keepForLater(
        prompt.trim(),
        typed,
        isUnanswered ? unanswered?.id : undefined,
        fileMentionPaths,
        sideChatReturns,
      );
      if (typeof kept === "boolean") settle(kept);
      else void kept.then(settle);
    };
    if (isUnanswered) keepIt();
    else unlessMayBeSent(keepIt);
  };
  // Words that a failed send may have delivered are not queued as new ones
  // without the person: the queue would deliver them a second time.
  const unlessMayBeSent = (send: () => void) => {
    if (drafts.mayBeSent(draftKey) !== prompt.trim()) {
      send();
      return;
    }
    Alert.alert(MOBILE_COPY.outboxMayBeSentTitle, MOBILE_COPY.outboxMayBeSentBody, [
      { text: t("Cancel"), style: "cancel" },
      { text: MOBILE_COPY.outboxSendAnyway, onPress: whileHere(send) },
    ]);
  };
  const sendNow = (send: () => Promise<unknown>) =>
    unlessMayBeSent(() => {
      const text = prompt;
      // Noted before it leaves, for a screen that is gone when the answer comes.
      drafts.noteMayBeSent(draftKey, text);
      void send().then((outcome) => {
        if (outcome !== "failed" && outcome !== "stale") drafts.noteMayBeSent(draftKey, undefined);
      });
    });
  // Words whose answer is still out are the same message, so they go the same
  // way, under the same id, whether or not a turn runs now.
  const unanswered = drafts.unanswered(draftKey);
  const unansweredMentions =
    (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) && fileMentionPaths.length > 0
      ? fileMentionPaths
      : undefined;
  const isUnanswered =
    unanswered?.words ===
    messageIdentity({
      prompt: prompt.trim(),
      attachmentIds: pendingAttachments.map((attachment) => attachment.id),
      mentionPaths: unansweredMentions,
      sideChatReturns,
    });
  const queueNow = (timing: "next-turn" | undefined) => {
    // A queued message uses the thread's current model. Changes to the model
    // or settings apply to a message sent after this turn ends.
    if (mode === THREAD_ROUTE.text && textState.choiceWaits) {
      ui.setError(MOBILE_COPY.queueKeepsThreadModel);
      return;
    }
    // The claim is of the words pressed Send on, read before anything is awaited.
    const typed = typedClaimFor(typedScope, prompt).typedByPerson === true;
    if (isUnanswered) void turnControl.queueMessage(typed, timing);
    else unlessMayBeSent(() => void turnControl.queueMessage(typed, timing));
  };
  const runningFolderTurn = folderTurnLive
    ? folderState.turns?.findLast((turn) => isLiveFolderTurn(turn))
    : undefined;
  const runningCheckoutTurn = checkoutState.runningTurn;
  const mayAct = !offlineDemo && composerAccess.editable && staleGate.allowProductMutations;
  const turnLive = textState.activeAttempt !== undefined || folderTurnLive || checkoutTurnLive;
  const turnControl = useTurnControl({
    ...shared(
      historyOnly ||
        identity === undefined ||
        offlineDemo ||
        hostId === undefined ||
        threadId === undefined ||
        mode === undefined
        ? undefined
        : { identity, hostId, threadId, mode },
    ),
    setPrompt: (next) => sentPrompt(next, true),
    live: !historyOnly && turnLive,
    stopTurn:
      !mayAct || transport === undefined
        ? undefined
        : runningFolderTurn !== undefined
          ? () =>
              stopMobileFolderTurn({
                transport,
                threadId: String(runningFolderTurn.threadId),
                turnId: String(runningFolderTurn.turnId),
                requestId: String(runningFolderTurn.requestId),
              })
          : runningCheckoutTurn !== undefined && checkoutState.thread !== undefined
            ? () =>
                stopMobileCheckoutTurn({
                  transport,
                  threadId: String(checkoutState.thread?.id),
                  checkoutId: String(checkoutState.thread?.checkoutId),
                  turnOperationId: runningCheckoutTurn.operationId,
                })
            : undefined,
    attachmentIds: pendingAttachments.map((attachment) => attachment.id),
    onQueued: () => threadAttachments.attachmentsSent(),
    onStopped: () => void refresh({ quiet: true }),
    unanswered: drafts.unanswered(draftKey),
    // The words too: without the queue, or with the files a reopened screen no
    // longer has, they would otherwise go another way as a new message.
    noteUnanswered: (message) => {
      drafts.noteUnanswered(draftKey, message);
      drafts.noteMayBeSent(draftKey, message === undefined ? undefined : prompt);
    },
    onUnanswered: ({ id, text, typedByPerson, fileMentionPaths: mentionPaths, sideChatReturns }) =>
      keepForLater(text, typedByPerson, id, mentionPaths, sideChatReturns),
  });
  // Where the queue cannot be used, a running turn still closes the composer.
  // Until the computer has said so, only Send waits.
  const queues = mayAct && turnLive && turnControl.queue !== undefined;
  const queueAwaited = mayAct && turnLive && turnControl.queueUnread;
  const mayQueue = queues || (isUnanswered && turnControl.queue !== undefined);
  const subagents = runningFolderTurn === undefined ? [] : turnSubagents(runningFolderTurn);
  const subagentsWorking = subagents.filter((agent) => agent.working).length;
  const threadAgents = useThreadSubagents({
    transport: historyOnly ? undefined : transport,
    threadId: selected?.threadId,
    mode: selected?.mode,
    turnLive,
  });
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [outsideContent, setOutsideContent] = useState<ThreadExternalContentState | undefined>();
  const [outsideContentOpen, setOutsideContentOpen] = useState(false);
  const [restartContinuationBusy, setRestartContinuationBusy] = useState(false);
  const [outputLimitHit, setOutputLimitHit] = useState(false);
  const outputLimitRevision =
    selected?.mode === THREAD_ROUTE.text
      ? `${textState.view?.thread.version ?? 0}:${textState.view?.turns.length ?? 0}`
      : selected?.mode === THREAD_ROUTE.folder
        ? `${folderState.thread?.version ?? 0}:${folderState.turns?.length ?? 0}`
        : `${checkoutState.thread?.version ?? 0}:${checkoutState.turns?.length ?? 0}`;
  const outputLimitCheckedThreadRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    setOutputLimitHit(false);
    outputLimitCheckedThreadRef.current = undefined;
  }, [selected?.hostId, selected?.mode, selected?.threadId]);
  useEffect(() => {
    if (historyOnly || offlineDemo || !transport || !selected || turnLive) return;
    let active = true;
    const threadKey = `${selected.hostId}:${selected.mode}:${selected.threadId}`;
    const delay = outputLimitCheckedThreadRef.current === threadKey ? 600 : 0;
    outputLimitCheckedThreadRef.current = threadKey;
    const timer = setTimeout(() => {
      void loadMobileThreadTurnMetrics(transport, selected.threadId).then((result) => {
        if (!active || result.status !== "ready") return;
        const latest = result.value?.turns.at(-1);
        setOutputLimitHit(
          latest?.stopReason === "max-tokens" && String(latest.threadId) === selected.threadId,
        );
      });
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [historyOnly, offlineDemo, outputLimitRevision, selected, transport, turnLive]);
  useEffect(() => {
    setOutsideContent(undefined);
    setOutsideContentOpen(false);
    if (historyOnly || offlineDemo || transport === undefined || selected === undefined) return;
    const controller = new AbortController();
    const loadTaint = () => {
      void readMobileThreadExternalContent({
        transport,
        mode: selected.mode,
        threadId: selected.threadId,
        signal: controller.signal,
      }).then((next) => {
        if (!controller.signal.aborted && next !== undefined) setOutsideContent(next);
      });
    };
    loadTaint();
    // A phone in a pocket does not need it: it reads again as the app returns.
    const stop = pollWhileActive({
      run: loadTaint,
      intervalMs: 10_000,
      activity: nativeAppActivity,
    });
    return () => {
      stop();
      controller.abort();
    };
  }, [historyOnly, offlineDemo, selected, transport]);
  const desktopDestination = useMobileDesktopDestination({
    transport: offlineDemo ? undefined : transport,
    mode:
      selected?.mode === THREAD_ROUTE.folder || selected?.mode === THREAD_ROUTE.checkout
        ? selected.mode
        : undefined,
    threadId: selected?.threadId,
    enabled:
      !offlineDemo &&
      staleGate.allowProductMutations &&
      composerAccess.editable &&
      (selected?.mode === THREAD_ROUTE.folder || selected?.mode === THREAD_ROUTE.checkout),
  });
  const threadHint =
    mode === THREAD_ROUTE.checkout || mode === THREAD_ROUTE.folder
      ? mobileThreadHint(mode)
      : undefined;
  const sendFollowUp = (options?: { readonly toolCatalogHandoff?: boolean }) => {
    setLiveReadKick((count) => count + 1);
    return void sendNow(() =>
      (mode === THREAD_ROUTE.folder ? folderState : checkoutState).sendFollowUp({
        ...options,
        ...(desktopDestination.selectionForSend === undefined
          ? {}
          : { computerUseDestination: desktopDestination.selectionForSend }),
      }),
    );
  };
  const runningFolderlessTurn = textState.view?.turns.at(-1);
  const [resumeBusy, setResumeBusy] = useState(false);
  const resetLabel = (resetsAt: string | undefined) =>
    resetsAt === undefined
      ? undefined
      : t`Resets ${new Date(resetsAt).toLocaleString(spokenLocale(), {
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        })}`;
  const usageResume = async (
    targetMode: ThreadRoute,
    thread: { readonly id: unknown; readonly version: number },
    action:
      | { readonly kind: "schedule"; readonly turnId: string; readonly attemptId?: string }
      | { readonly kind: "cancel" },
  ) => {
    if (transport === undefined) return;
    setResumeBusy(true);
    try {
      const result = await setMobileUsageResume({
        transport,
        row: { mode: targetMode, threadId: String(thread.id), version: thread.version },
        action,
      });
      if (result.status === "refused") setError(result.message);
      await (targetMode === THREAD_ROUTE.text
        ? textState.refresh({ quiet: true })
        : targetMode === THREAD_ROUTE.folder
          ? folderState.refresh({ quiet: true })
          : checkoutState.refresh({ quiet: true }));
    } catch {
      setError(MOBILE_COPY.computerUnreached);
    } finally {
      setResumeBusy(false);
    }
  };
  const snoozeUntilReset = async (
    targetMode: ThreadRoute,
    thread: { readonly id: unknown; readonly version: number },
    until: string,
  ) => {
    if (transport === undefined) return;
    setResumeBusy(true);
    try {
      const result = await setMobileThreadRest({
        transport,
        row: { mode: targetMode, threadId: String(thread.id), version: thread.version },
        action: { kind: "snooze", until },
      });
      if (result.status === "refused") setError(result.message);
      await (targetMode === THREAD_ROUTE.text
        ? textState.refresh({ quiet: true })
        : targetMode === THREAD_ROUTE.folder
          ? folderState.refresh({ quiet: true })
          : checkoutState.refresh({ quiet: true }));
    } catch {
      setError(MOBILE_COPY.computerUnreached);
    } finally {
      setResumeBusy(false);
    }
  };
  // A turn the provider stopped at a usage limit still holds the thread, as on
  // the desktop, but nothing runs until the limit resets, so the composer must
  // not say the computer is working.
  const usageLimitStop = (() => {
    if (selected?.mode === THREAD_ROUTE.text) {
      const limited = textState.usageLimitedAttempt;
      return limited?.usageLimit === undefined
        ? undefined
        : {
            id: String(limited.id),
            resetsAt: limited.usageLimit.resetsAt,
            stoppedAt: limited.updatedAt,
          };
    }
    if (selected?.mode === THREAD_ROUTE.folder) {
      const last = folderState.turns?.at(-1);
      const limit = last?.failure?.usageLimit;
      return last?.status !== "waiting" ||
        limit === undefined ||
        parkedStopReleased(folderState.thread ?? {}, String(last.turnId))
        ? undefined
        : { id: String(last.turnId), resetsAt: limit.resetsAt, stoppedAt: last.updatedAt };
    }
    if (selected?.mode !== THREAD_ROUTE.checkout || checkoutState.conversation?.hasLater !== false)
      return undefined;
    const last = checkoutState.conversation.turns.at(-1);
    return last?.usageLimit === undefined ||
      parkedStopReleased(checkoutState.thread ?? {}, last.operationId)
      ? undefined
      : {
          id: last.operationId,
          resetsAt: last.usageLimit.resetsAt,
          stoppedAt: last.updatedAt,
        };
  })();
  // A reset the pill names is looked at again when it comes, so the pill then
  // says how long the turn has waited instead of a time already past.
  const [resetChecks, setResetChecks] = useState(0);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const resetsAt = usageLimitStop?.resetsAt;
  useEffect(() => {
    const due = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt) - Date.now();
    if (Number.isNaN(due) || due < 0) return;
    // Within a timer's range; a later reset is looked at again on the hour.
    const timer = setTimeout(
      () => {
        setResetChecks((count) => count + 1);
        // The phone stopped re-reading a turn parked at its limit, so the reset
        // is when it reads the thread again to see the turn resume.
        if (Date.now() >= Date.parse(resetsAt ?? "")) void refreshRef.current({ quiet: true });
      },
      Math.min(due + 1_000, 3_600_000),
    );
    return () => clearTimeout(timer);
  }, [resetChecks, resetsAt]);
  const usageLimitPill =
    usageLimitStop === undefined
      ? undefined
      : usageLimitWait(usageLimitStop.resetsAt, usageLimitStop.stoppedAt, new Date());
  // A turn started elsewhere has its own way in, the queue; this strip starts one.
  const toolsChangedNow =
    !offlineDemo &&
    !turnLive &&
    staleGate.allowProductMutations &&
    ((selected?.mode === THREAD_ROUTE.text && textState.toolsChanged) ||
      (selected?.mode === THREAD_ROUTE.folder && folderState.toolsChanged) ||
      (selected?.mode === THREAD_ROUTE.checkout && checkoutState.toolsChanged));
  const futureReset = (iso: string | undefined): string | undefined =>
    iso !== undefined && Date.parse(iso) > Date.now() ? iso : undefined;
  // Only over an empty composer: a draft the person is writing is the next turn.
  const resumeOffer: ThreadNotice | undefined = (() => {
    if (prompt.trim().length > 0 || !staleGate.allowProductMutations || offlineDemo || heldByMove)
      return undefined;
    if (selected?.mode === THREAD_ROUTE.text) {
      const folderlessThread = textState.view?.thread;
      if (folderlessThread !== undefined && folderlessThread.usageResume?.status === "scheduled") {
        const detail = resetLabel(folderlessThread.usageResume.record.usageLimit.resetsAt);
        return {
          icon: "pause-circle-outline",
          label: t("Resume scheduled"),
          detail,
          action: {
            label: t("Cancel"),
            onPress: () =>
              void usageResume(THREAD_ROUTE.text, folderlessThread, { kind: "cancel" }),
          },
        };
      }
      const limited = textState.usageLimitedAttempt;
      if (folderlessThread !== undefined && limited?.usageLimit !== undefined) {
        const detail = resetLabel(limited.usageLimit.resetsAt);
        const until = futureReset(limited.usageLimit.resetsAt);
        return {
          icon: "pause-circle-outline",
          label: t("Usage limit reached"),
          detail,
          action: {
            label: t("Resume when it resets"),
            onPress: () =>
              void usageResume(THREAD_ROUTE.text, folderlessThread, {
                kind: "schedule",
                turnId: String(limited.turnId),
                attemptId: String(limited.id),
              }),
          },
          ...(until === undefined
            ? {}
            : {
                secondaryAction: {
                  label: t("Snooze until reset"),
                  onPress: () => void snoozeUntilReset(THREAD_ROUTE.text, folderlessThread, until),
                },
              }),
        };
      }
      const stopped = textState.retryableAttempt;
      if (stopped === undefined || textState.activeAttempt !== undefined) return undefined;
      const interrupted = stopped.outcome === "interrupted";
      return {
        icon: interrupted ? "pause-circle-outline" : "alert-circle-outline",
        label: interrupted ? MOBILE_COPY.turnInterruptedSpoken : MOBILE_COPY.turnFailedSpoken,
        action: {
          label: interrupted ? t("Resume") : t("Retry"),
          onPress: () => void textState.retry(),
        },
      };
    }
    const thread =
      selected?.mode === THREAD_ROUTE.folder
        ? folderState.thread
        : selected?.mode === THREAD_ROUTE.checkout
          ? checkoutState.thread
          : undefined;
    const targetMode =
      selected?.mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
    if (thread === undefined) return undefined;
    if (thread.usageResume?.status === "scheduled") {
      const detail = resetLabel(thread.usageResume.record.usageLimit.resetsAt);
      return {
        icon: "pause-circle-outline",
        label: t("Resume scheduled"),
        detail,
        action: {
          label: t("Cancel"),
          onPress: () => void usageResume(targetMode, thread, { kind: "cancel" }),
        },
      };
    }
    // A turn knows it stopped at a usage limit from the turn itself. Only the
    // thread's latest turn can resume, so an earlier page a search hit opened
    // offers nothing; the host re-checks the whole premise either way.
    const stopped = (() => {
      if (selected?.mode === THREAD_ROUTE.folder) {
        const last = folderState.turns?.at(-1);
        const limit = last?.failure?.usageLimit;
        return last === undefined ||
          limit === undefined ||
          last.status !== "waiting" ||
          parkedStopReleased(thread, String(last.turnId))
          ? undefined
          : { turnId: String(last.turnId), limit };
      }
      if (checkoutState.conversation?.hasLater !== false) return undefined;
      const last = checkoutState.conversation.turns.at(-1);
      return last?.usageLimit === undefined || parkedStopReleased(thread, last.operationId)
        ? undefined
        : { turnId: last.operationId, limit: last.usageLimit };
    })();
    if (stopped === undefined) return undefined;
    const detail = resetLabel(stopped.limit.resetsAt);
    const until = futureReset(stopped.limit.resetsAt);
    return {
      icon: "pause-circle-outline",
      label: t("Usage limit reached"),
      detail,
      action: {
        label: t("Resume when it resets"),
        onPress: () =>
          void usageResume(targetMode, thread, { kind: "schedule", turnId: stopped.turnId }),
      },
      ...(until === undefined
        ? {}
        : {
            secondaryAction: {
              label: t("Snooze until reset"),
              onPress: () => void snoozeUntilReset(targetMode, thread, until),
            },
          }),
    };
  })();
  // Closing the field in mid-word drops the keyboard and what is typed next.
  const draftKeptOpen = unreached || accessHeld || queueAwaited;
  // The person may write before the thread has been read; only Send waits for it.
  const draftOpen =
    draftKeptOpen ||
    (composerAccess.editable && staleGate.allowProductMutations && (!turnLive || queues));
  // With a turn running, a message goes out only through its queue: sent past
  // one that is not known yet, it would start a second turn.
  const sendOpen =
    draftOpen &&
    draftFiles.missing.length === 0 &&
    !accessHeld &&
    !uploading &&
    !keepingFiles &&
    // One picked while the computer was away goes up first.
    (unreached || !pendingAttachments.some((file) => file.onPhone !== undefined)) &&
    (unreached ||
      (!loading &&
        (!turnLive || queues) &&
        (mode !== THREAD_ROUTE.folder || folderState.thread !== undefined)));
  const appendToDraft = useCallback(
    (text: string) => setPrompt((draft) => appendTranscript(typedScope, draft, text)),
    [typedScope],
  );
  // A suggested message the computer did not send waits after any words already
  // written: here, or in the thread it was to start.
  const keepUnsentFollowUp = (text: string, started: StartedFollowUpThread | undefined) => {
    const [key, scope] =
      started === undefined
        ? [draftKey, typedScope]
        : [
            `${selectedHost?.hostKeyFingerprint ?? ""}:${hostId ?? ""}:${started.mode}:${started.threadId}`,
            `thread:${hostId ?? ""}:${started.threadId}`,
          ];
    const written = drafts.read(key);
    const next = written.trim().length === 0 ? text : `${written.trimEnd()}\n\n${text}`;
    composerTextReplaced(scope, next);
    // Kept first: the answer can come after the person has left this screen.
    drafts.keep(key, next);
    if (started === undefined) setPrompt(next);
  };
  const voice = useVoiceDictation({
    transport: historyOnly || offlineDemo ? undefined : transport,
    editable: draftOpen,
    appendToDraft,
  });
  const voiceCheckedRow =
    transport !== undefined && currentLists?.has(transport) ? currentRow : undefined;
  const voiceObservedRow = voiceCheckedRow ?? currentRow;
  const mobileCallPendingDecisions =
    offlineDemo || historyOnly
      ? 0
      : Number(
          voiceObservedRow?.waitingAsk !== undefined ||
            voiceObservedRow?.live === "needs-input" ||
            textState.activeAttempt?.pendingQuestion !== undefined ||
            (textState.activeAttempt?.outcome === "waiting" &&
              textState.usageLimitedAttempt === undefined) ||
            (runningFolderTurn?.status === "waiting" &&
              runningFolderTurn.failure?.usageLimit === undefined) ||
            harnessQuestionIds.length > 0,
        );
  const mobileCallLatestReply = useMemo(() => {
    if (selected === undefined || historyOnly || offlineDemo) return undefined;
    if (selected.mode === THREAD_ROUTE.text) {
      if (shownFolderlessThread === undefined) return undefined;
      const turns = shownFolderlessThread.turns ?? [];
      for (let i = turns.length - 1; i >= 0; i -= 1) {
        const turn = turns[i];
        const attempts = turn?.attempts ?? [];
        for (let j = attempts.length - 1; j >= 0; j -= 1) {
          const attempt = attempts[j];
          const refs = attempt?.responseRefs ?? [];
          if (attempt === undefined || attempt.outcome !== "completed" || refs.length === 0) {
            continue;
          }
          const messages = folderlessTranscriptMessages(shownFolderlessThread);
          const firstRefId = refs[0]?.contentId;
          const entry = messages.find((item) => item.content.contentId === firstRefId);
          const text = (entry?.reply?.body ?? entry?.content.body ?? "").trim();
          if (text.length > 0) {
            return { key: `text:${String(attempt.id)}`, text };
          }
        }
      }
      return undefined;
    }
    if (selected.mode === THREAD_ROUTE.folder) {
      const turns = folderState.turns ?? [];
      for (let i = turns.length - 1; i >= 0; i -= 1) {
        const turn = turns[i];
        if (turn?.status === "completed" && turn.response && turn.response.trim().length > 0) {
          return { key: `folder:${String(turn.turnId)}`, text: turn.response.trim() };
        }
      }
      return undefined;
    }
    const conversation = checkoutState.conversation;
    const checkoutTurns = conversation?.turns ?? [];
    if (conversation === undefined) return undefined;
    for (let i = checkoutTurns.length - 1; i >= 0; i -= 1) {
      const turn = checkoutTurns[i];
      if (
        turn?.status === "completed" &&
        !isCheckoutTurnUnderWay(conversation, turn) &&
        typeof turn.reply === "string" &&
        turn.reply.trim().length > 0
      ) {
        return { key: `checkout:${turn.operationId}`, text: turn.reply.trim() };
      }
    }
    return undefined;
  }, [
    selected,
    historyOnly,
    offlineDemo,
    shownFolderlessThread,
    folderState.turns,
    checkoutState.conversation,
  ]);
  const mobileCall = useMobileVoiceCall({
    transport: historyOnly || offlineDemo ? undefined : transport,
    hostLabel: hostLabel ?? t("Computer"),
    threadTitle: selected?.title ?? t("Thread"),
    actsAsHostPerson: standing.actsAsHostPerson,
    permittedThread:
      !historyOnly && !offlineDemo && composerAccess.editable && selected !== undefined,
    onScreen: props.onScreen !== false,
    pendingDecisions: mobileCallPendingDecisions,
    latestCommittedReply: mobileCallLatestReply,
    recorder: voice?.recorder,
    onSubmitTurn: async (utteranceId, spokenText) => {
      if (transport === undefined || selected === undefined) {
        return {
          status: "refused",
          message: t("Reconnect to your paired computer to send a spoken turn."),
        };
      }
      const result = await queueMobileMessage({
        transport,
        scope: { mode: selected.mode, threadId: selected.threadId },
        messageId: utteranceId,
        prompt: spokenText,
        typedByPerson: false,
      });
      if (result.status === "queued") return { status: "queued" };
      if (result.status === "refused") return { status: "refused", message: result.message };
      if (result.status === "unreachable") {
        return { status: "unreachable", message: t("Could not reach your paired computer.") };
      }
      return { status: "withdrawn", message: t("Spoken turn was withdrawn before sending.") };
    },
  });
  const readAloud = useMobileReadAloud({
    demo: environment.kind === "mock" ? mockReadAloud : undefined,
    thread: selected,
    transport: offlineDemo ? undefined : transport,
    enabled: !historyOnly && standing.actsAsHostPerson,
    recording: voice?.state === "recording" || mobileCall?.view.active === true,
    onScreen: props.onScreen !== false,
  });
  const replyDetail = useThreadReplyDetail({
    transport,
    mode,
    threadId,
    onScreen: props.onScreen !== false,
  });

  // The host resolves cited files. Wait for the Project or checkout ID
  // when the thread has a folder or checkout.
  const citedProjectId =
    selected?.mode === THREAD_ROUTE.folder
      ? folderState.thread === undefined
        ? selected.projectId
        : String(folderState.thread.projectId)
      : undefined;
  const citedCheckoutId =
    selected?.mode === THREAD_ROUTE.checkout && checkoutState.thread !== undefined
      ? String(checkoutState.thread.checkoutId)
      : undefined;
  const citedFilesReady =
    !offlineDemo &&
    transport !== undefined &&
    selected !== undefined &&
    (selected.mode === THREAD_ROUTE.text ||
      (selected.mode === THREAD_ROUTE.folder && citedProjectId !== undefined) ||
      (selected.mode === THREAD_ROUTE.checkout && citedCheckoutId !== undefined));
  const citedFiles = useCitedFiles({
    transport: offlineDemo ? undefined : transport,
    mode: selected?.mode,
    threadId: selected?.threadId,
    projectId: citedProjectId,
    checkoutId: citedCheckoutId,
  });
  // Offered only while the thread holds turns before the oldest one shown,
  // and not on a saved page, since loading them needs the computer.
  const earlier =
    unavailable || awaitingLiveRead || saved.shown !== undefined
      ? undefined
      : mode === THREAD_ROUTE.text && textState.hasEarlier
        ? { state: textState.earlier, onLoad: textState.loadEarlier }
        : mode === THREAD_ROUTE.folder && folderState.hasEarlier
          ? { state: folderState.earlier, onLoad: folderState.loadEarlier }
          : mode === THREAD_ROUTE.checkout && checkoutState.conversation?.hasEarlier === true
            ? { state: checkoutState.earlier, onLoad: checkoutState.loadEarlier }
            : undefined;
  const canActAsHostPerson =
    !historyOnly &&
    !offlineDemo &&
    !watchingOnly &&
    !unreachable &&
    saved.shown === undefined &&
    standing.actsAsHostPerson &&
    (standing.accessLevel === undefined || standing.accessLevel === "full") &&
    staleGate.allowProductMutations;
  const mayUseGoals =
    !historyOnly &&
    !offlineDemo &&
    !watchingOnly &&
    standing.actsAsHostPerson &&
    (standing.accessLevel === undefined || standing.accessLevel === "full");
  const threadGoal = useThreadGoal({
    transport,
    threadId,
    mode,
    enabled: mayUseGoals && props.onScreen !== false,
  });
  const [goalOpen, setGoalOpen] = useState(false);
  const goalDetail =
    threadGoal.state === "off" || threadGoal.state === "loading"
      ? undefined
      : threadGoal.state === "ready"
        ? goalRowDetail(threadGoal.goal)
        : threadGoal.state === "unsupported"
          ? GOAL_COPY.needsUpdate(formatScreenshotSafeLabel(hostLabel ?? GOAL_COPY.thisComputer))
          : GOAL_COPY.unread;
  const goalPane = useMemo(
    () =>
      goalDetail === undefined
        ? undefined
        : {
            detail: goalDetail,
            onOpen: () => {
              if (!usesInspectorColumn) setPanesOpen(false);
              setGoalOpen(true);
            },
          },
    [goalDetail, setPanesOpen, usesInspectorColumn],
  );
  const sideChatEntry = useSideChatEntry({
    transport,
    row: selected,
    enabled: canActAsHostPerson,
    hostLabel,
    onOpen: props.onOpenSideChat ?? props.onOpenThread,
    setError,
  });
  const beside = useContext(OpenBesideContext);
  const sideChatSource = selected === undefined ? undefined : sideChatSourceRow(selected);
  const workspaceView =
    hasGitCheckout && panesOpen && activePane === "review" ? "review" : "conversation";
  const liveWorkspace =
    environment.kind === "live" &&
    canActAsHostPerson &&
    props.onScreen !== false &&
    livePage !== undefined;
  useEffect(() => {
    if (
      !liveWorkspace ||
      !transport ||
      !threadId ||
      !mode ||
      !hostId ||
      !nativeAppActivity.isActive()
    )
      return;
    void phoneWorkspace(transport, hostId, {
      kind: "workspace",
      action: "visit",
      mode,
      threadId,
      view: workspaceView,
    });
  }, [hostId, mode, threadId, liveWorkspace, transport, workspaceView]);
  const continueOnDesktop = useMemo(() => {
    if (
      !canActAsHostPerson ||
      transport === undefined ||
      hostId === undefined ||
      threadId === undefined ||
      mode === undefined ||
      identity === undefined
    )
      return undefined;
    const computer = formatScreenshotSafeLabel(hostLabel ?? t("your computer"));
    const send = async (
      location: {
        readonly turnId?: string;
        readonly message?: ContinuationMessage;
        readonly diff?: {
          readonly checkoutId: string;
          readonly path: string;
          readonly line?: ContinuationLine;
        };
      },
      draftText?: string,
    ) => {
      if (!guard.isSelected(identity) || !nativeAppActivity.isActive()) return;
      if (draftText !== undefined && promptNow.current !== draftText) {
        Alert.alert(t("Your draft changed"), t("Try again to include the current text."));
        return;
      }
      const result = await guard.guarded(identity, () =>
        requestDesktopContinuation(transport, hostId, { mode, threadId, ...location }, draftText),
      );
      if (result.status === "stale" || !nativeAppActivity.isActive()) return;
      if (result.status === "done" && result.value === "offered") {
        desktopOfferSent(computer, draftText !== undefined, () => confirm(location));
      } else {
        Alert.alert(
          t("Couldn’t continue on desktop"),
          result.status === "done" && result.value === "no-window"
            ? t`Open an Octant window on ${computer} and try again.`
            : t`Check the connection to ${computer} and that this location is still available in the latest Octant.`,
        );
      }
    };
    const confirm = (location: Parameters<typeof send>[0] = {}) => {
      if (!guard.isSelected(identity) || !nativeAppActivity.isActive()) return;
      confirmDesktopOffer({
        computer,
        currentDraft: () => promptNow.current,
        send: (text) => void send(location, text),
      });
    };
    return confirm;
  }, [canActAsHostPerson, guard, hostId, hostLabel, identity, mode, threadId, transport]);
  const continueTurn = useMemo(
    () =>
      continueOnDesktop === undefined
        ? undefined
        : (turnId: string, message: ContinuationMessage) =>
            void continueOnDesktop({ turnId, message }),
    [continueOnDesktop],
  );
  const [replyOffset, setReplyOffset] = useState<{ turnId: string | undefined; offset: number }>();
  const onReplyOffset = useCallback(
    (offset: number) => setReplyOffset({ turnId: props.focusTurnId, offset }),
    [props.focusTurnId],
  );
  const focus = useContext(ThreadViewsContext)?.focus;
  const library =
    !unreached && !saved.shown && selected
      ? composerInserts?.(
          transport,
          standing,
          {
            id: `${selected.mode}:${selected.threadId}`,
            page: livePage,
          },
          focus,
        )
      : undefined;
  // The pill speaks for a live page over its composer, and for no other.
  const pillHidden = historyOnly || unreached;
  const visualTurns = useMemo(() => {
    if (offlineDemo || transport === undefined) return [];
    if (mode === THREAD_ROUTE.text)
      return (
        shownFolderlessThread?.turns.map((turn) => ({
          id: String(turn.id),
          startedAt: turn.createdAt,
        })) ?? []
      );
    if (mode === THREAD_ROUTE.folder)
      return (
        folderState.turns?.map((turn) => ({
          id: String(turn.turnId),
          startedAt: turn.acceptedAt,
        })) ?? []
      );
    return (
      checkoutState.conversation?.turns.map((turn) => ({
        id: turn.operationId,
        startedAt: turn.startedAt,
      })) ?? []
    );
  }, [
    mode,
    offlineDemo,
    transport,
    shownFolderlessThread?.turns,
    folderState.turns,
    checkoutState.conversation?.turns,
  ]);
  const threadLinks = useThreadLinks(allThreadRows, hostId, props.onOpenThread);
  const transcriptRows = useThreadTranscriptRows({
    threadLinks,
    agentLabels: historyOnly ? undefined : library?.agentLabels,
    toolsOff,
    awaitingLiveRead,
    onContinueOnDesktop: continueTurn,
    ...(props.focusTurnId === undefined
      ? {}
      : {
          focus: {
            turnId: props.focusTurnId,
            message: props.focusMessage,
            visualId: props.focusVisualId,
            onReplyOffset,
          },
        }),
    // A read like the transcript's own, so the demo's sample thread draws its picture too.
    ...(historyOnly || transport === undefined || mode === undefined || threadId === undefined
      ? {}
      : { attachments: { transport, mode, threadId } }),
    // A paired transport can deliver a connector app even when the phone
    // reaches the computer only through its relay.
    ...(historyOnly ||
    offlineDemo ||
    saved.shown !== undefined ||
    props.onScreen === false ||
    transport === undefined ||
    threadId === undefined
      ? {}
      : { connectorApps: { transport, origin: selectedOrigin, threadId } }),
    ...(historyOnly || offlineDemo || !transport || !standing.actsAsHostPerson || watchingOnly
      ? {}
      : { toolRecordsTransport: transport }),
    // A saved page is read: nothing on it can be acted on.
    allowProductMutations:
      !historyOnly && saved.shown === undefined && staleGate.allowProductMutations,
    textState: { ...textState, view: unavailable ? undefined : shownFolderlessThread },
    earlier,
    checkoutConversation:
      saved.shown?.mode === THREAD_ROUTE.checkout
        ? saved.shown.conversation
        : checkoutState.conversation,
    modelOptions: models.options,
    providerDirectory: models.providerDirectory,
    ...(historyOnly ||
    offlineDemo ||
    transport === undefined ||
    !hasGitCheckout ||
    saved.shown !== undefined
      ? {}
      : { onOpenReview: () => openPanes("review") }),
    ...(!historyOnly && citedFilesReady && saved.shown === undefined
      ? { onOpenCitedFile: (path: string) => void citedFiles.open(path) }
      : {}),
    replyDetail: replyDetail.level,
    stopInPill: pillHidden ? undefined : usageLimitStop?.id,
    turnActionsFor: !historyOnly && saved.shown === undefined ? turnActionsFor : NO_TURN_ACTIONS,
    folderTurns: saved.shown?.mode === THREAD_ROUTE.folder ? saved.shown.turns : folderState.turns,
  });
  // Set below, once it is known what floats over the transcript.
  const listTop = useRef(0);
  const finder = useFindInThread({
    scope:
      !identity ||
      unavailable ||
      fullView ||
      props.onScreen === false ||
      hostHealth === "unauthorized"
        ? undefined
        : JSON.stringify([identity, props.focusNonce]),
    list: listRef,
    top: listTop,
    rows: transcriptRows,
    earlier,
  });
  const {
    awayFromEnd,
    restoring,
    changes,
    noteScroll,
    dismiss: dismissCatchUp,
    latest,
  } = useThreadReading({
    thread: hostHealth === "unauthorized" ? "" : (identity ?? ""),
    positions: readingPositions,
    rows: transcriptRows,
    list: listRef,
    listTop,
    earlier,
    visible: !unavailable && !fullView && props.onScreen !== false,
    held: fromMemory,
    live:
      !unavailable &&
      selectedHost !== undefined &&
      hostHealth === "ready" &&
      transport !== undefined &&
      livePage !== undefined &&
      !(mode === THREAD_ROUTE.checkout && checkoutState.conversation?.hasLater),
    focused: finder.open || props.focusTurnId !== undefined || props.decisionReview !== undefined,
    reduceMotion,
  });
  // A search hit lands on its turn once that turn has been read.
  const focusIndex = transcriptRows.findIndex((row) => row.focused);
  const replyTop =
    (props.focusVisualId !== undefined || props.focusMessage?.role === "assistant") &&
    replyOffset?.turnId === props.focusTurnId
      ? (replyOffset?.offset ?? 0)
      : 0;
  const focusToken =
    props.focusTurnId === undefined
      ? undefined
      : `${props.focusTurnId}:${String(props.focusNonce ?? 0)}:${props.focusMessage?.contentId ?? props.focusVisualId ?? ""}:${replyTop}`;
  const landed = useRef<string | undefined>(undefined);
  // The thread opened again from its row after a search hit (or tapped again
  // in an iPad column): once the newest page is in, the reader is taken to its
  // end, as a freshly opened thread starts there.
  const lastFocus = useRef(props.focusTurnId);
  const lastFocusNonce = useRef(props.focusNonce);
  const toNewest = useRef(false);
  const shownPage = checkoutState.conversation;
  useEffect(() => {
    const focusCleared = lastFocus.current !== undefined && props.focusTurnId === undefined;
    const rowRetapped =
      props.focusTurnId === undefined &&
      props.focusNonce !== undefined &&
      props.focusNonce !== lastFocusNonce.current;
    lastFocus.current = props.focusTurnId;
    lastFocusNonce.current = props.focusNonce;
    if (!focusCleared && !rowRetapped) return;
    dismissCatchUp();
    // The same hit tapped again later jumps to it again.
    landed.current = undefined;
    // A checkout may need to load the newest page before scrolling to the end.
    // Other transcripts already contain the latest turn.
    if (mode === THREAD_ROUTE.checkout) {
      if (shownPage !== undefined && !shownPage.hasLater) {
        toNewest.current = false;
        void listRef.current?.scrollToEnd({ animated: false });
      } else {
        toNewest.current = true;
      }
    } else {
      void listRef.current?.scrollToEnd({ animated: false });
    }
  }, [dismissCatchUp, mode, props.focusNonce, props.focusTurnId, shownPage]);
  useEffect(() => {
    if (!toNewest.current || shownPage === undefined || shownPage.hasLater) return;
    toNewest.current = false;
    void listRef.current?.scrollToEnd({ animated: false });
  }, [shownPage]);
  // A search hit opened in this screen is in the conversation, so a full
  // view (the Browser) gives way to it — even if it is the same hit tapped again.
  useEffect(() => {
    if (props.focusTurnId === undefined) return;
    setViewFloating(false);
    setSurface("conversation");
  }, [props.focusNonce, props.focusTurnId]);
  const openedDiff = useRef<string | undefined>(undefined);
  useEffect(() => {
    const diff = props.focusDiff;
    if (
      !diff ||
      fromMemory ||
      openedDiff.current === diff.requestId ||
      props.onScreen === false ||
      !checkoutState.thread ||
      mode !== THREAD_ROUTE.checkout ||
      String(checkoutState.thread.id) !== threadId
    )
      return;
    openedDiff.current = diff.requestId;
    if (!hasGitCheckout || String(checkoutState.thread.checkoutId) !== String(diff.checkoutId)) {
      setError(t("The checkout changed. This diff is no longer available."));
      return;
    }
    setReviewFocus(diff);
    openPanes("review");
  }, [
    checkoutState.thread,
    fromMemory,
    hasGitCheckout,
    mode,
    threadId,
    openPanes,
    props.focusDiff,
    props.onScreen,
  ]);
  // A saved visual can outlive its prompt. Open that search hit directly
  // in Artifacts, once per request, using the ordinary paired read.
  const openedArtifact = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      props.focusVisualId === undefined ||
      props.focusTurnId !== undefined ||
      props.onScreen === false
    )
      return;
    const key = `${identity}:${props.focusVisualId}:${props.focusNonce ?? 0}`;
    if (openedArtifact.current === key) return;
    openedArtifact.current = key;
    setOpeningCanvas({ canvasId: props.focusVisualId });
    setCanvasesOpen(true);
  }, [identity, props.focusVisualId, props.focusTurnId, props.focusNonce, props.onScreen]);
  // A design sent from the computer opens its Canvas in the sheet at that
  // design; the sheet reads it through this pairing, as if the person had
  // chosen it there.
  const openedDesign = useRef<string | undefined>(undefined);
  useEffect(() => {
    const design = props.focusDesign;
    if (!design || openedDesign.current === design.requestId || props.onScreen === false) return;
    openedDesign.current = design.requestId;
    setOpeningCanvas({ canvasId: design.canvasId, blockId: design.blockId });
    setCanvasesOpen(true);
  }, [props.focusDesign, props.onScreen]);
  // The thread on screen is named to the push module, so a completion about it
  // is listed without a banner; an approval about it still shows one.
  const openThreadId = selected?.threadId;
  useForegroundThread(mobileNotificationPort, hostId, openThreadId, props.onScreen !== false);
  // A covered conversation must not consume an alert meant for the visible
  // one. Review shows the card, while Reply and Follow up focus the composer.
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  useEffect(() => {
    if (
      props.onScreen === false ||
      hostId === undefined ||
      mode === undefined ||
      openThreadId === undefined
    )
      return;
    return threadEntryFocus.subscribe({ hostId, mode, threadId: openThreadId }, (focus) => {
      dismissCatchUp();
      setViewFloating(false);
      setSurface("conversation");
      if (focus === "review" && mode === THREAD_ROUTE.checkout) openPanes("review");
      else if (focus === "composer") setComposerFocusRequest((count) => count + 1);
      else void listRef.current?.scrollToEnd({ animated: !reduceMotion });
    });
  }, [dismissCatchUp, hostId, mode, openThreadId, props.onScreen, openPanes, reduceMotion]);

  const canSubmitPrompt = !turnControl.pending && sendOpen && prompt.trim().length > 0;
  const turnSendPreference = appearance?.preferences.whileTurnRuns ?? "steer";
  const submit = (opposite: boolean) => {
    if (!canSubmitPrompt || selected === undefined) return;
    const move =
      selected.sideChat === undefined && !fileMentionPaths.length
        ? readThreadMovePrompt(prompt, moveAndShare.computers)
        : undefined;
    if (move) {
      if (unreached) setError(MOBILE_COPY.computerUnreached);
      else if (!moveAndShare.reviewPrompt)
        setError(MOVE_COPY.notAllowed(hostLabel ?? MOVE_COPY.someComputer));
      else {
        setError(undefined);
        moveAndShare.reviewPrompt(move);
      }
      return;
    }
    const timing = turnLive ? messageTiming(turnSendPreference, opposite) : undefined;
    if (selected.mode === THREAD_ROUTE.text) {
      if (unreached) sendLater();
      else if (mayQueue) queueNow(timing);
      else void sendNow(textState.send);
    } else if (unreached) {
      sendLater();
    } else if (mayQueue) {
      queueNow(timing);
    } else {
      sendFollowUp();
    }
  };
  const triggerSubmit = () => submit(false);
  // What Send does now is read from the queue as the computer last told it.
  const sending =
    !queues || unreached || turnControl.queue === undefined
      ? undefined
      : turnSend({
          preference: turnSendPreference,
          prompt,
          carriesMore: pendingAttachments.length > 0 || unansweredMentions !== undefined,
          actsAsHostPerson: standing.actsAsHostPerson,
          queue: turnControl.queue,
        });
  const triggerOtherSubmit = () => submit(sending?.other !== undefined);
  const triggerStop = () => {
    if (selected?.mode === THREAD_ROUTE.text) {
      if (textState.activeAttempt !== undefined && staleGate.allowProductMutations)
        void textState.stop();
    } else if (turnControl.stop !== undefined) {
      void turnControl.stop();
    }
  };
  // A thread with no page of its own is read again when its computer returns.
  // Another thread or transport changes `refresh`, which reads above.
  const lastReach = useRef({ refresh, unreachable });
  // The live page replaces every row, and the list loses its end doing so while
  // a message waits below (seen on a folder thread), so a reader there is put back.
  const followReturn = useRef(false);
  useEffect(() => {
    const before = lastReach.current;
    lastReach.current = { refresh, unreachable };
    if (before.refresh !== refresh) followReturn.current = false;
    else if (before.unreachable && !unreachable && livePage === undefined) {
      followReturn.current = !awayFromEnd;
      if (!waitingForLive.current) void refresh();
    }
  }, [awayFromEnd, livePage, refresh, unreachable]);
  useEffect(() => {
    if (!followReturn.current || livePage === undefined) return;
    followReturn.current = false;
    if (restoring || props.focusTurnId !== undefined) return;
    void listRef.current?.scrollToEnd({ animated: false });
  }, [livePage, props.focusTurnId, restoring]);
  const focusedRows = focus?.rows ?? allThreadRows;
  const nextThread = useMemo(
    () =>
      nextThreadNeedingYou(focusedRows, selected, {
        // A Side Chat stands beside or over the thread it is about, already in sight.
        except: selected === undefined ? undefined : sideChatSourceRow(selected),
        reachable: (id) => {
          const known = health.find((entry) => entry.hostId === id);
          return known === undefined || known.kind === "ready";
        },
      }),
    [focusedRows, health, selected],
  );
  const justAnswered = useJustAnswered(currentRow);
  const checkedRow =
    transport !== undefined && currentLists?.has(transport) ? currentRow : undefined;
  const liveSheet =
    transport !== undefined && props.onScreen !== false && staleGate.allowProductMutations;
  const editableSheet = liveSheet && composerAccess.editable;
  const modelBusy =
    busy ||
    loading ||
    uploading ||
    turnLive ||
    turnControl.pending ||
    checkedRow?.live ||
    checkedRow?.waitingAsk;
  const earlierCheckoutPage =
    mode === THREAD_ROUTE.checkout && checkoutState.conversation?.hasLater === true;
  // Runs once the sent message, or one kept to send later, has its row. An
  // earlier checkout page waits for the newest one, which the send reads.
  const waitingCount = waiting.length;
  useEffect(() => {
    if (!followSend.current || earlierCheckoutPage) return;
    followSend.current = false;
    latest();
    // Not on `latest` itself, which is new on every render.
  }, [earlierCheckoutPage, transcriptRows, waitingCount]);
  const threadModelPicker = useThreadModelPicker({
    transport,
    identity,
    guard,
    ui,
    gate: staleGate,
    refresh,
    catalog: models.catalog,
    options: models.options,
    onServer: threadProject === undefined ? undefined : threadProject.onServer === true,
    enabled: canActAsHostPerson && editableSheet && !modelBusy,
    // A checkout page can end at a search hit, or be streaming a reply without
    // polling. Only a settled page at the newest turn can change the model.
    subject:
      mode === THREAD_ROUTE.folder &&
      folderState.thread !== undefined &&
      String(folderState.thread.id) === threadId &&
      folderState.turns !== undefined
        ? { mode, thread: folderState.thread, started: folderState.turns.length > 0 }
        : mode === THREAD_ROUTE.checkout &&
            checkoutState.thread !== undefined &&
            String(checkoutState.thread.id) === threadId &&
            checkoutState.looksForNewTurn
          ? {
              mode,
              thread: checkoutState.thread,
              started: checkoutState.turns?.some((turn) => turn.status === "completed") === true,
            }
          : undefined,
  });
  useEffect(() => {
    setFolderlessModelOpen(false);
    setAttachOpen(false);
    setDetailsOpen(false);
    setFollowOpen(false);
    setLevelOpen(false);
    threadModelPicker.sheet.onClose();
  }, [draftKey, sheetSession, transport, liveSheet]);
  useThreadSheet({
    thread: draftKey,
    session: sheetSession,
    transport,
    // Only the main stage moves onto the phone stack.
    active: liveSheet && props.stageBar?.onCloseBeside === undefined,
    open: folderlessModelOpen
      ? { kind: "folderless", choice: textState.modelChoice, search: modelSearch }
      : threadModelPicker.draft
        ? { kind: "model", draft: threadModelPicker.draft, search: modelSearch }
        : attachOpen
          ? { kind: "attach" }
          : levelOpen
            ? { kind: "level" }
            : detailsOpen
              ? { kind: "details" }
              : undefined,
    restore: (sheet) => {
      if (historyOnly)
        return (checkingFolderlessThread || fromMemory) && !error ? "pending" : undefined;
      if (sheet.kind === "details") {
        setDetailsOpen(true);
        return;
      }
      if (!editableSheet || saved.shown !== undefined) return;
      if (!threadChoice && !error) return "pending";
      if (!threadChoice || String(threadChoice.id) !== threadId) return;
      if (sheet.kind === "level") {
        if (canActAsHostPerson && mode !== THREAD_ROUTE.text) setLevelOpen(true);
        return;
      }
      if (!models.loaded) return "pending";
      if (sheet.kind === "attach") {
        if (!turnLive && attachProps.onPressAttach) setAttachOpen(true);
        return;
      }
      if (models.error) return;
      if (sheet.kind === "folderless" && mode === THREAD_ROUTE.text) {
        if (sheet.choice) textState.restoreModelChoice(sheet.choice);
        modelSearch.current = sheet.search.current;
        setFolderlessModelOpen(true);
      } else if (sheet.kind === "model" && threadModelPicker.restore(sheet.draft)) {
        modelSearch.current = sheet.search.current;
      }
    },
  });
  function modelUnavailable() {
    if (threadModelPicker.open) return undefined;
    if (offlineDemo) return t("Changing this thread’s model requires a live computer.");
    if (!liveSheet || saved.shown !== undefined) return t("Reconnect to change the model.");
    if (!canActAsHostPerson || !composerAccess.editable)
      return t("Changing the model requires Full access.");
    if (earlierCheckoutPage)
      return t("You’re reading an earlier page. Tap Jump to latest to change the model.");
    if (checkedRow?.waitingAsk || checkedRow?.live === "needs-input")
      return t("Answer the pending request before changing the model.");
    if (turnLive || checkedRow?.live)
      return t("Wait for this turn to finish before changing the model.");
    if (modelBusy) return t("Wait for the thread to finish updating.");
    if (threadModelPicker.inactive) return t("Only active threads can change models.");
    if (models.error) return t("The computer’s models couldn’t be loaded.");
    if (!models.loaded) return t("The computer’s models are still loading.");
    if (!threadProject) return t("The project’s location is unavailable.");
    return t("No other models or settings are available for this thread.");
  }
  const linkedPull =
    checkedRow === undefined || saved.shown !== undefined
      ? selected?.pullRequests
      : checkedRow.pullRequests;
  const failingPull =
    !offlineDemo &&
    props.onOpenPullRequest !== undefined &&
    checkedRow?.mode === THREAD_ROUTE.checkout &&
    checkedRow.pullRequests?.checks === "failing" &&
    (checkedRow.pullRequests.state === "open" || checkedRow.pullRequests.state === "draft")
      ? checkedRow.pullRequests
      : undefined;
  const question =
    !offlineDemo &&
    (checkedRow?.waitingAsk?.question === true ||
      textState.activeAttempt?.pendingQuestion !== undefined);
  // A folderless or folder turn waits only on the person. A checkout turn can also be held
  // by the computer, so there an ask must stand before it says so.
  const turnHeld =
    textState.activeAttempt?.outcome === "waiting" ||
    runningFolderTurn?.status === "waiting" ||
    runningCheckoutTurn?.status === "waiting";
  const needsPerson =
    turnLive &&
    (question ||
      checkedRow?.waitingAsk !== undefined ||
      (turnHeld && mode !== THREAD_ROUTE.checkout));
  const pillState = workingPill({
    live: turnLive,
    sending: busy,
    queued: textState.activeAttempt?.outcome === "queued",
    needsPerson,
    parked: turnHeld,
    usageLimitLabel: usageLimitPill?.label,
    retryLabel: harnessRetry,
  });
  const pillShown = !pillHidden && pillState !== undefined;
  const requestLabel =
    needsPerson && !usageLimitPill
      ? checkedRow?.waitingAsk?.label
        ? formatScreenshotSafeLabel(tShared(checkedRow.waitingAsk.label))
        : question
          ? t("Question")
          : undefined
      : undefined;
  const pillLabel = requestLabel
    ? [MOBILE_COPY.needsAttention, requestLabel].join(" · ")
    : mode !== THREAD_ROUTE.text && subagentsWorking > 0 && pillState?.label === MOBILE_COPY.working
      ? MOBILE_COPY.waitingOnSubagents(subagentsWorking)
      : (pillState?.label ?? MOBILE_COPY.working);
  const pillSpoken = turnLive ? usageLimitPill?.spoken : undefined;
  const onScreen = props.onScreen !== false;
  usePublishThreadSearch({
    identity:
      onScreen &&
      identity !== undefined &&
      !historyOnly &&
      !offlineDemo &&
      transport !== undefined &&
      hostHealth === "ready" &&
      !selected?.sideChat &&
      props.stageBar?.onCloseBeside === undefined
        ? JSON.stringify([identity, routinesProjectId, checkoutState.thread?.checkoutId])
        : undefined,
    row: selected,
    changes: hasGitCheckout,
    files:
      routinesProjectId !== undefined &&
      (mode === THREAD_ROUTE.checkout || mode === THREAD_ROUTE.folder),
    actions: threadTools.includes("actions") && !watchingOnly && staleGate.allowProductMutations,
    openPane: openPanes,
    openActions: () => {
      setPanesOpen(false);
      setOpenTool("actions");
    },
  });
  useKeepScreenOn(
    appearance?.preferences.keepScreenOn === true && onScreen && turnLive && !needsPerson,
  );
  // Whether a held checkout turn waits on the person is in the thread list, which
  // is read again after a reconnect. Until then the pill's word is a guess.
  const pillGuesses =
    mode === THREAD_ROUTE.checkout &&
    turnHeld &&
    usageLimitPill === undefined &&
    currentRow !== undefined &&
    checkedRow === undefined;
  const newestCheckoutTurn = checkoutState.conversation?.turns.at(-1);
  const newestFolderTurn = folderState.turns?.at(-1);
  useTurnAnnouncements({
    thread: draftKey,
    onScreen,
    live: livePage === undefined || earlierCheckoutPage ? undefined : turnLive,
    words: pillShown && !pillGuesses ? (pillSpoken ?? pillLabel) : undefined,
    ending:
      mode === THREAD_ROUTE.text
        ? turnEnding(runningFolderlessTurn?.attempts.at(-1)?.outcome, undefined)
        : mode === THREAD_ROUTE.folder
          ? turnEnding(newestFolderTurn?.status, newestFolderTurn?.failure?.message)
          : turnEnding(
              newestCheckoutTurn?.status,
              newestCheckoutTurn?.failure?.message,
              newestCheckoutTurn?.stopRequested,
            ),
  });
  const savedWhen =
    unavailable || saved.shown === undefined || saved.savedAt === undefined
      ? undefined
      : relativeTimeLabel(saved.savedAt);
  const connection = threadConnectionNotice({
    health: hostHealth,
    phoneOffline: connectionStatus.kind === "offline",
    behind:
      textState.reconnecting || liveReadsFailing
        ? "reply"
        : connectionStatus.kind === "waiting-to-retry" || (accessHeld && standing.checking !== true)
          ? "session"
          : undefined,
    settling: firstConnection,
    computer: hostLabel ?? MOBILE_COPY.connectionAnyComputer,
    saved: savedWhen,
    sendsWait: unreached,
    readOnly: toolsOff,
    mayRetry: !historyOnly && !offlineDemo && selectedOrigin !== undefined,
  });
  const errorShown = unavailable || transcriptRows.length === 0 ? undefined : error;
  useNoticeAnnouncement(errorShown, onScreen);
  useNoticeAnnouncement(turnControl.sentWords, onScreen);
  useNoticeAnnouncement(selected === undefined ? undefined : connection?.title, onScreen);
  const showChanges =
    !historyOnly &&
    changes !== undefined &&
    (changes.length > 0 || question || failingPull !== undefined);
  const onOpenThread = props.onOpenThread;
  const senderThreads = useMemo<SenderThreads>(() => {
    const listed = (id: string | undefined, onShownComputer: boolean) =>
      id === undefined
        ? undefined
        : allThreadRows.find(
            (row) => (row.hostId === hostId) === onShownComputer && String(row.threadId) === id,
          );
    // An agent on another computer sends its thread's id as its own word, so
    // that id never names a thread of the computer the transcript is from.
    const find = ({ kind, threadId: id }: MessageThread) =>
      (kind === "computer" ? undefined : listed(id, true)) ?? listed(id, false);
    const readerProjectId = listed(threadId, true)?.projectId;
    return {
      reading: threadId,
      place: (from) => {
        const row = find(from);
        return {
          projectId: readerProjectId,
          ...(row === undefined
            ? {}
            : {
                thread: {
                  title: row.title,
                  ...(row.hostId === hostId
                    ? { projectId: row.projectId, projectName: projectName(row) }
                    : {}),
                },
              }),
        };
      },
      open: (from) => {
        const row = find(from);
        if (row !== undefined) onOpenThread(row);
      },
    };
  }, [allThreadRows, hostId, onOpenThread, projectName, threadId]);
  const [waitingForAnswer, setWaitingForAnswer] = useState(false);
  const [answerFocus, setAnswerFocus] = useState<AnswerFocus>();
  const answering = answerFocus === "keyboard";
  const [inserting, setInserting] = useState(false);
  const inserts = editableSheet ? library : undefined;
  const agentMentionScope =
    inserts && selected && !offlineDemo && !threadProject?.onServer
      ? { mode: selected.mode, threadId: selected.threadId }
      : undefined;
  useThreadKeyboardShortcuts(
    {
      nextWaitingThread:
        props.decisionReview?.onPress ??
        (nextThread === undefined ? undefined : () => onOpenThread(nextThread)),
      toggleInspector:
        historyOnly || offlineDemo || transport === undefined || saved.shown !== undefined
          ? undefined
          : () => setPanesOpen(!panesOpen),
      stopTurn: historyOnly ? undefined : triggerStop,
      send:
        !historyOnly &&
        !inserting &&
        answerFocus === undefined &&
        (mode === THREAD_ROUTE.text || (!busy && !threadModelPicker.sheet.visible))
          ? triggerOtherSubmit
          : undefined,
    },
    // A thread opened beside the main one leaves the keys to the main thread,
    // or Command-Return there would send this one's draft.
    props.stageBar?.onCloseBeside === undefined,
  );
  const [composerFocused, setComposerFocused] = useState(false);
  const canSuggest =
    composerFocused &&
    props.onScreen !== false &&
    prompt === "" &&
    pendingAttachments.length === 0 &&
    sendOpen &&
    !unreached &&
    hostHealth === "ready" &&
    !busy &&
    !turnControl.pending &&
    !turnLive &&
    !answering &&
    saved.shown === undefined &&
    !toolsChangedNow &&
    !outputLimitHit &&
    !resumeOffer &&
    checkedRow !== undefined &&
    !checkedRow.live &&
    !checkedRow.waitingAsk &&
    !(mode === THREAD_ROUTE.checkout && checkoutState.conversation?.hasLater);
  // Retire an outstanding read on any change of pairing, page or journal position.
  const sequence = checkedRow?.lastSequence;
  const predictionScope = JSON.stringify([
    draftKey,
    selectedHost?.keyId,
    conversationRefreshKey,
    sequence,
  ]);
  const readPrediction = useCallback(async () => {
    if (!transport || !mode || !threadId) return undefined;
    const prediction = await readMobileNextMessages(transport, mode, threadId);
    return { scope: predictionScope, prediction };
  }, [transport, mode, threadId, predictionScope]);
  const predicted = usePolledResource(readPrediction, {
    enabled: canSuggest,
    intervalMs: 15_000,
  }).value;
  const prediction =
    canSuggest && predicted?.scope === predictionScope ? predicted.prediction : undefined;
  // On the stage the title and Since last visit share one floating layer.
  // Reserve their expanded height inside the list so folding them never moves
  // the turn being read.
  const [typing, setTyping] = useState(false);
  const [foot, setFoot] = useState<FootSize>({ width: 0, height: 0 });
  const [messageBox, setMessageBox] = useState(0);
  const reading = props.stageBar !== undefined && (awayFromEnd || typing || answering) && !fullView;
  const stageBarTopInset = props.stageBar?.topInset ?? 0;
  const barHeight = props.stageBar === undefined ? 0 : stageBarTopInset + STAGE_BAR_HEIGHT;
  const catchUpHeight = props.stageBar === undefined ? 0 : CATCH_UP_HEIGHT;
  const transcriptTop = barHeight + (showChanges ? catchUpHeight : 0);
  // A turn shown from its start on return lands just before Since last visit
  // appears over it.
  listTop.current = barHeight + catchUpHeight + 12;
  const picture = appearance?.preferences.picture ?? "plain";
  useEffect(() => {
    if (focusIndex < 0 || focusToken === undefined) return;
    if (landed.current === focusToken) return;
    landed.current = focusToken;
    void listRef.current?.scrollToIndex({
      index: focusIndex,
      viewOffset: transcriptTop + 12 - replyTop,
      animated: !reduceMotion,
    });
  }, [focusIndex, focusToken, transcriptTop, reduceMotion, replyTop]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        shell: { flex: 1, backgroundColor: "transparent" },
        scroll: { flex: 1 },
        details: {
          gap: mobileSpacing.md,
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.xl,
        },
        // Left and right, not horizontal: the list's browser build passes
        // this style to the page as it is.
        content: {
          paddingLeft: mobileSpacing.md,
          paddingRight: mobileSpacing.md,
          // Under the floating bar the transcript starts below it.
          paddingTop: transcriptTop + mobileSpacing.sm,
          paddingBottom: mobileSpacing.xl,
          gap: mobileSpacing.sm,
          flexGrow: 1,
          maxWidth: STAGE_COLUMN_WIDTH,
          width: "100%",
          alignSelf: "center",
          // The browser build's list is not a flex row's child, so it centres
          // by its margins: without them a wide stage held the transcript at
          // its leading edge under a centred composer.
          marginLeft: "auto",
          marginRight: "auto",
        },
        hiddenComposer: { display: "none" },
        composerColumn: {
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
        },
        help: {
          color: colors.textSecondary,
          paddingHorizontal: mobileSpacing.md,
          lineHeight: 20,
        },
        error: { ...typography.detail, color: colors.danger },
        connectionStatus: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
        },
        // A plain line over the composer. The transcript's own lines have its inset.
        composerNotice: {
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.xs,
        },
        toolsOffNote: {
          gap: mobileSpacing.xs,
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.xs,
        },
        viewBar: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          minHeight: MIN_TARGET + mobileSpacing.xs,
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.xs,
        },
        viewReturn: {
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          minHeight: 30,
          paddingLeft: 6,
          paddingRight: 10,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStroke,
          backgroundColor: colors.glassFillThin,
        },
        viewReturnLabel: {
          color: colors.accent,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        viewName: {
          flex: 1,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        viewFloat: {
          width: MIN_TARGET,
          height: MIN_TARGET,
          alignItems: "center",
          justifyContent: "center",
          marginRight: -mobileSpacing.sm,
        },
        stage: { flex: 1 },
        jumpPlace: {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          alignItems: "center",
        },
        // No height of its own, so the fade over the transcript takes no touch.
        footFade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 0 },
        listEnds: { gap: mobileSpacing.sm },
        floatingView: {
          position: "absolute",
          top: transcriptTop + mobileSpacing.sm,
          right: mobileSpacing.md,
          width: 148,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStrokeStrong,
          // Solid, not glass: the card sits over transcript text, and a see-through
          // fill let that text show through the page picture and its label.
          backgroundColor: colors.surfaceElevatedSolid,
          shadowColor: colors.shadow,
          shadowOpacity: 0.25,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 6 },
          elevation: 6,
        },
        floatingInner: {
          borderRadius: radii.md,
          overflow: "hidden",
        },
        floatingHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: 8,
        },
        floatingLabel: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontWeight: "500",
        },
        floatingClose: {
          width: MIN_TARGET,
          height: MIN_TARGET,
          alignItems: "center",
          justifyContent: "center",
        },
      }),
    [colors, transcriptTop],
  );

  const inspectorPanel =
    historyOnly || offlineDemo || transport === undefined || selected === undefined ? null : (
      <View
        style={{ flex: 1, backgroundColor: "transparent" }}
        testID="mobile-thread-inspector-panel"
      >
        <View
          style={{
            minHeight: (props.stageBar?.inspectorInset ?? 0) + STAGE_BAR_HEIGHT,
            paddingTop: props.stageBar?.inspectorInset ?? 0,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: mobileSpacing.md,
          }}
        >
          <Text
            style={{
              color: colors.textPrimary,
              fontSize: typography.body.fontSize,
              fontWeight: "600",
            }}
          >
            {MOBILE_COPY.threadViewsAndPanes}
          </Text>
          <IconButton
            accessibilityLabel={MOBILE_COPY.threadInspectorClose}
            iconSize={17}
            name="close"
            onPress={() => setPanesOpen(false)}
            size={32}
            testID="mobile-thread-inspector-close"
          />
        </View>
        <ThreadPanesContent
          paths={panePaths}
          besideThread
          agents={threadAgents}
          onOpenAgents={() => setAgentsOpen(true)}
          hostLabel={hostLabel}
          hasGitCheckout={hasGitCheckout}
          focusDiff={reviewFocus}
          goal={goalPane}
          onContinueOnDesktop={continueOnDesktop}
          activePane={activePane}
          checkoutThread={
            selected.mode === THREAD_ROUTE.checkout ? checkoutState.thread : undefined
          }
          initialPane={initialPane}
          mode={selected.mode}
          onOpenCanvases={() => setCanvasesOpen(true)}
          onOpenPullRequest={
            props.onOpenPullRequest === undefined
              ? undefined
              : (target) => {
                  props.onOpenPullRequest?.({ hostId: selected.hostId, target });
                }
          }
          onOpenTool={(tool) => {
            setOpenTool(tool);
          }}
          onOpenView={(view) => {
            openSurface(view);
          }}
          onSelectPane={setActivePane}
          onServer={threadProject?.onServer === true}
          watchingOnly={watchingOnly}
          actsAsHostPerson={standing.actsAsHostPerson}
          {...(confirmCodeOperation === undefined ? {} : { confirmCodeOperation })}
          threadId={selected.threadId}
          tools={threadTools}
          transport={transport}
          views={surfaces.filter((entry) => entry.id !== "conversation")}
          visible={panesOpen}
          folderProjectId={routinesProjectId}
        />
      </View>
    );

  useEffect(() => {
    if (inspectorHost === undefined) return;
    return () => {
      inspectorHost.setContent(null);
    };
  }, [inspectorHost]);

  useEffect(() => {
    if (inspectorHost === undefined) return;
    if (usesInspectorColumn && panesOpen && inspectorPanel !== null) {
      inspectorHost.setContent(inspectorPanel);
    } else {
      inspectorHost.setContent(null);
    }
  }, [
    activePane,
    historyOnly,
    hasGitCheckout,
    hostLabel,
    checkoutState.thread,
    colors,
    continueOnDesktop,
    reviewFocus,
    goalPane,
    initialPane,
    inspectorHost,
    offlineDemo,
    panePaths,
    panesOpen,
    props.onOpenPullRequest,
    routinesProjectId,
    selected?.hostId,
    selected?.mode,
    selected?.threadId,
    stageBarTopInset,
    surfaces,
    threadAgents.liveTasks,
    threadAgents.refused,
    threadAgents.subagents,
    threadAgents.unanswered,
    threadTools,
    transport,
    usesInspectorColumn,
    watchingOnly,
  ]);

  if (selected === undefined) {
    return (
      <View style={styles.shell}>
        <ScreenHeader title={MOBILE_SCREEN_TITLES.thread} />
        <Text style={styles.help}>{MOBILE_COPY.threadEmpty}</Text>
      </View>
    );
  }

  const coordinatorRow =
    selected.coordinatorThreadId === undefined
      ? undefined
      : allThreadRows.find(
          (row) =>
            row.hostId === selected.hostId &&
            row.mode === selected.mode &&
            row.threadId === selected.coordinatorThreadId &&
            row.restored !== true,
        );
  const routineScope = {
    computer: hostLabel,
    project: threadProject?.name,
    thread: selected.title,
    coordinator: isCoordinator,
    watchingOnly,
    actsAsHostPerson: standing.actsAsHostPerson,
    connected: transport !== undefined && !unreachable && staleGate.allowProductMutations,
    onRefresh: () => void refresh(),
    onDetails: () => setDetailsOpen(true),
    onCoordinator:
      coordinatorRow === undefined
        ? undefined
        : () => {
            setDetailsOpen(false);
            props.onOpenThread(coordinatorRow);
          },
  };
  const title = unavailable
    ? MOBILE_SCREEN_TITLES.thread
    : selected.sideChat === undefined
      ? formatScreenshotSafeLabel(selected.title)
      : SIDE_CHAT_COPY.about(formatScreenshotSafeLabel(selected.sideChat.title));
  const projectLabel = projectName(selected);
  const project = projectLabel === undefined ? undefined : formatScreenshotSafeLabel(projectLabel);
  const effortLabel = chosenReasoningLabel(selectedModel?.settings, textState.modelOptionValues);
  const currentModel =
    threadChoice === undefined
      ? undefined
      : providerMeta(models.options, models.providerDirectory, threadChoice);
  const threadEffort = chosenReasoningLabel(
    attachmentModel?.settings,
    (mode === THREAD_ROUTE.folder ? folderState.thread : checkoutState.thread)?.modelOptionValues ??
      {},
  );
  const threadModel =
    currentModel === undefined || threadEffort === undefined
      ? currentModel
      : {
          ...currentModel,
          modelLabel: `${currentModel.modelLabel} · ${threadEffort}`,
          fullLabel: `${currentModel.fullLabel} · ${threadEffort}`,
        };
  const modelLabel =
    selectedModel === undefined
      ? (currentModel?.modelLabel ?? MOBILE_COPY.modelHostOnly)
      : effortLabel === undefined
        ? selectedModel.label
        : `${selectedModel.label} · ${effortLabel}`;
  // The mode the next turn runs under, named where the turn is written. A
  // restricted session is shown no mode, as the panel itself shows it none.
  const levelSubject =
    selected.mode === THREAD_ROUTE.checkout && checkoutState.thread !== undefined
      ? ({ mode: THREAD_ROUTE.checkout, thread: checkoutState.thread } as const)
      : selected.mode === THREAD_ROUTE.folder && folderState.thread !== undefined
        ? ({ mode: THREAD_ROUTE.folder, thread: folderState.thread } as const)
        : undefined;
  const levelLabel =
    levelSubject === undefined || offlineDemo || !standing.actsAsHostPerson
      ? undefined
      : tShared(accessLevelName(mobileThreadLevel(levelSubject)));
  // At Full access outside content makes a tool ask only under Strict, so it is
  // told in the thread's details there and takes no room over the composer.
  const atFullAccess =
    levelSubject !== undefined && mobileThreadLevel(levelSubject) === "full-access";
  const hasGroundPicture = hasActiveGroundPicture({
    picture,
    customImageUri: appearance?.preferences.customImageUri,
    increasedContrast,
  });

  const standaloneInspector =
    usesInspectorColumn && inspectorHost === undefined && panesOpen && inspectorPanel !== null;
  // What blocks the pull request leads, since a phone's bar cuts the line's end.
  const pullMarks =
    linkedPull === undefined ? undefined : threadPullRequestMarks(linkedPull, colors);
  const headerSubtitle = [
    linkedPull === undefined ? undefined : threadPullRequestStatus(linkedPull),
    project,
    hostLabel,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
  const revealDestination = unavailable
    ? undefined
    : () => {
        Alert.alert(
          title,
          [
            project,
            hostLabel && formatScreenshotSafeLabel(hostLabel),
            linkedPull && threadPullRequestStatus(linkedPull),
          ]
            .filter(Boolean)
            .join("\n"),
        );
      };
  const openLinkedPull = () => {
    const linked = linkedPull;
    if (transport === undefined || linked === undefined || props.onOpenPullRequest === undefined) {
      setDetailsOpen(true);
      return;
    }
    if (
      linked.projectId !== undefined &&
      linked.repositoryOwner !== undefined &&
      linked.repositoryName !== undefined
    ) {
      props.onOpenPullRequest({
        hostId: selected.hostId,
        target: {
          projectId: linked.projectId,
          repositoryOwner: linked.repositoryOwner,
          repositoryName: linked.repositoryName,
          number: linked.number,
        },
      });
      return;
    }
    void listMobilePullRequests(transport).then((list) => {
      const matched =
        list.status === "ready"
          ? list.rows.find(
              (entry) =>
                entry.number === linked.number &&
                (selected.projectId === undefined ||
                  String(entry.projectId) === selected.projectId),
            )
          : undefined;
      if (matched !== undefined) {
        props.onOpenPullRequest?.({
          hostId: selected.hostId,
          target: {
            projectId: String(matched.projectId),
            repositoryOwner: matched.repositoryOwner,
            repositoryName: matched.repositoryName,
            number: matched.number,
          },
          row: matched,
          siblingRows: list.status === "ready" ? list.rows : undefined,
        });
      } else {
        setDetailsOpen(true);
      }
    });
  };
  // Use the live version even when an older host omitted the mark from its list.
  const reopenMarkedThread: ScreenHeaderAction | undefined =
    mayAct &&
    !unreachable &&
    identity !== undefined &&
    transport !== undefined &&
    levelSubject !== undefined &&
    levelSubject.thread.lifecycle !== "archived" &&
    levelSubject.thread.completedAt === undefined &&
    mobileThreadHasDoneMark(levelSubject.thread)
      ? {
          label: t("Reopen"),
          icon: "arrow-undo-outline",
          testID: "mobile-thread-reopen",
          disabled: busy || loading,
          onPress: () =>
            void runMutation({
              identity,
              guard,
              gate: staleGate,
              ui,
              failure: MOBILE_COPY.computerUnreached,
              run: () =>
                setMobileThreadRest({
                  transport,
                  row: {
                    mode: levelSubject.mode,
                    threadId: selected.threadId,
                    version: levelSubject.thread.version,
                  },
                  action: { kind: "reopen" },
                }),
              onDone: (result) => {
                if (result.status === "refused") setError(result.message);
                void refresh({ quiet: true });
                void refreshThreads();
              },
            }),
        }
      : undefined;
  const detailsAction: ScreenHeaderAction = {
    label: MOBILE_COPY.threadDetails,
    icon: "ellipsis-horizontal",
    onPress: () => setDetailsOpen(true),
    testID: "mobile-thread-details-open",
  };
  // The stage has it at the end of its title; a review has its own way on.
  const onward: ReadonlyArray<ScreenHeaderAction> =
    nextThread === undefined ||
    props.stageBar !== undefined ||
    props.decisionReview !== undefined ||
    fullView
      ? []
      : [
          {
            label: t`Open next request · ${formatScreenshotSafeLabel(nextThread.title)}`,
            icon: "arrow-forward-circle-outline",
            onPress: () => onOpenThread(nextThread),
            testID: NEXT_THREAD_ACTION,
            bar: true,
          },
        ];
  const everyHeaderAction: ReadonlyArray<ScreenHeaderAction> =
    sideChatSource !== undefined
      ? // The thread it is about has the panes and the rest; beside it, nothing leads back.
        beside?.mainKey ===
        `${sideChatSource.hostId}:${sideChatSource.mode}:${sideChatSource.threadId}`
        ? []
        : [
            {
              label: SIDE_CHAT_COPY.back,
              icon: "return-up-back-outline",
              onPress: () => props.onOpenThread(sideChatSource),
              testID: "mobile-side-chat-source",
            },
            ...onward,
          ]
      : historyOnly || transport === undefined
        ? onward
        : offlineDemo
          ? [...onward, ...moveAndShare.actions, detailsAction]
          : [
              // What a thread is opened for leads, and stands in the bar itself.
              ...(hasGitCheckout
                ? [
                    {
                      label: MOBILE_COPY.threadChanges,
                      icon: "git-branch-outline" as const,
                      onPress: () => openPanes("review"),
                      testID: "mobile-thread-changes-open",
                      bar: true,
                      // Where the panes have no column of their own, Changes is a
                      // Checkout thread's everyday one.
                      prominent: !usesInspectorColumn,
                    },
                  ]
                : []),
              ...(selected.mode === THREAD_ROUTE.text
                ? []
                : [
                    {
                      label: MOBILE_COPY.threadFiles,
                      icon: "folder-outline" as const,
                      onPress: () => openPanes("files"),
                      testID: "mobile-thread-files-open",
                      bar: true,
                    },
                  ]),
              ...onward,
              ...(reopenMarkedThread === undefined ? [] : [reopenMarkedThread]),
              ...(continueOnDesktop === undefined
                ? []
                : [
                    {
                      label: t("Continue on desktop"),
                      icon: "desktop-outline" as const,
                      testID: "mobile-continue-on-desktop",
                      onPress: () => void continueOnDesktop(),
                    },
                  ]),
              ...moveAndShare.actions,
              ...(sideChatEntry === undefined
                ? []
                : [
                    {
                      label: sideChatEntry.label,
                      icon: "chatbubbles-outline" as const,
                      testID: "mobile-side-chat-open",
                      disabled: sideChatEntry.opening,
                      onPress: sideChatEntry.open,
                    },
                  ]),
              ...(canActAsHostPerson
                ? [
                    {
                      label: t("Follow a task"),
                      icon: "notifications-outline" as const,
                      testID: "mobile-thread-follow-open",
                      onPress: () => setFollowOpen(true),
                    },
                  ]
                : []),
              ...(threadTools.includes("terminal")
                ? [
                    {
                      label: MOBILE_COPY.projectTerminalTitle,
                      icon: "terminal-outline" as const,
                      onPress: () => setOpenTool("terminal"),
                      testID: "mobile-thread-terminal-open",
                    },
                  ]
                : []),
              ...(selected.mode === THREAD_ROUTE.checkout && linkedPull !== undefined
                ? [
                    {
                      label: `${MOBILE_COPY.threadPullRequest}: ${threadPullRequestStatus(linkedPull)}`,
                      icon: "git-pull-request-outline" as const,
                      onPress: openLinkedPull,
                      testID: "mobile-thread-pull-request-open",
                    },
                  ]
                : []),
              ...(selected.mode === THREAD_ROUTE.checkout && isCoordinator
                ? [
                    {
                      label: playbooks.summaryLabel ?? t("Playbooks"),
                      icon: "play-outline" as const,
                      onPress: () => setPlaybooksOpen(true),
                      testID: "mobile-thread-playbooks-open",
                    },
                  ]
                : []),
              ...(usesInspectorColumn
                ? [
                    {
                      label: MOBILE_COPY.threadViewsAndPanes,
                      icon: "grid-outline" as const,
                      onPress: () => setPanesOpen(!panesOpen),
                      testID: "mobile-thread-inspector-toggle",
                      prominent: true,
                    },
                  ]
                : []),
              detailsAction,
            ];
  // A saved page offers no view that needs its computer. The linked pull
  // request has a saved page of its own, where the link names it whole.
  const permittedActions = everyHeaderAction.filter(
    (action) =>
      saved.shown === undefined ||
      action.testID === NEXT_THREAD_ACTION ||
      (action.testID === "mobile-thread-pull-request-open" &&
        props.onOpenPullRequest !== undefined &&
        selected.pullRequests?.projectId !== undefined &&
        selected.pullRequests.repositoryOwner !== undefined &&
        selected.pullRequests.repositoryName !== undefined),
  );

  const forkSource =
    hostHealth !== "ready" || historyOnly || selected.sideChat || saved.shown
      ? undefined
      : forkSourceRow(
          allThreadRows,
          selected,
          selected.mode === THREAD_ROUTE.text
            ? textState.view?.thread
            : selected.mode === THREAD_ROUTE.folder
              ? folderState.thread
              : checkoutState.thread,
        );
  const headerActions: ReadonlyArray<ScreenHeaderAction> = [
    ...permittedActions,
    ...(forkSource === undefined
      ? []
      : [
          {
            label: t`Back to ${formatScreenshotSafeLabel(forkSource.title)}`,
            icon: "return-up-back-outline" as const,
            testID: "mobile-fork-source",
            folds: true,
            onPress: () => props.onOpenThread(forkSource),
          },
        ]),
    ...(finder.available
      ? [
          {
            label: t("Find in thread"),
            icon: "search-outline" as const,
            onPress: finder.start,
            testID: "mobile-thread-find",
            folds: true,
          },
        ]
      : []),
  ];
  const agents =
    threadAgents.liveTasks.length || threadAgents.subagents.length ? (
      <SubagentsPill
        liveTasks={threadAgents.liveTasks}
        onPress={() => setAgentsOpen(true)}
        subagents={threadAgents.subagents}
      />
    ) : null;
  const queue = turnControl.queue;
  const queueSummary = queueSummaryWords(queue, MOBILE_COPY.queueSteering);
  const next = fullView ? null : props.decisionReview ? (
    <DecisionReviewBar {...props.decisionReview} />
  ) : nextThread === undefined ? null : props.stageBar !== undefined ? (
    <NextThreadButton
      answered={justAnswered}
      next={nextThread}
      onOpen={() => onOpenThread(nextThread)}
    />
  ) : justAnswered ? (
    <NextThreadBar next={nextThread} onOpen={() => onOpenThread(nextThread)} />
  ) : null;
  const catchUp = showChanges ? (
    <ThreadCatchUp
      changes={changes}
      question={question}
      failingPull={failingPull}
      onJump={(key) => {
        const index = transcriptRows.findIndex((row) => row.key === key);
        if (index !== -1)
          void listRef.current?.scrollToIndex({
            index,
            viewPosition: 0,
            viewOffset: transcriptTop + 12,
            animated: !reduceMotion,
          });
      }}
      onChecks={openLinkedPull}
      onQuestion={latest}
      onDismiss={dismissCatchUp}
      onStage={props.stageBar !== undefined}
    />
  ) : null;
  const header =
    props.stageBar !== undefined ? (
      <StageHeaderBar
        actions={headerActions}
        catchUp={catchUp}
        controls={props.stageBar}
        floating
        next={next}
        reading={reading}
        subtitle={headerSubtitle}
        onTitlePress={revealDestination}
        subtitleMarks={pullMarks}
        title={title}
      />
    ) : (
      <ScreenHeader
        actions={headerActions}
        subtitle={headerSubtitle}
        onTitlePress={revealDestination}
        subtitleMarks={pullMarks}
        title={title}
      />
    );
  const transcriptProps = {
    // A short thread sits against the composer, where its newest turn is.
    alignItemsAtEnd: !fullView,
    contentContainerStyle: styles.content,
    data: fullView ? [] : transcriptRows,
    // Leave the initial scroll to an explicit search or a returning reader.
    initialScrollAtEnd: props.focusTurnId === undefined && !restoring,
    keyboardOffset: insets.bottom,
    scrollEnabled: !touchingSimulator,
    maintainScrollAtEnd: !finder.open && props.focusTurnId === undefined && !restoring,
    onScroll: noteScroll,
    // The scroll indicator starts under the floating bar. iOS adds the safe area itself.
    scrollIndicatorInsets: { top: transcriptTop - stageBarTopInset },
    senderThreads,
    style: styles.scroll,
  };
  // On the stage the floating bar brings its own. A photo shows through the
  // phone's clear bar, where a fade in the page's colour would be a band.
  const topFade =
    props.stageBar === undefined && !fullView && !hasGroundPicture ? (
      <UnderBarFade top={0} />
    ) : null;
  const offersJump = awayFromEnd && !fullView && !earlierCheckoutPage;
  const measureFoot = (event: LayoutChangeEvent) => setFoot(event.nativeEvent.layout);
  // The fade and the button ride on the keyboard with the foot they stand over.
  const jumpToLatest =
    fullView || finder.open ? null : (
      <View pointerEvents="box-none" style={styles.jumpPlace}>
        {hasGroundPicture ? null : (
          <KeyboardRoom leaves={insets.bottom} style={styles.footFade}>
            <TranscriptFootFade foot={foot} underJump={offersJump} />
          </KeyboardRoom>
        )}
        {offersJump ? (
          <KeyboardRoom leaves={insets.bottom}>
            <JumpToLatest onPress={latest} />
          </KeyboardRoom>
        ) : null}
      </View>
    );
  // Outside the transcript, which opens at its newest turn.
  const notices = (
    <View style={styles.composerColumn}>
      {errorShown === undefined ? null : (
        <ResumeBar
          icon="alert-circle-outline"
          label={errorShown}
          onDismiss={() => setError(undefined)}
          testID="mobile-thread-error"
          tone="danger"
        />
      )}
      {connection === undefined ? null : (
        <ResumeBar
          action={
            connection.retry && selectedOrigin !== undefined
              ? {
                  label: MOBILE_COPY.connectionTryAgain,
                  onPress: () => resumeHost(selectedOrigin),
                }
              : undefined
          }
          detail={tShared(connection.detail)}
          icon="wifi-outline"
          label={connection.title}
          testID="mobile-thread-connection-status"
          {...(savedWhen === undefined ? {} : { detailTestID: "mobile-thread-saved-page" })}
        />
      )}
      {moveAndShare.notice === undefined ? null : (
        <ResumeBar {...moveAndShare.notice} testID="mobile-thread-move" />
      )}
    </View>
  );
  // One composer for the held page and the live one, so the field keeps its
  // words, its cursor and the keyboard as the computer answers.
  const heldAccess = fromMemory ? lastAccess : undefined;
  // Why this page only reads, once the computer has said so. Until then the
  // strip speaks for the connection.
  const accessReason =
    toolsOff ||
    (hostHealth === "ready" && !standing.checking && !accessHeld && !checkingFolderlessThread)
      ? composerAccess.reason
      : undefined;
  const runningSince =
    mode === THREAD_ROUTE.text
      ? runningFolderlessTurn?.createdAt
      : (runningFolderTurn?.acceptedAt ?? runningCheckoutTurn?.startedAt);
  const openRequest = () => {
    if (earlierCheckoutPage) {
      toNewest.current = true;
      void checkoutState.jumpToLatest();
    } else latest();
    if (!waitingForAnswer && checkedRow?.waitingAsk) {
      const ask = checkedRow.waitingAsk;
      Alert.alert(
        formatScreenshotSafeLabel(tShared(ask.label)),
        [
          [project, hostLabel].filter(Boolean).join(" · "),
          ask.text ? formatScreenshotSafeLabel(ask.text) : undefined,
          offlineDemo
            ? t("This sample decision is read-only. Open a paired thread to answer a request.")
            : watchingOnly
              ? t("This connection is read-only. Respond on the computer.")
              : undefined,
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }
  };
  const composer = (
    <FloatingComposer
      busy={pillShown}
      busyLabel={pillLabel}
      onPressBusy={needsPerson && !usageLimitPill ? openRequest : undefined}
      busySince={
        pillState?.showsClock !== true
          ? undefined
          : usageLimitPill === undefined
            ? runningSince
            : usageLimitPill.since
      }
      busySpoken={pillSpoken}
      editable={fromMemory ? heldAccess?.editable !== false : draftOpen}
      keepsOpen={draftKeptOpen}
      sendHeld={fromMemory || !sendOpen}
      sendLabel={unreached ? MOBILE_COPY.outboxSend : undefined}
      focusRequest={composerFocusRequest}
      agents={fromMemory ? undefined : agents}
      queueSummary={queueSummary}
      onFocusChange={setComposerFocused}
      prediction={prediction}
      onKeyboardChange={setTyping}
      inserts={inserts}
      openInsertRef={openInsertRef}
      agentMentionScope={agentMentionScope}
      moveComputers={selected.sideChat === undefined ? moveAndShare.computers : undefined}
      providerDirectory={models.providerDirectory}
      onInsertsChange={setInserting}
      footerHint={fromMemory ? heldAccess?.reason : accessReason}
      onHeight={setMessageBox}
      inputLabel={MOBILE_COPY.composerField}
      placeholder={
        selected.sideChat !== undefined && shownFolderlessThread?.turns.length === 0
          ? SIDE_CHAT_COPY.placeholder
          : MOBILE_COPY.composerFollowUp
      }
      onChangeText={setPrompt}
      queues={queues}
      sendChoice={
        sending === undefined
          ? undefined
          : {
              ...sending,
              menuLabel: STEERING_COPY.sendMenu,
              other:
                sending.other === undefined
                  ? undefined
                  : { ...sending.other, onSend: triggerOtherSubmit },
            }
      }
      sending={turnControl.pending}
      slashCommands={attachmentModel?.commands}
      slashMentions={attachmentModel?.mentions}
      slashProviderLabel={attachmentModel?.detail}
      testID="mobile-thread-composer"
      typedScope={typedScope}
      value={prompt}
      voice={voice}
      {...(turnLive ? {} : attachProps)}
      fileMentionTransport={
        unreached || fromMemory || (mode === THREAD_ROUTE.text && offlineDemo)
          ? undefined
          : transport
      }
      trackerMentionScope={
        unreached || fromMemory || offlineDemo
          ? undefined
          : mode === THREAD_ROUTE.text
            ? {
                readerThreadId: selected.threadId,
                ...(textState.view?.thread.projectId === undefined
                  ? {}
                  : { projectId: String(textState.view.thread.projectId) }),
              }
            : { readerThreadId: selected.threadId, projectId: routinesProjectId }
      }
      onSubmit={triggerSubmit}
      {...(mode === THREAD_ROUTE.text
        ? {
            modelDriverKind:
              selectedModel === undefined ? currentModel?.driverKind : selectedModel.driverKind,
            modelLabel,
            ...(editableSheet ? { onPressModel: () => setFolderlessModelOpen(true) } : {}),
            ...(textState.activeAttempt !== undefined && staleGate.allowProductMutations
              ? { onStop: () => void textState.stop() }
              : {}),
          }
        : {
            threadModel,
            onPressThreadModel: threadModelPicker.open,
            modelUnavailable: modelUnavailable(),
            ...(levelLabel === undefined || fromMemory
              ? {}
              : {
                  modelLabel: levelLabel,
                  modelIcon: "shield-checkmark-outline" as const,
                  onPressModel: () => setLevelOpen(true),
                }),
            onChooseFileMention: (relativePath: string) =>
              setSelectedFileMentions((current) => recordFileMentionPath(current, relativePath)),
            fileMentionScope: unreached || fromMemory ? undefined : fileMentionScope,
            ...(turnControl.stop === undefined ? {} : { onStop: () => void turnControl.stop?.() }),
          })}
    />
  );

  const withVisuals = (screen: ReactNode) => (
    <ThreadInlineCanvases
      key={`${selected.hostId}:${selected.mode}:${selected.threadId}`}
      canMutate={standing.actsAsHostPerson && !watchingOnly && staleGate.allowProductMutations}
      mode={selected.mode}
      onChoiceSent={() => {
        if (selected.mode === THREAD_ROUTE.text) void textState.refresh({ quiet: true });
        else if (selected.mode === THREAD_ROUTE.folder) void folderState.refresh({ quiet: true });
        else void checkoutState.refresh({ quiet: true });
      }}
      onOpenCanvases={(canvasId) => {
        setOpeningCanvas({ canvasId });
        setCanvasesOpen(true);
      }}
      origin={selectedOrigin}
      projectId={
        selected.mode === THREAD_ROUTE.text
          ? textState.view?.thread.projectId === undefined
            ? null
            : String(textState.view.thread.projectId)
          : (routinesProjectId ?? null)
      }
      refreshKey={turnRefreshKey}
      threadId={selected.threadId}
      transport={offlineDemo || historyOnly || saved.shown !== undefined ? undefined : transport}
      turns={visualTurns}
      focusTurnId={props.focusTurnId}
      focusVisualId={props.focusVisualId}
      onVisualOffset={onReplyOffset}
    >
      {screen}
    </ThreadInlineCanvases>
  );

  // Keep the same keyed list when the live read adds the composer and
  // action cards. Remounting it would discard the restored scroll offset.
  if (fromMemory && !toolsOff) {
    return withVisuals(
      <ConnectorAppStage blocked top={Math.max(insets.top, transcriptTop)} bottom={insets.bottom}>
        <ScreenBody style={styles.shell} testID="mobile-thread-screen">
          {header}
          {props.stageBar === undefined ? next : null}
          <ReadAloudStage key="conversation" readAloud={readAloud.context} style={styles.stage}>
            <ThreadTranscriptList
              ref={listRef}
              {...transcriptProps}
              ListFooterComponent={<ActivityIndicator color={colors.accent} />}
            />
            {topFade}
            {jumpToLatest}
          </ReadAloudStage>
          <KeyboardRoom key="foot" leaves={insets.bottom} onLayout={measureFoot}>
            <FootGround box={messageBox} foot={foot} />
            {notices}
            {finder.bar}
            <View
              key="composer"
              style={[styles.composerColumn, finder.open ? styles.hiddenComposer : null]}
            >
              {composer}
            </View>
          </KeyboardRoom>
        </ScreenBody>
      </ConnectorAppStage>,
    );
  }

  // Keep the same history, paging and reading position, without mounting any
  // of the thread’s action cards, composer, inspector or editing sheets.
  if (historyOnly) {
    return (
      <ScreenBody style={styles.shell} testID="mobile-thread-screen">
        {header}
        {props.stageBar === undefined ? next : null}
        <View style={styles.stage}>
          <ThreadTranscriptList
            ref={listRef}
            {...transcriptProps}
            ListFooterComponent={
              <View style={styles.listEnds}>
                {fromMemory ? (
                  <ActivityIndicator color={colors.accent} />
                ) : standing.checking || loading || saved.checking ? (
                  <SkeletonRows plain rows={3} testID="mobile-thread-skeleton" />
                ) : unavailable ? (
                  <Text style={styles.help}>{t("This conversation is unavailable.")}</Text>
                ) : error && transcriptRows.length === 0 ? (
                  <Text style={styles.error}>{tShared(error)}</Text>
                ) : !shownFolderlessThread && unreachable ? (
                  <Text style={styles.help}>{t("Reconnect to load this conversation.")}</Text>
                ) : null}
              </View>
            }
          />
          {topFade}
          {jumpToLatest}
        </View>
        {notices}
        {finder.open ? <KeyboardRoom leaves={insets.bottom}>{finder.bar}</KeyboardRoom> : null}
        {toolsOff && !unavailable && !finder.open ? (
          <View style={[styles.composerColumn, styles.toolsOffNote]}>
            <Text
              accessibilityLiveRegion="polite"
              testID="mobile-tools-off"
              style={{ color: colors.textPrimary, fontSize: typography.body.fontSize }}
            >
              {MOBILE_COPY.toolsOffReadOnly}
            </Text>
            {shownFolderlessThread ? (
              <Text style={styles.connectionStatus}>
                {t`Fixed model · ${shownFolderlessThread.thread.modelId}`}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScreenBody>
    );
  }
  const screen = (
    <ConnectorAppStage
      blocked={
        waitingForAnswer ||
        needsPerson ||
        checkedRow?.waitingAsk !== undefined ||
        props.onScreen === false
      }
      top={Math.max(insets.top, transcriptTop)}
      bottom={insets.bottom}
    >
      <ScreenBody style={styles.shell} testID="mobile-thread-screen">
        {header}
        {props.stageBar !== undefined && fullView ? (
          <View style={{ height: stageBarTopInset + STAGE_BAR_HEIGHT }} />
        ) : null}
        {props.stageBar === undefined ? next : null}

        {/* A view replaces the transcript, so while one is open a single chip
          leads back; the views themselves are chosen in the views and panes
          sheet rather than from a tab row every thread would pay for. */}
        {!fullView ? null : (
          <View style={styles.viewBar} testID="mobile-thread-view-bar">
            <Pressable
              accessibilityLabel={
                remoteTarget
                  ? t`Stop viewing ${remoteTarget.label} and return to the conversation`
                  : t("Back to the conversation")
              }
              accessibilityRole="button"
              hitSlop={{ top: (MIN_TARGET - 30) / 2, bottom: (MIN_TARGET - 30) / 2 }}
              onPress={() => openSurface("conversation")}
              style={({ pressed }) => [styles.viewReturn, pressed ? { opacity: 0.6 } : null]}
              testID="mobile-thread-view-return"
            >
              <Icon color={colors.accent} name="chevron-back" size={15} />
              <Text style={styles.viewReturnLabel}>
                {remoteTarget ? t("Stop viewing") : MOBILE_COPY.threadViewReturn}
              </Text>
            </Pressable>
            <Text numberOfLines={1} style={styles.viewName}>
              {remoteTarget?.label ??
                surfaces.find((entry) => entry.id === activeSurface)?.label ??
                ""}
            </Text>
            {remoteTarget ? (
              <Text style={styles.viewReturnLabel} testID="mobile-remote-mode">
                {remoteTarget.control ? t("Control") : t("View")}
              </Text>
            ) : null}
            {/* Only the Browser has a small form; a live device is too
              small to use in one. */}
            {activeSurface === "browser" ? (
              <Pressable
                accessibilityLabel={t("Keep it small over the conversation")}
                accessibilityRole="button"
                onPress={() => setViewFloating(true)}
                style={({ pressed }) => [styles.viewFloat, pressed ? { opacity: 0.6 } : null]}
                testID="mobile-thread-view-float"
              >
                <Icon color={colors.accent} name="contract-outline" size={17} />
              </Pressable>
            ) : null}
          </View>
        )}

        {props.stageBar === undefined ? catchUp : null}
        <ReadAloudStage key="conversation" readAloud={readAloud.context} style={styles.stage}>
          <ThreadTranscriptList
            ref={listRef}
            {...transcriptProps}
            ListFooterComponent={
              fullView ? null : (
                <View style={styles.listEnds}>
                  {!offlineDemo &&
                  threadId !== undefined &&
                  (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) ? (
                    <MobileProjectHookResults
                      key={`hooks-${mode}-${threadId}`}
                      mode={mode}
                      threadId={threadId}
                      transport={transport}
                    />
                  ) : null}
                  <WaitingMessages
                    unsaved={outbox.unsaved}
                    messages={waiting}
                    progress={outbox.progress}
                    deleting={outbox.deleting}
                    onUndo={outbox.undoDiscard}
                    onDelete={outbox.discard}
                    onEdit={
                      draftOpen
                        ? (message) => {
                            if (
                              !drafts.bringBackSideChatReturns(
                                draftKey,
                                message.sideChatReturns ?? [],
                              )
                            ) {
                              ui.setError(SIDE_CHAT_COPY.full);
                              return;
                            }
                            const words = (text: string) =>
                              setPrompt((draft) =>
                                draft.trim().length === 0 ? text : `${text}\n\n${draft}`,
                              );
                            if (message.files === undefined) {
                              outbox.remove(message.id);
                              words(message.text);
                            } else
                              void takeFilesBack(message, {
                                outbox,
                                receive: receiveStagedAttachments,
                                say: ui.setError,
                                words,
                              });
                          }
                        : undefined
                    }
                    onTryAgain={
                      hostHealth === "ready" && composerAccess.editable
                        ? outbox.tryAgain
                        : undefined
                    }
                  />
                  {!offlineDemo &&
                  Platform.OS !== "web" &&
                  selectedHost !== undefined &&
                  hostHealth !== "unauthorized" ? (
                    <>
                      <ThreadImageArtifacts
                        key={`images:${selected.hostId}:${selectedHost.credentialGeneration}:${selected.mode}:${selected.threadId}`}
                        refreshKey={turnRefreshKey}
                        threadId={selected.threadId}
                        threadKind={THREAD_STREAM_BY_ROUTE[selected.mode]}
                        transport={hostHealth === "ready" ? transport : undefined}
                      />
                      <ThreadVideoClips
                        key={`${selected.hostId}:${selectedHost.credentialGeneration}:${selected.mode}:${selected.threadId}`}
                        hostId={selected.hostId}
                        threadId={selected.threadId}
                        threadKind={THREAD_STREAM_BY_ROUTE[selected.mode]}
                        transport={hostHealth === "ready" ? transport : undefined}
                      />
                    </>
                  ) : null}
                  <ThreadCanvasSlot />
                  {offlineDemo ||
                  transport === undefined ||
                  selected.mode === THREAD_ROUTE.text ? null : (
                    <InlineThreadPlan
                      canMutate={
                        standing.actsAsHostPerson &&
                        !watchingOnly &&
                        staleGate.allowProductMutations
                      }
                      phase="approved"
                      state={threadPlan}
                      threadId={selected.threadId}
                      transport={transport}
                    />
                  )}
                  {threadGoal.state === "ready" ? (
                    <ThreadGoalLine goal={threadGoal.goal} onOpen={() => setGoalOpen(true)} />
                  ) : null}
                  {selected.sideChat === undefined ||
                  shownFolderlessThread?.turns.length !== 0 ? null : (
                    <Text style={styles.connectionStatus} testID="mobile-side-chat-notice">
                      {SIDE_CHAT_COPY.notice[selected.sideChat.mode]}
                    </Text>
                  )}
                  {/* A thread without a folder opens at the newest message.
                      Show remaining tasks directly below it. */}
                  {mode !== THREAD_ROUTE.text ||
                  toolsOff ||
                  unavailable ||
                  shownFolderlessThread === undefined ? null : (
                    <ThreadWorkShelf
                      key={`work-list-${String(shownFolderlessThread.thread.id)}`}
                      followUp={shownFolderlessThread.followUp}
                      items={shownFolderlessThread.workItems}
                      {...(saved.shown === undefined && staleGate.allowProductMutations
                        ? {
                            onCompleteItem: textState.completeWorkItem,
                            onCancelItem: textState.cancelWorkItem,
                            onCompleteFollowUp: textState.completeFollowUp,
                          }
                        : {})}
                    />
                  )}
                  {/* What waits on the person comes last, beside the composer,
                      one ask at a time. */}
                  <WaitingAsks
                    onAnswerFocus={setAnswerFocus}
                    onWaitingChange={setWaitingForAnswer}
                    reviewId={props.decisionReview?.reviewId}
                    requestId={
                      props.decisionReview
                        ? props.decisionReview.requestId
                        : selected.waitingAsk?.requestId
                    }
                    review={
                      !props.decisionReview
                        ? undefined
                        : props.decisionReview.waiting
                          ? "waiting"
                          : "completed"
                    }
                  >
                    {offlineDemo ||
                    transport === undefined ||
                    selected.mode === THREAD_ROUTE.text ? null : (
                      <InlineThreadPlan
                        canMutate={
                          standing.actsAsHostPerson &&
                          !watchingOnly &&
                          staleGate.allowProductMutations
                        }
                        phase="proposed"
                        state={threadPlan}
                        threadId={selected.threadId}
                        transport={transport}
                      />
                    )}
                    {offlineDemo || transport === undefined ? null : (
                      <BrowserApprovalCard
                        actsAsHostPerson={standing.actsAsHostPerson}
                        threadId={selected.threadId}
                        threadTitle={title}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {offlineDemo || transport === undefined ? null : (
                      <ExtensionToolApprovalCard
                        actsAsHostPerson={standing.actsAsHostPerson}
                        threadId={selected.threadId}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    (selected.mode !== THREAD_ROUTE.folder &&
                      selected.mode !== THREAD_ROUTE.checkout) ? null : (
                      <ThreadMoveRequestCards
                        key={`link:${selected.hostId}:${selected.mode}:${selected.threadId}`}
                        thread={{ mode: selected.mode, threadId: selected.threadId }}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    !standing.actsAsHostPerson ||
                    selected.mode === THREAD_ROUTE.text ? null : (
                      <ThreadSecretCards
                        key={`secrets:${selected.hostId}:${selected.threadId}`}
                        threadId={selected.threadId}
                        transport={transport}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    !standing.actsAsHostPerson ? null : (
                      <CredentialRequestCards
                        allowStartActions={!watchingOnly}
                        key={`credentials:${selected.hostId}:${selected.threadId}`}
                        threadId={selected.threadId}
                        threadRoute={selected.mode}
                        transport={transport}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    !standing.actsAsHostPerson ||
                    selected.mode !== THREAD_ROUTE.checkout ? null : (
                      <>
                        {(checkoutState.thread !== undefined
                          ? String(checkoutState.thread.projectId)
                          : selected.projectId) === undefined ? null : (
                          <CommandCredentialCards
                            key={`command-credentials:${selected.hostId}:${selected.threadId}`}
                            projectId={
                              checkoutState.thread !== undefined
                                ? String(checkoutState.thread.projectId)
                                : String(selected.projectId)
                            }
                            reviewed={checkoutState.thread?.autoApprove === true}
                            threadId={selected.threadId}
                            transport={transport}
                          />
                        )}
                      </>
                    )}
                    {offlineDemo || transport === undefined ? null : (
                      <>
                        {!standing.actsAsHostPerson ? null : (
                          <MemoryProposalCard
                            key={`memory:${selected.hostId}:${selected.threadId}`}
                            actsAsHostPerson={standing.actsAsHostPerson}
                            threadId={selected.threadId}
                            transport={transport}
                          />
                        )}
                        <RoutineProposalCard
                          key={`routine:${selected.hostId}:${selected.threadId}`}
                          actsAsHostPerson={standing.actsAsHostPerson}
                          threadId={selected.threadId}
                          transport={transport}
                        />
                      </>
                    )}
                    {offlineDemo || transport === undefined ? null : (
                      <NativeHarnessSessionPanel
                        key={`harness:${draftKey}`}
                        mode={selected.mode}
                        onCheckoutFileQuestions={setHarnessQuestionIds}
                        onOpenThread={(started) =>
                          props.onOpenThread({
                            hostId: selected.hostId,
                            mode: started.mode,
                            threadId: started.threadId,
                            title: started.title,
                            status: "active",
                            freshness: new Date().toISOString(),
                            ...(started.projectId === undefined
                              ? {}
                              : { projectId: started.projectId }),
                          })
                        }
                        onRecovery={setHarnessRecovery}
                        onRetryStatus={setHarnessRetry}
                        onSeedDraft={keepUnsentFollowUp}
                        threadId={selected.threadId}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {offlineDemo || transport === undefined || !standing.actsAsHostPerson ? null : (
                      <ServiceOfferCard
                        key={`${selected.hostId}:${selected.mode}:${selected.threadId}`}
                        inProject={selected.projectId !== undefined}
                        threadId={selected.threadId}
                        threadKind={THREAD_STREAM_BY_ROUTE[selected.mode]}
                        transport={transport}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    selected.mode !== THREAD_ROUTE.folder ||
                    folderState.thread === undefined ? null : (
                      <WorkRequestCards
                        projectId={String(folderState.thread.projectId)}
                        threadId={String(folderState.thread.id)}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    selected.mode !== THREAD_ROUTE.checkout ? null : (
                      <CodeApprovalCards
                        actsAsHostPerson={standing.actsAsHostPerson}
                        key={`approvals:${selected.hostId}:${selected.threadId}`}
                        threadId={selected.threadId}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {offlineDemo ||
                    transport === undefined ||
                    (selected.mode !== THREAD_ROUTE.text &&
                      selected.mode !== THREAD_ROUTE.checkout) ? null : (
                      <PendingQuestionCards
                        harnessQuestionIds={harnessQuestionIds}
                        key={`questions:${selected.hostId}:${selected.mode}:${selected.threadId}`}
                        mode={selected.mode}
                        threadId={selected.threadId}
                        transport={transport}
                        watchingOnly={watchingOnly}
                      />
                    )}
                    {!offlineDemo &&
                    selected.mode === THREAD_ROUTE.checkout &&
                    transport !== undefined &&
                    checkoutState.thread !== undefined ? (
                      <CoordinatorProposalsPanel
                        scope={routineScope}
                        actsAsHostPerson={standing.actsAsHostPerson}
                        mode={THREAD_ROUTE.checkout}
                        thread={checkoutState.thread}
                        transport={transport}
                      />
                    ) : null}
                    {!offlineDemo &&
                    selected.mode === THREAD_ROUTE.folder &&
                    isCoordinator &&
                    transport !== undefined &&
                    folderState.thread !== undefined ? (
                      <CoordinatorProposalsPanel
                        scope={routineScope}
                        actsAsHostPerson={standing.actsAsHostPerson}
                        mode={THREAD_ROUTE.folder}
                        thread={folderState.thread}
                        transport={transport}
                      />
                    ) : null}
                    {!offlineDemo && selected.mode === THREAD_ROUTE.checkout && isCoordinator ? (
                      <PlaybookAskCards
                        actsAsHostPerson={standing.actsAsHostPerson}
                        allowMutations={staleGate.allowProductMutations}
                        playbooks={playbooks}
                        watchingOnly={watchingOnly}
                      />
                    ) : null}
                    {props.decisionReview?.waiting ? (
                      <DecisionReviewHint
                        demo={offlineDemo}
                        offline={
                          unreachable || transport === undefined || saved.shown !== undefined
                        }
                        readOnly={watchingOnly}
                        changesRequested={currentRow?.reviewState === "changes-requested"}
                        openPull={
                          !offlineDemo &&
                          !unreachable &&
                          transport &&
                          !watchingOnly &&
                          saved.shown === undefined &&
                          currentRow?.reviewState === "changes-requested" &&
                          linkedPull
                            ? openLinkedPull
                            : undefined
                        }
                      />
                    ) : null}
                  </WaitingAsks>
                  {(busy || loading) && textState.activeAttempt === undefined ? (
                    // A thread being read for the first time shows where its
                    // turns will stand; one already read only says it is busy.
                    transcriptRows.length === 0 ? (
                      <SkeletonRows plain rows={3} testID="mobile-thread-skeleton" />
                    ) : (
                      <ActivityIndicator color={colors.accent} />
                    )
                  ) : null}
                  {error !== undefined && transcriptRows.length === 0 ? (
                    <Text style={styles.error}>{tShared(error)}</Text>
                  ) : null}
                  {turnActions.notice !== undefined ? (
                    <Text style={styles.connectionStatus} testID="mobile-thread-notice">
                      {tShared(turnActions.notice)}
                    </Text>
                  ) : null}
                  {sideChatReturn.notice === undefined ? null : (
                    <Text style={styles.connectionStatus} testID="mobile-side-chat-returned">
                      {tShared(sideChatReturn.notice)}
                    </Text>
                  )}
                  {readAloud.notice !== undefined ? (
                    <Text style={styles.connectionStatus} testID="mobile-read-aloud-notice">
                      {tShared(readAloud.notice)}
                    </Text>
                  ) : null}
                  {mobileCall === undefined ? null : (
                    <MobileVoiceCallBar
                      call={mobileCall}
                      colors={{
                        surface: colors.surfaceElevatedSolid,
                        border: colors.glassStroke,
                        text: colors.textPrimary,
                        muted: colors.textSecondary,
                        accent: colors.accent,
                        danger: colors.danger,
                      }}
                    />
                  )}
                  {settledNotice === undefined ? null : (
                    <Text style={styles.connectionStatus} testID="mobile-thread-settled-notice">
                      {tShared(settledNotice)}
                    </Text>
                  )}
                </View>
              )
            }
            ListHeaderComponent={
              <View style={styles.listEnds}>
                {/* Above the full Browser view too: handing a page back there
                  answers no prompt, so its Continue has to be in reach. */}
                {!offlineDemo &&
                fullView &&
                activeSurface === "browser" &&
                transport !== undefined ? (
                  <BrowserApprovalCard
                    actsAsHostPerson={standing.actsAsHostPerson}
                    threadId={selected.threadId}
                    threadTitle={title}
                    transport={transport}
                    watchingOnly={watchingOnly}
                  />
                ) : null}
                {!offlineDemo &&
                fullView &&
                activeSurface === "browser" &&
                transport !== undefined ? (
                  <BrowserSurfacePanel
                    downloadScope={
                      citedFilesReady && !historyOnly && saved.shown === undefined
                        ? selected.mode === THREAD_ROUTE.checkout && citedCheckoutId
                          ? { mode: THREAD_ROUTE.checkout, checkoutId: citedCheckoutId }
                          : selected.mode === THREAD_ROUTE.folder && citedProjectId
                            ? { mode: THREAD_ROUTE.folder, projectId: citedProjectId }
                            : undefined
                        : undefined
                    }
                    actsAsHostPerson={standing.actsAsHostPerson}
                    mode={selected.mode}
                    reach={browserReach}
                    threadId={selected.threadId}
                    transport={transport}
                  />
                ) : null}
                {!offlineDemo &&
                fullView &&
                activeSurface === "desktop" &&
                (selected.mode === THREAD_ROUTE.checkout ||
                  selected.mode === THREAD_ROUTE.folder) &&
                transport !== undefined ? (
                  <DesktopSurfacePanel
                    onTarget={setReportedTarget}
                    key={`desktop:${selected.hostId}:${selected.mode}:${selected.threadId}`}
                    mode={selected.mode}
                    onTouchingScreen={setTouchingSimulator}
                    reach={desktopReach}
                    threadId={selected.threadId}
                    transport={transport}
                  />
                ) : null}
                {!offlineDemo &&
                fullView &&
                activeSurface === "simulator" &&
                selected.mode === THREAD_ROUTE.checkout &&
                checkoutState.thread !== undefined &&
                transport !== undefined ? (
                  <SimulatorSurfacePanel
                    onTarget={setReportedTarget}
                    // A grant remembered, or a Simulator chosen, belongs to one thread.
                    key={`${selected.hostId}:${selected.threadId}`}
                    actsAsHostPerson={standing.actsAsHostPerson}
                    {...(standing.accessLevel === undefined
                      ? {}
                      : { accessLevel: standing.accessLevel })}
                    onTouchingScreen={setTouchingSimulator}
                    {...(confirmSimulatorAction === undefined
                      ? {}
                      : { requestApproval: confirmSimulatorAction })}
                    thread={checkoutState.thread}
                    transport={transport}
                  />
                ) : null}
                {!offlineDemo &&
                fullView &&
                activeSurface === "android" &&
                selected.mode === THREAD_ROUTE.checkout &&
                checkoutState.thread !== undefined &&
                transport !== undefined ? (
                  <AndroidEmulatorSurfacePanel
                    onTarget={setReportedTarget}
                    key={`android:${selected.hostId}:${selected.threadId}`}
                    actsAsHostPerson={standing.actsAsHostPerson}
                    {...(standing.accessLevel === undefined
                      ? {}
                      : { accessLevel: standing.accessLevel })}
                    onTouchingScreen={setTouchingSimulator}
                    {...(confirmAndroidAction === undefined
                      ? {}
                      : { requestApproval: confirmAndroidAction })}
                    thread={checkoutState.thread}
                    transport={transport}
                  />
                ) : null}
              </View>
            }
          />
          <ConnectorAppViewport top={transcriptTop} />
          {topFade}
          {jumpToLatest}
          {viewFloating &&
          activeSurface === "browser" &&
          !offlineDemo &&
          transport !== undefined ? (
            <View style={styles.floatingView} testID="mobile-thread-view-floating">
              <View style={styles.floatingInner}>
                <View style={styles.floatingHeader}>
                  <Text style={styles.floatingLabel}>
                    {surfaces.find((entry) => entry.id === activeSurface)?.label ?? ""}
                  </Text>
                  <Pressable
                    accessibilityLabel={t("Close the browser")}
                    accessibilityRole="button"
                    onPress={() => openSurface("conversation")}
                    style={styles.floatingClose}
                    testID="mobile-thread-view-floating-close"
                  >
                    <Icon color={colors.textSecondary} name="close" size={15} />
                  </Pressable>
                </View>
                <BrowserSurfacePanel
                  actsAsHostPerson={standing.actsAsHostPerson}
                  compact={{ onExpand: () => setViewFloating(false) }}
                  mode={selected.mode}
                  reach={browserReach}
                  threadId={selected.threadId}
                  transport={transport}
                />
              </View>
            </View>
          ) : null}
        </ReadAloudStage>

        {/* Everything at the foot rides on the keyboard together. */}
        <KeyboardRoom key="foot" leaves={insets.bottom} onLayout={measureFoot}>
          <FootGround box={messageBox} foot={foot} />
          {notices}
          {/* Hide the message controls while writing an answer without losing a draft. */}
          <View style={[styles.composerColumn, answering ? styles.hiddenComposer : null]}>
            <ComposerAttachments
              attachments={pendingAttachments}
              missing={{
                names: draftFiles.missing,
                onReattach:
                  turnLive || fromMemory || uploading || keepingFiles
                    ? undefined
                    : attachProps.onPressAttach,
                onForget: draftFiles.forget,
              }}
              onRemove={(id) => {
                draftFiles.remove(id);
                threadAttachments.removeAttachment(id);
              }}
              reached={!unreached}
              saving={keepingFiles}
              uploading={uploading}
            />
            {selected.mode === THREAD_ROUTE.checkout && cleanedUpWorktree !== undefined ? (
              <ResumeBar
                busy={restoringWorktree}
                icon="git-branch-outline"
                label={
                  tShared(worktreeRestoreNotice) ??
                  t("This thread's worktree was cleaned up. Restore it to edit or run commands.")
                }
                action={{
                  label: restoringWorktree ? t("Restoring…") : t("Restore worktree"),
                  onPress: () => {
                    if (transport === undefined || restoringWorktree) return;
                    Alert.alert(
                      t("Restore worktree?"),
                      t("Octant will recreate this thread's managed worktree on the computer."),
                      [
                        { text: t("Cancel"), style: "cancel" },
                        {
                          text: t("Restore"),
                          onPress: () => {
                            setRestoringWorktree(true);
                            setWorktreeRestoreNotice(undefined);
                            void createMobileArchivedWorktreesClient(transport)
                              .restore(cleanedUpWorktree.threadId)
                              .then((result) => {
                                if (result.kind === "cleaned-up-worktree-restored") {
                                  setCleanedUpWorktree(undefined);
                                  setWorktreeRestoreNotice(undefined);
                                  void refresh();
                                } else {
                                  setWorktreeRestoreNotice(result.message);
                                }
                              })
                              .catch((caught: unknown) => {
                                setWorktreeRestoreNotice(
                                  caught instanceof Error
                                    ? caught.message
                                    : t("The worktree could not be restored."),
                                );
                              })
                              .finally(() => setRestoringWorktree(false));
                          },
                        },
                      ],
                    );
                  },
                }}
              />
            ) : null}
            {earlierCheckoutPage ? (
              <ResumeBar
                action={{
                  label: MOBILE_COPY.threadJumpToLatest,
                  onPress: () => void checkoutState.jumpToLatest(),
                }}
                icon="time-outline"
                label={MOBILE_COPY.threadEarlierPage}
              />
            ) : null}
            {turnControl.queue === undefined ? null : (
              <QueuedMessages
                agentLabels={library?.agentLabels}
                collapsed={typing}
                providerDirectory={models.providerDirectory}
                actions={threadQueueActions(
                  {
                    offlineDemo,
                    composerEditable: composerAccess.editable,
                    allowProductMutations: staleGate.allowProductMutations,
                  },
                  {
                    onEdit: turnControl.editQueued,
                    onRemove: (messageId) => void turnControl.removeQueued(messageId),
                    onSendNow: (messageId) => void turnControl.sendQueuedNow(messageId),
                    manage: standing.actsAsHostPerson
                      ? {
                          onMove: (messageId, step) => void turnControl.moveQueued(messageId, step),
                          onPause: () => void turnControl.pauseQueue(),
                          onResume: () => void turnControl.resumeQueue(),
                        }
                      : undefined,
                  },
                )}
                changing={turnControl.pending}
                queue={turnControl.queue}
                senderPlace={senderThreads.place}
                settling={turnControl.settling}
              />
            )}
            {!offlineDemo &&
            transport !== undefined &&
            (selected.mode === THREAD_ROUTE.folder || selected.mode === THREAD_ROUTE.checkout) ? (
              <NativeSessionBanner
                actsAsHostPerson={standing.actsAsHostPerson}
                emptyThread={
                  selected.mode === THREAD_ROUTE.folder
                    ? (folderState.turns?.length ?? 0) === 0
                    : (checkoutState.turns?.length ?? 0) === 0
                }
                mode={selected.mode}
                onAdopted={() => void refresh()}
                threadId={selected.threadId}
                transport={transport}
                watchingOnly={watchingOnly}
              />
            ) : null}
            {outsideContent?.externalContentIngested === true && !atFullAccess ? (
              <ResumeBar
                action={{ label: t("Review"), onPress: () => setOutsideContentOpen(true) }}
                icon="enter-outline"
                label={
                  outsideContent.sources.length === 0
                    ? MOBILE_COPY.outsideContentLead
                    : outsideContent.sources.length === 1
                      ? t`${MOBILE_COPY.outsideContentLead} · ${outsideContent.sources.length} source`
                      : t`${MOBILE_COPY.outsideContentLead} · ${outsideContent.sources.length} sources`
                }
                testID="mobile-thread-outside-content"
              />
            ) : null}
            {toolsChangedNow ? (
              <ResumeBar
                action={{
                  label: t("Continue with updated tools"),
                  onPress: () => {
                    if (selected.mode === THREAD_ROUTE.text) {
                      void sendNow(() => textState.send({ toolCatalogHandoff: true }));
                    } else {
                      sendFollowUp({ toolCatalogHandoff: true });
                    }
                  },
                }}
                busy={busy || !sendOpen || turnControl.pending}
                detail={t("Recent conversation carries over as text on a fresh session.")}
                icon="construct-outline"
                label={t("Tools changed since this session started.")}
              />
            ) : null}
            {selected.mode === THREAD_ROUTE.text &&
            textState.choiceWaits &&
            selectedModel !== undefined &&
            textState.view !== undefined &&
            selectedModel.providerInstanceId !==
              String(textState.view.thread.providerInstanceId) ? (
              <Text
                style={[styles.connectionStatus, styles.composerNotice]}
                testID="mobile-text-pending-handoff"
              >
                {t`Next turn hands off to ${selectedModel.label} (${tShared(selectedModel.detail)}).`}
              </Text>
            ) : null}
            {/* After a restart the computer takes no other way on, so this
                stands in for the stopped turn's own. */}
            {harnessRecovery !== undefined ? (
              <ResumeBar {...harnessRecovery} testID="mobile-native-harness-recovery" />
            ) : resumeOffer === undefined ? null : (
              <ResumeBar busy={resumeBusy} {...resumeOffer} />
            )}
            {outputLimitHit &&
            !turnLive &&
            resumeOffer === undefined &&
            !toolsChangedNow &&
            draftOpen &&
            !offlineDemo &&
            !(
              selected.mode === THREAD_ROUTE.checkout &&
              checkoutState.conversation?.hasLater === true
            ) &&
            !prompt.includes(OUTPUT_LIMIT_CONTINUE_DRAFT) ? (
              <ResumeBar
                icon="return-down-forward-outline"
                label={t("This reply was cut off at the output limit.")}
                action={{
                  label: t("Continue"),
                  onPress: () => {
                    setPrompt((current) => {
                      const next =
                        current.trim().length === 0
                          ? OUTPUT_LIMIT_CONTINUE_DRAFT
                          : `${current.trimEnd()}\n\n${OUTPUT_LIMIT_CONTINUE_DRAFT}`;
                      composerTextReplaced(typedScope, next);
                      return next;
                    });
                  },
                }}
              />
            ) : null}
            {cloudWake.status.kind === "waking" ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.connectionStatus, styles.composerNotice]}
                testID="mobile-cloud-machine-waking"
              >
                {t("Waking cloud computer…")}
              </Text>
            ) : cloudWake.status.kind === "failed" ? (
              <ResumeBar
                action={{ label: t("Retry wake"), onPress: cloudWake.retry }}
                icon="alert-circle-outline"
                label={tShared(cloudWake.status.message)}
                tone="danger"
              />
            ) : null}
            {playbooks.summaryLabel === undefined ? null : (
              <ResumeBar
                action={{ label: t("Playbooks"), onPress: () => setPlaybooksOpen(true) }}
                busy={playbooks.busy}
                icon="play-outline"
                label={playbooks.summaryLabel}
              />
            )}
            {selected.coordinator === true ||
            isCoordinator ||
            selected.coordinatorThreadId !== undefined ? (
              <View
                style={{ paddingHorizontal: mobileSpacing.md, paddingBottom: mobileSpacing.xs }}
              >
                <CoordinatorWorkerAsksBar
                  actsAsHostPerson={standing.actsAsHostPerson}
                  offline={unreachable || transport === undefined || saved.shown !== undefined}
                  onAnswered={() => {
                    void refreshThreads();
                    void refresh();
                  }}
                  onOpenThread={props.onOpenThread}
                  rows={allThreadRows}
                  selected={
                    isCoordinator && selected.coordinator !== true
                      ? { ...selected, coordinator: true }
                      : selected
                  }
                  transport={offlineDemo ? undefined : transport}
                  watchingOnly={watchingOnly}
                />
              </View>
            ) : null}
            {desktopDestination.visible ? (
              <View
                style={{ paddingHorizontal: mobileSpacing.md, paddingBottom: mobileSpacing.xs }}
                testID="mobile-composer-desktop-destination"
              >
                <ChoicePill
                  look="quiet"
                  onSelect={desktopDestination.onChange}
                  options={desktopDestination.options}
                  selected={desktopDestination.value}
                  testID="mobile-composer-desktop-destination-pill"
                  title={t("Computer use")}
                />
              </View>
            ) : null}
            {!offlineDemo &&
            transport !== undefined &&
            (selected.mode === THREAD_ROUTE.folder || selected.mode === THREAD_ROUTE.checkout) ? (
              <ThreadWaitsBar
                canAct={mayAct}
                mode={selected.mode}
                threadId={selected.threadId}
                transport={transport}
                turnLive={turnLive}
              />
            ) : null}
          </View>
          {finder.bar}
          <View
            key="composer"
            style={[styles.composerColumn, answering || finder.open ? styles.hiddenComposer : null]}
          >
            {composer}
          </View>
        </KeyboardRoom>
        <SubagentsSheet
          goal={goalPane}
          selectedThread={checkedRow}
          threadRows={allThreadRows}
          onOpenThread={props.onOpenThread}
          onOpenRequest={
            needsPerson || checkedRow?.waitingAsk || checkedRow?.live === "needs-input"
              ? openRequest
              : undefined
          }
          liveTasks={threadAgents.liveTasks}
          onClose={() => setAgentsOpen(false)}
          providerDirectory={models.providerDirectory}
          subagents={threadAgents.subagents}
          truncated={threadAgents.truncated}
          unanswered={threadAgents.unanswered}
          visible={agentsOpen}
          {...(mayAct && transport !== undefined
            ? {
                onStop: async (subagent) => {
                  const stop = await stopMobileSubagent({
                    transport,
                    threadId: selected.threadId,
                    subagent,
                  });
                  threadAgents.refresh();
                  return stop.status === "refused" ? stop.message : undefined;
                },
                // A note to a subagent is for a phone at Full access, as read
                // aloud is; the computer refuses it from any other standing.
                ...(standing.actsAsHostPerson
                  ? {
                      onSteer: async (subagent, message) => {
                        const sent = await steerMobileSubagent({
                          transport,
                          threadId: selected.threadId,
                          subagent,
                          message,
                        });
                        threadAgents.refresh();
                        return sent.status === "refused" ? sent.message : undefined;
                      },
                    }
                  : {}),
                ...(selected.mode === THREAD_ROUTE.text
                  ? {}
                  : {
                      onStopLiveTasks: async () => {
                        const stop = await stopMobileLiveTasks({
                          transport,
                          mode:
                            selected.mode === THREAD_ROUTE.checkout
                              ? THREAD_ROUTE.checkout
                              : THREAD_ROUTE.folder,
                          threadId: selected.threadId,
                        });
                        threadAgents.refresh();
                        return stop.status === "refused" ? stop.message : undefined;
                      },
                    }),
              }
            : {})}
        />
        {!offlineDemo && selected.mode === THREAD_ROUTE.checkout && isCoordinator ? (
          <CoordinatorPlaybooksSheet
            scope={routineScope}
            actsAsHostPerson={standing.actsAsHostPerson}
            allowMutations={staleGate.allowProductMutations}
            coordinatorThreadId={selected.threadId}
            onClose={() => setPlaybooksOpen(false)}
            playbooks={playbooks}
            visible={playbooksOpen}
            watchingOnly={watchingOnly}
          />
        ) : null}
        {moveAndShare.sheets}
        {followOpen && canActAsHostPerson && transport ? (
          <TaskFollowSheet
            key={draftKey}
            mode={selected.mode}
            threadId={selected.threadId}
            transport={transport}
            onClose={() => setFollowOpen(false)}
          />
        ) : null}
        <BottomSheet
          onClose={() => setLevelOpen(false)}
          size="fitted"
          testID="mobile-thread-mode"
          title={MOBILE_COPY.threadModeSheet}
          visible={levelOpen}
        >
          <View style={styles.details}>
            {offlineDemo || transport === undefined || levelSubject === undefined ? null : (
              <ThreadLevelPanel
                actsAsHostPerson={standing.actsAsHostPerson}
                onChanged={() =>
                  void (
                    levelSubject.mode === THREAD_ROUTE.checkout ? checkoutState : folderState
                  ).refresh({
                    quiet: true,
                  })
                }
                subject={levelSubject}
                transport={transport}
                warnings={fullAccessWarnings}
              />
            )}
          </View>
        </BottomSheet>
        <BottomSheet
          onClose={() => setDetailsOpen(false)}
          size={offlineDemo ? "fitted" : "half"}
          testID="mobile-thread-details"
          title={MOBILE_COPY.threadDetails}
          visible={detailsOpen}
        >
          <ScrollView contentContainerStyle={styles.details}>
            {offlineDemo || transport === undefined ? null : (
              <ListSection>
                <ListRow
                  accessory="chevron"
                  icon="grid-outline"
                  label={MOBILE_COPY.threadViewsAndPanes}
                  onPress={() => {
                    setDetailsOpen(false);
                    openPanes(undefined);
                  }}
                  testID="mobile-thread-panes-open"
                />
                {outsideContent?.externalContentIngested === true ? (
                  <ListRow
                    accessory="chevron"
                    detail={MOBILE_COPY.outsideContentRead(outsideContent.ingestionCount)}
                    icon="enter-outline"
                    label={MOBILE_COPY.outsideContentLead}
                    onPress={() => {
                      setDetailsOpen(false);
                      setOutsideContentOpen(true);
                    }}
                    testID="mobile-thread-details-outside-content"
                  />
                ) : null}
                <ListRow
                  accessory="chevron"
                  icon="layers-outline"
                  label={MOBILE_COPY.canvasesTitle}
                  last={
                    !(selected.mode === THREAD_ROUTE.checkout && isCoordinator) &&
                    !(
                      selected.mode !== THREAD_ROUTE.text &&
                      routinesProjectId !== undefined &&
                      threadIsScratch &&
                      standing.actsAsHostPerson &&
                      !watchingOnly &&
                      staleGate.allowProductMutations
                    )
                  }
                  onPress={() => {
                    setDetailsOpen(false);
                    setCanvasesOpen(true);
                  }}
                  testID="mobile-thread-details-canvases"
                />
                {detailsOpen && liveWorkspace && (
                  <WorkspaceContinuityRows
                    key={draftKey}
                    view={workspaceView}
                    row={selected}
                    transport={transport}
                    onOpen={(row, view) => {
                      setDetailsOpen(false);
                      if (row.mode === mode && row.threadId === threadId) {
                        if (view === "review" && hasGitCheckout) openPanes("review");
                        else setPanesOpen(false);
                        setSurface("conversation");
                        return;
                      }
                      if (view === "review") threadEntryFocus.note(row, "review");
                      props.onOpenThread(row);
                    }}
                  />
                )}
                {selected.mode === THREAD_ROUTE.checkout && isCoordinator ? (
                  <ListRow
                    accessory="chevron"
                    detail={playbooks.summaryLabel}
                    icon="play-outline"
                    label={t("Playbooks")}
                    last
                    onPress={() => {
                      setDetailsOpen(false);
                      setPlaybooksOpen(true);
                    }}
                    testID="mobile-thread-details-playbooks"
                  />
                ) : null}
                {standing.actsAsHostPerson &&
                  !watchingOnly &&
                  staleGate.allowProductMutations &&
                  (() => {
                    const currentThread =
                      selected.mode === THREAD_ROUTE.text
                        ? textState.view?.thread
                        : selected.mode === THREAD_ROUTE.folder
                          ? folderState.thread
                          : checkoutState.thread;
                    if (currentThread === undefined) return null;
                    const currentlyOn = currentThread.restartContinuationOff !== true;
                    return (
                      <ListRow
                        accessory="none"
                        detail={currentlyOn ? t("On") : t("Off")}
                        icon="refresh-outline"
                        label={t("Continue after restart")}
                        onPress={
                          restartContinuationBusy
                            ? undefined
                            : () => {
                                setRestartContinuationBusy(true);
                                void setMobileThreadRestartContinuation({
                                  transport,
                                  row: {
                                    mode: selected.mode,
                                    threadId: selected.threadId,
                                    version: currentThread.version,
                                  },
                                  continueAfterRestart: !currentlyOn,
                                })
                                  .then((result) => {
                                    if (result.status === "refused") setError(result.message);
                                    return refresh();
                                  })
                                  .catch(() => setError(MOBILE_COPY.computerUnreached))
                                  .finally(() => setRestartContinuationBusy(false));
                              }
                        }
                        testID="mobile-thread-details-restart-continuation"
                      />
                    );
                  })()}
                {selected.mode !== THREAD_ROUTE.text &&
                routinesProjectId !== undefined &&
                threadIsScratch &&
                standing.actsAsHostPerson &&
                !watchingOnly &&
                staleGate.allowProductMutations ? (
                  <ListRow
                    accessory="chevron"
                    icon="folder-outline"
                    label={MOBILE_COPY.promoteScratchAction}
                    last
                    onPress={() => {
                      setDetailsOpen(false);
                      setPromoteOpen(true);
                    }}
                    testID="mobile-thread-details-promote-scratch"
                  />
                ) : null}
              </ListSection>
            )}
            {offlineDemo || canActAsHostPerson ? (
              <ThreadReplyDetailChoice replyDetail={replyDetail} />
            ) : null}
            {!offlineDemo &&
            transport !== undefined &&
            standing.actsAsHostPerson &&
            !watchingOnly &&
            staleGate.allowProductMutations &&
            detailsProjectSummary !== undefined &&
            (detailsProjectSummary.imageGenerationChoice !== undefined ||
              detailsProjectSummary.videoGenerationChoice !== undefined) ? (
              <ListSection title={t("Media generation")}>
                {detailsProjectSummary.imageGenerationChoice !== undefined ? (
                  <ListRow
                    accessory="none"
                    detail={
                      generationChoiceBusy === "image"
                        ? t("Clearing…")
                        : t`Ask again (${String(detailsProjectSummary.imageGenerationChoice.modelId)})`
                    }
                    icon="image-outline"
                    label={t("Image generation")}
                    last={detailsProjectSummary.videoGenerationChoice === undefined}
                    onPress={
                      generationChoiceBusy !== undefined
                        ? undefined
                        : () => {
                            setGenerationChoiceBusy("image");
                            void clearMobileProjectGenerationChoice(transport, {
                              projectId: String(detailsProjectSummary.id),
                              expectedVersion: detailsProjectSummary.version,
                              media: "image",
                            })
                              .then((outcome) => {
                                if (outcome.status === "cleared") {
                                  setDetailsProjectSummary((current) =>
                                    current === undefined
                                      ? undefined
                                      : {
                                          ...current,
                                          version: outcome.project.version,
                                          imageGenerationChoice: undefined,
                                        },
                                  );
                                } else {
                                  setError(outcome.message);
                                }
                              })
                              .catch(() =>
                                setError(t("Could not clear the saved image generation choice.")),
                              )
                              .finally(() => setGenerationChoiceBusy(undefined));
                          }
                    }
                    testID="mobile-thread-details-image-ask-again"
                  />
                ) : null}
                {detailsProjectSummary.videoGenerationChoice !== undefined ? (
                  <ListRow
                    accessory="none"
                    detail={
                      generationChoiceBusy === "video"
                        ? t("Clearing…")
                        : t`Ask again (${String(detailsProjectSummary.videoGenerationChoice.modelId)})`
                    }
                    icon="play-outline"
                    label={t("Video generation")}
                    last
                    onPress={
                      generationChoiceBusy !== undefined
                        ? undefined
                        : () => {
                            setGenerationChoiceBusy("video");
                            void clearMobileProjectGenerationChoice(transport, {
                              projectId: String(detailsProjectSummary.id),
                              expectedVersion: detailsProjectSummary.version,
                              media: "video",
                            })
                              .then((outcome) => {
                                if (outcome.status === "cleared") {
                                  setDetailsProjectSummary((current) =>
                                    current === undefined
                                      ? undefined
                                      : {
                                          ...current,
                                          version: outcome.project.version,
                                          videoGenerationChoice: undefined,
                                        },
                                  );
                                } else {
                                  setError(outcome.message);
                                }
                              })
                              .catch(() =>
                                setError(t("Could not clear the saved video generation choice.")),
                              )
                              .finally(() => setGenerationChoiceBusy(undefined));
                          }
                    }
                    testID="mobile-thread-details-video-ask-again"
                  />
                ) : null}
              </ListSection>
            ) : null}
            {offlineDemo || threadHint === undefined ? null : (
              <Text style={styles.connectionStatus}>{tShared(threadHint)}</Text>
            )}
            {offlineDemo || transport === undefined ? null : selected.mode ===
                THREAD_ROUTE.checkout && checkoutState.thread !== undefined ? (
              <ThreadLevelPanel
                actsAsHostPerson={standing.actsAsHostPerson}
                warnings={fullAccessWarnings}
                onChanged={() => void checkoutState.refresh({ quiet: true })}
                subject={{ mode: THREAD_ROUTE.checkout, thread: checkoutState.thread }}
                transport={transport}
              />
            ) : selected.mode === THREAD_ROUTE.folder && folderState.thread !== undefined ? (
              <ThreadLevelPanel
                actsAsHostPerson={standing.actsAsHostPerson}
                warnings={fullAccessWarnings}
                onChanged={() => void folderState.refresh({ quiet: true })}
                subject={{ mode: THREAD_ROUTE.folder, thread: folderState.thread }}
                transport={transport}
              />
            ) : null}
            {!offlineDemo &&
            transport !== undefined &&
            (selected.mode === THREAD_ROUTE.folder || selected.mode === THREAD_ROUTE.checkout) &&
            routinesProjectId !== undefined ? (
              <DefaultLevelsPanel
                actsAsHostPerson={standing.actsAsHostPerson}
                warnings={fullAccessWarnings}
                mode={selected.mode}
                projectId={routinesProjectId}
                transport={transport}
              />
            ) : null}
            {!offlineDemo && selected.mode === THREAD_ROUTE.checkout && transport !== undefined ? (
              <PullRequestReviewPanel
                {...(confirmCodeOperation === undefined
                  ? {}
                  : { confirmOperation: confirmCodeOperation })}
                threadId={selected.threadId}
                transport={transport}
                watchingOnly={watchingOnly}
              />
            ) : null}
            {!offlineDemo ? (
              <ThreadRoutinesPanel
                scope={routineScope}
                mode={selected.mode}
                onOpen={
                  props.onOpenAutomation === undefined
                    ? undefined
                    : (target) => {
                        setDetailsOpen(false);
                        props.onOpenAutomation?.(target);
                      }
                }
                projectId={routinesProjectId}
                threadId={selected.threadId}
                transport={transport}
              />
            ) : null}
          </ScrollView>
        </BottomSheet>
        {threadGoal.state === "off" ? null : (
          <ThreadGoalSheet
            canChange={selected.mode === THREAD_ROUTE.folder && canActAsHostPerson}
            hostLabel={hostLabel}
            onClose={() => setGoalOpen(false)}
            state={threadGoal}
            transport={transport}
            visible={goalOpen}
          />
        )}
        {offlineDemo || transport === undefined || usesInspectorColumn ? null : (
          <ThreadPanesSheet
            paths={panePaths}
            agents={threadAgents}
            onOpenAgents={() => {
              setPanesOpen(false);
              setAgentsOpen(true);
            }}
            hostLabel={hostLabel}
            hasGitCheckout={hasGitCheckout}
            focusDiff={reviewFocus}
            goal={goalPane}
            onContinueOnDesktop={continueOnDesktop}
            activePane={activePane}
            checkoutThread={
              selected.mode === THREAD_ROUTE.checkout ? checkoutState.thread : undefined
            }
            initialPane={initialPane}
            mode={selected.mode}
            onClose={() => setPanesOpen(false)}
            onOpenCanvases={() => {
              setPanesOpen(false);
              setCanvasesOpen(true);
            }}
            onOpenView={(view) => {
              openSurface(view);
              setPanesOpen(false);
            }}
            onOpenPullRequest={
              props.onOpenPullRequest === undefined
                ? undefined
                : (target) => {
                    setPanesOpen(false);
                    props.onOpenPullRequest?.({ hostId: selected.hostId, target });
                  }
            }
            onOpenTool={(tool) => {
              setPanesOpen(false);
              setOpenTool(tool);
            }}
            onSelectPane={setActivePane}
            onServer={threadProject?.onServer === true}
            watchingOnly={watchingOnly}
            actsAsHostPerson={standing.actsAsHostPerson}
            {...(confirmCodeOperation === undefined ? {} : { confirmCodeOperation })}
            tools={threadTools}
            views={surfaces.filter((entry) => entry.id !== "conversation")}
            threadId={selected.threadId}
            transport={transport}
            visible={panesOpen}
            folderProjectId={routinesProjectId}
          />
        )}
        {(offlineDemo && openingCanvas === undefined) || transport === undefined ? null : (
          <CanvasLibrarySheet
            computerLabel={hostLabel}
            offlineDemo={offlineDemo}
            actsAsHostPerson={standing.actsAsHostPerson}
            onClose={() => {
              setCanvasesOpen(false);
              setOpeningCanvas(undefined);
            }}
            opening={openingCanvas}
            origin={selectedOrigin}
            stale={!staleGate.allowProductMutations}
            threadScope={{
              mode: selected.mode,
              threadId: selected.threadId,
              projectId:
                selected.mode === THREAD_ROUTE.text
                  ? textState.view?.thread.projectId === undefined
                    ? null
                    : String(textState.view.thread.projectId)
                  : (routinesProjectId ?? null),
              workspace:
                selected.mode === THREAD_ROUTE.checkout && checkoutState.thread !== undefined
                  ? {
                      kind: THREAD_WORKSPACE.checkout,
                      projectId: checkoutState.thread.projectId,
                      repositoryId: checkoutState.thread.repositoryId,
                      bindingRevisionId: checkoutState.thread.bindingRevisionId,
                      checkoutId: checkoutState.thread.checkoutId,
                      verified: true,
                    }
                  : selected.mode === THREAD_ROUTE.folder && folderState.thread !== undefined
                    ? Option.getOrUndefined(
                        Schema.decodeUnknownOption(CanvasWorkspaceScope)({
                          kind: THREAD_WORKSPACE.folder,
                          projectId: folderState.thread.projectId,
                          rootId: folderState.thread.id,
                        }),
                      )
                    : undefined,
            }}
            transport={transport}
            visible={canvasesOpen}
            watchingOnly={watchingOnly}
          />
        )}
        {offlineDemo || transport === undefined ? null : selected.mode === THREAD_ROUTE.text ? (
          <CanvasHtmlImportSheet
            canImport={canActAsHostPerson}
            threadTitle={formatScreenshotSafeLabel(selected.title)}
            onClose={() => setOpenTool(undefined)}
            projectId={
              textState.view?.thread.projectId === undefined
                ? undefined
                : String(textState.view.thread.projectId)
            }
            threadId={selected.threadId}
            transport={transport}
            visible={openTool === "import-html"}
          />
        ) : routinesProjectId === undefined ? null : (
          <>
            <ProjectActionsSheet
              actsAsHostPerson={standing.actsAsHostPerson}
              checkoutThread={
                selected.mode === THREAD_ROUTE.checkout && checkoutState.thread !== undefined
                  ? {
                      threadId: selected.threadId,
                      checkoutId: String(checkoutState.thread.checkoutId),
                    }
                  : undefined
              }
              initialActions={threadProject?.actions}
              onClose={() => setOpenTool(undefined)}
              projectId={routinesProjectId}
              projectName={threadProject?.name}
              stale={!staleGate.allowProductMutations}
              transport={transport}
              visible={openTool === "actions"}
              watchingOnly={watchingOnly}
              folderThreadId={selected.mode === THREAD_ROUTE.folder ? selected.threadId : undefined}
            />
            <ProjectTerminalSheet
              projectName={threadProject?.name}
              onClose={() => setOpenTool(undefined)}
              onOpenFile={citedFilesReady ? (path) => void citedFiles.open(path) : undefined}
              onRevokeBrowserGrant={
                selected.mode === THREAD_ROUTE.checkout &&
                checkoutState.thread !== undefined &&
                standing.actsAsHostPerson &&
                !watchingOnly &&
                staleGate.allowProductMutations
                  ? async (terminalId) => {
                      const activeThread = checkoutState.thread;
                      if (activeThread === undefined) return t("Thread is not ready yet.");
                      const result = await revokeMobileTerminalBrowserGrant({
                        transport,
                        thread: activeThread,
                        terminalId,
                      });
                      return result.status === "revoked"
                        ? t("Revoked Browser access for this terminal.")
                        : result.message;
                    }
                  : undefined
              }
              projectId={routinesProjectId}
              transport={transport}
              visible={openTool === "terminal"}
              folderThreadId={selected.mode === THREAD_ROUTE.folder ? selected.threadId : undefined}
            />
            <ProjectPageSheet
              onClose={() => setOpenTool(undefined)}
              projectId={routinesProjectId}
              transport={transport}
              visible={openTool === "page"}
            />
            {threadIsScratch ? (
              <PromoteScratchProjectSheet
                expectedVersion={threadProject?.version}
                initialName={selected.title}
                onClose={() => setPromoteOpen(false)}
                onPromoted={() => {
                  void refreshThreads();
                  void refresh({ quiet: true });
                }}
                projectId={routinesProjectId}
                transport={transport}
                visible={promoteOpen}
              />
            ) : null}
          </>
        )}
        <RewindSheet {...turnActions.sheet} />
        <ImagePreviewModal
          onClose={citedFiles.closeImage}
          onOpenNativeViewer={
            citedFiles.image === undefined
              ? undefined
              : () => {
                  const image = citedFiles.image;
                  if (image === undefined) return;
                  void openCachedNativePreview(image, (message) =>
                    Alert.alert(image.title, tShared(message)),
                  );
                }
          }
          title={citedFiles.image?.title ?? ""}
          uri={citedFiles.image?.uri}
          visible={citedFiles.image !== undefined}
        />
        <OutsideContentReviewSheet
          actsAsHostPerson={standing.actsAsHostPerson}
          atFullAccess={atFullAccess}
          mode={selected.mode}
          onClose={() => setOutsideContentOpen(false)}
          onUpdated={setOutsideContent}
          state={outsideContent}
          threadId={selected.threadId}
          transport={offlineDemo ? undefined : transport}
          visible={outsideContentOpen}
          watchingOnly={watchingOnly}
        />
        <AttachSourceSheet
          onInsert={inserts ? () => openInsertRef.current?.() : undefined}
          onClose={() => setAttachOpen(false)}
          onPasteImage={pasteImageFromClipboard}
          onSelect={attachFrom}
          help={unreached ? WAITING_FILES_COPY.sheetHelp : undefined}
          sources={attachmentOffer.sources}
          visible={attachOpen}
        />
        <ModelPickerSheet
          search={modelSearch}
          modelPreferences={modelPreferences?.(hostId)}
          {...(selected.mode === THREAD_ROUTE.text
            ? {
                onClose: () => setFolderlessModelOpen(false),
                onChangeValue: textState.setModelOptionValue,
                onSelect: (id: string) => {
                  textState.setModelOptionId(id);
                  // A model with settings keeps the sheet open so they can be set.
                  if (
                    selectableModelSettings(
                      models.options.find((option) => option.id === id)?.settings,
                    ).length === 0
                  ) {
                    setFolderlessModelOpen(false);
                  }
                },
                options: models.options,
                selectedId: textState.modelOptionId,
                settings: selectedModel?.settings,
                values: textState.modelOptionValues,
                visible: folderlessModelOpen && editableSheet,
              }
            : threadModelPicker.sheet)}
        />
      </ScreenBody>
      {standaloneInspector ? (
        <View
          style={{
            width: inspectorColumnWidth(windowWidth),
            borderLeftWidth: StyleSheet.hairlineWidth,
            borderLeftColor: colors.hairline,
          }}
          testID="mobile-thread-inspector-column"
        >
          {inspectorPanel}
        </View>
      ) : null}
    </ConnectorAppStage>
  );
  return withVisuals(screen);
}
