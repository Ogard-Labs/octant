import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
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
  const delimiterLabel = DELIMITER_LABEL[model.delimiter] ?? "Delimited";
  const virtualize = body.length > PREVIEW_TABLE_VIRTUALIZE_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: virtualize ? body.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => PREVIEW_TABLE_ROW_ESTIMATE_PX,
    overscan: 10,
  });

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

  const virtualItems = virtualize ? virtualizer.getVirtualItems() : [];
  const firstItem = virtualItems[0];
  const lastItem = virtualItems[virtualItems.length - 1];
  const useVirtualWindow = virtualize && firstItem !== undefined && lastItem !== undefined;

  const renderBodyRow = (row: ReadonlyArray<string>, r: number) => (
    <tr key={r}>
      {Array.from({ length: columnCount }, (_, c) => (
        <td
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
          <span>{delimiterLabel}</span>
          <span>{rowCount} rows</span>
          <span>{columnCount} columns</span>
        </div>
      </div>
      <div className="preview-viewer__body preview-viewer__body--flush" ref={scrollRef}>
        <table className="preview-table datatable" aria-label={props.manifest.target.displayName}>
          <caption>
            {delimiterLabel} preview of {props.manifest.target.displayName}: {rowCount} rows,{" "}
            {columnCount} columns.
          </caption>
          <thead>
            <tr>
              {Array.from({ length: columnCount }, (_, c) => (
                <th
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
