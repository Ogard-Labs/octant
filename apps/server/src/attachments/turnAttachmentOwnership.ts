import { decodeThreadId } from "@octant/contracts";
import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import type { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import type { FolderTurnProjection } from "../folder/folderTurnProjection";
import { readToolEnabledTextView } from "../folderless/folderlessToolAuthority";
import type { PersistenceService } from "../persistence/persistenceService";

// Cleanup protects retained bytes even if a turn was rewound. A grant to
// the original requires a turn that still belongs to the conversation.
export function turnAttachmentOwnership(
  persistence: PersistenceService,
  folderTurnProjection: FolderTurnProjection,
  turns: "retained" | Pick<CodeOperationEventStore, "rewoundTurnIds">,
) {
  return (
    mode: (typeof THREAD_ROUTE)[keyof typeof THREAD_ROUTE],
    threadId: string,
    attachmentId: string,
  ) => {
    if (mode === THREAD_ROUTE.text) {
      const history = readToolEnabledTextView(persistence, decodeThreadId(threadId))?.turns ?? [];
      const visible = turns === "retained" ? history : activeFolderlessTurns(history);
      return visible.some((turn) => turn.attachmentIds.some((id) => String(id) === attachmentId));
    }
    if (mode === THREAD_ROUTE.folder)
      return folderTurnProjection
        .listForThread(decodeThreadId(threadId))
        .some((turn) =>
          turn.attachments?.some(
            (attachment) => String(attachment.attachmentId) === String(attachmentId),
          ),
        );
    const removed =
      turns === "retained" ? undefined : turns.rewoundTurnIds(decodeThreadId(threadId));
    // Match the journal's thread/kind index. An attachment may also be
    // re-used on a later, visible turn after the original turn was removed.
    const owners = persistence.connection
      .prepare(`
          SELECT event.aggregate_id FROM event_journal AS event,
            json_each(event.payload_json, '$.event.attachments') AS attachment
          WHERE event.stream = ?
            AND event.event_name = 'thread.checkout.operation-event-recorded@1'
            AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END = ?
            AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END = 'conversation-turn-started'
            AND json_extract(attachment.value, '$.attachmentId') = ?
        `)
      .all(THREAD_PROTOCOL.checkoutOperation, threadId, attachmentId) as ReadonlyArray<{
      readonly aggregate_id: string;
    }>;
    return owners.some((owner) => !removed?.has(owner.aggregate_id));
  };
}
