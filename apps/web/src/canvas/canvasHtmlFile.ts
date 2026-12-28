import type { CanvasBlockId, CanvasNodeId } from "@octant/contracts/canvas";
import { canvasSpreadsheetXlsxDownloadName } from "@octant/domain";
import {
  CANVAS_DOCX_MIME_TYPE,
  CANVAS_PPTX_MIME_TYPE,
  type CanvasHtmlFileRequest,
  type CanvasHtmlFileResult,
  type CanvasHtmlFileSlide,
} from "@octant/contracts/canvas-export";

/**
 * Save or copy a Canvas as one self-contained HTML file, from this window.
 *
 * The host renders the file under the same read check as opening the Canvas
 * and hands it back; the window then writes it to a download or the
 * clipboard. Nothing is uploaded and no destination is called, so there is no
 * approval card: the file only reaches the person's own device. Each function
 * returns the line the Canvas surface shows, and never claims a save or a
 * copy that did not happen.
 */
export type CanvasHtmlFileLoader = (
  request: CanvasHtmlFileRequest,
) => Promise<CanvasHtmlFileResult>;

const reviewedFormats = {
  csv: { name: "CSV", mimeType: "text/csv;charset=utf-8" },
  docx: { name: "Word", mimeType: CANVAS_DOCX_MIME_TYPE },
  pptx: { name: "PowerPoint", mimeType: CANVAS_PPTX_MIME_TYPE },
  xlsx: {
    name: "Excel",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
};

function reviewedFormat(form: CanvasHtmlFileRequest["form"]) {
  return form === "csv" || form === "docx" || form === "xlsx" || form === "pptx"
    ? reviewedFormats[form]
    : undefined;
}

export async function saveCanvasHtmlFile(
  load: CanvasHtmlFileLoader,
  request: CanvasHtmlFileRequest,
  preview?: { readonly fileName: string; readonly matches: (bytes: Uint8Array) => boolean },
): Promise<string> {
  const format = reviewedFormat(request.form);
  if (format !== undefined && preview === undefined)
    return `Review the ${format.name} file before downloading.`;
  const result = await render(load, request);
  if (
    format !== undefined &&
    result.kind !== "refused" &&
    (result.kind !== "ready-binary" ||
      result.canvasId !== request.canvasId ||
      result.versionId !== request.versionId ||
      result.mimeType !== format.mimeType)
  ) {
    return `The returned file does not match the selected version or ${format.name} format.`;
  }
  if (result.kind === "ready-tsx") {
    // A TSX module is source text, saved as text rather than as a page.
    return download(result.tsx, result.fileName, "text/plain;charset=utf-8")
      ? `Saved ${result.fileName}.`
      : "This window cannot save files.";
  }
  if (result.kind === "ready-binary") {
    try {
      const fileName =
        request.form === "xlsx"
          ? canvasSpreadsheetXlsxDownloadName(result.fileName)
          : result.fileName;
      const bytes = decodeBase64Bytes(result.base64);
      if (
        format !== undefined &&
        preview !== undefined &&
        (preview.fileName !== fileName || !preview.matches(bytes))
      ) {
        return `The ${format.name} file differs from the preview. Review this version again.`;
      }
      if (!download(bytes, fileName, result.mimeType)) return "This window cannot save files.";
      return format !== undefined ? `Download requested for ${fileName}.` : `Saved ${fileName}.`;
    } catch {
      return "Could not confirm the download. Check Downloads before trying again.";
    }
  }
  if (result.kind !== "ready") return result.message;
  if (!download(result.html, result.fileName, "text/html;charset=utf-8")) {
    return "This window cannot save files. Use Copy HTML instead.";
  }
  return withNotes(`Saved ${result.fileName}.`, result);
}

export async function copyCanvasHtml(
  load: CanvasHtmlFileLoader,
  request: CanvasHtmlFileRequest,
): Promise<string> {
  const result = await render(load, request);
  if (result.kind === "ready-tsx") return "Copy takes the HTML file; save the TSX file instead.";
  if (result.kind === "ready-binary") {
    return "Copy takes the HTML file; save this export file instead.";
  }
  if (result.kind !== "ready") return result.message;
  const clipboard = globalThis.navigator?.clipboard;
  if (clipboard === undefined || typeof clipboard.writeText !== "function") {
    return "This window has no clipboard to copy to. Use Save as HTML file instead.";
  }
  try {
    await clipboard.writeText(result.html);
  } catch {
    // The host refused the clipboard; nothing was copied and nothing is claimed.
    return "The clipboard refused the HTML. Use Save as HTML file instead.";
  }
  return withNotes("Copied the artifact as HTML.", result);
}

/**
 * The stills of a version's slides that run script, asked of the host as the
 * slide's PNG, which it draws from the slide's running page in its own
 * browser. Each slide is asked for once; a slide the host cannot draw has no
 * still, and draws its markup instead.
 */
export function deckSlideStills(
  load: CanvasHtmlFileLoader,
  request: (slide: CanvasHtmlFileSlide) => CanvasHtmlFileRequest,
): (deckBlockId: CanvasBlockId, slideId: CanvasNodeId) => Promise<string | undefined> {
  const asked = new Map<string, Promise<string | undefined>>();
  return (deckBlockId, slideId) => {
    const key = `${String(deckBlockId)}\n${String(slideId)}`;
    const known = asked.get(key);
    if (known !== undefined) return known;
    const still = render(load, request({ deckBlockId, slideId })).then((result) =>
      result.kind === "ready-binary" && result.mimeType === "image/png"
        ? `data:image/png;base64,${result.base64}`
        : undefined,
    );
    asked.set(key, still);
    return still;
  };
}

/**
 * The host's picture of a version's slide, asked for each time it is copied
 * (the host keeps the decks it drew most recently, so a second copy is
 * quick). It fails with the host's reason when there is no picture.
 */
export function deckSlidePictures(
  load: CanvasHtmlFileLoader,
  request: (slide: CanvasHtmlFileSlide) => CanvasHtmlFileRequest,
): (deckBlockId: CanvasBlockId, slideId: CanvasNodeId) => Promise<Blob> {
  return async (deckBlockId, slideId) => {
    const result = await render(load, request({ deckBlockId, slideId }));
    if (result.kind === "ready-binary" && result.mimeType === "image/png") {
      return new Blob([decodeBase64Bytes(result.base64)], { type: "image/png" });
    }
    throw new Error(
      result.kind === "refused" ? result.message : "This computer could not draw this slide.",
    );
  };
}

const PRINT_FRAME_SELECTOR = 'iframe[data-octant-print-frame="true"]';
const PRINT_LOAD_TIMEOUT_MS = 10_000;
const PRINT_CLEANUP_TIMEOUT_MS = 60_000;

/**
 * Print only the host-rendered self-contained Canvas HTML document inside a
 * hidden sandboxed frame so the surrounding Octant shell, toolbars, and modal
 * backdrops are never printed.
 */
export async function printCanvasHtml(
  load: CanvasHtmlFileLoader,
  request: CanvasHtmlFileRequest,
): Promise<string> {
  const result = await render(load, request);
  if (result.kind === "ready-tsx" || result.kind === "ready-binary") {
    return "Print takes the HTML file; save this export file instead.";
  }
  if (result.kind !== "ready") return result.message;
  const printed = await printHtmlInFrame(result.html, result.fileName);
  if (!printed) {
    return "This window cannot print this artifact directly. Use Export HTML instead.";
  }
  return withNotes("Opened the print dialog for this artifact.", result);
}

/**
 * Print a page in a hidden frame that never runs script. `prepare` runs once
 * the page has loaded and before the print dialog opens, such as to hand the
 * page the faces it is drawn in.
 */
export function printHtmlInFrame(
  html: string,
  title: string,
  prepare?: (iframe: HTMLIFrameElement) => Promise<unknown>,
): Promise<boolean> {
  if (typeof document === "undefined" || document.body === null) {
    return Promise.resolve(false);
  }
  for (const stale of document.querySelectorAll(PRINT_FRAME_SELECTOR)) {
    stale.remove();
  }
  const iframe = document.createElement("iframe");
  iframe.className = "canvas-print-frame";
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("data-octant-print-frame", "true");
  iframe.title = title;
  // `allow-same-origin` lets this parent window invoke `contentWindow.print()`,
  // and `allow-modals` permits the browser print dialog from a sandboxed frame.
  // `allow-scripts` is deliberately omitted so design markup can never run script.
  iframe.setAttribute("sandbox", "allow-same-origin allow-modals");

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean, removeNow: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(loadTimer);
      iframe.removeEventListener("load", onLoad);
      iframe.removeEventListener("error", onError);
      if (removeNow) iframe.remove();
      resolve(ok);
    };

    const onError = () => finish(false, true);

    const onLoad = () => {
      if (prepare === undefined) {
        printLoaded();
        return;
      }
      // The page has loaded, so preparing it gets its own time, and the print
      // goes ahead without what it prepares once that runs out.
      clearTimeout(loadTimer);
      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        clearTimeout(prepareTimer);
        printLoaded();
      };
      const prepareTimer = setTimeout(start, PRINT_LOAD_TIMEOUT_MS);
      void prepare(iframe).then(start, start);
    };

    const printLoaded = () => {
      const frameWindow = iframe.contentWindow;
      if (frameWindow === null || typeof frameWindow.print !== "function") {
        finish(false, true);
        return;
      }
      let cleaned = false;
      let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
        frameWindow.removeEventListener("afterprint", cleanup);
        iframe.remove();
      };
      frameWindow.addEventListener("afterprint", cleanup, { once: true });
      try {
        frameWindow.focus?.();
        frameWindow.print();
      } catch {
        cleanup();
        finish(false, true);
        return;
      }
      if (!cleaned) {
        cleanupTimer = setTimeout(cleanup, PRINT_CLEANUP_TIMEOUT_MS);
      }
      finish(true, false);
    };

    const loadTimer = setTimeout(() => finish(false, true), PRINT_LOAD_TIMEOUT_MS);
    iframe.addEventListener("load", onLoad, { once: true });
    iframe.addEventListener("error", onError, { once: true });
    iframe.srcdoc = html;
    document.body.append(iframe);
  });
}

/** A frame picture request: the HTML file request with the frame it draws. */
export type CanvasFramePictureRequest = Omit<CanvasHtmlFileRequest, "form" | "frame"> & {
  readonly frame: NonNullable<CanvasHtmlFileRequest["frame"]>;
};

/** Asks the host to draw a frame; a window's Canvas client alone carries it. */
export type CanvasFramePictureLoader = (
  request: CanvasFramePictureRequest,
) => Promise<CanvasHtmlFileResult>;

/**
 * One design frame as a PNG the host drew for this window, as Studio draws
 * it, or the host's reason when it drew none. It is a read of the version
 * named, like opening it, and goes nowhere but this window.
 */
export async function drawCanvasFrame(
  load: CanvasFramePictureLoader,
  request: CanvasFramePictureRequest,
): Promise<
  | { readonly kind: "ready"; readonly picture: Blob }
  | { readonly kind: "refused"; readonly message: string }
> {
  let result: CanvasHtmlFileResult;
  try {
    result = await load(request);
  } catch {
    return { kind: "refused", message: "This computer could not draw the frame." };
  }
  if (result.kind === "refused") return { kind: "refused", message: result.message };
  if (result.kind !== "ready-binary" || result.mimeType !== "image/png") {
    return { kind: "refused", message: "This computer drew no picture of the frame." };
  }
  return {
    kind: "ready",
    picture: new Blob([decodeBase64Bytes(result.base64)], { type: "image/png" }),
  };
}

/** The frame's picture, or undefined when the host drew none. */
export async function canvasFramePicture(
  load: CanvasFramePictureLoader,
  request: CanvasFramePictureRequest,
): Promise<Blob | undefined> {
  const drawn = await drawCanvasFrame(load, request);
  return drawn.kind === "ready" ? drawn.picture : undefined;
}

async function render(
  load: CanvasHtmlFileLoader,
  request: CanvasHtmlFileRequest,
): Promise<CanvasHtmlFileResult> {
  try {
    return await load(request);
  } catch {
    return {
      kind: "refused",
      code: "unavailable",
      message: `The ${reviewedFormat(request.form)?.name ?? "HTML"} file could not be made.`,
    };
  }
}

/** What the person should know about what the file holds. */
function withNotes(
  receipt: string,
  result: Extract<CanvasHtmlFileResult, { readonly kind: "ready" }>,
): string {
  const notes = [receipt];
  if (result.imagesLeftOut > 0) {
    notes.push(
      result.imagesLeftOut === 1
        ? "One image was left out to keep the file small."
        : `${String(result.imagesLeftOut)} images were left out to keep the file small.`,
    );
  }
  if (result.writesDesignMarkup) {
    notes.push("Design markup is included as written; Octant does not check it for secrets.");
  }
  return notes.join(" ");
}

function decodeBase64Bytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function download(
  contents: string | Uint8Array<ArrayBuffer>,
  fileName: string,
  type: string,
): boolean {
  if (typeof URL.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(new Blob([contents], { type }));
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noreferrer";
    document.body.append(anchor);
    try {
      anchor.click();
      return true;
    } finally {
      anchor.remove();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
