import {
  CANVAS_WHITEBOARD_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasWhiteboardBlock,
} from "@octant/contracts/canvas";

/**
 * Worked whiteboard returned by Canvas `describe` for the `whiteboard` kind:
 * three sections side by side that cluster their notes, a title written on
 * the board, a shape for the decision, and connectors from each problem
 * straight across to the idea that answers it. Notes sit 180 points apart so
 * none overlaps another, and no line crosses a note.
 */
export function onboardingWorkshopWhiteboardExample(): CanvasWhiteboardBlock {
  const block = decodeCanvasBlock({
    blockId: "onboarding-workshop",
    schemaVersion: CANVAS_WHITEBOARD_SCHEMA_VERSION,
    kind: "whiteboard",
    title: "Onboarding workshop",
    sections: [
      {
        sectionId: "stalls",
        label: "Where people stall",
        x: 0,
        y: 0,
        width: 220,
        height: 600,
        tone: "danger",
      },
      { sectionId: "ideas", label: "Ideas", x: 300, y: 0, width: 220, height: 600, tone: "accent" },
      { sectionId: "next", label: "Next", x: 600, y: 0, width: 260, height: 600, tone: "success" },
    ],
    items: [
      {
        itemId: "heading",
        type: "text",
        text: "First ten minutes",
        x: 0,
        y: -48,
        width: 420,
        size: "title",
      },
      {
        itemId: "project-first",
        type: "note",
        text: "Setup asks for a Project before showing anything",
        x: 30,
        y: 48,
      },
      {
        itemId: "import-hidden",
        type: "note",
        text: "Nobody finds the import button",
        x: 30,
        y: 228,
      },
      {
        itemId: "empty-canvas",
        type: "note",
        text: "An empty artifact looks broken",
        x: 30,
        y: 408,
      },
      {
        itemId: "sample",
        type: "note",
        text: "Start from a sample Project",
        x: 330,
        y: 48,
        tone: "accent",
      },
      {
        itemId: "import-first",
        type: "note",
        text: "Offer import on the first screen",
        x: 330,
        y: 228,
        tone: "accent",
      },
      {
        itemId: "finished",
        type: "note",
        text: "Show a finished artifact while the first one is written",
        x: 330,
        y: 408,
        tone: "accent",
      },
      {
        itemId: "test",
        type: "shape",
        shape: "diamond",
        label: "Test with five people",
        x: 640,
        y: 58,
        width: 180,
        height: 140,
      },
      {
        itemId: "draft",
        type: "note",
        text: "Draft the sample Project",
        x: 650,
        y: 228,
        tone: "success",
      },
    ],
    connectors: [
      { connectorId: "c1", from: "project-first", to: "sample", label: "answers" },
      { connectorId: "c2", from: "import-hidden", to: "import-first" },
      { connectorId: "c3", from: "empty-canvas", to: "finished" },
      { connectorId: "c4", from: "sample", to: "test", style: "dashed" },
    ],
  });
  if (block.kind !== "whiteboard")
    throw new Error("The whiteboard example must decode as a whiteboard.");
  return block;
}
