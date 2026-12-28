import type { CanvasWhiteboardBlock } from "@octant/contracts/canvas";
import {
  layoutCanvasWhiteboard,
  whiteboardOutline,
  whiteboardPictureReading,
  type WhiteboardPictureWords,
} from "@octant/domain/canvas-whiteboard-layout";
import type { WhiteboardSectionKind } from "./blocks/WhiteboardBlock";

/** What each kind asks the agent to write from a section's notes. */
const WRITES: Readonly<Record<WhiteboardSectionKind, string>> = {
  diagram:
    "a heading with the section's label, then a diagram block that draws its notes and shapes as nodes and its connections as edges",
  outline:
    "a heading with the section's label, then a rich-text block that lists its notes as a Markdown outline, with notes that say the same thing under one point",
  deck: "a deck: a design at size slide with one frame per slide, opening on the section's label and giving each note or group of like notes a slide, and the deck block that presents those frames",
};

/**
 * What the Canvas's thread is asked when a person turns a whiteboard section
 * into another kind: the section's notes in reading order, the connections
 * between them, and where the new block goes. The board itself stays.
 */
export function whiteboardSectionPrompt(input: {
  readonly title: string;
  readonly canvasId: string;
  readonly sequence: number;
  readonly block: CanvasWhiteboardBlock;
  readonly sectionId: string;
  readonly into: WhiteboardSectionKind;
  /** The alt text of each picture the board places, by its image block. */
  readonly pictures?: WhiteboardPictureWords;
}): string {
  const group = whiteboardOutline(input.block, input.pictures).groups.find(
    (candidate) => candidate.sectionId === input.sectionId,
  );
  const label = group?.label ?? input.sectionId;
  const layout = layoutCanvasWhiteboard(input.block);
  const inSection = new Set(
    layout.items
      .filter((placed) => placed.sectionId === input.sectionId)
      .map((placed) => String(placed.item.itemId)),
  );
  const words = new Map(
    input.block.items.map((item) => [
      String(item.itemId),
      item.type === "image"
        ? whiteboardPictureReading(input.pictures?.(String(item.imageBlockId)))
        : item.type === "shape"
          ? (item.label ?? item.shape)
          : item.text,
    ]),
  );
  const links = layout.connectors
    .filter(
      ({ connector }) =>
        inSection.has(String(connector.from)) && inSection.has(String(connector.to)),
    )
    .map(({ connector }) => {
      const from = words.get(String(connector.from)) ?? String(connector.from);
      const to = words.get(String(connector.to)) ?? String(connector.to);
      return connector.label === undefined
        ? `"${from}" to "${to}"`
        : `"${from}" to "${to}" (${connector.label})`;
    });
  const entries = group?.entries ?? [];
  return [
    `Revise the artifact "${input.title}" (canvasId ${input.canvasId}, version ${String(input.sequence)}).`,
    `Turn the section "${label}" of the whiteboard ${String(input.block.blockId)} into ${WRITES[input.into]}.`,
    "Put it right after the whiteboard, and keep the whiteboard and every other block as they are, including block ids and order.",
    entries.length === 0
      ? "The section holds no notes yet: say so rather than inventing any."
      : `Its notes, top to bottom: ${entries.map((entry) => `"${entry}"`).join("; ")}.`,
    ...(links.length === 0 ? [] : [`Its connections: ${links.join("; ")}.`]),
    "Read the artifact with the octant_canvas tool first, and describe the kind you write before you write it.",
  ].join("\n");
}
