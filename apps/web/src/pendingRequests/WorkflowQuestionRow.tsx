import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useWorkflowRunsAccess } from "../automation/workflows/workflowRunsAccess";
import {
  COMMAND_CONFIRMATION_LABEL,
  isWorkflowCommandConfirmation,
  workflowCommandConfirmationAnswer,
} from "../automation/workflows/workflowRunLabel";
import { threadIcons } from "./threadIcons";
import { AskAnswer, preventPermissionEnter } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantKbd } from "../ui/base/OctantKbd";
import { ArrowUp, Circle, Issue, Shield } from "../ui/icons";
import { PendingRequestSlot, SLOT_CHOICE_LENGTH, type SlotAnswer } from "./PendingRequestSlot";
import { choiceIndexForKey } from "./choiceKey";
import { WaitingLine } from "./WaitingLine";
import {
  workflowQuestionChoices,
  workflowQuestionHeadline,
} from "../palette/workflowQuestionCommands";
import "./pendingRequestRow.css";

export interface WorkflowQuestionRowProps {
  readonly question: WorkflowQuestionPendingRequest;
  /** The clock the wait is read against; the shell advances it once a minute. */
  readonly now: number;
  readonly projectName?: string | undefined;
  /**
   * Drawn as one row of Home, with at most two choices, or as the Inbox's open
   * question, whose choice is previewed until Reply sends it.
   */
  readonly presentation: "slot" | "inbox";
  /** What a slot draws as the question's mark: its Project's, on Home. */
  readonly slotMark?: ReactNode;
  /** Another question is open in the Inbox: fold to the workflow and its question. */
  readonly onShowChoices?: (() => void) | undefined;
  /** Called once the run took the answer, so the list can read again. */
  readonly onAnswered?: () => void;
}

const NOT_DELIVERED_WORDS = "Could not send that answer. Try again.";

/**
 * A scripted workflow waiting on the person's choice. The row answers a choice
 * that needs no reason and opens the run for the rest; it reaches the run only
 * through the shell's workflow access, so without one it shows the question
 * and offers nothing. It carries no authority: the host checks the answer.
 */
export function WorkflowQuestionRow(props: WorkflowQuestionRowProps) {
  const { question } = props;
  const access = useWorkflowRunsAccess();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [answered, setAnswered] = useState<string | undefined>(undefined);
  // The choice whose reply was lost: the host may already hold it, so only a
  // resend of that same choice is offered until the list reads again.
  const [lostChoice, setLostChoice] = useState<string | undefined>(undefined);
  // One command id per question attempt, kept across a retry so the host
  // answers a delivered-but-unconfirmed answer once.
  const commandIds = useRef(new Map<string, string>());
  const inbox = props.presentation === "inbox";
  const [selected, setSelected] = useState<string>();
  const headingId = useId();
  const questionId = useId();
  const answerId = useId();
  const focusAfterOpening = useRef(false);
  const titleButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusAfterOpening.current && props.onShowChoices === undefined) {
      focusAfterOpening.current = false;
      titleButton.current?.focus();
    }
  }, [props.onShowChoices]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const headline = workflowQuestionHeadline(question);
  const confirmation = isWorkflowCommandConfirmation(question.requestId);
  const choices = workflowQuestionChoices(question);
  const rowChoices = choices.filter((choice) => !choice.requireReason);
  const offeredChoices =
    lostChoice === undefined ? choices : choices.filter((choice) => choice.value === lostChoice);
  const offeredRowChoices = offeredChoices.filter((choice) => !choice.requireReason);
  const confirmChoice = inbox && access !== undefined && rowChoices.length > 0;
  const selection = offeredRowChoices.find((choice) => choice.value === selected);
  const ThreadIcon = confirmation ? Shield : threadIcons[question.mode];
  const target = { runId: String(question.runId), projectId: String(question.projectId) };

  async function answer(choice: string, label: string) {
    if (busy || access === undefined) return;
    const key = `${String(question.runId)}:${question.requestId}:${String(question.attempt)}`;
    const commandId = commandIds.current.get(key) ?? globalThis.crypto.randomUUID();
    commandIds.current.set(key, commandId);
    setBusy(true);
    setNotice(undefined);
    const result = await access.answerQuestion(question, {
      choice,
      commandId,
      ...workflowCommandConfirmationAnswer(question),
    });
    if (!mounted.current) return;
    if (result.status === "answered") {
      // The row stays disabled until the next read takes it away.
      setAnswered(label);
      props.onAnswered?.();
      return;
    }
    setBusy(false);
    if (result.status === "not-delivered") setLostChoice(choice);
    setNotice(
      result.status === "refused"
        ? (result.message ?? "The run did not take that answer.")
        : NOT_DELIVERED_WORDS,
    );
  }

  /** Number keys 1 to 9 select one of the row's choices, as on a thread's question. */
  function pickByNumber(event: KeyboardEvent<HTMLDivElement>) {
    if (!confirmChoice || busy || answered !== undefined) return;
    const index = choiceIndexForKey(event, confirmChoice);
    if (index === undefined) return;
    const choice = offeredRowChoices[index];
    if (choice === undefined) return;
    event.preventDefault();
    setSelected(choice.value);
  }

  const statusLine = notice ?? (answered === undefined ? undefined : `Answered here: ${answered}`);

  if (props.presentation === "slot") {
    const fits =
      !confirmation &&
      rowChoices.length === choices.length &&
      choices.length <= 2 &&
      choices.every((choice) => choice.label.length <= SLOT_CHOICE_LENGTH);
    const answers: ReadonlyArray<SlotAnswer> =
      access === undefined || answered !== undefined
        ? []
        : fits
          ? offeredChoices.map((choice) => ({
              words: choice.label,
              tone: "way-out",
              select: () => void answer(choice.value, choice.label),
            }))
          : [{ words: "Answer…", tone: "way-out", select: () => access.openRun(target) }];
    return (
      <PendingRequestSlot
        answers={answers}
        busy={busy}
        kind="workflow-question"
        label={headline}
        line={
          statusLine ??
          [props.projectName, confirmation ? question.title : (question.detail ?? question.title)]
            .filter((part) => part !== undefined)
            .join(" · ")
        }
        lineIsStatus={statusLine !== undefined}
        mark={
          props.slotMark ?? (
            <ThreadIcon aria-hidden="true" className="pending-request__mark" size={16} />
          )
        }
        onOpenThread={() => access?.openRun(target)}
        title={headline}
      />
    );
  }

  const folded = props.onShowChoices !== undefined;
  const answering = confirmChoice && !folded;
  const line = (
    <WaitingLine
      answers={
        answering || access === undefined ? null : folded ? (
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
          <AskAnswer movesStep onClick={() => access.openRun(target)} tone="quiet">
            Open run
          </AskAnswer>
        )
      }
      headingId={headingId}
      line={answering ? undefined : question.title}
      lineId={questionId}
      now={props.now}
      {...(access === undefined ? {} : { onOpen: () => access.openRun(target) })}
      projectId={String(question.projectId)}
      projectName={props.projectName}
      since={question.requestedAt}
      state={confirmation ? ASK_PRESENTATION.approval : ASK_PRESENTATION["user-input"]}
      tags={
        confirmation ? <span className="oct-meta">{COMMAND_CONFIRMATION_LABEL}</span> : undefined
      }
      title={question.workflow}
      titleRef={titleButton}
    />
  );
  const detail =
    confirmation && question.detail !== undefined ? (
      <pre className="oct-row-detail pending-request__ask-detail">{question.detail}</pre>
    ) : null;
  if (answering) {
    return (
      <div
        aria-label={headline}
        className="pending-request"
        data-confirm-choice
        data-embedded="false"
        data-kind="workflow-question"
        onKeyDown={pickByNumber}
        role="group"
      >
        {line}
        <p className="oct-row-detail pending-request__text" title={question.title}>
          {question.title}
        </p>
        {detail ??
          (question.detail === undefined ? null : (
            <p className="oct-meta pending-request__why" title={question.detail}>
              {question.detail}
            </p>
          ))}
        <div className="pending-request__actions">
          {answered !== undefined
            ? null
            : offeredRowChoices.map((choice, index) => {
                const selectedChoice = selection?.value === choice.value;
                const ChoiceMark = selectedChoice ? Issue : Circle;
                return (
                  <OctantButton
                    aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
                    aria-pressed={selectedChoice}
                    className="pending-request__choice"
                    disabled={busy}
                    key={choice.value}
                    onClick={() => setSelected(choice.value)}
                    size="sm"
                    title={choice.label}
                    type="button"
                    variant={selectedChoice ? "secondary" : "ghost"}
                  >
                    <ChoiceMark aria-hidden="true" size={16} />
                    <OctantKbd decorative className="pending-request__number">
                      {index + 1}
                    </OctantKbd>
                    <span className="pending-request__choice-body">
                      <span className="pending-request__choice-line">
                        <span className="pending-request__choice-label">{choice.label}</span>
                      </span>
                    </span>
                  </OctantButton>
                );
              })}
          {answered !== undefined ? null : (
            <OctantButton
              className="pending-request__reply"
              disabled={busy || selection === undefined}
              onKeyDown={
                confirmation && selection?.value === "Run" ? preventPermissionEnter : undefined
              }
              onClick={() => {
                if (selection !== undefined) void answer(selection.value, selection.label);
              }}
              type="button"
            >
              Reply <ArrowUp aria-hidden="true" size={16} />
            </OctantButton>
          )}
          <span aria-hidden="true" className="pending-request__rule" />
          <OctantButton
            onClick={() => access?.openRun(target)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Open run
          </OctantButton>
        </div>
        {statusLine === undefined ? null : (
          <p className="oct-meta pending-request__notice" role="status">
            {statusLine}
          </p>
        )}
      </div>
    );
  }

  // Folded it is a line that offers to open; its choices name the group.
  const group = folded ? {} : ({ role: "group", "aria-label": headline } as const);
  return (
    <div className="pending-request" data-kind="workflow-question" {...group}>
      {line}
      {folded || question.detail === undefined
        ? null
        : (detail ?? <p className="oct-meta pending-request__why">{question.detail}</p>)}
      {statusLine === undefined ? null : (
        <p className="oct-meta pending-request__notice" role="status">
          {statusLine}
        </p>
      )}
    </div>
  );
}
