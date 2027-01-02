import type { CanvasBlock, CanvasDefinition } from "@octant/contracts/canvas";
import type { CanvasContextSelection } from "@octant/contracts/canvasContext";

export type CanvasDiffChangeKind = "added" | "removed" | "modified";

export interface CanvasSubElementDiff {
  readonly kind: CanvasDiffChangeKind;
  readonly elementKind: "frame" | "node" | "screen";
  readonly id: string;
  readonly label: string;
}

export interface CanvasBlockDiff {
  readonly kind: CanvasDiffChangeKind;
  readonly blockId: string;
  readonly blockKind: CanvasBlock["kind"];
  readonly label: string;
  readonly children: ReadonlyArray<CanvasSubElementDiff>;
}

export interface CanvasDefinitionDiff {
  readonly titleChanged: boolean;
  readonly earlierTitle: string;
  readonly laterTitle: string;
  readonly blocks: ReadonlyArray<CanvasBlockDiff>;
}

function blockLabel(block: CanvasBlock): string {
  switch (block.kind) {
    case "heading":
      return block.text;
    case "callout":
    case "dashboard":
    case "deck":
    case "flow":
    case "mockup":
    case "design":
    case "plan":
    case "summary":
      return block.title ?? block.kind;
    case "spreadsheet":
      return block.title ?? block.sheets[0]?.name ?? "Spreadsheet";
    case "video":
    case "image":
      return block.caption ?? block.alt;
    default:
      return `${block.kind} (${String(block.blockId)})`;
  }
}

function diffKeyedItems<T>(
  earlier: ReadonlyArray<T>,
  later: ReadonlyArray<T>,
  idOf: (item: T) => string,
  labelOf: (item: T) => string,
  elementKind: CanvasSubElementDiff["elementKind"],
): ReadonlyArray<CanvasSubElementDiff> {
  const before = new Map(earlier.map((item) => [idOf(item), item]));
  const after = new Set(later.map(idOf));
  const diffs: CanvasSubElementDiff[] = [];
  for (const item of later) {
    const id = idOf(item);
    const prev = before.get(id);
    if (prev === undefined) {
      diffs.push({ kind: "added", elementKind, id, label: labelOf(item) });
    } else if (JSON.stringify(prev) !== JSON.stringify(item)) {
      diffs.push({ kind: "modified", elementKind, id, label: labelOf(item) });
    }
  }
  for (const item of earlier) {
    const id = idOf(item);
    if (!after.has(id)) {
      diffs.push({ kind: "removed", elementKind, id, label: labelOf(item) });
    }
  }
  return diffs;
}

function diffBlockChildren(
  earlier: CanvasBlock,
  later: CanvasBlock,
): ReadonlyArray<CanvasSubElementDiff> {
  if (earlier.kind === "design" && later.kind === "design") {
    return diffKeyedItems(
      earlier.frames,
      later.frames,
      (frame) => String(frame.frameId),
      (frame) => frame.title,
      "frame",
    );
  }
  if (earlier.kind === "mockup" && later.kind === "mockup") {
    return diffKeyedItems(
      earlier.nodes,
      later.nodes,
      (node) => String(node.nodeId),
      (node) => node.label,
      "node",
    );
  }
  if (earlier.kind === "flow" && later.kind === "flow") {
    return diffKeyedItems(
      earlier.screens,
      later.screens,
      (screen) => String(screen.screenId),
      (screen) => String(screen.screenId),
      "screen",
    );
  }
  return [];
}

/**
 * Pure structural diff between two Canvas definitions.
 *
 * Matches blocks by `blockId` across reordered lists and drills into design
 * frames (`frameId`), mockup nodes (`nodeId`), and flow screens (`screenId`)
 * so both side-by-side visual highlights and accessible change summaries read
 * the same deterministic result.
 */
export function diffCanvasDefinitions(
  earlier: Pick<CanvasDefinition, "title" | "blocks">,
  later: Pick<CanvasDefinition, "title" | "blocks">,
): CanvasDefinitionDiff {
  const before = new Map(earlier.blocks.map((block) => [String(block.blockId), block]));
  const after = new Set(later.blocks.map((block) => String(block.blockId)));
  const blocks: CanvasBlockDiff[] = [];

  for (const block of later.blocks) {
    const blockId = String(block.blockId);
    const prev = before.get(blockId);
    if (prev === undefined) {
      blocks.push({
        kind: "added",
        blockId,
        blockKind: block.kind,
        label: blockLabel(block),
        children: [],
      });
    } else if (JSON.stringify(prev) !== JSON.stringify(block)) {
      blocks.push({
        kind: "modified",
        blockId,
        blockKind: block.kind,
        label: blockLabel(block),
        children: diffBlockChildren(prev, block),
      });
    }
  }

  for (const block of earlier.blocks) {
    const blockId = String(block.blockId);
    if (!after.has(blockId)) {
      blocks.push({
        kind: "removed",
        blockId,
        blockKind: block.kind,
        label: blockLabel(block),
        children: [],
      });
    }
  }

  return {
    titleChanged: earlier.title !== later.title,
    earlierTitle: earlier.title,
    laterTitle: later.title,
    blocks,
  };
}

/** The longest name a Canvas selection carries; a Canvas title may be longer. */
const MAX_SELECTION_NAME_LENGTH = 256;

/**
 * A title as a Canvas selection may carry it. A title can be long and hold path
 * separators, as in "Home / landing"; a selection's name can do neither, and
 * the whole message is refused over one that does.
 */
export function canvasSelectionDisplayName(title: string, whenBlank = "Canvas"): string {
  const name = title
    .replace(/[\\/]+/g, "-")
    .trim()
    .slice(0, MAX_SELECTION_NAME_LENGTH)
    .trim();
  return name === "" ? whenBlank : name;
}

/** Concise human-readable label for a whole-canvas or element-scoped selection. */
export function formatCanvasContextSelection(selection: CanvasContextSelection): string {
  const base = `${selection.displayName} (v${String(selection.sequence)})`;
  if (selection.scope === "whole-canvas") {
    return selection.directionId === undefined
      ? base
      : `${base} · direction ${selection.directionId}`;
  }
  const target = selection.target;
  const targetText =
    target.kind === "block"
      ? `block ${String(target.blockId)}`
      : target.kind === "frame"
        ? `frame ${String(target.frameId)} in ${String(target.blockId)}`
        : `element ${target.nodeId} in ${String(target.blockId)}`;
  return `${base} · ${target.label ?? targetText}`;
}
