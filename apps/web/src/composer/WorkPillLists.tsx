import { useContext, useMemo } from "react";
import { buildSubagentRows, isActiveSubagentRow } from "../agents/subagentRows";
import { useSubagentProviders } from "../agents/subagentProviders";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import { useNow } from "../agents/useNow";
import { AgentRow } from "../environment/EnvironmentSubagents";
import { ThreadTaskSteps, type ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import "./work-pill-lists.css";

/** The agents at work, as Environment lists them, each opening its own conversation. */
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
          }).filter(isActiveSubagentRow),
    [entries, observations, providers],
  );
  const now = useNow(rows.length > 0);
  return (
    <div className="work-list">
      <p className="work-list__head">
        <strong>Agents</strong>
        <span>{`${String(rows.length)} working`}</span>
      </p>
      <ul aria-label="Working agents" className="environment-subagents__list">
        {rows.map((row) => (
          <AgentRow
            busy={agents?.busy === true || agents?.reconnecting === true}
            canStop={row.kind === "octant-started" && row.entry.executionKind === "octant-managed"}
            key={row.id}
            now={now}
            onStop={() => void agents?.cancelRun(row.id)}
            row={row}
            {...(onOpen === undefined ? {} : { onOpen })}
          />
        ))}
      </ul>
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
