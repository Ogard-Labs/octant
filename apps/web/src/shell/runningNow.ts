import type { OctantMode } from "@octant/contracts/modes";
import { resolveSidebarThreadStatus } from "@octant/domain/sidebar-thread-status-policy";
import {
  threadRowActivity,
  threadRowStatusInput,
  type ChatThreadNavigationItem,
} from "./navigationModel";

/**
 * The one rule behind the sidebar's To review count and the Review page's
 * list, so the number and the rows can never disagree.
 */
export function isWaitingForReview(thread: ChatThreadNavigationItem): boolean {
  return (
    thread.shelf === undefined && threadRowActivity(thread) !== "working" && thread.unread === true
  );
}

/**
 * A turn that ended and that the person has not opened since. The sidebar's
 * Finished group and Home's Finished both ask this, so they list the same
 * threads; a resting thread is on neither.
 */
export function isFinishedThread(thread: ChatThreadNavigationItem): boolean {
  return (
    thread.shelf === undefined &&
    resolveSidebarThreadStatus(threadRowStatusInput(thread)) === "unread"
  );
}

/**
 * The window's rows the sidebar counts as Finished, for Home, which lists the
 * same threads: a worker the sidebar leaves out is on neither.
 */
export function sidebarFinishedThreads<
  Row extends { readonly mode: OctantMode; readonly thread: ChatThreadNavigationItem },
>(
  rows: ReadonlyArray<Row>,
  codeSidebarThreads: ReadonlyArray<ChatThreadNavigationItem>,
): ReadonlyArray<Row> {
  const listed = new Set(codeSidebarThreads.map(({ threadId }) => threadId));
  return rows.filter(
    ({ mode, thread }) =>
      isFinishedThread(thread) && (mode !== "code" || listed.has(thread.threadId)),
  );
}

/** A row is running only while the host projects it as executing; a rested row never is. */
export function isRunningThread(thread: ChatThreadNavigationItem): boolean {
  return thread.shelf === undefined && threadRowActivity(thread) === "working";
}
