import { OfficeEditButton } from "./OfficeEditor";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  Fragment,
  type KeyboardEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { indexToColumnLetters } from "@octant/domain";
import { indexWorkbookMerges } from "@octant/domain/preview-policy";
import type { PreviewChunk, PreviewManifest, WorkbookCellDetail } from "@octant/contracts/previews";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { scrollFadeInlineRef } from "../ui/scrollFade";
import { usePreviewGridCell } from "./usePreviewGridCell";
import { revealWorkbookCell, useWorkbookPane } from "./useWorkbookPane";
import { useFileDisplay } from "../privacy/displayMask";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { DOCUMENT_QUOTE_LIMIT, DocumentQuote, useDocumentQuoteAvailable } from "./DocumentQuote";
import {
  cellQuote,
  formatCell,
  workbookRangeQuote,
  workbookRectangle,
  type WorkbookExtension,
} from "./workbookSelection";
import { buildWorkbookViewModel, type WorkbookViewModel } from "./previewChunkModel";
import { displayGrid } from "./structuredDisplay";

const WORKBOOK_VIRTUALIZE_THRESHOLD = 50;
const WORKBOOK_ROW_ESTIMATE_PX = 32;

function frozenMarker(index: number, count: number, end = index + 1) {
  if (index >= count) return undefined;
  return end === count ? "edge" : "";
}

function cellAddress(row: number, column: number) {
  return indexToColumnLetters(column - 1) + String(row);
}

function sheetLabel(name: string, number: number, display: ReturnType<typeof useFileDisplay>) {
  const label = display.text(name);
  return label === name ? name : `Sheet ${number} · ${label}`;
}

function FormulaBar(props: {
  readonly address: string;
  readonly activeAddress: string;
  readonly value: string;
  readonly detail: WorkbookCellDetail | undefined;
}) {
  const { address, activeAddress, value, detail } = props;
  const contents = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const region = contents.current;
    if (!region) return;
    region.scrollTop = 0;
    region.scrollLeft = 0;
  }, [address, activeAddress]);
  const formula = detail?.formula;
  const display = useFileDisplay();
  const expression =
    formula === null ? "Formula unavailable" : formula ? "=" + display.lines(formula) : undefined;
  let result: string | undefined;
  if (detail?.result === "missing") result = "No cached result";
  if (detail?.result === "cached") result = "Cached result " + (value || "(empty text)");
  if (detail?.result === "error") result = (expression ? "Cached error " : "Cell error ") + value;
  return (
    <div
      role="status"
      aria-atomic="true"
      aria-label="Formula bar"
      className="preview-workbook__formula"
    >
      <span className="preview-workbook__address">{address}</span>
      {address !== activeAddress && <span>{activeAddress}</span>}
      <div
        ref={contents}
        className="preview-workbook__contents"
        role="region"
        aria-label={`Cell ${activeAddress} contents`}
        tabIndex={0}
      >
        {expression ?? (result ? null : value || "Empty cell")}
        {result ? <span data-result={detail?.result}>{result}</span> : null}
      </div>
    </div>
  );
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
  const display = useFileDisplay();
  const title = display.text(props.manifest.target.displayName);
  const model = useMemo(() => buildWorkbookViewModel(props.chunks), [props.chunks]);
  const [activeName, setActiveName] = useState(model.worksheets[0]?.name);
  const safeActive = Math.max(
    0,
    model.worksheets.findIndex((entry) => entry.name === activeName),
  );
  const sheet = model.worksheets[safeActive];
  useLayoutEffect(() => {
    setActiveName(sheet?.name);
  }, [sheet?.name]);

  const rows = sheet?.rows ?? [];
  const canQuote = useDocumentQuoteAvailable();
  const { panelProps, grid, formulaBar, paneNotice, unsupportedMerges, selection } = useSheetGrid(
    sheet,
    props.manifest,
  );
  const { selectedValue, selectedDetail, row, column, address, range, rectangle, hasCells } =
    selection;
  const quote = useMemo(() => {
    if (!canQuote || !sheet?.coordinatesValid || !hasCells) return undefined;
    return rectangle
      ? workbookRangeQuote(sheet, rectangle, DOCUMENT_QUOTE_LIMIT)
      : { kind: "ready" as const, text: cellQuote(selectedValue, selectedDetail) };
  }, [canQuote, sheet, hasCells, rectangle, selectedValue, selectedDetail]);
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

  return (
    <section className="preview-viewer" aria-label="Workbook preview">
      <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
      <div className="preview-viewer__chrome">
        <h2 className="preview-viewer__title" title={title}>
          {title}
        </h2>
        <div className="preview-viewer__meta">
          <span>
            {model.worksheets.length} {model.worksheets.length === 1 ? "sheet" : "sheets"}
          </span>
          <span>
            {rows.length} {rows.length === 1 ? "row" : "rows"}
          </span>
        </div>
        {paneNotice && (
          <span className="oct-meta" role="status">
            {paneNotice}
          </span>
        )}
        {unsupportedMerges && (
          <span className="oct-meta" role="status">
            This sheet's merged cells are shown separately.
          </span>
        )}
        {sheet?.sheetId !== undefined &&
          hasCells &&
          !selectedDetail &&
          !range &&
          !unsupportedMerges &&
          selectedValue !== "" && (
            <OfficeEditButton
              manifest={props.manifest}
              selection={{
                kind: "workbook",
                address,
                workbookCell: {
                  worksheet: sheet.number,
                  sheetId: sheet.sheetId,
                  worksheetName: sheet.name,
                  row,
                  column,
                },
              }}
            />
          )}
        {quote?.kind === "too-large" && (
          <span className="oct-meta" role="status">
            Range too large to quote. Select fewer cells.
          </span>
        )}
        {sheet && quote?.kind === "ready" ? (
          <DocumentQuote
            manifest={props.manifest}
            region={{
              kind: "workbook",
              worksheet: sheet.number,
              ...(range ?? { startRow: row, endRow: row, startColumn: column, endColumn: column }),
            }}
            label={address}
            location={`sheet ${sheet.number}, ${address} (${sheet.name})`}
            text={quote.text}
          />
        ) : null}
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
              {sheetLabel(entry.name, entry.number, display)}
            </OctantTabsTab>
          ))}
        </OctantTabsList>
        {formulaBar}
        <OctantTabsPanel key={sheet?.name} {...panelProps} value={safeActive}>
          {grid}
        </OctantTabsPanel>
      </OctantTabs>
    </section>
  );
}

interface SheetRange {
  readonly name: string;
  readonly firstRow: number;
  readonly firstColumn: number;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
}

/** A bounded rectangle with no file manifest, workbook actions or calculated results. */
export function SheetRangeGrid(props: SheetRange) {
  const { panelProps, grid, formulaBar } = useSheetGrid(props);
  const { ref: panel } = panelProps;
  const fadingPanel = useCallback(
    (element: HTMLDivElement | null) => {
      panel.current = element;
      const unmark = scrollFadeInlineRef(element);
      return () => {
        panel.current = null;
        unmark?.();
      };
    },
    [panel],
  );
  return (
    <div className="preview-workbook min-w-0">
      {formulaBar}
      <div
        {...panelProps}
        className={`${panelProps.className} scroll-fade scroll-fade--inline`}
        ref={fadingPanel}
      >
        {grid}
      </div>
    </div>
  );
}

function useSheetGrid(
  source: WorkbookViewModel["worksheets"][number] | SheetRange | undefined,
  manifest?: PreviewManifest,
) {
  const display = useFileDisplay();
  const panelRef = useRef<HTMLDivElement>(null);
  const sheet = source && "details" in source ? source : undefined;
  const origin = source && "firstRow" in source ? source : undefined;
  const firstColumn = origin?.firstColumn ?? 1;
  const firstRow = origin?.firstRow ?? 1;
  const name = source?.name;
  const rows = source?.rows ?? [];
  const shown = useMemo(() => displayGrid(rows, formatCell, display), [rows, display]);
  const columnCount = useMemo(
    () => rows.reduce((max, row) => Math.max(max, row.length), 0),
    [rows],
  );
  const columns = useMemo(
    () => Array.from({ length: columnCount }, (_, i) => indexToColumnLetters(firstColumn + i - 1)),
    [columnCount, firstColumn],
  );
  const merges = useMemo(
    () =>
      sheet &&
      indexWorkbookMerges(sheet.mergedCells, sheet.rows, sheet.frozenPane, (row, column) =>
        sheet.details.has(`${row - 1}:${column - 1}`),
      ),
    [sheet],
  );
  const {
    activeCell,
    setActiveCell,
    pendingFocusRef,
    range: activeMerge,
  } = usePreviewGridCell(rows.length, columnCount, name, merges?.cells);
  const canExtend = manifest?.target.kind === "file" && manifest.capabilities.canSelect;
  const [extension, setExtension] = useState<WorkbookExtension>();
  useLayoutEffect(() => {
    setExtension(undefined);
  }, [
    name,
    sheet?.number,
    canExtend,
    manifest?.target.targetId,
    manifest?.sourceVersion.contentSha256,
  ]);
  // A later window can add rows or columns to the same worksheet while a
  // person is selecting. Only discard a range that no longer fits.
  useLayoutEffect(() => {
    if (
      extension &&
      (Math.max(extension.anchor.row, extension.end.row) >= rows.length ||
        Math.max(extension.anchor.col, extension.end.col) >= columnCount)
    )
      setExtension(undefined);
  }, [extension, rows.length, columnCount]);
  const rectangle = useMemo(
    () =>
      extension &&
      workbookRectangle(
        extension,
        merges && sheet?.mergedCells !== "unsupported" ? sheet?.mergedCells : undefined,
      ),
    [extension, merges, sheet],
  );
  const range = rectangle ?? activeMerge;
  const virtualize = rows.length > WORKBOOK_VIRTUALIZE_THRESHOLD;
  const { layout: pane, visibleFocus } = useWorkbookPane(
    panelRef,
    name,
    sheet?.frozenPane,
    rows.length,
    columnCount,
    display.enabled,
  );
  // A spacer inside a native rowspan would push the cells below it into the
  // wrong columns. Mount the bounded group around each visible or pinned row.
  const completeRows = (visible: number[]) => {
    const indices = new Set(visible);
    for (let row = 0; row < pane.rows && row < rows.length; row++) indices.add(row);
    if (activeCell.row >= 0 && activeCell.row < rows.length) indices.add(activeCell.row);
    if (merges) {
      const bands = new Set([...indices].map((row) => merges.bands.get(row)));
      for (const band of bands) {
        if (!band) continue;
        for (let row = band.first; row <= band.last; row++) indices.add(row);
      }
    }
    return [...indices].sort((a, b) => a - b);
  };
  const virtualizer = useVirtualizer({
    count: virtualize ? rows.length : 0,
    getScrollElement: () => panelRef.current,
    estimateSize: () => pane.rowHeight || WORKBOOK_ROW_ESTIMATE_PX,
    scrollMargin: pane.rowHeight,
    scrollPaddingStart: pane.paddingTop,
    overscan: 10,
    rangeExtractor: (window) => completeRows(defaultRangeExtractor(window)),
  });
  const virtualItems = virtualize ? virtualizer.getVirtualItems() : [];
  const lastItem = virtualItems[virtualItems.length - 1];

  // A refresh can replace the focused cell with a span. Capture focus before
  // React removes the old node, without taking it back from another control.
  const restoreFocus = useRef<"visible" | "offscreen" | undefined>(undefined);
  const trackSelection = useCallback(
    (cell: HTMLTableCellElement | null) => {
      if (!cell) return;
      return () => {
        if (cell.ownerDocument.activeElement === cell)
          restoreFocus.current = visibleFocus.current === cell ? "visible" : "offscreen";
      };
    },
    [visibleFocus],
  );
  useLayoutEffect(() => {
    const previous = restoreFocus.current;
    restoreFocus.current = undefined;
    const requested = pendingFocusRef.current;
    const target = requested ?? (previous && activeMerge ? activeCell : undefined);
    if (target === undefined) return;
    const panel = panelRef.current;
    const cell = panel?.querySelector<HTMLElement>(
      `[data-cell-coord="${String(target.row)}:${String(target.col)}"]`,
    );
    if (!panel || !cell) return;
    pendingFocusRef.current = undefined;
    cell.focus({ preventScroll: true });
    if (!requested && previous === "offscreen") return;
    if (pane.rowHeight) revealWorkbookCell(panel, cell, pane);
    else cell.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeCell, sheet, activeMerge, lastItem?.index, pendingFocusRef, pane]);

  const moveFocus = (nextRow: number, nextCol: number, extend = false) => {
    const clampedRow = Math.max(0, Math.min(rows.length - 1, nextRow));
    const clampedCol = Math.max(0, Math.min(Math.max(0, columnCount - 1), nextCol));
    const merge = merges?.cells.get(`${clampedRow}:${clampedCol}`);
    const target = merge
      ? { row: merge.startRow - 1, col: merge.startColumn - 1 }
      : { row: clampedRow, col: clampedCol };
    // At a sheet edge, keep the original entry point into a merge.
    if (extend && target.row === activeCell.row && target.col === activeCell.col) return;
    const anchor = extension?.anchor ?? activeCell;
    setExtension(
      extend && (target.row !== anchor.row || target.col !== anchor.col)
        ? { anchor, end: { row: clampedRow, col: clampedCol } }
        : undefined,
    );
    pendingFocusRef.current = target;
    if (virtualize && lastItem && target.row >= pane.rows) {
      virtualizer.scrollToIndex(target.row, { align: "auto" });
    }
    setActiveCell(target);
  };

  const handleTableKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (columnCount === 0) return;
    const extend = canExtend && event.shiftKey;
    const end = extend && extension ? extension.end : activeCell;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveFocus(activeMerge?.endRow ?? activeCell.row + 1, end.col, extend);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveFocus(activeCell.row - 1, end.col, extend);
        break;
      case "ArrowRight":
        event.preventDefault();
        moveFocus(end.row, activeMerge?.endColumn ?? activeCell.col + 1, extend);
        break;
      case "ArrowLeft":
        event.preventDefault();
        moveFocus(end.row, activeCell.col - 1, extend);
        break;
      case "Home":
        event.preventDefault();
        moveFocus(event.ctrlKey || event.metaKey ? 0 : activeCell.row, 0);
        break;
      case "End":
        event.preventDefault();
        moveFocus(
          event.ctrlKey || event.metaKey ? rows.length - 1 : activeCell.row,
          columnCount - 1,
        );
        break;
      case "PageDown":
        event.preventDefault();
        moveFocus(Math.max(activeCell.row + 10, activeMerge?.endRow ?? 0), activeCell.col);
        break;
      case "PageUp":
        event.preventDefault();
        moveFocus(activeCell.row - 10, activeCell.col);
        break;
      default:
        break;
    }
  };

  const selectedValue = formatCell(rows[activeCell.row]?.[activeCell.col] ?? "");
  const selectedDetail = sheet?.details.get(`${activeCell.row}:${activeCell.col}`);
  const row = firstRow + activeCell.row;
  const column = firstColumn + activeCell.col;
  const address = range
    ? cellAddress(range.startRow, range.startColumn) +
      ":" +
      cellAddress(range.endRow, range.endColumn)
    : cellAddress(row, column);
  const renderBodyRow = (r: number) => {
    const numericColumns = sheet?.numericColumns.get(r + 1);
    const top = r < pane.rows ? (r + 1) * pane.rowHeight : undefined;
    const frozenRow = frozenMarker(r, pane.rows);
    return (
      <tr
        aria-rowindex={r + 2}
        data-index={virtualize ? r : undefined}
        key={r}
        ref={virtualize ? virtualizer.measureElement : undefined}
      >
        <th
          className="rownum"
          scope="row"
          data-frozen-row={frozenRow}
          style={top === undefined ? undefined : { top }}
        >
          {firstRow + r}
        </th>
        {columns.map((letter, c) => {
          const coord = `${r}:${c}`;
          const merge = merges?.cells.get(coord);
          if (merge && (merge.startRow !== r + 1 || merge.startColumn !== c + 1)) return null;
          const rowSpan = merge ? merge.endRow - r : undefined;
          const colSpan = merge ? merge.endColumn - c : undefined;
          const detail = sheet?.details.get(coord);
          const value = rows[r]?.[c];
          const contents = shown?.[r]?.[c] ?? formatCell(value ?? "");
          const active = activeCell.row === r && activeCell.col === c;
          const selected = rectangle
            ? r >= rectangle.startRow - 1 &&
              r < rectangle.endRow &&
              c >= rectangle.startColumn - 1 &&
              c < rectangle.endColumn
            : active;
          const left = pane.left[c];
          return (
            <td
              role="gridcell"
              aria-label={
                origin ? letter + (firstRow + r) + " " + (contents || "Empty cell") : undefined
              }
              ref={active ? trackSelection : undefined}
              rowSpan={rowSpan}
              colSpan={colSpan}
              aria-rowspan={rowSpan}
              aria-colspan={colSpan}
              aria-rowindex={merge ? r + 2 : undefined}
              aria-colindex={c + 2}
              aria-selected={selected}
              aria-description={
                detail?.result === "cached" ? "Cached result. It may be out of date." : undefined
              }
              className={
                typeof value === "number" || numericColumns?.has(c + 1) ? "num" : undefined
              }
              data-result={detail?.result}
              data-cell-coord={coord}
              data-frozen-row={frozenMarker(r, pane.rows, merge?.endRow)}
              data-frozen-column={frozenMarker(c, pane.left.length, merge?.endColumn)}
              style={top === undefined && left === undefined ? undefined : { top, left }}
              key={letter}
              onFocus={() => {
                if (active) return;
                setExtension(undefined);
                setActiveCell({ row: r, col: c });
              }}
              onMouseDown={(event) => {
                // Native mouse focus would replace the anchor before the Shift-click.
                if (canExtend && event.shiftKey && event.button === 0) event.preventDefault();
              }}
              onClick={(event) => {
                if (canExtend && event.shiftKey) moveFocus(r, c, true);
                else setExtension(undefined);
              }}
              tabIndex={active ? 0 : -1}
            >
              {detail?.result === "missing" ? "No cached result" : contents}
            </td>
          );
        })}
      </tr>
    );
  };

  const spacer = (height: number) =>
    height > 0 ? (
      <tr aria-hidden="true">
        <td colSpan={columnCount + 1} style={{ height, padding: 0, border: 0 }} />
      </tr>
    ) : null;

  const formulaBar =
    columnCount > 0 ? (
      <FormulaBar
        address={address}
        activeAddress={rectangle ? cellAddress(row, column) : address}
        value={shown?.[activeCell.row]?.[activeCell.col] ?? selectedValue}
        detail={selectedDetail}
      />
    ) : null;
  const panelProps = {
    className: "preview-viewer__body preview-viewer__body--flush mt-0",
    ref: panelRef,
    style: pane.rowHeight
      ? { scrollPaddingLeft: pane.paddingLeft, scrollPaddingTop: pane.paddingTop }
      : undefined,
    tabIndex: columnCount === 0 ? 0 : -1,
  };
  const grid =
    columnCount === 0 ? (
      <div role="status" className="preview-empty">
        Empty worksheet.
      </div>
    ) : (
      <table
        role="grid"
        aria-readonly="true"
        aria-multiselectable={canExtend || undefined}
        aria-description={
          canExtend
            ? "Hold Shift and use the arrow keys or click another cell to select a range."
            : undefined
        }
        aria-rowcount={rows.length + 1}
        aria-colcount={columnCount + 1}
        aria-label={
          sheet ? sheetLabel(sheet.name, sheet.number, display) : display.text(name ?? "Worksheet")
        }
        className="preview-table datatable"
        onKeyDown={handleTableKeyDown}
      >
        <thead>
          <tr aria-rowindex={1}>
            <th className="rownum" aria-label="Row" scope="col" />
            {columns.map((letter, c) => (
              <th
                key={letter}
                scope="col"
                data-frozen-column={frozenMarker(c, pane.left.length)}
                style={pane.left[c] === undefined ? undefined : { left: pane.left[c] }}
              >
                {letter}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lastItem ? (
            <>
              {virtualItems.map((item, i) => (
                <Fragment key={item.index}>
                  {spacer(item.start - (virtualItems[i - 1]?.end ?? pane.rowHeight))}
                  {renderBodyRow(item.index)}
                </Fragment>
              ))}
              {spacer(virtualizer.getTotalSize() + pane.rowHeight - lastItem.end)}
            </>
          ) : virtualize ? (
            completeRows([]).map(renderBodyRow)
          ) : (
            rows.map((_, index) => renderBodyRow(index))
          )}
        </tbody>
      </table>
    );
  return {
    panelProps,
    grid,
    formulaBar,
    paneNotice: pane.notice,
    unsupportedMerges: sheet?.mergedCells && !merges,
    selection: {
      hasCells: columnCount > 0,
      selectedValue,
      selectedDetail,
      row,
      column,
      address,
      range,
      rectangle,
    },
  };
}
