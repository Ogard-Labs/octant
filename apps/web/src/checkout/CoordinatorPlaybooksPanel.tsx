import {
  createPlaybookClient,
  PlaybookClientFailure,
  type PlaybookClient,
} from "@octant/client-runtime/playbook-client";
import { decodeThreadId } from "@octant/contracts";
import { playbookStepAttemptsAllowed } from "@octant/domain/playbook-policy";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import type {
  Playbook,
  PlaybookPersonCommand,
  PlaybookRun,
  PlaybookRunStepState,
  PlaybooksView,
} from "@octant/contracts/playbook";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog, type ConfirmQuestion } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { StateWord } from "../ui/StatusMark";
import "./coordinator-playbooks.css";
import { absoluteTimeFormatter } from "../lib/relativeTime";

/** How often a visible panel reads the runs again, so a step that changes shows. */
const REFRESH_MS = 5_000;

const STEP_STATE_WORDS: Readonly<Record<PlaybookRunStepState["status"], string>> = {
  pending: "Not started",
  running: THREAD_STATUS_PRESENTATION.working.label,
  "waiting-for-person": NEEDS_YOU_PRESENTATION.label,
  done: "Finished",
  unanswered: "Unanswered",
  failed: THREAD_STATUS_PRESENTATION.failed.label,
};

/** The mark of a step that has begun; one that has not is a word alone. */
const STEP_STATE_MARKS: Readonly<
  Partial<Record<PlaybookRunStepState["status"], Pick<StatusPresentation, "glyph" | "tone">>>
> = {
  running: THREAD_STATUS_PRESENTATION.working,
  "waiting-for-person": NEEDS_YOU_PRESENTATION,
  done: THREAD_STATUS_PRESENTATION.unread,
  failed: THREAD_STATUS_PRESENTATION.failed,
};

const RESULT_SOURCE_WORDS: Readonly<
  Record<NonNullable<PlaybookRunStepState["resultSource"]>, string>
> = {
  helper: "result from an agent",
  coordinator: "result from the coordinator",
  person: "answered by you",
  agent: "answered by an agent",
};

export interface CoordinatorPlaybooksPanelProps {
  readonly coordinatorThreadId: string;
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly onClose: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  /** Stands in for this host's playbook client. */
  readonly client?: Pick<PlaybookClient, "read" | "execute">;
}

/**
 * A coordinator's playbooks: each live run's steps with their state and where
 * a result came from, the question a waiting step puts to the person, and the
 * Project's saved playbooks. The host decides what the person may do; a
 * refusal shows its reason.
 */
export default function CoordinatorPlaybooksPanel(props: CoordinatorPlaybooksPanelProps) {
  const titleId = useId();
  const { coordinatorThreadId, serverUrl, windowCapability } = props;
  const hostClient = useMemo(
    () =>
      props.client ??
      createPlaybookClient({ baseUrl: serverUrl, fetch: globalThis.fetch, windowCapability }),
    [props.client, serverUrl, windowCapability],
  );
  const [view, setView] = useState<PlaybooksView>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Asking>();

  // A command supersedes any pending poll. Keep its controls busy until the
  // host answers the follow-up read, and never publish the superseded answer.
  const pending = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(
    async (command?: PlaybookPersonCommand) => {
      if (command === undefined && pending.current !== undefined) return;
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      try {
        if (command !== undefined) {
          setBusy(true);
          const result = await hostClient.execute(command);
          if (request.signal.aborted) return;
          if (result.status !== "ok") {
            setBusy(false);
            setMessage(result.message);
            return;
          }
        }
        if (!documentIsVisible()) return;
        const next = await hostClient.read(coordinatorThreadId, request.signal);
        if (request.signal.aborted) return;
        setView(next);
        // A successful command can finish while hidden. Only a fresh answer
        // can make those controls safe to use again.
        setBusy(false);
        setMessage(undefined);
      } catch (error) {
        if (request.signal.aborted) return;
        setMessage(
          error instanceof PlaybookClientFailure ? error.message : "Playbooks are unavailable.",
        );
      } finally {
        if (pending.current === request) pending.current = undefined;
      }
    },
    [hostClient, coordinatorThreadId],
  );

  useEffect(() => {
    setView(undefined);
    setMessage(undefined);
    setBusy(false);
    const stop = scheduleVisibleInterval(() => void refresh(), REFRESH_MS, {
      runImmediately: true,
    });
    return () => {
      stop();
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [refresh]);

  const act = (command: PlaybookPersonCommand) => refresh(command);

  const liveRuns = view?.runs.filter((run) => run.settled === undefined) ?? [];
  return (
    <>
      <OctantDialog
        className="coordinator-playbooks"
        label="Playbooks"
        labelledBy={titleId}
        onClose={props.onClose}
        open
        {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
      >
        <OctantDialogHeader onClose={props.onClose} title="Playbooks" titleId={titleId} />
        {message === undefined ? null : (
          <p className="coordinator-playbooks__message" role="status">
            {message}
          </p>
        )}
        {view === undefined ? null : (
          <>
            <section aria-label="Runs" className="coordinator-playbooks__section">
              <h3 className="coordinator-playbooks__heading">Runs</h3>
              {liveRuns.map((run) =>
                run.stepStates.map((state) => {
                  const step = run.steps[state.step - 1];
                  if (state.status !== "waiting-for-person" || step?.question === undefined)
                    return null;
                  const questionId = `${titleId}-${run.playbookRunId}-${state.step}`;
                  return (
                    <OctantButton
                      aria-controls={questionId}
                      className="coordinator-playbooks__review"
                      key={questionId}
                      onClick={(event) =>
                        event.currentTarget.ownerDocument.getElementById(questionId)?.focus()
                      }
                      variant="link"
                      type="button"
                    >
                      {liveRuns.length > 1 ? `${run.name} · ` : ""}Review “{step.title}”
                    </OctantButton>
                  );
                }),
              )}
              {liveRuns.length === 0 ? (
                <p className="coordinator-playbooks__empty">No playbook is running.</p>
              ) : (
                liveRuns.map((run) => (
                  <RunCard
                    busy={busy}
                    idPrefix={titleId}
                    key={run.playbookRunId}
                    onAct={(command) => void act(command)}
                    onStop={() =>
                      setAsking({
                        title: `Stop ${run.name}?`,
                        cost: "The run ends here and none of its later steps start. Results it already has stay.",
                        confirmLabel: "Stop run",
                        command: {
                          kind: "stop-playbook-run",
                          threadId: run.threadId,
                          playbookRunId: run.playbookRunId,
                        },
                      })
                    }
                    run={run}
                  />
                ))
              )}
            </section>
            <section aria-label="Saved playbooks" className="coordinator-playbooks__section">
              <h3 className="coordinator-playbooks__heading">Saved playbooks</h3>
              {view.playbooks.length === 0 ? (
                <p className="coordinator-playbooks__empty">
                  This Project has no playbooks. Ask the coordinator to save a plan as one.
                </p>
              ) : (
                <ul className="coordinator-playbooks__list">
                  {view.playbooks.map((playbook) => (
                    <SavedPlaybookRow
                      busy={busy}
                      key={playbook.id}
                      onDelete={() =>
                        setAsking({
                          title: `Delete ${playbook.name}?`,
                          cost: "This Project loses the playbook. To use it again, ask the coordinator to save it again.",
                          confirmLabel: "Delete playbook",
                          command: {
                            kind: "delete-playbook",
                            // The pane names its own coordinator thread.
                            threadId: decodeThreadId(coordinatorThreadId),
                            name: playbook.name,
                          },
                        })
                      }
                      playbook={playbook}
                    />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </OctantDialog>
      <OctantDialogPresence>
        {asking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={asking.confirmLabel}
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              setAsking(undefined);
              void act(asking.command);
            }}
            title={asking.title}
          >
            {asking.cost}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}

/** An act that cannot be taken back, held until the person answers. */
interface Asking {
  readonly title: ConfirmQuestion;
  readonly cost: string;
  readonly confirmLabel: string;
  readonly command: PlaybookPersonCommand;
}

function RunCard(props: {
  readonly idPrefix: string;
  readonly run: PlaybookRun;
  readonly busy: boolean;
  readonly onAct: (command: PlaybookPersonCommand) => void;
  readonly onStop: () => void;
}) {
  const { run } = props;
  return (
    <article aria-label={run.name} className="coordinator-playbooks__run">
      <div className="coordinator-playbooks__run-head">
        <h4 className="coordinator-playbooks__run-name">{run.name}</h4>
        <OctantButton
          aria-haspopup="dialog"
          disabled={props.busy}
          onClick={props.onStop}
          size="sm"
          type="button"
          variant="ghost"
        >
          Stop run…
        </OctantButton>
      </div>
      <ol className="coordinator-playbooks__steps">
        {run.steps.map((step, index) => {
          const state = run.stepStates.find((candidate) => candidate.step === index + 1);
          const status = state?.status ?? "pending";
          const mark = STEP_STATE_MARKS[status];
          return (
            <li className="coordinator-playbooks__step" data-status={status} key={index}>
              <span className="coordinator-playbooks__step-title">{step.title}</span>
              <span className="coordinator-playbooks__step-state">
                {mark === undefined ? (
                  stepStateText(state)
                ) : (
                  <StateWord state={{ ...mark, label: stepStateText(state) }} />
                )}
              </span>
              {status === "failed" &&
              state !== undefined &&
              state.attempt >= playbookStepAttemptsAllowed(step, state) ? (
                <OctantButton
                  aria-label={`Retry step: ${step.title}`}
                  className="coordinator-playbooks__retry"
                  disabled={props.busy}
                  onClick={() =>
                    props.onAct({
                      kind: "retry-step",
                      threadId: run.threadId,
                      playbookRunId: run.playbookRunId,
                      step: index + 1,
                    })
                  }
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Retry step
                </OctantButton>
              ) : null}
              {status === "waiting-for-person" && step.question !== undefined ? (
                <WaitingQuestion
                  id={`${props.idPrefix}-${run.playbookRunId}-${index + 1}`}
                  busy={props.busy}
                  choices={step.question.choices}
                  deadline={state?.deadline}
                  instructions={step.instructions}
                  onAnswer={(choice, reason) =>
                    props.onAct({
                      kind: "answer-step",
                      threadId: run.threadId,
                      playbookRunId: run.playbookRunId,
                      step: index + 1,
                      choice,
                      ...(reason === "" ? {} : { reason }),
                    })
                  }
                  onWithdraw={() =>
                    props.onAct({
                      kind: "withdraw-step",
                      threadId: run.threadId,
                      playbookRunId: run.playbookRunId,
                      step: index + 1,
                    })
                  }
                  reasonAllowed={step.question.reasonAllowed !== false}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
    </article>
  );
}

function stepStateText(state: PlaybookRunStepState | undefined): string {
  if (state === undefined) return STEP_STATE_WORDS.pending;
  const words = STEP_STATE_WORDS[state.status];
  if (state.status === "unanswered" && state.unanswered !== undefined) {
    return `${words}: ${state.unanswered === "timed-out" ? "timed out" : "withdrawn"}`;
  }
  if (state.status === "failed" && state.failure?.reason === "timed-out") {
    return `${words}: timed out`;
  }
  if (state.status === "done" && state.resultSource !== undefined) {
    return `${words}, ${RESULT_SOURCE_WORDS[state.resultSource]}`;
  }
  return words;
}

function WaitingQuestion(props: {
  readonly id: string;
  readonly instructions: string;
  readonly choices: ReadonlyArray<string>;
  readonly reasonAllowed: boolean;
  readonly deadline: string | undefined;
  readonly busy: boolean;
  readonly onAnswer: (choice: string, reason: string) => void;
  readonly onWithdraw: () => void;
}) {
  const [reason, setReason] = useState("");
  const reasonId = useId();
  return (
    <div className="coordinator-playbooks__question">
      <p className="coordinator-playbooks__question-text" id={props.id} tabIndex={-1}>
        {props.instructions}
      </p>
      {props.deadline === undefined ? null : (
        <p className="coordinator-playbooks__deadline">
          Recorded unanswered at {absoluteTimeFormatter.format(props.deadline)}
        </p>
      )}
      {props.reasonAllowed ? (
        <label className="coordinator-playbooks__reason" htmlFor={reasonId}>
          Reason (optional)
          <OctantTextarea
            id={reasonId}
            maxLength={1_000}
            onChange={(event) => setReason(event.currentTarget.value)}
            rows={2}
            value={reason}
          />
        </label>
      ) : null}
      <div className="coordinator-playbooks__answer">
        <div aria-labelledby={props.id} className="coordinator-playbooks__choices" role="group">
          {props.choices.map((choice) => (
            <OctantButton
              disabled={props.busy}
              key={choice}
              onClick={() => props.onAnswer(choice, reason.trim())}
              size="sm"
              type="button"
              variant="secondary"
            >
              {choice}
            </OctantButton>
          ))}
        </div>
        {/* It ends the question without an answer, so it is not one of them. */}
        <OctantButton
          disabled={props.busy}
          onClick={props.onWithdraw}
          size="sm"
          type="button"
          variant="ghost"
        >
          Withdraw
        </OctantButton>
      </div>
    </div>
  );
}

function SavedPlaybookRow(props: {
  readonly playbook: Playbook;
  readonly busy: boolean;
  readonly onDelete: () => void;
}) {
  const { playbook } = props;
  const steps = playbook.steps.length;
  return (
    <li className="coordinator-playbooks__saved">
      <span className="coordinator-playbooks__saved-name">{playbook.name}</span>
      <span className="coordinator-playbooks__saved-meta">
        {steps === 1 ? "1 step" : `${String(steps)} steps`}
      </span>
      <OctantButton
        aria-haspopup="dialog"
        aria-label={`Delete ${playbook.name}`}
        disabled={props.busy}
        onClick={props.onDelete}
        size="sm"
        type="button"
        variant="ghost"
      >
        Delete…
      </OctantButton>
    </li>
  );
}
