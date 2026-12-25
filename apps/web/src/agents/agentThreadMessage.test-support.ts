import { agentThreadMessageHeader } from "@octant/domain/agent-thread-message";

export const SENDING_THREAD_ID = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";

/** A message another thread's agent sent, as the host writes it into the receiving thread. */
export function agentThreadMessageText(
  body: string,
  over: { readonly fromComputer?: string; readonly hostNote?: string } = {},
): string {
  return [
    agentThreadMessageHeader({
      senderThreadId: SENDING_THREAD_ID,
      senderProjectId: "project-1",
      targetProjectId: "project-1",
      fromComputer: over.fromComputer,
      sentAt: "2026-12-25T10:00:00.000Z",
    }),
    `<<<OCTANT_EXTERNAL_DATA origin="external-content" source="agent-message">>>`,
    body,
    "<<<END_OCTANT_EXTERNAL_DATA>>>",
    ...(over.hostNote === undefined ? [] : [over.hostNote]),
  ].join("\n");
}
