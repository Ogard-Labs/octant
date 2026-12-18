import { ContinuedMessageContext } from "../continuity/PhoneContinuation";
import type { ResultQuoteSource } from "../composer/resultQuoteDraft";
import { AgentTurnSender, useAgentTurnSenders } from "../agentAccess/agentThreadAttribution";
import { DescribedImagesNote } from "../harness/DescribedImagesNote";
import { SentAttachmentStrip, type SentAttachment } from "../composer/SentAttachmentStrip";
import { useRetainQuestionnaireDrafts } from "../transcript/questionnaireDrafts";
import { ResultSourceNotice } from "../transcript/ResultQuoteScope";
import { ConversationInputs } from "../continuity/ConversationInputs";
import { threadCompactionSubject } from "../context/CompactionDivider";
import type {
  ChatAttachment,
  ChatAttachmentId,
  ChatAttempt,
  ChatAttemptOutcome,
  ChatAttemptAnsweredQuestion,
  ChatContentBody,
  ChatThreadView,
  ChatTurnId,
  ChatTurnRouteDecision,
  ChatAttemptId,
} from "@octant/contracts/chat";
import type { HarnessQuestionFile, ThreadCanvasPreviewReceipt } from "@octant/contracts";
import type { QuestionnaireCardProps } from "../transcript/QuestionnaireCard";
import type { ProviderUsageLimit } from "@octant/contracts/providers";
import type { ThreadCheckpoint } from "@octant/contracts/thread-checkpoints";
import { activeChatTurns, chatTurnAnsweredAttempt } from "@octant/domain/chat-policy";
import { attemptReplyText, resolvedContent } from "./chatReply";
import type { PickerGroup } from "@octant/domain";
import { threadHandoffDisclosure } from "../providers/conversationHandoff";
import { providerModelLabel } from "../providers/providerModelLabel";
import { TurnActions } from "../transcript/TurnActions";
import { TurnHeader, TurnLiveLine, TurnTime, turnWorkedFor } from "../transcript/TurnHeader";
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
import {
  NO_TURN_ACTIVITY,
  runningStepTitle,
  settledTurnFoldsActivity,
  toolStepsActivity,
} from "../transcript/turnActivity";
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
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  LoadEarlierMessages,
  type LoadEarlierMessagesState,
} from "../transcript/LoadEarlierMessages";
import type { ChatTranscriptWindowState, ChatWindowPageState } from "./chatTranscriptWindow";

export interface ChatTranscriptProps {
  readonly readOnly?: boolean;
  /** A sent attachment's bytes, through the thread's own attachment route. */
  readonly readAttachment?: (attachment: ChatAttachment) => Promise<Blob>;
  readonly readAttachmentThumbnail?: (attachment: ChatAttachment) => Promise<Blob>;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  /** The decoded, authoritative transcript projection. */
  readonly view: ChatThreadView;
  readonly onReturnSideChatReply?: (turnId: ChatTurnId, attemptId: ChatAttemptId) => void;
  readonly sideChatReturnPending?: boolean;
  /** What the thread places after a turn, such as a Canvas that turn wrote. */
  readonly afterTurn?: (turn: ChatThreadView["turns"][number]) => ReactNode;
  /**
   * What the thread places inside a turn's last reply, above its text, such as
   * the Canvas that turn wrote. Undefined when the turn has nothing to place,
   * so a reply with nothing above it keeps its memoized render.
   */
  readonly beforeReply?: (turn: ChatThreadView["turns"][number]) => ReactNode;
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
  readonly onRetryAttempt?: (turnId: ChatTurnId, attemptId: ChatAttemptId) => void;
  /** Stops the running attempt from an inline loop or stall notice. */
  readonly onStopTurn?: () => void;
  readonly stoppingTurn?: boolean;
  /** Starts a second thread carrying the conversation through this turn. */
  readonly onBranchTurn?: (turnId: ChatTurnId) => void;
  /**
   * Asks to rewind the thread to just before this turn. `prompt` is the
   * person's message from it, which returns to the composer; it is absent
   * where the turn holds no message of theirs. `removedTurns` counts the turns
   * the rewind takes out, this one included.
   */
  readonly onRewindTurn?: (input: {
    readonly turnId: ChatTurnId;
    readonly prompt: string | undefined;
    readonly removedTurns: number;
  }) => void;
  /**
   * Quotes a finished assistant excerpt into the same thread's composer as a
   * quote chip. Absent when the surface cannot accept quotes.
   */
  readonly onQuoteSelection?: (input: {
    readonly turnId: ChatTurnId;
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
  readonly checkpoints?: ChatTranscriptCheckpoints;
  /** Scrolls this turn into the window. Used by jump-to-message. */
  readonly revealTurnId?: ChatTurnId;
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
  readonly transcriptWindow?: ChatTranscriptWindowControls;
}

export interface ChatTranscriptWindowControls {
  readonly state: ChatTranscriptWindowState;
  readonly onLoadEarlier: () => void;
  readonly onLoadLater: () => void;
  readonly onJumpToLatest: () => void;
  readonly loadResultRow?: (row: string) => Promise<boolean>;
}

export interface ChatTranscriptCheckpoints {
  /** Keyed by the turn each marked checkpoint sits on. */
  readonly byTurnId: ReadonlyMap<string, ThreadCheckpoint>;
  readonly busy: boolean;
  readonly message?: string;
  readonly onMark: (turnId: ChatTurnId, label: string) => void;
  readonly onForget: (checkpoint: ThreadCheckpoint) => void;
  readonly onRestore: (checkpoint: ThreadCheckpoint, title: string) => void;
}

const attemptLabels: Record<ChatAttemptOutcome, string> = {
  queued: "Queued",
  streaming: "Streaming",
  // Keep the runstatus slot filled while paused on approval so the transcript
  // does not jump when an elapsed indicator would otherwise drop.
  waiting: "Waiting for approval",
  interrupted: "Interrupted",
  failed: "Failed",
  cancelled: "You stopped this turn",
  completed: "Completed",
};

/**
 * The transcript's own words for a failed turn, keyed by the bounded failure
 * code the attempt carries. Provider categories and the runner's own slugs
 * share the one table; a code nobody wrote copy for still gets a sentence
 * rather than silence.
 */
const attemptFailureSentences: Record<string, string> = {
  "capacity-unavailable": "The provider could not take this turn right now.",
  "event-budget-exceeded": "The turn exceeded its event limit and was stopped.",
  exhausted: "The spend ceiling for this scope is exhausted.",
  incomplete: "The provider ended the turn without a result.",
  incompatible: "The provider is incompatible with this Octant version.",
  interrupted: "The provider interrupted this turn.",
  "invalid-configuration": "The provider refused its configured arguments.",
  "missing-turn-bound": "The spend ceiling refused this turn's cost estimate.",
  "no-visible-reply": "The provider finished without producing a reply.",
  "output-budget-exceeded":
    "The reply got longer than Octant keeps, so it was stopped. What came before is kept.",
  overrun: "The turn exceeded its spend ceiling.",
  "provider-failed": "The provider reported a failure.",
  protocol: "The provider did not answer the turn protocol correctly.",
  "rate-limited": "The provider is rate-limited; retry shortly.",
  "research-failed": "Research failed during this turn.",
  "research-timed-out": "Research did not return before the turn deadline.",
  "stale-resume": "The provider could not resume its earlier session.",
  "stop-unconfirmed": "Stop was not confirmed. The provider may still be working.",
  "timed-out": "The provider stopped responding and the turn timed out.",
  "tool-failed": "An app-managed tool call failed during this turn.",
  "tool-timed-out": "A tool call did not finish before the time limit.",
  unauthenticated: "The provider requires authentication.",
  unauthorized: "The provider refused this turn's authorization.",
  unavailable: "The provider is unavailable.",
  "unknown-spend": "The spend ceiling could not account for this turn's cost.",
  unsupported: "The provider does not support this turn.",
};

/**
 * The run-state word an attempt stopped on a usage limit wears instead of
 * "Waiting" — parked is its outcome, limited is its reason.
 */
const usageLimitLabels: Record<ProviderUsageLimit["kind"], string> = {
  temporary: "Rate limited",
  exhausted: "Usage exhausted",
  billing: "Billing problem",
};

function attemptFailureSentence(attempt: ChatAttempt): string {
  return (
    attempt.failure?.message ??
    attempt.failure?.diagnostic?.stderrContext ??
    attemptFailureSentences[String(attempt.failure?.code ?? "")] ??
    "The turn failed."
  );
}

function AttemptFailureNotice(props: { readonly attempt: ChatAttempt }) {
  const code = props.attempt.failure?.code;
  const seen = useRef(code);
  const [announce, setAnnounce] = useState(false);
  useEffect(() => {
    if (code !== undefined && seen.current === undefined) setAnnounce(true);
    seen.current = code;
  }, [code]);
  if (props.attempt.failure === undefined) return null;
  return (
    <p className="chat-transcript__failure" {...(announce ? { role: "alert" as const } : {})}>
      {attemptFailureSentence(props.attempt)}
    </p>
  );
}

export function ChatTranscript(props: ChatTranscriptProps) {
  const continuedMessage = useContext(ContinuedMessageContext);
  const replyElement = useRef<HTMLElement | null>(null);
  useRetainQuestionnaireDrafts(
    `chat:${String(props.view.thread.id)}`,
    activeChatTurns(props.view.turns).flatMap((turn) =>
      turn.attempts.flatMap((attempt) =>
        attempt.pendingQuestion === undefined ? [] : [chatQuestionDraftRequestId(attempt)],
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
    const attempts = activeChatTurns(liveTurns).flatMap((turn) => turn.attempts);
    for (const attempt of attempts.toReversed()) {
      if (attempt.tasks === undefined) continue;
      if (attempt.tasks.length === 0) return undefined;
      return {
        running: attempt.outcome === "queued" || attempt.outcome === "streaming",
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
        ? (turnId: ChatTurnId) => attemptCallbacksRef.current.onBranchTurn?.(turnId)
        : undefined,
    [hasBranchTurn],
  );
  const stableQuoteSelection = useMemo<ChatTranscriptProps["onQuoteSelection"]>(
    () =>
      hasQuoteSelection
        ? (selection) => attemptCallbacksRef.current.onQuoteSelection?.(selection)
        : undefined,
    [hasQuoteSelection],
  );
  const stableRetryAttempt = useMemo<ChatTranscriptProps["onRetryAttempt"]>(
    () =>
      hasRetryAttempt
        ? (...args) => attemptCallbacksRef.current.onRetryAttempt?.(...args)
        : undefined,
    [hasRetryAttempt],
  );
  const stableStopTurn = useMemo<ChatTranscriptProps["onStopTurn"]>(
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
  const turns = useMemo(() => activeChatTurns(shown.turns), [shown.turns]);
  const loadedTurnIds = useMemo(() => new Set(turns.map((turn) => String(turn.id))), [turns]);
  const previousTurnAttemptByTurnId = useMemo(() => {
    const map = new Map<string, ChatAttempt>();
    let previous: ChatAttempt | undefined;
    for (const turn of turns) {
      if (previous !== undefined) map.set(String(turn.id), previous);
      const latest = turn.attempts.at(-1);
      if (latest !== undefined) previous = latest;
    }
    return map;
  }, [turns]);
  // A Chat turn keeps the submission id its sender chose, which is how a turn
  // an outside agent sent is named for that agent.
  const agentTurnSender = useAgentTurnSenders();
  const chatReplyInFlight = turns.some((turn) =>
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
  const attachmentById = useMemo(
    () => new Map(shown.attachments.map((attachment) => [String(attachment.id), attachment])),
    [shown.attachments],
  );
  // A Chat row is a whole turn, so every row is a mark on the turn rail.
  const outlinePreview = useMemo(
    () =>
      (
        rows: ReadonlyArray<ChatThreadView["turns"][number]>,
        index: number,
      ): TranscriptOutlinePreview => {
        const turn = rows[index];
        if (turn === undefined) return { prompt: "" };
        const answering = chatTurnAnsweredAttempt(turn) ?? turn.attempts.at(-1);
        return {
          prompt: resolvedContent(contentById, turn.userMessageRef, "user")?.body ?? "",
          reply: answering === undefined ? undefined : attemptReplyText(answering, contentById),
        };
      },
    [contentById],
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
          className="chat-transcript__handoff-warning thread-column"
          role="status"
        >
          {handoffWarningText(props.view.thread.handoffWarning)}
        </p>
      )}
      {props.view.thread.branchedFrom === undefined ? null : (
        <p className="chat-transcript__provenance thread-column" role="status">
          {branchOriginText(props.view.thread.branchedFrom)}
        </p>
      )}
      {props.checkpoints?.message === undefined ? null : (
        <p className="chat-transcript__provenance thread-column" role="status">
          {props.checkpoints.message}
        </p>
      )}
      {revisedTurnCount === 0 ? null : (
        <p className="chat-transcript__provenance thread-column" role="status">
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
      <div className="chat-transcript__turn">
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
        <ChatDetachedRangeEnd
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
    return (
      <section aria-label="Conversation" className="chat-transcript transcript-scroll">
        {lead}
        <div className="chat-transcript__empty">
          {/* The mark every panel empty state carries, in the muted ink. */}
          <MessageCircle aria-hidden="true" className="text-muted-foreground" size={16} />
          <h2>{props.readOnly === true ? "No messages yet" : "Start the conversation"}</h2>
          {props.readOnly === true ? null : (
            <p>Ask a question, draft something, or explore an idea.</p>
          )}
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
      className="chat-transcript transcript-scroll"
      estimateSize={160}
      gap={20}
      compactionSubject={threadCompactionSubject("chat-thread", String(props.view.thread.id))}
      itemAt={turnEndedAt}
      itemKey={chatTurnKey}
      items={turns}
      outlineMarks={everyTurn}
      outlinePreview={outlinePreview}
      loadResultRow={props.transcriptWindow?.loadResultRow}
      hostFind={{
        mode: "chat",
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
      listClassName="chat-transcript__turns thread-column"
      listLabel="Chat transcript"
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
        const checkpoints = props.checkpoints;
        const marked = checkpoints?.byTurnId.get(String(turn.id));
        const routeDecision = routeDecisionByTurn.get(String(turn.id));
        const attachmentList =
          attachments.length > 0 ? (
            <ChatSentAttachments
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
        const nextPrompt =
          nextTurn === undefined || nextTurn.delivery !== undefined
            ? undefined
            : resolvedContent(contentById, nextTurn.userMessageRef, "user")?.body;
        const answered = chatTurnAnsweredAttempt(turn) !== undefined;
        const forkFromMessage = props.onBranchTurn !== undefined ? previousTurn : undefined;
        const forkFromReply = props.onBranchTurn !== undefined && answered ? turn : undefined;
        // A detached range holds only the turns around a jump, so it cannot say how
        // many a rewind would take out; the newest messages can.
        const canRewind =
          props.onRewindTurn !== undefined && turnIndex >= 0 && detached === undefined;
        const copyMarkdown = assistantBodies.some((body) => body.trim().length > 0);
        const messageActions = chatTurnActions({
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
          ...chatTurnActions({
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
        const returnAttempt = chatTurnAnsweredAttempt(turn);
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
              prompt: delivery === undefined ? userContent?.body : undefined,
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
              chatTurnReferenceText({
                userBody: userContent?.body,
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

        const sentBy =
          delivery === undefined && turn.submissionId !== undefined
            ? agentTurnSender(
                String(props.view.thread.id),
                String(turn.submissionId),
                turn.sequence <= (props.view.thread.branchedFrom?.carriedTurnCount ?? 0),
              )
            : undefined;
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
          <div className="chat-transcript__turn">
            {turnHandoff === undefined ? null : (
              <TranscriptHandoff entry={turnHandoff} providerGroups={providerGroups} />
            )}
            <TurnActionMenu
              location={{
                mode: "chat",
                threadId: String(props.view.thread.id),
                turnId: String(turn.id),
                message: { role: "user", contentId: String(turn.userMessageRef.contentId) },
              }}
              actions={messageActions}
              onAction={onAction}
            >
              <article
                aria-label={
                  delivery !== undefined
                    ? turn.delivery?.kind === "side-task-report"
                      ? "Report from side task"
                      : turn.delivery?.kind === "delegation-result"
                        ? "Results from agents on other members"
                        : turn.delivery?.kind === "helper-question"
                          ? "Questions from agents"
                          : "Agent results"
                    : sentBy === undefined
                      ? "Your message"
                      : `Message from ${sentBy}`
                }
                className={delivery === undefined ? "turn-user" : "turn-child-result"}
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
                    <TurnTime at={turn.createdAt} copyValue={userContent?.body} linkMode="chat" />
                    <AgentTurnSender agentName={sentBy} />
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
              </article>
            </TurnActionMenu>
            {routeDecision === undefined ? null : <RouteReceipt decision={routeDecision} />}
            {(() => {
              const attempts = turn.attempts.map((attempt, index) => {
                const reply = attempt.responseRefs[0] ?? attempt.researchRef;
                return (
                  <TurnActionMenu
                    key={attempt.id}
                    location={{
                      mode: "chat",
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
                  >
                    <AttemptBlock
                      readOnly={props.readOnly === true}
                      serverUrl={props.serverUrl}
                      windowCapability={props.windowCapability}
                      attempt={attempt}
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
              running={chatReplyInFlight || turn.attempts.at(-1)?.outcome === "waiting"}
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

function pageRowState(state: ChatWindowPageState, hasMore: boolean): LoadEarlierMessagesState {
  if (state === "loading" || state === "failed") return state;
  return hasMore ? "idle" : "none-left";
}

/**
 * The row under a detached range: the page after it, and the way back to the
 * newest messages. It keeps one height in every state, like the row above.
 */
function ChatDetachedRangeEnd(props: {
  readonly hasLater: boolean;
  readonly later: ChatWindowPageState;
  readonly onLoadLater: () => void;
  readonly onJumpToLatest: () => void;
}) {
  const loading = props.later === "loading";
  return (
    <div className="chat-transcript__range-end" data-state={props.later}>
      {props.later === "failed" ? (
        <>
          <span className="oct-meta chat-transcript__range-note">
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

/**
 * Per-message secondary actions. Each is a proposal: the renderer never
 * decides that a fork, rewind, or checkpoint is allowed, it asks the
 * server, which re-checks the thread's version, lifecycle, and Project
 * scope before anything happens.
 *
 * A person's message and the reply to it each offer Fork from here and Rewind
 * to here, but they mean different points: see the caller.
 */
function chatTurnActions(input: {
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
  if (input.canCopyMarkdown) {
    actions.push({ label: "Copy as Markdown", value: "copy-markdown" });
  }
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
        label: "Checkpoint",
        value: "checkpoint-mark",
        ...(checkpointDisabled ? { disabled: true } : {}),
      });
    }
  }
  actions.push({ label: "Copy turn with sources", value: "copy-references" });
  return actions;
}

function chatTurnReferenceText(input: {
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

function branchOriginText(origin: NonNullable<ChatThreadView["thread"]["branchedFrom"]>): string {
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
function RouteReceipt(props: { readonly decision: ChatTurnRouteDecision }) {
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
    <p aria-label="Turn route receipt" className="chat-transcript__route-receipt" role="status">
      <span>Route: {label}</span>
      <span className="chat-transcript__route-reason">{reason}</span>
    </p>
  );
}

export interface ChatPendingQuestionsProps {
  readonly view: ChatThreadView;
  /**
   * Answers a question a running attempt asked and is blocked on. Absent when
   * the surface cannot answer, which keeps the question read-only instead of
   * offering a control nothing would deliver.
   */
  readonly onAnswerQuestion?: (input: {
    readonly turnId: ChatTurnId;
    readonly attemptId: ChatAttemptId;
    readonly requestId: string;
    readonly answer: string;
    readonly attachments?: ReadonlyArray<HarnessQuestionFile>;
    /** The question asks for a secret: sent as the command's `secretAnswer`, never recorded. */
    readonly secret?: true;
  }) => ReturnType<QuestionnaireCardProps["onAnswer"]>;
  /** Cancels the turn a question belongs to, without answering it. */
  readonly onDismissQuestion?: (turnId: ChatTurnId, attemptId: ChatAttemptId) => void;
}

/**
 * The questions a running Chat reply asked and is blocked on, docked above the
 * composer where they are answered. The reply that asked keeps its "Waiting
 * for your answer" status in the transcript, and an answered question's
 * summary stays there; only the open card moves, so a long reply cannot carry
 * it out of view.
 */
export function ChatPendingQuestions(props: ChatPendingQuestionsProps) {
  const { onAnswerQuestion, onDismissQuestion } = props;
  if (onAnswerQuestion === undefined) return null;
  const waiting = activeChatTurns(props.view.turns).flatMap((turn) =>
    turn.attempts.flatMap((attempt) =>
      attempt.pendingQuestion === undefined ? [] : [{ attempt, question: attempt.pendingQuestion }],
    ),
  );
  if (waiting.length === 0) return null;
  const scope = `chat:${String(props.view.thread.id)}`;
  // The cards stand in the thread's one stack of asks, which the workspace
  // draws round them with its other cards that ask.
  return (
    <>
      {waiting.map(({ attempt, question }) => (
        <ProviderQuestionCard
          key={chatQuestionDraftRequestId(attempt)}
          draftIdentity={{ scope, requestId: chatQuestionDraftRequestId(attempt) }}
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

function chatQuestionDraftRequestId(attempt: ChatAttempt): string {
  return JSON.stringify([
    String(attempt.turnId),
    String(attempt.id),
    attempt.pendingQuestion?.requestId,
  ]);
}

// One shared empty list, so a reply without citations does not hand the
// memoized block a fresh array on every render of the transcript.
const NO_CITATIONS: ChatThreadView["citations"] = [];

/** The next attempt's start, as an optional prop: the latest attempt owns everything after it. */
function subagentsUntil(at: string | undefined): { readonly subagentsUntil?: string } {
  return at === undefined ? {} : { subagentsUntil: at };
}

function everyTurn(): boolean {
  return true;
}

function chatTurnKey(turn: ChatThreadView["turns"][number]): string {
  return String(turn.id);
}

function resolveAttemptResponseBody(
  attempt: ChatAttempt,
  contentById: ReadonlyMap<string, ChatContentBody>,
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
  readonly attempt: ChatAttempt;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly citations: ChatThreadView["citations"];
  readonly responseBody: string | undefined;
  readonly onQuoteSelection: ChatTranscriptProps["onQuoteSelection"];
  readonly onRetryAttempt: ChatTranscriptProps["onRetryAttempt"];
  readonly onStopTurn: ChatTranscriptProps["onStopTurn"];
  readonly stoppingTurn: ChatTranscriptProps["stoppingTurn"];
  readonly canFork: boolean;
  readonly onBranchTurn: ChatTranscriptProps["onBranchTurn"];
  readonly forkDisabled: boolean;
  readonly previousAttempt: ChatAttempt | undefined;
  readonly handoffRenderedAtTurn: boolean;
  /** When this attempt started, and when the next one did: the subagents it started fall between. */
  readonly subagentsFrom: string;
  readonly subagentsUntil?: string;
  readonly providerGroups: ChatTranscriptProps["providerGroups"];
  /** This attempt is the conversation's tail — the only stop a resume can continue. */
  readonly tailAttempt: boolean;
  readonly threadUsageResume: ChatThreadView["thread"]["usageResume"];
  /** Drawn between the attempt's steps and its reply text: the turn's Canvases. */
  readonly beforeReply?: ReactNode;
  readonly canvasPreview: ChatTranscriptProps["canvasPreview"];
  readonly connectorAppClient: ChatTranscriptProps["connectorAppClient"];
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
  const workedFor = turnWorkedFor(
    props.attempt.outcome,
    props.attempt.createdAt,
    props.attempt.updatedAt,
  );
  // The duration lives in the fold's summary when the turn folds; otherwise in the header.
  const workedForInFold =
    workedFor !== undefined && toolActivity !== undefined && settledTurnFoldsActivity(toolActivity);
  const toolCallRecords = useToolCallRecordsReader({
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    mode: "chat",
    threadId: String(props.attempt.threadId),
    turnId: String(props.attempt.id),
  });
  const usageLimit = props.attempt.usageLimit;
  // A limited attempt parks as waiting with the provider's fact beside it;
  // the composer's usage-limit strip offers Resume now while it is the tail,
  // so the transcript offers retry only on an older parked attempt.
  const canRetry =
    props.attempt.outcome === "failed" ||
    props.attempt.outcome === "interrupted" ||
    (props.attempt.outcome === "waiting" && usageLimit !== undefined && !props.tailAttempt);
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
        className="chat-transcript__handoff"
        images={props.attempt.describedImages?.map((image) => ({
          attachmentId: String(image.attachmentId),
          name: image.name,
          describedBy: image.describedBy,
        }))}
      />
      {props.attempt.inputReceipt === undefined ? null : (
        <ConversationInputs
          mode="chat"
          threadId={String(props.attempt.threadId)}
          admissionId={String(props.attempt.id)}
          receipt={props.attempt.inputReceipt}
          serverUrl={props.serverUrl}
          windowCapability={props.windowCapability}
        />
      )}
      <article
        ref={props.replyRef}
        aria-label={`Assistant response · ${usageLimit === undefined ? attemptLabels[props.attempt.outcome] : usageLimitLabels[usageLimit.kind]}`}
        className="turn-agent"
      >
        <TurnHeader
          at={props.attempt.updatedAt}
          outcome={props.attempt.outcome}
          {...(props.attempt.pendingQuestion === undefined
            ? {}
            : { label: "Waiting for your answer" })}
          {...(usageLimit === undefined ? {} : { label: usageLimitLabels[usageLimit.kind] })}
          {...(props.providerGroups === undefined
            ? {}
            : { provider: providerModelLabel(props.providerGroups, props.attempt) })}
          {...(workedFor === undefined || workedForInFold ? {} : { workedFor })}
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
          running={props.attempt.outcome === "queued" || props.attempt.outcome === "streaming"}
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
          {...(workedForInFold && workedFor !== undefined ? { workedFor } : {})}
          running={props.attempt.outcome === "queued" || props.attempt.outcome === "streaming"}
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
            mode: "chat",
            threadId: String(props.attempt.threadId),
            turnId: String(props.attempt.id),
          }}
          subagents={{
            from: props.subagentsFrom,
            ...(props.subagentsUntil === undefined ? {} : { until: props.subagentsUntil }),
          }}
        />
        {props.attempt.tasks === undefined || props.attempt.tasks.length === 0 ? null : (
          <ThreadTasksPanel
            tasks={{
              running: props.attempt.outcome === "queued" || props.attempt.outcome === "streaming",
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
        {props.beforeReply}
        {props.attempt.responseRefs.length === 0 ? null : responseBody === undefined ? (
          <OctantAlert tone="warning">Response content is unavailable.</OctantAlert>
        ) : (
          <AssistantResponse
            attempt={props.attempt}
            canQuote={canQuote}
            onQuoteSelection={props.onQuoteSelection}
            responseBody={responseBody}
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
        {props.attempt.outcome === "failed" || props.attempt.failure !== undefined ? (
          <SupportCorrelationControl correlationId={String(props.attempt.id)} />
        ) : null}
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
        {canRetry && props.onRetryAttempt !== undefined ? (
          <OctantButton
            onClick={() => props.onRetryAttempt?.(props.attempt.turnId, props.attempt.id)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Retry{" "}
            {usageLimit === undefined
              ? attemptLabels[props.attempt.outcome].toLowerCase()
              : "limited"}{" "}
            response
          </OctantButton>
        ) : null}
        <TurnLiveLine
          outcome={props.attempt.outcome}
          {...(props.attempt.pendingQuestion === undefined
            ? {}
            : { label: "Waiting for your answer" })}
          {...(usageLimit === undefined ? {} : { label: usageLimitLabels[usageLimit.kind] })}
          startedAt={props.attempt.createdAt}
          step={runningStepTitle(toolActivity)}
        />
        <TurnActions
          at={props.attempt.updatedAt}
          copyValue={responseBody}
          forkDisabled={props.forkDisabled}
          latest={props.tailAttempt}
          onFork={onFork}
          outcome={props.attempt.outcome}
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
  readonly attempt: ChatAttempt;
  readonly canQuote: boolean;
  readonly onQuoteSelection: ChatTranscriptProps["onQuoteSelection"];
  readonly responseBody: string;
}) {
  const rootId = `chat-quote-${String(props.attempt.id)}`;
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
function AnsweredQuestionRow(props: { readonly question: ChatAttemptAnsweredQuestion }) {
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
 * Finished assistant prose that offers "Add to chat" when the user selects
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
    <div className="chat-transcript__quoteable" id={props.rootId}>
      {props.children}
      {!props.enabled || offer === undefined ? null : (
        <div className="chat-transcript__quote-offer">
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
            Add to chat
          </OctantButton>
        </div>
      )}
    </div>
  );
}

function SupportCorrelationControl({ correlationId }: { readonly correlationId: string }) {
  return (
    <div aria-label="Support correlation" className="chat-transcript__support-correlation">
      <p>
        Support correlation ID: <code>{correlationId}</code>
      </p>
      <OctantButton
        onClick={() => {
          void navigator.clipboard?.writeText(correlationId);
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        Copy support ID
      </OctantButton>
    </div>
  );
}

function MessageBody(props: {
  readonly content: ChatContentBody | undefined;
  readonly missing: string;
  readonly threadMentionIds?: ReadonlyArray<string> | undefined;
  readonly trackerMentions?: ChatThreadView["turns"][number]["trackerMentions"];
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

function CitationList(props: { readonly citations: ChatThreadView["citations"] }) {
  return (
    <ul aria-label="Sources" className="chat-transcript__citations">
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
  warning: NonNullable<ChatThreadView["thread"]["handoffWarning"]>,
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

function groupCitationsByAttempt(citations: ChatThreadView["citations"]) {
  const grouped = new Map<string, Array<ChatThreadView["citations"][number]>>();
  for (const citation of citations) {
    const key = String(citation.attemptId);
    grouped.set(key, [...(grouped.get(key) ?? []), citation]);
  }
  return grouped;
}

function turnEndedAt(turn: ChatThreadView["turns"][number]): string {
  return turn.attempts.reduce((latest, attempt) => {
    // Active attempts advance `updatedAt` on every streaming delta and tool
    // step; hold at `createdAt` until the attempt settles so compaction checks
    // do not re-fetch on every chunk.
    const candidate =
      attempt.outcome === "queued" ||
      attempt.outcome === "streaming" ||
      attempt.outcome === "waiting"
        ? attempt.createdAt
        : attempt.updatedAt;
    return candidate > latest ? candidate : latest;
  }, turn.createdAt);
}

/**
 * A sent Chat message's files, each a chip that opens what it names. It printed
 * their names as text before, and nothing opened.
 */
function ChatSentAttachments(props: {
  readonly ids: ReadonlyArray<ChatAttachmentId>;
  readonly attachmentById: ReadonlyMap<string, ChatAttachment>;
  readonly read: ((attachment: ChatAttachment) => Promise<Blob>) | undefined;
  readonly readThumbnail: ((attachment: ChatAttachment) => Promise<Blob>) | undefined;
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
  return <SentAttachmentStrip attachments={entries} />;
}
