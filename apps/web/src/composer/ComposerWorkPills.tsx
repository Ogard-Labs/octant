import { useContext, useMemo, useState } from "react";
import {
  buildSubagentRows,
  isActiveSubagentRow,
  subagentRunTime,
  subagentStartedAt,
} from "../agents/subagentRows";
import { ThreadSubagentsContext } from "../agents/threadSubagents";
import { useNow } from "../agents/useNow";
import { lazyOr } from "../lib/lazyOr";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { useThreadTaskList } from "../transcript/threadTaskLists";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { Shield } from "../ui/icons";
import { WorkPill } from "./WorkPill";

const nothing = () => null;
const WorkingAgents = lazyOr<Record<string, never>>(
  async () => (await import("./WorkPillLists")).WorkingAgents,
  nothing,
);
const TaskSteps = lazyOr<{ readonly tasks: ThreadTaskProgress }>(
  async () => (await import("./WorkPillLists")).TaskSteps,
  nothing,
);

/**
 * What a thread has in hand while it works, above its composer: the agents it
 * started and how long the first has run, and how far down its task list it
 * is. Each opens in full above its pill. Nothing stands here once the work is
 * over; what an idle thread waits on has a pill of its own.
 */
export function ComposerWorkPills(props: {
  readonly threadId: string;
  /** A turn is running. The agents of an idle thread are part of what it waits on. */
  readonly working: boolean;
}) {
  return (
    <>
      {props.working ? <AgentsPill /> : null}
      <TasksPill threadId={props.threadId} />
    </>
  );
}

function AgentsPill() {
  const agents = useContext(ThreadSubagentsContext);
  const [open, setOpen] = useState(false);
  const entries = agents?.entries;
  const observations = agents?.observations;
  const working = useMemo(
    () =>
      entries === undefined || observations === undefined
        ? []
        : buildSubagentRows({ entries, observations }).filter(isActiveSubagentRow),
    [entries, observations],
  );
  const now = useNow(agents?.status === "ready" && working.length > 0);
  const first = working.reduce<(typeof working)[number] | undefined>(
    (oldest, row) =>
      oldest === undefined || subagentStartedAt(row) < subagentStartedAt(oldest) ? row : oldest,
    undefined,
  );
  if (agents?.status !== "ready" || first === undefined) return null;
  const waiting = working.filter((row) => row.lifecycleStatus === "waiting").length;
  const title = working.length === 1 ? "1 agent" : `${String(working.length)} agents`;
  const time = subagentRunTime(first, now);
  return (
    <WorkPill
      detail={waiting > 0 ? `${String(waiting)} waiting` : time === "" ? undefined : `· ${time}`}
      glyph={waiting > 0 ? <Shield aria-hidden="true" size={16} /> : <OctantSpinner />}
      onOpenChange={setOpen}
      open={open}
      openLabel={`${title} working. Show ${working.length === 1 ? "it" : "them"}`}
      popoverTitle="Agents"
      title={title}
      {...(waiting > 0 ? { tone: "warning" as const } : {})}
    >
      <WorkingAgents />
    </WorkPill>
  );
}

function TasksPill(props: { readonly threadId: string }) {
  const progress = useThreadTaskList(props.threadId);
  const [open, setOpen] = useState(false);
  if (progress === undefined || !progress.running || progress.tasks.length === 0) return null;
  const done = progress.tasks.filter((task) => task.state === "completed").length;
  if (done === progress.tasks.length) return null;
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
