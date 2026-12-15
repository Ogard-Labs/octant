import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import { resolveSnoozePresets } from "@octant/domain";
import { OctantSelectField } from "../ui/base/OctantSelect";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { CircleCheck, CirclePause } from "../ui/icons";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { elapsedLabel } from "../lib/relativeTime";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { modeIcons } from "../shell/ModeSwitcher";
import type { ThreadProviderIdentity } from "../shell/navigationModel";
import { AskAnswer } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { WorkerMark } from "../projects/coordinatorMarks";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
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
  /**
   * Drawn in one 48px slot of a Home tile: the thread over one line, and at
   * most two answers at its end. Defer, a note and a decision's second
   * opinion stay in the Inbox, where the row is drawn whole.
   */
  readonly presentation?: "slot";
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
}

/**
 * "3 questions · Layout, Checks, Approval": how many questions wait, and their
 * headers when the row's text does not already name them.
 */
function questionnaireWords(
  questionnaire: { readonly questions: ReadonlyArray<{ readonly header?: string | undefined }> },
  text: string,
): string {
  const count = questionnaire.questions.length;
  const counted = `${String(count)} ${count === 1 ? "question" : "questions"}`;
  const headers = questionnaire.questions.flatMap((question) =>
    question.header === undefined ? [] : [question.header],
  );
  return headers.length === 0 || headers.join(" · ") === text
    ? counted
    : `${counted} · ${headers.join(", ")}`;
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
 * shell keeps threads. An approval is Approve or Deny; a question offers its
 * choices as numbered buttons (the matching number key picks one while the row
 * has focus) and Reply…, which opens the thread to type an answer. A decision
 * is the ask a finished turn closed with: its options are numbered the same
 * way, the recommended one first and marked, and picking one sends those
 * words as the thread's next turn. A waiting subagent's request, and the
 * agent's own approval or Work question, are only found here: each has one
 * action, Review request, and no answer; the thread's own cards decide them.
 * So is an approval to enter or leave Plan, whose plan and target level only
 * the thread's card shows.
 * A question set, whoever asked it, says how many questions wait and offers
 * only Open.
 * The row owns only its own busy state and its refusal line; it carries no
 * authority and knows nothing about the card or board that lists it.
 */
export function PendingRequestRow(props: PendingRequestRowProps) {
  const { request } = props;
  const agentName = useAgentThreadName(String(request.threadId));
  const deferred =
    props.onDefer !== undefined &&
    request.deferredUntil !== undefined &&
    Date.parse(request.deferredUntil) > props.now;
  const [presetId, setPresetId] = useState<string>();
  const presets = resolveSnoozePresets(new Date(props.now));
  const selectedPreset = presets.find((preset) => preset.id === presetId);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const noteToggle = useRef<HTMLButtonElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (noteOpen) noteField.current?.focus();
  }, [noteOpen]);
  const [busy, setBusy] = useState(false);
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
  const choices = questionnaire === undefined ? pendingRequestChoices(request) : [];
  const open = props.settled !== true && props.outcome === undefined;

  async function answer(response: PendingRequestResponse) {
    if (busy || !open || deferred) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await props.onAnswer(request, response);
      if (!mounted.current) return;
      // An answered row stays disabled until the next read takes it away, so a
      // second click cannot answer it twice.
      if (result.status === "answered") {
        setAnswered(response);
        return;
      }
      setBusy(false);
      setNotice(result.message);
    } catch {
      if (!mounted.current) return;
      setBusy(false);
      setNotice("Could not send that answer. Try again.");
    }
  }

  /** Number keys 1 to 9 pick a choice; a tenth choice is a click away. */
  function pickByNumber(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (!/^[1-9]$/.test(event.key)) return;
    // Digits typed into the note are text, not a pick.
    if (event.target instanceof HTMLTextAreaElement) return;
    const choice = choices[Number(event.key) - 1];
    if (choice === undefined) return;
    event.preventDefault();
    pick(choice.label);
  }

  function pick(label: string) {
    // A closed note is kept for when it reopens, but only text the person can
    // see goes with their choice.
    void answer(
      !noteOpen || note.trim().length === 0
        ? { kind: "choice", label }
        : { kind: "choice", label, note },
    );
  }

  async function defer(until: string | null) {
    if (busy || props.onDefer === undefined) return;
    setBusy(true);
    setNotice(undefined);
    try {
      if (await props.onDefer(request, until)) {
        if (mounted.current) setPresetId(undefined);
      } else
        setNotice(`This ${noun} changed or is no longer available. Refresh before trying again.`);
    } catch {
      setNotice("The attention change could not be confirmed. Refresh before trying again.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const embedded = props.embedded === true;
  // A thread an outside agent started is named with that agent, so what it
  // waits on is not mistaken for something the person asked for.
  const threadLabel =
    agentName === undefined ? request.threadTitle : `${agentName} · ${request.threadTitle}`;
  const decision = request.kind === "decision" ? request : undefined;
  const noun = decision === undefined ? "question" : "decision";
  const ModeIcon = modeIcons[request.mode];
  const review = decision?.review;
  const reviewed = review?.status === "reviewed" ? review : undefined;
  const recommendedLabel = decision?.options.find((option) => option.recommended)?.label;
  const differs = reviewed !== undefined && reviewed.backs !== recommendedLabel;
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
      <ModeIcon aria-hidden="true" className="pending-request__mark" size={16} />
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
      ? `Deferred until ${new Date(request.deferredUntil ?? "").toLocaleString()}`
      : [props.projectName, request.text].filter((part) => part !== undefined).join(" · ");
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
        mark={mark}
        onOpenThread={() => props.onOpenThread(request)}
        title={threadLabel}
      />
    );
  }
  return (
    <div
      aria-label={groupLabel}
      className="pending-request"
      data-embedded={embedded ? "true" : "false"}
      data-kind={request.kind}
      onKeyDown={pickByNumber}
      role="group"
    >
      <div className="pending-request__head">
        {embedded ? null : (
          <>
            {mark}
            <OctantButton
              className="oct-row-label pending-request__title window-no-drag"
              onClick={() => props.onOpenThread(request)}
              title={threadLabel}
              type="button"
              variant="bare"
            >
              {threadLabel}
            </OctantButton>
            {props.coordinatorTitle === undefined ? null : (
              <span className="oct-meta pending-request__via" title={props.coordinatorTitle}>
                {`via ${props.coordinatorTitle}`}
              </span>
            )}
          </>
        )}
        {decision?.urgent === true ? (
          <span className="oct-meta pending-request__urgent">Urgent</span>
        ) : null}
        {differs ? (
          <span className="oct-meta pending-request__differs">Second opinion differs</span>
        ) : null}
        {props.outcome === undefined ? (
          <span className="oct-meta pending-request__wait">
            <CirclePause aria-hidden="true" size={12} />
            {`Waiting ${elapsedLabel(request.requestedAt, props.now)}`}
          </span>
        ) : (
          <span className="oct-meta pending-request__outcome" role="status">
            <CircleCheck aria-hidden="true" size={12} />
            {props.outcome}
          </span>
        )}
      </div>
      {embedded || props.projectName === undefined ? null : (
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
      {deferred ? null : (
        <p className="oct-row-detail pending-request__text" title={request.text}>
          {request.text}
        </p>
      )}
      {deferred || questionnaire === undefined ? null : (
        <p className="oct-meta pending-request__questions">
          {questionnaireWords(questionnaire, request.text)}
        </p>
      )}
      {deferred || decision?.why === undefined ? null : (
        <p className="oct-meta pending-request__why" title={decision.why}>
          {decision.why}
        </p>
      )}
      {deferred ? (
        <p className="oct-meta" role="status">
          Deferred until {new Date(request.deferredUntil ?? "").toLocaleString()}. The {noun}{" "}
          remains unanswered.
        </p>
      ) : null}
      {open &&
      (request.kind === "question" || request.kind === "decision") &&
      request.deferralKey !== undefined &&
      props.onDefer !== undefined ? (
        <div className="pending-request__actions">
          {deferred ? (
            <OctantButton size="sm" disabled={busy} onClick={() => void defer(null)}>
              Bring back now
            </OctantButton>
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
        </div>
      ) : null}
      {open && !deferred ? (
        <div className="pending-request__actions">
          {(isFindOnlyPendingRequest(request) && questionnaire === undefined) ||
          approvedOnlyInThread(request) ? (
            <OctantButton
              onClick={() => props.onOpenThread(request)}
              size="sm"
              type="button"
              variant="outline"
            >
              Review request
            </OctantButton>
          ) : questionnaire !== undefined ? (
            <OctantButton
              disabled={busy}
              onClick={() => props.onOpenThread(request)}
              size="sm"
              type="button"
              variant="outline"
            >
              Open
            </OctantButton>
          ) : request.kind === "approval" ? (
            <>
              {/* Answered as on every card that asks: the way out has an edge,
                  the answer that proceeds is the ink and comes last. */}
              <AskAnswer
                disabled={busy}
                onClick={() => void answer({ kind: "deny" })}
                tone="way-out"
              >
                Deny
              </AskAnswer>
              <AskAnswer
                grantsAccess
                disabled={busy}
                onClick={() => void answer({ kind: "approve" })}
                tone="proceed"
              >
                Approve
              </AskAnswer>
            </>
          ) : (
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
                return (
                  <OctantButton
                    className="pending-request__choice"
                    disabled={busy}
                    key={choice.label}
                    onClick={() => pick(choice.label)}
                    size="sm"
                    title={choice.description ?? choice.label}
                    type="button"
                    variant="outline"
                  >
                    <span aria-hidden="true" className="pending-request__number">
                      {String(index + 1)}
                    </span>
                    <span className="pending-request__choice-body">
                      <span className="pending-request__choice-line">
                        <span className="pending-request__choice-label">{choice.label}</span>
                        {choice.recommended === true ? (
                          <span className="oct-meta pending-request__recommended">Recommended</span>
                        ) : null}
                      </span>
                      {choice.detail === undefined ? null : (
                        <span className="oct-meta pending-request__choice-detail">
                          {choice.detail}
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
              {decision === undefined || embedded ? null : (
                <OctantButton
                  aria-expanded={noteOpen}
                  disabled={busy}
                  onClick={() => setNoteOpen((current) => !current)}
                  ref={noteToggle}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Add note
                </OctantButton>
              )}
              <OctantButton
                disabled={busy}
                onClick={() => props.onOpenThread(request)}
                size="sm"
                type="button"
                variant="ghost"
              >
                Reply…
              </OctantButton>
            </>
          )}
        </div>
      ) : null}
      {open && !deferred && review !== undefined && review.status !== "reviewed" ? (
        <p
          className="oct-meta pending-request__review-note"
          title={review.status === "pending" ? undefined : NO_REVIEW_REASON[review.status]}
        >
          {review.status === "pending" ? "Getting a second opinion…" : "No second opinion"}
        </p>
      ) : null}
      {open && !deferred && !embedded && decision !== undefined && noteOpen ? (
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
