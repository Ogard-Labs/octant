import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts";
import type { Todo, TodoThreadLink } from "@octant/contracts/todos";
import {
  NEEDS_YOU_PRESENTATION,
  PULL_REQUEST_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import type { ThreadNavigationItem } from "../shell/navigationModel";

/** What a to-do row says about the newest thread started from it. */
export type TodoThreadPhase = "running" | "waiting" | "pull-request" | "done" | "started";

export interface TodoThreadState {
  readonly phase: TodoThreadPhase;
  readonly label: string;
  /** The state's mark in the shared state table; a thread that has only started has none. */
  readonly mark?: Pick<StatusPresentation, "glyph" | "tone">;
  readonly title: string;
}

export function todoThreadKey(link: {
  readonly hostId: string;
  readonly mode: ThreadRoute;
  readonly threadId: TodoThreadLink["threadId"] | string;
}): string {
  return `${link.hostId}:${link.mode}:${String(link.threadId)}`;
}

/**
 * The row's badge is read from each thread host's navigation rows, including
 * already-authorized paired hosts. Live activity outranks a legacy mark so
 * a thread waiting on the person cannot be mistaken for a settled one.
 */
export function todoThreadState(row: ThreadNavigationItem): TodoThreadState {
  const title = row.title;
  if (row.activity === "attention" || row.awaitingKind !== undefined) {
    const { label, ...mark } = NEEDS_YOU_PRESENTATION[row.awaitingKind ?? "approval"];
    return { phase: "waiting", label, mark, title };
  }
  if (row.activity === "working") {
    const { label, ...mark } = THREAD_STATUS_PRESENTATION.working;
    return { phase: "running", label, mark, title };
  }
  if (row.completedAt !== undefined || row.markedDone === true || row.workDone === true) {
    const { label, ...mark } = THREAD_STATUS_PRESENTATION.done;
    return { phase: "done", label, mark, title };
  }
  const pullRequest = row.pullRequests?.items[0];
  if (pullRequest !== undefined) {
    return {
      phase: "pull-request",
      label: `PR #${String(pullRequest.identity.number)}`,
      mark: PULL_REQUEST_PRESENTATION[pullRequest.state],
      title,
    };
  }
  return { phase: "started", label: "Started", title };
}

/** The thread rows of every mode, by mode and thread id. */
export function todoThreadStates(
  hostId: string | undefined,
  rows: ReadonlyArray<{
    readonly mode: ThreadRoute;
    readonly hostId?: string;
    readonly rows: ReadonlyArray<ThreadNavigationItem>;
  }>,
): ReadonlyMap<string, TodoThreadState> {
  const states = new Map<string, TodoThreadState>();
  for (const group of rows) {
    const rowHostId = group.hostId ?? hostId;
    if (rowHostId === undefined) continue;
    for (const row of group.rows) {
      states.set(
        todoThreadKey({ hostId: rowHostId, mode: group.mode, threadId: row.threadId }),
        todoThreadState(row),
      );
    }
  }
  return states;
}

export function newestTodoThread(todo: Todo): TodoThreadLink | undefined {
  return todo.threads[todo.threads.length - 1];
}

/** Where Start can take a to-do: Chat, or one of this host's active Projects. */
export type TodoStartTarget =
  | { readonly kind: typeof THREAD_ROUTE.text }
  | {
      readonly kind: "project";
      readonly projectId: string;
      readonly name: string;
      readonly hostId?: string;
    };
