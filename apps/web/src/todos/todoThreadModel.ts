import type { OctantMode } from "@octant/contracts";
import type { Todo, TodoThreadLink } from "@octant/contracts/todos";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

/** What a to-do row says about the newest thread started from it. */
export type TodoThreadPhase = "running" | "waiting" | "pull-request" | "done" | "started";

export interface TodoThreadState {
  readonly phase: TodoThreadPhase;
  readonly label: string;
  readonly title: string;
}

export function todoThreadKey(link: {
  readonly hostId: string;
  readonly mode: OctantMode;
  readonly threadId: TodoThreadLink["threadId"] | string;
}): string {
  return `${link.hostId}:${link.mode}:${String(link.threadId)}`;
}

/**
 * The row's badge is read from each thread host's navigation rows, including
 * already-authorized paired hosts. Live activity outranks a legacy mark so
 * a thread waiting on the person cannot be mistaken for a settled one.
 */
export function todoThreadState(row: ChatThreadNavigationItem): TodoThreadState {
  const title = row.title;
  if (row.activity === "attention" || row.awaitingKind !== undefined) {
    return { phase: "waiting", label: "Waiting on you", title };
  }
  if (row.activity === "working") return { phase: "running", label: "Running", title };
  if (row.completedAt !== undefined || row.markedDone === true || row.workDone === true) {
    return { phase: "done", label: "Settled", title };
  }
  const pullRequest = row.pullRequests?.items[0];
  if (pullRequest !== undefined) {
    return {
      phase: "pull-request",
      label: `PR #${String(pullRequest.identity.number)}`,
      title,
    };
  }
  return { phase: "started", label: "Started", title };
}

/** The thread rows of every mode, by mode and thread id. */
export function todoThreadStates(
  hostId: string | undefined,
  rows: ReadonlyArray<{
    readonly mode: OctantMode;
    readonly hostId?: string;
    readonly rows: ReadonlyArray<ChatThreadNavigationItem>;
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
  | { readonly kind: "chat" }
  | {
      readonly kind: "project";
      readonly projectId: string;
      readonly name: string;
      readonly hostId?: string;
    };
