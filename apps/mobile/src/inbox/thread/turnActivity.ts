import type {
  FolderlessAttempt,
  ReviewDecision,
  ThreadCallTiming,
  ThreadSentMessageReceipt,
  ThreadTaskProgress,
  ThreadToolStep,
  FolderTurnState,
} from "@octant/contracts";
import type { MobileCheckoutConversationTurn } from "@octant/client-runtime";
import { callTimingLabel } from "@octant/domain/tool-kinds";
import { completedCallDurationMs } from "@octant/domain/turn-activity-timing";
import {
  deniedCallReason,
  toolCallDenied,
  toolCallStopped,
} from "@octant/domain/turn-outcome-words";
import type { ToolCall, ToolCallStatus } from "../../ui/ToolActivity";
import { tShared } from "../../language/translate";

export interface PlanTask {
  readonly id: string;
  /** Left "running" by a turn that has ended, a task is "unfinished": nobody is on it. */
  readonly state: "pending" | "running" | "waiting" | "completed" | "failed" | "unfinished";
  readonly text: string;
}

export interface ChangedFile {
  readonly path: string;
  /** The repository the path is in, where a thread works in several. */
  readonly repository?: string;
  readonly binary?: true;
  readonly insertions?: number;
  readonly deletions?: number;
}

/**
 * An approval a reviewer answered, in that reviewer's own name. It is not a
 * tool call: a denied one never ran, and drawing it among the calls marked it
 * done.
 */
export interface TurnReview {
  /** How many of the turn's calls come before it. */
  readonly callsBefore: number;
  readonly summary: string;
  readonly decision: ReviewDecision;
}

/** A call whose connector's tool named an app, which the host kept with the call. */
export interface TurnConnectorApp {
  readonly toolCallId: string;
  readonly toolName: string;
}

/** What a turn did besides writing its reply, as its computer reports it. */
export interface TurnActivity {
  readonly calls: ReadonlyArray<ToolCall>;
  readonly reviews: ReadonlyArray<TurnReview>;
  /** The calls whose apps are drawn under the turn's calls, oldest first. */
  readonly apps: ReadonlyArray<TurnConnectorApp>;
  /** What the turn's calls sent to other threads, in order. */
  readonly sent: ReadonlyArray<ThreadSentMessageReceipt>;
  /** The computer kept the first calls and stopped. */
  readonly callsTruncated: boolean;
  readonly reasoningMs?: number;
  readonly plan: ReadonlyArray<PlanTask>;
  /** Changed while the turn ran, which is not to say the agent wrote them. */
  readonly files?: {
    readonly files: ReadonlyArray<ChangedFile>;
    readonly total: number;
    readonly truncated: boolean;
  };
}

/** Whether a folderless attempt is still running or parked mid-turn. */
export function isLiveFolderlessAttempt(attempt: FolderlessAttempt): boolean {
  return (
    attempt.outcome === "queued" || attempt.outcome === "streaming" || attempt.outcome === "waiting"
  );
}

/** Whether its calls and tasks still run: a provider that stopped at a usage limit left them. */
export function folderlessAttemptRuns(attempt: FolderlessAttempt): boolean {
  return isLiveFolderlessAttempt(attempt) && attempt.usageLimit === undefined;
}

/** Tool activity, reasoning duration, task progress, and connector apps reported on one folderless attempt. */
export function folderlessAttemptActivity(attempt: FolderlessAttempt): TurnActivity {
  const live = folderlessAttemptRuns(attempt);
  const steps = attempt.toolSteps ?? [];
  return {
    ...callsAndReviews(steps.map(toolStepEntry), live),
    apps: keptApps(steps),
    sent: sentMessages(steps),
    callsTruncated: attempt.toolStepsTruncated === true,
    ...(attempt.reasoningMs === undefined ? {} : { reasoningMs: attempt.reasoningMs }),
    plan: planTasks(attempt.tasks, live),
  };
}

/** A task's running words are for a turn that runs; after it, the task is named plainly. */
function planTasks(
  tasks: ReadonlyArray<ThreadTaskProgress> | undefined,
  live: boolean,
): ReadonlyArray<PlanTask> {
  return (tasks ?? []).map((task) => {
    const running = task.state === "running";
    return {
      id: task.taskId,
      state: running && !live ? "unfinished" : task.state,
      text: running && live ? (task.runningSummary ?? task.summary) : task.summary,
    };
  });
}

type ActivityEntry =
  | {
      readonly kind: "call";
      readonly toolCallId: string;
      readonly name: string;
      readonly state: "started" | "running" | "completed" | "failed";
      readonly summary?: string | undefined;
      readonly argument?: string | undefined;
      readonly timing?: ThreadCallTiming | undefined;
    }
  | { readonly kind: "review"; readonly summary: string; readonly decision: ReviewDecision };

/** A step Shield answered is Shield's decision, not the provider's call. */
function toolStepEntry(step: ThreadToolStep): ActivityEntry {
  return step.shield === undefined
    ? {
        kind: "call",
        toolCallId: step.toolCallId,
        name: step.toolName,
        state: step.state,
        summary: step.summary,
        timing: step.timing,
      }
    : { kind: "review", summary: step.summary ?? step.toolName, decision: step.shield };
}

function callsAndReviews(
  entries: ReadonlyArray<ActivityEntry>,
  live: boolean,
): Pick<TurnActivity, "calls" | "reviews"> {
  const calls: ToolCall[] = [];
  const reviews: TurnReview[] = [];
  for (const entry of entries) {
    if (entry.kind === "review") {
      reviews.push({
        callsBefore: calls.length,
        summary: entry.summary,
        decision: entry.decision,
      });
      continue;
    }
    // A denied call never ran: its word says so, which leaves the reason to say.
    const denied = toolCallDenied(entry);
    const ran = denied ? undefined : completedCallDurationMs(entry.timing);
    calls.push({
      toolCallId: entry.toolCallId,
      name: entry.name,
      status: callStatus(entry, live),
      summary: (denied ? deniedCallReason(entry.summary ?? "") : entry.summary) ?? "",
      ...(entry.argument === undefined ? {} : { argument: entry.argument }),
      ...(ran === undefined
        ? {}
        : { timing: tShared(callTimingLabel(ran.durationMs, ran.waitedMs)) }),
    });
  }
  return { calls, reviews };
}

function keptApps(
  steps: ReadonlyArray<{
    readonly toolCallId: string;
    readonly toolName: string;
    readonly connectorApp?: unknown;
  }>,
): ReadonlyArray<TurnConnectorApp> {
  return steps.flatMap((step) =>
    step.connectorApp === undefined
      ? []
      : [{ toolCallId: step.toolCallId, toolName: step.toolName }],
  );
}

function sentMessages(
  steps: ReadonlyArray<Pick<ThreadToolStep, "sentMessages">>,
): ReadonlyArray<ThreadSentMessageReceipt> {
  return steps.flatMap((step) => step.sentMessages ?? []);
}

/**
 * A call its turn left unfinished is not still running, and it did not fail
 * either; nor did one the person's Stop ended, or one that was denied and never ran.
 */
function callStatus(
  call: { readonly state: string; readonly summary?: string | undefined },
  live: boolean,
): ToolCallStatus {
  if (call.state === "completed") return "done";
  if (call.state === "failed") {
    if (toolCallDenied(call)) return "denied";
    return toolCallStopped(call) ? "stopped" : "failed";
  }
  return live ? "running" : "unfinished";
}

export function isLiveFolderTurn(turn: FolderTurnState): boolean {
  return turn.status === "accepted" || turn.status === "running" || turn.status === "waiting";
}

/** Whether its calls and tasks still run: a turn cut off mid-way waits for the person without them. */
export function folderTurnRuns(turn: FolderTurnState): boolean {
  return isLiveFolderTurn(turn) && turn.failure === undefined;
}

export function folderTurnActivity(turn: FolderTurnState): TurnActivity {
  const live = folderTurnRuns(turn);
  return {
    ...callsAndReviews((turn.toolSteps ?? []).map(toolStepEntry), live),
    apps: keptApps(turn.toolSteps ?? []),
    sent: sentMessages(turn.toolSteps ?? []),
    callsTruncated: turn.toolStepsTruncated === true,
    ...(turn.reasoningMs === undefined ? {} : { reasoningMs: turn.reasoningMs }),
    plan: planTasks(turn.tasks, live),
    ...(turn.wroteFiles === undefined || turn.wroteFiles.paths.length === 0
      ? {}
      : {
          files: {
            files: turn.wroteFiles.paths.map((path) => ({ path })),
            total: turn.wroteFiles.paths.length,
            truncated: turn.wroteFiles.truncated,
          },
        }),
  };
}

/** `live` says its calls still run, which needs the turn's place in its page (`isCheckoutTurnUnderWay`). */
export function checkoutTurnActivity(
  turn: MobileCheckoutConversationTurn,
  live: boolean,
): TurnActivity {
  const changed = turn.changedFiles;
  const calls = turn.steps.flatMap((step) => (step.kind === "tool" ? [step] : []));
  return {
    ...callsAndReviews(
      turn.steps.map((step): ActivityEntry =>
        step.kind === "review"
          ? { kind: "review", summary: step.summary, decision: step.decision }
          : {
              kind: "call",
              toolCallId: step.toolCallId,
              name: step.toolName,
              state: step.state,
              summary: step.summary,
              argument: step.argument,
              timing: step.timing,
            },
      ),
      live,
    ),
    apps: keptApps(calls),
    sent: sentMessages(calls),
    callsTruncated: turn.stepsTruncated,
    ...(turn.reasoningMs === undefined ? {} : { reasoningMs: turn.reasoningMs }),
    plan: [],
    ...(changed === undefined || changed.total === 0
      ? {}
      : {
          files: {
            files: changed.files.map(({ path, repository, insertions, deletions, binary }) => ({
              path,
              ...(repository === undefined ? {} : { repository }),
              ...(binary === true ? { binary: true as const } : { insertions, deletions }),
            })),
            total: changed.total,
            truncated: changed.truncated,
          },
        }),
  };
}

export interface TurnSubagent {
  readonly id: string;
  readonly task: string;
  readonly summary: string;
  readonly status: string;
  readonly working: boolean;
  readonly updatedAt: string;
}

/** The provider's own subagents, as the running turn observed them. */
export function turnSubagents(turn: FolderTurnState): ReadonlyArray<TurnSubagent> {
  return (turn.childObservations?.children ?? []).map((child) => ({
    id: String(child.childAgentId),
    task: child.task ?? "",
    summary: child.finalSummary ?? child.latestSummary,
    status: child.lifecycleStatus,
    working: ["starting", "running", "waiting"].includes(child.lifecycleStatus),
    updatedAt: child.updatedAt,
  }));
}
