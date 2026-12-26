import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AgentListRow, agentCounts } from "../agents/AgentListRow";
import { stopAllConsequence } from "../agents/stopAllAgents";
import { buildSubagentRows, isActiveSubagentRow } from "../agents/subagentRows";
import { useSubagentProviders } from "../agents/subagentProviders";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
import { useNow } from "../agents/useNow";
import { ThreadTaskSteps, type ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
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
        <span>{agentCounts(working.length, finished.length)}</span>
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
