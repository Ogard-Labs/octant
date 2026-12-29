import { columnLettersToIndex } from "@octant/domain";
import { memo } from "react";
import { useFileDisplay } from "../privacy/displayMask";
import { SheetRangeGrid } from "../preview/WorkbookViewer";
import { scrollFadeInlineRef } from "../ui/scrollFade";

// The Sheets adapter pads blank cells and refuses embedded tabs and line breaks.
// A missing separator can shift every later address. Never guess at the shape.
function openedRange(anchor: string, text: string) {
  const match =
    /^(?:(?:'(?:''|[^'\r\n\\/?*:[\]])+'|[A-Za-z0-9_]+)!)?([A-Z]{1,3})([1-9]\d{0,6}):([A-Z]{1,3})([1-9]\d{0,6})$/.exec(
      anchor,
    );
  if (!match?.[1] || !match[3] || text.includes("\r")) return undefined;
  const firstColumn = columnLettersToIndex(match[1]) + 1;
  const firstRow = Number(match[2]);
  const lastColumn = columnLettersToIndex(match[3]) + 1;
  const width = lastColumn - firstColumn + 1;
  const height = Number(match[4]) - firstRow + 1;
  if (width <= 0 || height <= 0 || width * height > 4096) return undefined;
  const lines = text.split("\n");
  if (lines.length !== height) return undefined;
  const rows = lines.map((line) => line.split("\t"));
  if (rows.some((row) => row.length !== width)) return undefined;
  return { firstColumn, firstRow, rows };
}

export const CloudSheetRange = memo(function CloudSheetRange(props: {
  readonly anchor: string;
  readonly text: string;
  /** What the range is beside another one, such as the current version beside an edit. */
  readonly title?: string | undefined;
  /** What the table leaves out. Said once on a page, however many tables it has. */
  readonly note?: string | undefined;
}) {
  const display = useFileDisplay();
  const range = openedRange(props.anchor, props.text);
  const title = props.title && <h3 className="oct-meta">{props.title}</h3>;
  if (!range) {
    return (
      <>
        {title}
        <p className="oct-meta">
          The range may be incomplete. Showing the available text without cell addresses.
        </p>
        <pre
          className="cloud-document-text cloud-document-cells document-text-well scroll-fade scroll-fade--inline"
          ref={scrollFadeInlineRef}
          role="region"
          aria-label="Available range text"
          tabIndex={0}
        >
          {display.lines(props.text)}
        </pre>
      </>
    );
  }
  return (
    <>
      {(title || props.note) && (
        <div>
          {title}
          {props.note && <p className="oct-meta">{props.note}</p>}
        </div>
      )}
      <SheetRangeGrid key={props.anchor} name={props.anchor} {...range} />
    </>
  );
});
