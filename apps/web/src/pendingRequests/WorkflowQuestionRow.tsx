import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import { useEffect, useRef, useState } from "react";
import { useWorkflowRunsAccess } from "../automation/workflows/workflowRunsAccess";
import { elapsedLabel } from "../lib/relativeTime";
import { modeIcons } from "../shell/ModeSwitcher";
import { OctantButton } from "../ui/base/OctantButton";
import { CirclePause } from "../ui/icons";
import { PendingRequestSlot, SLOT_CHOICE_LENGTH, type SlotAnswer } from "./PendingRequestSlot";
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
  /** Drawn in one 48px slot of a Home tile, with at most two choices. */
  readonly presentation?: "slot";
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
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const headline = workflowQuestionHeadline(question);
  const choices = workflowQuestionChoices(question);
  const rowChoices = choices.filter((choice) => !choice.requireReason);
  const offeredChoices =
    lostChoice === undefined ? choices : choices.filter((choice) => choice.value === lostChoice);
  const offeredRowChoices = offeredChoices.filter((choice) => !choice.requireReason);
  const ModeIcon = modeIcons[question.mode];
  const target = { runId: String(question.runId), projectId: String(question.projectId) };

  async function answer(choice: string, label: string) {
    if (busy || access === undefined) return;
    const key = `${String(question.runId)}:${question.requestId}:${String(question.attempt)}`;
    const commandId = commandIds.current.get(key) ?? globalThis.crypto.randomUUID();
    commandIds.current.set(key, commandId);
    setBusy(true);
    setNotice(undefined);
    const result = await access.answerQuestion(question, { choice, commandId });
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

  const statusLine = notice ?? (answered === undefined ? undefined : `Answered here: ${answered}`);

  if (props.presentation === "slot") {
    const fits =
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
          [props.projectName, question.detail ?? question.title]
            .filter((part) => part !== undefined)
            .join(" · ")
        }
        lineIsStatus={statusLine !== undefined}
        mark={<ModeIcon aria-hidden="true" className="pending-request__mark" size={16} />}
        onOpenThread={() => access?.openRun(target)}
        title={headline}
      />
    );
  }

  return (
    <div
      aria-label={headline}
      className="pending-request"
      data-embedded="false"
      data-kind="workflow-question"
      role="group"
    >
      <div className="pending-request__head">
        <ModeIcon aria-hidden="true" className="pending-request__mark" size={16} />
        <OctantButton
          className="oct-row-label pending-request__title window-no-drag"
          disabled={access === undefined}
          onClick={() => access?.openRun(target)}
          title={headline}
          type="button"
          variant="bare"
        >
          {headline}
        </OctantButton>
        <span className="oct-meta pending-request__wait">
          <CirclePause aria-hidden="true" size={12} />
          {`Waiting ${elapsedLabel(question.requestedAt, props.now)}`}
        </span>
      </div>
      {props.projectName === undefined ? null : (
        <span className="oct-meta pending-request__project">{props.projectName}</span>
      )}
      {question.detail === undefined ? null : (
        <p className="oct-row-detail pending-request__text" title={question.detail}>
          {question.detail}
        </p>
      )}
      {access === undefined ? null : (
        <div className="pending-request__actions">
          {answered !== undefined
            ? null
            : offeredRowChoices.map((choice) => (
                <OctantButton
                  disabled={busy}
                  key={choice.value}
                  onClick={() => void answer(choice.value, choice.label)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {choice.label}
                </OctantButton>
              ))}
          <OctantButton
            onClick={() => access.openRun(target)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Open run
          </OctantButton>
        </div>
      )}
      {statusLine === undefined ? null : (
        <p className="oct-meta pending-request__notice" role="status">
          {statusLine}
        </p>
      )}
    </div>
  );
}
