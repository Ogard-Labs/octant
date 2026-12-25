import type { ThreadBoardPullRequestSummary } from "@octant/contracts";
import { coordinatorChoiceNote } from "../agents/coordinatorWorkers";
import { codeThreadActivity } from "../shell/shellModeRouting";
import type { CodeThreadNavigationItem } from "./useCodeController";

/**
 * Where a worker stands, in the words the Workers panel and a transcript card
 * use (docs/design/workspace.md#coordinators). It is read from the same host
 * facts the sidebar status uses, never from agent text.
 */
export type CoordinatorWorkerState = "needs-you" | "working" | "idle" | "in-review" | "settled";

export const COORDINATOR_WORKER_STATE_WORDS: Readonly<Record<CoordinatorWorkerState, string>> = {
  "needs-you": "Needs you",
  working: "Working",
  idle: "Idle",
  "in-review": "In review",
  settled: "Settled",
};

/** The thread facts the panel reads; the window's Code thread list carries them. */
export type CoordinatorWorkerSource = Pick<
  CodeThreadNavigationItem,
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

/** An open PR can be under review. Only the host can settle its thread. */
export function coordinatorWorkerState(thread: CoordinatorWorkerSource): CoordinatorWorkerState {
  const activity = codeThreadActivity(thread);
  if (activity === "attention") return "needs-you";
  if (activity === "working") return "working";
  if (thread.completedAt !== undefined || thread.markedDone === true) return "settled";
  return thread.pullRequestSummaries?.items.some(
    (pullRequest) => pullRequest.state !== "merged" && pullRequest.state !== "closed",
  )
    ? "in-review"
    : "idle";
}

/**
 * The coordinator's workers from the window's Code thread list, newest change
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

export interface CoordinatorWorkerSections {
  readonly needsYou: ReadonlyArray<CoordinatorWorkerRow>;
  /** Working and idle workers that still belong on the active list. */
  readonly working: ReadonlyArray<CoordinatorWorkerRow>;
  readonly inReview: ReadonlyArray<CoordinatorWorkerRow>;
  readonly settled: ReadonlyArray<CoordinatorWorkerRow>;
}

export function coordinatorWorkerSections(
  rows: ReadonlyArray<CoordinatorWorkerRow>,
): CoordinatorWorkerSections {
  return {
    needsYou: rows.filter((row) => row.state === "needs-you"),
    working: rows.filter((row) => row.state === "working" || row.state === "idle"),
    inReview: rows.filter((row) => row.state === "in-review"),
    settled: rows.filter((row) => row.state === "settled"),
  };
}
