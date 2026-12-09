import {
  getDocument,
  GlobalWorkerOptions,
  PasswordException,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";

/**
 * The PDF renderer of an attachment, loaded only in the chunk a PDF's viewer
 * opens. Pages are drawn by PDF.js into canvases in this window, because the
 * platform's own viewer runs only as a browser plugin: it needs `plugins` on
 * the app's window, an `object-src` the app's policy refuses, and a frame that
 * is not sandboxed, and none of those is allowed.
 *
 * What a PDF can do here is drawing and nothing else: PDF.js 6 compiles no
 * code from a document (it has no `eval` path left), its scripting runs only
 * in a viewer's separate sandbox, which is not loaded, and no annotation layer
 * is drawn, so a link in the file is never followed. XFA forms stay off, and
 * WebAssembly is not used, so the app's policy needs no `wasm-unsafe-eval`.
 */

/** Pictures inside a page larger than this are not drawn, as with attachment pictures. */
const MAX_IMAGE_PIXELS = 24_000_000;

let worker: Worker | undefined;

function sharedWorker(): Worker {
  // Built by the bundler as a file of the app's own origin, like the
  // editor's workers, so `worker-src 'self'` admits it with no CDN or blob.
  worker ??= new PdfWorker();
  GlobalWorkerOptions.workerPort = worker;
  return worker;
}

export interface PdfPages {
  readonly pageCount: number;
  /** Draws one page at the given CSS width into `canvas`. */
  readonly draw: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    cssWidth: number,
  ) => Promise<PdfDrawOutcome>;
  /** The page's words, for a screen reader; empty where it has none. */
  readonly text: (pageNumber: number) => Promise<string>;
  readonly close: () => void;
}

export type PdfDrawOutcome = { readonly status: "drawn" } | { readonly status: "failed" };

export type PdfOpenOutcome =
  | { readonly status: "open"; readonly pages: PdfPages }
  | { readonly status: "password" }
  | { readonly status: "damaged" };

/** The largest canvas a page is drawn into, in device pixels. */
const MAX_CANVAS_PIXELS = 16_000_000;

// The shared worker refuses a new document while the last one is still being
// let go of, so an open waits for the last close to finish.
let closing: Promise<void> = Promise.resolve();

export async function openPdf(bytes: Uint8Array): Promise<PdfOpenOutcome> {
  await closing;
  sharedWorker();
  let task: PDFDocumentLoadingTask;
  try {
    task = getDocument({
      data: bytes,
      enableXfa: false,
      useWasm: false,
      isOffscreenCanvasSupported: true,
      maxImageSize: MAX_IMAGE_PIXELS,
      // Nothing is fetched on the document's behalf: the bytes are all there is.
      disableRange: true,
      disableStream: true,
      disableAutoFetch: true,
      useWorkerFetch: false,
    });
  } catch {
    return { status: "damaged" };
  }
  let pdf: PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (error) {
    closing = task.destroy().catch(() => undefined);
    return error instanceof PasswordException ? { status: "password" } : { status: "damaged" };
  }
  return { status: "open", pages: pagesOf(pdf) };
}

function pagesOf(pdf: PDFDocumentProxy): PdfPages {
  return {
    pageCount: pdf.numPages,
    async draw(pageNumber, canvas, cssWidth) {
      try {
        const page = await pdf.getPage(pageNumber);
        const unit = page.getViewport({ scale: 1 });
        const ratio = Math.max(1, window.devicePixelRatio || 1);
        const wanted = (cssWidth / unit.width) * ratio;
        const fits = Math.sqrt(MAX_CANVAS_PIXELS / (unit.width * unit.height));
        const viewport = page.getViewport({ scale: Math.min(wanted, fits) });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
        return { status: "drawn" };
      } catch {
        return { status: "failed" };
      }
    },
    async text(pageNumber) {
      try {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        return content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      } catch {
        return "";
      }
    },
    close() {
      closing = pdf.loadingTask.destroy().catch(() => undefined);
    },
  };
}
