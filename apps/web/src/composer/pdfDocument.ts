import {
  getDocument,
  PasswordException,
  PDFWorker,
  TextLayer,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import { startPdfWorker } from "./pdfWorkerPort";

/**
 * The PDF renderer for attachments and local files, loaded only when a viewer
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
// The attachment dialog and any number of split previews share this window.
const MAX_LIVE_PIXELS = 2 * MAX_CANVAS_PIXELS;
let livePixels = 0;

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

async function bounded<T>(work: Promise<T>, signal?: AbortSignal): Promise<Bounded<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { promise: cancelled, reject: abort } = Promise.withResolvers<never>();
  signal?.addEventListener("abort", abort);
  const timeout = new Promise<{ readonly status: "timed-out" }>((resolve) => {
    timer = setTimeout(() => resolve({ status: "timed-out" }), PDF_WORK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      work.then((value) => ({ status: "done" as const, value })),
      cancelled,
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export interface PdfDrawing {
  readonly done: Promise<PdfDrawOutcome>;
  /** Stops a drawing still in progress and releases any finished backing store. */
  readonly cancel: () => void;
}

export interface PdfPages {
  readonly pageCount: number;
  /** Draws one page at the given CSS width into `canvas`. */
  readonly draw: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    cssWidth: number,
    selection?: { readonly layer: HTMLElement; readonly pageObjectNumber: number },
  ) => PdfDrawing;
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

export async function openPdf(bytes: Uint8Array, signal?: AbortSignal): Promise<PdfOpenOutcome> {
  if (signal?.aborted) return { status: "unreadable" };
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
    opened = await bounded(task.promise, signal);
  } catch (error) {
    void task.destroy().catch(() => undefined);
    releaseWorker(worker);
    if (signal?.aborted) return { status: "unreadable" };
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

// Use PDF.js's positioned text only. Stop before a compressed stream can
// expand into more than one page's text budget or an excessive number of nodes.
function selectableText(page: PDFPageProxy, container: HTMLElement, scale: number) {
  type Content = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
  let bytes = 256 * 1024;
  let runs = 10_000;
  const encoder = new TextEncoder();
  const textContentSource = page.streamTextContent().pipeThrough(
    new TransformStream<Content, Content>({
      transform(part, controller) {
        runs -= part.items.length;
        if (runs < 0) throw Error("Too many text runs");
        for (const item of part.items) {
          if (!("str" in item)) continue;
          if (item.str.length > bytes || (bytes -= encoder.encode(item.str).length) < 0) {
            throw Error("Page text too large");
          }
        }
        controller.enqueue(part);
      },
    }),
  );
  const viewport = page.getViewport({ scale });
  container.style.setProperty("--total-scale-factor", String(scale * viewport.userUnit));
  return new TextLayer({ textContentSource, container, viewport });
}

function pagesOf(pdf: PDFDocumentProxy, worker: SharedWorker): PdfPages {
  let closed = false;
  const drawings = new Set<() => void>();
  // PDF.js caches each page's operator list and decoded images beyond the
  // lifetime of the canvas. A resize can overlap another draw of that proxy.
  const users = new Map<PDFPageProxy, number>();
  // Images reused across pages also live in the document cache. PDF.js
  // requires every draw to stop before clearing it. Count pending page
  // requests and accessibility reads, but not already painted canvases.
  let jobs = 0;
  let needsCleanup = false;
  let cleaning: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  function cleanWhenIdle(allowRetry = true) {
    if (closed || jobs !== 0 || !needsCleanup || cleaning) return;
    clearTimeout(retry);
    needsCleanup = false;
    cleaning = pdf.cleanup().then(
      () => {
        cleaning = undefined;
      },
      () => {
        // A cancelled operator stream may still be draining. Retry once
        // after PDF.js's cancellation delay, or when the next read ends.
        cleaning = undefined;
        needsCleanup = true;
        if (allowRetry && !closed) retry = setTimeout(() => cleanWhenIdle(false), 250);
      },
    );
  }
  function finishJob() {
    jobs--;
    cleanWhenIdle();
  }
  return {
    pageCount: pdf.numPages,
    draw(pageNumber, canvas, cssWidth, selection) {
      const controller = new AbortController();
      const { signal } = controller;
      let rendering: RenderTask | undefined;
      let layer: TextLayer | undefined;
      let active: PDFPageProxy | undefined;
      let pixels = 0;
      function releasePage() {
        rendering = undefined;
        layer = undefined;
        if (!active) return;
        const page = active;
        active = undefined;
        const count = users.get(page) ?? 0;
        if (count > 1) users.set(page, count - 1);
        else {
          users.delete(page);
          // PDF.js defers cleanup if a cancelled operator stream is still draining.
          page.cleanup();
        }
      }
      function cancel() {
        if (signal.aborted) return;
        controller.abort();
        drawings.delete(cancel);
        rendering?.cancel();
        layer?.cancel();
        releasePage();
        selection?.layer.replaceChildren();
        if (pixels > 0) {
          canvas.width = canvas.height = 0;
          livePixels -= pixels;
        }
      }
      drawings.add(cancel);
      jobs++;
      const work = (async (): Promise<PdfDrawOutcome> => {
        if (cleaning) await cleaning;
        if (closed || signal.aborted) return { status: "cancelled" };
        const page = await pdf.getPage(pageNumber);
        if (signal.aborted) return { status: "cancelled" };
        active = page;
        users.set(page, (users.get(page) ?? 0) + 1);
        // The host extracts and quotes only generation-zero page objects.
        if (selection && (page.ref?.num !== selection.pageObjectNumber || page.ref.gen !== 0)) {
          return { status: "failed" };
        }
        const unit = page.getViewport({ scale: 1 });
        const ratio = Math.max(1, globalThis.devicePixelRatio || 1);
        const wanted = (cssWidth / unit.width) * ratio;
        const available = Math.min(MAX_CANVAS_PIXELS, MAX_LIVE_PIXELS - livePixels);
        const fits = Math.sqrt(available / (unit.width * unit.height));
        const viewport = page.getViewport({ scale: Math.min(wanted, fits) });
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);
        if (
          !(
            width > 0 &&
            height > 0 &&
            width <= 32767 &&
            height <= 32767 &&
            width * height <= available
          )
        )
          return { status: "failed" };
        pixels = width * height;
        livePixels += pixels;
        canvas.width = width;
        canvas.height = height;
        layer = selection && selectableText(page, selection.layer, cssWidth / unit.width);
        needsCleanup = true;
        rendering = page.render({ canvas, viewport });
        await Promise.all([rendering.promise, layer?.render()]);
        if (signal.aborted) return { status: "cancelled" };
        // These are the document's glyph metrics. Match each transparent
        // selection box to the corresponding run, independent of UI type size.
        if (layer) {
          for (const run of layer.textDivs) {
            run.style.fontSize =
              "calc(var(--font-height) * var(--total-scale-factor) * var(--min-font-size))";
          }
        }
        releasePage();
        return { status: "drawn", aspect: unit.width / unit.height };
      })();
      const done = bounded(work, signal).then(
        (outcome): PdfDrawOutcome => {
          if (signal.aborted) return { status: "cancelled" };
          if (outcome.status === "done" && outcome.value.status === "drawn") return outcome.value;
          if (outcome.status === "timed-out") worker.broken = true;
          cancel();
          return { status: "failed" };
        },
        (): PdfDrawOutcome => {
          if (signal.aborted) return { status: "cancelled" };
          cancel();
          return { status: "failed" };
        },
      );
      return { done: done.finally(finishJob), cancel };
    },
    async text(pageNumber) {
      jobs++;
      let current = true;
      try {
        const work = async () => {
          if (cleaning) await cleaning;
          if (closed || !current) return;
          const page = await pdf.getPage(pageNumber);
          if (!closed && current) return page.getTextContent();
        };
        const read = await bounded(work());
        if (read.status === "timed-out" || !read.value) return "";
        return read.value.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      } catch {
        return "";
      } finally {
        current = false;
        finishJob();
      }
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(retry);
      for (const cancel of drawings) cancel();
      void pdf.loadingTask.destroy().catch(() => undefined);
      releaseWorker(worker);
    },
  };
}
