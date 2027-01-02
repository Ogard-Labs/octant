import type { CanvasDefinition } from "@octant/contracts/canvas";
import type {
  CanvasComment,
  CanvasCommentAnchor,
  CanvasCommentThread,
} from "@octant/contracts/canvas-board";
import type { CanvasVersionHistoryEntry } from "@octant/contracts/canvas-revision";
import {
  decodeCanvasContextSelectionId,
  MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS,
  type CanvasContextSelection,
} from "@octant/contracts/canvasContext";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { canvasSelectionDisplayName } from "@octant/domain";
import { canvasStrokeBounds } from "./canvasTools";
import {
  decodeMentionableThreadId,
  decodeThreadMessageQueueCommand,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueScope,
  type ThreadMessageQueueSnapshot,
} from "@octant/contracts";

/**
 * A comment handed to the agent of the Canvas's owning thread as that thread's
 * next turn. It carries the prompt and the Canvas as context, and nothing
 * about authority: the host runs the turn under the thread's own.
 */
/**
 * A Canvas selection before the turn gives it its id. It keeps each kind of
 * selection whole, so one that points at a part still names its target.
 */
export type CanvasSelectionWithoutId = WithoutId<CanvasContextSelection>;

type WithoutId<Selection> = Selection extends unknown ? Omit<Selection, "id"> : never;

export interface CanvasCommentAgentTurn {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly prompt: string;
  /**
   * Names this send, so a retry of it is the same send. The queue answers a
   * repeated request or message id with the turn it already holds, which
   * only works when every id of the turn is derived from this key.
   */
  readonly attemptKey: string;
  readonly canvasSelection: CanvasSelectionWithoutId;
  /**
   * Further parts of the Canvas the turn points at, such as the layers a person
   * picked in Design Studio. The turn carries at most the composer's own limit.
   */
  readonly moreSelections?: ReadonlyArray<CanvasSelectionWithoutId>;
  /**
   * Pictures already staged on the owning thread, such as Design Studio's
   * picture of the person's marks; the host checks each belongs to the thread.
   */
  readonly attachmentIds?: ReadonlyArray<string>;
}

export type CanvasCommentAgentSendResult =
  | { readonly status: "sent" }
  | {
      readonly status: "refused";
      readonly message: string;
      /**
       * The host never answered, so it may have taken the message: a retry
       * of the same send resends it as it was, and whatever it carries is
       * kept for that retry.
       */
      readonly unconfirmed?: true;
    };

/**
 * The key of one send of a comment: the comment, and the send it replaces. A
 * retry after the host refused the sent marker sees the same earlier send, so
 * it names the same turn and cannot queue a second; a send after a revision
 * answered the first sees a new earlier send and names a new turn.
 */
export function canvasCommentAttemptKey(
  comment: Pick<CanvasComment, "commentId" | "sentToAgent">,
): string {
  return [String(comment.commentId), comment.sentToAgent?.sentAt ?? "first-send"].join(":");
}

/**
 * Sends this window made that the host never answered, by request id: what
 * was sent and the queue version it was sent against. Forgotten once the
 * host answers, and only the latest few are kept.
 */
const UNCONFIRMED_SENDS = new Map<
  string,
  { readonly sent: string; readonly expectedVersion: ThreadMessageQueueSnapshot["version"] }
>();
const MAX_UNCONFIRMED_SENDS = 16;

/** A UUID that is the same for the same key and purpose, so a repeated send repeats its ids. */
async function stableUuid(key: string, purpose: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode([purpose, key].join("\n")),
  );
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

/** Where a comment stands with the agent, read off the comment and the version history. */
export type CanvasCommentAgentState =
  | { readonly kind: "unsent" }
  | { readonly kind: "sent" }
  | { readonly kind: "addressed"; readonly sequence: number };

/**
 * A request is addressed by the first agent-authored version after the one
 * it was made against. A person's own drag or task change in between does
 * not answer it, so those versions are passed over.
 */
export function canvasCommentAgentState(
  comment: Pick<CanvasComment, "sentToAgent">,
  history: ReadonlyArray<CanvasVersionHistoryEntry>,
): CanvasCommentAgentState {
  const request = comment.sentToAgent;
  if (request === undefined) return { kind: "unsent" };
  const answered = history
    .filter((entry) => entry.sequence > request.canvasSequence && entry.createdBy.kind === "agent")
    .reduce<number | undefined>(
      (first, entry) => (first === undefined || entry.sequence < first ? entry.sequence : first),
      undefined,
    );
  return answered === undefined ? { kind: "sent" } : { kind: "addressed", sequence: answered };
}

/**
 * The anchor as the prompt names it: ids the agent can match against the
 * blocks it reads, beside the label the person saw.
 */
export function canvasCommentAnchorDescription(
  anchor: CanvasCommentAnchor,
  definition: Pick<CanvasDefinition, "blocks">,
): string {
  const blockId = String(anchor.blockId);
  const block = definition.blocks.find((candidate) => String(candidate.blockId) === blockId);
  const inBlock =
    block === undefined
      ? `block "${blockId}" (no longer on the artifact)`
      : `the ${block.kind} block "${blockId}"`;
  switch (anchor.kind) {
    case "block":
      return inBlock;
    case "frame":
      return `frame "${String(anchor.frameId)}" in ${inBlock}`;
    case "node":
      return `node "${String(anchor.nodeId)}" in ${inBlock}`;
    case "edge":
      return `edge "${String(anchor.edgeId)}" in ${inBlock}`;
    case "row":
      return `row "${String(anchor.rowId)}" in ${inBlock}`;
    case "region":
      // Percent of the block's drawn box, which is what the person marked. A
      // region of no size is the point a note is pinned to.
      return anchor.width === 0 && anchor.height === 0
        ? `the point ${String(anchor.x)}% from the left and ${String(anchor.y)}% from the top of ${inBlock} as drawn`
        : `the area ${String(anchor.x)}% from the left and ${String(anchor.y)}% from the top, ${String(anchor.width)}% wide and ${String(anchor.height)}% tall, of ${inBlock} as drawn`;
    case "stroke": {
      // The line itself rides along in the request's anchor; the prompt names
      // the box it stays inside, which is what a reader would point at.
      const box = canvasStrokeBounds(anchor.points);
      return `what a freehand line marks inside the area ${String(box.x)}% from the left and ${String(box.y)}% from the top, ${String(box.width)}% wide and ${String(box.height)}% tall, of ${inBlock} as drawn`;
    }
    case "parts":
      // One comment about how several parts stand together: each is named
      // the way it would be alone, so the agent changes those and no other.
      return `these ${String(anchor.parts.length)} parts together: ${anchor.parts
        .map((part) => canvasCommentAnchorDescription(part, definition))
        .join("; ")}`;
  }
}

/** What the owning thread's agent is asked when a person sends a comment to it. */
export function canvasCommentAgentPrompt(input: {
  readonly definition: Pick<CanvasDefinition, "title" | "blocks">;
  readonly canvasId: string;
  readonly sequence: number;
  readonly thread: CanvasCommentThread;
  readonly anchorLabel: string;
}): string {
  const { comment, replies } = input.thread;
  return [
    `Revise the artifact "${input.definition.title}" (canvasId ${input.canvasId}, version ${String(input.sequence)}) for a comment.`,
    `Change only ${canvasCommentAnchorDescription(comment.anchor, input.definition)}. Keep every other block identical, including block ids and order.`,
    `Comment on ${input.anchorLabel}: ${comment.body}`,
    ...replies.map((reply) => `Reply: ${reply.body}`),
    "Read the artifact with the octant_canvas tool first; the read lists this request under requestedChanges.",
  ].join("\n");
}

/**
 * The key of one send of several comments at once: each comment's own key, in
 * a fixed order, so a retry names the same turn and a later send a new one.
 */
export function canvasCommentsAttemptKey(
  comments: ReadonlyArray<Pick<CanvasComment, "commentId" | "sentToAgent">>,
): string {
  return ["address", ...comments.map(canvasCommentAttemptKey).toSorted()].join("|");
}

/**
 * What the owning thread's agent is asked when a person asks it to address
 * every open comment: each comment with what it is on, in one turn, and an
 * answer that says, comment by comment, what changed, so the person can
 * resolve each one.
 */
export function canvasCommentsAgentPrompt(input: {
  readonly definition: Pick<CanvasDefinition, "title" | "blocks">;
  readonly canvasId: string;
  readonly sequence: number;
  readonly threads: ReadonlyArray<{
    readonly thread: CanvasCommentThread;
    readonly anchorLabel: string;
  }>;
}): string {
  return [
    `Revise the artifact "${input.definition.title}" (canvasId ${input.canvasId}, version ${String(input.sequence)}) to address its open comments.`,
    "For each comment, change only what it is on, and keep every other block identical, including block ids and order.",
    ...input.threads.flatMap(({ thread, anchorLabel }, index) => [
      `${String(index + 1)}. Comment on ${anchorLabel} (${canvasCommentAnchorDescription(thread.comment.anchor, input.definition)}): ${thread.comment.body}`,
      ...thread.replies.map((reply) => `   Reply: ${reply.body}`),
    ]),
    "Read the artifact with the octant_canvas tool first; the read lists these requests under requestedChanges.",
    "When you are done, answer with one line per comment, by its number, saying what you changed or why you left it.",
  ].join("\n");
}

/** The names come from titles, which hold more than a selection's name may. */
function namedForSending(selection: CanvasSelectionWithoutId): CanvasSelectionWithoutId {
  const displayName = canvasSelectionDisplayName(selection.displayName);
  if (selection.scope === "whole-canvas") return { ...selection, displayName };
  const label = canvasSelectionDisplayName(selection.target.label, displayName);
  return { ...selection, displayName, target: { ...selection.target, label } };
}

/**
 * Hands the turn to the owning thread through its message queue, which the
 * composer's own sends use too, so it is the person's ordinary message. A
 * comment sent to the agent and an answer to a choice block both go this way. The
 * host dispatches it as the thread's next turn under the thread's own authority.
 * Every mode's turn carries the Canvas as context, and the prompt names it too,
 * so the agent can read it with the Canvas tool.
 */
export async function enqueueCanvasCommentTurn(
  client: {
    readonly read: (scope: ThreadMessageQueueScope) => Promise<ThreadMessageQueueSnapshot>;
    readonly execute: (command: ThreadMessageQueueCommand) => Promise<ThreadMessageQueueResult>;
  },
  turn: CanvasCommentAgentTurn,
): Promise<CanvasCommentAgentSendResult> {
  const scope: ThreadMessageQueueScope = {
    mode: turn.mode,
    threadId: decodeMentionableThreadId(turn.threadId),
  };
  const selectionEntry = {
    ...namedForSending(turn.canvasSelection),
    id: decodeCanvasContextSelectionId(await stableUuid(turn.attemptKey, "selection")),
  };
  const moreEntries = await Promise.all(
    (turn.moreSelections ?? [])
      .slice(0, MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS - 1)
      .map(async (selection, index) => ({
        ...namedForSending(selection),
        id: decodeCanvasContextSelectionId(
          await stableUuid(turn.attemptKey, `selection:${String(index + 1)}`),
        ),
      })),
  );
  const requestId = await stableUuid(turn.attemptKey, "request");
  const payload = {
    mode: turn.mode,
    prompt: turn.prompt,
    canvasSelections: [selectionEntry, ...moreEntries],
    ...((turn.attachmentIds?.length ?? 0) === 0 ? {} : { attachmentIds: turn.attachmentIds }),
  };
  // The host keeps a request's whole command, queue version and all, so a
  // retry of a send it never confirmed resends the version that send read.
  const sent = JSON.stringify([scope, payload]);
  const unconfirmed = UNCONFIRMED_SENDS.get(requestId);
  let expectedVersion: ThreadMessageQueueSnapshot["version"];
  if (unconfirmed !== undefined && unconfirmed.sent === sent) {
    expectedVersion = unconfirmed.expectedVersion;
  } else {
    try {
      expectedVersion = (await client.read(scope)).version;
    } catch {
      return { status: "refused", message: "The thread cannot take a message right now." };
    }
  }
  const command = decodeThreadMessageQueueCommand({
    kind: "enqueue",
    scope,
    expectedVersion,
    requestId,
    messageId: await stableUuid(turn.attemptKey, "message"),
    payload,
  });
  let result: ThreadMessageQueueResult;
  try {
    result = await client.execute(command);
  } catch {
    UNCONFIRMED_SENDS.delete(requestId);
    UNCONFIRMED_SENDS.set(requestId, { sent, expectedVersion });
    for (const key of UNCONFIRMED_SENDS.keys()) {
      if (UNCONFIRMED_SENDS.size <= MAX_UNCONFIRMED_SENDS) break;
      UNCONFIRMED_SENDS.delete(key);
    }
    return {
      status: "refused",
      message: "This computer did not confirm the message.",
      unconfirmed: true,
    };
  }
  UNCONFIRMED_SENDS.delete(requestId);
  if (result.status === "refused") {
    return {
      status: "refused",
      message: `This computer refused the message: ${result.reason.replaceAll("-", " ")}.`,
    };
  }
  if (result.status === "conflict") {
    return { status: "refused", message: "The thread's queue changed. Try again." };
  }
  return { status: "sent" };
}
