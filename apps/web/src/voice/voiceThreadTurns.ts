import type { FolderTurnState } from "@octant/contracts/folder-turns";
import type { FolderlessAttempt, FolderlessThreadView } from "@octant/contracts/folderless-threads";
import type { ThreadMessageQueueSnapshot } from "@octant/contracts/thread-message-queue";
import { standingAttemptOutcome } from "@octant/domain/folderless-thread-policy";
import type { CheckoutConversationMessage } from "../checkout/checkoutThreadControllerState";
import { attemptReplyText } from "../folderless/folderlessReply";
import type { VoiceCallEndedTurn, VoiceCallThreadBridge } from "./VoiceCallContext";

/** What a voice call needs to know of its thread's turns. */
export type VoiceThreadTurns = Pick<VoiceCallThreadBridge, "latestEndedTurn" | "waitingMessageIds">;

type QueuedMessages = ThreadMessageQueueSnapshot["items"] | undefined;

interface EndedTurn {
  /** The message the turn began with. In Code, the turn's own operation. */
  readonly startedBy: string;
  readonly steeredMessages?: FolderTurnState["steeredMessages"] | undefined;
}

/**
 * The queue and the thread reach the window apart, in either order. So this
 * goes by what the ended turns say they took, not by how far the queue has come.
 */
function messagesStillWaiting(
  queued: QueuedMessages,
  ended: ReadonlyArray<EndedTurn>,
): ReadonlyArray<string> {
  const taken = new Set(
    ended.flatMap(({ startedBy, steeredMessages = [] }) => [
      startedBy,
      ...steeredMessages.map(({ messageId }) => String(messageId)),
    ]),
  );
  return (queued ?? [])
    .filter(
      ({ messageId, operationId }) =>
        !taken.has(messageId) && (operationId === undefined || !taken.has(operationId)),
    )
    .map(({ messageId }) => String(messageId));
}

export function folderlessVoiceTurns(
  { turns, contents }: Pick<FolderlessThreadView, "turns" | "contents">,
  queued: QueuedMessages,
): VoiceThreadTurns {
  const ended = turns.flatMap((turn) => {
    const attempt = turn.attempts.findLast((candidate) => {
      const outcome = standingAttemptOutcome(candidate);
      return outcome !== "queued" && outcome !== "streaming" && outcome !== "waiting";
    });
    return attempt === undefined ? [] : [{ turn, attempt }];
  });
  const newest = ended.at(-1)?.attempt;
  return {
    latestEndedTurn: newest === undefined ? undefined : endedAttempt(newest, contents),
    waitingMessageIds: messagesStillWaiting(
      queued,
      ended.map(({ turn }) => ({
        startedBy: String(turn.submissionId),
        steeredMessages: turn.steeredMessages,
      })),
    ),
  };
}

function endedAttempt(
  attempt: FolderlessAttempt,
  contents: FolderlessThreadView["contents"],
): VoiceCallEndedTurn | undefined {
  const key = String(attempt.id);
  const outcome = standingAttemptOutcome(attempt);
  if (outcome !== "completed") return { key, failed: outcome === "failed" };
  const reply = attemptReplyText(
    attempt,
    new Map(contents.map((content) => [String(content.contentId), content])),
  );
  // Chat completes no turn without an answer, so this one is yet to be read.
  return reply === undefined ? undefined : { key, reply };
}

export function folderVoiceTurns(
  turns: ReadonlyArray<FolderTurnState>,
  queued: QueuedMessages,
): VoiceThreadTurns {
  const ended = turns.filter(
    ({ status }) => status === "completed" || status === "cancelled" || status === "failed",
  );
  const newest = ended.at(-1);
  return {
    latestEndedTurn:
      newest === undefined
        ? undefined
        : {
            key: String(newest.turnId),
            ...(newest.status === "completed"
              ? { reply: newest.response ?? lastAssistantText(newest) }
              : { failed: newest.status === "failed" }),
          },
    waitingMessageIds: messagesStillWaiting(
      queued,
      ended.map(({ requestId, steeredMessages }) => ({
        startedBy: String(requestId),
        steeredMessages,
      })),
    ),
  };
}

function lastAssistantText(turn: FolderTurnState): string | undefined {
  return turn.transcript.findLast(({ role }) => role === "assistant")?.text;
}

export function checkoutVoiceTurns(
  conversation: ReadonlyArray<CheckoutConversationMessage>,
  queued: QueuedMessages,
): VoiceThreadTurns {
  const ended = conversation.filter(
    ({ role, status }) =>
      role === "assistant" &&
      (status === "completed" || status === "interrupted" || status === "failed"),
  );
  const newest = ended.at(-1);
  return {
    latestEndedTurn:
      newest === undefined
        ? undefined
        : {
            // A reply streamed here has another id once it is read again.
            key: String(newest.operationId ?? newest.id),
            ...(newest.status === "completed"
              ? { reply: newest.text }
              : { failed: newest.status === "failed" }),
          },
    waitingMessageIds: messagesStillWaiting(
      // An older host says only that some turn took a message, not which.
      queued?.filter(
        ({ status, operationId }) => status !== "accepted" || operationId !== undefined,
      ),
      ended.map(({ operationId, steeredMessages }) => ({
        startedBy: String(operationId),
        steeredMessages,
      })),
    ),
  };
}
