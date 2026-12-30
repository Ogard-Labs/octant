import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAgentRunParentThreadId,
  decodeThreadId,
  type ThreadId,
  decodeUtcTimestamp,
  type AgentObservedChild,
  type AgentRun,
  type AgentRunId,
  type EventActor,
  type ThreadRoute,
  type SideTaskOffer,
  type ThreadWakeup,
  type ThreadWakeupCommandResult,
  type ThreadWakeupMode,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import type { ThreadPullRequestWait } from "@octant/contracts/code-project-pull-request-switches";
import {
  MAX_THREAD_LIVE_TASK_WAITS,
  MAX_THREAD_SUBAGENT_WAITS,
  MAX_THREAD_WAKEUP_WAITS,
  type ThreadLiveTaskWait,
  type ThreadWaitCommand,
  type ThreadWaitCommandResult,
  type ThreadWaits,
  type ThreadWorkingSubagentWait,
} from "@octant/contracts/thread-waits";
import type { ThreadPullRequestWaitSource } from "../checkout/codePullRequestWaitRoutes";
import type { LiveTasks } from "../providers/outlivingSessions";
import type { SideTaskChildStanding } from "../sideTasks/threadUnfinishedWork";
import type { AgentRunParentSummaryEntry } from "../agentRun/agentRunProjection";

const WORKING_SUBAGENT_STATUSES = new Set<string>(["queued", "starting", "running"]);

export interface ThreadWaitsPullRequestPort extends ThreadPullRequestWaitSource {
  readonly threadsWaitingSince: () => ReadonlyMap<string, string>;
}

export interface ThreadWaitsWakeupPort {
  readonly list: (mode: ThreadWakeupMode, threadId: string) => ReadonlyArray<ThreadWakeup>;
  readonly read: (wakeupId: string) => ThreadWakeup | undefined;
  readonly cancel: (wakeupId: string, actor?: EventActor) => ThreadWakeupCommandResult;
  readonly runMissed: (wakeupId: string, actor?: EventActor) => Promise<ThreadWakeupCommandResult>;
  readonly threadsWaitingSince: (mode: ThreadWakeupMode) => ReadonlyMap<string, string>;
}

export interface ThreadWaitsLiveTaskPort {
  readonly read: (mode: ThreadWakeupMode, threadId: string) => LiveTasks | undefined;
  readonly stopAll: (mode: ThreadWakeupMode, threadId: string) => Promise<boolean>;
  readonly stopOne: (
    mode: ThreadWakeupMode,
    threadId: string,
    taskId: string,
  ) => Promise<"stopped" | "not-found" | "unsupported">;
  readonly threadsWaitingSince: (mode: ThreadWakeupMode) => ReadonlyMap<string, string>;
}

export interface ThreadWaitsSubagentPort {
  readonly managedSummary: (threadId: string) => ReadonlyArray<AgentRunParentSummaryEntry>;
  readonly getRun: (runId: AgentRunId) => AgentRun | undefined;
  readonly canStopRun: (windowId: WindowId, run: AgentRun) => boolean;
  readonly stopRun: (
    runId: AgentRunId,
  ) => Promise<
    { readonly status: "stopped" } | { readonly status: "refused"; readonly message: string }
  >;
  /**
   * Judges, for one read, which waiting runs the host starts by itself. Such a
   * run is at work for its thread: nothing it waits for is the person's to give.
   */
  readonly waitsOnItsOwn?: () => (run: AgentRun) => boolean;
  /** Counts the runs {@link waitsOnItsOwn} names as well as the ones that run. */
  readonly workingManagedSinceByParent: (mode: ThreadWakeupMode) => ReadonlyMap<string, string>;
  readonly readObservations: (threadId: string) => ReadonlyArray<AgentObservedChild>;
  /**
   * {@link readObservations} for a whole list, keyed by thread id. A list read
   * asks for every listed thread, so a per-thread lookup grows with the list.
   */
  readonly readObservationsForThreads?: (
    threadIds: ReadonlyArray<string>,
  ) => ReadonlyMap<string, ReadonlyArray<AgentObservedChild>>;
  /**
   * What a managed run's row is called: the title of the side-task offer the
   * person started it from, else its task. Absent names every run by its task.
   */
  readonly runName?: (entry: AgentRunParentSummaryEntry) => string;
  readonly startedSideTasksOf: (parentThreadId: string) => ReadonlyArray<{
    readonly childThreadId: string;
    readonly offer: SideTaskOffer;
    readonly startedAt: string;
  }>;
  readonly allStartedSideTasks: () => ReadonlyArray<{
    readonly parentThreadId: string;
    readonly childThreadId: string;
    readonly offer: SideTaskOffer;
    readonly startedAt: string;
  }>;
  readonly sideTaskStanding: (child: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }) => SideTaskChildStanding;
}

export interface ThreadWaitsServiceDependencies {
  /** True while the thread is active and not settled/archived. */
  readonly isThreadActive: (mode: ThreadWakeupMode, threadId: string) => boolean;
  /** True while a turn currently holds the thread. */
  readonly isTurnRunning: (mode: ThreadWakeupMode, threadId: string) => boolean;
  readonly liveTasks: ThreadWaitsLiveTaskPort;
  /** Optional so GitHub stays separable; absent in Work-only or no-GitHub hosts. */
  readonly pullRequests?: ThreadWaitsPullRequestPort;
  readonly wakeups: () => ThreadWaitsWakeupPort | undefined;
  readonly subagents: ThreadWaitsSubagentPort;
  /** When this host process started; pre-restart provider child observations cannot still run. */
  readonly hostStartedAt: string;
}

export type ThreadWaitActionOutcome =
  | { readonly status: 200; readonly result: ThreadWaitCommandResult }
  | { readonly status: 403; readonly error: string };

/**
 * Local-state read and person-controlled actions for everything an idle Work or
 * checkout thread waits on: live tasks, Code pull-request waits, pending or missed
 * wake-ups, and working children (managed runs, provider-started children, and
 * side-task threads). Makes no forge call and introduces no journal event shape.
 */
export class ThreadWaitsService {
  readonly #deps: ThreadWaitsServiceDependencies;
  readonly #hostStartedMs: number;

  constructor(deps: ThreadWaitsServiceDependencies) {
    this.#deps = deps;
    const parsed = Date.parse(deps.hostStartedAt);
    this.#hostStartedMs = Number.isFinite(parsed) ? parsed : 0;
  }

  read(windowId: WindowId, mode: ThreadWakeupMode, threadId: string): ThreadWaits {
    if (!this.#deps.isThreadActive(mode, threadId)) {
      return {
        mode,
        threadId,
        turnRunning: false,
        tasks: [],
        pullRequests: [],
        wakeups: [],
        subagents: [],
      };
    }
    const live = this.#deps.liveTasks.read(mode, threadId);
    const turnRunning = this.#deps.isTurnRunning(mode, threadId) || live?.turnRunning === true;
    const tasks: ReadonlyArray<ThreadLiveTaskWait> = turnRunning
      ? []
      : (live?.tasks ?? []).slice(0, MAX_THREAD_LIVE_TASK_WAITS).map((task) => {
          const startedAt = parseTimestamp(task.startedAt);
          return {
            taskId: task.taskId.slice(0, 256),
            ...(task.description === undefined
              ? {}
              : { description: task.description.slice(0, 512) }),
            ...(startedAt === undefined ? {} : { startedAt }),
            ...(task.stoppable === true ? { stoppable: true } : {}),
          };
        });
    const pullRequests: ReadonlyArray<ThreadPullRequestWait> =
      mode === THREAD_ROUTE.checkout && this.#deps.pullRequests !== undefined
        ? this.#readCodePullRequestWaits(threadId)
        : [];
    const wakeups = (this.#deps.wakeups()?.list(mode, threadId) ?? []).slice(
      0,
      MAX_THREAD_WAKEUP_WAITS,
    );
    const subagents = this.#workingSubagents(windowId, threadId);
    return {
      mode,
      threadId,
      turnRunning,
      tasks,
      pullRequests,
      wakeups,
      subagents,
    };
  }

  /**
   * Earliest start time per thread across live tasks, Code pull-request waits,
   * pending/missed wake-ups, and working children. Callers filter out threads
   * that are running a turn, awaiting the person, settled, or archived.
   */
  threadsWaitingSince(
    mode: ThreadWakeupMode,
    threadIds?: ReadonlyArray<string>,
  ): ReadonlyMap<string, string> {
    const earliest = new Map<string, string>();
    const note = (threadId: string, since: string | undefined) => {
      if (since === undefined) return;
      const sinceMs = Date.parse(since);
      if (!Number.isFinite(sinceMs)) return;
      const held = earliest.get(threadId);
      if (held === undefined || sinceMs < Date.parse(held)) earliest.set(threadId, since);
    };
    for (const [threadId, since] of this.#deps.liveTasks.threadsWaitingSince(mode)) {
      note(threadId, since);
    }
    if (mode === THREAD_ROUTE.checkout && this.#deps.pullRequests !== undefined) {
      for (const [threadId, since] of this.#deps.pullRequests.threadsWaitingSince()) {
        note(threadId, since);
      }
    }
    const wakeups = this.#deps.wakeups();
    if (wakeups !== undefined) {
      for (const [threadId, since] of wakeups.threadsWaitingSince(mode)) {
        note(threadId, since);
      }
    }
    this.#noteAgentsAtWork(mode, threadIds, note);
    return earliest;
  }

  /**
   * The threads among these whose own agents still work or will start by
   * themselves. A thread's ended turn is no finished one while they do, which
   * is not true of a watch or a wake-up: those stay on after they are done.
   */
  threadsWithAgentsAtWork(
    mode: ThreadWakeupMode,
    threadIds: ReadonlyArray<string>,
  ): ReadonlySet<string> {
    const asked = new Set(threadIds);
    const atWork = new Set<string>();
    if (asked.size === 0) return atWork;
    this.#noteAgentsAtWork(mode, threadIds, (threadId) => {
      if (asked.has(threadId)) atWork.add(threadId);
    });
    return atWork;
  }

  #noteAgentsAtWork(
    mode: ThreadWakeupMode,
    threadIds: ReadonlyArray<string> | undefined,
    note: (threadId: string, since: string) => void,
  ): void {
    for (const [threadId, since] of this.#deps.subagents.workingManagedSinceByParent(mode)) {
      note(threadId, since);
    }
    for (const child of this.#deps.subagents.allStartedSideTasks()) {
      if (child.offer.mode !== mode) continue;
      if (
        this.#deps.subagents.sideTaskStanding({
          mode: child.offer.mode,
          threadId: child.childThreadId,
        }) === "working"
      ) {
        note(child.parentThreadId, child.startedAt);
      }
    }
    if (threadIds !== undefined) {
      const observed = this.#deps.subagents.readObservationsForThreads?.(threadIds);
      for (const threadId of threadIds) {
        for (const child of this.#workingProviderObservations(threadId, observed?.get(threadId))) {
          note(threadId, child.firstObservedAt);
        }
      }
    }
  }

  async execute(
    windowId: WindowId,
    actor: EventActor,
    command: ThreadWaitCommand,
  ): Promise<ThreadWaitActionOutcome> {
    switch (command.kind) {
      case "stop-live-tasks": {
        const stopped = await this.#deps.liveTasks.stopAll(command.mode, command.threadId);
        return { status: 200, result: { kind: "thread-wait-updated", changed: stopped } };
      }
      case "stop-live-task": {
        const outcome = await this.#deps.liveTasks.stopOne(
          command.mode,
          command.threadId,
          command.taskId,
        );
        if (outcome === "unsupported") {
          return {
            status: 200,
            result: {
              kind: "thread-wait-refused",
              message: "This provider cannot stop one task on its own.",
            },
          };
        }
        return {
          status: 200,
          result: { kind: "thread-wait-updated", changed: outcome === "stopped" },
        };
      }
      case "stop-pull-request-wait": {
        if (this.#deps.pullRequests === undefined) {
          return {
            status: 200,
            result: { kind: "thread-wait-refused", message: "Pull-request waits are unavailable." },
          };
        }
        const stopped = this.#deps.pullRequests.stopThreadWait({
          threadId: command.threadId,
          wait: command.wait,
          target: command.target,
          since: command.since,
          actor,
        });
        return { status: 200, result: { kind: "thread-wait-updated", changed: stopped } };
      }
      case "cancel-wakeup":
      case "run-missed-wakeup": {
        const wakeups = this.#deps.wakeups();
        if (wakeups === undefined) {
          return {
            status: 200,
            result: { kind: "thread-wait-refused", message: "Wake-ups are not available yet." },
          };
        }
        const wakeup = wakeups.read(String(command.wakeupId));
        if (wakeup === undefined) {
          return {
            status: 200,
            result: { kind: "thread-wait-refused", message: "This wake-up no longer waits." },
          };
        }
        if (wakeup.mode !== command.mode || wakeup.threadId !== command.threadId) {
          return { status: 403, error: "This wake-up does not belong to this thread." };
        }
        const result =
          command.kind === "cancel-wakeup"
            ? wakeups.cancel(String(command.wakeupId), actor)
            : await wakeups.runMissed(String(command.wakeupId), actor);
        return {
          status: 200,
          result:
            result.kind === "thread-wakeup-refused"
              ? { kind: "thread-wait-refused", message: result.message }
              : { kind: "thread-wait-updated", changed: true },
        };
      }
      case "stop-subagent": {
        const run = this.#deps.subagents.getRun(command.runId);
        if (run === undefined) {
          return {
            status: 200,
            result: { kind: "thread-wait-refused", message: "This agent is no longer running." },
          };
        }
        if (
          run.workspaceReceipt.mode !== command.mode ||
          String(run.parentThreadId) !== command.threadId
        ) {
          return { status: 403, error: "This agent does not belong to this thread." };
        }
        if (run.executionKind !== "octant-managed") {
          return { status: 403, error: "Only managed agents can be stopped here." };
        }
        if (!this.#deps.subagents.canStopRun(windowId, run)) {
          return { status: 403, error: "Stopping this agent is not authorized." };
        }
        const outcome = await this.#deps.subagents.stopRun(command.runId);
        return {
          status: 200,
          result:
            outcome.status === "refused"
              ? { kind: "thread-wait-refused", message: outcome.message }
              : { kind: "thread-wait-updated", changed: true },
        };
      }
    }
  }

  #readCodePullRequestWaits(threadId: string): ReadonlyArray<ThreadPullRequestWait> {
    let decoded: ThreadId;
    try {
      decoded = decodeThreadId(threadId);
    } catch {
      return [];
    }
    return this.#deps.pullRequests?.threadWaits(decoded) ?? [];
  }

  #workingProviderObservations(
    threadId: string,
    observed: ReadonlyArray<AgentObservedChild> = this.#deps.subagents.readObservations(threadId),
  ): ReadonlyArray<AgentObservedChild> {
    return observed.filter((child) => {
      if (!WORKING_SUBAGENT_STATUSES.has(child.lifecycleStatus)) return false;
      const observedMs = Date.parse(child.updatedAt);
      return Number.isFinite(observedMs) && observedMs >= this.#hostStartedMs;
    });
  }

  #workingSubagents(
    windowId: WindowId,
    threadId: string,
  ): ReadonlyArray<ThreadWorkingSubagentWait> {
    const items: ThreadWorkingSubagentWait[] = [];
    const startsByItself = this.#deps.subagents.waitsOnItsOwn?.();
    for (const entry of this.#deps.subagents.managedSummary(threadId)) {
      const run = this.#deps.subagents.getRun(entry.runId);
      const held =
        entry.lifecycleStatus === "waiting" && run !== undefined && startsByItself?.(run) === true;
      if (!held && !WORKING_SUBAGENT_STATUSES.has(entry.lifecycleStatus)) continue;
      const startedAt = parseTimestamp(entry.createdAt);
      if (startedAt === undefined) continue;
      const stoppable =
        entry.executionKind === "octant-managed" &&
        run !== undefined &&
        this.#deps.subagents.canStopRun(windowId, run);
      items.push({
        kind: "managed",
        id: String(entry.runId),
        task: boundedTask(this.#deps.subagents.runName?.(entry) ?? entry.task, "Working agent"),
        status: entry.lifecycleStatus,
        startedAt,
        stoppable,
      });
    }
    for (const child of this.#workingProviderObservations(threadId)) {
      const startedAt = parseTimestamp(child.firstObservedAt);
      if (startedAt === undefined) continue;
      items.push({
        kind: "provider",
        id: child.observationId,
        task: boundedTask(child.task ?? child.latestSummary ?? "Working agent", "Working agent"),
        status: child.lifecycleStatus,
        startedAt,
        stoppable: false,
      });
    }
    for (const sideTask of this.#deps.subagents.startedSideTasksOf(threadId)) {
      const standing = this.#deps.subagents.sideTaskStanding({
        mode: sideTask.offer.mode,
        threadId: sideTask.childThreadId,
      });
      if (standing !== "working") continue;
      const startedAt =
        parseTimestamp(sideTask.startedAt) ?? parseTimestamp(sideTask.offer.offeredAt);
      if (startedAt === undefined) continue;
      items.push({
        kind: "side-task",
        id: sideTask.childThreadId,
        childMode: sideTask.offer.mode,
        task: boundedTask(sideTask.offer.title, "Side task"),
        status: "working",
        startedAt,
        stoppable: false,
      });
    }
    return items
      .sort((left, right) => {
        const diff = Date.parse(left.startedAt) - Date.parse(right.startedAt);
        return diff !== 0 ? diff : left.id.localeCompare(right.id);
      })
      .slice(0, MAX_THREAD_SUBAGENT_WAITS);
  }
}

function parseTimestamp(value: string | undefined): UtcTimestamp | undefined {
  if (value === undefined) return undefined;
  try {
    return decodeUtcTimestamp(value);
  } catch {
    return undefined;
  }
}

function boundedTask(raw: string, fallback: string): string {
  const trimmed = raw.trim().slice(0, 512);
  return trimmed.length > 0 ? trimmed : fallback;
}

/** Validates a thread id string before reading parent-summary or observations. */
export function safeParentThreadId(threadId: string) {
  try {
    return decodeAgentRunParentThreadId(threadId);
  } catch {
    return undefined;
  }
}
