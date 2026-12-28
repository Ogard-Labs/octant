import type { ThreadBoardPullRequestSummary } from "@octant/contracts";
import { hasTurnStop } from "@octant/domain/sidebar-thread-status-policy";
import type { WorkerPresentationState } from "@octant/theme/work-presentation";
import { coordinatorChoiceNote, workerStanding } from "../agents/coordinatorWorkers";
import { checkoutThreadActivity } from "../shell/shellModeRouting";
import type { CheckoutThreadNavigationItem } from "./useCheckoutThreadController";

/**
 * Where a worker stands (docs/design/workspace.md#coordinators). It is read
 * from the same host facts the sidebar status uses, never from agent text, and
 * its mark and word are the shared state table's (`WORKER_STATE_PRESENTATION`).
 */
export type CoordinatorWorkerState = WorkerPresentationState;

/** The thread facts the panel reads; the window's checkout thread list carries them. */
export type CoordinatorWorkerSource = Pick<
  CheckoutThreadNavigationItem,
  | "threadId"
  | "title"
  | "projectId"
  | "providerInstanceId"
  | "lifecycle"
  | "coordinatorThreadId"
  | "completedAt"
  | "markedDone"
  | "executing"
  | "awaitingInput"
  | "followUp"
  | "unread"
  | "latestTurnFailed"
  | "limited"
  | "pullRequestSummaries"
  | "modelId"
  | "coordinatorChoice"
  | "coordinatorFlow"
  | "updatedAt"
  | "createdAt"
>;

export interface CoordinatorWorkerRow {
  readonly threadId: string;
  readonly title: string;
  readonly projectId: CoordinatorWorkerSource["projectId"];
  readonly state: CoordinatorWorkerState;
  readonly modelLabel: string;
  /**
   * The review flow the worker was started with, by name. The Workers panel
   * shows it on the worker's row; a proposal's card and a transcript card do
   * not.
   */
  readonly flow?: string;
  readonly pullRequest?: ThreadBoardPullRequestSummary;
  readonly updatedAt?: string;
  readonly createdAt?: string;
}

/**
 * A Code worker's standing, as every list of workers reads it. A turn that
 * failed is Failed, and one that met a usage limit is not Finished, however
 * unread it is.
 */
export function coordinatorWorkerState(thread: CoordinatorWorkerSource): CoordinatorWorkerState {
  const activity = checkoutThreadActivity(thread);
  return workerStanding({
    activity: activity === "unread" && hasTurnStop(thread) ? "idle" : activity,
    settled: thread.completedAt !== undefined || thread.markedDone === true,
    failed: thread.latestTurnFailed === true,
    pullRequests: thread.pullRequestSummaries?.items,
  });
}

/**
 * The coordinator's workers from the window's checkout thread list, newest change
 * first. The Agents tool's Workers section reads the same list; a worker this
 * window cannot see is never listed.
 */
export function coordinatorWorkerRows(
  threads: ReadonlyArray<CoordinatorWorkerSource>,
  coordinatorThreadId: string,
  modelLabel: (thread: CoordinatorWorkerSource) => string,
): ReadonlyArray<CoordinatorWorkerRow> {
  return threads
    .filter(
      (thread) =>
        thread.coordinatorThreadId !== undefined &&
        String(thread.coordinatorThreadId) === coordinatorThreadId,
    )
    .map((thread): CoordinatorWorkerRow => {
      const pullRequest = thread.pullRequestSummaries?.items[0];
      return {
        threadId: String(thread.threadId),
        title: thread.title,
        projectId: thread.projectId,
        state: coordinatorWorkerState(thread),
        // A fallback or an override says why beside the model, as the Agents
        // dock's worker row does.
        modelLabel: [modelLabel(thread), coordinatorChoiceNote(thread.coordinatorChoice)]
          .filter((part): part is string => part !== undefined)
          .join(" · "),
        ...(thread.coordinatorFlow === undefined ? {} : { flow: thread.coordinatorFlow }),
        ...(pullRequest === undefined ? {} : { pullRequest }),
        ...(thread.updatedAt === undefined ? {} : { updatedAt: String(thread.updatedAt) }),
        ...(thread.createdAt === undefined ? {} : { createdAt: thread.createdAt }),
      };
    })
    .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

/** The panel's sections, in order; the last one is folded. */
export const COORDINATOR_WORKER_SECTION_ORDER = [
  "needs-you",
  "failed",
  "working",
  "finished",
  "idle",
  "in-review",
  "settled",
] as const satisfies ReadonlyArray<CoordinatorWorkerState>;
