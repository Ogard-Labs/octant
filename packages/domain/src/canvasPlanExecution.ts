import type {
  CanvasPlanBlock,
  CanvasPlanTask,
  CanvasPlanTaskId,
  CanvasVersion,
} from "@octant/contracts/canvas";
import { canvasPlanDependencyOrder } from "./canvasPlanGanttLayout";
import { CanvasPolicyRejected, validateCanvasPlanGraph } from "./canvasPolicy";

// These bound one reviewed selection. Canvas keeps its larger editing limits.
const MAX_TASKS = 20;
const MAX_PREREQUISITES = 8;
export const CODE_PLAN_WORKER_COUNTS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];
export const CODE_PLAN_DEFAULT_WORKERS = 3;

export type CanvasPlanRevision = Pick<CanvasVersion, "versionId" | "sequence">;

export interface CanvasPlanTaskPreview {
  readonly task: CanvasPlanTask;
  readonly state: "ready" | "queued" | "waiting" | "blocked" | "doing" | "done";
  readonly waitingOn: ReadonlyArray<CanvasPlanTaskId>;
}

export type CanvasPlanExecutionPreview =
  | { readonly kind: "unavailable" }
  | { readonly kind: "stale" }
  | { readonly kind: "invalid"; readonly message: string }
  | {
      readonly kind: "preview";
      readonly tasks: ReadonlyArray<CanvasPlanTaskPreview>;
      /** All dependency-ready tasks, including those beyond the chosen limit. */
      readonly readyCount: number;
      readonly concurrentCount: number;
      readonly queuedCount: number;
      readonly waitingCount: number;
    };

/** Dependency readiness on one saved plan. This neither admits nor assigns workers. */
export function previewCanvasPlanExecution(
  block: CanvasPlanBlock,
  selected: CanvasPlanRevision,
  head: CanvasPlanRevision | undefined,
  workers = CODE_PLAN_DEFAULT_WORKERS,
): CanvasPlanExecutionPreview {
  if (head === undefined) return { kind: "unavailable" };
  if (selected.versionId !== head.versionId || selected.sequence !== head.sequence) {
    return { kind: "stale" };
  }
  if (!CODE_PLAN_WORKER_COUNTS.includes(workers)) {
    return { kind: "invalid", message: "Choose a whole number of Agents from 1 to 8." };
  }

  // Check every edge, including those on completed tasks, before deriving any rows.
  try {
    validateCanvasPlanGraph(block);
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) return { kind: "invalid", message: error.message };
    throw error;
  }
  if (block.tasks.length > MAX_TASKS) {
    return {
      kind: "invalid",
      message: `This plan has ${block.tasks.length} tasks. Review a smaller plan with at most ${MAX_TASKS}.`,
    };
  }
  for (const task of block.tasks) {
    const dependencies = task.dependsOn ?? [];
    if (dependencies.length > MAX_PREREQUISITES) {
      return {
        kind: "invalid",
        message: `${task.taskId} has ${dependencies.length} prerequisites. Review a smaller plan with at most ${MAX_PREREQUISITES} per task.`,
      };
    }
    const repeated = dependencies.find((id, index) => dependencies.indexOf(id) !== index);
    if (repeated !== undefined) {
      return {
        kind: "invalid",
        message: `${task.taskId} lists ${repeated} twice. Keep each prerequisite only once.`,
      };
    }
  }

  const states = new Map<CanvasPlanTaskId, CanvasPlanTaskPreview["state"]>();
  let readyCount = 0;
  const tasks = canvasPlanDependencyOrder(block.tasks).map((task): CanvasPlanTaskPreview => {
    const waitingOn = (task.dependsOn ?? []).filter((id) => states.get(id) !== "done");
    // A marked blocker holds its descendants. Doing and done already have
    // their own disposition, even if a person has since reopened an earlier task.
    let state: CanvasPlanTaskPreview["state"];
    if (task.status !== "todo") state = task.status;
    else if (waitingOn.some((id) => states.get(id) === "blocked")) state = "blocked";
    else if (waitingOn.length > 0) state = "waiting";
    else {
      readyCount += 1;
      state = readyCount <= workers ? "ready" : "queued";
    }
    states.set(task.taskId, state);
    return { task, state, waitingOn };
  });
  const concurrentCount = Math.min(readyCount, workers);
  return {
    kind: "preview",
    tasks,
    readyCount,
    concurrentCount,
    queuedCount: readyCount - concurrentCount,
    waitingCount: tasks.filter((row) => row.state === "waiting").length,
  };
}
