import type {
  ThreadBoardPullRequestSummary,
  ThreadLiveStep,
  ThreadTurnProgress,
} from "@octant/contracts";
import { hasTurnStop } from "@octant/domain/sidebar-thread-status-policy";
import {
  WORKER_STATE_PRESENTATION,
  type WorkerPresentationState,
} from "@octant/theme/work-presentation";
import { coordinatorChoiceNote, workerStanding } from "../agents/coordinatorWorkers";
import { liveStepWords } from "../projects/liveStepWords";
import { threadStatusCount } from "../projects/threadRowState";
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
  | "directorThreadId"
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
  | "turnProgress"
  | "liveStep"
  | "updatedAt"
  | "createdAt"
>;

/** How far a running worker is: "2 of 5" of its own task list, and the step in hand. */
export interface CoordinatorWorkerProgress {
  readonly count: string;
  readonly step: string;
}

export interface CoordinatorWorkerRow {
  readonly threadId: string;
  readonly title: string;
  readonly projectId: CoordinatorWorkerSource["projectId"];
  /** A person put this thread here. The coordinator did not start it. */
  readonly directed?: true;
  /** The Project's name, for a worker outside its coordinator's own Project alone. */
  readonly projectName?: string;
  readonly state: CoordinatorWorkerState;
  readonly modelLabel: string;
  /**
   * The review flow the worker was started with, by name. The Workers panel
   * shows it on the worker's row; a proposal's card and a transcript card do
   * not.
   */
  readonly flow?: string;
  /** For the person alone: no roster and no wake tells the coordinator's agent. */
  readonly progress?: CoordinatorWorkerProgress;
  /** Optional inline waiting reason from host-recorded assignment facts (flat text, no callout). */
  readonly waitingReason?: string;
  readonly pullRequest?: ThreadBoardPullRequestSummary;
  /** Its pull requests that are neither merged nor closed; absent when it has none. */
  readonly openPullRequests?: ReadonlyArray<ThreadBoardPullRequestSummary["identity"]>;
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
 * A running worker's progress down the task list its agent keeps. Without a
 * list there is none, and its state says it all: the steps it has run do not
 * say how many are left.
 */
export function coordinatorWorkerProgress(
  state: CoordinatorWorkerState,
  live: {
    readonly turnProgress?: ThreadTurnProgress | undefined;
    readonly liveStep?: ThreadLiveStep | undefined;
  },
): { readonly progress?: CoordinatorWorkerProgress } {
  const total = live.turnProgress?.total;
  if (state !== "working" || total === undefined) return {};
  return {
    progress: {
      count: `${String(live.turnProgress?.completed ?? 0)} of ${String(total)}`,
      // Between two steps the agent thinks, as its sidebar row says.
      step: live.liveStep === undefined ? "Thinking" : liveStepWords(live.liveStep),
    },
  };
}

/** Whether the coordinator directs this thread: it started it, or a person put it there. */
export function directsThread(
  coordinatorThreadId: string,
  thread: { readonly coordinatorThreadId?: string; readonly directorThreadId?: string },
): boolean {
  return String(thread.coordinatorThreadId ?? thread.directorThreadId) === coordinatorThreadId;
}

/**
 * The threads a coordinator directs from the window's checkout thread list, newest change
 * first. The Agents tool's Workers section reads the same list; a worker this
 * window cannot see is never listed.
 */
export function coordinatorWorkerRows(
  threads: ReadonlyArray<CoordinatorWorkerSource>,
  coordinatorThreadId: string,
  modelLabel: (thread: CoordinatorWorkerSource) => string,
): ReadonlyArray<CoordinatorWorkerRow> {
  return threads
    .filter((thread) => directsThread(coordinatorThreadId, thread))
    .map((thread): CoordinatorWorkerRow => {
      const pullRequests = thread.pullRequestSummaries?.items ?? [];
      const [pullRequest] = pullRequests;
      const openPullRequests = pullRequests
        .filter(({ state: standing }) => standing !== "merged" && standing !== "closed")
        .map(({ identity }) => identity);
      const state = coordinatorWorkerState(thread);
      return {
        threadId: String(thread.threadId),
        title: thread.title,
        projectId: thread.projectId,
        ...(thread.coordinatorThreadId === undefined ? { directed: true as const } : {}),
        state,
        // A fallback or an override says why beside the model, as the Agents
        // dock's worker row does.
        modelLabel: [modelLabel(thread), coordinatorChoiceNote(thread.coordinatorChoice)]
          .filter((part): part is string => part !== undefined)
          .join(" · "),
        ...(thread.coordinatorFlow === undefined ? {} : { flow: thread.coordinatorFlow }),
        ...coordinatorWorkerProgress(state, thread),
        ...(pullRequest === undefined ? {} : { pullRequest }),
        ...(openPullRequests.length === 0 ? {} : { openPullRequests }),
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

/** The workers in hand: those that wait for the person, then those at work. */
export function activeCoordinatorWorkers(
  rows: ReadonlyArray<CoordinatorWorkerRow>,
): ReadonlyArray<CoordinatorWorkerRow> {
  return (["needs-you", "working"] as const).flatMap((state) =>
    rows.filter((row) => row.state === state),
  );
}

/** "3 workers". */
export function coordinatorWorkerCount(count: number): string {
  return count === 1 ? "1 worker" : `${String(count)} workers`;
}

/**
 * Where several workers stand together: the state that matters most, for the
 * mark, and how many are in each ("1 needs you, 2 working"). Workers that all
 * stand alike say it in the one word a worker of its own does.
 */
export function coordinatorWorkersStanding(rows: ReadonlyArray<CoordinatorWorkerRow>): {
  readonly state: CoordinatorWorkerState;
  readonly words: string;
} {
  const counted = COORDINATOR_WORKER_SECTION_ORDER.map((state) => ({
    state,
    count: rows.filter((row) => row.state === state).length,
  })).filter(({ count }) => count > 0);
  const state = counted[0]?.state ?? "idle";
  const alike = counted.length < 2 && state !== "needs-you";
  return {
    state,
    words: alike
      ? WORKER_STATE_PRESENTATION[state].label
      : counted
          .map((group) =>
            group.state === "needs-you"
              ? threadStatusCount("attention", group.count)
              : `${String(group.count)} ${WORKER_STATE_PRESENTATION[group.state].label.toLowerCase()}`,
          )
          .join(", "),
  };
}
