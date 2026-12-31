import { resolveSidebarThreadStatus } from "@octant/domain/sidebar-thread-status-policy";
import { threadRowStatusInput, type ThreadNavigationItem } from "./navigationModel";

/** How a turn nobody has looked at since ended. */
export type EndedThreadState = "limited" | "failed" | "unread";

export interface PaneThreadStates {
  readonly runningThreadIds: ReadonlySet<string>;
  /**
   * Threads parked on their agent's own ask, by what each asks. They are not
   * running: a pane says that the thread needs the person, as the sidebar does.
   */
  readonly needsPersonByThreadId: ReadonlyMap<
    string,
    NonNullable<ThreadNavigationItem["awaitingKind"]>
  >;
  readonly endedThreadStates: ReadonlyMap<string, EndedThreadState>;
}

/**
 * What a pane's header says about its thread, read from the thread's own row,
 * so the header and the sidebar never disagree.
 */
export function paneThreadStates(rows: Iterable<ThreadNavigationItem>): PaneThreadStates {
  const runningThreadIds = new Set<string>();
  const needsPersonByThreadId = new Map<
    string,
    NonNullable<ThreadNavigationItem["awaitingKind"]>
  >();
  const endedThreadStates = new Map<string, EndedThreadState>();
  for (const thread of rows) {
    if (thread.activity === "working") runningThreadIds.add(thread.threadId);
    else if (thread.activity === "attention" && thread.awaitingKind !== undefined) {
      needsPersonByThreadId.set(thread.threadId, thread.awaitingKind);
    }
    const status = resolveSidebarThreadStatus(threadRowStatusInput(thread));
    if (status === "limited" || status === "failed" || status === "unread") {
      endedThreadStates.set(thread.threadId, status);
    }
  }
  return { runningThreadIds, needsPersonByThreadId, endedThreadStates };
}
