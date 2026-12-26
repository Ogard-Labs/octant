import type {
  OctantMode,
  CodeProjectPullRequestForgeTarget,
  ThreadWakeup,
} from "@octant/contracts";
import type { CodeThreadPullRequestWait } from "@octant/contracts/code-project-pull-request-switches";
import type { ThreadLiveTaskWait, ThreadWorkingSubagentWait } from "@octant/contracts/thread-waits";
import { useId, useRef, useState, type RefObject } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { observedChildSelectionId } from "../agents/ObservedChildActivity";
import {
  firstLineText,
  isMergeWatch,
  waitDetail,
  waitKey,
  waitLabel,
  wakeupLabel,
} from "./threadWaitCopy";
import "./thread-background-work.css";

/** Everything an idle thread still has going, each with its state and controls. */
export function ThreadBackgroundWorkDetails(props: {
  readonly tasks: ReadonlyArray<ThreadLiveTaskWait>;
  readonly waits: ReadonlyArray<CodeThreadPullRequestWait>;
  readonly wakeups: ReadonlyArray<ThreadWakeup>;
  readonly subagents: ReadonlyArray<ThreadWorkingSubagentWait>;
  readonly stopping: string | undefined;
  readonly message: string | undefined;
  readonly restoreFocus: RefObject<HTMLElement | null>;
  readonly onStopTasks: () => void;
  readonly onStopTask: (taskId: string) => void;
  readonly onStopWait: (wait: CodeThreadPullRequestWait) => void;
  readonly onCancelWakeup: (wakeup: ThreadWakeup) => void;
  readonly onRunMissedWakeup: (wakeup: ThreadWakeup) => void;
  readonly onStopSubagent: (subagent: ThreadWorkingSubagentWait) => void;
  /** How many of the thread's agents a stop would end, those that wait included. */
  readonly stoppableAgents: number;
  /** How many of the thread's agents wait, to start or for an answer; the list leaves them out. */
  readonly waitingAgents: number;
  readonly onStopAllAgents: () => void;
  readonly onOpenPullRequest?: ((identity: CodeProjectPullRequestForgeTarget) => void) | undefined;
  readonly onOpenSubagent?: ((id: string) => void) | undefined;
  readonly onOpenThread?:
    | ((thread: {
        readonly mode: OctantMode;
        readonly threadId: string;
        readonly title: string;
      }) => void)
    | undefined;
  readonly onClose: () => void;
}) {
  const { tasks, waits, wakeups, subagents } = props;
  const titleId = useId();
  const busy = props.stopping !== undefined;
  const total = tasks.length + waits.length + wakeups.length + subagents.length;
  // Non-stoppable tasks share one session-wide Stop on the last such task;
  // tasks the driver can stop alone carry their own Stop.
  const nonStoppableTasks = tasks.filter((task) => task.stoppable !== true);
  const lastNonStoppableTaskId = nonStoppableTasks.at(-1)?.taskId;
  const [confirmingStopAll, setConfirmingStopAll] = useState(false);
  const stopAllButton = useRef<HTMLButtonElement>(null);
  // One agent has its own Stop. Agents that only wait are not listed, so the
  // dialog offers nothing that would stop them alone.
  const offerStopAll =
    props.stoppableAgents > 1 &&
    subagents.some((agent) => agent.kind === "managed" && agent.stoppable);

  return (
    <OctantDialog
      open
      label="Background work"
      labelledBy={titleId}
      className="thread-background-work__dialog"
      restoreFocus={props.restoreFocus}
      onClose={props.onClose}
    >
      <OctantDialogHeader onClose={props.onClose} title="Background work" titleId={titleId} />
      {total === 0 ? (
        <p className="thread-background-work__empty">
          Nothing is running or waiting in this thread.
        </p>
      ) : (
        <ul className="thread-background-work__entries">
          {tasks.map((task) => {
            const label = task.description ?? "Background task";
            const stopAlone = task.stoppable === true;
            const showGroupStop = !stopAlone && task.taskId === lastNonStoppableTaskId;
            return (
              <li key={`task:${task.taskId}`} className="thread-background-work__entry">
                <div className="thread-background-work__entry-text">
                  <span className="thread-background-work__command">{label}</span>
                </div>
                <span className="thread-background-work__state">Running</span>
                {stopAlone ? (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="bare"
                    className="thread-background-work__action"
                    disabled={busy}
                    aria-label={`Stop: ${label}`}
                    onClick={() => props.onStopTask(task.taskId)}
                  >
                    Stop
                  </OctantButton>
                ) : showGroupStop ? (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="bare"
                    className="thread-background-work__action"
                    disabled={busy}
                    {...(tasks.length === 1 ? { "aria-label": `Stop: ${label}` } : {})}
                    onClick={props.onStopTasks}
                  >
                    {tasks.length === 1 ? "Stop" : "Stop tasks"}
                  </OctantButton>
                ) : (
                  <span />
                )}
              </li>
            );
          })}
          {waits.map((wait) => (
            <li key={waitKey(wait)} className="thread-background-work__entry">
              <div className="thread-background-work__entry-text">
                <span>{waitLabel(wait)}</span>
                <span className="thread-background-work__entry-detail">{waitDetail(wait)}</span>
              </div>
              <span className="thread-background-work__state">
                {wait.paused ? "Paused" : "Waiting"}
              </span>
              <div className="thread-background-work__entry-actions">
                {props.onOpenPullRequest === undefined ? null : (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="bare"
                    className="thread-background-work__action"
                    aria-label={`Open: ${waitLabel(wait)}`}
                    onClick={() => {
                      props.onClose();
                      props.onOpenPullRequest?.(wait.target);
                    }}
                  >
                    Open
                  </OctantButton>
                )}
                <OctantButton
                  type="button"
                  size="sm"
                  variant="bare"
                  className="thread-background-work__action"
                  disabled={busy}
                  aria-label={`Stop: ${waitLabel(wait)}`}
                  onClick={() => props.onStopWait(wait)}
                >
                  Stop
                </OctantButton>
              </div>
            </li>
          ))}
          {wakeups.map((wakeup) => {
            const missed = wakeup.status === "missed";
            const watching = isMergeWatch(wakeup);
            return (
              <li key={`wakeup:${String(wakeup.id)}`} className="thread-background-work__entry">
                <div className="thread-background-work__entry-text">
                  <span>
                    {wakeupLabel(wakeup)}
                    {missed && " · Octant was not running"}
                  </span>
                  <span className="thread-background-work__entry-detail" title={wakeup.prompt}>
                    {wakeup.prompt}
                  </span>
                </div>
                <span className="thread-background-work__state">
                  {watching ? "Watching" : missed ? "Missed" : "Scheduled"}
                </span>
                <div className="thread-background-work__entry-actions">
                  {missed ? (
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="bare"
                      className="thread-background-work__action"
                      disabled={busy}
                      aria-label={`Run wake-up now: ${wakeup.prompt}`}
                      onClick={() => props.onRunMissedWakeup(wakeup)}
                    >
                      Run now
                    </OctantButton>
                  ) : null}
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="bare"
                    className="thread-background-work__action"
                    disabled={busy}
                    aria-label={
                      watching
                        ? `Stop merge watch: ${wakeup.humanSchedule}`
                        : `Cancel the wake-up: ${wakeup.prompt}`
                    }
                    onClick={() => props.onCancelWakeup(wakeup)}
                  >
                    {watching ? "Stop" : "Cancel"}
                  </OctantButton>
                </div>
              </li>
            );
          })}
          {subagents.map((agent) => {
            const title = firstLineText(agent.task);
            const canOpen =
              agent.kind === "side-task"
                ? props.onOpenThread !== undefined && agent.childMode !== undefined
                : props.onOpenSubagent !== undefined;
            const kindDetail =
              agent.kind === "side-task"
                ? "Side task"
                : agent.kind === "provider"
                  ? "Started by provider"
                  : "Managed agent";
            const stateLabel = agent.status === "queued" ? "Queued" : "Working";
            return (
              <li key={`agent:${agent.kind}:${agent.id}`} className="thread-background-work__entry">
                <div className="thread-background-work__entry-text">
                  <span title={agent.task}>{title}</span>
                  <span className="thread-background-work__entry-detail">{kindDetail}</span>
                </div>
                <span className="thread-background-work__state">{stateLabel}</span>
                <div className="thread-background-work__entry-actions">
                  {canOpen ? (
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="bare"
                      className="thread-background-work__action"
                      aria-label={`Open agent: ${title}`}
                      onClick={() => {
                        props.onClose();
                        if (agent.kind === "side-task" && agent.childMode !== undefined) {
                          props.onOpenThread?.({
                            mode: agent.childMode,
                            threadId: agent.id,
                            title,
                          });
                        } else if (agent.kind === "provider") {
                          props.onOpenSubagent?.(
                            observedChildSelectionId({ observationId: agent.id }),
                          );
                        } else {
                          props.onOpenSubagent?.(agent.id);
                        }
                      }}
                    >
                      Open
                    </OctantButton>
                  ) : null}
                  {agent.kind === "managed" && agent.stoppable ? (
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="bare"
                      className="thread-background-work__action"
                      disabled={busy}
                      aria-label={`Stop agent: ${title}`}
                      onClick={() => props.onStopSubagent(agent)}
                    >
                      Stop
                    </OctantButton>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {offerStopAll ? (
        <div className="thread-background-work__all">
          <OctantButton
            ref={stopAllButton}
            type="button"
            size="sm"
            variant="bare"
            className="thread-background-work__action"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={() => setConfirmingStopAll(true)}
          >
            Stop all agents
          </OctantButton>
        </div>
      ) : null}
      <OctantDialogPresence>
        {confirmingStopAll && offerStopAll ? (
          <OctantConfirmDialog
            title={`Stop ${String(props.stoppableAgents)} agents?`}
            confirmLabel="Stop all agents"
            destructive
            restoreFocus={stopAllButton}
            onCancel={() => setConfirmingStopAll(false)}
            onConfirm={() => {
              setConfirmingStopAll(false);
              props.onStopAllAgents();
            }}
          >
            {stopAllConsequence(props.waitingAgents)}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      {props.message === undefined ? null : (
        <p className="thread-background-work__message" role="status">
          {props.message}
        </p>
      )}
    </OctantDialog>
  );
}

/** What stopping every agent does, naming the waiting ones the dialog does not list. */
function stopAllConsequence(waiting: number): string {
  const unlisted =
    waiting === 0
      ? ""
      : waiting === 1
        ? " That includes 1 that is waiting and not listed here."
        : ` That includes ${String(waiting)} that are waiting and not listed here.`;
  return `They stop where they are.${unlisted} Work they have not reported yet is lost, and a stopped agent cannot be resumed.`;
}
