import type { CanvasBlock } from "@octant/contracts/canvas";
import type { HomeWidgetGlyph, HomeWidgetSize } from "@octant/contracts/home-widgets";
import { canvasBlockLabel } from "./canvasBlockLabel";

/**
 * Displayable, non-interactive Canvas block kinds that may be pinned read-only
 * to Home. Excludes interactive controls (`action`, `choice`, `plan`,
 * `spreadsheet`), prototype/media surfaces (`design`, `mockup`, `video`,
 * `image`, `map`, `whiteboard`), layout containers (`dashboard`, `flow`, `deck`, `tabs`,
 * `columns`), and bare structural chrome (`heading`, `divider`, `link`,
 * `citation`, `diff`, reference stubs).
 */
const PINNABLE_CANVAS_BLOCK_KINDS: ReadonlySet<CanvasBlock["kind"]> = new Set<CanvasBlock["kind"]>([
  "metric",
  "progress",
  "status",
  "key-value",
  "chart",
  "table",
  "bar-list",
  "heatmap",
  "treemap",
  "comparison-matrix",
  "timeline",
  "rich-text",
  "callout",
  "summary",
  "math",
  "code-excerpt",
  "pseudocode",
  "diagram",
  "sequence",
  "state",
  "er",
  "swimlane",
  "mindmap",
]);

/** Whether a Canvas block can be pinned read-only onto the Home board. */
export function isHomePinnableCanvasBlock(block: CanvasBlock): boolean {
  return PINNABLE_CANVAS_BLOCK_KINDS.has(block.kind);
}

export interface PinnedCanvasBlockDefaults {
  readonly title: string;
  readonly sourceLabel?: string;
  readonly icon: HomeWidgetGlyph;
  readonly sizes: ReadonlyArray<HomeWidgetSize>;
  readonly defaultSize: HomeWidgetSize;
}

function clampText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function firstMarkdownHeadingOrLine(markdown: string): string | undefined {
  for (const rawLine of markdown.split("\n")) {
    const cleaned = rawLine
      .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s+)/, "")
      .replace(/[*_`~]/g, "")
      .trim();
    if (cleaned.length > 0) return clampText(cleaned, 60);
  }
  return undefined;
}

function preferredBlockTitle(block: CanvasBlock, canvasTitle: string): string {
  let candidate: string | undefined;
  switch (block.kind) {
    case "metric":
    case "progress":
    case "status":
      candidate = block.label;
      break;
    case "chart":
    case "callout":
      candidate = block.title;
      break;
    case "bar-list":
    case "heatmap":
      candidate = block.valueLabel;
      break;
    case "treemap":
      candidate = block.measures[0]?.label;
      break;
    case "math":
      candidate = block.layout === "display" ? block.caption : undefined;
      break;
    case "rich-text":
      candidate = firstMarkdownHeadingOrLine(block.text);
      break;
    default:
      break;
  }
  const trimmedCandidate = candidate?.trim();
  if (trimmedCandidate !== undefined && trimmedCandidate.length > 0) {
    return clampText(trimmedCandidate, 80);
  }
  const trimmedCanvas = canvasTitle.trim();
  if (trimmedCanvas.length > 0) return clampText(trimmedCanvas, 80);
  const label = canvasBlockLabel(block).trim();
  if (label.length > 0) {
    return clampText(`${label.slice(0, 1).toUpperCase()}${label.slice(1)}`, 80);
  }
  return "Canvas block";
}

function preferredBlockIcon(block: CanvasBlock): HomeWidgetGlyph {
  switch (block.kind) {
    case "chart":
    case "heatmap":
    case "treemap":
    case "bar-list":
    case "comparison-matrix":
      return "chart";
    case "metric":
    case "progress":
    case "status":
      return "gauge";
    case "diagram":
    case "sequence":
    case "state":
    case "er":
    case "swimlane":
    case "mindmap":
      return "branch";
    default:
      return "list";
  }
}

function preferredBlockSizing(block: CanvasBlock): {
  readonly sizes: ReadonlyArray<HomeWidgetSize>;
  readonly defaultSize: HomeWidgetSize;
} {
  switch (block.kind) {
    case "metric":
    case "progress":
    case "status":
      return { sizes: ["small", "wide", "large"], defaultSize: "small" };
    case "key-value":
    case "rich-text":
    case "callout":
    case "summary":
      return { sizes: ["small", "wide", "large"], defaultSize: "wide" };
    default:
      return { sizes: ["wide", "large"], defaultSize: "wide" };
  }
}

/** Derive default widget metadata when pinning a Canvas block to Home. */
export function pinnedCanvasBlockDefaults(
  block: CanvasBlock,
  canvasTitle: string,
): PinnedCanvasBlockDefaults {
  const source = canvasTitle.trim();
  const sizing = preferredBlockSizing(block);
  return {
    title: preferredBlockTitle(block, canvasTitle),
    ...(source.length > 0 ? { sourceLabel: clampText(source, 120) } : {}),
    icon: preferredBlockIcon(block),
    sizes: sizing.sizes,
    defaultSize: sizing.defaultSize,
  };
}
