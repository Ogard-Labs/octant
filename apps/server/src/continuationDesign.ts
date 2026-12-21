import type { CanvasVersion } from "@octant/contracts";
import type { DesktopContinuationTarget } from "@octant/contracts/continue-on-desktop";

/**
 * Whether a design a window sends to a phone is one the thread made: the
 * Canvas came from this exact thread, and its current version holds a design
 * with that block. The phone still reads the Canvas under its own pairing, so
 * this check only keeps an offer from naming a place that is not there.
 */
export function continuationDesignOnThread(
  target: DesktopContinuationTarget,
  current: Pick<CanvasVersion, "definition"> | undefined,
): boolean {
  const design = target.canvas;
  if (design === undefined) return true;
  if (current === undefined) return false;
  const { provenance, blocks } = current.definition;
  return (
    provenance.mode === target.mode &&
    String(provenance.threadId) === target.threadId &&
    blocks.some((block) => block.kind === "design" && String(block.blockId) === design.blockId)
  );
}
