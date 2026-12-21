import type { ChatThread, ChatThreadId, ChatThreadView } from "@octant/contracts";
import type { ChatService } from "./chatService";
import type { PersistenceService } from "../persistence/persistenceService";

/**
 * Opening a conversation as the person does not grant it to a tool or a
 * background task. Check the durable choice before loading any transcript,
 * including on recovery when there is no longer an initiating request.
 */
export function readToolEnabledChatThread(
  persistence: Pick<PersistenceService, "readChatThread">,
  threadId: ChatThreadId,
): ChatThread | undefined {
  const thread = persistence.readChatThread(threadId);
  return thread?.toolsOff === true ? undefined : thread;
}

export function readToolEnabledChatView(
  persistence: Pick<PersistenceService, "readChatThread" | "readChatThreadView">,
  threadId: ChatThreadId,
  service?: Pick<ChatService, "read">,
): ChatThreadView | undefined {
  if (readToolEnabledChatThread(persistence, threadId) === undefined) return undefined;
  // Consumers issuing commands need the service's journal-head version.
  return service === undefined ? persistence.readChatThreadView(threadId) : service.read(threadId);
}
