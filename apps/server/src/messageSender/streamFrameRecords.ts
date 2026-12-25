import type { CodeOperationStreamFrame } from "@octant/contracts/code-operation-events";

/**
 * An operation frame as the stream sends it. A phone from before message
 * senders reads the stream strictly and stops following at a field it does not
 * know. Who sent a turn is read from the conversation, so the stream names it
 * to nobody, and the messages a turn sent go only to a reader that asks for
 * the newer fields.
 */
export function withoutMessageRecords(
  frame: CodeOperationStreamFrame,
  reads: { readonly sentMessages: boolean },
): CodeOperationStreamFrame {
  const { event } = frame;
  if (event.kind === "conversation-turn-started" && event.sender !== undefined) {
    const { sender: _sender, ...started } = event;
    return { ...frame, event: started };
  }
  if (event.kind === "tool-activity" && event.sentMessages !== undefined && !reads.sentMessages) {
    const { sentMessages: _sentMessages, ...activity } = event;
    return { ...frame, event: activity };
  }
  return frame;
}
