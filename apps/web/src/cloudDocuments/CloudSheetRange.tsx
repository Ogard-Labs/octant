import { memo } from "react";
import { useFileDisplay } from "../privacy/displayMask";
import { SheetRangeGrid } from "../preview/WorkbookViewer";
import { scrollFadeInlineRef } from "../ui/scrollFade";
import { rangeCells } from "./sheetRangeText";

export const CloudSheetRange = memo(function CloudSheetRange(props: {
  readonly anchor: string;
  readonly text: string;
  /** What the range is beside another one, such as the current version beside an edit. */
  readonly title?: string | undefined;
  /** What the table leaves out. Said once on a page, however many tables it has. */
  readonly note?: string | undefined;
}) {
  const display = useFileDisplay();
  const range = rangeCells(props.anchor, props.text);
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
