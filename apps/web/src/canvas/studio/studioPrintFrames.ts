import type { CanvasDesignBlock, CanvasDesignFontFaceResolution } from "@octant/contracts/canvas";
import { printHtmlInFrame } from "../canvasHtmlFile";
import {
  designDocument,
  designFrameDimensions,
  type DesignFrameThemeValues,
} from "../blocks/designDocument";
import { installFrameFonts } from "../blocks/designFrameFonts";

/**
 * The chosen frames as one page to print, one frame to a sheet at the
 * frame's own size, in the order the design holds them. It is the same page
 * Studio draws, with every chosen frame shown; it runs no script.
 */
export function studioFramesPrintDocument(
  block: CanvasDesignBlock,
  frameIds: ReadonlyArray<string>,
  options: {
    readonly theme?: DesignFrameThemeValues;
    readonly assetUrls: ReadonlyMap<string, string>;
  },
): string | undefined {
  const chosen = block.frames.filter((frame) => frameIds.includes(String(frame.frameId)));
  if (chosen.length === 0) return undefined;
  const sheets = chosen.map((frame, index) => {
    const { width, height } = designFrameDimensions(block, frame);
    const page = `octant-sheet-${String(index + 1)}`;
    return [
      `@page ${page} { size: ${String(width)}px ${String(height)}px; margin: 0; }`,
      `html body .octant-frame:nth-of-type(${String(index + 1)}) { page: ${page}; width: ${String(width)}px; height: ${String(height)}px; }`,
    ].join("\n");
  });
  return designDocument(block, {
    frameIds: chosen.map((frame) => String(frame.frameId)),
    ...(options.theme === undefined ? {} : { theme: options.theme }),
    assetUrls: options.assetUrls,
    hostStyles: [
      "html body .octant-frame { display: block; min-height: 0; overflow: hidden; break-after: page; }",
      "html body .octant-frame:last-of-type { break-after: auto; }",
      ...sheets,
    ].join("\n"),
  });
}

/** Opens the print dialog for the chosen frames, where the person saves them as one PDF. */
export async function printStudioFrames(
  block: CanvasDesignBlock,
  frameIds: ReadonlyArray<string>,
  options: {
    readonly theme?: DesignFrameThemeValues;
    readonly assetUrls: ReadonlyMap<string, string>;
    readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
  },
): Promise<string> {
  const html = studioFramesPrintDocument(block, frameIds, options);
  if (html === undefined) return "Choose at least one frame to print.";
  const printed = await printHtmlInFrame(html, block.title, (iframe) =>
    installFrameFonts(iframe, options.resolvedFonts),
  );
  return printed
    ? `Opened the print dialog for ${chosenCount(frameIds.length)}. Save it as a PDF there.`
    : "This window cannot print. Use Export in the artifact instead.";
}

function chosenCount(count: number): string {
  return count === 1 ? "1 frame" : `${String(count)} frames`;
}
