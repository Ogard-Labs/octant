import { useContext, useMemo, useState } from "react";
import {
  buildSubagentRows,
  isActiveSubagentRow,
  subagentRunTime,
  subagentStartedAt,
  subagentWaitsOnPerson,
} from "../agents/subagentRows";
import { ThreadSubagentsContext } from "../agents/threadSubagents";
import { useNow } from "../agents/useNow";
import {
  activeCoordinatorWorkers,
  coordinatorWorkerCount,
} from "../checkout/coordinatorWorkerPanel";
import type { CoordinatorWorkersSource } from "../checkout/CoordinatorWorkersPanel";
import { useCoordinatorWorkersPanel } from "../checkout/coordinatorWorkersPanelStore";
import { lazyOr } from "../lib/lazyOr";
import { threadStatusCount } from "../projects/threadRowState";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { useThreadTaskList } from "../transcript/threadTaskLists";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { StatusGlyph } from "../ui/StatusGlyph";
import { WorkPill } from "./WorkPill";
import type { ActiveWorkersProps } from "./WorkPillLists";

const nothing = () => null;
const ActiveWorkers = lazyOr<ActiveWorkersProps>(
  async () => (await import("./WorkPillLists")).ActiveWorkers,
  nothing,
);
const WorkingAgents = lazyOr<Record<string, never>>(
  async () => (await import("./WorkPillLists")).WorkingAgents,
  nothing,
);
const TaskSteps = lazyOr<{ readonly tasks: ThreadTaskProgress }>(
  async () => (await import("./WorkPillLists")).TaskSteps,
  nothing,
);

/**
 * What a thread has in hand, above its composer: a coordinator's workers, the
 * agents a running turn started and how long the first has run, and how far
 * down its task list it is. Each opens in full above its pill. Nothing stands
 * here once the work is over; what an idle thread waits on has a pill of its
 * own.
 */
export function ComposerWorkPills(props: {
  readonly threadId: string;
  /** A turn is running. The agents of an idle thread are part of what it waits on. */
  readonly working: boolean;
  /** A coordinator's workers. Absent on any other thread. */
  readonly workers?: CoordinatorWorkersSource | undefined;
}) {
  return (
    <>
      {props.workers === undefined ? null : (
        <WorkersPill source={props.workers} threadId={props.threadId} />
      )}
      {props.working ? <AgentsPill /> : null}
      <TasksPill threadId={props.threadId} />
    </>
  );
}

/** Whether a pill's list is open. A pill that leaves closes it, so one that comes back stands closed. */
function useOpenWhile(shown: boolean) {
  const [open, setOpen] = useState(false);
  if (open && !shown) setOpen(false);
  return [open, setOpen] as const;
}

/**
 * The workers at work, and how many wait for the person. A worker is a thread
 * of its own that runs on while its coordinator rests, so unlike the agents'
 * pill this one stands whether or not a turn runs here.
 */
function WorkersPill(props: {
  readonly source: CoordinatorWorkersSource;
  readonly threadId: string;
}) {
  const workers = activeCoordinatorWorkers(props.source.rows);
  const [open, setOpen] = useOpenWhile(workers.length > 0);
  const [panelOpen, setPanelOpen] = useCoordinatorWorkersPanel(props.threadId);
  if (workers.length === 0) return null;
  const waiting = workers.filter((row) => row.state === "needs-you").length;
  const asks = waiting === 0 ? undefined : threadStatusCount("attention", waiting);
  const title = coordinatorWorkerCount(workers.length);
  return (
    <WorkPill
      detail={asks === undefined ? undefined : `· ${asks}`}
      glyph={<StatusGlyph glyph={waiting > 0 ? "needs-you" : "spinner"} size={16} />}
      onOpenChange={setOpen}
      open={open}
      openLabel={`${title}${asks === undefined ? " working" : `, ${asks}`}. Show ${workers.length === 1 ? "it" : "them"}`}
      popoverTitle="Workers"
      title={title}
      {...(waiting > 0 ? { tone: "warning" as const } : {})}
    >
      <ActiveWorkers
        onOpenPanel={
          panelOpen
            ? undefined
            : () => {
                setOpen(false);
                setPanelOpen(true);
              }
        }
        onOpenWorker={(threadId) => {
          setOpen(false);
          props.source.onOpenWorker(threadId);
        }}
        workers={workers}
      />
    </WorkPill>
  );
}

function AgentsPill() {
  const agents = useContext(ThreadSubagentsContext);
  const entries = agents?.entries;
  const observations = agents?.observations;
  const working = useMemo(
    () =>
      entries === undefined || observations === undefined
        ? []
        : buildSubagentRows({ entries, observations }).filter(isActiveSubagentRow),
    [entries, observations],
  );
  const shown = agents?.status === "ready" && working.length > 0;
  const [open, setOpen] = useOpenWhile(shown);
  const now = useNow(shown);
  const first = working.reduce<(typeof working)[number] | undefined>(
    (oldest, row) =>
      oldest === undefined || subagentStartedAt(row) < subagentStartedAt(oldest) ? row : oldest,
    undefined,
  );
  if (!shown || first === undefined) return null;
  // Only a wait that ends when the person acts wears the ember mark; an agent
  // that waits for room starts by itself, so it is said and nothing more.
  const asking = working.filter(subagentWaitsOnPerson).length;
  const waiting = working.filter((row) => row.lifecycleStatus === "waiting").length;
  const title = working.length === 1 ? "1 agent" : `${String(working.length)} agents`;
  const time = subagentRunTime(first, now);
  return (
    <WorkPill
      detail={waiting > 0 ? `${String(waiting)} waiting` : time === "" ? undefined : `· ${time}`}
      glyph={<StatusGlyph glyph={asking > 0 ? "needs-you" : "spinner"} size={16} />}
      onOpenChange={setOpen}
      open={open}
      openLabel={`${title} working. Show ${working.length === 1 ? "it" : "them"}`}
      popoverTitle="Agents"
      title={title}
      {...(asking > 0 ? { tone: "warning" as const } : {})}
    >
      <WorkingAgents />
    </WorkPill>
  );
}

function TasksPill(props: { readonly threadId: string }) {
  const progress = useThreadTaskList(props.threadId);
  const done = progress?.tasks.filter((task) => task.state === "completed").length ?? 0;
  const shown = progress !== undefined && progress.running && done < progress.tasks.length;
  const [open, setOpen] = useOpenWhile(shown);
  if (progress === undefined || !shown) return null;
  const current =
    progress.tasks.find((task) => task.state === "running") ??
    progress.tasks.find((task) => task.state === "waiting");
  const title = `${String(done)} of ${String(progress.tasks.length)}`;
  return (
    <WorkPill
      detail={current?.summary}
      glyph={<OctantSpinner />}
      onOpenChange={setOpen}
      open={open}
      openLabel={`${title} tasks done${current === undefined ? "" : `, now ${current.summary}`}. Show the list`}
      popoverTitle="Tasks"
      title={title}
    >
      <TaskSteps tasks={progress} />
    </WorkPill>
  );
}
