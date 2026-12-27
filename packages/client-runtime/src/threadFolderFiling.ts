import {
  MAX_THREAD_FOLDER_PROPOSAL_THREADS,
  type ThreadFolder,
  type ThreadFolderCommand,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import {
  threadFolderNameKey,
  type ThreadFolderFilingStep,
} from "@octant/domain/thread-folder-catalog";

/**
 * What a list is told to take a step's threads, one command after another. The
 * folder is made first where the list has none of the name; the answer to that
 * names it. `undefined` when the folder has gone meanwhile.
 */
export async function takeThreadFolderFilingStep(
  step: ThreadFolderFilingStep,
  send: (command: ThreadFolderCommand) => Promise<ThreadFolderState>,
): Promise<ThreadFolder["id"] | "taken-out" | undefined> {
  const { mode, into } = step;
  if (into.kind === "none") {
    for (const threadId of step.threadIds) await send({ kind: "unassign-thread", mode, threadId });
    return "taken-out";
  }
  let folderId = into.kind === "folder" ? into.folderId : undefined;
  if (into.kind === "make") {
    const { name, icon, colour } = into;
    const list = await send({ kind: "create-folder", mode, name, icon, colour });
    // The newest of the name, where another device made one just before.
    folderId = list.folders
      .filter((folder) => threadFolderNameKey(folder.name) === threadFolderNameKey(name))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .at(-1)?.id;
  }
  if (folderId === undefined) return undefined;
  for (let at = 0; at < step.threadIds.length; at += MAX_THREAD_FOLDER_PROPOSAL_THREADS) {
    const threadIds = step.threadIds.slice(at, at + MAX_THREAD_FOLDER_PROPOSAL_THREADS);
    await send({ kind: "assign-threads", mode, threadIds, folderId });
  }
  return folderId;
}
