import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AgentListRow, agentCounts } from "../agents/AgentListRow";
import { stopAllConsequence } from "../agents/stopAllAgents";
import { buildSubagentRows, isActiveSubagentRow } from "../agents/subagentRows";
import { useSubagentProviders } from "../agents/subagentProviders";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
import { useNow } from "../agents/useNow";
import {
  coordinatorWorkersStanding,
  type CoordinatorWorkerRow,
} from "../checkout/coordinatorWorkerPanel";
import { ThreadTaskSteps, type ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { StatusMark } from "../ui/StatusMark";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import "./work-pill-lists.css";

/** The latest finished agents the popover keeps under those at work. */
const FINISHED_SHOWN = 3;

/**
 * The agents at work and the last few that finished, in the rows the Agents
 * tool draws them in, each opening its own conversation. The foot opens that
 * tool, and stops them all once the person has said so twice.
 */
export function WorkingAgents() {
  const agents = useContext(ThreadSubagentsContext);
  const onOpen = useContext(ThreadSubagentOpenContext);
  const providers = useSubagentProviders();
  const entries = agents?.entries;
  const observations = agents?.observations;
  const rows = useMemo(
    () =>
      entries === undefined || observations === undefined
        ? []
        : buildSubagentRows({
            entries,
            observations,
            ...(providers === undefined ? {} : { providers }),
          }),
    [entries, observations, providers],
  );
  const working = rows.filter(isActiveSubagentRow);
  const finished = rows
    .filter((row) => !isActiveSubagentRow(row))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const now = useNow(working.length > 0);
  const busy = agents?.busy === true || agents?.reconnecting === true;
  return (
    <div className="work-list">
      <p className="work-list__head">
        <strong>Agents</strong>
        <span>
          {agentCounts({
            working: working.filter((row) => row.lifecycleStatus !== "waiting").length,
            waiting: working.filter((row) => row.lifecycleStatus === "waiting").length,
            finished: finished.length,
          })}
        </span>
      </p>
      <ul aria-label="Working agents" className="work-list__agents">
        {working.map((row) => (
          <li key={row.id}>
            <AgentListRow
              now={now}
              onOpen={onOpen}
              onStop={
                row.kind === "octant-started" && row.entry.executionKind === "octant-managed"
                  ? () => void agents?.cancelRun(row.id)
                  : undefined
              }
              row={row}
              stopDisabled={busy}
            />
          </li>
        ))}
      </ul>
      {finished.length === 0 ? null : (
        <ul aria-label="Finished agents" className="work-list__agents">
          {finished.slice(0, FINISHED_SHOWN).map((row) => (
            <li key={row.id}>
              <AgentListRow now={now} onOpen={onOpen} row={row} />
            </li>
          ))}
        </ul>
      )}
      {agents?.errorMessage === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {agents.errorMessage}
        </OctantAlert>
      )}
      <AgentsFoot
        busy={busy}
        onOpen={onOpen === undefined ? undefined : () => onOpen()}
        onStopAll={agents?.stopAll}
        stoppable={agents?.summary.stoppableRunIds.length ?? 0}
      />
    </div>
  );
}

function AgentsFoot(props: {
  readonly busy: boolean;
  readonly onOpen: (() => void) | undefined;
  readonly onStopAll: ChildRunStatusController["stopAll"] | undefined;
  readonly stoppable: number;
}) {
  const { busy, onOpen, onStopAll, stoppable } = props;
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  // The button that asked has gone, so the safe answer takes the focus.
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  const canStopAll = onStopAll !== undefined && stoppable > 1;
  if (asking && canStopAll) {
    return (
      <div aria-label={`Stop ${String(stoppable)} agents?`} className="work-list__ask" role="group">
        <p>{stopAllConsequence(0)}</p>
        <span>
          <OctantButton
            onClick={() => setAsking(false)}
            ref={keep}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel
          </OctantButton>
          <OctantButton
            onClick={() => {
              setAsking(false);
              void onStopAll();
            }}
            size="sm"
            type="button"
            variant="danger"
          >
            {`Stop ${String(stoppable)} agents`}
          </OctantButton>
        </span>
      </div>
    );
  }
  if (onOpen === undefined && !canStopAll) return null;
  return (
    <div className="work-list__foot">
      {onOpen === undefined ? null : (
        <OctantButton onClick={onOpen} size="sm" type="button" variant="ghost">
          Open in side panel
        </OctantButton>
      )}
      {canStopAll ? (
        <OctantButton
          disabled={busy}
          onClick={() => setAsking(true)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Stop all
        </OctantButton>
      ) : null}
    </div>
  );
}

export interface ActiveWorkersProps {
  readonly workers: ReadonlyArray<CoordinatorWorkerRow>;
  readonly onOpenWorker: (threadId: string) => void;
  /** Opens the Workers panel, which lists every worker. Absent while it is open. */
  readonly onOpenPanel: (() => void) | undefined;
}

/**
 * The coordinator's workers that wait for the person or are at work, in the
 * rows the Agents tool draws them in. Each opens the worker's thread. One that
 * works down a task list says how far it is, and any other its state.
 */
export function ActiveWorkers(props: ActiveWorkersProps) {
  const { onOpenPanel, workers } = props;
  return (
    <div className="work-list">
      <p className="work-list__head">
        <strong>Workers</strong>
        <span>{coordinatorWorkersStanding(workers).words}</span>
      </p>
      <ul aria-label="Active workers" className="work-list__agents">
        {workers.map((row) => (
          <li key={row.threadId}>
            <ActiveWorker onOpen={props.onOpenWorker} row={row} />
          </li>
        ))}
      </ul>
      {onOpenPanel === undefined ? null : (
        <div className="work-list__foot">
          <OctantButton onClick={onOpenPanel} size="sm" type="button" variant="ghost">
            Open in side panel
          </OctantButton>
        </div>
      )}
    </div>
  );
}

function ActiveWorker(props: {
  readonly row: CoordinatorWorkerRow;
  readonly onOpen: (threadId: string) => void;
}) {
  const { row } = props;
  const { progress } = row;
  const state = WORKER_STATE_PRESENTATION[row.state];
  const said = progress === undefined ? state.label : `${progress.count} · ${progress.step}`;
  const spoken =
    progress === undefined
      ? state.label
      : `${state.label}, ${progress.count} tasks done, now: ${progress.step}`;
  return (
    <div className="agent-list-row" data-active={row.state === "working"}>
      <OctantButton
        aria-label={`${row.title}. ${row.modelLabel}. ${spoken}`}
        className="agent-list-row__open"
        onClick={() => props.onOpen(row.threadId)}
        title={`${row.title}\n${said}`}
        type="button"
        variant="bare"
      >
        <StatusMark state={state} />
        <span className="agent-list-row__name">{row.title}</span>
        <span className="agent-list-row__under">
          <span
            className="agent-list-row__latest"
            data-tone={row.state === "needs-you" ? "held" : undefined}
          >
            {said}
          </span>
          <span className="agent-list-row__model">{row.modelLabel}</span>
        </span>
      </OctantButton>
    </div>
  );
}

/** Every step of the agent's list, the one in hand in the strong ink. */
export function TaskSteps(props: { readonly tasks: ThreadTaskProgress }) {
  const { tasks } = props.tasks;
  const done = tasks.filter((task) => task.state === "completed").length;
  return (
    <div className="work-list">
      <p className="work-list__head">
        <strong>Tasks</strong>
        <span>{`${String(done)} of ${String(tasks.length)}`}</span>
      </p>
      <ThreadTaskSteps tasks={props.tasks} />
    </div>
  );
}
