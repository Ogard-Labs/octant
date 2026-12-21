import type { CanvasDefinition } from "@octant/contracts/canvas";
import { canvasBlockName } from "@octant/domain/canvas-block-name";

/**
 * What a reader would call a block, for a marker's accessible name and every
 * list that names blocks. The rule is the domain's, so the review of an
 * agent's suggestion and the host's refusals name a block the same way.
 */
export function canvasBlockLabel(block: CanvasDefinition["blocks"][number]): string {
  return canvasBlockName(block);
}
