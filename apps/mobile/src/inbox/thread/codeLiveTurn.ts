import type { MobileCodeConversation, MobileCodeConversationTurn } from "@octant/client-runtime";
import type { CodeOperationStreamFrame } from "@octant/contracts/code-operation-events";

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
    if (event.kind === "operation-result") {
      ended = true;
      continue;
    }
    if (!FRAMES_THAT_NEED_NO_READ.has(event.kind)) needsRead = true;
  }
  return { text: grown, needsRead, ended };
}

/**
 * The conversation with the running turn's reply replaced by the text the
 * frames built. A read that landed after those frames may already hold more,
 * so the longer text stays; undefined when nothing changes.
 */
export function growRunningReply(
  conversation: MobileCodeConversation,
  operationId: string,
  text: string,
): MobileCodeConversation | undefined {
  const at = conversation.turns.findIndex((turn) => turn.operationId === operationId);
  const turn = conversation.turns[at];
  if (turn === undefined || turn.status !== "incomplete") return undefined;
  if (text.length <= turn.assistant.join("").length) return undefined;
  const turns = conversation.turns.slice();
  turns[at] = { ...turn, assistant: [text] };
  return { ...conversation, turns };
}

const sameStrings = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** Whether a re-read turn shows what the held one already shows. */
function sameTurn(held: MobileCodeConversationTurn, read: MobileCodeConversationTurn): boolean {
  return (
    held.operationId === read.operationId &&
    held.status === read.status &&
    held.updatedAt === read.updatedAt &&
    held.prompt === read.prompt &&
    held.steps.length === read.steps.length &&
    held.steeredMessages?.length === read.steeredMessages?.length &&
    sameStrings(held.assistant, read.assistant)
  );
}

/**
 * Keep the turn objects the screen already holds when a re-read shows the same
 * thing, so the rows built from them are not rebuilt and a read that changed
 * nothing sets no state. Returns `held` itself when every turn is unchanged.
 */
export function keepUnchangedTurns(
  held: MobileCodeConversation | undefined,
  read: MobileCodeConversation,
): MobileCodeConversation {
  if (held === undefined) return read;
  const byOperation = new Map(held.turns.map((turn) => [turn.operationId, turn]));
  const turns = read.turns.map((turn) => {
    const previous = byOperation.get(turn.operationId);
    return previous !== undefined && sameTurn(previous, turn) ? previous : turn;
  });
  const unchanged =
    turns.length === held.turns.length &&
    turns.every((turn, index) => turn === held.turns[index]) &&
    read.hasEarlier === held.hasEarlier &&
    read.hasLater === held.hasLater;
  return unchanged ? held : { ...read, turns };
}
