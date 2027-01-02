import { threadDraftScope } from "@octant/client-runtime/typed-composer-text";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ContinuedMessageContext } from "../continuity/PhoneContinuation";
import type { ResultQuoteSource } from "../composer/resultQuoteDraft";
import { useFolderlessTurnSender } from "./folderlessTurnSender";
import { DescribedImagesNote } from "../harness/DescribedImagesNote";
import { useThreadHarnessAsk } from "../harness/ThreadHarnessCards";
import { SentAttachmentStrip, type SentAttachment } from "../composer/SentAttachmentStrip";
import { useRetainQuestionnaireDrafts } from "../transcript/questionnaireDrafts";
import { ResultSourceNotice } from "../transcript/ResultQuoteScope";
import { ConversationInputs } from "../continuity/ConversationInputs";
import { threadCompactionSubject } from "../context/CompactionDivider";
import type {
  FolderlessAttachment,
  FolderlessAttachmentId,
  FolderlessAttempt,
  FolderlessAttemptAnsweredQuestion,
  FolderlessContentBody,
  FolderlessThreadView,
  FolderlessTurnId,
  FolderlessTurnRouteDecision,
  FolderlessAttemptId,
} from "@octant/contracts/folderless-threads";
import type { HarnessQuestionFile, ThreadCanvasPreviewReceipt } from "@octant/contracts";
import type { QuestionnaireCardProps } from "../transcript/QuestionnaireCard";
import type { ProviderUsageLimit } from "@octant/contracts/providers";
import type { ThreadCheckpoint } from "@octant/contracts/thread-checkpoints";
import {
  activeFolderlessTurns,
  folderlessTurnAnsweredAttempt,
  standingAttemptOutcome,
} from "@octant/domain/folderless-thread-policy";
import { folderlessAttemptFailureSentence, turnWorkedFor } from "@octant/domain/turn-outcome-words";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { attemptReplyText, resolvedContent } from "./folderlessReply";
import type { PickerGroup } from "@octant/domain";
import { threadHandoffDisclosure } from "../providers/conversationHandoff";
import { providerModelLabel } from "../providers/providerModelLabel";
import { TurnActions } from "../transcript/TurnActions";
import { TurnHeader, TurnLiveLine, turnOutcomeWord, TurnTime } from "../transcript/TurnHeader";
import {
  TranscriptHandoff,
  handoffEndpointLabel,
  resolveTranscriptHandoff,
} from "../transcript/TranscriptHandoff";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { TurnLoopStallNotice } from "../transcript/TurnLoopStallNotice";
import { HarnessRetryStatus } from "../transcript/HarnessRetryStatus";
import {
  memo,
  useCallback,
  useEffect,
  useContext,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { CircleCheck, MessageCircle } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSeparatorWithLabel } from "../ui/base/OctantSeparator";
import { ThreadCheckpointControls } from "../checkpoints/ThreadCheckpointControls";
import { copyText, TurnActionMenu, type TurnAction } from "../transcript/TurnActionMenu";
import { SideTaskInline } from "../followUps/SideTaskCards";
import {
  LazyProviderQuestionCard as ProviderQuestionCard,
  LazyQuestionnaireSummary as QuestionnaireSummary,
} from "../transcript/LazyProviderQuestionCard";
import { UsageLimitNotice } from "../transcript/UsageLimitNotice";
import { ThreadTasksPanel } from "../transcript/ThreadTasksPanel";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { NO_TURN_ACTIVITY, runningStepTitle, toolStepsActivity } from "../transcript/turnActivity";
import { useToolCallRecordsReader } from "../transcript/toolCallRecordsReader";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import type { TranscriptOutlinePreview } from "../transcript/TranscriptOutline";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import type { CitedFile } from "../markdown/citedFile";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import { SentMessageText } from "../transcript/SentMessageText";
import { followSelectionWithin } from "../transcript/selectionOwner";
import { ChildResultCards, SteeredChildResults } from "../agents/ChildResultCards";
import { SideTaskReportCards } from "../agents/SideTaskReportCards";
import { RemoteHelperResultCards } from "../agents/RemoteHelperResultCards";
import { HelperQuestionCards, SteeredHelperQuestions } from "../agents/HelperQuestionCards";
import { SteeredMessages } from "../messageQueue/SteeredMessages";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  LoadEarlierMessages,
  type LoadEarlierMessagesState,
} from "../transcript/LoadEarlierMessages";
import type {
  FolderlessTranscriptWindowState,
  FolderlessWindowPageState,
} from "./folderlessTranscriptWindow";

/** What a conversation with no message in it says in its place. */
export interface EmptyConversation {
  readonly title: string;
  readonly detail?: string;
  /** Questions to start from. Pressing one writes it in the message box and never sends it. */
  readonly examples?: ReadonlyArray<string>;
}

const NEW_CONVERSATION: EmptyConversation = {
  title: "Start the conversation",
};

export interface FolderlessTranscriptProps {
  readonly readOnly?: boolean;
  readonly emptyConversation?: EmptyConversation;
  /** Puts an example question in the message box. Without it no example is offered. */
  readonly onUseExample?: ((question: string) => void) | undefined;
  /** A sent attachment's bytes, through the thread's own attachment route. */
  readonly readAttachment?: (attachment: FolderlessAttachment) => Promise<Blob>;
  readonly readAttachmentThumbnail?: (attachment: FolderlessAttachment) => Promise<Blob>;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  /** The decoded, authoritative transcript projection. */
  readonly view: FolderlessThreadView;
  readonly onReturnSideChatReply?: (
    turnId: FolderlessTurnId,
    attemptId: FolderlessAttemptId,
  ) => void;
  readonly sideChatReturnPending?: boolean;
  /** What the thread places after a turn, such as a Canvas that turn wrote. */
  readonly afterTurn?: (turn: FolderlessThreadView["turns"][number]) => ReactNode;
  /**
   * What the thread places inside a turn's last reply, above its text, such as
   * the Canvas that turn wrote. Undefined when the turn has nothing to place,
   * so a reply with nothing above it keeps its memoized render.
   */
  readonly beforeReply?: (turn: FolderlessThreadView["turns"][number]) => ReactNode;
  /**
   * Draws the Canvas version a preview call drew, inside its opened tool row.
   * Keep it stable across renders: every attempt row receives it.
   */
  readonly canvasPreview?: (preview: ThreadCanvasPreviewReceipt) => ReactNode;
  /**
   * Reaches the host for the connector apps a tool call kept, drawn under the
   * call. Absent leaves the rows without their apps. Keep it stable across
   * renders: every memoized attempt row receives it.
   */
  readonly connectorAppClient?: Pick<CanvasClient, "runConnectorApp"> | undefined;
  /**
   * Runs an attempt again: a failed or interrupted attempt retries, and a
   * completed one regenerates. The server decides what the attempt allows.
   */
  readonly onRetryAttempt?: (turnId: FolderlessTurnId, attemptId: FolderlessAttemptId) => void;
  /** Stops the running attempt from an inline loop or stall notice. */
  readonly onStopTurn?: () => void;
  readonly stoppingTurn?: boolean;
  /** Starts a second thread carrying the conversation through this turn. */
  readonly onBranchTurn?: (turnId: FolderlessTurnId) => void;
  /**
   * Asks to rewind the thread to just before this turn. `prompt` is the
   * person's message from it, which returns to the composer; it is absent
   * where the turn holds no message of theirs. `removedTurns` counts the turns
   * the rewind takes out, this one included.
   */
  readonly onRewindTurn?: (input: {
    readonly turnId: FolderlessTurnId;
    readonly prompt: string | undefined;
    readonly removedTurns: number;
  }) => void;
  /**
   * Quotes a finished assistant excerpt into the same thread's composer as a
   * quote chip. Absent when the surface cannot accept quotes.
   */
  readonly onQuoteSelection?: (input: {
    readonly turnId: FolderlessTurnId;
    readonly text: string;
    readonly source?: ResultQuoteSource;
  }) => void;
  /** True while a turn is running, so rewinding and forking stay unavailable. */
  readonly busy?: boolean;
  /**
   * The points this conversation is marked at, and the gestures that change
   * them. Absent on a host that serves no checkpoint surface, which keeps the
   * affordance off the transcript rather than offering a marker nothing would
   * record.
   */
  readonly checkpoints?: FolderlessTranscriptCheckpoints;
  /** Scrolls this turn into the window. Used by jump-to-message. */
  readonly revealTurnId?: FolderlessTurnId;
  /** Called once `revealTurnId` is on screen; the jump is then spent. */
  readonly onTurnRevealed?: () => void;
  /** Opens a file cited in a reply in this thread's read-only Files preview. */
  readonly onOpenCitedFile?: (file: CitedFile) => void;
  /**
   * A message the user has already sent that the host has not begun running,
   * because a response was still in flight when it was sent. It belongs at the
   * end of the transcript with every other sent message, not in the composer.
   */
  readonly pendingUserMessage?: string;
  /** The picker's provider and model names, so a reply can say who answered. */
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  /**
   * What else of the thread is loaded or offered beside `view`'s newest turns,
   * and the controls that load more. Absent for a view that is the whole
   * thread.
   */
  readonly transcriptWindow?: FolderlessTranscriptWindowControls;
}

export interface FolderlessTranscriptWindowControls {
  readonly state: FolderlessTranscriptWindowState;
  readonly onLoadEarlier: () => void;
  readonly onLoadLater: () => void;
  readonly onJumpToLatest: () => void;
  readonly loadResultRow?: (row: string) => Promise<boolean>;
}

export interface FolderlessTranscriptCheckpoints {
  /** Keyed by the turn each marked checkpoint sits on. */
  readonly byTurnId: ReadonlyMap<string, ThreadCheckpoint>;
  readonly busy: boolean;
  readonly message?: string;
  readonly onMark: (turnId: FolderlessTurnId, label: string) => void;
  readonly onForget: (checkpoint: ThreadCheckpoint) => void;
  readonly onRestore: (checkpoint: ThreadCheckpoint, title: string) => void;
}

/**
 * The run-state word an attempt stopped on a usage limit wears instead of
 * "Waiting" — parked is its outcome, limited is its reason.
 */
const usageLimitLabels: Record<ProviderUsageLimit["kind"], string> = {
  temporary: "Rate limited",
  exhausted: "Usage exhausted",
  billing: "Billing problem",
};

function AttemptFailureNotice(props: { readonly attempt: FolderlessAttempt }) {
  const failure = props.attempt.failure;
  const code = failure?.code;
  const seen = useRef(code);
  const [announce, setAnnounce] = useState(false);
  useEffect(() => {
    if (code !== undefined && seen.current === undefined) setAnnounce(true);
    seen.current = code;
  }, [code]);
  if (failure === undefined) {
    return props.attempt.outcome === "failed" ? (
      <p className="conversation-transcript__failure">
        This reply failed, and no reason was given. Try again, or send a new message.
      </p>
    ) : null;
  }
  return (
    <p
      className="conversation-transcript__failure"
      {...(announce ? { role: "alert" as const } : {})}
    >
      {folderlessAttemptFailureSentence(failure)}
    </p>
  );
}

export function FolderlessTranscript(props: FolderlessTranscriptProps) {
  const continuedMessage = useContext(ContinuedMessageContext);
  const replyElement = useRef<HTMLElement | null>(null);
  useRetainQuestionnaireDrafts(
    threadDraftScope(THREAD_ROUTE.text, String(props.view.thread.id)),
    activeFolderlessTurns(props.view.turns).flatMap((turn) =>
      turn.attempts.flatMap((attempt) =>
        attempt.pendingQuestion === undefined ? [] : [folderlessQuestionDraftRequestId(attempt)],
      ),
    ),
  );

  const hostAccounts = useHostProviderAccounts();
  // The newest reply's task list, for the Tasks dock panel. Read from the live
  // view, not a detached jump back, so the panel always shows current work.
  const liveTurns = props.view.turns;
  // Every reply stays on screen, a regenerated one beside the original, so the
  // newest reply that wrote a list is the current one; a list it cleared
  // (an empty one) ends the search rather than reviving an older list.
  const latestTasks = useMemo(() => {
    const attempts = activeFolderlessTurns(liveTurns).flatMap((turn) => turn.attempts);
    for (const attempt of attempts.toReversed()) {
      if (attempt.tasks === undefined) continue;
      if (attempt.tasks.length === 0) return undefined;
      return {
        running: attempt.outcome === "queued" || attempt.outcome === "streaming",
        startedAt: String(attempt.createdAt),
        tasks: attempt.tasks.map((task) => ({
          id: task.taskId,
          state: task.state,
          summary: task.summary,
          ...(task.runningSummary === undefined ? {} : { runningSummary: task.runningSummary }),
        })),
      };
    }
    return undefined;
  }, [liveTurns]);
  usePublishThreadTaskList(String(props.view.thread.id), latestTasks);

  const [checkpointDraft, setCheckpointDraft] = useState<
    { readonly turnId: string; readonly kind: "mark" | "restore" } | undefined
  >(undefined);
  // Keep settled `AttemptBlock` rows memoized across streaming deltas even when
  // parent workspaces pass fresh inline handler closures on each render.
  const attemptCallbacksRef = useRef({
    onBranchTurn: props.onBranchTurn,
    onOpenCitedFile: props.onOpenCitedFile,
    onQuoteSelection: props.onQuoteSelection,
    onRetryAttempt: props.onRetryAttempt,
    onStopTurn: props.onStopTurn,
  });
  attemptCallbacksRef.current = {
    onBranchTurn: props.onBranchTurn,
    onOpenCitedFile: props.onOpenCitedFile,
    onQuoteSelection: props.onQuoteSelection,
    onRetryAttempt: props.onRetryAttempt,
    onStopTurn: props.onStopTurn,
  };
  const hasBranchTurn = props.onBranchTurn !== undefined;
  const hasOpenCitedFile = props.onOpenCitedFile !== undefined;
  const hasQuoteSelection = props.onQuoteSelection !== undefined;
  const hasRetryAttempt = props.onRetryAttempt !== undefined;
  const hasStopTurn = props.onStopTurn !== undefined;
  const fileActions = useMemo(
    () =>
      hasOpenCitedFile
        ? {
            openCitedFile: (file: CitedFile) => attemptCallbacksRef.current.onOpenCitedFile?.(file),
          }
        : undefined,
    [hasOpenCitedFile],
  );
  const stableBranchTurn = useMemo(
    () =>
      hasBranchTurn
        ? (turnId: FolderlessTurnId) => attemptCallbacksRef.current.onBranchTurn?.(turnId)
        : undefined,
    [hasBranchTurn],
  );
  const stableQuoteSelection = useMemo<FolderlessTranscriptProps["onQuoteSelection"]>(
    () =>
      hasQuoteSelection
        ? (selection) => attemptCallbacksRef.current.onQuoteSelection?.(selection)
        : undefined,
    [hasQuoteSelection],
  );
  const stableRetryAttempt = useMemo<FolderlessTranscriptProps["onRetryAttempt"]>(
    () =>
      hasRetryAttempt
        ? (...args) => attemptCallbacksRef.current.onRetryAttempt?.(...args)
        : undefined,
    [hasRetryAttempt],
  );
  const stableStopTurn = useMemo<FolderlessTranscriptProps["onStopTurn"]>(
    () => (hasStopTurn ? () => attemptCallbacksRef.current.onStopTurn?.() : undefined),
    [hasStopTurn],
  );
  const windowState = props.transcriptWindow?.state;
  // A jump to a turn far back shows the run that holds it in place of the
  // newest turns; the newest turns keep receiving live updates meanwhile.
  const detached = windowState?.detached;
  const shown = detached?.view ?? props.view;
  // A revised or rewound message never leaves the journal, so the transcript
  // shows the conversation as it now stands and the turns it left out stay
  // behind it.
  const turns = useMemo(() => activeFolderlessTurns(shown.turns), [shown.turns]);
  const loadedTurnIds = useMemo(() => new Set(turns.map((turn) => String(turn.id))), [turns]);
  const previousTurnAttemptByTurnId = useMemo(() => {
    const map = new Map<string, FolderlessAttempt>();
    let previous: FolderlessAttempt | undefined;
    for (const turn of turns) {
      if (previous !== undefined) map.set(String(turn.id), previous);
      const latest = turn.attempts.at(-1);
      if (latest !== undefined) previous = latest;
    }
    return map;
  }, [turns]);
  const folderlessReplyInFlight = turns.some((turn) =>
    turn.attempts.some(
      (attempt) => attempt.outcome === "queued" || attempt.outcome === "streaming",
    ),
  );
  const turnIndexById = useMemo(
    () => new Map(turns.map((turn, index) => [String(turn.id), index])),
    [turns],
  );
  // A windowed view holds active turns only, so the host counts the left-out ones.
  const revisedTurnCount =
    windowState?.supersededTurnCount ?? props.view.turns.length - turns.length;
  const contentById = useMemo(
    () => new Map(shown.contents.map((content) => [String(content.contentId), content])),
    [shown.contents],
  );
  const folderlessTurnSender = useFolderlessTurnSender();
  const folderlessThread = props.view.thread;
  const turnSender = useCallback(
    (turn: FolderlessThreadView["turns"][number]) =>
      folderlessTurnSender(
        folderlessThread,
        turn,
        resolvedContent(contentById, turn.userMessageRef, "user")?.body,
      ),
    [folderlessThread, folderlessTurnSender, contentById],
  );
  const attachmentById = useMemo(
    () => new Map(shown.attachments.map((attachment) => [String(attachment.id), attachment])),
    [shown.attachments],
  );
  // A Chat row is a whole turn, so every row is a mark on the turn rail.
  const outlinePreview = useMemo(
    () =>
      (
        rows: ReadonlyArray<FolderlessThreadView["turns"][number]>,
        index: number,
      ): TranscriptOutlinePreview => {
        const turn = rows[index];
        if (turn === undefined) return { prompt: "" };
        const answering = folderlessTurnAnsweredAttempt(turn) ?? turn.attempts.at(-1);
        const sender = turnSender(turn);
        return {
          prompt:
            sender?.text ?? resolvedContent(contentById, turn.userMessageRef, "user")?.body ?? "",
          sender,
          reply: answering === undefined ? undefined : attemptReplyText(answering, contentById),
        };
      },
    [contentById, turnSender],
  );
  const citationsByAttempt = useMemo(
    () => groupCitationsByAttempt(shown.citations),
    [shown.citations],
  );
  const routeDecisionByTurn = useMemo(
    () =>
      new Map((shown.routeDecisions ?? []).map((decision) => [String(decision.turnId), decision])),
    [shown.routeDecisions],
  );
  // A Waiting decision is durable even though its turn was never accepted, so
  // it must stay visible without a matching transcript turn.
  // Route receipts for superseded turns are not orphans: their turn still
  // exists in the thread's history, it is simply no longer displayed. A
  // windowed read carries a receipt only with its turn's page, or, when the
  // turn was never accepted, with the newest page, so a receipt for a turn on
  // an unloaded page never arrives to be mistaken for an orphan.
  const turnIds = new Set(props.view.turns.map((turn) => String(turn.id)));
  const orphanedRouteDecisions =
    detached === undefined
      ? (props.view.routeDecisions ?? []).filter(
          (decision) => !turnIds.has(String(decision.turnId)),
        )
      : [];
  const earlierRow: LoadEarlierMessagesState | undefined =
    props.transcriptWindow === undefined || windowState === undefined
      ? undefined
      : detached !== undefined
        ? pageRowState(detached.earlier, detached.hasEarlier)
        : windowState.offerEarlier
          ? pageRowState(windowState.earlier, windowState.hasEarlier)
          : undefined;

  // The scroll frame spans the pane so its scrollbar sits at the pane's edge,
  // as it does in Work and Code; each piece of content takes the thread
  // column itself.
  const lead = (
    <>
      {props.view.thread.handoffWarning === undefined ? null : (
        <p
          aria-label="Historical attachment warning"
          aria-live="polite"
          className="conversation-transcript__handoff-warning thread-column"
          role="status"
        >
          {handoffWarningText(props.view.thread.handoffWarning)}
        </p>
      )}
      {props.view.thread.branchedFrom === undefined ? null : (
        <p className="conversation-transcript__provenance thread-column" role="status">
          {branchOriginText(props.view.thread.branchedFrom)}
        </p>
      )}
      {props.checkpoints?.message === undefined ? null : (
        <p className="conversation-transcript__provenance thread-column" role="status">
          {props.checkpoints.message}
        </p>
      )}
      {revisedTurnCount === 0 ? null : (
        <p className="conversation-transcript__provenance thread-column" role="status">
          {revisedTurnCount === 1
            ? "1 earlier message was revised or rewound. This is the conversation as it now stands; the earlier version stays in this thread's history."
            : `${revisedTurnCount} earlier messages were revised or rewound. This is the conversation as it now stands; the earlier versions stay in this thread's history.`}
        </p>
      )}
      {earlierRow === undefined || props.transcriptWindow === undefined ? null : (
        <div className="thread-column">
          <LoadEarlierMessages onLoad={props.transcriptWindow.onLoadEarlier} state={earlierRow} />
        </div>
      )}
    </>
  );

  const pendingMessage =
    props.pendingUserMessage === undefined ? null : (
      <div className="conversation-transcript__turn">
        <article aria-label="Your message" className="turn-user">
          <div className="bubble">
            <p>{props.pendingUserMessage}</p>
          </div>
        </article>
      </div>
    );

  const trail =
    detached !== undefined && props.transcriptWindow !== undefined ? (
      <div className="thread-column">
        <FolderlessDetachedRangeEnd
          hasLater={detached.hasLater}
          later={detached.later}
          onJumpToLatest={props.transcriptWindow.onJumpToLatest}
          onLoadLater={props.transcriptWindow.onLoadLater}
        />
      </div>
    ) : (
      <div className="thread-column">
        {orphanedRouteDecisions.map((decision) => (
          <RouteReceipt decision={decision} key={String(decision.turnId)} />
        ))}
        {pendingMessage}
      </div>
    );

  if (turns.length === 0) {
    const empty = props.emptyConversation ?? NEW_CONVERSATION;
    return (
      <section aria-label="Conversation" className="conversation-transcript transcript-scroll">
        {lead}
        <div className="conversation-transcript__empty">
          {/* The mark every panel empty state carries, in the muted ink. */}
          <MessageCircle aria-hidden="true" className="text-muted-foreground" size={16} />
          <h2>{props.readOnly === true ? "No messages yet" : empty.title}</h2>
          {props.readOnly === true || empty.detail === undefined ? null : <p>{empty.detail}</p>}
          {props.readOnly === true || props.onUseExample === undefined
            ? null
            : empty.examples?.map((question) => (
                <OctantButton
                  key={question}
                  onClick={(event) => {
                    // The question is a start to write on, so the keyboard goes to the
                    // message box first and the caret then follows the words in.
                    event.currentTarget
                      .closest(".conversation-workspace")
                      ?.querySelector<HTMLElement>('[role="textbox"]')
                      ?.focus();
                    props.onUseExample?.(question);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {question}
                </OctantButton>
              ))}
          <ResultSourceNotice
            key={String(props.view.thread.id)}
            missing
            loadRow={props.transcriptWindow?.loadResultRow}
          />
        </div>
        {trail}
      </section>
    );
  }

  return (
    <TranscriptWindow
      ariaLabel="Conversation"
      className="conversation-transcript transcript-scroll"
      estimateSize={160}
      gap={20}
      compactionSubject={threadCompactionSubject("thread.text", String(props.view.thread.id))}
      itemAt={turnEndedAt}
      itemKey={folderlessTurnKey}
      awaitingRefresh={windowState?.awaitingRefresh === true}
      items={turns}
      outlineMarks={everyTurn}
      outlinePreview={outlinePreview}
      loadResultRow={props.transcriptWindow?.loadResultRow}
      hostFind={{
        mode: THREAD_ROUTE.text,
        threadId: String(props.view.thread.id),
        loadedTurns: loadedTurnIds,
      }}
      {...(props.afterTurn === undefined ? {} : { afterItem: props.afterTurn })}
      itemTag="li"
      // Showing a different run (a jump, or Jump to latest) starts the list
      // over: it opens on the jump target, or at the end on the way back. A
      // jumped-to run that joins the newest turns keeps its rows and the
      // reader's place.
      key={`${String(props.view.thread.id)}:${String(windowState?.shownRun ?? 0)}`}
      {...(detached === undefined ? {} : { followOutput: false })}
      lead={lead}
      listClassName="conversation-transcript__turns thread-column"
      listLabel="Thread transcript"
      listTag="ol"
      renderItem={(turn) => {
        const userContent = resolvedContent(contentById, turn.userMessageRef, "user");
        const attachments = turn.attachmentIds.map((id) => attachmentById.get(String(id)));
        // The host wrote a delivered turn, not the person: it is a subagent's
        // result or a side task's report and reads as one, and there is no
        // message of theirs to return to the composer. The mark alone decides
        // that, so a body the content store cannot serve still renders as the
        // delivery it journaled rather than as the person's own message.
        const delivery =
          turn.delivery !== undefined
            ? { body: userContent?.body ?? "The delivered report's text is unavailable." }
            : undefined;
        const sentBy = turnSender(turn);
        const checkpoints = props.checkpoints;
        const marked = checkpoints?.byTurnId.get(String(turn.id));
        const routeDecision = routeDecisionByTurn.get(String(turn.id));
        const attachmentList =
          attachments.length > 0 ? (
            <FolderlessSentAttachments
              threadId={props.view.thread.id}
              attachmentById={attachmentById}
              ids={turn.attachmentIds}
              read={props.readAttachment}
              readThumbnail={props.readAttachmentThumbnail}
              turnId={String(turn.id)}
            />
          ) : null;

        const turnCitations = turn.attempts.flatMap(
          (attempt) => citationsByAttempt.get(String(attempt.id)) ?? [],
        );
        // One body per attempt, joined before the markers are stripped: the
        // runner persists every streamed delta as its own reference, so a
        // marker split across deltas ("Claim.\uE200cite\uE202turn" then
        // "9view0\uE201 Next sentence.") leaked "9view0" into both copies when
        // each reference was cleaned on its own.
        const assistantBodies = turn.attempts.flatMap((attempt) => {
          const text = attemptReplyText(attempt, contentById);
          return text === undefined ? [] : [text];
        });
        // From a person's message a fork runs through the turn before it and a
        // rewind removes this turn; from a reply, a fork runs through this
        // turn and a rewind removes the turns after it.
        const turnIndex = turnIndexById.get(String(turn.id)) ?? -1;
        const previousTurn = turnIndex > 0 ? turns[turnIndex - 1] : undefined;
        const nextTurn = turnIndex >= 0 ? turns[turnIndex + 1] : undefined;
        // Only what the person wrote comes back to their composer.
        const nextPrompt =
          nextTurn === undefined ||
          nextTurn.delivery !== undefined ||
          turnSender(nextTurn) !== undefined
            ? undefined
            : resolvedContent(contentById, nextTurn.userMessageRef, "user")?.body;
        const answered = folderlessTurnAnsweredAttempt(turn) !== undefined;
        const forkFromMessage = props.onBranchTurn !== undefined ? previousTurn : undefined;
        const forkFromReply = props.onBranchTurn !== undefined && answered ? turn : undefined;
        // A detached range holds only the turns around a jump, so it cannot say how
        // many a rewind would take out; the newest messages can.
        const canRewind =
          props.onRewindTurn !== undefined && turnIndex >= 0 && detached === undefined;
        const copyMarkdown = assistantBodies.some((body) => body.trim().length > 0);
        const messageActions = folderlessTurnActions({
          role: "user",
          busy: props.busy === true,
          canFork: forkFromMessage !== undefined,
          canRewind,
          canCopyMarkdown: copyMarkdown,
          checkpointsAvailable: checkpoints !== undefined,
          checkpointBusy: checkpoints?.busy === true,
          marked: marked !== undefined,
        });
        const replyActions = [
          ...folderlessTurnActions({
            role: "assistant",
            busy: props.busy === true,
            canFork: forkFromReply !== undefined,
            canRewind:
              props.onRewindTurn !== undefined && nextTurn !== undefined && detached === undefined,
            canCopyMarkdown: false,
            checkpointsAvailable: false,
            checkpointBusy: false,
            marked: false,
          }),
        ];
        const returnAttempt = folderlessTurnAnsweredAttempt(turn);
        if (props.onReturnSideChatReply !== undefined && returnAttempt?.outcome === "completed") {
          replyActions.push({
            value: "source-draft",
            label: "Use in source draft",
            disabled: props.sideChatReturnPending === true,
          });
        }
        const onAction = (value: string) => {
          if (value === "source-draft") {
            if (!props.sideChatReturnPending && returnAttempt?.outcome === "completed")
              props.onReturnSideChatReply?.(turn.id, returnAttempt.id);
            return;
          }
          if (value === "fork-message") {
            if (forkFromMessage !== undefined) props.onBranchTurn?.(forkFromMessage.id);
          } else if (value === "fork-reply") props.onBranchTurn?.(turn.id);
          else if (value === "rewind-message") {
            props.onRewindTurn?.({
              turnId: turn.id,
              prompt:
                delivery === undefined && sentBy === undefined ? userContent?.body : undefined,
              removedTurns: turns.length - turnIndex,
            });
          } else if (value === "rewind-reply") {
            if (nextTurn !== undefined)
              props.onRewindTurn?.({
                turnId: nextTurn.id,
                prompt: nextPrompt,
                removedTurns: turns.length - turnIndex - 1,
              });
          } else if (value === "checkpoint-mark") {
            setCheckpointDraft({ turnId: String(turn.id), kind: "mark" });
          } else if (value === "checkpoint-restore") {
            setCheckpointDraft({ turnId: String(turn.id), kind: "restore" });
          } else if (value === "checkpoint-forget") {
            if (marked !== undefined) checkpoints?.onForget(marked);
          } else if (value === "copy-markdown") {
            void copyText(assistantBodies.join("\n\n").trim());
          } else if (value === "copy-references") {
            void copyText(
              folderlessTurnReferenceText({
                userBody: sentBy?.text ?? userContent?.body,
                attachments: attachments.map(
                  (attachment) => attachment?.displayName ?? "Attachment is unavailable.",
                ),
                assistantBodies,
                citations: turnCitations.map((citation) => {
                  const sourceUrl = safeCitationUrl(citation.sourceUrl);
                  return sourceUrl === undefined
                    ? citation.sourceTitle
                    : `${citation.sourceTitle} · ${sourceUrl}`;
                }),
              }),
            );
          }
        };

        const providerGroups = props.providerGroups ?? [];
        const firstAttempt = turn.attempts[0];
        const previousTurnAttempt = previousTurnAttemptByTurnId.get(String(turn.id));
        const turnHandoff =
          firstAttempt === undefined
            ? undefined
            : resolveTranscriptHandoff({
                previous: previousTurnAttempt,
                current: firstAttempt,
                handoff: firstAttempt.handoff,
                disclosure:
                  firstAttempt.handoff === undefined
                    ? undefined
                    : threadHandoffDisclosure(firstAttempt.handoff, (selection) =>
                        handoffEndpointLabel(providerGroups, hostAccounts, selection),
                      ),
              });
        return (
          <div className="conversation-transcript__turn">
            {turnHandoff === undefined ? null : (
              <TranscriptHandoff entry={turnHandoff} providerGroups={providerGroups} />
            )}
            <TurnActionMenu
              location={{
                mode: THREAD_ROUTE.text,
                threadId: String(props.view.thread.id),
                turnId: String(turn.id),
                message: { role: "user", contentId: String(turn.userMessageRef.contentId) },
              }}
              actions={messageActions}
              onAction={onAction}
              words={
                delivery !== undefined || sentBy !== undefined || userContent === undefined
                  ? undefined
                  : { kind: "prompt", text: userContent.body }
              }
            >
              <MessageArticle
                label={
                  delivery !== undefined
                    ? turn.delivery?.kind === "side-task-report"
                      ? "Report from side task"
                      : turn.delivery?.kind === "delegation-result"
                        ? "Results from agents on other members"
                        : turn.delivery?.kind === "helper-question"
                          ? "Questions from agents"
                          : "Agent results"
                    : "Your message"
                }
                sender={sentBy}
                className={
                  delivery !== undefined
                    ? "turn-child-result"
                    : sentBy === undefined
                      ? "turn-user"
                      : "turn-sender"
                }
              >
                {delivery !== undefined ? (
                  turn.delivery?.kind === "side-task-report" ? (
                    <SideTaskReportCards text={delivery.body} />
                  ) : turn.delivery?.kind === "delegation-result" ? (
                    <RemoteHelperResultCards text={delivery.body} />
                  ) : turn.delivery?.kind === "helper-question" ? (
                    <HelperQuestionCards text={delivery.body} />
                  ) : (
                    <ChildResultCards
                      providerGroups={props.providerGroups}
                      rowKey={String(turn.id)}
                      onQuote={
                        props.onQuoteSelection === undefined
                          ? undefined
                          : (text, source) =>
                              props.onQuoteSelection?.({ turnId: turn.id, text, source })
                      }
                      text={delivery.body}
                    />
                  )
                ) : sentBy !== undefined ? (
                  <SenderMessage at={turn.createdAt} prompt={userContent?.body} sender={sentBy}>
                    {attachmentList}
                  </SenderMessage>
                ) : (
                  <>
                    <div className="bubble">
                      <MessageBody
                        content={userContent}
                        missing="Message content is unavailable."
                        threadMentionIds={turn.threadMentionIds}
                        trackerMentions={turn.trackerMentions}
                      />
                      {attachmentList}
                    </div>
                    <TurnTime
                      at={turn.createdAt}
                      copyValue={userContent?.body}
                      linkMode={THREAD_ROUTE.text}
                    />
                  </>
                )}
                {checkpoints === undefined ? null : (
                  <ThreadCheckpointControls
                    busy={props.busy === true || checkpoints.busy}
                    {...(marked === undefined ? {} : { checkpoint: marked })}
                    defaultLabel={`Message ${String(turn.sequence)}`}
                    {...(checkpointDraft?.turnId === String(turn.id)
                      ? { draft: checkpointDraft.kind }
                      : {})}
                    onCancelDraft={() => setCheckpointDraft(undefined)}
                    onMark={(label) => {
                      checkpoints.onMark(turn.id, label);
                      setCheckpointDraft(undefined);
                    }}
                    onRestore={(title) => {
                      if (marked !== undefined) checkpoints.onRestore(marked, title);
                      setCheckpointDraft(undefined);
                    }}
                  />
                )}
              </MessageArticle>
            </TurnActionMenu>
            {routeDecision === undefined ? null : <RouteReceipt decision={routeDecision} />}
            {(() => {
              const attempts = turn.attempts.map((attempt, index) => {
                const reply = attempt.responseRefs[0] ?? attempt.researchRef;
                const words = UNFINISHED.has(attempt.outcome)
                  ? undefined
                  : attemptReplyText(attempt, contentById);
                return (
                  <TurnActionMenu
                    key={attempt.id}
                    location={{
                      mode: THREAD_ROUTE.text,
                      threadId: String(props.view.thread.id),
                      turnId: String(turn.id),
                      ...(reply
                        ? {
                            message: {
                              role: "assistant" as const,
                              contentId: String(reply.contentId),
                            },
                          }
                        : {}),
                    }}
                    actions={replyActions}
                    label="Reply actions"
                    onAction={onAction}
                    words={
                      words === undefined
                        ? undefined
                        : { kind: "note", text: words, steps: attempt.toolSteps }
                    }
                  >
                    <AttemptBlock
                      readOnly={props.readOnly === true}
                      serverUrl={props.serverUrl}
                      windowCapability={props.windowCapability}
                      attempt={standingAttempt(attempt)}
                      replyRef={
                        props.revealTurnId === turn.id &&
                        continuedMessage?.role === "assistant" &&
                        (attempt.responseRefs.some(
                          (ref) => String(ref.contentId) === continuedMessage.contentId,
                        ) ||
                          String(attempt.researchRef?.contentId) === continuedMessage.contentId)
                          ? replyElement
                          : undefined
                      }
                      responseBody={resolveAttemptResponseBody(attempt, contentById)}
                      canFork={forkFromReply !== undefined}
                      onBranchTurn={stableBranchTurn}
                      forkDisabled={props.busy === true}
                      onQuoteSelection={stableQuoteSelection}
                      onRetryAttempt={stableRetryAttempt}
                      onStopTurn={stableStopTurn}
                      stoppingTurn={props.stoppingTurn}
                      previousAttempt={turn.attempts[index - 1]}
                      handoffRenderedAtTurn={index === 0 && turnHandoff !== undefined}
                      subagentsFrom={attempt.createdAt}
                      {...subagentsUntil(
                        turn.attempts[index + 1]?.createdAt ??
                          turns
                            .slice((turnIndexById.get(String(turn.id)) ?? turns.length) + 1)
                            .find((later) => later.attempts.length > 0)?.attempts[0]?.createdAt,
                      )}
                      providerGroups={props.providerGroups}
                      citations={citationsByAttempt.get(String(attempt.id)) ?? NO_CITATIONS}
                      superseded={turn.attempts
                        .slice(index + 1)
                        .some((later) => later.outcome !== "cancelled")}
                      tailAttempt={
                        detached === undefined &&
                        String(turn.id) === String(turns.at(-1)?.id) &&
                        index === turn.attempts.length - 1
                      }
                      threadUsageResume={props.view.thread.usageResume}
                      beforeReply={
                        index === turn.attempts.length - 1 ? props.beforeReply?.(turn) : undefined
                      }
                      canvasPreview={props.canvasPreview}
                      connectorAppClient={props.connectorAppClient}
                    />
                  </TurnActionMenu>
                );
              });
              return fileActions === undefined ? (
                attempts
              ) : (
                <MarkdownFileActionsContext.Provider value={fileActions}>
                  {attempts}
                </MarkdownFileActionsContext.Provider>
              );
            })()}
            <SteeredChildResults
              rowKey={String(turn.id)}
              onQuote={
                props.onQuoteSelection === undefined
                  ? undefined
                  : (text, source) => props.onQuoteSelection?.({ turnId: turn.id, text, source })
              }
              providerGroups={props.providerGroups}
              steered={turn.steeredResults}
            />
            <SteeredHelperQuestions steered={turn.steeredQuestions} />
            <SteeredMessages steered={turn.steeredMessages} />
            <SideTaskInline
              last={detached === undefined && String(turn.id) === String(turns.at(-1)?.id)}
              loadedTurnIds={loadedTurnIds}
              // A Chat branch waits for every reply in flight in the thread, not
              // only the offering turn's, so the card holds the fork choice too.
              running={folderlessReplyInFlight || turnStillWaits(turn)}
              turnId={String(turn.id)}
            />
          </div>
        );
      }}
      restoreKey={String(props.view.thread.id)}
      {...(props.revealTurnId === undefined ? {} : { revealKey: String(props.revealTurnId) })}
      {...(props.onTurnRevealed === undefined
        ? {}
        : {
            onRevealed: () => {
              replyElement.current?.scrollIntoView?.({ block: "start" });
              props.onTurnRevealed?.();
            },
          })}
      role="region"
      trail={trail}
    />
  );
}

function pageRowState(
  state: FolderlessWindowPageState,
  hasMore: boolean,
): LoadEarlierMessagesState {
  if (state === "loading" || state === "failed") return state;
  return hasMore ? "idle" : "none-left";
}

/**
 * The row under a detached range: the page after it, and the way back to the
 * newest messages. It keeps one height in every state, like the row above.
 */
function FolderlessDetachedRangeEnd(props: {
  readonly hasLater: boolean;
  readonly later: FolderlessWindowPageState;
  readonly onLoadLater: () => void;
  readonly onJumpToLatest: () => void;
}) {
  const loading = props.later === "loading";
  return (
    <div className="conversation-transcript__range-end" data-state={props.later}>
      {props.later === "failed" ? (
        <>
          <span className="oct-meta conversation-transcript__range-note">
            Later messages could not be loaded.
          </span>
          <OctantButton onClick={props.onLoadLater} size="sm" type="button" variant="ghost">
            Try again
          </OctantButton>
        </>
      ) : props.hasLater ? (
        <OctantButton
          aria-busy={loading ? true : undefined}
          disabled={loading}
          focusableWhenDisabled
          onClick={props.onLoadLater}
          size="sm"
          type="button"
          variant="ghost"
        >
          {loading ? "Loading later messages" : "Load later messages"}
        </OctantButton>
      ) : null}
      <OctantButton onClick={props.onJumpToLatest} size="sm" type="button" variant="ghost">
        Jump to latest
      </OctantButton>
    </div>
  );
}

/** An attempt that may still say more: its reply is not yet one to keep. */
const UNFINISHED: ReadonlySet<FolderlessAttempt["outcome"]> = new Set([
  "queued",
  "streaming",
  "waiting",
]);

/**
 * Per-message secondary actions. Each is a proposal: the renderer never
 * decides that a fork, rewind, or checkpoint is allowed, it asks the
 * server, which re-checks the thread's version, lifecycle, and Project
 * scope before anything happens.
 *
 * A person's message and the reply to it each offer Fork from here and Rewind
 * to here, but they mean different points: see the caller.
 */
function folderlessTurnActions(input: {
  readonly role: "user" | "assistant";
  readonly busy: boolean;
  readonly canFork: boolean;
  readonly canRewind: boolean;
  readonly canCopyMarkdown: boolean;
  readonly checkpointsAvailable: boolean;
  readonly checkpointBusy: boolean;
  readonly marked: boolean;
}): ReadonlyArray<TurnAction> {
  const checkpointDisabled = input.busy || input.checkpointBusy;
  const actions: TurnAction[] = [];
  if (input.canFork) {
    actions.push({
      label: "Fork from here",
      value: input.role === "user" ? "fork-message" : "fork-reply",
      ...(input.busy ? { disabled: true } : {}),
    });
  }
  if (input.canRewind) {
    actions.push({
      label: "Rewind to here…",
      value: input.role === "user" ? "rewind-message" : "rewind-reply",
      ...(input.busy ? { disabled: true } : {}),
    });
  }
  // The reply's menu holds only the points the conversation can be taken
  // back or forked from; copying and checkpoints stay with the message's.
  if (input.role === "assistant") return actions;
  if (input.checkpointsAvailable) {
    if (input.marked) {
      actions.push({
        label: "Restore from here",
        value: "checkpoint-restore",
        ...(checkpointDisabled ? { disabled: true } : {}),
      });
      actions.push({
        destructive: true,
        label: "Forget",
        value: "checkpoint-forget",
        ...(checkpointDisabled ? { disabled: true } : {}),
      });
    } else {
      actions.push({
        label: "Mark as checkpoint…",
        value: "checkpoint-mark",
        ...(checkpointDisabled ? { disabled: true } : {}),
      });
    }
  }
  const copyStartsGroup = actions.length === 0 ? {} : { startsGroup: true };
  if (input.canCopyMarkdown) {
    actions.push({
      label: "Copy as Markdown",
      value: "copy-markdown",
      ...copyStartsGroup,
    });
  }
  actions.push({
    label: "Copy turn with sources",
    value: "copy-references",
    ...(input.canCopyMarkdown ? {} : copyStartsGroup),
  });
  return actions;
}

function folderlessTurnReferenceText(input: {
  readonly userBody: string | undefined;
  readonly attachments: ReadonlyArray<string>;
  readonly assistantBodies: ReadonlyArray<string>;
  readonly citations: ReadonlyArray<string>;
}): string {
  return [
    ...(input.userBody === undefined ? [] : [input.userBody]),
    ...input.attachments,
    ...input.assistantBodies,
    ...input.citations,
  ].join("\n");
}

function branchOriginText(
  origin: NonNullable<FolderlessThreadView["thread"]["branchedFrom"]>,
): string {
  const carried = `${origin.carriedTurnCount} ${origin.carriedTurnCount === 1 ? "message" : "messages"}`;
  const attachments =
    origin.omittedAttachmentCount === 0
      ? ""
      : ` ${origin.omittedAttachmentCount} ${origin.omittedAttachmentCount === 1 ? "attachment stayed" : "attachments stayed"} with the original thread.`;
  return `Branched from another conversation, carrying ${carried} of it.${attachments}`;
}

/**
 * Renders the server-authored multi-model route decision verbatim: the
 * selected route (or the requested one for a Waiting decision) and the
 * policy's concise reason. Never invents a route the server did not record.
 */
function RouteReceipt(props: { readonly decision: FolderlessTurnRouteDecision }) {
  const decision = props.decision.decision;
  const requested = decision.request.requestedCandidate ?? decision.request.pool.candidates[0]!;
  const label =
    decision.kind === "selected"
      ? decision.selectionKind === "fallback"
        ? `${requested.modelId} → ${decision.selectedCandidate.modelId} · pool fallback`
        : `${decision.selectedCandidate.modelId} · pool`
      : `${requested.modelId} · pool waiting`;
  const reason = decision.kind === "selected" ? decision.reason : decision.message;
  return (
    <p
      aria-label="Turn route receipt"
      className="conversation-transcript__route-receipt"
      role="status"
    >
      <span>Route: {label}</span>
      <span className="conversation-transcript__route-reason">{reason}</span>
    </p>
  );
}

export interface FolderlessPendingQuestionsProps {
  readonly view: FolderlessThreadView;
  /**
   * Answers a question a running attempt asked and is blocked on. Absent when
   * the surface cannot answer, which keeps the question read-only instead of
   * offering a control nothing would deliver.
   */
  readonly onAnswerQuestion?: (input: {
    readonly turnId: FolderlessTurnId;
    readonly attemptId: FolderlessAttemptId;
    readonly requestId: string;
    readonly answer: string;
    readonly attachments?: ReadonlyArray<HarnessQuestionFile>;
    /** The question asks for a secret: sent as the command's `secretAnswer`, never recorded. */
    readonly secret?: true;
  }) => ReturnType<QuestionnaireCardProps["onAnswer"]>;
  /** Cancels the turn a question belongs to, without answering it. */
  readonly onDismissQuestion?: (turnId: FolderlessTurnId, attemptId: FolderlessAttemptId) => void;
}

/**
 * The questions a running Chat reply asked and is blocked on, docked above the
 * composer where they are answered. The reply that asked keeps its "Waiting
 * for your answer" status in the transcript, and an answered question's
 * summary stays there; only the open card moves, so a long reply cannot carry
 * it out of view.
 */
export function FolderlessPendingQuestions(props: FolderlessPendingQuestionsProps) {
  const { onAnswerQuestion, onDismissQuestion } = props;
  if (onAnswerQuestion === undefined) return null;
  const waiting = activeFolderlessTurns(props.view.turns).flatMap((turn) =>
    turn.attempts.flatMap((attempt) =>
      attempt.pendingQuestion === undefined ? [] : [{ attempt, question: attempt.pendingQuestion }],
    ),
  );
  if (waiting.length === 0) return null;
  const scope = threadDraftScope(THREAD_ROUTE.text, String(props.view.thread.id));
  // The cards stand in the thread's one stack of asks, which the workspace
  // draws round them with its other cards that ask.
  return (
    <>
      {waiting.map(({ attempt, question }) => (
        <ProviderQuestionCard
          key={folderlessQuestionDraftRequestId(attempt)}
          draftIdentity={{ scope, requestId: folderlessQuestionDraftRequestId(attempt) }}
          questionnaire={question.questionnaire}
          fileTarget={
            question.secret === true || question.attachmentKinds === undefined
              ? undefined
              : {
                  threadId: String(props.view.thread.id),
                  requestId: question.requestId,
                  kinds: question.attachmentKinds,
                  imageMediaTypes: question.imageMediaTypes,
                }
          }
          onAnswer={(answer, attachments) =>
            onAnswerQuestion({
              turnId: attempt.turnId,
              attemptId: attempt.id,
              requestId: question.requestId,
              answer,
              ...(attachments === undefined ? {} : { attachments }),
              ...(question.secret === true ? { secret: true } : {}),
            })
          }
          onDismiss={
            onDismissQuestion === undefined
              ? undefined
              : () => onDismissQuestion(attempt.turnId, attempt.id)
          }
          options={question.options}
          {...(question.questionIndex === undefined
            ? {}
            : { questionIndex: question.questionIndex, questionCount: question.questionCount })}
          prompt={question.prompt}
          secret={question.secret === true}
        />
      ))}
    </>
  );
}

function folderlessQuestionDraftRequestId(attempt: FolderlessAttempt): string {
  return JSON.stringify([
    String(attempt.turnId),
    String(attempt.id),
    attempt.pendingQuestion?.requestId,
  ]);
}

// One shared empty list, so a reply without citations does not hand the
// memoized block a fresh array on every render of the transcript.
const NO_CITATIONS: FolderlessThreadView["citations"] = [];

/** The next attempt's start, as an optional prop: the latest attempt owns everything after it. */
function subagentsUntil(at: string | undefined): { readonly subagentsUntil?: string } {
  return at === undefined ? {} : { subagentsUntil: at };
}

function everyTurn(): boolean {
  return true;
}

function folderlessTurnKey(turn: FolderlessThreadView["turns"][number]): string {
  return String(turn.id);
}

function resolveAttemptResponseBody(
  attempt: FolderlessAttempt,
  contentById: ReadonlyMap<string, FolderlessContentBody>,
): string | undefined {
  if (attempt.responseRefs.length === 0) return undefined;
  const parts: string[] = [];
  for (const reference of attempt.responseRefs) {
    const content = resolvedContent(contentById, reference, "assistant");
    if (content === undefined) return undefined;
    parts.push(content.body);
  }
  return parts.join("");
}

const AttemptBlock = memo(function AttemptBlock(props: {
  readonly replyRef?: React.Ref<HTMLElement> | undefined;
  /** A viewer who may not answer reads a pending question in the reply instead. */
  readonly readOnly: boolean;
  readonly attempt: FolderlessAttempt;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly citations: FolderlessThreadView["citations"];
  readonly responseBody: string | undefined;
  readonly onQuoteSelection: FolderlessTranscriptProps["onQuoteSelection"];
  readonly onRetryAttempt: FolderlessTranscriptProps["onRetryAttempt"];
  readonly onStopTurn: FolderlessTranscriptProps["onStopTurn"];
  readonly stoppingTurn: FolderlessTranscriptProps["stoppingTurn"];
  readonly canFork: boolean;
  readonly onBranchTurn: FolderlessTranscriptProps["onBranchTurn"];
  readonly forkDisabled: boolean;
  readonly previousAttempt: FolderlessAttempt | undefined;
  readonly handoffRenderedAtTurn: boolean;
  /** When this attempt started, and when the next one did: the subagents it started fall between. */
  readonly subagentsFrom: string;
  readonly subagentsUntil?: string;
  readonly providerGroups: FolderlessTranscriptProps["providerGroups"];
  /** This attempt is the conversation's tail — the only stop a resume can continue. */
  readonly tailAttempt: boolean;
  /** The same turn was tried again after this attempt. */
  readonly superseded: boolean;
  readonly threadUsageResume: FolderlessThreadView["thread"]["usageResume"];
  /** Drawn under the call that made them, before the words that follow: the turn's Canvases. */
  readonly beforeReply?: ReactNode;
  readonly canvasPreview: FolderlessTranscriptProps["canvasPreview"];
  readonly connectorAppClient: FolderlessTranscriptProps["connectorAppClient"];
}) {
  const providerGroups = props.providerGroups ?? [];
  const hostAccounts = useHostProviderAccounts();
  const attemptHandoff = props.handoffRenderedAtTurn
    ? undefined
    : resolveTranscriptHandoff({
        previous: props.previousAttempt,
        current: props.attempt,
        handoff: props.attempt.handoff,
        disclosure:
          props.attempt.handoff === undefined
            ? undefined
            : threadHandoffDisclosure(props.attempt.handoff, (selection) =>
                handoffEndpointLabel(providerGroups, hostAccounts, selection),
              ),
      });
  const regenerated =
    attemptHandoff === undefined &&
    props.previousAttempt !== undefined &&
    props.previousAttempt.outcome === "completed" &&
    String(props.previousAttempt.providerInstanceId) === String(props.attempt.providerInstanceId) &&
    String(props.previousAttempt.modelId) === String(props.attempt.modelId);
  const responseBody = props.responseBody;
  const onFork = useMemo(
    () =>
      props.canFork && props.onBranchTurn !== undefined
        ? () => props.onBranchTurn?.(props.attempt.turnId)
        : undefined,
    [props.attempt.turnId, props.canFork, props.onBranchTurn],
  );
  const toolActivity = toolStepsActivity(
    props.attempt.toolSteps,
    props.attempt.toolStepsTruncated,
    props.attempt.reasoningMs,
    props.attempt.toolStepsSkipped,
  );
  const toolCallRecords = useToolCallRecordsReader({
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    mode: THREAD_ROUTE.text,
    threadId: String(props.attempt.threadId),
    turnId: String(props.attempt.id),
  });
  const usageLimit = props.attempt.usageLimit;
  const running = props.attempt.outcome === "queued" || props.attempt.outcome === "streaming";
  const harnessAsk = useThreadHarnessAsk();
  const heldOn =
    props.attempt.pendingQuestion !== undefined
      ? "user-input"
      : running && props.tailAttempt
        ? harnessAsk
        : undefined;
  const held =
    usageLimit !== undefined
      ? { ...THREAD_STATUS_PRESENTATION.limited, label: usageLimitLabels[usageLimit.kind] }
      : heldOn === undefined
        ? undefined
        : NEEDS_YOU_PRESENTATION;
  // A limited attempt parks as waiting with the provider's fact beside it;
  // the composer's usage-limit strip offers Resume now while it is the tail,
  // so the transcript offers retry only on an older parked attempt.
  // An attempt that was already tried again offers nothing: its newer one does.
  const canRetry =
    !props.superseded &&
    (props.attempt.outcome === "failed" ||
      props.attempt.outcome === "interrupted" ||
      (props.attempt.outcome === "waiting" && usageLimit !== undefined && !props.tailAttempt));
  // A completed attempt may run again: the person is asking for a different
  // answer to the same prompt. The server decides whether the turn may.
  const canRegenerate = props.attempt.outcome === "completed" && props.onRetryAttempt !== undefined;
  const canQuote =
    props.onQuoteSelection !== undefined &&
    props.attempt.outcome === "completed" &&
    responseBody !== undefined &&
    responseBody.trim().length > 0;

  return (
    <>
      {attemptHandoff === undefined ? (
        regenerated ? (
          <OctantSeparatorWithLabel aria-label="Regenerated">Regenerated</OctantSeparatorWithLabel>
        ) : null
      ) : (
        <TranscriptHandoff entry={attemptHandoff} providerGroups={providerGroups} />
      )}
      <DescribedImagesNote
        className="conversation-transcript__handoff"
        images={props.attempt.describedImages?.map((image) => ({
          attachmentId: String(image.attachmentId),
          name: image.name,
          describedBy: image.describedBy,
        }))}
      />
      {props.attempt.inputReceipt === undefined ? null : (
        <ConversationInputs
          mode={THREAD_ROUTE.text}
          threadId={String(props.attempt.threadId)}
          admissionId={String(props.attempt.id)}
          receipt={props.attempt.inputReceipt}
          serverUrl={props.serverUrl}
          windowCapability={props.windowCapability}
        />
      )}
      <article
        ref={props.replyRef}
        aria-label={`Assistant response · ${held?.label ?? turnOutcomeWord(props.attempt.outcome)}`}
        className="turn-agent"
      >
        <TurnHeader
          outcome={props.attempt.outcome}
          held={held}
          askedByCard={!props.readOnly && held === NEEDS_YOU_PRESENTATION}
          startedAt={props.attempt.createdAt}
          step={runningStepTitle(toolActivity)}
        />
        <TurnLoopStallNotice
          {...(props.attempt.loopNotice === undefined
            ? {}
            : { loopNotice: props.attempt.loopNotice })}
          {...(props.attempt.stallNotice === undefined
            ? {}
            : { stallNotice: props.attempt.stallNotice })}
          running={running}
          {...(props.stoppingTurn === undefined ? {} : { stopping: props.stoppingTurn })}
          {...(props.onStopTurn === undefined ? {} : { onStop: props.onStopTurn })}
        />
        <HarnessRetryStatus
          events={
            // Only a running attempt can still be waiting to send again.
            props.attempt.harnessRetry === undefined ||
            (props.attempt.outcome !== "queued" && props.attempt.outcome !== "streaming")
              ? []
              : [
                  {
                    kind: "retrying",
                    attempt: props.attempt.harnessRetry.attempt,
                    maxAttempts: props.attempt.harnessRetry.maxAttempts,
                    delayMs: props.attempt.harnessRetry.delayMs,
                    reason: props.attempt.harnessRetry.reason,
                    announcedAt: props.attempt.harnessRetry.announcedAt,
                  },
                ]
          }
        />
        <TurnActivityRows
          // A turn whose subagents left no tool row still lists them, at its level.
          activity={toolActivity ?? NO_TURN_ACTIVITY}
          running={running}
          heldOn={heldOn}
          settled={
            props.attempt.outcome === "completed" ||
            props.attempt.outcome === "failed" ||
            props.attempt.outcome === "interrupted" ||
            props.attempt.outcome === "cancelled"
          }
          {...(toolCallRecords === undefined ? {} : { toolCallRecords })}
          {...(props.canvasPreview === undefined ? {} : { canvasPreview: props.canvasPreview })}
          connectorApps={{
            client: props.connectorAppClient,
            mode: THREAD_ROUTE.text,
            threadId: String(props.attempt.threadId),
            turnId: String(props.attempt.id),
          }}
          keepWorkingSubagents
          subagents={{
            from: props.subagentsFrom,
            ...(props.subagentsUntil === undefined ? {} : { until: props.subagentsUntil }),
          }}
          made={props.beforeReply}
          reply={
            responseBody === undefined
              ? undefined
              : {
                  text: responseBody,
                  draw: (text, section) => (
                    <AssistantResponse
                      attempt={props.attempt}
                      canQuote={canQuote}
                      onQuoteSelection={props.onQuoteSelection}
                      responseBody={text}
                      section={section}
                    />
                  ),
                }
          }
        />
        {props.attempt.responseRefs.length > 0 && responseBody === undefined ? (
          <OctantAlert tone="warning">Response content is unavailable.</OctantAlert>
        ) : null}
        {props.attempt.tasks === undefined || props.attempt.tasks.length === 0 ? null : (
          <ThreadTasksPanel
            tasks={{
              running,
              tasks: props.attempt.tasks.map((task) => ({
                id: task.taskId,
                state: task.state,
                summary: task.summary,
                ...(task.runningSummary === undefined
                  ? {}
                  : { runningSummary: task.runningSummary }),
              })),
            }}
          />
        )}
        {usageLimit === undefined ? (
          <AttemptFailureNotice attempt={props.attempt} />
        ) : (
          <UsageLimitNotice
            limit={usageLimit}
            provider={
              props.providerGroups === undefined
                ? "The provider"
                : providerModelLabel(props.providerGroups, props.attempt)
            }
            // The record belongs to exactly this stop: the resume names turn
            // and attempt, so an older attempt's line never borrows a newer one.
            {...(props.threadUsageResume === undefined ||
            String(props.threadUsageResume.record.turnId) !== String(props.attempt.turnId) ||
            String(props.threadUsageResume.record.attemptId) !== String(props.attempt.id)
              ? {}
              : { usageResume: props.threadUsageResume })}
          />
        )}
        {props.citations.length > 0 ? <CitationList citations={props.citations} /> : null}
        {/* A viewer who cannot answer reads the question here; one who can
            answers it in the card docked above the composer. */}
        {props.attempt.pendingQuestion === undefined || !props.readOnly ? null : (
          <div className="approval-row approval-row--request">
            <div className="approval-row__text">
              {props.attempt.pendingQuestion.questionnaire === undefined ? (
                <p>{props.attempt.pendingQuestion.prompt}</p>
              ) : (
                props.attempt.pendingQuestion.questionnaire.questions.map((question) => (
                  <p key={question.id}>{question.prompt}</p>
                ))
              )}
            </div>
          </div>
        )}
        {(props.attempt.answeredQuestions ?? []).length === 0
          ? null
          : props.attempt.answeredQuestions!.map((question) => (
              <AnsweredQuestionRow key={question.requestId} question={question} />
            ))}
        <AttemptWaysOn
          retry={
            canRetry && props.onRetryAttempt !== undefined ? (
              <OctantButton
                onClick={() => props.onRetryAttempt?.(props.attempt.turnId, props.attempt.id)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Retry{" "}
                {usageLimit === undefined
                  ? turnOutcomeWord(props.attempt.outcome).toLowerCase()
                  : "limited"}{" "}
                response
              </OctantButton>
            ) : null
          }
          supportReference={
            props.attempt.outcome === "failed" || props.attempt.failure !== undefined
              ? String(props.attempt.id)
              : undefined
          }
        />
        <TurnLiveLine
          outcome={props.attempt.outcome}
          held={held}
          startedAt={props.attempt.createdAt}
          step={runningStepTitle(toolActivity)}
        />
        <TurnActions
          answeredBy={props.attempt}
          providerGroups={providerGroups}
          at={props.attempt.updatedAt}
          workedFor={turnWorkedFor(
            props.attempt.outcome,
            props.attempt.createdAt,
            props.attempt.updatedAt,
          )}
          copyValue={responseBody}
          forkDisabled={props.forkDisabled}
          latest={props.tailAttempt}
          onFork={onFork}
          outcome={props.attempt.outcome}
          readAloudOrigin={{ id: `chat:${String(props.attempt.id)}` }}
          {...(canRegenerate && props.onRetryAttempt !== undefined
            ? {
                onRegenerate: () => props.onRetryAttempt?.(props.attempt.turnId, props.attempt.id),
              }
            : {})}
        />
      </article>
    </>
  );
});

/**
 * One reply as its distilled parts. A reply with no reasoning or tool parts
 * renders exactly as it always has; the moment the body carries thinking, it
 * folds into a quiet disclosure so the answer stays the thing a person reads.
 */
function AssistantResponse(props: {
  readonly attempt: FolderlessAttempt;
  readonly canQuote: boolean;
  readonly onQuoteSelection: FolderlessTranscriptProps["onQuoteSelection"];
  readonly responseBody: string;
  /** Which stretch of the reply this is, counted between the turn's steps. */
  readonly section: number;
}) {
  const rootId = `text-quote-${String(props.attempt.id)}-${props.section}`;
  const rendered = (
    <AssistantMessageBody
      body={props.responseBody}
      streaming={
        props.attempt.outcome === "streaming" ||
        props.attempt.outcome === "queued" ||
        props.attempt.outcome === "waiting"
      }
    />
  );
  return (
    <QuoteableAssistantBody
      enabled={props.canQuote}
      onQuote={(text) => props.onQuoteSelection?.({ turnId: props.attempt.turnId, text })}
      rootId={rootId}
    >
      {rendered}
    </QuoteableAssistantBody>
  );
}

/**
 * A question the provider asked and the person answered, kept so the exchange
 * the reply grew from stays readable after the turn moves on.
 */
function AnsweredQuestionRow(props: { readonly question: FolderlessAttemptAnsweredQuestion }) {
  if (props.question.questionnaire !== undefined && props.question.answer !== undefined)
    return (
      <QuestionnaireSummary
        prompt={props.question.prompt}
        questionnaire={props.question.questionnaire}
        answer={props.question.answer}
        files={props.question.answerAttachments}
      />
    );
  return (
    <div aria-label="Answered question" className="approval-row approval-row--request" role="group">
      <CircleCheck aria-hidden="true" size={16} />
      <span className="approval-row__text">
        {props.question.prompt}
        <span className="approval-row__detail">
          {props.question.answer === undefined
            ? "Answered with a secret, which Octant did not keep"
            : `Answered: ${props.question.answer}`}
        </span>
      </span>
    </div>
  );
}

/**
 * Finished assistant prose that offers "Add to thread" when the user selects
 * text. The selection becomes a composer chip, not pasted draft text. The
 * children carry whatever the attempt renders — one plain reply or a reply
 * with its reasoning folded out of the way.
 */
function QuoteableAssistantBody(props: {
  readonly enabled: boolean;
  readonly rootId: string;
  readonly onQuote: (text: string) => void;
  readonly children: ReactNode;
}) {
  const [offer, setOffer] = useState<{ readonly text: string } | undefined>(undefined);

  useEffect(() => {
    if (!props.enabled) return;
    return followSelectionWithin(
      () => document.getElementById(props.rootId),
      (text) => setOffer(text === "" ? undefined : { text }),
    );
  }, [props.rootId, props.enabled]);

  return (
    <div className="conversation-transcript__quoteable" id={props.rootId}>
      {props.children}
      {!props.enabled || offer === undefined ? null : (
        <div className="conversation-transcript__quote-offer">
          <OctantButton
            onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
              event.preventDefault();
              props.onQuote(offer.text);
              setOffer(undefined);
              document.getSelection()?.removeAllRanges();
            }}
            onMouseDown={(event) => {
              // Keep the selection until click runs; mouse-down would clear it.
              event.preventDefault();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add to thread
          </OctantButton>
        </div>
      )}
    </div>
  );
}

/** A failed answer's reference, to give to whoever helps; its value says nothing to the person. */
/** What to do about an attempt that did not finish, in one row: try again first. */
function AttemptWaysOn(props: {
  readonly retry: ReactNode;
  readonly supportReference: string | undefined;
}) {
  const { retry, supportReference } = props;
  if (retry === null && supportReference === undefined) return null;
  return (
    <div className="conversation-transcript__ways-on">
      {retry}
      {supportReference === undefined ? null : (
        <OctantButton
          onClick={() => {
            void navigator.clipboard?.writeText(supportReference);
          }}
          size="sm"
          type="button"
          variant={retry === null ? "secondary" : "ghost"}
        >
          Copy support reference
        </OctantButton>
      )}
    </div>
  );
}

function MessageBody(props: {
  readonly content: FolderlessContentBody | undefined;
  readonly missing: string;
  readonly threadMentionIds?: ReadonlyArray<string> | undefined;
  readonly trackerMentions?: FolderlessThreadView["turns"][number]["trackerMentions"];
}) {
  if (props.content === undefined) {
    return <OctantAlert tone="warning">{props.missing}</OctantAlert>;
  }
  return (
    <SentMessageText
      text={props.content.body}
      threadMentionIds={props.threadMentionIds}
      trackerMentions={props.trackerMentions}
    />
  );
}

function CitationList(props: { readonly citations: FolderlessThreadView["citations"] }) {
  return (
    <ul aria-label="Sources" className="conversation-transcript__citations">
      {props.citations.map((citation) => {
        // `searxng` is the wire value of Octant's own search, whatever backend answered.
        const backend = citation.backend === "searxng" ? "Octant web search" : "Provider-native";
        const label = `${citation.sourceTitle} · ${backend}`;
        const sourceUrl = safeCitationUrl(citation.sourceUrl);
        return (
          <li key={citation.citationId}>
            {sourceUrl === undefined ? (
              <span>{`${citation.sourceTitle} · ${backend} source unavailable`}</span>
            ) : (
              <a href={sourceUrl} rel="noreferrer" target="_blank">
                {label}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function handoffWarningText(
  warning: NonNullable<FolderlessThreadView["thread"]["handoffWarning"]>,
): string {
  const names = warning.omittedAttachments.map((attachment) => attachment.displayName).join(", ");
  return `${names} ${warning.omittedAttachments.length === 1 ? "remains" : "remain"} available locally and ${warning.omittedAttachments.length === 1 ? "was" : "were"} not sent to ${warning.targetModelId}.`;
}

function safeCitationUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function groupCitationsByAttempt(citations: FolderlessThreadView["citations"]) {
  const grouped = new Map<string, Array<FolderlessThreadView["citations"][number]>>();
  for (const citation of citations) {
    const key = String(citation.attemptId);
    grouped.set(key, [...(grouped.get(key) ?? []), citation]);
  }
  return grouped;
}

/** The attempt as it stands: one parked with nothing left to come is drawn as failed. */
function standingAttempt(attempt: FolderlessAttempt): FolderlessAttempt {
  const outcome = standingAttemptOutcome(attempt);
  return outcome === attempt.outcome ? attempt : { ...attempt, outcome };
}

function turnStillWaits(turn: FolderlessThreadView["turns"][number]): boolean {
  const newest = turn.attempts.at(-1);
  return newest !== undefined && standingAttemptOutcome(newest) === "waiting";
}

function turnEndedAt(turn: FolderlessThreadView["turns"][number]): string {
  return turn.attempts.reduce((latest, attempt) => {
    // Active attempts advance `updatedAt` on every streaming delta and tool
    // step; hold at `createdAt` until the attempt settles so compaction checks
    // do not re-fetch on every chunk.
    const candidate =
      attempt.outcome === "queued" ||
      attempt.outcome === "streaming" ||
      standingAttemptOutcome(attempt) === "waiting"
        ? attempt.createdAt
        : attempt.updatedAt;
    return candidate > latest ? candidate : latest;
  }, turn.createdAt);
}

/**
 * A sent Chat message's files, each a chip that opens what it names. It printed
 * their names as text before, and nothing opened.
 */
function FolderlessSentAttachments(props: {
  readonly threadId: string;
  readonly ids: ReadonlyArray<FolderlessAttachmentId>;
  readonly attachmentById: ReadonlyMap<string, FolderlessAttachment>;
  readonly read: ((attachment: FolderlessAttachment) => Promise<Blob>) | undefined;
  readonly readThumbnail: ((attachment: FolderlessAttachment) => Promise<Blob>) | undefined;
  readonly turnId: string;
}) {
  const { attachmentById, ids, read, readThumbnail, turnId } = props;
  const entries = useMemo(
    () =>
      ids.map((id, index): SentAttachment => {
        const attachment = attachmentById.get(String(id));
        if (attachment === undefined) {
          return { id: `${turnId}-${index}`, name: "Attachment", unavailable: "gone" };
        }
        return {
          id: String(attachment.id),
          name: attachment.displayName,
          mediaType: attachment.mediaType,
          bytes: attachment.byteLength,
          unavailable: attachment.status === "purged" ? "gone" : undefined,
          read: read === undefined ? undefined : () => read(attachment),
          thumbnail: readThumbnail === undefined ? undefined : () => readThumbnail(attachment),
        };
      }),
    [attachmentById, ids, read, readThumbnail, turnId],
  );
  return <SentAttachmentStrip attachments={entries} threadId={props.threadId} />;
}
