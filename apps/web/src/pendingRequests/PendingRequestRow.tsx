import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import { resolveSnoozePresets } from "@octant/domain";
import { OctantSelectField } from "../ui/base/OctantSelect";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleCheck,
  Issue,
  Clock,
  MessageSquarePlus,
} from "../ui/icons";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { elapsedLabel } from "../lib/relativeTime";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { threadIcons } from "./threadIcons";
import type { ThreadProviderIdentity } from "../shell/navigationModel";
import { approvalAsk, askLine, type ApprovalAsk } from "../transcript/approvalAsk";
import { AskAnswer, onFirstPress } from "../ui/base/AskAnswer";
import { AskWell } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { WorkerMark } from "../projects/coordinatorMarks";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { choiceIndexForKey } from "./choiceKey";
import { DecisionReminder } from "./DecisionReminder";
import {
  answeredOnlyInThread,
  approvedOnlyInThread,
  childRequestHeadline,
  isChildPendingRequest,
  isFindOnlyPendingRequest,
  isLeadApprovalPendingRequest,
  isLeadQuestionPendingRequest,
  MAX_DECISION_NOTE_LENGTH,
  pendingRequestChoices,
  type PendingRequestAnswerResult,
  type PendingRequestResponse,
} from "./pendingRequests";
import {
  answeredHereWords,
  NO_LONGER_WAITING,
  PendingRequestSlot,
  requestSlotAnswers,
} from "./PendingRequestSlot";
import { snoozedUntilWords } from "./snoozedUntil";
import { fitsWaitingLine, WaitingLine } from "./WaitingLine";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import "./pendingRequestRow.css";

export interface PendingRequestRowProps {
  readonly onDefer?: (request: ThreadPendingRequest, until: string | null) => Promise<boolean>;
  readonly request: ThreadPendingRequest;
  /** The clock the wait is read against; the shell advances it once a minute. */
  readonly now: number;
  readonly projectName?: string | undefined;
  /**
   * The coordinator that started the waiting thread, by title, read from the
   * window's thread list. The row names it beside the worker; answering is
   * unchanged.
   */
  readonly coordinatorTitle?: string | undefined;
  /** The thread's provider when the shell knows it; otherwise the row draws its mode's glyph. */
  readonly provider?: ThreadProviderIdentity | undefined;
  /**
   * The host no longer lists this request. The row keeps its last words and
   * its refusal line but offers no answer.
   */
  readonly settled?: boolean;
  /**
   * How the request left the host's list, in words, for a row that stays in
   * view after it settled. It takes the place of the wait and the answers.
   */
  readonly outcome?: string | undefined;
  /**
   * The row sits inside a card that already names the thread, its Project, and
   * its provider: it keeps the wait, the text, and the answers.
   */
  readonly embedded?: boolean;
  /** Home slot, Board disclosure, or a choice confirmed with Reply in Inbox and Decisions. */
  readonly presentation?: "slot" | "board" | "inbox" | "decisions";
  /** The Decisions view stands beside this thread, so its title is not repeated. */
  readonly inThread?: boolean;
  /** What a slot draws as the thread's mark in place of its provider's: its Project's, on Home. */
  readonly slotMark?: ReactNode;
  /** Another choice is open in the Inbox. Keep this request's draft while folded. */
  readonly onShowChoices?: (() => void) | undefined;
  /**
   * The Decisions view can go to the original turn and close just its decision.
   * At a row's end they are icons, on a card's foot words.
   */
  readonly decisionActions?: (busy: boolean, compact?: boolean) => ReactNode;
  readonly resolvingDecision?: boolean;
  /** The host can check this decision again and resolve a reply by its exact key. */
  readonly allowCustomAnswer?: boolean;
  /** Deliver the answer through the mode's own command; the row never knows how. */
  readonly onAnswer: (
    request: ThreadPendingRequest,
    response: PendingRequestResponse,
  ) => Promise<PendingRequestAnswerResult>;
  /**
   * Opens the thread, where a typed answer goes in its composer. For a
   * subagent's request it opens the thread's Agents tab on that subagent, the
   * only place the request is answered. For the agent's own approval or Work
   * question it opens the thread, whose approval or question card answers it.
   */
  readonly onOpenThread: (request: ThreadPendingRequest) => void;
  /** A review or custom reply can require the original turn in the thread. */
  readonly onOpenRequest?: (request: ThreadPendingRequest) => void;
}

/**
 * "3 questions · Layout, Checks, Approval": how many questions wait, and their
 * headers when the row's text does not already name them.
 */
function questionnaireWords(questionnaire: {
  readonly questions: ReadonlyArray<{ readonly header?: string | undefined }>;
}): string {
  const count = questionnaire.questions.length;
  const counted = `${String(count)} ${count === 1 ? "question" : "questions"}`;
  const headers = questionnaire.questions.flatMap((question) =>
    question.header === undefined ? [] : [question.header],
  );
  return headers.length === 0 ? counted : `${counted} · ${headers.join(", ")}`;
}

/** Why no second opinion came, in words a tooltip can carry. */
const NO_REVIEW_REASON = {
  failed: "The reviewer's answer could not be read",
  withheld: "The reviewer read outside content, so its answer was not used",
  "not-allowed": "This Project doesn't allow the chosen provider",
} as const;

/**
 * One approval, question, or decision waiting on the person: who is waiting
 * and for how long, what it asked, and the answers that fit, in the order the
 * shell keeps threads. An approval is Deny or Allow once; a question offers its
 * choices as numbered buttons (the matching number key picks one while the row
 * has focus) and Reply…, which opens the thread to type an answer. A decision
 * is the ask a finished turn closed with: its options are numbered the same
 * way, the recommended one first and marked. In Inbox and Decisions the
 * choice waits for Reply before starting the next turn. A waiting subagent's request, and the
 * agent's own approval or Work question, are only found here: each has one
 * action, Review request, and no answer; the thread's own cards decide them.
 * So is an approval to enter or leave Plan, whose plan and target level only
 * the thread's card shows.
 * A question set, whoever asked it, shows its first question, says how many
 * wait and offers Answer…, which opens the thread.
 * The row owns only its own busy state and its refusal line; it carries no
 * authority and knows nothing about the card or board that lists it.
 */
export function PendingRequestRow(props: PendingRequestRowProps) {
  const { request } = props;
  const timestampFormat = useTimestampFormat();
  const agentName = useAgentThreadName(String(request.threadId));
  const deferred =
    props.onDefer !== undefined &&
    request.deferredUntil !== undefined &&
    Date.parse(request.deferredUntil) > props.now;
  const [presetId, setPresetId] = useState<string>();
  const presets = resolveSnoozePresets(new Date(props.now));
  const selectedPreset = presets.find((preset) => preset.id === presetId);
  const decisions = props.presentation === "decisions";
  const inbox = props.presentation === "inbox" || decisions;
  // A row of the Inbox. Beside its own thread the same request is a card.
  const page = inbox && props.inThread !== true;
  const focusAfterOpening = useRef(false);
  const titleButton = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  // Where the card's own keys work from: its thread, or the question where the
  // card stands beside that thread and does not name it.
  const focusCard = () => (titleButton.current ?? question.current)?.focus();
  useEffect(() => {
    if (focusAfterOpening.current && props.onShowChoices === undefined) {
      focusAfterOpening.current = false;
      focusCard();
    }
  }, [props.onShowChoices]);
  const [selected, setSelected] = useState<string>();
  const [customText, setCustomText] = useState("");
  const [snoozeUntil, setSnoozeUntil] = useState<string>();
  const [resolutionPending, setResolutionPending] = useState(false);
  const replyButton = useRef<HTMLButtonElement>(null);
  const focusReply = useRef(false);
  useLayoutEffect(() => {
    if (!focusReply.current) return;
    focusReply.current = false;
    replyButton.current?.focus();
  }, [selected]);
  const [expanded, setExpanded] = useState(false);
  const summaryId = useId();
  const headingId = useId();
  const questionId = useId();
  const answerId = useId();
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const noteToggle = useRef<HTMLButtonElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (noteOpen) noteField.current?.focus();
  }, [noteOpen]);
  const [sending, setSending] = useState(false);
  const busy = sending || props.resolvingDecision === true;
  const [notice, setNotice] = useState<string | undefined>(undefined);
  // What this row answered, so a slot that keeps the row after the request
  // leaves the list can say so.
  const [answered, setAnswered] = useState<PendingRequestResponse | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A set of questions is answered whole in its thread's card; one choice
  // from a row would answer only its first question. The agent's and a
  // subagent's own sets are counted the same way.
  const questionnaire =
    (request.kind === "question" ||
      request.kind === "lead-question" ||
      request.kind === "child-question") &&
    "questionnaire" in request
      ? request.questionnaire
      : undefined;
  const choices = pendingRequestChoices(request);
  const compact = props.presentation === "board" && choices.length > 0;
  const collapsed = compact && !expanded;
  const confirmChoice = inbox && choices.length > 0;
  const selection = choices.find((choice) => choice.label === selected);
  const open = props.settled !== true && props.outcome === undefined && !resolutionPending;
  const customAnswer = decisions && request.kind === "decision" && props.allowCustomAnswer === true;
  const hasOwnAnswer = customAnswer && customText.trim().length > 0;

  async function answer(response: PendingRequestResponse) {
    if (busy || !open || deferred) return;
    setSending(true);
    setNotice(undefined);
    try {
      const result = await props.onAnswer(request, response);
      if (!mounted.current) return;
      // An answered row stays disabled until the next read takes it away, so a
      // second click cannot answer it twice.
      if (result.status === "answered") {
        setAnswered(response);
        if (result.resolutionPending) {
          setResolutionPending(true);
          setSending(false);
        }
        return;
      }
      setSending(false);
      setNotice(result.message);
    } catch {
      if (!mounted.current) return;
      setSending(false);
      setNotice("Could not send that answer. Try again.");
    }
  }

  /** Number keys 1 to 9 pick a choice; a tenth choice is a click away. */
  function pickByNumber(event: KeyboardEvent<HTMLDivElement>) {
    if (collapsed || busy || deferred || !open) return;
    const index = choiceIndexForKey(event, confirmChoice);
    if (index === undefined) return;
    const choice = choices[index];
    if (choice === undefined) return;
    event.preventDefault();
    // A digit drafts the choice. Let the native Reply button handle Enter,
    // without trapping Enter in notes, menus or another card.
    if (decisions) {
      if (choice.label === selected) replyButton.current?.focus();
      else focusReply.current = true;
    }
    pick(choice.label);
  }

  function pick(label: string) {
    if (confirmChoice) {
      setSelected(label);
      return;
    }
    sendChoice(label);
  }

  function sendChoice(label: string) {
    // A closed note is kept for when it reopens, but only text the person can
    // see goes with their choice.
    void answer(
      (!noteOpen && !customAnswer) || note.trim().length === 0
        ? { kind: "choice", label }
        : { kind: "choice", label, note },
    );
  }

  function reply() {
    if (selection !== undefined) sendChoice(selection.label);
    else if (hasOwnAnswer) void answer({ kind: "custom", text: customText });
  }

  async function defer(until: string | null) {
    if (busy || props.onDefer === undefined) return;
    setSending(true);
    setNotice(undefined);
    try {
      if (await props.onDefer(request, until)) {
        if (mounted.current) setPresetId(undefined);
      } else
        setNotice(`This ${noun} changed or is no longer available. Refresh before trying again.`);
    } catch {
      setNotice("The attention change could not be confirmed. Refresh before trying again.");
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  const embedded = props.embedded === true;
  // A thread an outside agent started is named with that agent, so what it
  // waits on is not mistaken for something the person asked for.
  const threadLabel =
    agentName === undefined ? request.threadTitle : `${agentName} · ${request.threadTitle}`;
  const decision = request.kind === "decision" ? request : undefined;
  const recommendation = decision?.options.find((option) => option.recommended);
  const hasDetails =
    decisions &&
    confirmChoice &&
    (decision !== undefined ||
      choices.some((choice) => choice.detail !== undefined || choice.description !== undefined));
  const showDetails = !hasDetails || expanded;
  const showSummary = decisions && expanded && !deferred && open && recommendation !== undefined;
  // A tradeoff describes only its own option. Never attribute one to a typed answer.
  const nextChoice = selection ?? (hasOwnAnswer ? undefined : recommendation);
  const DetailsIcon = expanded ? ChevronUp : ChevronDown;
  const noun = decision === undefined ? "question" : "decision";
  const noteLabel = decisions && noteOpen ? "Hide note" : "Add note";
  const ThreadIcon = threadIcons[request.mode];
  const review = decision?.review;
  const reviewed = review?.status === "reviewed" ? review : undefined;
  const differs = reviewed !== undefined && reviewed.backs !== recommendation?.label;
  const said: ApprovalAsk =
    request.kind === "approval"
      ? approvalAsk(request.text, request.answers)
      : { summary: questionnaire?.questions[0]?.prompt ?? request.text };
  const child = isChildPendingRequest(request) ? request : undefined;
  const lead = isLeadApprovalPendingRequest(request) ? request : undefined;
  const groupLabel =
    child !== undefined
      ? `${threadLabel} has an agent waiting for you`
      : lead !== undefined
        ? `${threadLabel} needs your approval`
        : isLeadQuestionPendingRequest(request)
          ? `${threadLabel} is waiting for your answer`
          : request.kind === "decision"
            ? `${threadLabel} asks you to decide`
            : `${threadLabel} is waiting for you`;
  const mark =
    props.coordinatorTitle !== undefined ? (
      <span className="pending-request__mark pending-request__mark--worker">
        <WorkerMark coordinatorName={props.coordinatorTitle} size={16} />
      </span>
    ) : props.provider === undefined ? (
      <ThreadIcon aria-hidden="true" className="pending-request__mark" size={16} />
    ) : (
      <ProviderGlyph
        className="pending-request__mark"
        displayName={props.provider.displayName}
        driverKind={props.provider.driverKind}
        size={16}
      />
    );
  if (props.presentation === "slot") {
    // The line says what is asked: an answer at the row's end is never given
    // blind. A refusal, this row's own answer, or how the request left takes
    // its place, so the row keeps its one line.
    const settledLine =
      answered !== undefined
        ? answeredHereWords(answered)
        : open
          ? undefined
          : (props.outcome ?? NO_LONGER_WAITING);
    const asked = deferred
      ? snoozedUntilWords(request.deferredUntil ?? "", props.now, timestampFormat)
      : [
          props.projectName,
          askLine(request),
          // A worker's own mark says it where the Project's does not stand in its place.
          props.slotMark === undefined || props.coordinatorTitle === undefined
            ? undefined
            : `Worker of ${props.coordinatorTitle}`,
        ]
          .filter((part) => part !== undefined)
          .join(" · ");
    return (
      <PendingRequestSlot
        answers={
          open
            ? requestSlotAnswers(
                request,
                { deferred, questionnaire: questionnaire !== undefined },
                {
                  answer: (response) => void answer(response),
                  openThread: () => props.onOpenThread(request),
                },
              )
            : []
        }
        busy={busy}
        kind={request.kind}
        label={groupLabel}
        line={notice ?? settledLine ?? asked}
        lineIsStatus={notice !== undefined || settledLine !== undefined}
        mark={props.slotMark ?? mark}
        onOpenThread={() => props.onOpenThread(request)}
        title={threadLabel}
      />
    );
  }
  const openRequest = props.onOpenRequest ?? props.onOpenThread;
  const tags = (
    <>
      {decision?.urgent === true ? (
        <span className="oct-meta pending-request__urgent">Urgent</span>
      ) : null}
      {decisions && decision?.historical ? <span className="oct-meta">Earlier turn</span> : null}
      {differs ? (
        <span className="oct-meta pending-request__differs">Second opinion differs</span>
      ) : null}
    </>
  );
  const status = (
    <>
      {tags}
      {props.outcome === undefined && props.presentation === "board" ? null : props.outcome ===
        undefined ? (
        // A clock and the age, which a Board card carries itself: Waiting and the pause mark are the names of
        // other states, and this one waits on the person.
        <span
          className="oct-meta pending-request__wait"
          title={`Waiting ${elapsedLabel(request.requestedAt, props.now)}`}
        >
          <Clock aria-hidden="true" size={decisions ? 16 : 12} />
          <span className="sr-only">Waiting </span>
          {elapsedLabel(request.requestedAt, props.now)}
        </span>
      ) : (
        <span className="oct-meta pending-request__outcome" role="status">
          <CircleCheck aria-hidden="true" size={12} />
          {props.outcome}
        </span>
      )}
    </>
  );
  const deferral =
    open &&
    (request.kind === "question" || request.kind === "decision") &&
    request.deferralKey !== undefined &&
    props.onDefer !== undefined ? (
      <div className="pending-request__actions pending-request__defer">
        {deferred ? (
          <OctantButton
            disabled={busy}
            onClick={() => void defer(null)}
            size={page ? "default" : "sm"}
            type="button"
            variant="secondary"
          >
            Bring back now
          </OctantButton>
        ) : inbox ? (
          <DecisionReminder
            compact={page && !confirmChoice}
            label={`Snooze ${noun}`}
            now={props.now}
            disabled={busy}
            onDefer={(until) => {
              if (hasOwnAnswer || note.trim()) setSnoozeUntil(until);
              else void defer(until);
            }}
          />
        ) : (
          <>
            <OctantSelectField
              aria-label={`Defer ${noun} until`}
              value={selectedPreset?.id ?? ""}
              disabled={busy}
              placeholder="Remind me…"
              onValueChange={setPresetId}
              options={presets.map((preset) => ({
                id: preset.id,
                label: preset.label,
              }))}
            />
            <OctantButton
              size="sm"
              disabled={busy || selectedPreset === undefined}
              onClick={() => {
                // Relative times start at submission, not when the menu was opened.
                const preset = resolveSnoozePresets(new Date(Date.now())).find(
                  (candidate) => candidate.id === presetId,
                );
                if (preset === undefined) setPresetId(undefined);
                else void defer(preset.until);
              }}
            >
              {`Defer ${noun}`}
            </OctantButton>
          </>
        )}
        {deferred ? props.decisionActions?.(busy, page) : null}
      </div>
    ) : null;
  // One line of answers: a set of questions opens in its thread, and Snooze
  // stands beside that as it does beside a choice's Reply.
  const replyAction = confirmChoice ? (
    <OctantButton
      className="pending-request__reply"
      ref={replyButton}
      disabled={busy || (selection === undefined && !hasOwnAnswer)}
      title={customAnswer ? "Reply (⌘ Enter or Ctrl Enter while typing)" : undefined}
      onClick={reply}
      type="button"
    >
      Reply{" "}
      {decisions && (!customAnswer || selection !== undefined) ? (
        <OctantKbd decorative form="bare">
          ↵
        </OctantKbd>
      ) : (
        <ArrowUp aria-hidden="true" size={16} />
      )}
    </OctantButton>
  ) : null;
  // What a request that is not a choice offers. A button that only opens the
  // thread stays quiet in a list, so the one loud answer is the one that proceeds.
  const opensThread = page ? "quiet" : "proceed";
  const plainAnswers =
    (isFindOnlyPendingRequest(request) && questionnaire === undefined) ||
    approvedOnlyInThread(request) ? (
      // Opens the thread as Answer… does, so the two look alike.
      <AskAnswer disabled={busy} movesStep onClick={() => openRequest(request)} tone={opensThread}>
        Review request
      </AskAnswer>
    ) : questionnaire !== undefined || answeredOnlyInThread(request) ? (
      <AskAnswer disabled={busy} movesStep onClick={() => openRequest(request)} tone={opensThread}>
        Answer…
      </AskAnswer>
    ) : request.kind === "approval" ? (
      <>
        {/* Answered as on every card that asks: the way out has an edge,
            the answer that proceeds is the ink and comes last. */}
        <AskAnswer disabled={busy} onClick={() => void answer({ kind: "deny" })} tone="way-out">
          Deny
        </AskAnswer>
        <AskAnswer
          grantsAccess
          disabled={busy}
          onClick={() => void answer({ kind: "approve" })}
          tone="proceed"
        >
          Allow once
        </AskAnswer>
      </>
    ) : choices.length === 0 && page ? (
      <AskAnswer disabled={busy} movesStep onClick={() => openRequest(request)} tone="quiet">
        Answer…
      </AskAnswer>
    ) : undefined;
  const snoozeDialog =
    snoozeUntil && open && !deferred ? (
      <OctantConfirmDialog
        title="Snooze and discard your draft?"
        confirmLabel="Snooze and discard"
        onCancel={() => setSnoozeUntil(undefined)}
        onConfirm={() => {
          setSnoozeUntil(undefined);
          void defer(snoozeUntil);
        }}
      >
        The card will return at the selected time. Your unsent text will be lost.
      </OctantConfirmDialog>
    ) : null;
  const sentWords = "Reply sent. To clear this card, choose More actions → Mark answered.";
  const answering = page && confirmChoice && open && !deferred && props.onShowChoices === undefined;
  const inLine = fitsWaitingLine(said.command) ? said.command : undefined;
  const ended = resolutionPending
    ? sentWords
    : props.settled === true
      ? NO_LONGER_WAITING
      : undefined;
  const askedParts = [
    deferred
      ? snoozedUntilWords(request.deferredUntil ?? "", props.now, timestampFormat)
      : undefined,
    child === undefined ? undefined : childRequestHeadline(child),
    said.summary,
    questionnaire === undefined ? undefined : questionnaireWords(questionnaire),
    lead?.lostInRestart === true
      ? "Octant restarted while this was waiting, so it did not run."
      : undefined,
  ].filter((part) => part !== undefined);
  const pageLine = (
    <WaitingLine
      answers={
        resolutionPending ? (
          props.decisionActions?.(busy, true)
        ) : !open || answering ? null : deferred ? (
          deferral
        ) : props.onShowChoices !== undefined ? (
          <AskAnswer
            aria-expanded={false}
            aria-labelledby={`${answerId} ${headingId} ${questionId}`}
            id={answerId}
            movesStep
            onClick={() => {
              focusAfterOpening.current = true;
              props.onShowChoices?.();
            }}
            tone="quiet"
          >
            Answer
          </AskAnswer>
        ) : (
          <>
            {deferral}
            {plainAnswers}
          </>
        )
      }
      headingId={headingId}
      command={answering || ended !== undefined ? undefined : inLine}
      line={answering ? undefined : (ended ?? askedParts.join(" · "))}
      lineId={questionId}
      lineIsStatus={ended !== undefined}
      now={props.now}
      onOpen={() => props.onOpenThread(request)}
      projectId={request.projectId === undefined ? undefined : String(request.projectId)}
      projectName={props.projectName}
      since={request.requestedAt}
      state={
        deferred
          ? { tone: "neutral", glyph: "clock" }
          : request.kind === "approval"
            ? ASK_PRESENTATION.approval
            : ASK_PRESENTATION["user-input"]
      }
      tags={
        <>
          {agentName === undefined ? null : <span className="oct-meta">{agentName}</span>}
          {props.coordinatorTitle === undefined ? null : (
            <span className="oct-meta pending-request__via" title={props.coordinatorTitle}>
              {`via ${props.coordinatorTitle}`}
            </span>
          )}
          {tags}
        </>
      }
      title={request.threadTitle}
      titleRef={titleButton}
    />
  );
  if (page && !answering) {
    // Folded it is a line that offers to open; its choices name the group.
    const group =
      props.onShowChoices === undefined
        ? ({ role: "group", "aria-label": groupLabel } as const)
        : {};
    return (
      <div className="pending-request" data-kind={request.kind} {...group}>
        {pageLine}
        {deferred ||
        ended !== undefined ||
        said.command === undefined ||
        inLine !== undefined ? null : (
          <AskWell copyable label="The call it asks about" text={said.command} />
        )}
        {notice === undefined ? null : (
          <p className="oct-meta pending-request__notice" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }
  return (
    <div
      aria-label={groupLabel}
      className="pending-request"
      data-embedded={embedded ? "true" : "false"}
      data-kind={request.kind}
      data-compact={collapsed || undefined}
      data-confirm-choice={confirmChoice || undefined}
      onKeyDown={pickByNumber}
      role="group"
    >
      {page ? (
        pageLine
      ) : (
        <div
          className={
            props.presentation === "board" &&
            props.outcome === undefined &&
            decision?.urgent !== true &&
            !differs
              ? "sr-only"
              : "pending-request__head"
          }
        >
          {embedded ? null : (
            <>
              {props.coordinatorTitle === undefined && inbox ? null : mark}
              {inbox ? null : (
                <OctantButton
                  ref={titleButton}
                  className="oct-row-label pending-request__title window-no-drag"
                  onClick={() => props.onOpenThread(request)}
                  title={threadLabel}
                  type="button"
                  variant="bare"
                >
                  {threadLabel}
                </OctantButton>
              )}
              {props.coordinatorTitle === undefined ? null : (
                <span className="oct-meta pending-request__via" title={props.coordinatorTitle}>
                  {`via ${props.coordinatorTitle}`}
                </span>
              )}
            </>
          )}
          {decisions && confirmChoice ? <span className="decision-status">{status}</span> : status}
        </div>
      )}
      {embedded || confirmChoice || props.projectName === undefined ? null : (
        <span className="oct-meta pending-request__project">{props.projectName}</span>
      )}
      {child === undefined ? null : (
        <p className="oct-meta pending-request__subagent" title={child.child.task}>
          <span className="pending-request__subagent-headline">{childRequestHeadline(child)}</span>
          {` · ${child.child.task}`}
        </p>
      )}
      {lead?.lostInRestart !== true ? null : (
        <p className="oct-meta pending-request__subagent">
          Octant restarted while this was waiting, so it did not run.
        </p>
      )}
      {deferred && !decisions ? null : (
        <p
          className="oct-row-detail pending-request__text"
          ref={question}
          tabIndex={props.inThread === true ? -1 : undefined}
          title={said.summary}
        >
          {said.summary}
        </p>
      )}
      {deferred || said.command === undefined ? null : (
        <AskWell copyable label="The call it asks about" text={said.command} />
      )}
      {deferred || questionnaire === undefined ? null : (
        <p className="oct-meta pending-request__questions">{questionnaireWords(questionnaire)}</p>
      )}
      {showSummary ? (
        <dl
          className="decision-summary oct-row-detail"
          aria-label="Decision summary"
          id={summaryId}
        >
          <dt>Suggested</dt>
          <dd>{recommendation.label}</dd>
          {decision?.why === undefined ? null : (
            <>
              <dt>Why</dt>
              <dd>{decision.why}</dd>
            </>
          )}
          {selection && !selection.recommended ? (
            <>
              <dt>Your choice</dt>
              <dd>{selection.label}</dd>
            </>
          ) : null}
          {nextChoice?.detail === undefined ? null : (
            <>
              <dt>If chosen</dt>
              <dd id={`${summaryId}-effect`}>{nextChoice.detail}</dd>
            </>
          )}
          <dt>Next step</dt>
          <dd aria-live="polite">
            {selection
              ? "Choose Reply to send your selection."
              : hasOwnAnswer
                ? "Choose Reply to send your own answer."
                : "Pick an option, then press Reply."}
          </dd>
        </dl>
      ) : deferred || collapsed || !showDetails || decision?.why === undefined ? null : (
        <p className="oct-meta pending-request__why" title={decision.why}>
          {decision.why}
        </p>
      )}
      {deferred ? (
        <p className="oct-meta" role="status">
          {snoozedUntilWords(request.deferredUntil ?? "", props.now, timestampFormat)}
          {decisions ? null : `. The ${noun} remains unanswered.`}
        </p>
      ) : null}
      {deferred || collapsed ? deferral : null}
      {snoozeDialog}
      {resolutionPending ? (
        <>
          <p className="oct-meta" role="status">
            {sentWords}
          </p>
          <div className="pending-request__actions">{props.decisionActions?.(busy)}</div>
        </>
      ) : null}
      {open && compact ? (
        <OctantButton
          className="board-card-request__answer"
          aria-expanded={expanded}
          disabled={busy}
          onClick={() => setExpanded(!expanded)}
          type="button"
          variant={expanded ? "ghost" : "secondary"}
        >
          {expanded ? "Hide choices" : "Answer"}
        </OctantButton>
      ) : null}
      {open && !deferred && !collapsed ? (
        <div
          className="pending-request__actions"
          data-four-choices={
            (decisions && decision !== undefined && choices.length === 4) || undefined
          }
        >
          {plainAnswers ?? (
            <>
              {choices.map((choice, index) => {
                // The models that back an option sit inside its button, so
                // each backer reads as part of the option it backs.
                const askedBy =
                  decision !== undefined && choice.recommended === true
                    ? decision.askedBy
                    : undefined;
                const backedBy =
                  reviewed !== undefined && reviewed.backs === choice.label ? reviewed : undefined;
                const selectedChoice = selection?.label === choice.label;
                // Keep the previewed option's detail accessible without printing it twice.
                const inSummary =
                  showSummary && nextChoice?.label === choice.label && choice.detail !== undefined;
                const ChoiceMark = selectedChoice ? Issue : Circle;
                return (
                  <OctantButton
                    aria-describedby={inSummary ? `${summaryId}-effect` : undefined}
                    aria-keyshortcuts={confirmChoice && index < 9 ? String(index + 1) : undefined}
                    aria-pressed={confirmChoice ? selectedChoice : undefined}
                    className="pending-request__choice"
                    disabled={busy}
                    key={choice.label}
                    onClick={onFirstPress(() => {
                      if (customAnswer && selectedChoice) setSelected(undefined);
                      else pick(choice.label);
                    })}
                    size="sm"
                    title={
                      customAnswer && selectedChoice
                        ? "Clear choice to write your own answer"
                        : (choice.description ?? choice.label)
                    }
                    type="button"
                    variant={confirmChoice ? (selectedChoice ? "secondary" : "ghost") : "secondary"}
                  >
                    {confirmChoice ? (
                      <>
                        {decisions ? null : <ChoiceMark aria-hidden="true" size={16} />}
                        <OctantKbd decorative className="pending-request__number">
                          {decisions && selectedChoice ? (
                            <Check aria-hidden="true" size={16} />
                          ) : (
                            index + 1
                          )}
                        </OctantKbd>
                      </>
                    ) : (
                      <span aria-hidden="true" className="pending-request__number">
                        {String(index + 1)}
                      </span>
                    )}
                    <span className="pending-request__choice-body">
                      <span className="pending-request__choice-line">
                        <span className="pending-request__choice-label">{choice.label}</span>
                        {choice.recommended === true ? (
                          <span className="oct-meta pending-request__recommended">
                            {confirmChoice && !decisions ? (
                              <Check aria-hidden="true" size={16} />
                            ) : null}
                            Recommended
                          </span>
                        ) : null}
                        {customAnswer && selectedChoice ? (
                          <span className="oct-meta decision-clear" aria-hidden="true">
                            Clear
                          </span>
                        ) : null}
                      </span>
                      {!showDetails ||
                      inSummary ||
                      (choice.detail === undefined &&
                        (!confirmChoice || choice.description === undefined)) ? null : (
                        <span className="oct-meta pending-request__choice-detail">
                          {choice.detail ?? choice.description}
                        </span>
                      )}
                      {askedBy === undefined ? null : (
                        <span className="oct-meta pending-request__model-line">
                          <ProviderGlyph
                            className="pending-request__model-mark"
                            displayName={props.provider?.displayName ?? String(askedBy.modelId)}
                            driverKind={props.provider?.driverKind ?? ""}
                            size={12}
                          />
                          <span className="pending-request__model-text">
                            {`${String(askedBy.modelId)} · asking thread`}
                          </span>
                        </span>
                      )}
                      {backedBy === undefined ? null : (
                        <span className="oct-meta pending-request__model-line">
                          <ProviderGlyph
                            className="pending-request__model-mark"
                            displayName={backedBy.providerName ?? String(backedBy.modelId)}
                            driverKind={backedBy.driverKind ?? ""}
                            size={12}
                          />
                          <span className="pending-request__model-text">
                            {`${String(backedBy.modelId)} · Second opinion: ${backedBy.reason}`}
                          </span>
                        </span>
                      )}
                    </span>
                  </OctantButton>
                );
              })}
              {customAnswer ? (
                <div className="decision-reply">
                  <OctantTextarea
                    aria-label={selection ? "Note sent with your choice" : "Your own answer"}
                    placeholder={selection ? "Add an optional note…" : "Or write your own answer…"}
                    maxLength={MAX_DECISION_NOTE_LENGTH}
                    rows={1}
                    value={selection ? note : customText}
                    disabled={busy}
                    onChange={(event) => {
                      if (selection) setNote(event.target.value);
                      else setCustomText(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        event.preventDefault();
                        focusCard();
                      } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat) reply();
                      }
                    }}
                  />
                  {replyAction}
                </div>
              ) : confirmChoice ? (
                <>
                  {replyAction}
                  <span aria-hidden="true" className="pending-request__rule" />
                </>
              ) : null}
              {hasDetails ? (
                <OctantButton
                  aria-controls={showSummary ? summaryId : undefined}
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                  size="sm"
                  variant="ghost"
                >
                  <DetailsIcon aria-hidden="true" size={16} /> {decision ? "Summary" : "Details"}
                </OctantButton>
              ) : null}
              {confirmChoice ? deferral : null}
              {decision === undefined || embedded || customAnswer ? null : (
                <OctantButton
                  aria-expanded={noteOpen}
                  aria-label={noteLabel}
                  className={decisions ? "decision-tool" : undefined}
                  disabled={busy}
                  onClick={() => setNoteOpen((current) => !current)}
                  ref={noteToggle}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {decisions ? <MessageSquarePlus aria-hidden="true" size={16} /> : null}
                  <span>{noteLabel}</span>
                </OctantButton>
              )}
              {decision !== undefined && props.decisionActions !== undefined ? (
                props.decisionActions(busy)
              ) : (
                <OctantButton
                  disabled={busy}
                  onClick={() => openRequest(request)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {confirmChoice ? "Open thread" : "Reply…"}
                </OctantButton>
              )}
            </>
          )}
          {confirmChoice ? null : deferral}
        </div>
      ) : null}
      {open && !deferred && !collapsed && review !== undefined && review.status !== "reviewed" ? (
        <p
          className="oct-meta pending-request__review-note"
          title={review.status === "pending" ? undefined : NO_REVIEW_REASON[review.status]}
        >
          {review.status === "pending" ? "Getting a second opinion…" : "No second opinion"}
        </p>
      ) : null}
      {open && !deferred && !embedded && decision !== undefined && noteOpen && !customAnswer ? (
        <OctantTextarea
          aria-label="Note sent with your choice"
          className="pending-request__note"
          disabled={busy}
          maxLength={MAX_DECISION_NOTE_LENGTH}
          onChange={(event) => setNote(event.target.value)}
          ref={noteField}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            setNoteOpen(false);
            noteToggle.current?.focus();
          }}
          placeholder="Add a note for the agent"
          rows={2}
          value={note}
        />
      ) : null}
      {notice === undefined ? null : (
        <p className="oct-meta pending-request__notice" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
