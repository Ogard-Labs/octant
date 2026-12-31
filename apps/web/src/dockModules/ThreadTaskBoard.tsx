import { useNow } from "../agents/useNow";
import { ToolHead } from "../surface/ToolParts";
import { DotMeter } from "../ui/DotMeter";
import {
  drawnTaskState,
  TaskMark,
  taskStateWords,
  type ThreadTaskProgress,
} from "../transcript/ThreadTasksPanel";
import "./tasks-dock.css";

/** How long the turn has worked, written out: the panel has the room for it. */
function elapsedWords(since: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(since)) / 60_000);
  const plural = (count: number, word: string) =>
    `${String(count)} ${word}${count === 1 ? "" : "s"}`;
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0
    ? plural(hours, "hour")
    : `${plural(hours, "hour")} ${plural(minutes % 60, "minute")}`;
}

/**
 * The Tasks panel: how far the list has come and for how long the turn has
 * worked, then every task, with the one in hand set apart and saying what it
 * is doing.
 */
export function ThreadTaskBoard(props: { readonly tasks: ThreadTaskProgress }) {
  const { running, startedAt, tasks } = props.tasks;
  const now = useNow(running && startedAt !== undefined);
  const count = (state: "completed" | "failed" | "waiting") =>
    tasks.filter((task) => task.state === state).length;
  const done = count("completed");
  const attention = [
    count("failed") > 0 ? `${String(count("failed"))} failed` : undefined,
    count("waiting") > 0 ? `${String(count("waiting"))} waiting` : undefined,
  ].filter((part) => part !== undefined);
  const activity = running
    ? startedAt === undefined
      ? "Working"
      : `Working for ${elapsedWords(startedAt, now)}`
    : done === tasks.length
      ? "Complete"
      : "Not working on it now";
  return (
    <div className="tool-pane tasks-board">
      <ToolHead
        live
        note={[activity, ...attention].join(" · ")}
        title={`${String(done)} of ${String(tasks.length)} done`}
      />
      <DotMeter className="tool-meter" share={tasks.length === 0 ? 0 : done / tasks.length} />
      <ol aria-label="Task list" className="tasks-board__list">
        {tasks.map((task) => {
          const state = drawnTaskState(task, running);
          const doing =
            state === "running" && task.runningSummary !== task.summary
              ? task.runningSummary
              : undefined;
          return (
            <li data-task-state={state} key={task.id}>
              <TaskMark state={state} />
              <span className="tasks-board__words">
                <span className="tasks-board__summary">{task.summary}</span>
                {doing === undefined ? null : <span className="tasks-board__doing">{doing}</span>}
              </span>
              <span className="sr-only">, {taskStateWords(task, running)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
