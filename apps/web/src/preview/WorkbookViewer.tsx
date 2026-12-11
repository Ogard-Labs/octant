import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
import type { PreviewChunk, PreviewManifest, WorkbookCellValue } from "@octant/contracts/previews";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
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
  const [active, setActive] = useState(0);
  const [activeCell, setActiveCell] = useState<{ readonly row: number; readonly col: number }>({
    row: -1,
    col: 0,
  });
  const panelRef = useRef<HTMLDivElement>(null);

  const safeActive = Math.min(active, Math.max(0, model.worksheets.length - 1));
  const sheet = model.worksheets[safeActive];
  const rows = sheet?.rows ?? [];
  const columnCount = useMemo(
    () => rows.reduce((max, row) => Math.max(max, row.length), 0),
    [rows],
  );
  const header = rows[0] ?? [];
  const bodyRows = useMemo(() => rows.slice(1), [rows]);
  const virtualize = bodyRows.length > WORKBOOK_VIRTUALIZE_THRESHOLD;
  const virtualizer = useVirtualizer({
    count: virtualize ? bodyRows.length : 0,
    getScrollElement: () => panelRef.current,
    estimateSize: () => WORKBOOK_ROW_ESTIMATE_PX,
    overscan: 10,
  });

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

  const virtualItems = virtualize ? virtualizer.getVirtualItems() : [];
  const firstItem = virtualItems[0];
  const lastItem = virtualItems[virtualItems.length - 1];
  const useVirtualWindow = virtualize && firstItem !== undefined && lastItem !== undefined;

  const renderBodyRow = (row: ReadonlyArray<WorkbookCellValue>, r: number) => (
    <tr key={r}>
      {Array.from({ length: columnCount }, (_, c) => (
        <td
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
        onValueChange={(value) => {
          const next = Number(value);
          if (Number.isInteger(next) && next >= 0 && next < model.worksheets.length) {
            setActive(next);
            setActiveCell({ row: -1, col: 0 });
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
          className="preview-viewer__body preview-viewer__body--flush mt-0"
          ref={panelRef}
          value={safeActive}
        >
          <table className="preview-table datatable" aria-label={`${sheet?.name ?? "Worksheet"}`}>
            <caption>
              Worksheet {sheet?.name ?? ""}: {rows.length} rows, {columnCount} columns.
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
