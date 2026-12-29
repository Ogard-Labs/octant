import { useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef } from "react";
import type { PreviewChunk, PreviewManifest } from "@octant/contracts/previews";
import { usePreviewGridCell } from "./usePreviewGridCell";
import { useFileDisplay } from "../privacy/displayMask";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { buildTableViewModel } from "./previewChunkModel";
import { displayGrid } from "./structuredDisplay";

const PREVIEW_TABLE_VIRTUALIZE_THRESHOLD = 50;
const PREVIEW_TABLE_ROW_ESTIMATE_PX = 32;

/** An amount, a count or a share, with its sign, currency or separators. */
const NUMBER_CELL = /^[-+−]?(?:[$€£]\s?)?(?:\d{1,3}(?:[ ,.\u00a0]\d{3})+|\d+)(?:[.,]\d+)?\s?%?$/;

/** A column reads as numbers when every filled cell under its name is one. */
function holdsNumbers(rows: ReadonlyArray<ReadonlyArray<string>>, column: number): boolean {
  let filled = false;
  for (const row of rows) {
    const cell = (row[column] ?? "").trim();
    if (cell === "") continue;
    if (!NUMBER_CELL.test(cell)) return false;
    filled = true;
  }
  return filled;
}

function counted(count: number, noun: string): string {
  return `${count.toLocaleString("en")} ${noun}${count === 1 ? "" : "s"}`;
}

const DELIMITER_LABEL: Record<string, string> = {
  ",": "CSV",
  "\t": "TSV",
  ";": "Semicolon-delimited",
  "|": "Pipe-delimited",
};

/**
 * Read-only CSV/TSV preview viewer. Renders the row grid as a sticky-
 * header table with detected-delimiter metadata and a visible fidelity
 * notice when the render budget truncated the grid. Uses roving focus
 * across cells and virtualizes large tables.
 */
export function TableViewer(props: {
  readonly manifest: PreviewManifest;
  readonly chunks: ReadonlyArray<PreviewChunk>;
}) {
  const display = useFileDisplay();
  const title = display.text(props.manifest.target.displayName);
  const model = useMemo(() => buildTableViewModel(props.chunks), [props.chunks]);
  const rows = useMemo(
    () => displayGrid(model.rows, String, display) ?? model.rows,
    [model, display],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowCount = model.rows.length;
  const columnCount = useMemo(
    () => model.rows.reduce((max, row) => Math.max(max, row.length), 0),
    [model.rows],
  );
  const header = rows[0] ?? [];
  const body = useMemo(() => rows.slice(1), [rows]);
  // The first row names the columns, so it is not one of the rows counted.
  const size = `${counted(body.length, "row")}, ${counted(columnCount, "column")}`;
  const numeric = useMemo(
    () => Array.from({ length: columnCount }, (_, column) => holdsNumbers(body, column)),
    [body, columnCount],
  );
  const { activeCell, setActiveCell, pendingFocusRef } = usePreviewGridCell(
    body.length,
    columnCount,
  );
  const virtualize = body.length > PREVIEW_TABLE_VIRTUALIZE_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: virtualize ? body.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => PREVIEW_TABLE_ROW_ESTIMATE_PX,
    overscan: 10,
  });
  const virtualItems = virtualize ? virtualizer.getVirtualItems() : [];
  const firstItem = virtualItems[0];
  const lastItem = virtualItems[virtualItems.length - 1];
  const useVirtualWindow = virtualize && firstItem !== undefined && lastItem !== undefined;

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (target === undefined) return;
    const cell = scrollRef.current?.querySelector<HTMLElement>(
      `[data-cell-coord="${String(target.row)}:${String(target.col)}"]`,
    );
    if (cell === null || cell === undefined) return;
    pendingFocusRef.current = undefined;
    cell.focus();
  }, [activeCell, firstItem?.index, lastItem?.index]);

  const moveFocus = (nextRow: number, nextCol: number) => {
    const clampedRow = Math.max(-1, Math.min(body.length - 1, nextRow));
    const clampedCol = Math.max(0, Math.min(Math.max(0, columnCount - 1), nextCol));
    pendingFocusRef.current = { row: clampedRow, col: clampedCol };
    if (virtualize && clampedRow >= 0) {
      virtualizer.scrollToIndex(clampedRow, { align: "auto" });
    }
    setActiveCell({ row: clampedRow, col: clampedCol });
  };

  const handleTableKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (columnCount === 0) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveFocus(activeCell.row + 1, activeCell.col);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveFocus(activeCell.row - 1, activeCell.col);
        break;
      case "ArrowRight":
        event.preventDefault();
        moveFocus(activeCell.row, activeCell.col + 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        moveFocus(activeCell.row, activeCell.col - 1);
        break;
      case "Home":
        event.preventDefault();
        moveFocus(event.ctrlKey || event.metaKey ? -1 : activeCell.row, 0);
        break;
      case "End":
        event.preventDefault();
        moveFocus(
          event.ctrlKey || event.metaKey ? body.length - 1 : activeCell.row,
          columnCount - 1,
        );
        break;
      case "PageDown":
        event.preventDefault();
        moveFocus(Math.max(0, activeCell.row) + 10, activeCell.col);
        break;
      case "PageUp":
        event.preventDefault();
        moveFocus(activeCell.row - 10, activeCell.col);
        break;
      default:
        break;
    }
  };

  if (rowCount === 0) {
    return (
      <section className="preview-viewer" aria-label="Table preview">
        <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
        <div className="preview-empty" role="status">
          No rows parsed.
        </div>
      </section>
    );
  }

  const renderBodyRow = (row: ReadonlyArray<string>, r: number) => (
    <tr
      data-index={virtualize ? r : undefined}
      key={r}
      ref={virtualize ? virtualizer.measureElement : undefined}
    >
      {Array.from({ length: columnCount }, (_, c) => (
        <td
          className={numeric[c] === true ? "preview-table__number" : undefined}
          data-cell-coord={`${String(r)}:${String(c)}`}
          key={c}
          onFocus={() => setActiveCell({ row: r, col: c })}
          tabIndex={activeCell.row === r && activeCell.col === c ? 0 : -1}
        >
          {row[c] ?? ""}
        </td>
      ))}
    </tr>
  );

  return (
    <section className="preview-viewer" aria-label="Table preview">
      <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
      <div className="preview-viewer__chrome">
        <h2 className="preview-viewer__title" title={title}>
          {title}
        </h2>
        <div className="preview-viewer__meta">
          <span>{DELIMITER_LABEL[model.delimiter] ?? "Delimited"}</span>
          <span>{counted(body.length, "row")}</span>
          <span>{counted(columnCount, "column")}</span>
        </div>
      </div>
      <div className="preview-viewer__body preview-viewer__body--flush" ref={scrollRef}>
        <table
          aria-label={title}
          className="preview-table preview-table--delimited datatable"
          onKeyDown={handleTableKeyDown}
        >
          {/* The line above the table already says this to the eye. */}
          <caption className="sr-only">
            {DELIMITER_LABEL[model.delimiter] ?? "Delimited"} preview of {title}: {size}.
          </caption>
          <thead>
            <tr>
              {Array.from({ length: columnCount }, (_, c) => (
                <th
                  className={numeric[c] === true ? "preview-table__number" : undefined}
                  data-cell-coord={`-1:${String(c)}`}
                  key={c}
                  onFocus={() => setActiveCell({ row: -1, col: c })}
                  scope="col"
                  tabIndex={activeCell.row === -1 && activeCell.col === c ? 0 : -1}
                >
                  {header[c] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {useVirtualWindow ? (
              <>
                {firstItem.start > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={Math.max(1, columnCount)}
                      style={{ height: `${String(firstItem.start)}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                ) : null}
                {virtualItems.map((item) => {
                  const row = body[item.index];
                  return row === undefined ? null : renderBodyRow(row, item.index);
                })}
                {virtualizer.getTotalSize() - lastItem.end > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={Math.max(1, columnCount)}
                      style={{
                        height: `${String(virtualizer.getTotalSize() - lastItem.end)}px`,
                        padding: 0,
                        border: 0,
                      }}
                    />
                  </tr>
                ) : null}
              </>
            ) : (
              body.map(renderBodyRow)
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
