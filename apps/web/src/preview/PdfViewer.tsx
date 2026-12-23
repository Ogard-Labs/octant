import { useFileDisplay } from "../privacy/displayMask";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PreviewChunk, PreviewManifest } from "@octant/contracts/previews";
import { OctantButton } from "../ui/base/OctantButton";
import { PdfZoom } from "../composer/PdfZoom";
import { DocumentQuote } from "./DocumentQuote";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { buildPdfViewModel } from "./previewChunkModel";
import { usePdfPage } from "./usePdfPage";

/**
 * The page and its quote share the host's numbering. Keep the authorized
 * text available when a page cannot be drawn or must be masked.
 */
export function PdfViewer(props: {
  readonly manifest: PreviewManifest;
  readonly chunks: ReadonlyArray<PreviewChunk>;
}) {
  const display = useFileDisplay();
  const title = display.text(props.manifest.target.displayName);
  const model = useMemo(() => buildPdfViewModel(props.chunks), [props.chunks]);
  const pageCount = model.pages.length;
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const currentPage = Math.min(page, pageCount);
  const { sheet, view } = usePdfPage(
    props.manifest,
    props.chunks,
    display.enabled,
    currentPage,
    zoom,
  );
  const pageRef = useRef<HTMLDivElement>(null);
  const focusOnPageChange = useRef(false);

  useEffect(() => {
    if (page > pageCount) setPage(Math.max(1, pageCount));
  }, [page, pageCount]);

  useEffect(() => {
    if (!focusOnPageChange.current) return;
    focusOnPageChange.current = false;
    pageRef.current?.focus();
  }, [page]);

  if (pageCount === 0) {
    return (
      <section className="preview-viewer" aria-label="PDF preview">
        <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
        <div className="preview-empty" role="status">
          No pages extracted.
        </div>
      </section>
    );
  }

  const pageText = model.pages[currentPage - 1] ?? "";
  const movePage = (delta: number) => {
    const nextPage = Math.min(pageCount, Math.max(1, currentPage + delta));
    if (nextPage === currentPage) return;
    const scroller = pageRef.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
    focusOnPageChange.current = true;
    setPage(nextPage);
  };

  return (
    <section className="preview-viewer" aria-label="PDF preview">
      <PreviewFidelityNotice
        fidelity={
          view !== "text"
            ? {
                level: "limited",
                notice: "Fonts and images may differ. Links, forms and scripts are disabled.",
              }
            : props.manifest.fidelity
        }
      />
      <div className="preview-viewer__chrome">
        <h2 className="preview-viewer__title" title={title}>
          {title}
        </h2>
        <div className="preview-viewer__meta">
          <span>
            {currentPage} / {pageCount}
          </span>
        </div>
        <DocumentQuote
          manifest={props.manifest}
          region={{ kind: "pdf", page: currentPage }}
          label={`page ${currentPage}`}
          text={pageText}
        />
        {view !== "text" ? <PdfZoom zoom={zoom} resize={setZoom} /> : null}
        <nav className="preview-nav" aria-label="PDF page navigation">
          <OctantButton
            aria-label="Previous page"
            disabled={currentPage <= 1}
            onClick={() => movePage(-1)}
            size="icon"
            type="button"
            variant="ghost"
          >
            ‹
          </OctantButton>
          <span className="preview-nav__position" aria-live="polite">
            page {currentPage}
          </span>
          <OctantButton
            aria-label="Next page"
            disabled={currentPage >= pageCount}
            onClick={() => movePage(1)}
            size="icon"
            type="button"
            variant="ghost"
          >
            ›
          </OctantButton>
        </nav>
      </div>
      {view === "drawing" ? (
        <div className="preview-pdf__progress">
          <span role="status">Loading page {currentPage}…</span>
        </div>
      ) : null}
      <div className="preview-viewer__body">
        <div
          ref={pageRef}
          tabIndex={0}
          role="document"
          aria-busy={view === "drawing"}
          aria-label={
            view !== "text" ? `Page ${currentPage} of ${pageCount}` : `Page ${currentPage} text`
          }
          aria-keyshortcuts={
            view !== "text"
              ? "ArrowLeft ArrowRight ArrowUp ArrowDown + - 0"
              : "ArrowLeft ArrowRight ArrowUp ArrowDown"
          }
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            if (view !== "text" && ["+", "=", "-", "0"].includes(event.key)) {
              event.preventDefault();
              setZoom(
                event.key === "0"
                  ? 100
                  : Math.min(200, Math.max(50, zoom + (event.key === "-" ? -25 : 25))),
              );
              return;
            }
            if (event.shiftKey) return;
            if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
              event.preventDefault();
              movePage(-1);
            } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
              event.preventDefault();
              movePage(1);
            }
          }}
        >
          <div
            ref={sheet}
            className="preview-pdf__sheet"
            hidden={view === "text"}
            style={{ width: `${zoom}%` }}
          />
          {view === "text" ? (
            <div className="preview-pdf__page">
              <span className="preview-pdf__page-number">Page {currentPage}</span>
              {pageText.length > 0 ? (
                display.lines(pageText)
              ) : (
                <span className="preview-pdf__page--empty">No extractable text on this page.</span>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
