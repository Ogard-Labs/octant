import { useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PreviewChunk, PreviewManifest } from "@octant/contracts/previews";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { buildTableViewModel } from "./previewChunkModel";

const PREVIEW_TABLE_VIRTUALIZE_THRESHOLD = 50;
const PREVIEW_TABLE_ROW_ESTIMATE_PX = 32;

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
  const model = useMemo(() => buildTableViewModel(props.chunks), [props.chunks]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<{ readonly row: number; readonly col: number } | undefined>(
    undefined,
  );
  const [activeCell, setActiveCell] = useState<{ readonly row: number; readonly col: number }>({
    row: -1,
    col: 0,
  });
  const rowCount = model.rows.length;
  const columnCount = useMemo(
    () => model.rows.reduce((max, row) => Math.max(max, row.length), 0),
    [model.rows],
  );
  const header = model.rows[0] ?? [];
  const body = useMemo(() => model.rows.slice(1), [model.rows]);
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
    setActiveCell((current) =>
      current.row === clampedRow && current.col === clampedCol
        ? { row: clampedRow, col: clampedCol }
        : { row: clampedRow, col: clampedCol },
    );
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
        <h2 className="preview-viewer__title" title={props.manifest.target.displayName}>
          {props.manifest.target.displayName}
        </h2>
        <div className="preview-viewer__meta">
          <span>{DELIMITER_LABEL[model.delimiter] ?? "Delimited"}</span>
          <span>{rowCount} rows</span>
          <span>{columnCount} columns</span>
        </div>
      </div>
      <div className="preview-viewer__body preview-viewer__body--flush" ref={scrollRef}>
        <table
          aria-label={props.manifest.target.displayName}
          className="preview-table datatable"
          onKeyDown={handleTableKeyDown}
        >
          <caption>
            {DELIMITER_LABEL[model.delimiter] ?? "Delimited"} preview of{" "}
            {props.manifest.target.displayName}: {rowCount} rows, {columnCount} columns.
          </caption>
          <thead>
            <tr>
              {Array.from({ length: columnCount }, (_, c) => (
                <th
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
