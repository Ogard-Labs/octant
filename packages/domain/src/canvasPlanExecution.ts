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
export const CODE_PLAN_DEFAULT_WORKERS = 3;

export type CanvasPlanRevision = Pick<CanvasVersion, "versionId" | "sequence">;

export interface CanvasPlanTaskPreview {
  readonly task: CanvasPlanTask;
  readonly state: "ready" | "waiting" | "blocked" | "doing" | "done";
  readonly waitingOn: ReadonlyArray<CanvasPlanTaskId>;
}

export type CanvasPlanExecutionPreview =
  | { readonly kind: "unavailable" }
  | { readonly kind: "stale" }
  | { readonly kind: "invalid"; readonly message: string }
  | {
      readonly kind: "preview";
      readonly tasks: ReadonlyArray<CanvasPlanTaskPreview>;
      readonly readyCount: number;
    };

/** Dependency readiness on one saved plan. This neither admits nor assigns workers. */
export function previewCanvasPlanExecution(
  block: CanvasPlanBlock,
  selected: CanvasPlanRevision,
  head: CanvasPlanRevision | undefined,
): CanvasPlanExecutionPreview {
  if (head === undefined) return { kind: "unavailable" };
  if (selected.versionId !== head.versionId || selected.sequence !== head.sequence) {
    return { kind: "stale" };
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
  const tasks = canvasPlanDependencyOrder(block.tasks).map((task): CanvasPlanTaskPreview => {
    const waitingOn = (task.dependsOn ?? []).filter((id) => states.get(id) !== "done");
    // A marked blocker holds its descendants. Doing and done already have
    // their own disposition, even if a person has since reopened an earlier task.
    let state: CanvasPlanTaskPreview["state"];
    if (task.status !== "todo") state = task.status;
    else if (waitingOn.some((id) => states.get(id) === "blocked")) state = "blocked";
    else state = waitingOn.length === 0 ? "ready" : "waiting";
    states.set(task.taskId, state);
    return { task, state, waitingOn };
  });
  return {
    kind: "preview",
    tasks,
    readyCount: tasks.filter((row) => row.state === "ready").length,
  };
}
