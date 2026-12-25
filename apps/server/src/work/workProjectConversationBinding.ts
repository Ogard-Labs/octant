import {
  WORK_PROJECT_CONVERSATION_AGGREGATE_TYPE,
  WORK_PROJECT_CONVERSATION_BOUND_EVENT,
  decodeWorkProjectConversationBound,
  type ProjectId,
  type WorkThreadId,
} from "@octant/contracts";
import type { Journal } from "../persistence/journal";

/**
 * Resolves the single lasting conversation bound to a Work Project, if one has
 * been opened. Mirrors `code/projectConversationBinding.ts`.
 */
export function workProjectConversationId(
  journal: { readonly replayAggregate?: Journal["replayAggregate"] },
  projectId: ProjectId,
): WorkThreadId | undefined {
  if (journal.replayAggregate === undefined) return undefined;
  const event = journal.replayAggregate({
    aggregateType: WORK_PROJECT_CONVERSATION_AGGREGATE_TYPE,
    aggregateId: projectId,
    afterVersion: 0,
    limit: 1,
  })[0];
  if (event?.eventName !== WORK_PROJECT_CONVERSATION_BOUND_EVENT) return undefined;
  const binding = decodeWorkProjectConversationBound(event.payload);
  if (binding.projectId !== projectId) {
    throw new Error("The Work conversation binding names a different Project.");
  }
  return binding.threadId;
}
