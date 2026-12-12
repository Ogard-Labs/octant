import {
  getDocument,
  PasswordException,
  PDFWorker,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import { startPdfWorker } from "./pdfWorkerPort";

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

/** The largest canvas a page is drawn into, in device pixels. */
const MAX_CANVAS_PIXELS = 16_000_000;

/**
 * How long an open or one page's drawing may take. A worker script that never
 * loads never answers, and a crafted PDF can keep the worker busy for good;
 * past this the PDF reads as unreadable and the worker is replaced, so the
 * next PDF does not wait behind it.
 */
export const PDF_WORK_TIMEOUT_MS = 20_000;

interface SharedWorker {
  readonly port: Worker;
  readonly pdfWorker: PDFWorker;
  /** Set by a fatal worker error or a timeout: the next open starts a new one. */
  broken: boolean;
  /** The documents opening or open on it. It is ended only once none is. */
  users: number;
}

// One worker for every document, passed to each by `worker:` so that no
// document's loading task owns it. Letting each task make its own from a
// shared port meant closing one PDF while it loaded tore the worker down under
// the next, which then read as damaged. For the same reason a worker that
// broke or timed out is ended only once no other document is still on it: a
// late timeout from a PDF already closed ended the worker a newer one used.
let shared: SharedWorker | undefined;

function acquireWorker(): SharedWorker {
  if (shared === undefined || shared.broken) {
    const old = shared;
    shared = undefined;
    if (old !== undefined) endIfIdle(old);
    const port = startPdfWorker();
    const next: SharedWorker = {
      port,
      pdfWorker: PDFWorker.create({ port }),
      broken: false,
      users: 0,
    };
    port.addEventListener("error", () => {
      next.broken = true;
    });
    shared = next;
  }
  shared.users += 1;
  return shared;
}

function releaseWorker(worker: SharedWorker): void {
  worker.users -= 1;
  endIfIdle(worker);
}

/** Ends a worker no document uses that is broken or no longer the shared one. */
function endIfIdle(worker: SharedWorker): void {
  if (worker.users > 0 || (worker === shared && !worker.broken)) return;
  if (worker === shared) shared = undefined;
  worker.pdfWorker.destroy();
  worker.port.terminate();
}

type Bounded<T> = { readonly status: "done"; readonly value: T } | { readonly status: "timed-out" };

async function bounded<T>(work: Promise<T>): Promise<Bounded<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ readonly status: "timed-out" }>((resolve) => {
    timer = setTimeout(() => resolve({ status: "timed-out" }), PDF_WORK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      work.then((value) => ({ status: "done" as const, value })),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface PdfDrawing {
  readonly done: Promise<PdfDrawOutcome>;
  /** Stops a drawing still in progress; its outcome is then `cancelled`. */
  readonly cancel: () => void;
}

export interface PdfPages {
  readonly pageCount: number;
  /** Draws one page at the given CSS width into `canvas`. */
  readonly draw: (pageNumber: number, canvas: HTMLCanvasElement, cssWidth: number) => PdfDrawing;
  /** The page's words, for a screen reader; empty where it has none. */
  readonly text: (pageNumber: number) => Promise<string>;
  readonly close: () => void;
}

export type PdfDrawOutcome =
  | { readonly status: "drawn"; readonly aspect: number }
  | { readonly status: "cancelled" }
  | { readonly status: "failed" };

export type PdfOpenOutcome =
  | { readonly status: "open"; readonly pages: PdfPages }
  | { readonly status: "password" }
  | { readonly status: "damaged" }
  /** The worker would not start or did not answer in time. */
  | { readonly status: "unreadable" };

export async function openPdf(bytes: Uint8Array): Promise<PdfOpenOutcome> {
  let worker: SharedWorker;
  try {
    worker = acquireWorker();
  } catch {
    return { status: "unreadable" };
  }
  let task: PDFDocumentLoadingTask;
  try {
    task = getDocument({
      data: bytes,
      worker: worker.pdfWorker,
      enableXfa: false,
      useWasm: false,
      isOffscreenCanvasSupported: true,
      disableWorkerRendering: true,
      maxImageSize: MAX_IMAGE_PIXELS,
      // Nothing is fetched on the document's behalf: the bytes are all there is.
      disableRange: true,
      disableStream: true,
      disableAutoFetch: true,
      useWorkerFetch: false,
    });
  } catch {
    worker.broken = true;
    releaseWorker(worker);
    return { status: "unreadable" };
  }
  let opened: Bounded<PDFDocumentProxy>;
  try {
    opened = await bounded(task.promise);
  } catch (error) {
    void task.destroy().catch(() => undefined);
    releaseWorker(worker);
    return error instanceof PasswordException ? { status: "password" } : { status: "damaged" };
  }
  if (opened.status === "timed-out") {
    void task.destroy().catch(() => undefined);
    worker.broken = true;
    releaseWorker(worker);
    return { status: "unreadable" };
  }
  return { status: "open", pages: pagesOf(opened.value, worker) };
}

function pagesOf(pdf: PDFDocumentProxy, worker: SharedWorker): PdfPages {
  let closed = false;
  return {
    pageCount: pdf.numPages,
    draw(pageNumber, canvas, cssWidth) {
      let cancelled = false;
      let rendering: RenderTask | undefined;
      const work = (async (): Promise<PdfDrawOutcome> => {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return { status: "cancelled" };
        const unit = page.getViewport({ scale: 1 });
        const ratio = Math.max(1, window.devicePixelRatio || 1);
        const wanted = (cssWidth / unit.width) * ratio;
        const fits = Math.sqrt(MAX_CANVAS_PIXELS / (unit.width * unit.height));
        const viewport = page.getViewport({ scale: Math.min(wanted, fits) });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        rendering = page.render({ canvas, viewport });
        await rendering.promise;
        return { status: "drawn", aspect: unit.width / unit.height };
      })();
      const done = bounded(work).then(
        (outcome): PdfDrawOutcome => {
          if (outcome.status === "done") return outcome.value;
          rendering?.cancel();
          // A drawing let go of while it waited is no sign the worker is stuck.
          if (cancelled) return { status: "cancelled" };
          worker.broken = true;
          return { status: "failed" };
        },
        (): PdfDrawOutcome => (cancelled ? { status: "cancelled" } : { status: "failed" }),
      );
      return {
        done,
        cancel() {
          cancelled = true;
          rendering?.cancel();
        },
      };
    },
    async text(pageNumber) {
      try {
        const read = await bounded(pdf.getPage(pageNumber).then((page) => page.getTextContent()));
        if (read.status === "timed-out") return "";
        return read.value.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      } catch {
        return "";
      }
    },
    close() {
      if (closed) return;
      closed = true;
      void pdf.loadingTask.destroy().catch(() => undefined);
      releaseWorker(worker);
    },
  };
}
