import { useLayoutEffect, useRef, useState } from "react";
import {
  MAX_PREVIEW_PDF_BASE64,
  type PreviewChunk,
  type PreviewManifest,
} from "@octant/contracts/previews";
import type { PdfPages } from "../composer/pdfDocument";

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
  const [pages, setPages] = useState<PdfPages | "loading">();
  useLayoutEffect(() => {
    if (!source) {
      setPages(undefined);
      return;
    }
    setPages("loading");
    const controller = new AbortController();
    let opened: PdfPages | undefined;
    void verifiedPdf(source, size, digest, controller.signal)
      .then((pdf) => {
        if (!pdf || controller.signal.aborted || pdf.pageCount !== count) {
          pdf?.close();
          if (!controller.signal.aborted) setPages(undefined);
          return;
        }
        opened = pdf;
        setPages(pdf);
      })
      .catch(() => {
        // A missing worker, bad payload or failed digest leaves the authorized text.
        if (!controller.signal.aborted) setPages(undefined);
      });
    return () => {
      controller.abort();
      opened?.close();
    };
  }, [source, size, digest, count]);
  return pages;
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
  const version = manifest.sourceVersion;
  const count = chunks.length;
  const source =
    !masked &&
    manifest.target.kind === "file" &&
    manifest.capabilities.canSelect &&
    manifest.capabilities.canZoom &&
    count <= 10_000 &&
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
  const [drawn, setDrawn] = useState(false);
  useLayoutEffect(() => {
    const frame = sheet.current;
    // Leave only the prior sheet's dimensions while a replacement loads.
    // Collapsing it to a line of text would lose the scroll position.
    if (pages === "loading") return;
    const region = frame?.parentElement;
    if (!frame || !region || !pages || typeof ResizeObserver === "undefined") {
      setDrawn(false);
      return;
    }
    let width = 0;
    let drawing: ReturnType<PdfPages["draw"]> | undefined;
    let current = true;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(((entry?.contentRect.width ?? 0) * zoom) / 100);
      if (!current || width === next) return;
      width = next;
      drawing?.cancel();
      drawing = undefined;
      frame.replaceChildren();
      if (width <= 0) return;
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      const layer = document.createElement("div");
      layer.className = "preview-pdf__text";
      const task = pages.draw(page, canvas, width, layer);
      drawing = task;
      void task.done.then((result) => {
        if (!current || drawing !== task) return;
        if (result.status === "drawn" && (!expectsText || layer.textContent?.trim())) {
          frame.style.aspectRatio = String(result.aspect);
          frame.replaceChildren(canvas, layer);
          setDrawn(true);
        } else {
          task.cancel();
          frame.style.removeProperty("aspect-ratio");
          setDrawn(false);
        }
      });
    });
    observer.observe(region);
    return () => {
      current = false;
      observer.disconnect();
      drawing?.cancel();
      frame.replaceChildren();
    };
  }, [page, pages, zoom, expectsText]);
  return { sheet, drawn };
}
