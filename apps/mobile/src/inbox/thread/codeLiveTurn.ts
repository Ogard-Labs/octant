import type {
  MobileCheckoutConversation,
  MobileCheckoutConversationTurn,
} from "@octant/client-runtime";
import type { CodeOperationStreamFrame } from "@octant/contracts/code-operation-events";
import { codeOperationEventEndsOperation } from "@octant/domain/code-operation-end-policy";

/** What a run of operation frames made of the turn: its reply so far, and what else it needs. */
export interface FoldedOperationFrames {
  /**
   * Undefined once a frame arrived without its text: what follows no longer
   * extends the whole reply, and a grown string that skipped that frame would
   * overwrite the complete reply a read brought (`growRunningReply` keeps the
   * longer text). From then on, reads show the reply.
   */
  readonly text: string | undefined;
  /** A frame changed something the frames do not carry (a tool step, an approval, a file). */
  readonly needsRead: boolean;
  /** The operation ended, so its turn is read as the host settled it. */
  readonly ended: boolean;
}

/**
 * Frames that only grow the reply or say nothing the transcript draws. Every
 * other kind (tool activity, an approval, changed files, the result) moves
 * something the frames do not describe, so the conversation is read again.
 */
const FRAMES_THAT_NEED_NO_READ: ReadonlySet<string> = new Set([
  "provider-content",
  "usage",
  "provider-session-ready",
  "runtime-turn-started",
  "terminal-output",
]);

/** Fold frames, oldest first, onto the reply text held so far (undefined: no longer whole). */
export function foldOperationFrames(
  text: string | undefined,
  frames: ReadonlyArray<CodeOperationStreamFrame>,
): FoldedOperationFrames {
  let grown = text;
  let needsRead = false;
  let ended = false;
  for (const frame of frames) {
    const event = frame.event;
    if (event.kind === "provider-content" && event.channel === "message") {
      // A frame without its text (too large to inline) cannot grow the reply
      // here, and nothing after it can either.
      if (frame.displayText === undefined || grown === undefined) {
        grown = undefined;
        needsRead = true;
      } else grown += frame.displayText;
      continue;
    }
    if (event.kind === "operation-result" || event.kind === "operation-state") {
      // A turn's start answers with a `running` result, which says nothing the
      // transcript does not already show.
      if (codeOperationEventEndsOperation(event)) ended = true;
      continue;
    }
    if (!FRAMES_THAT_NEED_NO_READ.has(event.kind)) needsRead = true;
  }
  return { text: grown, needsRead, ended };
}

/** Show only what the host accepted while its conversation window catches up. */
export function withAcceptedTurn(
  page: MobileCheckoutConversation,
  operationId: string,
  prompt: string,
): MobileCheckoutConversation {
  const now = new Date().toISOString();
  const turn: MobileCheckoutConversationTurn = {
    operationId,
    status: "incomplete",
    prompt,
    reply: "",
    steps: [],
    stepsTruncated: false,
    routines: [],
    startedAt: now,
    updatedAt: now,
  };
  // An older search hit cannot be spliced onto a non-adjacent newest turn.
  return {
    turns: page.hasLater ? [turn] : [...page.turns, turn],
    hasEarlier: page.hasLater || page.hasEarlier,
    hasLater: false,
    text: page.text,
  };
}

/**
 * The conversation with the running turn's reply replaced by the text the
 * frames built. A read that landed after those frames may already hold more,
 * so the longer text stays; undefined when nothing changes.
 */
export function growRunningReply(
  conversation: MobileCheckoutConversation,
  operationId: string,
  text: string,
): MobileCheckoutConversation | undefined {
  const at = conversation.turns.findIndex((turn) => turn.operationId === operationId);
  const turn = conversation.turns[at];
  if (turn === undefined || turn.status !== "incomplete") return undefined;
  if (text.length <= turn.reply.length) return undefined;
  const turns = conversation.turns.slice();
  turns[at] = withStreamedReply(turn, text);
  return { ...conversation, turns };
}

/** The turn with the reply its frames built, which says nothing of what a read lacked of it. */
function withStreamedReply(
  turn: MobileCheckoutConversationTurn,
  reply: string,
): MobileCheckoutConversationTurn {
  const { replyTruncated: _cut, replyMissing: _lost, ...whole } = turn;
  return { ...whole, reply };
}

const isRunning = (turn: MobileCheckoutConversationTurn) =>
  turn.status === "incomplete" || turn.status === "waiting";

/**
 * The read's turn, with the held reply while that is the same reply grown
 * further. A running reply never shrinks: a read may have started before the
 * newest frames, the computer gives only a long reply's first parts, and it can
 * lack a part from the middle that the frames brought.
 */
function keepStreamedReply(
  held: MobileCheckoutConversationTurn,
  read: MobileCheckoutConversationTurn,
): MobileCheckoutConversationTurn {
  return isRunning(held) &&
    isRunning(read) &&
    held.reply.length > read.reply.length &&
    (held.reply.startsWith(read.reply) || (read.replyMissing === true && !held.replyMissing))
    ? withStreamedReply(read, held.reply)
    : read;
}

/** Whether a re-read turn shows what the held one already shows. */
function sameTurn(
  held: MobileCheckoutConversationTurn,
  read: MobileCheckoutConversationTurn,
): boolean {
  return (
    held.operationId === read.operationId &&
    held.status === read.status &&
    held.updatedAt === read.updatedAt &&
    held.prompt === read.prompt &&
    held.steps.length === read.steps.length &&
    held.steeredMessages?.length === read.steeredMessages?.length &&
    held.reply === read.reply
  );
}

/**
 * Keep what the screen already holds: the longer reply of a running turn, and
 * the turn objects a re-read shows the same thing for, so the rows built from
 * them are not rebuilt and a read that changed nothing sets no state. Returns
 * `held` itself when nothing changed.
 */
export function keepUnchangedTurns(
  held: MobileCheckoutConversation | undefined,
  read: MobileCheckoutConversation,
): MobileCheckoutConversation {
  if (held === undefined) return read;
  const byOperation = new Map(held.turns.map((turn) => [turn.operationId, turn]));
  const turns = read.turns.map((turn) => {
    const previous = byOperation.get(turn.operationId);
    if (previous === undefined) return turn;
    const next = keepStreamedReply(previous, turn);
    return sameTurn(previous, next) ? previous : next;
  });
  const unchanged =
    turns.length === held.turns.length &&
    turns.every((turn, index) => turn === held.turns[index]) &&
    read.hasEarlier === held.hasEarlier &&
    read.hasLater === held.hasLater;
  if (!unchanged) return { ...read, turns };
  // Text read for nothing new is still remembered, so it is not asked for again.
  return read.text.size === held.text.size ? held : { ...held, text: read.text };
}
