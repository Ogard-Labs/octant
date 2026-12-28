import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeProjectId, decodeThreadId } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadPaneTarget } from "../shell/threadSurface";

export interface UsageSubjectOpeners {
  readonly selectThread: (mode: ThreadRoute, threadId: string) => void;
  readonly openArchivedThread: (thread: ThreadPaneTarget) => unknown;
  readonly listedFolderlessThreadIds: ReadonlySet<string>;
  readonly folderlessThreadRow: (
    threadId: string,
  ) => { readonly title: string; readonly projectId?: string | undefined } | undefined;
}

/**
 * Opens the thread a Usage row names and reports whether the subject was one.
 * Archived entries from the text endpoint may be absent from the sidebar.
 */
export function openUsageSubject(
  subjectType: string,
  subjectId: string,
  openers: UsageSubjectOpeners,
): boolean {
  if (subjectType === "thread.folder") {
    openers.selectThread(THREAD_ROUTE.folder, subjectId);
    return true;
  }
  if (subjectType === "thread.checkout") {
    openers.selectThread(THREAD_ROUTE.checkout, subjectId);
    return true;
  }
  if (subjectType !== "thread.text") return false;
  if (openers.listedFolderlessThreadIds.has(subjectId)) {
    openers.selectThread(THREAD_ROUTE.text, subjectId);
    return true;
  }
  const row = openers.folderlessThreadRow(subjectId);
  const projectId = row?.projectId === undefined ? undefined : decodeProjectId(row.projectId);
  const title = row?.title ?? "Thread";
  void openers.openArchivedThread({ id: decodeThreadId(subjectId), title, projectId });
  return true;
}
