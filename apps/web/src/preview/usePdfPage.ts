import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  MAX_PREVIEW_PDF_BASE64,
  type PreviewChunk,
  type PreviewManifest,
} from "@octant/contracts/previews";
import type { PdfPages } from "../composer/pdfDocument";
import { restorePdfSelection, takePdfSelection } from "./pdfPageSelection";

async function verifiedPdf(source: string, size: number, digest: string, signal: AbortSignal) {
  // PDF.js takes ownership of the buffer. Verify a fresh copy before giving it
  // to the worker, including when the preview came from a warm host parse.
  if (source.length > MAX_PREVIEW_PDF_BASE64 || source.length !== 4 * Math.ceil(size / 3)) return;
  const binary = atob(source);
  if (binary.length !== size || !binary.startsWith("%PDF-")) return;
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  const hash = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  if (signal.aborted || hex !== digest) return;
  const { openPdf } = await import("../composer/pdfDocument");
  if (signal.aborted) return;
  const result = await openPdf(data, signal);
  if (result.status === "open") return result.pages;
}

function usePdfPages(source: string | undefined, size: number, digest: string, count: number) {
  const request = useMemo(
    () => (source ? { source, size, digest, count } : undefined),
    [source, size, digest, count],
  );
  const [result, setResult] = useState<{ request: typeof request; pages?: PdfPages }>();
  // Invalidate synchronously, but close after the drawing's layout cleanup
  // has captured the selection and detached the old layer.
  useEffect(() => {
    setResult(undefined);
    if (!request) return;
    const controller = new AbortController();
    let opened: PdfPages | undefined;
    void verifiedPdf(request.source, request.size, request.digest, controller.signal)
      .then((pdf) => {
        if (!pdf || controller.signal.aborted || pdf.pageCount !== request.count) {
          pdf?.close();
          if (!controller.signal.aborted) setResult({ request });
          return;
        }
        opened = pdf;
        setResult({ request, pages: pdf });
      })
      .catch(() => {
        // A missing worker, bad payload or failed digest leaves the authorized text.
        if (!controller.signal.aborted) setResult({ request });
      });
    return () => {
      controller.abort();
      opened?.close();
    };
  }, [request]);
  if (!request) return;
  return result?.request === request ? result.pages : "loading";
}

/** Only show a drawing for the same complete page list the person can quote. */
export function usePdfPage(
  manifest: PreviewManifest,
  chunks: ReadonlyArray<PreviewChunk>,
  masked: boolean,
  page: number,
  zoom: number,
) {
  const first = chunks[0];
  const targetId = manifest.target.targetId;
  const objects = first?.payload.kind === "pdf" ? first.payload.pageObjectNumbers : undefined;
  const pageObjectNumber = objects?.[page - 1];
  const version = manifest.sourceVersion;
  const count = chunks.length;
  const source =
    !masked &&
    manifest.target.kind === "file" &&
    manifest.capabilities.canSelect &&
    manifest.capabilities.canZoom &&
    count <= 10_000 &&
    objects?.length === count &&
    count === manifest.bounds.pages &&
    chunks.at(-1)?.isFinal &&
    first?.descriptor.kind === "pdf" &&
    first.descriptor.page === 1 &&
    first.payload.kind === "pdf" &&
    first.targetId === manifest.target.targetId &&
    first.sourceVersion.contentSha256 === version.contentSha256 &&
    first.sourceVersion.byteSize === version.byteSize &&
    manifest.byteSize === version.byteSize
      ? first.payload.sourceBase64
      : undefined;
  const pages = usePdfPages(source, version.byteSize, version.contentSha256, count);
  const payload = chunks[page - 1]?.payload;
  const expectsText = payload?.kind === "pdf" && !!payload.pageText.trim();
  const sheet = useRef<HTMLDivElement>(null);
  const saved = useRef<ReturnType<typeof takePdfSelection>>(undefined);
  const [view, setView] = useState<"text" | "drawing" | "drawn">("text");
  useLayoutEffect(() => {
    const owner = sheet.current?.ownerDocument;
    if (view !== "drawing" || !owner || !saved.current) return;
    const discard = () => {
      saved.current = undefined;
    };
    const moved = () => {
      if (owner.getSelection()?.rangeCount) discard();
    };
    owner.addEventListener("selectionchange", moved);
    owner.addEventListener("focusin", discard, true);
    owner.addEventListener("pointerdown", discard, true);
    owner.addEventListener("keydown", discard, true);
    return () => {
      owner.removeEventListener("selectionchange", moved);
      owner.removeEventListener("focusin", discard, true);
      owner.removeEventListener("pointerdown", discard, true);
      owner.removeEventListener("keydown", discard, true);
    };
  }, [view]);
  useLayoutEffect(() => {
    const frame = sheet.current;
    if (saved.current?.page !== page || saved.current.targetId !== targetId)
      saved.current = undefined;
    // Keep the prior geometry and zoom controls, with an explicit progress
    // message until the next drawing is ready. On first open keep the text.
    const pending = () => setView((previous) => (previous === "text" ? "text" : "drawing"));
    pending();
    if (pages === "loading") return;
    const region = frame?.parentElement;
    if (
      !frame ||
      !region ||
      !pages ||
      pageObjectNumber === undefined ||
      typeof ResizeObserver === "undefined"
    ) {
      saved.current = undefined;
      setView("text");
      return;
    }
    let width = 0;
    let drawing: ReturnType<PdfPages["draw"]> | undefined;
    let current = true;
    const detach = () => {
      const layer = frame.lastElementChild;
      if (layer) saved.current = takePdfSelection(layer, page, targetId);
      drawing?.cancel();
      drawing = undefined;
      frame.replaceChildren();
    };
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(((entry?.contentRect.width ?? 0) * zoom) / 100);
      if (!current || width === next) return;
      width = next;
      detach();
      pending();
      if (width <= 0) return;
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      const layer = document.createElement("div");
      layer.className = "preview-pdf__text";
      const task = pages.draw(page, canvas, width, { layer, pageObjectNumber });
      drawing = task;
      void task.done.then((result) => {
        if (!current || drawing !== task) return;
        if (result.status === "drawn" && (!expectsText || layer.textContent?.trim())) {
          frame.style.aspectRatio = String(result.aspect);
          frame.replaceChildren(canvas, layer);
          restorePdfSelection(layer, saved.current);
          setView("drawn");
        } else {
          task.cancel();
          frame.style.removeProperty("aspect-ratio");
          setView("text");
        }
        saved.current = undefined;
      });
    });
    observer.observe(region);
    return () => {
      current = false;
      observer.disconnect();
      detach();
    };
  }, [page, pages, zoom, expectsText, pageObjectNumber, targetId]);
  return { sheet, view };
}
