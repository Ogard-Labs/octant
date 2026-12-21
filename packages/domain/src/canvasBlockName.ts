import type { CanvasBlock } from "@octant/contracts/canvas";

/** A kind's name in sentence case, every hyphen a space: "Rich text". */
function kindName(kind: CanvasBlock["kind"]): string {
  const words = kind.replaceAll("-", " ");
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

/**
 * What a reader calls a block: the name it carries where it has one (a
 * heading's text, a metric's label, a chart's title, a table's caption, a
 * sheet's or a design's title), a word for its kind where it has none, and
 * otherwise the kind in sentence case. Comments, the document's markers,
 * version compare, pinning, the review of an agent's suggestion and that
 * review's refusals all name a block this way, so they agree.
 */
export function canvasBlockName(block: CanvasBlock): string {
  switch (block.kind) {
    case "heading":
      return block.text;
    case "metric":
      return block.label;
    case "chart":
      return block.title ?? block.figure?.caption ?? kindName(block.kind);
    case "table":
      return block.figure?.caption ?? kindName(block.kind);
    case "spreadsheet":
      return block.title;
    case "diagram":
      return "Board";
    case "sequence":
      return "Sequence";
    case "state":
      return "State machine";
    case "er":
      return "Entity relationship";
    case "swimlane":
      return "Swimlane";
    case "mindmap":
      return "Mind map";
    case "comparison-matrix":
      return "Comparison matrix";
    case "math":
      return block.layout === "display" ? (block.caption ?? "Formula") : "Math";
    case "map":
      return block.title ?? "Map";
    case "whiteboard":
      return block.title ?? "Whiteboard";
    case "mockup":
    case "design":
    case "flow":
    case "deck":
      return block.title;
    case "plan":
    case "dashboard":
      return block.title;
    case "callout":
      return block.title ?? "Callout";
    case "tabs":
      return "Tabs";
    case "columns":
      return "Columns";
    default:
      return kindName(block.kind);
  }
}
