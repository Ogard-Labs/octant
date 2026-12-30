import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { resolveSidebarThreadStatus } from "@octant/domain/sidebar-thread-status-policy";
import {
  threadRowActivity,
  threadRowStatusInput,
  type ThreadNavigationItem,
} from "./navigationModel";

/**
 * The one rule behind the sidebar's To review count and the Review page's
 * list, so the number and the rows can never disagree.
 */
export function isWaitingForReview(thread: ThreadNavigationItem): boolean {
  return (
    thread.shelf === undefined && threadRowActivity(thread) !== "working" && thread.unread === true
  );
}

/**
 * A turn that ended and that the person has not opened since. The sidebar's
 * Finished group and Home's Finished both ask this, so they list the same
 * threads; a resting thread is on neither.
 */
export function isFinishedThread(thread: ThreadNavigationItem): boolean {
  return (
    thread.shelf === undefined &&
    resolveSidebarThreadStatus(threadRowStatusInput(thread)) === "unread"
  );
}

/** A thread whose row in the sidebar says Failed: its latest turn did, and nothing came after it. */
export function isFailedThread(thread: ThreadNavigationItem): boolean {
  return (
    thread.shelf === undefined &&
    resolveSidebarThreadStatus(threadRowStatusInput(thread)) === "failed"
  );
}

interface ListedRow {
  readonly mode: ThreadRoute;
  readonly thread: ThreadNavigationItem;
}

/**
 * The window's rows the sidebar counts as Finished, for Home, which lists the
 * same threads: a worker the sidebar leaves out is on neither.
 */
export function sidebarFinishedThreads<Row extends ListedRow>(
  rows: ReadonlyArray<Row>,
  checkoutSidebarThreads: ReadonlyArray<ThreadNavigationItem>,
): ReadonlyArray<Row> {
  return sidebarRows(rows, checkoutSidebarThreads, isFinishedThread);
}

/** The window's rows the sidebar says Failed on, by the same rule. */
export function sidebarFailedThreads<Row extends ListedRow>(
  rows: ReadonlyArray<Row>,
  checkoutSidebarThreads: ReadonlyArray<ThreadNavigationItem>,
): ReadonlyArray<Row> {
  return sidebarRows(rows, checkoutSidebarThreads, isFailedThread);
}

function sidebarRows<Row extends ListedRow>(
  rows: ReadonlyArray<Row>,
  checkoutSidebarThreads: ReadonlyArray<ThreadNavigationItem>,
  belongs: (thread: ThreadNavigationItem) => boolean,
): ReadonlyArray<Row> {
  const listed = new Set(checkoutSidebarThreads.map(({ threadId }) => threadId));
  return rows.filter(
    ({ mode, thread }) =>
      belongs(thread) && (mode !== THREAD_ROUTE.checkout || listed.has(thread.threadId)),
  );
}

/** A row is running only while the host projects it as executing; a rested row never is. */
export function isRunningThread(thread: ThreadNavigationItem): boolean {
  return thread.shelf === undefined && threadRowActivity(thread) === "working";
}
