import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasVersion,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasVersion,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import {
  decodeCanvasAgentEditsCommand,
  decodeCanvasSuggestionDecideCommand,
  type CanvasAgentEditsCommand,
  type CanvasSuggestion,
  type CanvasSuggestionChange,
  type CanvasSuggestionDecided,
  type CanvasSuggestionDecideCommand,
  type CanvasSuggestionDecision,
  type CanvasSuggestionDecisionEntry,
  type CanvasSuggestionDenialCode,
  type CanvasSuggestionEvent,
  type CanvasSuggestionScope,
  type CanvasSuggestionView,
} from "@octant/contracts/canvas-suggestion";
import type { UtcTimestamp } from "@octant/contracts/events";
import type { CanvasDiagramLayoutRevisionAdmitResult } from "./canvasBoardPolicy";
import { canvasBlockName } from "./canvasBlockName";
import { designDeclaredFamilies } from "./canvasDesignFrameKit";
import { canvasDesignWearingLook } from "./canvasDesignSystemPolicy";
import { assertCanvasVersionAppend } from "./canvasLifecyclePolicy";
import { CanvasPolicyRejected, validateCanvasDefinition } from "./canvasPolicy";
import { computeCanvasCheckpointDiff } from "./canvasRevisionPolicy";

/**
 * The Canvas's own fields a suggestion can change, decided together as the
 * `canvas` change. The provenance is the revision's, the setting the person's,
 * and the sources stay as they are, so none of those is a change to decide.
 */
const CANVAS_OWN_FIELDS = [
  "title",
  "presentation",
  "designSystem",
  "document",
  "directions",
] as const;

/** Equality that ignores the order keys were written in. */
export function sameCanvasValue(left: unknown, right: unknown): boolean {
  return stableCanvasJson(left) === stableCanvasJson(right);
}

/** The same text for the same value, whatever order its keys were written in. */
export function stableCanvasJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : inner,
  );
}

const blockChangeId = (block: Pick<CanvasBlock, "blockId">): string =>
  `block:${String(block.blockId)}`;

/**
 * A block as its own settings leave it. A chart, metric or table that reads a
 * sheet of the same Canvas stores what the sheet reads, written in whenever
 * the Canvas is checked; those values follow the sheet, whose change is
 * decided on its own, so they are never a decision of the reading block's.
 */
export function canvasBlockOwnSettings(block: CanvasBlock): unknown {
  if (block.kind === "chart" && block.sourceSheet !== undefined) {
    const { series: _series, ...own } = block;
    return own;
  }
  if (block.kind === "metric" && block.sourceSheet !== undefined) {
    const { value: _value, ...own } = block;
    return own;
  }
  if (block.kind === "table" && block.sourceSheet !== undefined) {
    const { columns: _columns, rows: _rows, ...own } = block;
    return own;
  }
  return block;
}

type Look = CanvasDefinition["designSystem"];

/**
 * A design drawn in the brand theme, moved from the look it wore to the one
 * the Canvas wears, as a look change redraws it. The redraw belongs to the
 * look change, so a design never wears a look the Canvas does not. Moving to
 * no look leaves it as it is, as removing a look does.
 */
function wearing(block: CanvasBlock, from: Look, to: Look): CanvasBlock {
  if (to === undefined || sameCanvasValue(from, to)) return block;
  return canvasDesignWearingLook(block, to, from);
}

/**
 * A brand design the agent changed under a look the person rejected, on a
 * Canvas that keeps no look. Moving to no look leaves a design as it is, so
 * `wearing` cannot take the look's redraw back; this does. The design keeps
 * the brand it had at the head and drops the faces the look brought that it
 * did not already have, keeping its own accepted change. A design that was
 * not in the brand theme at the head has no brand of its own to go back to,
 * so it keeps what the agent wrote.
 */
function withoutRejectedLook(
  after: CanvasBlock,
  before: CanvasBlock,
  look: NonNullable<Look>,
): CanvasBlock {
  if (after.kind !== "design" || after.theme !== "brand") return after;
  if (before.kind !== "design" || before.theme !== "brand" || before.brand === undefined) {
    return after;
  }
  const brought = designDeclaredFamilies(look.fonts);
  const had = designDeclaredFamilies(before.fonts);
  const fonts = (after.fonts ?? []).filter((font) => {
    const family = font.family.trim().toLowerCase();
    return !brought.has(family) || had.has(family);
  });
  const { fonts: _fonts, ...rest } = after;
  return { ...rest, brand: before.brand, ...(fonts.length === 0 ? {} : { fonts }) };
}

interface ComposedBlock {
  readonly block: CanvasBlock;
  /** Which side the block was taken from, so it can wear the composed look. */
  readonly from: "base" | "proposed";
}

/**
 * Put each block `include` picks into `result` after the nearest block before
 * it in `source` that `result` already holds, or first when none does. Walking
 * `source` in order keeps a run of picked blocks in its own order.
 */
function insertAfterPredecessor(
  result: Array<ComposedBlock>,
  source: ReadonlyArray<CanvasBlock>,
  from: ComposedBlock["from"],
  include: (block: CanvasBlock) => boolean,
): void {
  source.forEach((block, index) => {
    if (!include(block)) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before -= 1) {
      const previous = source[before];
      if (previous === undefined) continue;
      const position = result.findIndex(
        (candidate) => String(candidate.block.blockId) === String(previous.blockId),
      );
      if (position !== -1) {
        at = position + 1;
        break;
      }
    }
    result.splice(at, 0, { block, from });
  });
}

/**
 * The blocks of a suggestion with only the changes `accepts` takes. The blocks
 * both versions hold keep the head's order unless the new order is accepted;
 * a removal the person rejected keeps its block where it stood, and an
 * addition they accepted takes the place the agent gave it.
 */
function composeBlocks(
  base: ReadonlyArray<CanvasBlock>,
  proposed: ReadonlyArray<CanvasBlock>,
  accepts: (changeId: string) => boolean,
): Array<ComposedBlock> {
  const baseById = new Map(base.map((block) => [String(block.blockId), block]));
  const proposedById = new Map(proposed.map((block) => [String(block.blockId), block]));
  const skeleton = accepts("order") ? proposed : base;
  const result: Array<ComposedBlock> = [];
  for (const block of skeleton) {
    const id = String(block.blockId);
    const before = baseById.get(id);
    const after = proposedById.get(id);
    if (before === undefined || after === undefined) continue;
    result.push(
      accepts(blockChangeId(block))
        ? { block: after, from: "proposed" }
        : { block: before, from: "base" },
    );
  }
  insertAfterPredecessor(
    result,
    base,
    "base",
    (block) => !proposedById.has(String(block.blockId)) && !accepts(blockChangeId(block)),
  );
  insertAfterPredecessor(
    result,
    proposed,
    "proposed",
    (block) => !baseById.has(String(block.blockId)) && accepts(blockChangeId(block)),
  );
  return result;
}

/**
 * The changes between the head and what the agent suggested, each one the
 * person can decide alone: the Canvas's own fields first, then the order of
 * the blocks both hold, then each block added, removed or changed, in the
 * order a reader meets them (a removed block where it stood). A block is
 * changed only when its own settings are: what it reads from a sheet follows
 * the sheet, and a design's redraw in a new look follows the look.
 */
export function canvasSuggestionChanges(
  base: CanvasDefinition,
  proposed: CanvasDefinition,
): ReadonlyArray<CanvasSuggestionChange> {
  const changes: Array<CanvasSuggestionChange> = [];
  if (CANVAS_OWN_FIELDS.some((field) => !sameCanvasValue(base[field], proposed[field]))) {
    changes.push({ changeId: "canvas", kind: "canvas" });
  }
  const baseById = new Map(base.blocks.map((block) => [String(block.blockId), block]));
  const proposedById = new Map(proposed.blocks.map((block) => [String(block.blockId), block]));
  const sharedOrder = (blocks: ReadonlyArray<CanvasBlock>, other: ReadonlyMap<string, unknown>) =>
    blocks
      .map((block) => String(block.blockId))
      .filter((id) => other.has(id))
      .join("\n");
  if (sharedOrder(base.blocks, proposedById) !== sharedOrder(proposed.blocks, baseById)) {
    changes.push({ changeId: "order", kind: "order" });
  }
  const removed = new Set(
    base.blocks
      .filter((block) => !proposedById.has(String(block.blockId)))
      .map((block) => blockChangeId(block)),
  );
  const reading = composeBlocks(base.blocks, proposed.blocks, (changeId) => !removed.has(changeId));
  for (const { block } of reading) {
    const id = String(block.blockId);
    const before = baseById.get(id);
    const after = proposedById.get(id);
    if (before === undefined) {
      changes.push({ changeId: blockChangeId(block), kind: "added", blockId: block.blockId });
    } else if (after === undefined) {
      changes.push({ changeId: blockChangeId(block), kind: "removed", blockId: block.blockId });
    } else if (
      !sameCanvasValue(
        canvasBlockOwnSettings(wearing(before, base.designSystem, proposed.designSystem)),
        canvasBlockOwnSettings(after),
      )
    ) {
      changes.push({ changeId: blockChangeId(block), kind: "changed", blockId: block.blockId });
    }
  }
  return changes;
}

/**
 * The Canvas the head becomes with the accepted changes of a suggestion. It
 * keeps the head's setting and sources and takes the revision's provenance,
 * since the version it becomes is the agent's. Every design in the brand
 * theme wears the look the Canvas keeps, whichever side it came from; when
 * the person rejects a new look and the Canvas keeps none, a design the head
 * held goes back to its own brand and faces, keeping its accepted change. The
 * caller validates it, which reads every sheet-bound block from the sheet
 * kept, so those values follow the sheet's decision.
 */
export function composeCanvasSuggestion(
  base: CanvasDefinition,
  proposed: CanvasDefinition,
  accepted: ReadonlySet<string>,
): Record<string, unknown> {
  const takesCanvas = accepted.has("canvas");
  const keptLook = takesCanvas ? proposed.designSystem : base.designSystem;
  const baseById = new Map(base.blocks.map((block) => [String(block.blockId), block]));
  const own = Object.fromEntries(
    CANVAS_OWN_FIELDS.flatMap((field) => {
      const value = takesCanvas ? proposed[field] : base[field];
      return value === undefined ? [] : [[field, value]];
    }),
  );
  const {
    title: _title,
    presentation: _presentation,
    designSystem: _designSystem,
    document: _document,
    directions: _directions,
    ...kept
  } = base;
  return {
    ...kept,
    ...own,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    provenance: proposed.provenance,
    blocks: composeBlocks(base.blocks, proposed.blocks, (changeId) => accepted.has(changeId)).map(
      ({ block, from }) => {
        const before = baseById.get(String(block.blockId));
        // The look was rejected and the Canvas keeps none: a design the head
        // held goes back to its own brand. One the agent added keeps what the
        // agent wrote, as it has nothing else to go back to.
        if (
          from === "proposed" &&
          keptLook === undefined &&
          proposed.designSystem !== undefined &&
          before !== undefined
        ) {
          return withoutRejectedLook(block, before, proposed.designSystem);
        }
        return wearing(
          block,
          from === "base" ? base.designSystem : proposed.designSystem,
          keptLook,
        );
      },
    ),
  };
}

// ── The pending suggestion, rebuilt from the journal ────────────────────────

export interface CanvasPendingSuggestion extends CanvasSuggestion {
  readonly decisions: ReadonlyArray<CanvasSuggestionDecisionEntry>;
  /**
   * It replaced a suggestion the person had begun deciding, whose decisions
   * went with it, until the person decides on this one.
   */
  readonly earlierDecisionsCleared?: true;
}

/**
 * One Canvas's suggestions as the journal leaves them: the aggregate's
 * version, and the suggestion still waiting for the person, if any. Closed
 * suggestions stay in the journal only.
 */
export interface CanvasSuggestionState {
  readonly sequence: number;
  readonly pending?: CanvasPendingSuggestion;
}

export const EMPTY_CANVAS_SUGGESTION_STATE: CanvasSuggestionState = { sequence: 0 };

function withDecision(
  pending: CanvasPendingSuggestion,
  scope: CanvasSuggestionScope,
  decision: CanvasSuggestionDecision,
): ReadonlyArray<CanvasSuggestionDecisionEntry> {
  if (scope.kind === "all") {
    return pending.changes.map((change) => ({ changeId: change.changeId, decision }));
  }
  return [
    ...pending.decisions.filter((entry) => entry.changeId !== scope.changeId),
    { changeId: scope.changeId, decision },
  ];
}

function everyChangeDecided(
  pending: Pick<CanvasPendingSuggestion, "changes">,
  decisions: ReadonlyArray<CanvasSuggestionDecisionEntry>,
): boolean {
  return pending.changes.every((change) =>
    decisions.some((entry) => entry.changeId === change.changeId),
  );
}

/**
 * The pure reducer replay and the live path share. A frame at or below the
 * aggregate's version was applied already, so applying the journal twice
 * leaves the same state. A suggestion with no changes takes back the one it
 * replaces; a decision that leaves no change undecided closes the suggestion;
 * a rebase moves the waiting suggestion onto the setting's version, keeping
 * its decisions.
 */
export function applyCanvasSuggestionEvent(
  state: CanvasSuggestionState,
  event: CanvasSuggestionEvent,
): CanvasSuggestionState {
  const sequence = event.event.sequence;
  if (sequence <= state.sequence) return state;
  if (event.kind === "proposed") {
    const { suggestion } = event.event;
    if (suggestion.changes.length === 0) return { sequence };
    // Decisions belong to the suggestion they were made on, so a replacement
    // starts undecided and says the person's earlier decisions were cleared.
    // The notice stays until the person decides on a suggestion, however
    // often the agent replaces it first.
    const cleared =
      (state.pending?.decisions.length ?? 0) > 0 || state.pending?.earlierDecisionsCleared === true;
    return {
      sequence,
      pending: {
        ...suggestion,
        decisions: [],
        ...(cleared ? { earlierDecisionsCleared: true as const } : {}),
      },
    };
  }
  const pending = state.pending;
  if (pending === undefined || String(pending.suggestionId) !== String(event.event.suggestionId)) {
    return pending === undefined ? { sequence } : { sequence, pending };
  }
  if (event.kind === "rebased") {
    return {
      sequence,
      pending: {
        ...pending,
        baseVersionId: event.event.baseVersionId,
        baseSequence: event.event.baseSequence,
      },
    };
  }
  const decisions = withDecision(pending, event.event.scope, event.event.decision);
  if (everyChangeDecided(pending, decisions)) return { sequence };
  const { earlierDecisionsCleared: _shown, ...decidedOn } = pending;
  return { sequence, pending: { ...decidedOn, decisions } };
}

/** Whether the head has moved on from the version a suggestion was made against. */
export function canvasSuggestionIsStale(
  pending: Pick<CanvasSuggestion, "baseVersionId" | "baseSequence">,
  head: Pick<CanvasVersion, "versionId" | "sequence">,
): boolean {
  return (
    pending.baseSequence !== head.sequence ||
    String(pending.baseVersionId) !== String(head.versionId)
  );
}

/** The pending suggestion as the person's review reads it. */
export function canvasSuggestionView(
  state: CanvasSuggestionState,
  head: Pick<CanvasVersion, "versionId" | "sequence">,
): CanvasSuggestionView | undefined {
  const pending = state.pending;
  if (pending === undefined) return undefined;
  return { ...pending, stale: canvasSuggestionIsStale(pending, head) };
}

// ── The person's decisions ───────────────────────────────────────────────────

export type CanvasSuggestionDecisionAdmitResult =
  | {
      readonly kind: "accepted";
      readonly decided: Omit<CanvasSuggestionDecided, "sequence">;
      readonly closed: boolean;
      /** The version the accepted set became, when this decision closed it. */
      readonly version?: CanvasVersion;
    }
  | {
      readonly kind: "rejected";
      readonly code: CanvasSuggestionDenialCode;
      readonly message: string;
    };

function refuse(
  code: CanvasSuggestionDenialCode,
  message: string,
): CanvasSuggestionDecisionAdmitResult {
  return { kind: "rejected", code, message };
}

interface SheetReference {
  readonly blockId: string;
  readonly sheetId: string;
}

/** The sheet a chart, metric, or table reads, if it reads one. */
function sheetReadBy(block: CanvasBlock): SheetReference | undefined {
  if (block.kind !== "chart" && block.kind !== "metric" && block.kind !== "table") {
    return undefined;
  }
  const source = block.sourceSheet;
  return source === undefined
    ? undefined
    : { blockId: String(source.blockId), sheetId: String(source.sheetId) };
}

/**
 * The sheet a reference names, as the review would name it: by its
 * spreadsheet's name, and by the sheet's own name too when that spreadsheet
 * holds more than one. Undefined when the blocks hold no such sheet.
 */
function sheetNamed(
  blocks: ReadonlyArray<CanvasBlock>,
  reference: SheetReference,
): string | undefined {
  for (const block of blocks) {
    if (block.kind !== "spreadsheet" || String(block.blockId) !== reference.blockId) continue;
    const sheet = block.sheets.find((candidate) => String(candidate.sheetId) === reference.sheetId);
    if (sheet === undefined) return undefined;
    const book = canvasBlockName(block);
    return block.sheets.length > 1 ? `the sheet ${sheet.name} in ${book}` : book;
  }
  return undefined;
}

/**
 * Why the accepted set would leave a chart, metric, or table reading a sheet
 * it no longer holds, or undefined when every reader finds its sheet. A
 * reader whose sheet is gone keeps the values it last read and a reference to
 * nothing, so the person decides the two together. Only a decision of the
 * person's can do this: a reader taken from the agent's side whose sheet the
 * person rejected, or one kept from the head whose sheet's removal they
 * accepted. A reference the agent itself left without its sheet is its own,
 * and Accept all keeps it as the agent wrote it.
 */
function sheetLeftOut(
  base: CanvasDefinition,
  proposed: CanvasDefinition,
  accepted: ReadonlySet<string>,
): string | undefined {
  const composed = composeBlocks(base.blocks, proposed.blocks, (changeId) =>
    accepted.has(changeId),
  );
  const blocks = composed.map(({ block }) => block);
  for (const { block, from } of composed) {
    const reference = sheetReadBy(block);
    if (reference === undefined || sheetNamed(blocks, reference) !== undefined) continue;
    const sheet = sheetNamed((from === "base" ? base : proposed).blocks, reference);
    if (sheet === undefined) continue;
    if (from === "base") {
      const agents = proposed.blocks.find(
        (candidate) => String(candidate.blockId) === String(block.blockId),
      );
      const agentsReference = agents === undefined ? undefined : sheetReadBy(agents);
      if (
        agentsReference !== undefined &&
        agentsReference.blockId === reference.blockId &&
        agentsReference.sheetId === reference.sheetId
      ) {
        continue;
      }
    }
    const decided = from === "proposed" ? "you rejected" : "you accepted removing";
    return `${canvasBlockName(block)} reads ${sheet}, which ${decided}. Accept both or reject both.`;
  }
  return undefined;
}

/**
 * Admit the person's decision on the pending suggestion. Accepting anything,
 * and deciding one change, needs the head the suggestion was made against, so
 * nothing the person did since is undone by an old suggestion; Reject all is
 * always open, so a stale suggestion can be cleared. When the decision leaves
 * no change undecided and at least one accepted, the accepted set becomes one
 * `agent-turn` version of the head, the agent's own, checked whole as any
 * revision is. A chart, metric, or table the set keeps without the sheet it
 * reads is refused first, naming both as the review names them, so the
 * person decides them together.
 */
export function admitCanvasSuggestionDecision(input: {
  readonly command: unknown;
  readonly state: CanvasSuggestionState;
  readonly head: CanvasVersion;
  readonly nextVersionId: CanvasVersionId;
  readonly now: UtcTimestamp;
}): CanvasSuggestionDecisionAdmitResult {
  let command: CanvasSuggestionDecideCommand;
  try {
    command = decodeCanvasSuggestionDecideCommand(input.command);
  } catch {
    return refuse("malformed-request", "The decision on a suggestion is malformed.");
  }
  const head = input.head;
  if (String(command.canvasId) !== String(head.canvasId)) {
    return refuse("malformed-request", "The decision names another artifact.");
  }
  // The decision names the suggestion as the review read it, so one the
  // agent replaced since, or decided elsewhere since, is not decided blind.
  if (command.suggestionSequence !== input.state.sequence) {
    return refuse(
      "stale-version",
      "The agent's suggestion changed since you opened it. Look again, then decide.",
    );
  }
  const pending = input.state.pending;
  if (pending === undefined || String(pending.suggestionId) !== String(command.suggestionId)) {
    return refuse("no-suggestion", "That suggestion is no longer waiting. Reload to see what is.");
  }
  const scope = command.scope;
  if (
    scope.kind === "change" &&
    !pending.changes.some((change) => change.changeId === scope.changeId)
  ) {
    return refuse("unknown-change", "The suggestion makes no such change.");
  }
  const dismissing = scope.kind === "all" && command.decision === "rejected";
  if (!dismissing && canvasSuggestionIsStale(pending, head)) {
    return refuse(
      "stale-head",
      "The artifact changed after the agent suggested this, so it can only be rejected. Reject all, then ask the agent again.",
    );
  }
  const decisions = withDecision(pending, scope, command.decision);
  const closed = everyChangeDecided(pending, decisions);
  const decided: Omit<CanvasSuggestionDecided, "sequence"> = {
    canvasId: command.canvasId,
    suggestionId: command.suggestionId,
    scope,
    decision: command.decision,
    decidedAt: input.now,
  };
  const accepted = new Set(
    decisions.filter((entry) => entry.decision === "accepted").map((entry) => entry.changeId),
  );
  if (!closed || accepted.size === 0) return { kind: "accepted", decided, closed };
  const leftOut = sheetLeftOut(head.definition, pending.definition, accepted);
  if (leftOut !== undefined) return refuse("sheet-left-out", leftOut);
  let version: CanvasVersion;
  try {
    const definition = validateCanvasDefinition(
      composeCanvasSuggestion(head.definition, pending.definition, accepted),
    );
    const diff = computeCanvasCheckpointDiff(head.definition, definition);
    version = assertCanvasVersionAppend(head.canvasId, head, {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: head.canvasId,
      versionId: input.nextVersionId,
      sequence: head.sequence + 1,
      definition,
      createdBy: pending.author,
      createdAt: input.now,
      checkpoint: {
        kind: "agent-turn",
        turnId: pending.turnId,
        ...(diff.touchedBlockIds.length === 0 ? {} : { touchedBlockIds: diff.touchedBlockIds }),
        ...(diff.touchedFrameIds.length === 0 ? {} : { touchedFrameIds: diff.touchedFrameIds }),
      },
    });
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) {
      return refuse(
        "invalid-result",
        `The accepted changes do not make an artifact on their own: ${error.message} Accept what they rely on too, or reject this change.`,
      );
    }
    throw error;
  }
  return {
    kind: "accepted",
    decided: { ...decided, applied: { versionId: version.versionId, sequence: version.sequence } },
    closed,
    version,
  };
}

// ── The person's setting ─────────────────────────────────────────────────────

/**
 * Admit the person's choice of how the Canvas takes its agent's revisions as
 * a version of the head it targets. Only a person writes it; the agent's
 * revisions keep whatever the head says.
 */
export function admitCanvasAgentEditsSetting(
  input: unknown,
  current: CanvasVersion,
  now: UtcTimestamp,
): CanvasDiagramLayoutRevisionAdmitResult {
  let command: CanvasAgentEditsCommand;
  try {
    command = decodeCanvasAgentEditsCommand(input);
  } catch {
    return { kind: "rejected", code: "malformed-request", message: "The setting is malformed." };
  }
  if (command.actor.kind !== "local-user") {
    return {
      kind: "rejected",
      code: "unauthorized",
      message: "Only the person sets how the agent edits this artifact.",
    };
  }
  if (command.expectedSequence !== current.sequence) {
    return {
      kind: "rejected",
      code: "stale-version",
      message: "The artifact changed on this computer. Reload and choose again.",
    };
  }
  if (
    String(command.canvasId) !== String(current.canvasId) ||
    String(command.versionId) === String(current.versionId)
  ) {
    return {
      kind: "rejected",
      code: "malformed-request",
      message: "The setting targets the wrong version.",
    };
  }
  const suggests = command.agentEdits === "suggest";
  if (suggests === (current.definition.agentEdits === "suggest")) {
    return {
      kind: "rejected",
      code: "malformed-request",
      message: suggests
        ? "The agent already suggests its changes here."
        : "The agent already edits this artifact directly.",
    };
  }
  const { agentEdits: _previous, ...rest } = current.definition;
  let next: CanvasVersion;
  try {
    next = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: current.canvasId,
      versionId: command.versionId,
      sequence: current.sequence + 1,
      definition: validateCanvasDefinition({
        ...rest,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        ...(suggests ? { agentEdits: "suggest" } : {}),
      }),
      createdBy: command.actor,
      createdAt: now,
    });
  } catch (error) {
    return {
      kind: "rejected",
      code: "malformed-request",
      message: error instanceof Error ? error.message : "The setting failed its checks.",
    };
  }
  return { kind: "accepted", next };
}
