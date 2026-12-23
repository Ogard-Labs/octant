import type { CoordinatorWorkerChoice, ThreadBoardPullRequestSummary } from "@octant/contracts";
import type { WorkerPresentationState } from "@octant/theme/work-presentation";
import {
  threadRowActivity,
  type ChatThreadNavigationItem,
  type ThreadRowActivity,
} from "../shell/navigationModel";
import type { SubagentWorkerThread } from "./AgentHierarchyPanel";

/**
 * The line a worker row shows beside its model when the host did not start
 * the role's main model (docs/design/workspace.md, Coordinators): the
 * coordinator's reason for an override, else the host's reason for a fallback.
 */
export function coordinatorChoiceNote(
  choice: CoordinatorWorkerChoice | undefined,
): string | undefined {
  if (choice === undefined) return undefined;
  // A running worker the host moved on says so, whatever chose its first model.
  if (choice.move === "continued-on-fallback" && choice.reason !== undefined) {
    return `fallback: ${choice.reason}`;
  }
  if (choice.why !== undefined) return `chosen: ${choice.why}`;
  if (choice.rank === "person") return "chosen by you";
  if (choice.rank === "main" || choice.rank === "chosen") return undefined;
  return `fallback: ${choice.reason ?? "main unavailable"}`;
}

/**
 * Where a coordinator's worker stands, the one reading every list of workers
 * shares, so the Agents tool, the Workers panel and a Project's page never give
 * one worker two states. Needs you outranks everything, so a request is never
 * filed under another word. A worker whose person marked it Done, or whose pull
 * request merged or closed, is Done; one with a pull request still open is In
 * review. Settling meets no delivery target, so a worker settled without either
 * is Settled, never Done.
 */
export function workerStanding(worker: {
  readonly activity: ThreadRowActivity;
  readonly done: boolean;
  readonly settled: boolean;
  readonly pullRequests?: ReadonlyArray<ThreadBoardPullRequestSummary> | undefined;
}): WorkerPresentationState {
  if (worker.activity === "attention") return "needs-you";
  if (worker.done) return "done";
  const pullRequests = worker.pullRequests ?? [];
  if (pullRequests.length > 0) {
    return pullRequests.some(
      (pullRequest) => pullRequest.state !== "merged" && pullRequest.state !== "closed",
    )
      ? "in-review"
      : "done";
  }
  if (worker.settled) return "put-away";
  return worker.activity === "working"
    ? "working"
    : worker.activity === "unread"
      ? "finished"
      : "idle";
}

/** A listed worker's standing, for the Agents tool and a Work coordinator's panel. */
export function listedWorkerStanding(thread: ChatThreadNavigationItem): WorkerPresentationState {
  return workerStanding({
    activity: threadRowActivity(thread),
    done: thread.markedDone === true || thread.workDone === true,
    settled: thread.completedAt !== undefined,
    pullRequests: thread.pullRequests?.items,
  });
}

/**
 * The workers a coordinator started, from the thread list a window already
 * holds, in that list's order. `undefined` for a thread that is not a
 * coordinator or has no listed workers, so the Agents tool shows no Workers
 * section and asks the host for nothing.
 *
 * Nothing here is new to the window: the same rows sit folded under the
 * coordinator in the sidebar.
 */
export function coordinatorWorkersOf(
  threads: ReadonlyArray<ChatThreadNavigationItem>,
  coordinatorThreadId: string | undefined,
  modelName?: (worker: { readonly providerInstanceId: string; readonly modelId: string }) => string,
): ReadonlyArray<SubagentWorkerThread> | undefined {
  if (coordinatorThreadId === undefined) return undefined;
  const coordinator = threads.find((thread) => thread.threadId === coordinatorThreadId);
  if (coordinator?.coordinator !== true) return undefined;
  const workers = threads
    .filter((thread) => thread.coordinatorThreadId === coordinatorThreadId)
    .map((thread): SubagentWorkerThread => {
      const note = coordinatorChoiceNote(thread.coordinatorChoice);
      // Only a worker whose model the roles chose names it; the rest run on
      // the coordinator's own model, as before roles existed.
      const model =
        thread.modelId === undefined || thread.coordinatorChoice === undefined
          ? undefined
          : (modelName?.({
              providerInstanceId: thread.providerInstanceId ?? "",
              modelId: thread.modelId,
            }) ?? thread.modelId);
      return {
        threadId: thread.threadId,
        title: thread.title,
        ...(thread.provider === undefined ? {} : { provider: thread.provider }),
        ...(model === undefined ? {} : { model }),
        ...(note === undefined ? {} : { choiceNote: note }),
        state: listedWorkerStanding(thread),
      };
    });
  return workers.length === 0 ? undefined : workers;
}
