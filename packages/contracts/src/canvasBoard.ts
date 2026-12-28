import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import {
  CanvasActor,
  CanvasBlockId,
  CanvasDesignFrameId,
  CanvasEdgeId,
  CanvasId,
  CanvasNodeId,
  CANVAS_SCHEMA_VERSION,
  CanvasSchemaVersion,
  CanvasTableRowId,
  CanvasVersionId,
} from "./canvasIdentity";
import { UtcTimestamp } from "./events";
import { DesignSystemLocation } from "./designSystems";
import { CanvasLookChoice, CanvasSavedLookChoice } from "./canvasBrand";

export { CANVAS_SCHEMA_VERSION };
export {
  CanvasBlockEdit,
  CanvasDocumentReviseCommand,
  CanvasPlanTaskReviseCommand,
  decodeCanvasBlockEdit,
  decodeCanvasDocumentReviseCommand,
  decodeCanvasPlanTaskReviseCommand,
} from "./canvasBlockRevisions";

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  GuidString.pipe(Schema.brand<B>(brand));
const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

export const CANVAS_COMMENT_BODY_MAX_CHARS = 4_096;
export const CANVAS_COMMENT_REPLY_BODY_MAX_CHARS = 4_096;
export const CANVAS_MAX_COMMENTS_PER_CANVAS = 1_024;
export const CANVAS_MAX_REPLIES_PER_COMMENT = 128;

export const CanvasCommentId = brandedUuid("CanvasCommentId");
export type CanvasCommentId = typeof CanvasCommentId.Type;
export const CanvasCommentReplyId = brandedUuid("CanvasCommentReplyId");
export type CanvasCommentReplyId = typeof CanvasCommentReplyId.Type;

// ── Anchors ──────────────────────────────────────────────────────────────────
//
// Comments are anchored to a specific thing inside a Canvas diagram or block so
// a renderer can place them, but they are never stored inside the block itself.
// A region anchor is a freeform area of one block: x, y, width, and height
// are percent of the block's drawn box from its top-left corner, so the area
// stays on the same part of a block that scales with its pane. A region of no
// width and no height is a point: a note pinned there.

export const CanvasCommentBlockAnchor = Schema.Struct({
  kind: Schema.Literal("block"),
  blockId: CanvasBlockId,
});
export type CanvasCommentBlockAnchor = typeof CanvasCommentBlockAnchor.Type;

export const CanvasCommentNodeAnchor = Schema.Struct({
  kind: Schema.Literal("node"),
  blockId: CanvasBlockId,
  nodeId: CanvasNodeId,
});
export type CanvasCommentNodeAnchor = typeof CanvasCommentNodeAnchor.Type;

export const CanvasCommentEdgeAnchor = Schema.Struct({
  kind: Schema.Literal("edge"),
  blockId: CanvasBlockId,
  edgeId: CanvasEdgeId,
});
export type CanvasCommentEdgeAnchor = typeof CanvasCommentEdgeAnchor.Type;

// A row anchor names a table row by the stable id its author gave it, never
// by position: the reader's sort and filter reorder rows on screen, and a
// revision may insert or remove rows, yet the comment stays on its row. A row
// that is gone from the current version leaves its comment outdated, shown
// and never dropped. Only rows with an id (Canvas schema version 13) can be
// anchored, so a rolled-back runtime refuses both the document and its row
// comments rather than misplacing them.
export const CanvasCommentRowAnchor = Schema.Struct({
  kind: Schema.Literal("row"),
  blockId: CanvasBlockId,
  rowId: CanvasTableRowId,
});
export type CanvasCommentRowAnchor = typeof CanvasCommentRowAnchor.Type;

const FiniteNumber = Schema.Number.check(
  Schema.makeFilter(Number.isFinite, { message: "Artifact board numbers must be finite." }),
);
const NonNegativeFiniteNumber = FiniteNumber.check(Schema.isGreaterThanOrEqualTo(0));

export const CanvasCommentRegionAnchor = Schema.Struct({
  kind: Schema.Literal("region"),
  blockId: CanvasBlockId,
  regionId: brandedUuid("CanvasCommentRegionId"),
  x: FiniteNumber,
  y: FiniteNumber,
  width: NonNegativeFiniteNumber,
  height: NonNegativeFiniteNumber,
});
export type CanvasCommentRegionAnchor = typeof CanvasCommentRegionAnchor.Type;

/** A stroke long enough to circle or underline a part, short enough to send to an agent whole. */
export const CANVAS_COMMENT_STROKE_MAX_POINTS = 128;

const Percent = FiniteNumber.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

// A stroke anchor is a line a person drew over one block, in the same percent
// of the block's drawn box a region uses. Unlike a region it is bounded to the
// box here: no stroke existed before the bound did. A build older than this
// anchor cannot decode a comment that carries one, so it skips that comment
// when it replays its journal and cannot import it from artifact sync.
export const CanvasCommentStrokeAnchor = Schema.Struct({
  kind: Schema.Literal("stroke"),
  blockId: CanvasBlockId,
  strokeId: brandedUuid("CanvasCommentStrokeId"),
  points: Schema.Array(Schema.Struct({ x: Percent, y: Percent })).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(CANVAS_COMMENT_STROKE_MAX_POINTS),
  ),
});
export type CanvasCommentStrokeAnchor = typeof CanvasCommentStrokeAnchor.Type;

const BoundedElementToken = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);

export const CanvasCommentFrameAnchor = Schema.Struct({
  kind: Schema.Literal("frame"),
  blockId: CanvasBlockId,
  frameId: CanvasDesignFrameId,
  elementId: Schema.optional(BoundedElementToken),
});
export type CanvasCommentFrameAnchor = typeof CanvasCommentFrameAnchor.Type;

/** The most parts one comment names at once. */
export const CANVAS_COMMENT_MAX_PARTS = 8;

/** A named part one comment can name beside others: a block, node, edge, row, or frame. */
export const CanvasCommentPartAnchor = Schema.Union([
  CanvasCommentBlockAnchor,
  CanvasCommentNodeAnchor,
  CanvasCommentEdgeAnchor,
  CanvasCommentRowAnchor,
  CanvasCommentFrameAnchor,
]);
export type CanvasCommentPartAnchor = typeof CanvasCommentPartAnchor.Type;

/** What a part names, so two spellings of one part are one part. */
function canvasCommentPartKey(part: CanvasCommentPartAnchor): string {
  const block = String(part.blockId);
  switch (part.kind) {
    case "block":
      return `block:${block}`;
    case "node":
      return `node:${block}:${String(part.nodeId)}`;
    case "edge":
      return `edge:${block}:${String(part.edgeId)}`;
    case "row":
      return `row:${block}:${String(part.rowId)}`;
    case "frame":
      return `frame:${block}:${String(part.frameId)}:${part.elementId ?? ""}`;
  }
}

// A parts anchor names two to eight of the named parts above at once, for a
// comment about how they stand together: two charts that disagree, a heading
// and the table it promises, three layers that should line up. Its blockId is
// its first part's, so a reader that places a comment by its block places
// this one where its first part is, and a reader that knows the kind lists it
// on every part it names. A drawn mark is not a part: its area or line is
// drawn over one block. Comments belong to the Canvas rather than a version,
// and no share or export carries them, so the kind needs neither a Canvas nor
// a share version: a build older than it cannot decode a comment that carries
// one, skips that comment when it replays its journal, and cannot import it
// from artifact sync, as with the stroke kind.
export const CanvasCommentPartsAnchor = Schema.Struct({
  kind: Schema.Literal("parts"),
  blockId: CanvasBlockId,
  parts: Schema.Array(CanvasCommentPartAnchor).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(CANVAS_COMMENT_MAX_PARTS),
  ),
}).check(
  Schema.makeFilter((anchor) => {
    if (String(anchor.parts[0]?.blockId) !== String(anchor.blockId)) {
      return "A comment on several parts is placed on its first part's block.";
    }
    const named = new Set(anchor.parts.map(canvasCommentPartKey));
    return named.size === anchor.parts.length ? true : "A comment names each of its parts once.";
  }),
);
export type CanvasCommentPartsAnchor = typeof CanvasCommentPartsAnchor.Type;

export const CanvasCommentAnchor = Schema.Union([
  CanvasCommentBlockAnchor,
  CanvasCommentNodeAnchor,
  CanvasCommentEdgeAnchor,
  CanvasCommentRowAnchor,
  CanvasCommentRegionAnchor,
  CanvasCommentStrokeAnchor,
  CanvasCommentFrameAnchor,
  CanvasCommentPartsAnchor,
]);
export type CanvasCommentAnchor = typeof CanvasCommentAnchor.Type;

/** An anchor on one part or one drawn mark: every kind but a parts anchor. */
export type CanvasCommentSingleAnchor = Exclude<CanvasCommentAnchor, CanvasCommentPartsAnchor>;

/** What an anchor is on, part by part: a parts anchor's parts, else the anchor itself. */
export function canvasCommentAnchorParts(
  anchor: CanvasCommentAnchor,
): readonly [CanvasCommentSingleAnchor, ...ReadonlyArray<CanvasCommentSingleAnchor>] {
  if (anchor.kind !== "parts") return [anchor];
  const [first, ...rest] = anchor.parts;
  // A decoded parts anchor holds two or more; its block stands in for none.
  return first === undefined ? [{ kind: "block", blockId: anchor.blockId }] : [first, ...rest];
}

/** Every block an anchor is on, each once, its first part's first. */
export function canvasCommentAnchorBlockIds(anchor: CanvasCommentAnchor): ReadonlyArray<string> {
  return [...new Set(canvasCommentAnchorParts(anchor).map((part) => String(part.blockId)))];
}

/**
 * The artifact revision, viewport, direction, and prototype state a comment
 * or decision record was made against so a reviewer can reopen that exact view.
 */
export const CanvasCommentContext = Schema.Struct({
  versionId: CanvasVersionId,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  viewport: Schema.optional(
    Schema.Struct({
      width: Schema.Int.check(Schema.isBetween({ minimum: 240, maximum: 4_096 })),
      height: Schema.Int.check(Schema.isBetween({ minimum: 240, maximum: 4_096 })),
      label: Schema.optional(boundedNonEmptyText(64)),
    }),
  ),
  directionId: Schema.optional(BoundedElementToken),
  prototypeState: Schema.optional(
    Schema.Struct({
      flowBlockId: CanvasBlockId,
      scenarioId: Schema.optional(BoundedElementToken),
      screenId: CanvasNodeId,
      overlayId: Schema.optional(CanvasNodeId),
    }),
  ),
});
export type CanvasCommentContext = typeof CanvasCommentContext.Type;

// ── Comment entities ───────────────────────────────────────────────────────

/**
 * Where a comment was written from. On a local-only host every comment is
 * authored as the single local user; the device it came through is recorded
 * beside the author rather than becoming a second author. The server stamps
 * it from the principal it authenticated — a client never names its own
 * origin. `replica` is a comment another of this person's computers wrote,
 * taken in through artifact sync: it names that computer as its signed
 * replica entry does, and only the sync import stamps it.
 */
export const CanvasCommentOrigin = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("host") }),
  Schema.Struct({
    kind: Schema.Literal("remote-device"),
    deviceId: boundedNonEmptyText(128),
  }),
  Schema.Struct({
    kind: Schema.Literal("replica"),
    instanceId: GuidString,
    computerName: boundedNonEmptyText(128),
  }),
]);
export type CanvasCommentOrigin = typeof CanvasCommentOrigin.Type;

/**
 * That a person sent this comment to the agent of the Canvas's owning thread
 * as a focused revision request. `canvasSequence` is the Canvas version that
 * was current when it was sent, stamped by the host: the request stands until
 * a later version lands, and a renderer reads "addressed" off the history
 * rather than off a second comment state.
 */
export const CanvasCommentAgentRequest = Schema.Struct({
  canvasSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  sentAt: UtcTimestamp,
});
export type CanvasCommentAgentRequest = typeof CanvasCommentAgentRequest.Type;

export const CanvasComment = Schema.Struct({
  commentId: CanvasCommentId,
  anchor: CanvasCommentAnchor,
  author: CanvasActor,
  origin: Schema.optional(CanvasCommentOrigin),
  body: boundedNonEmptyText(CANVAS_COMMENT_BODY_MAX_CHARS),
  createdAt: UtcTimestamp,
  resolvedAt: Schema.optional(UtcTimestamp),
  resolvedBy: Schema.optional(CanvasActor),
  sentToAgent: Schema.optional(CanvasCommentAgentRequest),
  context: Schema.optional(CanvasCommentContext),
});
export type CanvasComment = typeof CanvasComment.Type;

export const CanvasCommentReply = Schema.Struct({
  replyId: CanvasCommentReplyId,
  commentId: CanvasCommentId,
  author: CanvasActor,
  origin: Schema.optional(CanvasCommentOrigin),
  body: boundedNonEmptyText(CANVAS_COMMENT_REPLY_BODY_MAX_CHARS),
  createdAt: UtcTimestamp,
});
export type CanvasCommentReply = typeof CanvasCommentReply.Type;

// ── Comment commands ─────────────────────────────────────────────────────────

export const CanvasCommentAddCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-add"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  anchor: CanvasCommentAnchor,
  author: CanvasActor,
  body: boundedNonEmptyText(CANVAS_COMMENT_BODY_MAX_CHARS),
  expectedSequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  issuedAt: UtcTimestamp,
  context: Schema.optional(CanvasCommentContext),
});
export type CanvasCommentAddCommand = typeof CanvasCommentAddCommand.Type;

export const CanvasCommentReplyCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-reply"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  replyId: CanvasCommentReplyId,
  author: CanvasActor,
  body: boundedNonEmptyText(CANVAS_COMMENT_REPLY_BODY_MAX_CHARS),
  expectedSequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  issuedAt: UtcTimestamp,
});
export type CanvasCommentReplyCommand = typeof CanvasCommentReplyCommand.Type;

export const CanvasCommentResolveCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-resolve"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  resolvedBy: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  issuedAt: UtcTimestamp,
});
export type CanvasCommentResolveCommand = typeof CanvasCommentResolveCommand.Type;

export const CanvasCommentDeleteCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-delete"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  deletedBy: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  issuedAt: UtcTimestamp,
});
export type CanvasCommentDeleteCommand = typeof CanvasCommentDeleteCommand.Type;

/**
 * Marks a comment as sent to the agent. The host stamps `sentBy` with its own
 * person and `canvasSequence` with the Canvas head it holds, whatever the
 * request names; the turn itself goes through the thread's own follow-up
 * path, never through this command.
 */
export const CanvasCommentSendToAgentCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-send-to-agent"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  sentBy: CanvasActor,
  canvasSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  expectedSequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  issuedAt: UtcTimestamp,
});
export type CanvasCommentSendToAgentCommand = typeof CanvasCommentSendToAgentCommand.Type;

export const CanvasCommentCommand = Schema.Union([
  CanvasCommentAddCommand,
  CanvasCommentReplyCommand,
  CanvasCommentResolveCommand,
  CanvasCommentDeleteCommand,
  CanvasCommentSendToAgentCommand,
]);
export type CanvasCommentCommand = typeof CanvasCommentCommand.Type;

// ── Comment events ───────────────────────────────────────────────────────────

export const CanvasCommentAdded = Schema.Struct({
  canvasId: CanvasId,
  comment: CanvasComment,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type CanvasCommentAdded = typeof CanvasCommentAdded.Type;

export const CanvasCommentReplied = Schema.Struct({
  canvasId: CanvasId,
  reply: CanvasCommentReply,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type CanvasCommentReplied = typeof CanvasCommentReplied.Type;

export const CanvasCommentResolved = Schema.Struct({
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  resolvedBy: CanvasActor,
  resolvedAt: UtcTimestamp,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type CanvasCommentResolved = typeof CanvasCommentResolved.Type;

export const CanvasCommentDeleted = Schema.Struct({
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  deletedBy: CanvasActor,
  deletedAt: UtcTimestamp,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type CanvasCommentDeleted = typeof CanvasCommentDeleted.Type;

export const CanvasCommentSentToAgent = Schema.Struct({
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  sentBy: CanvasActor,
  canvasSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  sentAt: UtcTimestamp,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type CanvasCommentSentToAgent = typeof CanvasCommentSentToAgent.Type;

export const CANVAS_COMMENT_ADDED = "canvas.comment-added@1";
export const CANVAS_COMMENT_REPLIED = "canvas.comment-replied@1";
export const CANVAS_COMMENT_RESOLVED = "canvas.comment-resolved@1";
export const CANVAS_COMMENT_DELETED = "canvas.comment-deleted@1";
export const CANVAS_COMMENT_SENT_TO_AGENT = "canvas.comment-sent-to-agent@1";

export const CanvasCommentEvent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("added"), event: CanvasCommentAdded }),
  Schema.Struct({ kind: Schema.Literal("replied"), event: CanvasCommentReplied }),
  Schema.Struct({ kind: Schema.Literal("resolved"), event: CanvasCommentResolved }),
  Schema.Struct({ kind: Schema.Literal("deleted"), event: CanvasCommentDeleted }),
  Schema.Struct({
    kind: Schema.Literal("sent-to-agent"),
    event: CanvasCommentSentToAgent,
  }),
]);
export type CanvasCommentEvent = typeof CanvasCommentEvent.Type;

// ── Comment reads and command results ────────────────────────────────────────

/** One comment with its replies, as the conversation panel shows it. */
export const CanvasCommentThread = Schema.Struct({
  comment: CanvasComment,
  replies: Schema.Array(CanvasCommentReply).check(
    Schema.isMaxLength(CANVAS_MAX_REPLIES_PER_COMMENT),
  ),
});
export type CanvasCommentThread = typeof CanvasCommentThread.Type;

/**
 * The comments on a Canvas at one sequence. `unauthorized` carries no bodies:
 * a workspace that may not read the Canvas learns nothing about what was said
 * on it, not even how much.
 */
export const CanvasCommentsOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    threads: Schema.Array(CanvasCommentThread).check(
      Schema.isMaxLength(CANVAS_MAX_COMMENTS_PER_CANVAS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(1_024),
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }),
]);
export type CanvasCommentsOutcome = typeof CanvasCommentsOutcome.Type;

export const CanvasCommentDenialCode = Schema.Literals([
  "malformed-request",
  "stale-version",
  "unauthorized",
  "unavailable",
  "oversized-payload",
  "comment-budget-exceeded",
  "unknown-comment",
  "duplicate-comment",
  "duplicate-reply",
  "reply-budget-exceeded",
  "unknown-reply-target",
]);
export type CanvasCommentDenialCode = typeof CanvasCommentDenialCode.Type;

export const CanvasCommentCommandResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasCommentDenialCode,
    message: boundedNonEmptyText(1_024),
  }),
]);
export type CanvasCommentCommandResult = typeof CanvasCommentCommandResult.Type;

// ── Layout revision ────────────────────────────────────────────────────────────
//
// A layout revision is an immutable Canvas version whose diagram nodes carry
// new x/y positions. The command carries only the deltas; the domain policy
// applies them to the current version, validates the result, and emits a new
// CanvasVersion through the existing canvas.version-appended@1 envelope.

export const CanvasDiagramNodePosition = Schema.Struct({
  nodeId: CanvasNodeId,
  x: FiniteNumber,
  y: FiniteNumber,
});
export type CanvasDiagramNodePosition = typeof CanvasDiagramNodePosition.Type;

export const CanvasDiagramLayoutReviseCommand = Schema.Struct({
  kind: Schema.Literal("canvas-diagram-layout-revise"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  positions: Schema.Array(CanvasDiagramNodePosition).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(512),
  ),
  actor: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
});
export type CanvasDiagramLayoutReviseCommand = typeof CanvasDiagramLayoutReviseCommand.Type;

export const CanvasDiagramLayoutRevised = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  positions: Schema.Array(CanvasDiagramNodePosition).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(512),
  ),
  actor: CanvasActor,
  sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  revisedAt: UtcTimestamp,
});
export type CanvasDiagramLayoutRevised = typeof CanvasDiagramLayoutRevised.Type;

/**
 * Why a board command was refused. Mirrors the domain policy's rejection codes
 * plus the two the server adds when it cannot reach the policy at all.
 */
export const CanvasBoardDenialCode = Schema.Literals([
  "malformed-request",
  "stale-version",
  "unauthorized",
  "unavailable",
  "oversized-payload",
  "not-a-diagram",
  "unknown-node",
  "missing-position",
  "not-a-plan",
  "unknown-task",
  "nothing-to-present",
]);
export type CanvasBoardDenialCode = typeof CanvasBoardDenialCode.Type;

export const CanvasDiagramLayoutReviseResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    sequence: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasBoardDenialCode,
    message: boundedNonEmptyText(1_024),
  }),
]);
export type CanvasDiagramLayoutReviseResult = typeof CanvasDiagramLayoutReviseResult.Type;

// ── Deck proposal ─────────────────────────────────────────────────────────────
//
// A person's one click: the host derives a deck from the document's own
// screens and readings and journals it as a new immutable version, exactly
// as a plan task's status or a board drag does.

export const CanvasDeckProposeCommand = Schema.Struct({
  kind: Schema.Literal("canvas-deck-propose"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  actor: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
});
export type CanvasDeckProposeCommand = typeof CanvasDeckProposeCommand.Type;

/**
 * A person's switch of the design system a Canvas follows: one of its
 * Project's `DESIGN.md` files, one of Octant's looks in a scheme, one of the
 * person's saved looks, or `null` to stop following one. The host reads the
 * file or the look itself, so the request carries a location or a look's id,
 * never tokens.
 */
export const CanvasDesignSystemApplyCommand = Schema.Struct({
  kind: Schema.Literal("canvas-design-system-apply"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  actor: CanvasActor,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
  designSystem: Schema.NullOr(
    Schema.Union([DesignSystemLocation, CanvasLookChoice, CanvasSavedLookChoice]),
  ),
});
export type CanvasDesignSystemApplyCommand = typeof CanvasDesignSystemApplyCommand.Type;

export const CanvasDeckProposeResult = CanvasDiagramLayoutReviseResult;
export type CanvasDeckProposeResult = CanvasDiagramLayoutReviseResult;

// ── Plan task revision ───────────────────────────────────────────────────────
//
// A person checking a task off or moving it between statuses records a new
// immutable Canvas version through the same canvas.version-appended@1
// envelope as any revision, so the agent reads the change on its next turn.
// The command lives in `canvasBlockRevisions.ts`, beside the document revision.

/** A board revision's answer: the new version, or why it was refused. */
export const CanvasPlanTaskReviseResult = CanvasDiagramLayoutReviseResult;
export type CanvasPlanTaskReviseResult = CanvasDiagramLayoutReviseResult;

// ── Document & structured block direct revision ──────────────────────────────
//
// A document's direct revision and one block edit live in
// `canvasBlockRevisions.ts`; a spreadsheet import stays here.

export const CanvasSpreadsheetImportRequest = Schema.Struct({
  kind: Schema.Literal("canvas-spreadsheet-import"),
  canvasId: CanvasId,
  expectedSequence: Schema.Int.check(Schema.isGreaterThan(0)),
  fileName: boundedNonEmptyText(256),
  format: Schema.Literals(["csv", "tsv", "xlsx"]),
  base64: Schema.NonEmptyString.check(Schema.isMaxLength(7_400_000)),
  title: Schema.optional(boundedNonEmptyText(120)),
});
export type CanvasSpreadsheetImportRequest = typeof CanvasSpreadsheetImportRequest.Type;

export const CanvasSpreadsheetImportResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    sequence: Schema.Int.check(Schema.isGreaterThan(0)),
    blockId: CanvasBlockId,
    warnings: Schema.Array(boundedNonEmptyText(512)).check(Schema.isMaxLength(64)),
  }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasBoardDenialCode,
    message: boundedNonEmptyText(1_024),
  }),
]);
export type CanvasSpreadsheetImportResult = typeof CanvasSpreadsheetImportResult.Type;

// ── Decoders ─────────────────────────────────────────────────────────────────

export const decodeCanvasCommentId = Schema.decodeUnknownSync(
  CanvasCommentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentReplyId = Schema.decodeUnknownSync(
  CanvasCommentReplyId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentAnchor = Schema.decodeUnknownSync(
  CanvasCommentAnchor,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasComment = Schema.decodeUnknownSync(CanvasComment, STRICT_DECODE_OPTIONS);
export const decodeCanvasCommentReply = Schema.decodeUnknownSync(
  CanvasCommentReply,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentAddCommand = Schema.decodeUnknownSync(
  CanvasCommentAddCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentReplyCommand = Schema.decodeUnknownSync(
  CanvasCommentReplyCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentResolveCommand = Schema.decodeUnknownSync(
  CanvasCommentResolveCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentDeleteCommand = Schema.decodeUnknownSync(
  CanvasCommentDeleteCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentSendToAgentCommand = Schema.decodeUnknownSync(
  CanvasCommentSendToAgentCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentSentToAgent = Schema.decodeUnknownSync(
  CanvasCommentSentToAgent,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentCommand = Schema.decodeUnknownResult(
  CanvasCommentCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentAdded = Schema.decodeUnknownSync(
  CanvasCommentAdded,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentReplied = Schema.decodeUnknownSync(
  CanvasCommentReplied,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentResolved = Schema.decodeUnknownSync(
  CanvasCommentResolved,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentDeleted = Schema.decodeUnknownSync(
  CanvasCommentDeleted,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDiagramNodePosition = Schema.decodeUnknownSync(
  CanvasDiagramNodePosition,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDiagramLayoutReviseCommand = Schema.decodeUnknownSync(
  CanvasDiagramLayoutReviseCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDiagramLayoutRevised = Schema.decodeUnknownSync(
  CanvasDiagramLayoutRevised,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDiagramLayoutReviseResult = Schema.decodeUnknownSync(
  CanvasDiagramLayoutReviseResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSpreadsheetImportRequest = Schema.decodeUnknownSync(
  CanvasSpreadsheetImportRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSpreadsheetImportResult = Schema.decodeUnknownSync(
  CanvasSpreadsheetImportResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDeckProposeCommand = Schema.decodeUnknownSync(
  CanvasDeckProposeCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDesignSystemApplyCommand = Schema.decodeUnknownSync(
  CanvasDesignSystemApplyCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPlanTaskReviseResult = Schema.decodeUnknownSync(
  CanvasPlanTaskReviseResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentOrigin = Schema.decodeUnknownSync(
  CanvasCommentOrigin,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentEvent = Schema.decodeUnknownSync(
  CanvasCommentEvent,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentsOutcome = Schema.decodeUnknownSync(
  CanvasCommentsOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasCommentCommandResult = Schema.decodeUnknownSync(
  CanvasCommentCommandResult,
  STRICT_DECODE_OPTIONS,
);
