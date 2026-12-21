import type { CanvasDefinition, CanvasDesignBlock } from "@octant/contracts/canvas";
import type { CanvasExportPanelFrames } from "../CanvasExportPanel";

/** Past this many, the frames Export names are counted rather than listed. */
const LISTED_FRAMES = 4;

/**
 * The frames Studio hands to Export: the chosen frames of one design, in
 * the design's order, and the words Export shows for them. A running design
 * is one program and exports whole, so it chooses none.
 */
export function studioExportFrames(
  definition: CanvasDefinition,
  request: { readonly blockId: string; readonly frameIds: ReadonlyArray<string> },
): CanvasExportPanelFrames | undefined {
  const block = definition.blocks.find(
    (entry): entry is CanvasDesignBlock =>
      entry.kind === "design" && String(entry.blockId) === request.blockId,
  );
  if (block === undefined || block.size === "document" || block.runsScript === true) {
    return undefined;
  }
  const wanted = new Set(request.frameIds);
  const frames = block.frames.filter((frame) => wanted.has(String(frame.frameId)));
  const [first, ...rest] = frames;
  if (first === undefined) return undefined;
  const titles = frames.map((frame) => frame.title);
  const shown =
    titles.length <= LISTED_FRAMES
      ? titles
      : [
          ...titles.slice(0, LISTED_FRAMES - 1),
          `${String(titles.length - LISTED_FRAMES + 1)} more frames`,
        ];
  const last = shown.at(-1) ?? "";
  const list = shown.length === 1 ? last : `${shown.slice(0, -1).join(", ")} and ${last}`;
  return {
    blockId: block.blockId,
    frameIds: [first.frameId, ...rest.map((frame) => frame.frameId)],
    label: `${list} from ${block.title}`,
  };
}
