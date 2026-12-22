/** Where a moved block lands beside the one it was dropped on. */
export type CanvasBlockPlace = "before" | "after";

/**
 * The document's blocks with one moved beside another. Blocks a dashboard, a
 * group, a deck, or a flow places read inside their placer wherever they sit
 * in the list, so only the order of what reads at the top level changes what
 * a reader sees. Returns `undefined` when either block is missing or the move
 * would change nothing.
 */
export function canvasMoveBlock<Block extends { readonly blockId: unknown }>(
  blocks: ReadonlyArray<Block>,
  blockId: string,
  targetBlockId: string,
  place: CanvasBlockPlace,
): ReadonlyArray<Block> | undefined {
  if (blockId === targetBlockId) return undefined;
  const moved = blocks.find((block) => String(block.blockId) === blockId);
  if (moved === undefined) return undefined;
  const rest = blocks.filter((block) => String(block.blockId) !== blockId);
  const targetIndex = rest.findIndex((block) => String(block.blockId) === targetBlockId);
  if (targetIndex === -1) return undefined;
  const at = place === "before" ? targetIndex : targetIndex + 1;
  const next = [...rest.slice(0, at), moved, ...rest.slice(at)];
  const unchanged = next.every((block, index) => block === blocks[index]);
  return unchanged ? undefined : next;
}

/**
 * The move a step up or down makes among the blocks that read at the top
 * level: past the neighbour above or below, never onto a placed block.
 */
export function canvasBlockStep(
  topLevelIds: ReadonlyArray<string>,
  blockId: string,
  direction: "up" | "down",
): { readonly targetBlockId: string; readonly place: CanvasBlockPlace } | undefined {
  const index = topLevelIds.indexOf(blockId);
  if (index === -1) return undefined;
  const target = topLevelIds[direction === "up" ? index - 1 : index + 1];
  if (target === undefined) return undefined;
  return { targetBlockId: target, place: direction === "up" ? "before" : "after" };
}
