import type { ThreadWithoutFolder, ThreadId, FolderlessThreadView } from "@octant/contracts";
import type { FolderlessThreadService } from "./folderlessThreadService";
import type { PersistenceService } from "../persistence/persistenceService";

/**
 * Opening a conversation as the person does not grant it to a tool or a
 * background task. Check the durable choice before loading any transcript,
 * including on recovery when there is no longer an initiating request.
 */
export function readToolEnabledThreadWithoutFolder(
  persistence: Pick<PersistenceService, "readThreadWithoutFolder">,
  threadId: ThreadId,
): ThreadWithoutFolder | undefined {
  const thread = persistence.readThreadWithoutFolder(threadId);
  return thread?.toolsOff === true ? undefined : thread;
}

export function readToolEnabledChatView(
  persistence: Pick<PersistenceService, "readThreadWithoutFolder" | "readFolderlessThreadView">,
  threadId: ThreadId,
  service?: Pick<FolderlessThreadService, "read">,
): FolderlessThreadView | undefined {
  if (readToolEnabledThreadWithoutFolder(persistence, threadId) === undefined) return undefined;
  // Consumers issuing commands need the service's journal-head version.
  return service === undefined
    ? persistence.readFolderlessThreadView(threadId)
    : service.read(threadId);
}
