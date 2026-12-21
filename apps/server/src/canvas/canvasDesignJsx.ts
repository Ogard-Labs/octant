import {
  canvasDesignMarkupHasJsx,
  type CanvasBlock,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { rewriteDesignJsxScripts, type CanvasJsxTransform } from "@octant/domain";

/**
 * Turns a running design's JSX into plain script with Sucrase, pinned in this
 * package and bundled into a chunk of its own. The chunk loads the first time
 * a page holds JSX, never when the server starts: each path that draws a
 * running design awaits `loadCanvasJsxTransform` first, so the drawing itself
 * stays synchronous. Sucrase writes `React.createElement` calls, which the
 * kit's React answers, and touches nothing but the JSX: the script keeps its
 * own syntax, and the page keeps its policy and containment.
 */

type SucraseTransform = typeof import("sucrase").transform;

let sucrase: SucraseTransform | undefined;
let loading: Promise<void> | undefined;

function holdsJsx(block: CanvasBlock): boolean {
  return (
    block.kind === "design" &&
    block.runsScript === true &&
    block.frames.some((frame) => canvasDesignMarkupHasJsx(frame.html))
  );
}

/**
 * Loads the JSX transform, once, when one of `blocks` is a running design
 * written in JSX. A failed load is not kept, so the next page tries again; the
 * page drawn meanwhile says its JSX could not be turned into script.
 */
export function loadCanvasJsxTransform(blocks: ReadonlyArray<CanvasBlock>): Promise<void> {
  if (sucrase !== undefined || !blocks.some(holdsJsx)) return Promise.resolve();
  loading ??= import("sucrase").then(
    (module) => {
      sucrase = module.transform;
    },
    () => {
      loading = undefined;
    },
  );
  return loading;
}

export const transformCanvasJsx: CanvasJsxTransform = (source) => {
  if (sucrase === undefined) {
    return { ok: false, message: "the transform has not loaded yet; open the prototype again." };
  }
  try {
    const { code } = sucrase(source, {
      transforms: ["jsx"],
      jsxRuntime: "classic",
      production: true,
      disableESTransforms: true,
    });
    return { ok: true, code };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
};

/** A design with each frame's JSX turned into plain script; any other design comes back as it is. */
export function canvasDesignWithoutJsx(block: CanvasDesignBlock): CanvasDesignBlock {
  if (!holdsJsx(block)) return block;
  // A caller that drew without loading first still starts the load, so the
  // next page can draw the script.
  if (sucrase === undefined) void loadCanvasJsxTransform([block]);
  // The rewritten frame is read by the design policy again, with the assets
  // the design declares.
  const assets = new Set((block.assets ?? []).map((asset) => String(asset.assetId)));
  let changed = false;
  const frames = block.frames.map((frame) => {
    const html = rewriteDesignJsxScripts(frame.html, transformCanvasJsx, assets);
    if (html === frame.html) return frame;
    changed = true;
    return { ...frame, html };
  });
  return changed ? { ...block, frames } : block;
}
