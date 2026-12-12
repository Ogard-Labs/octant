import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";

/**
 * A new PDF.js worker. The bundler emits it as a file of the app's own
 * origin, like the editor's workers, so `worker-src 'self'` admits it with no
 * CDN, blob or data script.
 */
export function startPdfWorker(): Worker {
  return new PdfWorker();
}
