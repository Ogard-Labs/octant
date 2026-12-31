import { decodeThreadId } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderTurnProjection } from "../folder/folderTurnProjection";
import { readToolEnabledTextView } from "../folderless/folderlessToolAuthority";
import type { PersistenceService } from "../persistence/persistenceService";

// Only a turn that actually accepted the attachment owns it. A staged
// upload or a message still in the queue confers no access to an original.
export function turnAttachmentOwnership(
  persistence: PersistenceService,
  folderTurnProjection: FolderTurnProjection,
) {
  return (
    mode: (typeof THREAD_ROUTE)[keyof typeof THREAD_ROUTE],
    threadId: string,
    attachmentId: string,
  ) => {
    if (mode === THREAD_ROUTE.text)
      return (
        readToolEnabledTextView(persistence, decodeThreadId(threadId))?.turns.some((turn) =>
          turn.attachmentIds.some((id) => String(id) === String(attachmentId)),
        ) ?? false
      );
    if (mode === THREAD_ROUTE.folder)
      return folderTurnProjection
        .listForThread(decodeThreadId(threadId))
        .some((turn) =>
          turn.attachments?.some(
            (attachment) => String(attachment.attachmentId) === String(attachmentId),
          ),
        );
    return (
      persistence.connection
        .prepare(`
          SELECT 1 FROM event_journal AS event,
            json_each(event.payload_json, '$.event.attachments') AS attachment
          WHERE event.event_name = 'thread.checkout.operation-event-recorded@1'
            AND json_extract(event.payload_json, '$.threadId') = ?
            AND json_extract(event.payload_json, '$.event.kind') = 'conversation-turn-started'
            AND json_extract(attachment.value, '$.attachmentId') = ? LIMIT 1
        `)
        .get(String(threadId), String(attachmentId)) !== undefined
    );
  };
}
