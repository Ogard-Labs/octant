import { decodeProjectId, decodeThreadId } from "@octant/contracts";
import type { OctantMode } from "@octant/contracts/modes";
import type { ThreadPaneTarget } from "../shell/threadSurface";

export interface UsageSubjectOpeners {
  readonly selectThread: (mode: OctantMode, threadId: string) => void;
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
  if (subjectType === "work-thread") {
    openers.selectThread("work", subjectId);
    return true;
  }
  if (subjectType === "code-thread") {
    openers.selectThread("code", subjectId);
    return true;
  }
  if (subjectType !== "chat-thread") return false;
  if (openers.listedFolderlessThreadIds.has(subjectId)) {
    openers.selectThread("chat", subjectId);
    return true;
  }
  const row = openers.folderlessThreadRow(subjectId);
  const projectId = row?.projectId === undefined ? undefined : decodeProjectId(row.projectId);
  const title = row?.title ?? "Thread";
  void openers.openArchivedThread({ id: decodeThreadId(subjectId), title, projectId });
  return true;
}
