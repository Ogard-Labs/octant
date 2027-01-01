import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { Bot, Clock } from "../ui/icons";
import type {
  AgentRunId,
  CodeLiveTask,
  ThreadId,
  ThreadRoute,
  CodeProjectPullRequestForgeTarget,
  ThreadWakeup,
  ThreadWakeupMode,
} from "@octant/contracts";
import type { ThreadPullRequestWait } from "@octant/contracts/code-project-pull-request-switches";
import type {
  ThreadLiveTaskWait,
  ThreadWaitCommand,
  ThreadWorkingSubagentWait,
} from "@octant/contracts/thread-waits";
import { threadBackgroundSummary } from "@octant/domain/thread-background-summary";
import { lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { agentRunWaitingLine } from "../agents/agentsCenterModel";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import type { ThreadSessionClient } from "./codeSessionClient";
import type { ThreadWaitClient, UnifiedThreadWaitsClient } from "./threadWaitClient";
import { firstLineText, isMergeWatch, waitKey, waitLabel, wakeupLabel } from "./threadWaitCopy";
import "./thread-background-work.css";

const ThreadBackgroundWorkDetails = lazy(() =>
  import("./ThreadBackgroundWorkDetails").then((module) => ({
    default: module.ThreadBackgroundWorkDetails,
  })),
);

/**
 * Everything an idle folder or checkout thread still waits on, in one pill above
 * the composer: live background tasks, Code pull requests, scheduled or
 * missed wake-ups, and working agents. Nothing shows while a turn holds the
 * thread or when nothing waits.
 */
export function ThreadBackgroundWork<Id extends string>(props: {
  readonly threadId: Id;
  /** Unified host read/actions for live tasks, pull requests, wake-ups, and working agents. */
  readonly unified?:
    | {
        readonly mode: ThreadWakeupMode;
        readonly client: UnifiedThreadWaitsClient;
        readonly turnRunning: boolean;
        /** Not active, or settled: the host then lists no wait. */
        readonly resting: boolean;
      }
    | undefined;
  /** Legacy/test-only live-tasks client when `unified` is absent. */
  readonly client?: ThreadSessionClient<Id> | undefined;
  /** Legacy/test-only pull-request wait source when `unified` is absent. */
  readonly pullRequests?:
    | {
        readonly threadId: ThreadId;
        readonly client: ThreadWaitClient | undefined;
        readonly turnRunning: boolean;
        readonly resting: boolean;
      }
    | undefined;
  /** Optional open handlers for Details; defaults to the pane's contexts. */
  readonly onOpenPullRequest?: ((identity: CodeProjectPullRequestForgeTarget) => void) | undefined;
  readonly onOpenSubagent?: ((id: string) => void) | undefined;
  readonly onOpenThread?:
    | ((thread: {
        readonly mode: ThreadRoute;
        readonly threadId: string;
        readonly title: string;
      }) => void)
    | undefined;
}) {
  const { threadId, client, unified } = props;
  const waitClient = props.pullRequests?.client;
  const waitThreadId = props.pullRequests?.threadId;
  const turnRunning = unified?.turnRunning ?? props.pullRequests?.turnRunning ?? false;
  const resting = unified?.resting ?? props.pullRequests?.resting ?? false;
  const [tasks, setTasks] = useState<ReadonlyArray<ThreadLiveTaskWait>>([]);
  const [waits, setWaits] = useState<ReadonlyArray<ThreadPullRequestWait>>([]);
  const [wakeups, setWakeups] = useState<ReadonlyArray<ThreadWakeup>>([]);
  const [subagents, setSubagents] = useState<ReadonlyArray<ThreadWorkingSubagentWait>>([]);
  const [sessionTurnRunning, setSessionTurnRunning] = useState(false);
  const [stopping, setStopping] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const references = useContext(ThreadReferencesContext);
  const contextOpenSubagent = useContext(ThreadSubagentOpenContext);
  const agents = useContext(ThreadSubagentsContext);
  // Each source's answers apply in the order they were asked, so a slow poll
  // asked before a Stop cannot bring the stopped entry back.
  const asked = useRef({ unified: 0, tasks: 0, waits: 0 });
  const activeThread = useRef(String(threadId));
  activeThread.current = String(threadId);

  useEffect(() => {
    setTasks([]);
    setWaits([]);
    setWakeups([]);
    setSubagents([]);
    setSessionTurnRunning(false);
    setMessage(undefined);
    setStopping(undefined);
    setDetailsOpen(false);
  }, [threadId]);

  const unifiedMode = unified?.mode;
  const unifiedClient = unified?.client;
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const key = String(threadId);
      const current = () => signal?.aborted !== true && activeThread.current === key;
      if (unifiedClient !== undefined && unifiedMode !== undefined) {
        const ask = ++asked.current.unified;
        try {
          const listed = await unifiedClient.read(unifiedMode, key);
          if (!current() || ask !== asked.current.unified) return;
          setSessionTurnRunning(listed.turnRunning);
          setTasks(listed.turnRunning ? [] : listed.tasks);
          setWaits(listed.pullRequests);
          setWakeups(listed.wakeups);
          setSubagents(listed.subagents);
        } catch {
          // Keep the last known waits on a transient read error.
        }
        return;
      }
      const tasksAsk = ++asked.current.tasks;
      const waitsAsk = ++asked.current.waits;
      // One source failing keeps its last answer and never hides the other's.
      await Promise.allSettled([
        client?.liveTasks(threadId).then((live) => {
          if (current() && tasksAsk === asked.current.tasks) {
            setSessionTurnRunning(live.turnRunning);
            setTasks(live.turnRunning ? [] : live.tasks.map(toLiveTaskWait));
          }
        }),
        waitThreadId === undefined
          ? undefined
          : waitClient?.waits(waitThreadId).then((next) => {
              if (current() && waitsAsk === asked.current.waits) setWaits(next);
            }),
      ]);
    },
    [client, threadId, unifiedClient, unifiedMode, waitClient, waitThreadId],
  );
  const followUps = useThreadActivityRevision("threadFollowUps");
  // A turn ending and the thread being settled change the answers too, and
  // raise no follow-up notice of their own. Not the Code navigation notice:
  // it arrives for every live step of any checkout turn.
  const revision = (followUps ?? 0) * 4 + (turnRunning ? 2 : 0) + (resting ? 1 : 0);
  useVisibleRefresh(
    refresh,
    revision,
    followUps === undefined ? 15_000 : THREAD_ACTIVITY_RECOVERY_MS,
  );

  const busyTurn = turnRunning || sessionTurnRunning;
  const shownTasks = busyTurn || resting ? [] : tasks;
  const shownWaits = busyTurn || resting ? [] : waits;
  const shownWakeups = busyTurn || resting ? [] : wakeups;
  const shownSubagents = busyTurn || resting ? [] : subagents;
  const totalCount =
    shownTasks.length + shownWaits.length + shownWakeups.length + shownSubagents.length;
  const shown = totalCount > 0;

  const act = async (
    key: string,
    run: () => Promise<string | undefined>,
    fallbackFailure: string,
  ) => {
    // A stop that ends after the person moved to another thread says nothing
    // there: its failure and its busy state belong to the thread it was for.
    const currentKey = String(threadId);
    const here = () => activeThread.current === currentKey;
    setStopping(key);
    setMessage(undefined);
    try {
      const refusal = await run();
      if (here() && refusal !== undefined) setMessage(refusal);
      await refresh();
    } catch {
      if (here()) setMessage(fallbackFailure);
    } finally {
      if (here()) setStopping(undefined);
    }
  };

  const executeUnified = async (command: ThreadWaitCommand): Promise<string | undefined> => {
    if (unifiedClient === undefined) return undefined;
    const result = await unifiedClient.execute(command);
    return result.kind === "thread-wait-refused" ? result.message : undefined;
  };

  const closeDetails = () => {
    // With nothing left the row goes with the dialog, taking Details with it,
    // so focus goes to the composer the row sat in rather than to the page.
    const composer =
      totalCount === 0
        ? section.current
            ?.closest(".composer-frame")
            ?.querySelector<HTMLElement>("textarea, [contenteditable='true']")
        : undefined;
    setDetailsOpen(false);
    if (composer !== undefined && composer !== null)
      queueMicrotask(() => composer.focus({ preventScroll: true }));
  };

  const stopTasks = () => {
    if (unifiedClient !== undefined && unifiedMode !== undefined) {
      void act(
        "tasks",
        () =>
          executeUnified({
            kind: "stop-live-tasks",
            mode: unifiedMode,
            threadId: String(threadId),
          }),
        "This computer could not stop these tasks. Try again.",
      );
      return;
    }
    if (client === undefined) return;
    void act(
      "tasks",
      async () => {
        await client.stopLiveTasks(threadId);
        return undefined;
      },
      "This computer could not stop these tasks. Try again.",
    );
  };

  const stopTask = (taskId: string) => {
    if (unifiedClient === undefined || unifiedMode === undefined) return;
    void act(
      `task:${taskId}`,
      () =>
        executeUnified({
          kind: "stop-live-task",
          mode: unifiedMode,
          threadId: String(threadId),
          taskId,
        }),
      "This computer could not stop this task. Try again.",
    );
  };

  const stopWait = (wait: ThreadPullRequestWait) => {
    if (unifiedClient !== undefined && unifiedMode === THREAD_ROUTE.checkout) {
      void act(
        waitKey(wait),
        async () => {
          return await executeUnified({
            kind: "stop-pull-request-wait",
            mode: THREAD_ROUTE.checkout,
            threadId: decodeThreadId(String(threadId)),
            wait: wait.kind === "watch" ? "watch" : "auto-fix",
            target: wait.target,
            since: wait.since,
          });
        },
        "This computer could not stop this. Try again.",
      );
      return;
    }
    if (waitClient === undefined || waitThreadId === undefined) return;
    void act(
      waitKey(wait),
      async () => {
        await waitClient.stop(waitThreadId, wait);
        return undefined;
      },
      "This computer could not stop this. Try again.",
    );
  };

  const cancelWakeup = (wakeup: ThreadWakeup) => {
    if (unifiedClient === undefined || unifiedMode === undefined) return;
    void act(
      `wakeup:${String(wakeup.id)}`,
      () =>
        executeUnified({
          kind: "cancel-wakeup",
          mode: unifiedMode,
          threadId: String(threadId),
          wakeupId: wakeup.id,
        }),
      "This computer could not change this wake-up. Try again.",
    );
  };

  const runMissedWakeup = (wakeup: ThreadWakeup) => {
    if (unifiedClient === undefined || unifiedMode === undefined) return;
    void act(
      `wakeup-run:${String(wakeup.id)}`,
      () =>
        executeUnified({
          kind: "run-missed-wakeup",
          mode: unifiedMode,
          threadId: String(threadId),
          wakeupId: wakeup.id,
        }),
      "This computer could not change this wake-up. Try again.",
    );
  };

  const stopSubagent = (subagent: ThreadWorkingSubagentWait) => {
    if (unifiedClient === undefined || unifiedMode === undefined) return;
    void act(
      `subagent:${subagent.id}`,
      () =>
        executeUnified({
          kind: "stop-subagent",
          mode: unifiedMode,
          threadId: String(threadId),
          runId: subagent.id as AgentRunId,
        }),
      "This computer could not stop this agent. Try again.",
    );
  };

  // Every agent a stop would end, from the pane's read: the row lists those at
  // work and those that start by themselves, and one that waits for the person
  // would start once the others stopped.
  const stoppable = new Set(agents?.summary.stoppableRunIds);
  const stoppableAgents = stoppable.size;
  const listedAgents = new Set(shownSubagents.map((agent) => agent.id));
  const waitingUnlisted = (agents?.entries ?? []).filter(
    (entry) =>
      entry.lifecycleStatus === "waiting" &&
      stoppable.has(entry.runId) &&
      !listedAgents.has(entry.runId),
  ).length;
  // The words of the agent's own row in the thread, so both say the same.
  const waitingLine = (agent: ThreadWorkingSubagentWait) => {
    const entry = agents?.entries.find((candidate) => candidate.runId === agent.id);
    return entry === undefined ? undefined : agentRunWaitingLine(entry);
  };
  const stopAllAgents = () => {
    if (agents === undefined) return;
    const failure = "Some agents could not be stopped. Try again.";
    void act("agents", async () => ((await agents.stopAll()) ? undefined : failure), failure);
  };

  const onOpenPullRequest = props.onOpenPullRequest ?? references?.onOpenPullRequest;
  const onOpenSubagent = props.onOpenSubagent ?? contextOpenSubagent;
  const onOpenThread =
    props.onOpenThread ??
    (references === undefined
      ? undefined
      : (targetThread: {
          readonly mode: ThreadRoute;
          readonly threadId: string;
          readonly title: string;
        }) => {
          const found = references[targetThread.mode].find(
            (item) => item.threadId === targetThread.threadId,
          );
          references.onOpen({
            threadId: targetThread.threadId,
            title: found?.title ?? targetThread.title,
            mode: targetThread.mode,
            ...(found?.projectId === undefined ? {} : { projectId: found.projectId }),
          });
        });

  if (!shown && message === undefined && !detailsOpen) return null;

  // The row's own inline action appears only when it means one unambiguous
  // thing: every non-stoppable live task, one live task, one pull request, one
  // pending wake-up, or one stoppable managed agent. Anything else is acted on
  // by name in Details.
  const onlyTasks =
    shownTasks.length > 0 &&
    shownWaits.length === 0 &&
    shownWakeups.length === 0 &&
    shownSubagents.length === 0 &&
    (shownTasks.length === 1 || shownTasks.every((task) => task.stoppable !== true));
  const onlyWait =
    shownWaits.length === 1 &&
    shownTasks.length === 0 &&
    shownWakeups.length === 0 &&
    shownSubagents.length === 0
      ? shownWaits[0]
      : undefined;
  const onlyPendingWakeup =
    shownWakeups.length === 1 &&
    shownWakeups[0]?.status === "pending" &&
    shownTasks.length === 0 &&
    shownWaits.length === 0 &&
    shownSubagents.length === 0
      ? shownWakeups[0]
      : undefined;
  const onlyStoppableAgent =
    shownSubagents.length === 1 &&
    shownSubagents[0]?.kind === "managed" &&
    shownSubagents[0].stoppable &&
    shownTasks.length === 0 &&
    shownWaits.length === 0 &&
    shownWakeups.length === 0
      ? shownSubagents[0]
      : undefined;

  // A pill that waits on agents alone wears their mark; one that waits on
  // anything else wears the clock, and a task still running the spinner.
  const Glyph = shownSubagents.length === totalCount ? Bot : Clock;
  const running = shownTasks.length > 0;
  const state = threadBackgroundSummary({
    tasks: shownTasks.length,
    pullRequests: shownWaits,
    wakeups: shownWakeups,
    agents: shownSubagents.length,
  });
  // One entry says what it is beside the state. Several are counted there, and
  // Details names every one.
  const [task] = shownTasks;
  const [wait] = shownWaits;
  const [wakeup] = shownWakeups;
  const [agent] = shownSubagents;
  const first =
    totalCount !== 1
      ? undefined
      : task !== undefined
        ? (task.description ?? "Background task")
        : wait !== undefined
          ? waitLabel(wait)
          : wakeup !== undefined
            ? wakeupLabel(wakeup)
            : agent === undefined
              ? undefined
              : agent.status === "waiting"
                ? `Waiting: ${firstLineText(agent.task)}`
                : firstLineText(agent.task);
  // The count names agents the thread waits on. Those that wait themselves are
  // told apart, in the words of the Agents pill.
  const waitingListed = shownSubagents.filter((agent) => agent.status === "waiting").length;
  const beside =
    first ??
    (waitingListed === 0
      ? undefined
      : shownSubagents.length === totalCount
        ? waitingListed === totalCount
          ? "all waiting"
          : `${String(totalCount - waitingListed)} working, ${String(waitingListed)} waiting`
        : `${String(waitingListed)} ${waitingListed === 1 ? "agent" : "agents"} waiting`);
  const said = beside === undefined ? state : `${state}: ${beside}`;

  return (
    <section aria-label="Background work" className="thread-background-work" ref={section}>
      {shown ? (
        <div className="thread-pill work-pill composer-notice" data-tone="info">
          <OctantButton
            ref={detailsButton}
            type="button"
            variant="bare"
            className="work-pill__open"
            aria-haspopup="dialog"
            aria-label={`${said}. Show background work details`}
            title="Show background work details"
            onClick={() => setDetailsOpen(true)}
          >
            {running ? <OctantSpinner /> : <Glyph aria-hidden="true" size={16} />}
            <span className="thread-pill__words">
              <strong className="thread-pill__title">{state}</strong>{" "}
              {beside === undefined ? null : <span className="thread-pill__detail">{beside}</span>}
            </span>
          </OctantButton>
          {onlyTasks ? (
            <OctantButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={stopping !== undefined}
              aria-label="Stop the live tasks"
              onClick={() => {
                const sole = shownTasks.length === 1 ? shownTasks[0] : undefined;
                if (sole?.stoppable === true) stopTask(sole.taskId);
                else stopTasks();
              }}
            >
              Stop
            </OctantButton>
          ) : onlyWait !== undefined ? (
            <OctantButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={stopping !== undefined}
              aria-label={`Stop: ${waitLabel(onlyWait)}`}
              onClick={() => stopWait(onlyWait)}
            >
              Stop
            </OctantButton>
          ) : onlyPendingWakeup !== undefined ? (
            <OctantButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={stopping !== undefined}
              aria-label={
                isMergeWatch(onlyPendingWakeup)
                  ? `Stop merge watch: ${onlyPendingWakeup.humanSchedule}`
                  : `Cancel the wake-up: ${onlyPendingWakeup.prompt}`
              }
              onClick={() => cancelWakeup(onlyPendingWakeup)}
            >
              {isMergeWatch(onlyPendingWakeup) ? "Stop" : "Cancel"}
            </OctantButton>
          ) : onlyStoppableAgent !== undefined ? (
            <OctantButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={stopping !== undefined}
              aria-label={`Stop agent: ${firstLineText(onlyStoppableAgent.task)}`}
              onClick={() => stopSubagent(onlyStoppableAgent)}
            >
              Stop
            </OctantButton>
          ) : null}
        </div>
      ) : null}
      {message === undefined || detailsOpen ? null : (
        <p className="thread-background-work__message" role="status">
          {message}
        </p>
      )}
      {detailsOpen ? (
        <Suspense fallback={null}>
          <ThreadBackgroundWorkDetails
            tasks={shownTasks}
            waits={shownWaits}
            wakeups={shownWakeups}
            subagents={shownSubagents}
            stopping={stopping}
            message={message}
            restoreFocus={detailsButton}
            onStopTasks={stopTasks}
            onStopTask={stopTask}
            onStopWait={stopWait}
            onCancelWakeup={cancelWakeup}
            onRunMissedWakeup={runMissedWakeup}
            onStopSubagent={stopSubagent}
            stoppableAgents={stoppableAgents}
            waitingUnlisted={waitingUnlisted}
            waitingLine={waitingLine}
            onStopAllAgents={stopAllAgents}
            onOpenPullRequest={onOpenPullRequest}
            onOpenSubagent={onOpenSubagent}
            onOpenThread={onOpenThread}
            onClose={closeDetails}
          />
        </Suspense>
      ) : null}
    </section>
  );
}

function toLiveTaskWait(task: CodeLiveTask): ThreadLiveTaskWait {
  return {
    taskId: task.taskId,
    ...(task.description === undefined ? {} : { description: task.description }),
    ...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }),
    ...(task.stoppable === true ? { stoppable: true } : {}),
  };
}
