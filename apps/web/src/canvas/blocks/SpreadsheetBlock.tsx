import type {
  CanvasBlock,
  CanvasScalar,
  CanvasSpreadsheetBlock,
  CanvasSpreadsheetCellValue,
  CanvasSpreadsheetColumn,
  CanvasSpreadsheetRow,
  CanvasSpreadsheetSheet,
} from "@octant/contracts/canvas";
import {
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_MAX_SPREADSHEET_SHEETS,
  decodeCanvasTableRowId,
} from "@octant/contracts/canvas";
import {
  deleteSpreadsheetRowInBlock,
  evaluateCanvasSpreadsheet,
  evaluateSpreadsheetConditionalFormat,
  indexToColumnLetters,
  isFormulaCell,
  renameSpreadsheetSheetInBlock,
  spreadsheetCellDisplayValue,
} from "@octant/domain";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import type { CanvasDocumentEditRuntime } from "./TextBlocks";

export interface SpreadsheetBlockProps {
  readonly block: CanvasSpreadsheetBlock;
  readonly editRuntime?: CanvasDocumentEditRuntime;
}

function parseUserCellInput(raw: string): CanvasSpreadsheetCellValue {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed.startsWith("=")) return { formula: trimmed };
  if (trimmed.toUpperCase() === "TRUE") return true;
  if (trimmed.toUpperCase() === "FALSE") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

const currencyFormatters = new Map<string, Intl.NumberFormat | null>();

function getCurrencyFormatter(code: string): Intl.NumberFormat | null {
  const cached = currencyFormatters.get(code);
  if (cached !== undefined) return cached;
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      maximumFractionDigits: 2,
    });
    currencyFormatters.set(code, formatter);
    return formatter;
  } catch {
    currencyFormatters.set(code, null);
    return null;
  }
}

function formatDisplayCell(
  value: CanvasScalar,
  column: CanvasSpreadsheetColumn | undefined,
): string {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (column?.type === "percent") {
      return `${(value * 100).toFixed(1)}%`;
    }
    if (column?.type === "currency") {
      const code = column.currencyCode ?? "USD";
      const formatter = getCurrencyFormatter(code);
      return formatter !== null
        ? formatter.format(value)
        : `${column.currencyCode ?? "$"} ${value.toLocaleString()}`;
    }
    return value.toLocaleString();
  }
  return value;
}

const SpreadsheetRowView = memo(function SpreadsheetRowView(props: {
  readonly row: CanvasSpreadsheetRow;
  readonly rowIdx: number;
  readonly columns: ReadonlyArray<CanvasSpreadsheetColumn>;
  readonly conditionalFormats: CanvasSpreadsheetSheet["conditionalFormats"];
  readonly editable: boolean;
  readonly selectedCol: number | undefined;
  readonly editingValue: string | undefined;
  readonly onSelectCell: (rowIdx: number, colIdx: number) => void;
  readonly onBeginEdit: (
    rowIdx: number,
    colIdx: number,
    cell: CanvasSpreadsheetCellValue | undefined,
  ) => void;
  readonly onGridKeyDown: (
    event: KeyboardEvent<HTMLTableCellElement>,
    rowIdx: number,
    colIdx: number,
  ) => void;
  readonly onDraftChange: (value: string) => void;
  readonly onCommitEdit: (rowIdx: number, colIdx: number, value: string) => void;
}) {
  const { row, rowIdx, columns, conditionalFormats, editable, selectedCol, editingValue } = props;
  return (
    <tr>
      <th scope="row">{rowIdx + 1}</th>
      {columns.map((col, colIdx) => {
        const cell = row.cells[colIdx];
        const display = spreadsheetCellDisplayValue(cell);
        const isSelected = selectedCol === colIdx;
        const isError = cell !== undefined && isFormulaCell(cell) && cell.error !== undefined;
        const cond = evaluateSpreadsheetConditionalFormat(
          display,
          colIdx,
          rowIdx,
          conditionalFormats,
        );
        return (
          <td
            key={`${row.id}-${col.id}`}
            aria-selected={isSelected}
            className={[
              "canvas-spreadsheet__cell",
              isSelected ? "canvas-spreadsheet__cell--selected" : "",
              isError ? "canvas-spreadsheet__cell--error" : "",
              cond !== undefined ? `canvas-spreadsheet__cell--${cond.tone}` : "",
            ]
              .filter(Boolean)
              .join(" ")}
            data-cell={`${indexToColumnLetters(colIdx)}${String(rowIdx + 1)}`}
            data-tone={cond?.tone}
            onClick={() => props.onSelectCell(rowIdx, colIdx)}
            onDoubleClick={() => props.onBeginEdit(rowIdx, colIdx, cell)}
            onKeyDown={(event) => props.onGridKeyDown(event, rowIdx, colIdx)}
            tabIndex={isSelected ? 0 : -1}
          >
            {isSelected && editingValue !== undefined && editable ? (
              <OctantInput
                aria-label={`Edit cell ${indexToColumnLetters(colIdx)}${String(rowIdx + 1)}`}
                autoFocus
                className="canvas-spreadsheet__cell-input"
                onBlur={() => props.onCommitEdit(rowIdx, colIdx, editingValue)}
                onChange={(event) => props.onDraftChange(event.target.value)}
                value={editingValue}
              />
            ) : (
              <>
                <span>{formatDisplayCell(display, col)}</span>
                {cond?.badge === undefined ? null : (
                  <span className="canvas-spreadsheet__badge">{cond.badge}</span>
                )}
              </>
            )}
          </td>
        );
      })}
    </tr>
  );
});

function rawCellEditorValue(cell: CanvasSpreadsheetCellValue | undefined): string {
  if (cell === undefined || cell === null) return "";
  if (isFormulaCell(cell)) return cell.formula;
  return String(cell);
}

const SPREADSHEET_VIRTUALIZE_THRESHOLD = 50;
const SPREADSHEET_ROW_ESTIMATE_PX = 32;
// Blocks returned by `evaluateCanvasSpreadsheet` inside `commitBlock` are
// already evaluated; skip redundant formula re-evaluation when the parent
// echoes that same reference back as `props.block`.
const evaluatedSpreadsheetBlocks = new WeakSet<CanvasSpreadsheetBlock>();

export function SpreadsheetBlock({ block, editRuntime }: SpreadsheetBlockProps) {
  const evaluated = useMemo(() => {
    if (evaluatedSpreadsheetBlocks.has(block)) return block;
    const next = evaluateCanvasSpreadsheet(block);
    evaluatedSpreadsheetBlocks.add(next);
    return next;
  }, [block]);
  const [activeSheetId, setActiveSheetId] = useState<string>(() =>
    String(evaluated.sheets[0]?.sheetId ?? ""),
  );
  const [selected, setSelected] = useState<{ readonly row: number; readonly col: number }>({
    row: 0,
    col: 0,
  });
  const [editingCell, setEditingCell] = useState<boolean>(false);
  const [formulaDraft, setFormulaDraft] = useState<string | undefined>(undefined);
  const [renamingSheet, setRenamingSheet] = useState<boolean>(false);
  const [sheetNameDraft, setSheetNameDraft] = useState<string>("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);

  const activeSheet =
    evaluated.sheets.find((sheet) => String(sheet.sheetId) === activeSheetId) ??
    evaluated.sheets[0];

  const editable = editRuntime !== undefined;
  const rowCount = activeSheet?.rows.length ?? 0;
  const colCount = activeSheet?.columns.length ?? 0;
  const clampedRow = Math.max(0, Math.min(selected.row, Math.max(0, rowCount - 1)));
  const clampedCol = Math.max(0, Math.min(selected.col, Math.max(0, colCount - 1)));
  const activeCell = activeSheet?.rows[clampedRow]?.cells[clampedCol];
  const activeAddress = `${indexToColumnLetters(clampedCol)}${String(clampedRow + 1)}`;
  const formulaBarValue = formulaDraft ?? rawCellEditorValue(activeCell);

  const virtualizeRows = rowCount > SPREADSHEET_VIRTUALIZE_THRESHOLD;
  const rowVirtualizer = useVirtualizer({
    count: virtualizeRows ? rowCount : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => SPREADSHEET_ROW_ESTIMATE_PX,
    overscan: 10,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      if (clampedRow >= 0 && clampedRow < rowCount && !indices.includes(clampedRow)) {
        return [...indices, clampedRow].sort((a, b) => a - b);
      }
      return indices;
    },
  });

  const focusCell = (rowIdx: number, colIdx: number) => {
    const address = `${indexToColumnLetters(colIdx)}${String(rowIdx + 1)}`;
    const cellEl = tbodyRef.current?.querySelector<HTMLTableCellElement>(
      `td[data-cell="${address}"]`,
    );
    cellEl?.focus();
  };

  const selectAndFocus = (rowIdx: number, colIdx: number) => {
    setSelected({ row: rowIdx, col: colIdx });
    setFormulaDraft(undefined);
    if (virtualizeRows) {
      rowVirtualizer.scrollToIndex(rowIdx, { align: "auto" });
      requestAnimationFrame(() => focusCell(rowIdx, colIdx));
    } else {
      focusCell(rowIdx, colIdx);
    }
  };

  const commitBlock = (nextBlock: CanvasSpreadsheetBlock, coalesceKey?: string) => {
    if (editRuntime === undefined) return;
    const nextEvaluated = evaluateCanvasSpreadsheet(nextBlock);
    evaluatedSpreadsheetBlocks.add(nextEvaluated);
    editRuntime.onUpdateBlock(nextEvaluated as CanvasBlock, coalesceKey);
  };

  const updateActiveSheet = (
    updater: (sheet: CanvasSpreadsheetSheet) => CanvasSpreadsheetSheet,
    coalesceKey?: string,
  ) => {
    if (activeSheet === undefined) return;
    const nextSheets = block.sheets.map((sheet) =>
      String(sheet.sheetId) === String(activeSheet.sheetId) ? updater(sheet) : sheet,
    );
    const first = nextSheets[0];
    if (first === undefined) return;
    commitBlock({ ...block, sheets: [first, ...nextSheets.slice(1)] }, coalesceKey);
  };

  const commitCellValue = (rowIdx: number, colIdx: number, raw: string) => {
    if (activeSheet === undefined) return;
    const parsed = parseUserCellInput(raw);
    updateActiveSheet(
      (sheet) => ({
        ...sheet,
        rows: sheet.rows.map((row, r) => {
          if (r !== rowIdx) return row;
          const nextCells = [...row.cells];
          nextCells[colIdx] = parsed;
          return { ...row, cells: nextCells };
        }),
      }),
      `cell:${String(block.blockId)}:${String(activeSheet.sheetId)}:${String(rowIdx)}:${String(colIdx)}`,
    );
    setFormulaDraft(undefined);
    setEditingCell(false);
  };

  const activeSheetRef = useRef(activeSheet);
  activeSheetRef.current = activeSheet;
  const gridHandlersRef = useRef({
    editable,
    editingCell,
    formulaBarValue,
    commitCellValue,
    selectAndFocus,
  });
  gridHandlersRef.current = {
    editable,
    editingCell,
    formulaBarValue,
    commitCellValue,
    selectAndFocus,
  };
  const onSelectCell = useCallback((rowIdx: number, colIdx: number) => {
    setSelected({ row: rowIdx, col: colIdx });
    setFormulaDraft(undefined);
    setEditingCell(false);
  }, []);
  const onBeginEdit = useCallback(
    (rowIdx: number, colIdx: number, cell: CanvasSpreadsheetCellValue | undefined) => {
      if (!gridHandlersRef.current.editable) return;
      setSelected({ row: rowIdx, col: colIdx });
      setFormulaDraft(rawCellEditorValue(cell));
      setEditingCell(true);
    },
    [],
  );
  const onGridKeyDownStable = useCallback(
    (event: KeyboardEvent<HTMLTableCellElement>, rowIdx: number, colIdx: number) => {
      const sheet = activeSheetRef.current;
      if (sheet === undefined) return;
      const state = gridHandlersRef.current;
      if (state.editingCell) {
        if (event.key === "Escape") {
          event.preventDefault();
          setFormulaDraft(undefined);
          setEditingCell(false);
        } else if (event.key === "Enter") {
          event.preventDefault();
          state.commitCellValue(rowIdx, colIdx, state.formulaBarValue);
          const nextRow = Math.min(rowIdx + 1, Math.max(0, sheet.rows.length - 1));
          state.selectAndFocus(nextRow, colIdx);
        }
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        state.selectAndFocus(Math.min(rowIdx + 1, Math.max(0, sheet.rows.length - 1)), colIdx);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        state.selectAndFocus(Math.max(rowIdx - 1, 0), colIdx);
      } else if (event.key === "ArrowRight" || event.key === "Tab") {
        event.preventDefault();
        const nextCol = event.shiftKey
          ? Math.max(colIdx - 1, 0)
          : Math.min(colIdx + 1, Math.max(0, sheet.columns.length - 1));
        state.selectAndFocus(rowIdx, nextCol);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        state.selectAndFocus(rowIdx, Math.max(colIdx - 1, 0));
      } else if (event.key === "Enter" && state.editable) {
        event.preventDefault();
        setFormulaDraft(rawCellEditorValue(sheet.rows[rowIdx]?.cells[colIdx]));
        setEditingCell(true);
      } else if ((event.key === "Backspace" || event.key === "Delete") && state.editable) {
        event.preventDefault();
        state.commitCellValue(rowIdx, colIdx, "");
      }
    },
    [],
  );
  const onDraftChangeStable = useCallback((value: string) => setFormulaDraft(value), []);
  const onCommitEditStable = useCallback((rowIdx: number, colIdx: number, value: string) => {
    gridHandlersRef.current.commitCellValue(rowIdx, colIdx, value);
  }, []);

  if (activeSheet === undefined) return null;

  const handlePaste = (event: ClipboardEvent<HTMLTableSectionElement>) => {
    if (!editable) return;
    const text = event.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return;
    event.preventDefault();
    const pastedRows = text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((line, idx, all) => line.length > 0 || idx < all.length - 1)
      .map((line) => line.split("\t"));
    if (pastedRows.length === 0) return;
    updateActiveSheet((sheet) => {
      const nextRows: CanvasSpreadsheetRow[] = sheet.rows.map((r) => ({
        ...r,
        cells: [...r.cells],
      }));
      pastedRows.forEach((vals, rOff) => {
        const targetRow = clampedRow + rOff;
        if (targetRow >= CANVAS_MAX_SPREADSHEET_ROWS) return;
        while (nextRows.length <= targetRow) {
          nextRows.push({
            id: decodeCanvasTableRowId(`r${String(nextRows.length + 1)}`),
            cells: Array.from({ length: sheet.columns.length }, () => null),
          });
        }
        const row = nextRows[targetRow];
        if (row === undefined) return;
        const cells = [...row.cells];
        vals.forEach((val, cOff) => {
          const targetCol = clampedCol + cOff;
          if (targetCol < sheet.columns.length) {
            cells[targetCol] = parseUserCellInput(val);
          }
        });
        nextRows[targetRow] = { ...row, cells };
      });
      return { ...sheet, rows: nextRows };
    });
    setFormulaDraft(undefined);
  };

  const handleAddRow = () => {
    if (!editable || activeSheet.rows.length >= CANVAS_MAX_SPREADSHEET_ROWS) return;
    updateActiveSheet((sheet) => ({
      ...sheet,
      rows: [
        ...sheet.rows,
        {
          id: decodeCanvasTableRowId(
            `r${String(sheet.rows.length + 1)}-${String(Date.now()).slice(-4)}`,
          ),
          cells: Array.from({ length: sheet.columns.length }, () => null),
        },
      ],
    }));
  };

  const handleDeleteRow = () => {
    if (!editable || activeSheet.rows.length === 0) return;
    commitBlock(deleteSpreadsheetRowInBlock(block, String(activeSheet.sheetId), clampedRow));
    setSelected({ row: Math.max(0, clampedRow - 1), col: clampedCol });
  };

  const handleAddColumn = () => {
    if (!editable || activeSheet.columns.length >= CANVAS_MAX_SPREADSHEET_COLUMNS) return;
    const nextIdx = activeSheet.columns.length;
    const nextCol: CanvasSpreadsheetColumn = {
      id: `c${String(nextIdx + 1)}-${String(Date.now()).slice(-4)}` as CanvasSpreadsheetColumn["id"],
      label: indexToColumnLetters(nextIdx),
      type: "text",
    };
    updateActiveSheet((sheet) => ({
      ...sheet,
      columns: [...sheet.columns, nextCol],
      rows: sheet.rows.map((row) => ({ ...row, cells: [...row.cells, null] })),
    }));
  };

  const handleAddSheet = () => {
    if (!editable || block.sheets.length >= CANVAS_MAX_SPREADSHEET_SHEETS) return;
    const num = block.sheets.length + 1;
    const newId =
      `sheet-${String(num)}-${String(Date.now()).slice(-4)}` as CanvasSpreadsheetSheet["sheetId"];
    const newSheet: CanvasSpreadsheetSheet = {
      sheetId: newId,
      name: `Sheet ${String(num)}`,
      columns: [
        { id: "c1" as CanvasSpreadsheetColumn["id"], label: "Item", type: "text" },
        { id: "c2" as CanvasSpreadsheetColumn["id"], label: "Value", type: "number" },
      ],
      rows: [{ id: decodeCanvasTableRowId("r1"), cells: ["", 0] }],
    };
    commitBlock({ ...block, sheets: [...block.sheets, newSheet] });
    setActiveSheetId(String(newId));
    setSelected({ row: 0, col: 0 });
  };

  const handleDeleteSheet = () => {
    if (!editable || block.sheets.length <= 1) return;
    const remaining = block.sheets.filter((s) => String(s.sheetId) !== String(activeSheet.sheetId));
    const first = remaining[0];
    if (first === undefined) return;
    commitBlock({ ...block, sheets: [first, ...remaining.slice(1)] });
    setActiveSheetId(String(first.sheetId));
    setSelected({ row: 0, col: 0 });
  };

  return (
    <div className="canvas-spreadsheet" data-testid="canvas-spreadsheet-block">
      <div className="canvas-spreadsheet__header">
        <strong>{evaluated.title}</strong>
        {editable ? (
          <div className="canvas-spreadsheet__actions">
            <OctantButton onClick={handleAddRow} size="sm" type="button" variant="ghost">
              + Row
            </OctantButton>
            <OctantButton
              disabled={activeSheet.rows.length === 0}
              onClick={handleDeleteRow}
              size="sm"
              type="button"
              variant="ghost"
            >
              Delete row
            </OctantButton>
            <OctantButton onClick={handleAddColumn} size="sm" type="button" variant="ghost">
              + Column
            </OctantButton>
          </div>
        ) : null}
      </div>

      <div className="canvas-spreadsheet__formula-bar" data-testid="canvas-spreadsheet-formula-bar">
        <span className="canvas-spreadsheet__cell-ref" aria-label="Selected cell">
          {activeAddress}
        </span>
        <OctantInput
          aria-label="Formula bar"
          className="canvas-spreadsheet__formula-input"
          disabled={!editable || activeSheet.rows.length === 0}
          onChange={(event) => setFormulaDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitCellValue(clampedRow, clampedCol, formulaBarValue);
            } else if (event.key === "Escape") {
              setFormulaDraft(undefined);
            }
          }}
          onBlur={() => {
            if (formulaDraft !== undefined) commitCellValue(clampedRow, clampedCol, formulaDraft);
          }}
          placeholder="Value or =SUM(B1:B4)"
          value={formulaBarValue}
        />
      </div>

      <div className="canvas-spreadsheet__scroll" ref={scrollRef}>
        <table
          aria-label={`${evaluated.title} — ${activeSheet.name}`}
          className="canvas-spreadsheet__grid"
          role="grid"
        >
          <thead>
            <tr>
              <th scope="col" aria-label="Row number">
                #
              </th>
              {activeSheet.columns.map((col, colIdx) => (
                <th key={col.id} scope="col">
                  <span>{indexToColumnLetters(colIdx)}</span> {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={tbodyRef} onPaste={handlePaste}>
            {(() => {
              const virtualItems = virtualizeRows ? rowVirtualizer.getVirtualItems() : [];
              const firstItem = virtualItems[0];
              const lastItem = virtualItems[virtualItems.length - 1];
              const colSpan = activeSheet.columns.length + 1;
              if (virtualizeRows && firstItem !== undefined && lastItem !== undefined) {
                const afterPx = Math.max(0, rowVirtualizer.getTotalSize() - lastItem.end);
                return (
                  <>
                    {firstItem.start > 0 ? (
                      <tr aria-hidden="true">
                        <td
                          colSpan={colSpan}
                          style={{ height: `${String(firstItem.start)}px`, padding: 0, border: 0 }}
                        />
                      </tr>
                    ) : null}
                    {virtualItems.map((item) => {
                      const row = activeSheet.rows[item.index];
                      if (row === undefined) return null;
                      return (
                        <SpreadsheetRowView
                          columns={activeSheet.columns}
                          conditionalFormats={activeSheet.conditionalFormats}
                          editable={editable}
                          editingValue={
                            item.index === clampedRow && editingCell ? formulaBarValue : undefined
                          }
                          key={row.id}
                          onBeginEdit={onBeginEdit}
                          onCommitEdit={onCommitEditStable}
                          onDraftChange={onDraftChangeStable}
                          onGridKeyDown={onGridKeyDownStable}
                          onSelectCell={onSelectCell}
                          row={row}
                          rowIdx={item.index}
                          selectedCol={item.index === clampedRow ? clampedCol : undefined}
                        />
                      );
                    })}
                    {afterPx > 0 ? (
                      <tr aria-hidden="true">
                        <td
                          colSpan={colSpan}
                          style={{ height: `${String(afterPx)}px`, padding: 0, border: 0 }}
                        />
                      </tr>
                    ) : null}
                  </>
                );
              }
              return activeSheet.rows.map((row, rowIdx) => (
                <SpreadsheetRowView
                  columns={activeSheet.columns}
                  conditionalFormats={activeSheet.conditionalFormats}
                  editable={editable}
                  editingValue={rowIdx === clampedRow && editingCell ? formulaBarValue : undefined}
                  key={row.id}
                  onBeginEdit={onBeginEdit}
                  onCommitEdit={onCommitEditStable}
                  onDraftChange={onDraftChangeStable}
                  onGridKeyDown={onGridKeyDownStable}
                  onSelectCell={onSelectCell}
                  row={row}
                  rowIdx={rowIdx}
                  selectedCol={rowIdx === clampedRow ? clampedCol : undefined}
                />
              ));
            })()}
          </tbody>
        </table>
      </div>

      <div className="canvas-spreadsheet__tabs" role="tablist" aria-label="Sheets">
        {evaluated.sheets.map((sheet) => {
          const active = String(sheet.sheetId) === String(activeSheet.sheetId);
          return (
            <OctantButton
              key={sheet.sheetId}
              aria-selected={active}
              className={
                active
                  ? "canvas-spreadsheet__tab canvas-spreadsheet__tab--active"
                  : "canvas-spreadsheet__tab"
              }
              onClick={() => {
                setActiveSheetId(String(sheet.sheetId));
                setSelected({ row: 0, col: 0 });
                setFormulaDraft(undefined);
                setEditingCell(false);
              }}
              onDoubleClick={() => {
                if (!editable) return;
                setSheetNameDraft(sheet.name);
                setRenamingSheet(true);
              }}
              role="tab"
              size="sm"
              type="button"
              variant="bare"
            >
              {sheet.name}
            </OctantButton>
          );
        })}
        {renamingSheet && editable ? (
          <OctantInput
            aria-label="Rename sheet"
            autoFocus
            onBlur={() => {
              const trimmed = sheetNameDraft.trim().slice(0, 40);
              if (trimmed.length > 0 && trimmed !== activeSheet.name) {
                commitBlock(
                  renameSpreadsheetSheetInBlock(block, String(activeSheet.sheetId), trimmed),
                );
              }
              setRenamingSheet(false);
            }}
            onChange={(event) => setSheetNameDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") setRenamingSheet(false);
            }}
            value={sheetNameDraft}
          />
        ) : null}
        {editable ? (
          <>
            <OctantButton onClick={handleAddSheet} size="sm" type="button" variant="ghost">
              + Sheet
            </OctantButton>
            {evaluated.sheets.length > 1 ? (
              <OctantButton onClick={handleDeleteSheet} size="sm" type="button" variant="ghost">
                Delete sheet
              </OctantButton>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
