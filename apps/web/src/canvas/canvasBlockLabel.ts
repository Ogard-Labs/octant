import type { CanvasDefinition } from "@octant/contracts/canvas";

/** What a reader would call a block, for a marker's accessible name. */
export function canvasBlockLabel(block: CanvasDefinition["blocks"][number]): string {
  switch (block.kind) {
    case "heading":
      return block.text;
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
    default: {
      // A kind's name in sentence case, every hyphen a space: "Rich text".
      const words = block.kind.replaceAll("-", " ");
      return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
    }
  }
}
