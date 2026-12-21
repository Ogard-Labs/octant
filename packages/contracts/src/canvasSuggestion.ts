import { Schema } from "effect";
import {
  CANVAS_MAX_BLOCKS,
  CanvasActor,
  CanvasBlockId,
  CanvasDefinition,
  CanvasId,
  CanvasSchemaVersion,
  CanvasVersionId,
} from "./canvas";
import { UtcTimestamp } from "./events";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// ── Suggestions ──────────────────────────────────────────────────────────────
//
// A Canvas set to have its agent suggest (`agentEdits: "suggest"`) takes an
// agent's revision as a suggestion: the host keeps it beside the Canvas, as
// facts of its own `canvas-suggestions` aggregate, never as a version. The
// person decides each change, or all of them; the changes accepted become one
// `agent-turn` version once every change is decided, and rejected ones are
// never written. No share, export or artifact sync reads these facts.

const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

export const CanvasSuggestionId = GuidString.pipe(Schema.brand("CanvasSuggestionId"));
export type CanvasSuggestionId = typeof CanvasSuggestionId.Type;

/** At most every block added and every block removed, plus the order and the Canvas itself. */
export const CANVAS_MAX_SUGGESTION_CHANGES = CANVAS_MAX_BLOCKS * 2 + 2;
export const CANVAS_SUGGESTION_PROMPT_MAX_CHARS = 512;

/**
 * One change a suggestion makes, which the person decides on its own: a block
 * added, removed or changed (`block:<blockId>`), the order of the blocks both
 * versions hold (`order`), or the Canvas's own title, look, page setup,
 * directions or presentation (`canvas`).
 */
export const CanvasSuggestionChangeId = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(160),
  Schema.isPattern(/^(?:block:[A-Za-z0-9][A-Za-z0-9._:-]*|order|canvas)$/u),
);
export type CanvasSuggestionChangeId = typeof CanvasSuggestionChangeId.Type;

export const CanvasSuggestionChange = Schema.Union([
  Schema.Struct({
    changeId: CanvasSuggestionChangeId,
    kind: Schema.Literals(["added", "removed", "changed"]),
    blockId: CanvasBlockId,
  }),
  Schema.Struct({ changeId: Schema.Literal("order"), kind: Schema.Literal("order") }),
  Schema.Struct({ changeId: Schema.Literal("canvas"), kind: Schema.Literal("canvas") }),
]);
export type CanvasSuggestionChange = typeof CanvasSuggestionChange.Type;

export const CanvasSuggestionDecision = Schema.Literals(["accepted", "rejected"]);
export type CanvasSuggestionDecision = typeof CanvasSuggestionDecision.Type;

export const CanvasSuggestionScope = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("change"), changeId: CanvasSuggestionChangeId }),
  Schema.Struct({ kind: Schema.Literal("all") }),
]);
export type CanvasSuggestionScope = typeof CanvasSuggestionScope.Type;

/**
 * What the agent suggested: the Canvas as its revision would leave it, the
 * head it was written against, and the changes between them.
 */
export const CanvasSuggestion = Schema.Struct({
  suggestionId: CanvasSuggestionId,
  baseVersionId: CanvasVersionId,
  baseSequence: PositiveInt,
  /** The agent whose revision this is; an accepted set is its version. */
  author: CanvasActor,
  /** The agent turn the revision came from, so an accepted set is stamped with it. */
  turnId: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u),
  ),
  prompt: boundedNonEmptyText(CANVAS_SUGGESTION_PROMPT_MAX_CHARS),
  proposedAt: UtcTimestamp,
  definition: CanvasDefinition,
  changes: Schema.Array(CanvasSuggestionChange).check(
    Schema.isMaxLength(CANVAS_MAX_SUGGESTION_CHANGES),
  ),
});
export type CanvasSuggestion = typeof CanvasSuggestion.Type;

export const CanvasSuggestionDecisionEntry = Schema.Struct({
  changeId: CanvasSuggestionChangeId,
  decision: CanvasSuggestionDecision,
});
export type CanvasSuggestionDecisionEntry = typeof CanvasSuggestionDecisionEntry.Type;

// ── Journal frames ───────────────────────────────────────────────────────────

export const CANVAS_SUGGESTION_PROPOSED = "canvas.suggestion-proposed@1";
export const CANVAS_SUGGESTION_DECIDED = "canvas.suggestion-decided@1";
export const CANVAS_SUGGESTION_REBASED = "canvas.suggestion-rebased@1";

/**
 * The agent suggested changes. A suggestion with no changes takes back the
 * one it replaces. `sequence` is the aggregate's version after this frame, so
 * a replay applies each frame once.
 */
export const CanvasSuggestionProposed = Schema.Struct({
  canvasId: CanvasId,
  sequence: PositiveInt,
  suggestion: CanvasSuggestion,
  /** The suggestion still pending when this one came, which this one replaces. */
  replaces: Schema.optional(CanvasSuggestionId),
});
export type CanvasSuggestionProposed = typeof CanvasSuggestionProposed.Type;

/**
 * The person decided one change or all of them. When the decision leaves no
 * change undecided and at least one accepted, `applied` names the version the
 * accepted set became, journaled in the same transaction.
 */
export const CanvasSuggestionDecided = Schema.Struct({
  canvasId: CanvasId,
  sequence: PositiveInt,
  suggestionId: CanvasSuggestionId,
  scope: CanvasSuggestionScope,
  decision: CanvasSuggestionDecision,
  decidedAt: UtcTimestamp,
  applied: Schema.optional(Schema.Struct({ versionId: CanvasVersionId, sequence: PositiveInt })),
});
export type CanvasSuggestionDecided = typeof CanvasSuggestionDecided.Type;

/**
 * The person changed the Canvas's setting while a suggestion waited on the
 * head it was made against. That version differs from the head only in the
 * setting, which a suggestion never changes, so the suggestion moves onto it
 * and stays open to accept. Journaled with the setting's version.
 */
export const CanvasSuggestionRebased = Schema.Struct({
  canvasId: CanvasId,
  sequence: PositiveInt,
  suggestionId: CanvasSuggestionId,
  baseVersionId: CanvasVersionId,
  baseSequence: PositiveInt,
  rebasedAt: UtcTimestamp,
});
export type CanvasSuggestionRebased = typeof CanvasSuggestionRebased.Type;

export const CanvasSuggestionEvent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("proposed"), event: CanvasSuggestionProposed }),
  Schema.Struct({ kind: Schema.Literal("decided"), event: CanvasSuggestionDecided }),
  Schema.Struct({ kind: Schema.Literal("rebased"), event: CanvasSuggestionRebased }),
]);
export type CanvasSuggestionEvent = typeof CanvasSuggestionEvent.Type;

// ── Reads ────────────────────────────────────────────────────────────────────

/** A pending suggestion as the person's review reads it. */
export const CanvasSuggestionView = Schema.Struct({
  ...CanvasSuggestion.fields,
  decisions: Schema.Array(CanvasSuggestionDecisionEntry).check(
    Schema.isMaxLength(CANVAS_MAX_SUGGESTION_CHANGES),
  ),
  /**
   * The Canvas moved on from the head the suggestion was made against, so it
   * can only be dismissed: no change of it can be accepted any more.
   */
  stale: Schema.Boolean,
  /**
   * This suggestion replaced one the person had begun deciding, so those
   * decisions were cleared. Set until the person decides on this one, and
   * carried to a suggestion that replaces this one before they do.
   */
  earlierDecisionsCleared: Schema.optional(Schema.Literal(true)),
});
export type CanvasSuggestionView = typeof CanvasSuggestionView.Type;

export const CanvasSuggestionsOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    /** The suggestions aggregate's version the read saw. */
    sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    suggestion: Schema.optional(CanvasSuggestionView),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: boundedNonEmptyText(1_024),
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }),
]);
export type CanvasSuggestionsOutcome = typeof CanvasSuggestionsOutcome.Type;

// ── Commands ─────────────────────────────────────────────────────────────────

/**
 * The person's decision on one change of the pending suggestion, or on all of
 * it. `suggestionSequence` is the version of the Canvas's suggestions the
 * review read, so a decision on a suggestion the agent has since replaced, or
 * that was decided elsewhere since, is refused and the review reads again.
 */
export const CanvasSuggestionDecideCommand = Schema.Struct({
  kind: Schema.Literal("canvas-suggestion-decide"),
  canvasId: CanvasId,
  suggestionId: CanvasSuggestionId,
  scope: CanvasSuggestionScope,
  decision: CanvasSuggestionDecision,
  suggestionSequence: PositiveInt,
});
export type CanvasSuggestionDecideCommand = typeof CanvasSuggestionDecideCommand.Type;

export const CanvasSuggestionDenialCode = Schema.Literals([
  "malformed-request",
  "unauthorized",
  "unavailable",
  /** The Canvas moved on from the suggestion's head; only Reject all is left. */
  "stale-head",
  /** The suggestion changed since the review read it: replaced, or decided elsewhere. */
  "stale-version",
  /** No such suggestion is pending. */
  "no-suggestion",
  "unknown-change",
  /** The accepted changes do not make a Canvas on their own. */
  "invalid-result",
  /**
   * An accepted chart, metric, or table reads a sheet the person's decisions
   * leave out: one they rejected, or whose removal they accepted.
   */
  "sheet-left-out",
]);
export type CanvasSuggestionDenialCode = typeof CanvasSuggestionDenialCode.Type;

export const CanvasSuggestionDecideResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    canvasId: CanvasId,
    suggestionId: CanvasSuggestionId,
    /** Every change is decided and the suggestion is gone. */
    closed: Schema.Boolean,
    /** The version the accepted set became, when this decision closed it. */
    applied: Schema.optional(Schema.Struct({ versionId: CanvasVersionId, sequence: PositiveInt })),
  }),
  Schema.Struct({
    kind: Schema.Literal("denied"),
    denialCode: CanvasSuggestionDenialCode,
    message: boundedNonEmptyText(1_024),
  }),
]);
export type CanvasSuggestionDecideResult = typeof CanvasSuggestionDecideResult.Type;

/**
 * The person's choice of how the Canvas takes its agent's revisions, written
 * as a version of the head like any setting of theirs. It answers as a board
 * revision does.
 */
export const CanvasAgentEditsCommand = Schema.Struct({
  kind: Schema.Literal("canvas-agent-edits"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  actor: CanvasActor,
  expectedSequence: PositiveInt,
  schemaVersion: CanvasSchemaVersion,
  issuedAt: UtcTimestamp,
  agentEdits: Schema.Literals(["direct", "suggest"]),
});
export type CanvasAgentEditsCommand = typeof CanvasAgentEditsCommand.Type;

/** What a held revise answers the agent with: nothing changed yet. */
export const CanvasReviseSuggested = Schema.Struct({
  suggestionId: CanvasSuggestionId,
  canvasId: CanvasId,
  baseVersionId: CanvasVersionId,
  baseSequence: PositiveInt,
  changes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** A suggestion was pending and this one replaced it. */
  replaced: Schema.Boolean,
});
export type CanvasReviseSuggested = typeof CanvasReviseSuggested.Type;

export const decodeCanvasSuggestionId = Schema.decodeUnknownSync(
  CanvasSuggestionId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSuggestion = Schema.decodeUnknownSync(
  CanvasSuggestion,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSuggestionEvent = Schema.decodeUnknownSync(
  CanvasSuggestionEvent,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSuggestionView = Schema.decodeUnknownSync(
  CanvasSuggestionView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSuggestionsOutcome = Schema.decodeUnknownSync(
  CanvasSuggestionsOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSuggestionDecideCommand = Schema.decodeUnknownSync(
  CanvasSuggestionDecideCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasSuggestionDecideResult = Schema.decodeUnknownSync(
  CanvasSuggestionDecideResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasAgentEditsCommand = Schema.decodeUnknownSync(
  CanvasAgentEditsCommand,
  STRICT_DECODE_OPTIONS,
);
