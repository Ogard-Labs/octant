import type { CanvasDesignSystem } from "@octant/contracts/canvas";
import { canvasLookFileName, canvasLookFileText } from "@octant/domain/canvas-library-policy";

/** Hands a file to the person's browser to save, or says it could not. */
export type CanvasLookFileSaver = (fileName: string, text: string) => boolean;

/**
 * Saves a look as a look file through the browser's own download: the
 * window builds the file from the look it already holds, so nothing is sent
 * to the host or anywhere else.
 */
export function saveCanvasLookFile(
  designSystem: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">,
  save: CanvasLookFileSaver = downloadText,
): boolean {
  return save(canvasLookFileName(designSystem.name), canvasLookFileText(designSystem));
}

function downloadText(fileName: string, text: string): boolean {
  if (typeof URL.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}
