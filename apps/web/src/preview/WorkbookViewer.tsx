import { useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PreviewChunk, PreviewManifest, WorkbookCellValue } from "@octant/contracts/previews";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { usePreviewGridCell } from "./usePreviewGridCell";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { buildWorkbookViewModel } from "./previewChunkModel";

const WORKBOOK_VIRTUALIZE_THRESHOLD = 50;
const WORKBOOK_ROW_ESTIMATE_PX = 32;

function formatCell(cell: WorkbookCellValue): string {
  if (cell === null) return "";
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : "";
  return cell;
}

/**
 * Read-only XLSX preview viewer. Renders worksheet tabs and the active
 * worksheet's cell grid as a sticky-header table. Stored cell values and
 * cached formula results are shown; formula execution, macros, charts,
 * and embedded objects are disabled and surfaced via the fidelity notice.
 */
export function WorkbookViewer(props: {
  readonly manifest: PreviewManifest;
  readonly chunks: ReadonlyArray<PreviewChunk>;
}) {
  const model = useMemo(() => buildWorkbookViewModel(props.chunks), [props.chunks]);
  const [activeName, setActiveName] = useState(model.worksheets[0]?.name);
  const panelRef = useRef<HTMLDivElement>(null);
  const safeActive = Math.max(
    0,
    model.worksheets.findIndex((entry) => entry.name === activeName),
  );
  const sheet = model.worksheets[safeActive];
  useLayoutEffect(() => {
    setActiveName(sheet?.name);
  }, [sheet?.name]);
  const rows = sheet?.rows ?? [];
  const columnCount = useMemo(
    () => rows.reduce((max, row) => Math.max(max, row.length), 0),
    [rows],
  );
  const header = rows[0] ?? [];
  const bodyRows = useMemo(() => rows.slice(1), [rows]);
  const { activeCell, setActiveCell, pendingFocusRef } = usePreviewGridCell(
    bodyRows.length,
    columnCount,
    sheet?.name,
  );
  const virtualize = bodyRows.length > WORKBOOK_VIRTUALIZE_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: virtualize ? bodyRows.length : 0,
    getScrollElement: () => panelRef.current,
    estimateSize: () => WORKBOOK_ROW_ESTIMATE_PX,
    overscan: 10,
  });
  const virtualItems = virtualize ? virtualizer.getVirtualItems() : [];
  const firstItem = virtualItems[0];
  const lastItem = virtualItems[virtualItems.length - 1];
  const useVirtualWindow = virtualize && firstItem !== undefined && lastItem !== undefined;

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (target === undefined) return;
    const cell = panelRef.current?.querySelector<HTMLElement>(
      `[data-cell-coord="${String(target.row)}:${String(target.col)}"]`,
    );
    if (cell === null || cell === undefined) return;
    pendingFocusRef.current = undefined;
    cell.focus();
  }, [activeCell, safeActive, firstItem?.index, lastItem?.index]);

  const moveFocus = (nextRow: number, nextCol: number) => {
    const clampedRow = Math.max(-1, Math.min(bodyRows.length - 1, nextRow));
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
          event.ctrlKey || event.metaKey ? bodyRows.length - 1 : activeCell.row,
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

  if (model.worksheets.length === 0) {
    return (
      <section className="preview-viewer" aria-label="Workbook preview">
        <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
        <div className="preview-empty" role="status">
          No worksheets decoded.
        </div>
      </section>
    );
  }

  const renderBodyRow = (row: ReadonlyArray<WorkbookCellValue>, r: number) => (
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
          {formatCell(row[c] ?? "")}
        </td>
      ))}
    </tr>
  );

  return (
    <section className="preview-viewer" aria-label="Workbook preview">
      <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
      <div className="preview-viewer__chrome">
        <h2 className="preview-viewer__title" title={props.manifest.target.displayName}>
          {props.manifest.target.displayName}
        </h2>
        <div className="preview-viewer__meta">
          <span>{model.worksheets.length} sheets</span>
          <span>{rows.length} rows</span>
        </div>
      </div>
      <OctantTabs
        className="preview-workbook"
        onValueChange={(value) => {
          const next = Number(value);
          if (Number.isInteger(next) && next >= 0 && next < model.worksheets.length) {
            setActiveName(model.worksheets[next]?.name);
          }
        }}
        value={safeActive}
      >
        <OctantTabsList activateOnFocus aria-label="Worksheets" className="preview-workbook__tabs">
          {model.worksheets.map((entry, index) => (
            <OctantTabsTab key={index} value={index}>
              {entry.name}
            </OctantTabsTab>
          ))}
        </OctantTabsList>
        <OctantTabsPanel
          key={sheet?.name}
          className="preview-viewer__body preview-viewer__body--flush mt-0"
          ref={panelRef}
          value={safeActive}
        >
          <table
            aria-label={`${sheet?.name ?? "Worksheet"}`}
            className="preview-table datatable"
            onKeyDown={handleTableKeyDown}
          >
            <caption>
              Worksheet {sheet?.name ?? ""}: {rows.length} rows, {columnCount} columns.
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
                    {formatCell(header[c] ?? "")}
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
                    const row = bodyRows[item.index];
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
                bodyRows.map(renderBodyRow)
              )}
            </tbody>
          </table>
        </OctantTabsPanel>
      </OctantTabs>
    </section>
  );
}
