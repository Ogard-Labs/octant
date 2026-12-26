import { OfficeEditButton } from "./OfficeEditor";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PreviewChunk, PreviewManifest, SlideTable } from "@octant/contracts/previews";
import { OctantButton } from "../ui/base/OctantButton";
import { useFileDisplay } from "../privacy/displayMask";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { DocumentQuote } from "./DocumentQuote";
import { buildSlidesViewModel } from "./previewChunkModel";
import { displaySlices } from "./structuredDisplay";

function renderBody(
  slice: (start: number, end: number) => string,
  textLength: number,
  titleLength: number,
  tables: readonly SlideTable[],
  slide: number,
) {
  const blocks: ReactNode[] = [];
  let cursor = titleLength;
  function addText(end: number) {
    const body = slice(cursor, end).trim();
    if (body)
      blocks.push(
        <p key={cursor} className="preview-slides__slide-body">
          {body}
        </p>,
      );
  }
  for (const [index, table] of tables.entries()) {
    const first = table.rows[0]?.[0];
    const last = table.rows.at(-1)?.at(-1);
    if (!first || !last) continue;
    addText(first.startOffset);
    cursor = last.endOffset;
    const label = `Table ${index + 1}`;
    blocks.push(
      <div
        key={`${slide}:${index}`}
        className="table-scroll"
        role="region"
        aria-label={`${label} contents`}
        tabIndex={0}
      >
        <table className="ds-table" aria-label={label}>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map(({ startOffset, endOffset }, c) => {
                  const scope =
                    table.headerRow && r === 0
                      ? "col"
                      : table.headerColumn && c === 0
                        ? "row"
                        : undefined;
                  const Cell = scope ? "th" : "td";
                  return (
                    <Cell key={c} scope={scope}>
                      {slice(startOffset, endOffset)}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
  }
  addText(textLength);
  return blocks.length ? (
    blocks
  ) : (
    <p className="preview-slides__slide-body">
      <span className="preview-pdf__page--empty">No body text.</span>
    </p>
  );
}

/** Read-only slide text and simple native tables in shape order. */
export function SlidesViewer(props: {
  readonly manifest: PreviewManifest;
  readonly chunks: ReadonlyArray<PreviewChunk>;
}) {
  const display = useFileDisplay();
  const fileTitle = display.text(props.manifest.target.displayName);
  const model = useMemo(() => buildSlidesViewModel(props.chunks), [props.chunks]);
  const slideCount = model.slides.length;
  const [slide, setSlide] = useState(1);
  const slideRef = useRef<HTMLDivElement>(null);
  const focusOnSlideChange = useRef(false);

  useEffect(() => {
    if (!focusOnSlideChange.current) return;
    focusOnSlideChange.current = false;
    slideRef.current?.focus();
  }, [slide]);

  useEffect(() => {
    if (slide > slideCount) setSlide(Math.max(1, slideCount));
  }, [slide, slideCount]);

  if (slideCount === 0) {
    return (
      <section className="preview-viewer" aria-label="Slides preview">
        <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
        <div className="preview-empty" role="status">
          No slides decoded.
        </div>
      </section>
    );
  }

  const current = Math.min(slide, slideCount);
  const { slideText = "", tables = [], speakerNotes } = model.slides[current - 1] ?? {};
  const [title = ""] = slideText.split("\n", 1);
  const slice = displaySlices(slideText, display);
  const moveSlide = (delta: number) => {
    const nextSlide = Math.min(slideCount, Math.max(1, current + delta));
    if (nextSlide === current) return;
    focusOnSlideChange.current = true;
    setSlide(nextSlide);
  };

  return (
    <section className="preview-viewer" aria-label="Slides preview">
      <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
      <div className="preview-viewer__chrome">
        <h2 className="preview-viewer__title" title={fileTitle}>
          {fileTitle}
        </h2>
        <div className="preview-viewer__meta">
          <span>
            {current} / {slideCount}
          </span>
        </div>
        {props.chunks.some(
          (chunk) => chunk.descriptor.kind === "slides" && chunk.descriptor.slide === current,
        ) && (
          <OfficeEditButton
            manifest={props.manifest}
            selection={{
              kind: "slides",
              slide: current,
              notes: speakerNotes ?? "",
              slideText,
              tables,
            }}
          />
        )}
        <DocumentQuote
          manifest={props.manifest}
          region={{ kind: "slides", slide: current }}
          label={`slide ${current}`}
          text={slideText}
        />
        <nav className="preview-nav" aria-label="Slide navigation">
          <OctantButton
            type="button"
            disabled={current <= 1}
            onClick={() => moveSlide(-1)}
            aria-label="Previous slide"
            variant="ghost"
            size="icon"
          >
            ‹
          </OctantButton>
          <span className="preview-nav__position" aria-live="polite">
            slide {current}
          </span>
          <OctantButton
            type="button"
            disabled={current >= slideCount}
            onClick={() => moveSlide(1)}
            aria-label="Next slide"
            variant="ghost"
            size="icon"
          >
            ›
          </OctantButton>
        </nav>
      </div>
      <div className="preview-viewer__body">
        <div className="preview-slides">
          <div
            ref={slideRef}
            className="preview-slides__slide"
            role="document"
            aria-label={`Slide ${current} text`}
            tabIndex={0}
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                moveSlide(-1);
              } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                moveSlide(1);
              }
            }}
          >
            <h3 className="preview-slides__slide-title">
              {title && title.length > 0 ? (
                slice(0, title.length)
              ) : (
                <span className="preview-pdf__page--empty">Untitled slide</span>
              )}
            </h3>
            {renderBody(slice, slideText.length, title.length, tables, current)}
          </div>
          {speakerNotes ? (
            <section className="preview-slides__notes" aria-label="Speaker notes">
              <h4>Speaker notes</h4>
              <p className="preview-slides__slide-body">{display.lines(speakerNotes)}</p>
            </section>
          ) : null}
        </div>
      </div>
    </section>
  );
}
