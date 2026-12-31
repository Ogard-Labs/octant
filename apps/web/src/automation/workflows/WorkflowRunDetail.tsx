import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import "../../styles/workflow-runs.css";
import type {
  ScriptedWorkflowRouteButton,
  ScriptedWorkflowRouteQuestion,
  ScriptedWorkflowRouteRunSummary,
  ScriptedWorkflowRouteStepSummary,
  ScriptedWorkflowRouteWait,
} from "@octant/contracts/scripted-workflow-routes";
import { ScriptedWorkflowCommandResult } from "@octant/contracts/scripted-workflows";
import { Schema } from "effect";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "../../markdown/Markdown";
import { onFirstPress, preventPermissionEnter } from "../../ui/base/AskAnswer";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantConfirmDialog } from "../../ui/base/OctantConfirmDialog";
import { StatusMark } from "../../ui/StatusMark";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { PageSection } from "../../surface/PageSection";
import { Age, StateCell } from "../../surface/SurfaceTableCells";
import { ChevronRight, Shield } from "../../ui/icons";
import { formatAutomationInstant } from "@octant/domain/automation-center-model";
import type { WorkflowCommandOutcome, WorkflowFoundRun, WorkflowStepLoad } from "./workflowLoads";
import {
  WORKFLOW_BUTTON_WORDS,
  WORKFLOW_PAUSE_WORDS,
  isRecord,
  workflowButtonEffect,
  workflowButtonAsks,
  workflowButtonLabel,
  workflowButtonNote,
  workflowOverlayWords,
  workflowPauseExplanation,
  workflowPauseMessage,
  workflowRefusalWords,
  workflowRunButtons,
  workflowRunDuration,
  workflowRunEndWords,
  workflowRunOverlay,
  workflowRunState,
  workflowSignalOpen,
  workflowStepDuration,
  workflowStepState,
} from "./workflowPresentation";
import {
  COMMAND_CONFIRMATION_LABEL,
  isWorkflowCommandConfirmation,
  workflowRunLabel,
  workflowRunOrigin,
  workflowSubjectLabel,
} from "./workflowRunLabel";
import { WorkflowSignalForm } from "./WorkflowSignalForm";

export interface WorkflowRunDetailProps {
  readonly answer: WorkflowFoundRun;
  readonly projectName?: string | undefined;
  readonly now: number;
  readonly threadsAwaitingPerson: ReadonlySet<string>;
  readonly steps: ReadonlyMap<number, WorkflowStepLoad>;
  readonly hasMoreSteps: boolean;
  readonly onExpandStep: (seq: number) => void;
  readonly onLoadMoreSteps: () => void;
  /** True from a Show more steps until the read it started settles. */
  readonly loadingMoreSteps?: boolean;
  /** Why the last Show more steps could not read further. */
  readonly loadMoreStepsFailure?: string | undefined;
  /** Says how many steps are left out as too large to show. */
  readonly stepsLeftOut?: string | undefined;
  readonly onButton: (button: ScriptedWorkflowRouteButton) => Promise<WorkflowCommandOutcome>;
  readonly onAnswer: (
    question: ScriptedWorkflowRouteQuestion,
    choice: string,
    reason?: string,
  ) => Promise<WorkflowCommandOutcome>;
  readonly onSignal: (
    wait: ScriptedWorkflowRouteWait,
    value: unknown,
  ) => Promise<WorkflowCommandOutcome>;
  readonly onOpenThread: (thread: {
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
    readonly title: string;
  }) => void;
  readonly onOpenLimits: () => void;
  /** Opens the setting that turns Workflows on. */
  readonly onOpenSwitch: () => void;
}

/** Where an agent step's turn stands before it runs; once it does, the step's own mark says so. */
const POSITION_WORDS: Readonly<Partial<Record<string, string>>> = {
  created: "Thread created, nothing sent",
  sent: "Sent",
};

const PULL_REQUEST_CONDITIONS = {
  merged: "a merge",
  closed: "closure",
  "checks-passed": "checks to pass",
  "checks-failed": "checks to fail",
  "checks-settled": "checks to settle",
  behind: "the branch to fall behind",
  conflict: "a merge conflict",
  review: "a new review",
  "workflow-approval": "a new workflow approval request",
  "merge-queue-removed": "removal from the merge queue",
} as const;

function PullRequestWait({ wait }: { readonly wait: ScriptedWorkflowRouteWait }) {
  const pin = wait.pullRequest;
  const until = wait.until;
  const condition =
    until === undefined || until === "done" || until === "turn-finished"
      ? "pull-request activity"
      : PULL_REQUEST_CONDITIONS[until];
  return (
    <p className="oct-meta">
      {wait.name}: waiting for {condition}
      {pin === undefined ? null : (
        <>
          {" on "}
          <a
            href={`https://${pin.host}/${pin.owner}/${pin.name}/pull/${pin.number}`}
            rel="noopener noreferrer"
            target="_blank"
          >
            {pin.owner}/{pin.name} #{pin.number}
          </a>
        </>
      )}
      .
    </p>
  );
}

function useCommandNotice() {
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const settle = (outcome: WorkflowCommandOutcome): void => {
    setNotice(
      outcome.status === "refused"
        ? workflowRefusalWords(outcome.reason, outcome.message)
        : outcome.status === "lost"
          ? "Your answer may not have arrived. Reload the run to see where it stands."
          : undefined,
    );
  };
  return { notice, settle };
}

export function WorkflowRunDetail(props: WorkflowRunDetailProps) {
  const { run } = props.answer;
  const { title, subject } = workflowRunLabel(run);
  const { state, note: stateNote } = workflowRunState(run, props.threadsAwaitingPerson);
  const duration = workflowRunDuration(run, props.now);
  const origin = workflowRunOrigin(run);
  const facts = [
    ...(title === run.workflow ? [] : [run.workflow]),
    ...(props.projectName === undefined ? [] : [props.projectName]),
    ...(origin === undefined ? [] : [origin]),
  ];
  const admits = workflowRunButtons(run);
  const [confirming, setConfirming] = useState<ScriptedWorkflowRouteButton | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const { notice, settle } = useCommandNotice();
  const pause = run.pause;
  const asks = props.answer.question !== undefined;
  // What the person can answer below also counts while Workflows is off.
  const answersBelow =
    asks || props.answer.waits.some((wait) => workflowSignalOpen(wait, props.now));
  const overlay = workflowOverlayWords(run, answersBelow);
  const { items: steps, next: moreSteps } = props.answer.steps;
  const ending = workflowRunEndWords(
    run,
    moreSteps === undefined &&
      props.stepsLeftOut === undefined &&
      steps.every((step) => step.outcome === "done"),
  );
  const failure = run.outcome === "failed" ? run.reason : undefined;
  // The block under the title says why the run stands still, so the state beside it does not.
  const explained = pause !== undefined || overlay !== undefined;
  const suspended = workflowRunOverlay(run) === "suspended";
  const notes = admits.flatMap((button) => {
    const note = workflowButtonNote(button, pause);
    return note === undefined ? [] : [{ button, note }];
  });
  // Stop run ends what the others go on with, so it stands last, quiet and
  // apart from them. The host lists the rest in the order its table gives.
  const answers = admits.filter((button) => button !== "cancel");
  const canStop = answers.length < admits.length;
  const onlyStop = canStop && answers.length === 0;
  // One button on the page is filled: a question's first choice or a signal's
  // Send, else the switch a suspended run needs first, else the first answer the
  // host lists. At a limit none is: the way to raise it is a link in its sentence.
  const settingFirst = suspended || (overlay === undefined && pause?.limit !== undefined);
  const primaryButton = asks || settingFirst ? undefined : answers[0];
  // A run that only goes on, or waits for its question below, has Stop run at
  // the head's end; alone under the facts it read as a line of text.
  const stopInHead = onlyStop && pause === undefined && !suspended;
  const orderedButtons: ReadonlyArray<ScriptedWorkflowRouteButton> =
    canStop && !stopInHead ? [...answers, "cancel"] : answers;

  const press = async (button: ScriptedWorkflowRouteButton): Promise<void> => {
    setConfirming(undefined);
    setPending(true);
    settle(await props.onButton(button));
    setPending(false);
  };

  return (
    <article aria-label={title} className="workflow-detail">
      <header className="workflow-detail__header">
        <div className="workflow-detail__title">
          <h2 className="oct-subject-title">{title}</h2>
          <StateCell note={explained ? undefined : stateNote} state={state} />
          {stopInHead ? (
            <OctantButton
              className="workflow-detail__head-stop"
              disabled={pending}
              onClick={() => setConfirming("cancel")}
              size="sm"
              type="button"
              variant="secondary"
            >
              {workflowButtonLabel("cancel", pause)}
            </OctantButton>
          ) : null}
        </div>
        <p className="oct-meta workflow-detail__facts">
          {facts.map((fact) => `${fact} · `).join("")}
          {subject === undefined ? null : (
            <>
              <a href={subject} rel="noopener noreferrer" target="_blank">
                {workflowSubjectLabel(subject)}
              </a>
              {" · "}
            </>
          )}
          Started <Age at={run.startedAt} now={props.now} />
          {duration === undefined
            ? null
            : run.status === "ended"
              ? ` · Took ${duration}`
              : ` · ${duration} so far`}
        </p>
      </header>

      {props.answer.question === undefined ? null : (
        <WorkflowQuestionForm
          key={`${props.answer.question.requestId}:${props.answer.question.attempt}`}
          onAnswer={props.onAnswer}
          question={props.answer.question}
        />
      )}

      {overlay === undefined ? null : (
        <section aria-label={overlay.heading} className="workflow-detail__pause">
          <h3>{overlay.heading}</h3>
          {overlay.cause === undefined ? null : <p>{overlay.cause}</p>}
          {overlay.message === undefined ? null : <p className="oct-meta">{overlay.message}</p>}
          {overlay.explanation === undefined ? null : <p>{overlay.explanation}</p>}
        </section>
      )}
      {pause === undefined || overlay !== undefined ? null : (
        <WorkflowPause onlyStop={onlyStop} onOpenLimits={props.onOpenLimits} pause={pause} />
      )}
      {ending === undefined ? null : (
        <section aria-label={ending.heading} className="workflow-detail__pause">
          <h3>{ending.heading}</h3>
          <p>{ending.reason}</p>
          {ending.next === undefined ? null : <p className="oct-meta">{ending.next}</p>}
        </section>
      )}

      {orderedButtons.length === 0 && !suspended && notice === undefined ? null : (
        <div className="workflow-detail__answers">
          {orderedButtons.length === 0 && !suspended ? null : (
            <div aria-label="Run actions" className="workflow-detail__buttons" role="group">
              {suspended ? (
                <OctantButton
                  onClick={props.onOpenSwitch}
                  type="button"
                  variant={answersBelow ? "secondary" : "default"}
                >
                  Open Settings
                </OctantButton>
              ) : null}
              {orderedButtons.map((button) => (
                <OctantButton
                  className={button === "cancel" ? "workflow-detail__stop" : undefined}
                  disabled={pending}
                  key={button}
                  onClick={() => {
                    if (workflowButtonAsks(button, pause)) setConfirming(button);
                    else void press(button);
                  }}
                  type="button"
                  variant={
                    button === "cancel"
                      ? "ghost"
                      : button === primaryButton
                        ? "default"
                        : "secondary"
                  }
                >
                  {workflowButtonLabel(button, pause)}
                </OctantButton>
              ))}
            </div>
          )}
          {notes.length === 0 ? null : (
            <ul className="workflow-detail__effects oct-meta">
              {notes.map(({ button, note }) => (
                <li key={button}>{note}</li>
              ))}
            </ul>
          )}
          {notice === undefined ? null : <OctantAlert tone="warning">{notice}</OctantAlert>}
        </div>
      )}

      {confirming === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel={WORKFLOW_BUTTON_WORDS[confirming].label}
          destructive={confirming === "cancel"}
          onCancel={() => setConfirming(undefined)}
          onConfirm={() => void press(confirming)}
          title={`${WORKFLOW_BUTTON_WORDS[confirming].label}?`}
        >
          {workflowButtonEffect(confirming, pause)}
        </OctantConfirmDialog>
      )}

      {props.answer.waits.map((wait) =>
        wait.kind === "signal" ? (
          <WorkflowSignalForm
            key={wait.waitId}
            now={props.now}
            onSend={(value) => props.onSignal(wait, value)}
            wait={wait}
          />
        ) : wait.kind === "pull-request" ? (
          <PullRequestWait key={wait.waitId} wait={wait} />
        ) : (
          <p className="oct-meta" key={wait.waitId}>
            {wait.name}: waiting for{" "}
            {wait.until === "done" ? "a thread to settle" : "a thread's turn to finish"}
            {wait.thread === undefined ? "" : ` (${wait.thread})`}.
          </p>
        ),
      )}

      <WorkflowStepList key={run.runId} {...props} />

      {props.answer.log.length === 0 ? null : (
        <WorkflowConsole failure={failure} log={props.answer.log} />
      )}

      <OctantCollapsible className="workflow-detail__details" summary="Details">
        <dl>
          <div>
            <dt>Run</dt>
            <dd>{run.runId}</dd>
          </div>
          <div>
            <dt>Workflow revision</dt>
            <dd>{run.revisionId}</dd>
          </div>
          {run.agentTurns === undefined ? null : (
            <div>
              <dt>Agent turns</dt>
              <dd>{String(run.agentTurns)}</dd>
            </div>
          )}
          {run.reason === undefined ? null : (
            <div>
              <dt>Reason</dt>
              <dd>{run.reason}</dd>
            </div>
          )}
        </dl>
        {props.answer.log.length === 0 ? (
          <WorkflowConsole failure={failure} log={props.answer.log} />
        ) : null}
      </OctantCollapsible>
    </article>
  );
}

/** Why the run is paused, once: the heading it falls under, exactly what happened, and what the host adds. */
function WorkflowPause(props: {
  readonly pause: NonNullable<ScriptedWorkflowRouteRunSummary["pause"]>;
  /** The host admits nothing but Stop run. */
  readonly onlyStop: boolean;
  readonly onOpenLimits: () => void;
}) {
  const { pause } = props;
  const words = WORKFLOW_PAUSE_WORDS[pause.reason];
  const message = workflowPauseMessage(pause);
  return (
    <section aria-label={words.heading} className="workflow-detail__pause">
      <h3>{words.heading}</h3>
      <p>
        {workflowPauseExplanation(pause, props.onlyStop)}
        {pause.limit === undefined || props.onlyStop ? null : (
          <>
            {" "}
            <OctantButton
              className="workflow-detail__link"
              onClick={props.onOpenLimits}
              type="button"
              variant="link"
            >
              Open Limits in Settings
            </OctantButton>
          </>
        )}
      </p>
      {message === undefined ? null : <p className="oct-meta">{message}</p>}
      {pause.scheduledAt === undefined ? null : (
        <p>Continues at {formatAutomationInstant(pause.scheduledAt)}.</p>
      )}
    </section>
  );
}

function WorkflowConsole({
  failure,
  log,
}: {
  /** The error a failed run ended on, which follows whatever it printed. */
  readonly failure: string | undefined;
  readonly log: ReadonlyArray<string>;
}) {
  return (
    <PageSection label="Console" level={3}>
      {log.length === 0 ? (
        <p className="oct-meta">Nothing printed since Octant last started.</p>
      ) : (
        <>
          <p className="oct-meta">The lines this workflow printed since Octant last started.</p>
          <pre className="workflow-detail__log-lines">{log.join("\n")}</pre>
        </>
      )}
      {failure === undefined ? null : (
        <>
          <p className="oct-meta">The run ended on this error:</p>
          <pre className="workflow-detail__log-lines">{failure}</pre>
        </>
      )}
    </PageSection>
  );
}

function WorkflowStepList(props: WorkflowRunDetailProps) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const asked = useRef(new Map<number, ScriptedWorkflowRouteStepSummary>());
  // An expanded command can finish or retry while the run is polling. A
  // repeated read of the same summary needs no new full record.
  useEffect(() => {
    for (const step of props.answer.steps.items) {
      if (!open.has(step.seq)) continue;
      const previous = asked.current.get(step.seq);
      if (previous?.attempts === step.attempts && previous.outcome === step.outcome) continue;
      asked.current.set(step.seq, step);
      props.onExpandStep(step.seq);
    }
  }, [open, props.answer.steps.items, props.onExpandStep]);
  const toggle = (seq: number): void => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  };
  return (
    <PageSection label="Steps" level={3}>
      {props.answer.run.status === "ended" && props.answer.run.steps === 0 ? (
        <p className="oct-meta">The run ended before its first step.</p>
      ) : null}
      <ol className="workflow-steps">
        {props.answer.steps.items.map((step) => {
          const duration = workflowStepDuration(step, props.answer.run, props.now);
          const thread = step.agent?.thread;
          const state = workflowStepState(step, props.answer.run, props.threadsAwaitingPerson);
          const position =
            step.outcome === undefined ? POSITION_WORDS[step.agent?.position ?? ""] : undefined;
          // Every row is a step; only another kind is worth a word.
          const facts = [
            ...(position === undefined ? [] : [position]),
            ...(step.kind === "step" ? [] : [step.kind]),
            ...(step.attempts > 1 ? [`attempt ${String(step.attempts)}`] : []),
          ];
          const expanded = open.has(step.seq);
          const load = props.steps.get(step.seq);
          return (
            <li className="workflow-steps__item" key={step.seq}>
              <div className="workflow-steps__line">
                <StatusMark state={state} />
                <span className="workflow-steps__text">
                  <span className="oct-row-label surface-table__label">{step.name}</span>
                  {facts.length === 0 ? null : <span className="oct-meta">{facts.join(", ")}</span>}
                </span>
                {position === undefined ? (
                  <span className="workflow-steps__state">{state.label}</span>
                ) : null}
                {thread === undefined ? null : (
                  <OctantButton
                    onClick={() =>
                      props.onOpenThread({
                        mode: thread.mode,
                        threadId: thread.threadId,
                        title: step.name,
                      })
                    }
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Open thread
                  </OctantButton>
                )}
                <span className="surface-table__figure workflow-steps__duration">
                  {duration ?? ""}
                </span>
                <OctantButton
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} details for ${step.name}`}
                  className="workflow-steps__toggle"
                  onClick={() => toggle(step.seq)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <ChevronRight aria-hidden="true" size={16} />
                </OctantButton>
              </div>
              {step.cleanupUncertain ? <CommandCleanupWarning /> : null}
              {expanded ? <StepRecord load={load} summary={step} /> : null}
            </li>
          );
        })}
      </ol>
      {props.stepsLeftOut === undefined ? null : <OctantAlert>{props.stepsLeftOut}</OctantAlert>}
      {props.loadMoreStepsFailure === undefined ? null : (
        <OctantAlert tone="warning">{props.loadMoreStepsFailure}</OctantAlert>
      )}
      {props.hasMoreSteps ? (
        <OctantButton
          className="workflow-list__more"
          disabled={props.loadingMoreSteps === true}
          onClick={props.onLoadMoreSteps}
          type="button"
          variant="secondary"
        >
          {props.loadingMoreSteps === true ? "Loading more…" : "Show more steps"}
        </OctantButton>
      ) : null}
    </PageSection>
  );
}

const isCommandResult = Schema.is(ScriptedWorkflowCommandResult);
const COMMAND_TERMINATION = {
  exited: "Exited",
  "timed-out": "Timed out",
  cancelled: "Cancelled",
} as const;

function CommandCleanupWarning() {
  return (
    <OctantAlert layout="row" tone="warning">
      The command's processes may not all have stopped.
    </OctantAlert>
  );
}

/** The request can contain input from outside the Project. Only the key
 * and the final result belong on screen, never the raw environment. */
function CommandRecord(props: {
  readonly record: Readonly<Record<string, unknown>> | undefined;
  readonly summary: ScriptedWorkflowRouteStepSummary;
}) {
  const { record, summary } = props;
  const request = record?.request;
  const key = isRecord(request) && typeof request.key === "string" ? request.key : undefined;
  const attempt: unknown = Array.isArray(record?.attempts) ? record.attempts.at(-1) : undefined;
  const settled = isRecord(attempt) ? attempt.settled : undefined;
  const payload = isRecord(settled) && isRecord(settled.payload) ? settled.payload : undefined;
  const value = payload?.value;
  const result = isCommandResult(value) ? value : undefined;
  const reason = typeof payload?.reason === "string" ? payload.reason : undefined;
  return (
    <div className="workflow-steps__command">
      {key === undefined ? null : <span className="oct-row-label">Command · {key}</span>}
      {reason === undefined ? null : <span className="oct-meta">{reason}</span>}
      {!summary.cleanupUncertain && result?.cleanupUncertain === true ? (
        <CommandCleanupWarning />
      ) : null}
      {result !== undefined ? (
        <>
          <span className="oct-meta">
            {[
              COMMAND_TERMINATION[result.termination],
              result.exitCode === null ? "No exit code" : `Exit code ${String(result.exitCode)}`,
              `${result.durationMs.toLocaleString("en-US")} ms`,
            ].join(" · ")}
          </span>
          {result.truncated === true ? (
            <span className="oct-meta">Earlier output was truncated.</span>
          ) : null}
          {result.output === "" ? (
            <span className="oct-meta">No output.</span>
          ) : (
            <pre aria-label="Command output" className="workflow-detail__log-lines">
              {result.output}
            </pre>
          )}
        </>
      ) : reason === undefined ? (
        <span className="oct-meta">
          {summary.outcome === undefined ? "No result yet." : "No command result was recorded."}
        </span>
      ) : null}
    </div>
  );
}

function StepRecord(props: {
  readonly load: WorkflowStepLoad | undefined;
  readonly summary: ScriptedWorkflowRouteStepSummary;
}) {
  const load = props.load;
  if (load === undefined || load.status === "loading") return <p className="oct-meta">Loading…</p>;
  if (load.status === "failed") return <OctantAlert tone="danger">{load.message}</OctantAlert>;
  if (load.status === "too-large") {
    return (
      <p className="oct-meta">
        This step's record is {load.bytes.toLocaleString("en-US")} bytes, too large to show here.
      </p>
    );
  }
  const record = isRecord(load.step) ? load.step : undefined;
  if (props.summary.kind === "command" || record?.kind === "command") {
    return <CommandRecord record={record} summary={props.summary} />;
  }
  const reply = record?.["reply"];
  return (
    <div className="workflow-steps__record">
      {typeof reply === "string" ? (
        <>
          <p className="oct-meta">Reply</p>
          <pre className="workflow-detail__log-lines">{reply}</pre>
        </>
      ) : null}
      <pre className="workflow-detail__log-lines">{JSON.stringify(load.step, null, 2)}</pre>
    </div>
  );
}

/** Which of the choices the field is for: a button that waits for it says so nowhere else. */
function reasonLabel(choices: ReadonlyArray<string>): string {
  const quoted = choices.map((choice) => `“${choice}”`);
  const last = quoted.at(-1) ?? "";
  return `Reason, needed for ${
    quoted.length < 2 ? last : `${quoted.slice(0, -1).join(", ")} and ${last}`
  }`;
}

function WorkflowQuestionForm(props: {
  readonly question: ScriptedWorkflowRouteQuestion;
  readonly onAnswer: WorkflowRunDetailProps["onAnswer"];
}) {
  const { question } = props;
  const confirmation = isWorkflowCommandConfirmation(question.requestId);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [lost, setLost] = useState<
    { readonly choice: string; readonly reason?: string } | undefined
  >(undefined);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const askingReason = question.choices.filter((choice) => choice.requireReason === true);
  const reasonId = `workflow-reason-${question.requestId}`;

  const answer = async (choice: string, why: string | undefined): Promise<void> => {
    setSending(true);
    setRefusal(undefined);
    const outcome = await props.onAnswer(question, choice, why);
    setSending(false);
    if (outcome.status === "lost")
      setLost({ choice, ...(why === undefined ? {} : { reason: why }) });
    else {
      setLost(undefined);
      if (outcome.status === "refused") {
        setRefusal(workflowRefusalWords(outcome.reason, outcome.message));
      }
    }
  };

  return (
    <section
      aria-label={confirmation ? COMMAND_CONFIRMATION_LABEL : "Question"}
      className="workflow-question"
    >
      {confirmation ? (
        <span className="oct-section-label workflow-question__origin">
          <Shield aria-hidden="true" size={16} />
          {COMMAND_CONFIRMATION_LABEL}
        </span>
      ) : null}
      <h3 className="workflow-question__title">{question.title}</h3>
      {question.detail === undefined ? null : confirmation ? (
        <pre className="workflow-detail__log-lines">{question.detail}</pre>
      ) : (
        <Markdown body={question.detail} skipHtml />
      )}
      {question.links === undefined || question.links.length === 0 ? null : (
        <ul className="workflow-question__links">
          {question.links
            .filter((link) => /^https?:\/\//i.test(link.url))
            .map((link) => (
              <li key={link.url}>
                <a href={link.url} rel="noopener noreferrer" target="_blank">
                  {link.label === "" ? link.url : link.label}
                </a>
              </li>
            ))}
        </ul>
      )}
      {askingReason.length > 0 ? (
        <>
          <label className="oct-meta" htmlFor={reasonId} id={`${reasonId}-label`}>
            {reasonLabel(askingReason.map((choice) => choice.label ?? choice.value))}
          </label>
          <OctantTextarea
            id={reasonId}
            onChange={(event) => setReason(event.currentTarget.value)}
            rows={2}
            value={reason}
          />
        </>
      ) : null}
      <div className="workflow-question__choices">
        {question.choices.map((choice, index) => {
          const needsReason = choice.requireReason === true;
          return (
            <OctantButton
              // The field's name says why the button waits, heard with the button too.
              aria-describedby={needsReason ? `${reasonId}-label` : undefined}
              disabled={
                sending ||
                (confirmation && lost !== undefined) ||
                (needsReason && reason.trim() === "")
              }
              key={choice.value}
              onClick={onFirstPress(
                () => void answer(choice.value, needsReason ? reason.trim() : undefined),
              )}
              onKeyDown={
                confirmation && choice.value === "Run" ? preventPermissionEnter : undefined
              }
              title={choice.description}
              type="button"
              variant={index === 0 ? "ask" : "secondary"}
            >
              {choice.label ?? choice.value}
            </OctantButton>
          );
        })}
      </div>
      {lost === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          Your answer may not have arrived.{" "}
          <OctantButton
            disabled={sending}
            onClick={() => void answer(lost.choice, lost.reason)}
            onKeyDown={confirmation && lost.choice === "Run" ? preventPermissionEnter : undefined}
            type="button"
            variant="link"
          >
            Send again
          </OctantButton>
        </OctantAlert>
      )}
      {refusal === undefined ? null : <OctantAlert tone="warning">{refusal}</OctantAlert>}
    </section>
  );
}
