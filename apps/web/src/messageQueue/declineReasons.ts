import type { ThreadMessageQueue } from "./useThreadMessageQueue";

/**
 * Send a decline reason the agent's runtime did not take with the denial as
 * the thread's next message. It is the answerer's message, sent through the
 * queue with the queue's own rules, but not a typed draft: only the composer
 * makes that claim. A message the queue refuses is handed back to keep in the
 * composer, so the reason is never lost.
 */
export async function sendDeclineReasonAsMessage(input: {
  readonly queue: Pick<ThreadMessageQueue, "enqueue">;
  readonly mode: "code" | "work";
  readonly reason: string;
  readonly keepInComposer: (text: string) => void;
}): Promise<void> {
  try {
    const acknowledged = await input.queue.enqueue(
      input.mode === "code"
        ? { mode: "code", prompt: input.reason }
        : { mode: "work", prompt: input.reason },
    );
    if (acknowledged === "refused") input.keepInComposer(input.reason);
  } catch {
    input.keepInComposer(input.reason);
  }
}

/** The composer's text with a kept reason added after what is already there. */
export function withKeptText(draft: string, text: string): string {
  return draft.trim() === "" ? text : `${draft.replace(/\s+$/, "")}\n\n${text}`;
}
