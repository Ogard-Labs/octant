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
import {
  CANVAS_MAX_DIRECTIONS,
  CanvasBlock,
  CanvasDirection,
  CanvasPlanTaskId,
  CanvasPlanTaskStatus,
} from "./canvas";
import { UtcTimestamp } from "./events";
import { DesignSystemLocation } from "./designSystems";

export { CANVAS_SCHEMA_VERSION };

const strict = { parseOptions: { onExcessProperty: "error" as const } };
const brandedUuid = <B extends string>(brand: B) => Schema.UUID.pipe(Schema.brand(brand));
const boundedNonEmptyText = (maxLength: number) =>
  Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(maxLength));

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
}).annotations(strict);
export type CanvasCommentBlockAnchor = typeof CanvasCommentBlockAnchor.Type;

export const CanvasCommentNodeAnchor = Schema.Struct({
  kind: Schema.Literal("node"),
  blockId: CanvasBlockId,
  nodeId: CanvasNodeId,
}).annotations(strict);
export type CanvasCommentNodeAnchor = typeof CanvasCommentNodeAnchor.Type;

export const CanvasCommentEdgeAnchor = Schema.Struct({
  kind: Schema.Literal("edge"),
  blockId: CanvasBlockId,
  edgeId: CanvasEdgeId,
}).annotations(strict);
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
}).annotations(strict);
export type CanvasCommentRowAnchor = typeof CanvasCommentRowAnchor.Type;

const FiniteNumber = Schema.Number.pipe(
  Schema.filter(Number.isFinite, { message: () => "Canvas board numbers must be finite." }),
);
const NonNegativeFiniteNumber = FiniteNumber.pipe(Schema.nonNegative());

export const CanvasCommentRegionAnchor = Schema.Struct({
  kind: Schema.Literal("region"),
  blockId: CanvasBlockId,
  regionId: brandedUuid("CanvasCommentRegionId"),
  x: FiniteNumber,
  y: FiniteNumber,
  width: NonNegativeFiniteNumber,
  height: NonNegativeFiniteNumber,
}).annotations(strict);
export type CanvasCommentRegionAnchor = typeof CanvasCommentRegionAnchor.Type;

/** A stroke long enough to circle or underline a part, short enough to send to an agent whole. */
export const CANVAS_COMMENT_STROKE_MAX_POINTS = 128;

const Percent = FiniteNumber.pipe(Schema.between(0, 100));

// A stroke anchor is a line a person drew over one block, in the same percent
// of the block's drawn box a region uses. Unlike a region it is bounded to the
// box here: no stroke existed before the bound did. A build older than this
// anchor cannot decode a comment that carries one, so it skips that comment
// when it replays its journal and cannot import it from artifact sync.
export const CanvasCommentStrokeAnchor = Schema.Struct({
  kind: Schema.Literal("stroke"),
  blockId: CanvasBlockId,
  strokeId: brandedUuid("CanvasCommentStrokeId"),
  points: Schema.Array(Schema.Struct({ x: Percent, y: Percent }).annotations(strict)).pipe(
    Schema.minItems(2),
    Schema.maxItems(CANVAS_COMMENT_STROKE_MAX_POINTS),
  ),
}).annotations(strict);
export type CanvasCommentStrokeAnchor = typeof CanvasCommentStrokeAnchor.Type;

const BoundedElementToken = Schema.NonEmptyTrimmedString.pipe(
  Schema.maxLength(128),
  Schema.pattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);

export const CanvasCommentFrameAnchor = Schema.Struct({
  kind: Schema.Literal("frame"),
  blockId: CanvasBlockId,
  frameId: CanvasDesignFrameId,
  elementId: Schema.optional(BoundedElementToken),
}).annotations(strict);
export type CanvasCommentFrameAnchor = typeof CanvasCommentFrameAnchor.Type;

export const CanvasCommentAnchor = Schema.Union(
  CanvasCommentBlockAnchor,
  CanvasCommentNodeAnchor,
  CanvasCommentEdgeAnchor,
  CanvasCommentRowAnchor,
  CanvasCommentRegionAnchor,
  CanvasCommentStrokeAnchor,
  CanvasCommentFrameAnchor,
);
export type CanvasCommentAnchor = typeof CanvasCommentAnchor.Type;

/**
 * The artifact revision, viewport, direction, and prototype state a comment
 * or decision record was made against so a reviewer can reopen that exact view.
 */
export const CanvasCommentContext = Schema.Struct({
  versionId: CanvasVersionId,
  sequence: Schema.Int.pipe(Schema.positive()),
  viewport: Schema.optional(
    Schema.Struct({
      width: Schema.Int.pipe(Schema.between(240, 4_096)),
      height: Schema.Int.pipe(Schema.between(240, 4_096)),
      label: Schema.optional(boundedNonEmptyText(64)),
    }).annotations(strict),
  ),
  directionId: Schema.optional(BoundedElementToken),
  prototypeState: Schema.optional(
    Schema.Struct({
      flowBlockId: CanvasBlockId,
      scenarioId: Schema.optional(BoundedElementToken),
      screenId: CanvasNodeId,
      overlayId: Schema.optional(CanvasNodeId),
    }).annotations(strict),
  ),
}).annotations(strict);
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
export const CanvasCommentOrigin = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("host") }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("remote-device"),
    deviceId: boundedNonEmptyText(128),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("replica"),
    instanceId: Schema.UUID,
    computerName: boundedNonEmptyText(128),
  }).annotations(strict),
);
export type CanvasCommentOrigin = typeof CanvasCommentOrigin.Type;

/**
 * That a person sent this comment to the agent of the Canvas's owning thread
 * as a focused revision request. `canvasSequence` is the Canvas version that
 * was current when it was sent, stamped by the host: the request stands until
 * a later version lands, and a renderer reads "addressed" off the history
 * rather than off a second comment state.
 */
export const CanvasCommentAgentRequest = Schema.Struct({
  canvasSequence: Schema.Int.pipe(Schema.positive()),
  sentAt: UtcTimestamp,
}).annotations(strict);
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
}).annotations(strict);
export type CanvasComment = typeof CanvasComment.Type;

export const CanvasCommentReply = Schema.Struct({
  replyId: CanvasCommentReplyId,
  commentId: CanvasCommentId,
  author: CanvasActor,
  origin: Schema.optional(CanvasCommentOrigin),
  body: boundedNonEmptyText(CANVAS_COMMENT_REPLY_BODY_MAX_CHARS),
  createdAt: UtcTimestamp,
}).annotations(strict);
export type CanvasCommentReply = typeof CanvasCommentReply.Type;

// ── Comment commands ─────────────────────────────────────────────────────────

export const CanvasCommentAddCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-add"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  anchor: CanvasCommentAnchor,
  author: CanvasActor,
  body: boundedNonEmptyText(CANVAS_COMMENT_BODY_MAX_CHARS),
  expectedSequence: Schema.Int.pipe(Schema.nonNegative()),
  issuedAt: UtcTimestamp,
  context: Schema.optional(CanvasCommentContext),
}).annotations(strict);
export type CanvasCommentAddCommand = typeof CanvasCommentAddCommand.Type;

export const CanvasCommentReplyCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-reply"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  replyId: CanvasCommentReplyId,
  author: CanvasActor,
  body: boundedNonEmptyText(CANVAS_COMMENT_REPLY_BODY_MAX_CHARS),
  expectedSequence: Schema.Int.pipe(Schema.nonNegative()),
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasCommentReplyCommand = typeof CanvasCommentReplyCommand.Type;

export const CanvasCommentResolveCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-resolve"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  resolvedBy: CanvasActor,
  expectedSequence: Schema.Int.pipe(Schema.nonNegative()),
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasCommentResolveCommand = typeof CanvasCommentResolveCommand.Type;

export const CanvasCommentDeleteCommand = Schema.Struct({
  kind: Schema.Literal("canvas-comment-delete"),
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  deletedBy: CanvasActor,
  expectedSequence: Schema.Int.pipe(Schema.nonNegative()),
  issuedAt: UtcTimestamp,
}).annotations(strict);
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
  canvasSequence: Schema.Int.pipe(Schema.positive()),
  expectedSequence: Schema.Int.pipe(Schema.nonNegative()),
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasCommentSendToAgentCommand = typeof CanvasCommentSendToAgentCommand.Type;

export const CanvasCommentCommand = Schema.Union(
  CanvasCommentAddCommand,
  CanvasCommentReplyCommand,
  CanvasCommentResolveCommand,
  CanvasCommentDeleteCommand,
  CanvasCommentSendToAgentCommand,
);
export type CanvasCommentCommand = typeof CanvasCommentCommand.Type;

// ── Comment events ───────────────────────────────────────────────────────────

export const CanvasCommentAdded = Schema.Struct({
  canvasId: CanvasId,
  comment: CanvasComment,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasCommentAdded = typeof CanvasCommentAdded.Type;

export const CanvasCommentReplied = Schema.Struct({
  canvasId: CanvasId,
  reply: CanvasCommentReply,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasCommentReplied = typeof CanvasCommentReplied.Type;

export const CanvasCommentResolved = Schema.Struct({
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  resolvedBy: CanvasActor,
  resolvedAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasCommentResolved = typeof CanvasCommentResolved.Type;

export const CanvasCommentDeleted = Schema.Struct({
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  deletedBy: CanvasActor,
  deletedAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasCommentDeleted = typeof CanvasCommentDeleted.Type;

export const CanvasCommentSentToAgent = Schema.Struct({
  canvasId: CanvasId,
  commentId: CanvasCommentId,
  sentBy: CanvasActor,
  canvasSequence: Schema.Int.pipe(Schema.positive()),
  sentAt: UtcTimestamp,
  sequence: Schema.Int.pipe(Schema.positive()),
}).annotations(strict);
export type CanvasCommentSentToAgent = typeof CanvasCommentSentToAgent.Type;

export const CANVAS_COMMENT_ADDED = "canvas.comment-added@1";
export const CANVAS_COMMENT_REPLIED = "canvas.comment-replied@1";
export const CANVAS_COMMENT_RESOLVED = "canvas.comment-resolved@1";
export const CANVAS_COMMENT_DELETED = "canvas.comment-deleted@1";
export const CANVAS_COMMENT_SENT_TO_AGENT = "canvas.comment-sent-to-agent@1";

export const CanvasCommentEvent = Schema.Union(
  Schema.Struct({ kind: Schema.Literal("added"), event: CanvasCommentAdded }).annotations(strict),
  Schema.Struct({ kind: Schema.Literal("replied"), event: CanvasCommentReplied }).annotations(
    strict,
  ),
  Schema.Struct({ kind: Schema.Literal("resolved"), event: CanvasCommentResolved }).annotations(
    strict,
  ),
  Schema.Struct({ kind: Schema.Literal("deleted"), event: CanvasCommentDeleted }).annotations(
    strict,
  ),
  Schema.Struct({
    kind: Schema.Literal("sent-to-agent"),
    event: CanvasCommentSentToAgent,
  }).annotations(strict),
);
export type CanvasCommentEvent = typeof CanvasCommentEvent.Type;

// ── Comment reads and command results ────────────────────────────────────────

/** One comment with its replies, as the conversation panel shows it. */
export const CanvasCommentThread = Schema.Struct({
  comment: CanvasComment,
  replies: Schema.Array(CanvasCommentReply).pipe(Schema.maxItems(CANVAS_MAX_REPLIES_PER_COMMENT)),
}).annotations(strict);
export type CanvasCommentThread = typeof CanvasCommentThread.Type;

/**
 * The comments on a Canvas at one sequence. `unauthorized` carries no bodies:
 * a workspace that may not read the Canvas learns nothing about what was said
 * on it, not even how much.
 */
export const CanvasCommentsOutcome = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    sequence: Schema.Int.pipe(Schema.nonNegative()),
    threads: Schema.Array(CanvasCommentThread).pipe(
      Schema.maxItems(CANVAS_MAX_COMMENTS_PER_CANVAS),
    ),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(1_024),
  }).annotations(strict),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }).annotations(strict),
);
export type CanvasCommentsOutcome = typeof CanvasCommentsOutcome.Type;

export const CanvasCommentDenialCode = Schema.Literal(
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
);
export type CanvasCommentDenialCode = typeof CanvasCommentDenialCode.Type;

export const CanvasCommentCommandResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    sequence: Schema.Int.pipe(Schema.positive()),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasCommentDenialCode,
    message: boundedNonEmptyText(1_024),
  }).annotations(strict),
);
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
}).annotations(strict);
export type CanvasDiagramNodePosition = typeof CanvasDiagramNodePosition.Type;

export const CanvasDiagramLayoutReviseCommand = Schema.Struct({
  kind: Schema.Literal("canvas-diagram-layout-revise"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  positions: Schema.Array(CanvasDiagramNodePosition).pipe(Schema.minItems(1), Schema.maxItems(512)),
  actor: CanvasActor,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasDiagramLayoutReviseCommand = typeof CanvasDiagramLayoutReviseCommand.Type;

export const CanvasDiagramLayoutRevised = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  positions: Schema.Array(CanvasDiagramNodePosition).pipe(Schema.minItems(1), Schema.maxItems(512)),
  actor: CanvasActor,
  sequence: Schema.Int.pipe(Schema.positive()),
  revisedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasDiagramLayoutRevised = typeof CanvasDiagramLayoutRevised.Type;

/**
 * Why a board command was refused. Mirrors the domain policy's rejection codes
 * plus the two the server adds when it cannot reach the policy at all.
 */
export const CanvasBoardDenialCode = Schema.Literal(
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
);
export type CanvasBoardDenialCode = typeof CanvasBoardDenialCode.Type;

export const CanvasDiagramLayoutReviseResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    sequence: Schema.Int.pipe(Schema.positive()),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasBoardDenialCode,
    message: boundedNonEmptyText(1_024),
  }).annotations(strict),
);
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
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasDeckProposeCommand = typeof CanvasDeckProposeCommand.Type;

/**
 * A person's switch of the design system a Canvas follows: one of its
 * Project's `DESIGN.md` files, or `null` to stop following one. The host reads
 * the file itself, so the request carries a location, never tokens.
 */
export const CanvasDesignSystemApplyCommand = Schema.Struct({
  kind: Schema.Literal("canvas-design-system-apply"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  actor: CanvasActor,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
  designSystem: Schema.NullOr(DesignSystemLocation),
}).annotations(strict);
export type CanvasDesignSystemApplyCommand = typeof CanvasDesignSystemApplyCommand.Type;

export const CanvasDeckProposeResult = CanvasDiagramLayoutReviseResult;
export type CanvasDeckProposeResult = CanvasDiagramLayoutReviseResult;

// ── Plan task revision ───────────────────────────────────────────────────────
//
// A person checking a task off or moving it between statuses records a new
// immutable Canvas version through the same canvas.version-appended@1
// envelope as any revision, so the agent reads the change on its next turn.

export const CanvasPlanTaskReviseCommand = Schema.Struct({
  kind: Schema.Literal("canvas-plan-task-revise"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  blockId: CanvasBlockId,
  taskId: CanvasPlanTaskId,
  status: CanvasPlanTaskStatus,
  actor: CanvasActor,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasPlanTaskReviseCommand = typeof CanvasPlanTaskReviseCommand.Type;

/** A board revision's answer: the new version, or why it was refused. */
export const CanvasPlanTaskReviseResult = CanvasDiagramLayoutReviseResult;
export type CanvasPlanTaskReviseResult = CanvasDiagramLayoutReviseResult;

// ── Document & structured block direct revision ──────────────────────────────

export const CanvasDocumentReviseCommand = Schema.Struct({
  kind: Schema.Literal("canvas-document-revise"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  title: Schema.optional(boundedNonEmptyText(256)),
  blocks: Schema.Array(CanvasBlock).pipe(Schema.minItems(1), Schema.maxItems(128)),
  directions: Schema.optional(
    Schema.Array(CanvasDirection).pipe(Schema.maxItems(CANVAS_MAX_DIRECTIONS)),
  ),
  actor: CanvasActor,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
}).annotations(strict);
export type CanvasDocumentReviseCommand = typeof CanvasDocumentReviseCommand.Type;

export const CanvasBlockEdit = Schema.Union(
  Schema.Struct({
    op: Schema.Literal("replace"),
    blockId: CanvasBlockId,
    block: CanvasBlock,
  }).annotations(strict),
  Schema.Struct({
    op: Schema.Literal("insert-after"),
    afterBlockId: Schema.optional(CanvasBlockId),
    block: CanvasBlock,
  }).annotations(strict),
  Schema.Struct({
    op: Schema.Literal("delete"),
    blockId: CanvasBlockId,
  }).annotations(strict),
  Schema.Struct({
    op: Schema.Literal("move"),
    blockId: CanvasBlockId,
    afterBlockId: Schema.optional(CanvasBlockId),
  }).annotations(strict),
);
export type CanvasBlockEdit = typeof CanvasBlockEdit.Type;

export const CanvasSpreadsheetImportRequest = Schema.Struct({
  kind: Schema.Literal("canvas-spreadsheet-import"),
  canvasId: CanvasId,
  expectedSequence: Schema.Int.pipe(Schema.positive()),
  fileName: boundedNonEmptyText(256),
  format: Schema.Literal("csv", "tsv", "xlsx"),
  base64: Schema.NonEmptyString.pipe(Schema.maxLength(7_400_000)),
  title: Schema.optional(boundedNonEmptyText(120)),
}).annotations(strict);
export type CanvasSpreadsheetImportRequest = typeof CanvasSpreadsheetImportRequest.Type;

export const CanvasSpreadsheetImportResult = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    sequence: Schema.Int.pipe(Schema.positive()),
    blockId: CanvasBlockId,
    warnings: Schema.Array(boundedNonEmptyText(512)).pipe(Schema.maxItems(64)),
  }).annotations(strict),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasBoardDenialCode,
    message: boundedNonEmptyText(1_024),
  }).annotations(strict),
);
export type CanvasSpreadsheetImportResult = typeof CanvasSpreadsheetImportResult.Type;

// ── Decoders ─────────────────────────────────────────────────────────────────

export const decodeCanvasCommentId = Schema.decodeUnknownSync(CanvasCommentId);
export const decodeCanvasCommentReplyId = Schema.decodeUnknownSync(CanvasCommentReplyId);
export const decodeCanvasCommentAnchor = Schema.decodeUnknownSync(CanvasCommentAnchor);
export const decodeCanvasComment = Schema.decodeUnknownSync(CanvasComment);
export const decodeCanvasCommentReply = Schema.decodeUnknownSync(CanvasCommentReply);
export const decodeCanvasCommentAddCommand = Schema.decodeUnknownSync(CanvasCommentAddCommand);
export const decodeCanvasCommentReplyCommand = Schema.decodeUnknownSync(CanvasCommentReplyCommand);
export const decodeCanvasCommentResolveCommand = Schema.decodeUnknownSync(
  CanvasCommentResolveCommand,
);
export const decodeCanvasCommentDeleteCommand = Schema.decodeUnknownSync(
  CanvasCommentDeleteCommand,
);
export const decodeCanvasCommentSendToAgentCommand = Schema.decodeUnknownSync(
  CanvasCommentSendToAgentCommand,
);
export const decodeCanvasCommentSentToAgent = Schema.decodeUnknownSync(CanvasCommentSentToAgent);
export const decodeCanvasCommentCommand = Schema.decodeUnknownEither(CanvasCommentCommand);
export const decodeCanvasCommentAdded = Schema.decodeUnknownSync(CanvasCommentAdded);
export const decodeCanvasCommentReplied = Schema.decodeUnknownSync(CanvasCommentReplied);
export const decodeCanvasCommentResolved = Schema.decodeUnknownSync(CanvasCommentResolved);
export const decodeCanvasCommentDeleted = Schema.decodeUnknownSync(CanvasCommentDeleted);
export const decodeCanvasDiagramNodePosition = Schema.decodeUnknownSync(CanvasDiagramNodePosition);
export const decodeCanvasDiagramLayoutReviseCommand = Schema.decodeUnknownSync(
  CanvasDiagramLayoutReviseCommand,
);
export const decodeCanvasDiagramLayoutRevised = Schema.decodeUnknownSync(
  CanvasDiagramLayoutRevised,
);
export const decodeCanvasDiagramLayoutReviseResult = Schema.decodeUnknownSync(
  CanvasDiagramLayoutReviseResult,
);
export const decodeCanvasPlanTaskReviseCommand = Schema.decodeUnknownSync(
  CanvasPlanTaskReviseCommand,
);
export const decodeCanvasDocumentReviseCommand = Schema.decodeUnknownSync(
  CanvasDocumentReviseCommand,
);
export const decodeCanvasBlockEdit = Schema.decodeUnknownSync(CanvasBlockEdit);
export const decodeCanvasSpreadsheetImportRequest = Schema.decodeUnknownSync(
  CanvasSpreadsheetImportRequest,
);
export const decodeCanvasSpreadsheetImportResult = Schema.decodeUnknownSync(
  CanvasSpreadsheetImportResult,
);
export const decodeCanvasDeckProposeCommand = Schema.decodeUnknownSync(CanvasDeckProposeCommand);
export const decodeCanvasDesignSystemApplyCommand = Schema.decodeUnknownSync(
  CanvasDesignSystemApplyCommand,
);
export const decodeCanvasPlanTaskReviseResult = Schema.decodeUnknownSync(
  CanvasPlanTaskReviseResult,
);
export const decodeCanvasCommentOrigin = Schema.decodeUnknownSync(CanvasCommentOrigin);
export const decodeCanvasCommentEvent = Schema.decodeUnknownSync(CanvasCommentEvent);
export const decodeCanvasCommentsOutcome = Schema.decodeUnknownSync(CanvasCommentsOutcome);
export const decodeCanvasCommentCommandResult = Schema.decodeUnknownSync(
  CanvasCommentCommandResult,
);
