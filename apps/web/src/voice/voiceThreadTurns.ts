import type { FolderTurnState } from "@octant/contracts/folder-turns";
import type { FolderlessAttempt, FolderlessThreadView } from "@octant/contracts/folderless-threads";
import type { ThreadMessageQueueSnapshot } from "@octant/contracts/thread-message-queue";
import { parkedStopReleased } from "@octant/domain";
import { standingAttemptOutcome } from "@octant/domain/folderless-thread-policy";
import type { VoiceCallThread, VoiceCallTurnEnd } from "@octant/domain/voice-call-policy";
import { useRef } from "react";
import type { CheckoutConversationMessage } from "../checkout/checkoutThreadControllerState";
import { attemptReplyText } from "../folderless/folderlessReply";
import { samePollingData } from "../polling/samePollingData";

type Thread = Parameters<typeof parkedStopReleased>[0] | undefined;
type Queue = Pick<ThreadMessageQueueSnapshot, "items" | "taken"> | undefined;

interface ThreadTurn {
  /** What the host names when a move to another account releases the turn's stop. */
  readonly id: string;
  /** The message it began with, under every id a call may know it by. */
  readonly messageIds: ReadonlyArray<string>;
  /** The messages that joined it while it ran. */
  readonly steeredMessages: FolderTurnState["steeredMessages"] | undefined;
  readonly status:
    | FolderTurnState["status"]
    | FolderlessAttempt["outcome"]
    | CheckoutConversationMessage["status"]
    | undefined;
  /** Put together only when it is told, not each time another reply streams on. */
  readonly reply: () => string | undefined;
}

function voiceThread(
  thread: Thread,
  turns: ReadonlyArray<ThreadTurn>,
  queue: Queue,
): VoiceCallThread {
  return {
    turns: turns.map((turn, index) => {
      const steered = (turn.steeredMessages ?? []).map(({ messageId }) => String(messageId));
      // The thread has gone on without what the turn waits for.
      const givenUp = index < turns.length - 1 || parkedStopReleased(thread ?? {}, turn.id);
      return { messageIds: [...turn.messageIds, ...steered], ended: endOf(turn, givenUp) };
    }),
    awaitedMessageIds:
      queue === undefined
        ? undefined
        : [...queue.items, ...(queue.taken ?? [])].map(({ messageId }) => String(messageId)),
  };
}

/** How a turn ended. Undefined while it goes on, or waits for the person or a usage limit. */
function endOf(
  { id: key, status, reply }: ThreadTurn,
  givenUp: boolean,
): VoiceCallTurnEnd | undefined {
  switch (status) {
    case "completed":
      return {
        key,
        get reply() {
          return reply();
        },
      };
    case "failed":
      return { key, failed: true };
    case "waiting":
      return givenUp ? { key, failed: true } : undefined;
    case "interrupted":
    case "cancelled":
      return { key };
    default:
      return undefined;
  }
}

export function folderlessVoiceThread(
  { thread, turns, contents }: Pick<FolderlessThreadView, "thread" | "turns" | "contents">,
  queue: Queue,
): VoiceCallThread {
  return voiceThread(
    thread,
    turns.map((turn) => {
      // A failed attempt has not ended the turn once another one is made.
      const attempt = turn.attempts.at(-1);
      return {
        id: String(attempt?.id),
        messageIds: [String(turn.submissionId ?? turn.id)],
        steeredMessages: turn.steeredMessages,
        status: attempt && standingAttemptOutcome(attempt),
        reply: () =>
          attempt &&
          attemptReplyText(
            attempt,
            new Map(contents.map((content) => [String(content.contentId), content])),
          ),
      };
    }),
    queue,
  );
}

export function folderVoiceThread(
  thread: Thread,
  turns: ReadonlyArray<FolderTurnState>,
  queue: Queue,
): VoiceCallThread {
  return voiceThread(
    thread,
    turns.map((turn) => ({
      id: String(turn.turnId),
      messageIds: [String(turn.requestId)],
      steeredMessages: turn.steeredMessages,
      status: turn.status,
      reply: () =>
        turn.response ?? turn.transcript.findLast(({ role }) => role === "assistant")?.text,
    })),
    queue,
  );
}

export function checkoutVoiceThread(
  thread: Thread,
  conversation: ReadonlyArray<CheckoutConversationMessage>,
  queue: Queue,
): VoiceCallThread {
  return voiceThread(
    thread,
    conversation
      .filter(({ role }) => role === "assistant")
      .map((row) => {
        // A reply streamed here has another id once it is read again.
        const id = String(row.operationId ?? row.id);
        // A turn that a queued message began does not name it. The queue does.
        const queued = (queue?.taken ?? []).filter(({ operationId }) => String(operationId) === id);
        return {
          id,
          messageIds: [id, ...queued.map(({ messageId }) => String(messageId))],
          steeredMessages: row.steeredMessages,
          status: row.status,
          reply: () => row.text,
        };
      }),
    queue,
  );
}

/**
 * The thread as the call last saw it, while nothing has changed that a call
 * goes by. So a reply that streams in wakes no call.
 */
export function useVoiceCallThread(next: VoiceCallThread): VoiceCallThread {
  const held = useRef(next);
  if (!samePollingData(whatACallGoesBy(held.current), whatACallGoesBy(next))) held.current = next;
  return held.current;
}

function whatACallGoesBy({ turns, awaitedMessageIds }: VoiceCallThread) {
  return {
    awaitedMessageIds,
    turns: turns.map(({ messageIds, ended }) => ({ messageIds, end: ended?.key })),
  };
}
