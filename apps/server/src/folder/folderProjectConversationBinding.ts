import {
  FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE,
  FOLDER_PROJECT_CONVERSATION_BOUND_EVENT,
  decodeWorkProjectConversationBound,
  type ProjectId,
  type ThreadId,
} from "@octant/contracts";
import type { Journal } from "../persistence/journal";

/**
 * Resolves the single lasting conversation bound to a folder Project, if one has
 * been opened. Mirrors `checkout/projectConversationBinding.ts`.
 */
export function folderProjectConversationId(
  journal: { readonly replayAggregate?: Journal["replayAggregate"] },
  projectId: ProjectId,
): ThreadId | undefined {
  if (journal.replayAggregate === undefined) return undefined;
  const event = journal.replayAggregate({
    aggregateType: FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE,
    aggregateId: projectId,
    afterVersion: 0,
    limit: 1,
  })[0];
  if (event?.eventName !== FOLDER_PROJECT_CONVERSATION_BOUND_EVENT) return undefined;
  const binding = decodeWorkProjectConversationBound(event.payload);
  if (binding.projectId !== projectId) {
    throw new Error("The conversation binding names a different Project.");
  }
  return binding.threadId;
}
