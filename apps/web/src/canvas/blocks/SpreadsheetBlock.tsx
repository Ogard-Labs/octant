import type {
  CanvasBlock,
  CanvasSpreadsheetBlock,
  CanvasSpreadsheetCellValue,
  CanvasSpreadsheetColumn,
  CanvasSpreadsheetRow,
  CanvasSpreadsheetSheet,
} from "@octant/contracts/canvas";
import {
  CANVAS_MAX_SPREADSHEET_COLUMNS,
  CANVAS_MAX_SPREADSHEET_NAMES,
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_MAX_SPREADSHEET_SHEETS,
  canvasSpreadsheetNameIsValid,
  decodeCanvasTableRowId,
} from "@octant/contracts/canvas";
import {
  clearSpreadsheetRange,
  deleteSpreadsheetRowInBlock,
  evaluateCanvasSpreadsheet,
  evaluateSpreadsheetConditionalFormat,
  fillSpreadsheetFormula,
  fillSpreadsheetRange,
  indexToColumnLetters,
  isFormulaCell,
  parseRangeRef,
  renameSpreadsheetSheetInBlock,
  spreadsheetCellDisplayValue,
  spreadsheetCellFormatAt,
  spreadsheetCellKey,
  spreadsheetCellValidation,
  spreadsheetDataBars,
  spreadsheetRangeAddress,
  spreadsheetRangeBetween,
  spreadsheetRangeText,
  spreadsheetSelectionChart,
  spreadsheetSheetTotals,
  spreadsheetTotalLabel,
  spreadsheetTotalsLabel,
  spreadsheetNamesWithoutSheet,
  spreadsheetValidationMessage,
  withSpreadsheetCellFormat,
  withSpreadsheetNames,
  type SpreadsheetCellFormatChoice,
  type SpreadsheetCellPosition,
  type SpreadsheetCellRange,
  type SpreadsheetDataBar,
} from "@octant/domain";
import {
  applySpreadsheetFormulaCompletion,
  spreadsheetFormulaCallAt,
  spreadsheetFormulaCompletion,
  spreadsheetFormulaReads,
  spreadsheetFunctionArguments,
} from "@octant/domain/canvas-spreadsheet-formula-help";
import {
  spreadsheetSelectionSummary,
  spreadsheetViewRows,
  type SpreadsheetView,
} from "@octant/domain/canvas-spreadsheet-summary";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { SelectionAskBar } from "../selectionAsk/SelectionAskBar";
import { OctantInput } from "../../ui/base/OctantInput";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
} from "../../ui/base/OctantListbox";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { Plus } from "../../ui/icons";
import { formatSpreadsheetCell } from "../spreadsheetCellFormat";
import { useSize } from "./DesignBlock";
import {
  SPREADSHEET_BAR_FILL,
  SPREADSHEET_DEFAULT_COLUMN_PX as DEFAULT_COLUMN_PX,
  SPREADSHEET_NEGATIVE_BAR_FILL,
  isSpreadsheetNumericColumn,
  spreadsheetBarStyles,
} from "./spreadsheetLook";
import { SpreadsheetFormatMenu, SpreadsheetMoreMenu } from "./SpreadsheetFormatMenu";
import { SpreadsheetSummaries } from "./SpreadsheetSummaries";
import type { CanvasDocumentEditRuntime } from "./TextBlocks";
import { useCanvasStill } from "./canvasStill";

export interface SpreadsheetBlockProps {
  readonly block: CanvasSpreadsheetBlock;
  readonly editRuntime?: CanvasDocumentEditRuntime;
}

const MIN_COLUMN_PX = 48;
const MAX_COLUMN_PX = 480;
/** Under this width **Filter rows** takes a row of its own under the formula. */
const NARROW_SHEET = 448;
/** Under this width the actions on the selected cells stand in one menu, not on a second row. */
const ONE_ROW_OF_ACTIONS = 640;
/** The widest a column grows by itself to use the room a wide sheet has. */
const MAX_GROWN_COLUMN_PX = 2 * DEFAULT_COLUMN_PX;
/** The row-number column, which every frozen column is pinned after. */
const ROW_HEADER_PX = 44;
/** How far one arrow-key press on a column's edge resizes it. */
const RESIZE_STEP_PX = 8;

function parseUserCellInput(raw: string): CanvasSpreadsheetCellValue {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  // A leading apostrophe marks text, as in other spreadsheets and in a copy
  // from this one: "'=A1" is the text "=A1", never a formula, and everything
  // after the apostrophe is the text, as written.
  if (trimmed.startsWith("'")) {
    const text = raw.slice(raw.indexOf("'") + 1);
    return text.trim() === "" ? null : text;
  }
  if (trimmed.startsWith("=")) return { formula: trimmed };
  if (trimmed.toUpperCase() === "TRUE") return true;
  if (trimmed.toUpperCase() === "FALSE") return false;
  // A number as a cell writes one back, an exponent included (1e+21).
  if (/^-?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/iu.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  // Thousands set apart, by a space or as the grid itself draws them (1,320).
  // No thousands start with a zero: 0,125 is a decimal and stays as written.
  if (/^-?[1-9]\d{0,2}(?:([\s,])\d{3})(?:\1\d{3})*(?:\.\d+)?$/u.test(trimmed)) {
    return Number(trimmed.replace(/[\s,]/gu, ""));
  }
  return raw;
}

/**
 * A cell as its editor shows it, so committing it unchanged keeps the cell:
 * text the editor would read as something else (a formula, a number, a
 * logical value, or text that itself starts with an apostrophe) leads with
 * the apostrophe that keeps it text.
 */
function rawCellEditorValue(cell: CanvasSpreadsheetCellValue | undefined): string {
  if (cell === undefined || cell === null) return "";
  if (isFormulaCell(cell)) return cell.formula;
  if (typeof cell === "string") return parseUserCellInput(cell) === cell ? cell : `'${cell}`;
  return String(cell);
}

function columnWidth(column: CanvasSpreadsheetColumn): number {
  return column.widthPx ?? DEFAULT_COLUMN_PX;
}

/**
 * The columns' widths in a sheet to edit: those nobody set a width for share
 * the room the others leave, up to twice their own width, so a small sheet in
 * a wide window is not a corner of it. A set width is always kept, and
 * nothing is stored.
 */
function grownColumnWidths(
  columns: ReadonlyArray<CanvasSpreadsheetColumn>,
  room: number | undefined,
): ReadonlyArray<number> {
  const own = columns.map(columnWidth);
  const free = columns.filter((column) => column.widthPx === undefined).length;
  if (room === undefined || free === 0) return own;
  const spare = room - ROW_HEADER_PX - own.reduce((sum, width) => sum + width, 0);
  if (spare <= 0) return own;
  const grown = Math.min(MAX_GROWN_COLUMN_PX, DEFAULT_COLUMN_PX + Math.floor(spare / free));
  return columns.map((column) => column.widthPx ?? grown);
}

function clampWidth(width: number): number {
  return Math.max(MIN_COLUMN_PX, Math.min(MAX_COLUMN_PX, Math.round(width)));
}

/** Which columns of one row the selection, the active cell, and a fill preview cover. */
interface RowMarks {
  readonly selected: { readonly left: number; readonly right: number } | undefined;
  readonly activeCol: number | undefined;
  readonly filling: { readonly left: number; readonly right: number } | undefined;
  /** The column whose cell carries the fill handle, on the selection's last row. */
  readonly handleCol: number | undefined;
  /** The spans of the row the formula in the bar reads, outlined while it shows. */
  readonly reads: ReadonlyArray<{ readonly left: number; readonly right: number }>;
}

const NO_MARKS: RowMarks = {
  selected: undefined,
  activeCol: undefined,
  filling: undefined,
  handleCol: undefined,
  reads: [],
};

interface RowHandlers {
  readonly onCellPointerDown: (event: PointerEvent<HTMLElement>, row: number, col: number) => void;
  readonly onCellPointerEnter: (row: number, col: number) => void;
  readonly onCellClick: (shift: boolean, row: number, col: number) => void;
  readonly onFillPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onBeginEdit: (row: number, col: number) => void;
  readonly onGridKeyDown: (
    event: KeyboardEvent<HTMLTableCellElement>,
    row: number,
    col: number,
  ) => void;
  readonly onDraftChange: (value: string) => void;
  readonly onCommitEdit: (row: number, col: number, value: string) => void;
  readonly onCancelEdit: () => void;
}

const SpreadsheetRowView = memo(function SpreadsheetRowView(props: {
  readonly row: CanvasSpreadsheetRow;
  readonly rowIdx: number;
  /**
   * The row's place among the sheet's stored rows: its number, its tones, and
   * its bar read from there, so a sorted or filtered view keeps them.
   */
  readonly storedRow: number;
  readonly columns: ReadonlyArray<CanvasSpreadsheetColumn>;
  readonly frozenOffsets: ReadonlyArray<number>;
  readonly conditionalFormats: CanvasSpreadsheetSheet["conditionalFormats"];
  readonly cellFormats: CanvasSpreadsheetSheet["cellFormats"];
  readonly dataBars: ReadonlyMap<string, SpreadsheetDataBar>;
  readonly barStyles: ReadonlyArray<CSSProperties>;
  readonly banded: boolean;
  readonly editable: boolean;
  readonly marks: RowMarks;
  readonly editingValue: string | undefined;
  readonly handlers: RowHandlers;
}) {
  const { row, rowIdx, columns, frozenOffsets, marks, editingValue, handlers } = props;
  return (
    <tr
      className={props.banded && rowIdx % 2 === 1 ? "canvas-spreadsheet__row--band" : undefined}
      aria-rowindex={rowIdx + 2}
    >
      <th className="canvas-spreadsheet__row-number" scope="row">
        {props.storedRow + 1}
      </th>
      {columns.map((col, colIdx) => {
        const cell = row.cells[colIdx];
        const display = spreadsheetCellDisplayValue(cell);
        const address = `${indexToColumnLetters(colIdx)}${String(rowIdx + 1)}`;
        const isActive = marks.activeCol === colIdx;
        const inSelection =
          marks.selected !== undefined &&
          colIdx >= marks.selected.left &&
          colIdx <= marks.selected.right;
        const inFill =
          marks.filling !== undefined &&
          colIdx >= marks.filling.left &&
          colIdx <= marks.filling.right;
        const isRead = marks.reads.some((span) => colIdx >= span.left && colIdx <= span.right);
        const isError = cell !== undefined && isFormulaCell(cell) && cell.error !== undefined;
        const cond = evaluateSpreadsheetConditionalFormat(
          display,
          colIdx,
          props.storedRow,
          props.conditionalFormats,
        );
        const cellFormat = spreadsheetCellFormatAt(
          { cellFormats: props.cellFormats },
          props.storedRow,
          colIdx,
        );
        const validation = spreadsheetCellValidation(display, col.validation);
        const invalid = validation.kind !== "valid";
        const message = spreadsheetValidationMessage(validation);
        const bar = props.dataBars.get(spreadsheetCellKey(props.storedRow, colIdx));
        const frozenLeft = frozenOffsets[colIdx];
        const editing = isActive && editingValue !== undefined && props.editable;
        return (
          <td
            key={`${row.id}-${col.id}`}
            aria-colindex={colIdx + 2}
            aria-invalid={invalid ? true : undefined}
            aria-selected={inSelection}
            className={[
              "canvas-spreadsheet__cell",
              isSpreadsheetNumericColumn(col) ? "canvas-spreadsheet__cell--number" : "",
              inSelection ? "canvas-spreadsheet__cell--selected" : "",
              isActive ? "canvas-spreadsheet__cell--active" : "",
              inFill ? "canvas-spreadsheet__cell--filling" : "",
              isRead ? "canvas-spreadsheet__cell--read" : "",
              isError ? "canvas-spreadsheet__cell--error" : "",
              invalid ? "canvas-spreadsheet__cell--invalid" : "",
              cond !== undefined ? `canvas-spreadsheet__cell--${cond.tone}` : "",
              bar !== undefined ? "canvas-spreadsheet__cell--bar" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            data-cell={address}
            data-frozen={frozenLeft === undefined ? undefined : "true"}
            data-tone={cond?.tone}
            onClick={(event) => handlers.onCellClick(event.shiftKey, rowIdx, colIdx)}
            onDoubleClick={() => handlers.onBeginEdit(rowIdx, colIdx)}
            onKeyDown={(event) => handlers.onGridKeyDown(event, rowIdx, colIdx)}
            onPointerDown={(event) => handlers.onCellPointerDown(event, rowIdx, colIdx)}
            onPointerEnter={() => handlers.onCellPointerEnter(rowIdx, colIdx)}
            role="gridcell"
            style={frozenLeft === undefined ? undefined : { left: `${String(frozenLeft)}px` }}
            tabIndex={isActive ? 0 : -1}
            title={invalid ? message : undefined}
          >
            {editing ? (
              col.validation?.kind === "list" ? (
                <ListCellEditor
                  address={address}
                  onCancel={handlers.onCancelEdit}
                  onChoose={(value) => handlers.onCommitEdit(rowIdx, colIdx, value)}
                  value={editingValue}
                  values={col.validation.values}
                />
              ) : (
                <OctantInput
                  aria-label={`Edit cell ${address}`}
                  autoFocus
                  className="canvas-spreadsheet__cell-input"
                  onBlur={() => handlers.onCommitEdit(rowIdx, colIdx, editingValue)}
                  onChange={(event) => handlers.onDraftChange(event.target.value)}
                  value={editingValue}
                />
              )
            ) : (
              <>
                {bar === undefined ? (
                  <span className="canvas-spreadsheet__value">
                    {formatSpreadsheetCell(display, col, cellFormat)}
                  </span>
                ) : (
                  // The bar has its own track beside the value, which no
                  // part of the bar ever covers.
                  <span className="canvas-spreadsheet__barred" style={props.barStyles[colIdx]}>
                    <span aria-hidden="true" className="canvas-spreadsheet__bar">
                      <span
                        className="canvas-spreadsheet__bar-fill"
                        data-negative={bar.negative ? "true" : undefined}
                        style={{
                          background: bar.negative
                            ? SPREADSHEET_NEGATIVE_BAR_FILL
                            : SPREADSHEET_BAR_FILL,
                          left: `${String(bar.start * 100)}%`,
                          width: `${String((bar.end - bar.start) * 100)}%`,
                        }}
                      />
                    </span>
                    <span className="canvas-spreadsheet__value">
                      {formatSpreadsheetCell(display, col, cellFormat)}
                    </span>
                  </span>
                )}
                {cond?.badge === undefined ? null : (
                  <span className="canvas-spreadsheet__badge">{cond.badge}</span>
                )}
                {invalid ? <span className="visually-hidden">{message}</span> : null}
                {marks.handleCol === colIdx && props.editable ? (
                  <span
                    aria-hidden="true"
                    className="canvas-spreadsheet__fill-handle"
                    data-testid="canvas-spreadsheet-fill-handle"
                    onPointerDown={handlers.onFillPointerDown}
                  />
                ) : null}
              </>
            )}
          </td>
        );
      })}
    </tr>
  );
});

/**
 * A cell in a column that keeps a list offers the list as a menu. A value
 * already outside the list stays until a listed one is chosen, so nothing an
 * import brought is lost by opening the cell.
 */
function ListCellEditor(props: {
  readonly address: string;
  readonly value: string;
  readonly values: ReadonlyArray<string>;
  readonly onChoose: (value: string) => void;
  readonly onCancel: () => void;
}) {
  const holderRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    holderRef.current?.querySelector<HTMLElement>("button, [role='combobox']")?.focus();
  }, []);
  return (
    <span
      className="canvas-spreadsheet__list-editor"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          props.onCancel();
        }
      }}
      ref={holderRef}
    >
      <OctantSelectField
        aria-label={`Choose a value for cell ${props.address}`}
        onValueChange={props.onChoose}
        options={props.values.map((value) => ({ id: value, label: value }))}
        placeholder={props.value === "" ? "Choose" : props.value}
        {...(props.values.includes(props.value) ? { value: props.value } : {})}
        variant="bare"
      />
    </span>
  );
}

const SPREADSHEET_VIRTUALIZE_THRESHOLD = 50;
const SPREADSHEET_ROW_ESTIMATE_PX = 32;
// Blocks returned by `evaluateCanvasSpreadsheet` inside `commitBlock` are
// already evaluated; skip redundant formula re-evaluation when the parent
// echoes that same reference back as `props.block`.
const evaluatedSpreadsheetBlocks = new WeakSet<CanvasSpreadsheetBlock>();

type DragState =
  | { readonly kind: "none" }
  | { readonly kind: "select" }
  | { readonly kind: "fill"; readonly target: SpreadsheetCellPosition | undefined };

/**
 * Where a fill reaches from the selection to the cell the handle was dragged
 * to: down when the drag went further below the selection than past its right
 * edge, across otherwise, and nowhere when it stayed inside.
 */
function fillTarget(
  selection: SpreadsheetCellRange,
  to: SpreadsheetCellPosition | undefined,
): SpreadsheetCellRange | undefined {
  if (to === undefined) return undefined;
  const down = to.row - selection.bottom;
  const across = to.col - selection.right;
  if (down <= 0 && across <= 0) return undefined;
  return down >= across ? { ...selection, bottom: to.row } : { ...selection, right: to.col };
}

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
  const [anchor, setAnchor] = useState<SpreadsheetCellPosition>({ row: 0, col: 0 });
  const [focus, setFocus] = useState<SpreadsheetCellPosition>({ row: 0, col: 0 });
  const [editingCell, setEditingCell] = useState<boolean>(false);
  const [formulaDraft, setFormulaDraft] = useState<string | undefined>(undefined);
  const [renamingSheet, setRenamingSheet] = useState<boolean>(false);
  const [sheetNameDraft, setSheetNameDraft] = useState<string>("");
  const [drag, setDrag] = useState<DragState>({ kind: "none" });
  const [widthDraft, setWidthDraft] = useState<{ readonly col: number; readonly width: number }>();
  const [refusal, setRefusal] = useState<string>();
  const [sheetRef, sheetSize] = useSize();
  // Where the caret stands in the formula bar, which completion is chosen,
  // and the text the person closed the completions on, so Escape keeps them
  // closed until the formula changes.
  const [formulaCaret, setFormulaCaret] = useState(0);
  const [completionIndex, setCompletionIndex] = useState(0);
  const [completionClosedOn, setCompletionClosedOn] = useState<string>();
  const formulaInputRef = useRef<HTMLInputElement>(null);
  const completionListId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  // Sorting and filtering are the grid's view, never stored: the rows it
  // shows are read from the stored ones, and while a view is on the sheet
  // reads and copies but is not edited, so a fill, a paste, or a formula's
  // references never move by rows the view hides.
  const [view, setView] = useState<SpreadsheetView>({});
  const [nameDraft, setNameDraft] = useState<string>();
  const storedSheet =
    evaluated.sheets.find((sheet) => String(sheet.sheetId) === activeSheetId) ??
    evaluated.sheets[0];
  const viewRows = useMemo(
    () => (storedSheet === undefined ? undefined : spreadsheetViewRows(storedSheet, view)),
    [storedSheet, view],
  );
  const activeSheet = useMemo(
    () =>
      storedSheet === undefined || viewRows === undefined
        ? storedSheet
        : { ...storedSheet, rows: viewRows.flatMap((index) => storedSheet.rows[index] ?? []) },
    [storedSheet, viewRows],
  );

  const editable = editRuntime !== undefined && viewRows === undefined;
  // A still sheet (a slide, a thumbnail) draws its rows as stored, with no
  // filter, sort, or name box to work.
  const still = useCanvasStill();
  const rowCount = activeSheet?.rows.length ?? 0;
  const colCount = activeSheet?.columns.length ?? 0;
  const clampRow = (row: number) => Math.max(0, Math.min(row, Math.max(0, rowCount - 1)));
  const clampCol = (col: number) => Math.max(0, Math.min(col, Math.max(0, colCount - 1)));
  const clampedRow = clampRow(focus.row);
  const clampedCol = clampCol(focus.col);
  const selection = spreadsheetRangeBetween(
    { row: clampRow(anchor.row), col: clampCol(anchor.col) },
    { row: clampedRow, col: clampedCol },
  );
  const activeCell = activeSheet?.rows[clampedRow]?.cells[clampedCol];
  const selectionAddress = spreadsheetRangeAddress(selection);
  const formulaBarValue = formulaDraft ?? rawCellEditorValue(activeCell);
  const activeFormula =
    activeCell !== undefined && activeCell !== null && isFormulaCell(activeCell)
      ? activeCell.formula
      : undefined;
  // The bar outlines the cells the formula it shows reads, completes the
  // function name being typed, and names the arguments of the call the caret
  // is in.
  const sheetNames = useMemo(
    () =>
      new Map(
        (block.names ?? [])
          .filter((entry) => entry.sheetId === String(storedSheet?.sheetId ?? ""))
          .map((entry) => [entry.name.toLowerCase(), entry.range]),
      ),
    [block.names, storedSheet],
  );
  // A view moves rows away from the addresses a formula reads, so it outlines
  // nothing while one is on.
  const formulaReads = useMemo(
    () => (viewRows === undefined ? spreadsheetFormulaReads(formulaBarValue, sheetNames) : []),
    [formulaBarValue, sheetNames, viewRows],
  );
  const completion =
    formulaDraft === undefined || formulaDraft === completionClosedOn
      ? undefined
      : spreadsheetFormulaCompletion(formulaDraft, formulaCaret);
  const activeCompletion =
    completion === undefined
      ? undefined
      : completion.names[Math.min(completionIndex, completion.names.length - 1)];
  const callName =
    formulaDraft === undefined || completion !== undefined
      ? undefined
      : spreadsheetFormulaCallAt(formulaDraft, formulaCaret);
  const callArguments = callName === undefined ? undefined : spreadsheetFunctionArguments(callName);
  const frozenRows = Math.min(activeSheet?.frozenRows ?? 0, rowCount);
  const frozenColumns = Math.min(activeSheet?.frozenColumns ?? 0, colCount);
  const filling = drag.kind === "fill" ? fillTarget(selection, drag.target) : undefined;

  const room = editRuntime === undefined ? undefined : sheetSize?.width;
  const widths = useMemo(
    () =>
      grownColumnWidths(activeSheet?.columns ?? [], room).map((width, col) =>
        widthDraft?.col === col ? widthDraft.width : width,
      ),
    [activeSheet, room, widthDraft],
  );
  const frozenOffsets = useMemo(() => {
    const offsets: number[] = [];
    let left = ROW_HEADER_PX;
    for (let col = 0; col < frozenColumns; col += 1) {
      offsets.push(left);
      left += widths[col] ?? DEFAULT_COLUMN_PX;
    }
    return offsets;
  }, [frozenColumns, widths]);
  const dataBars = useMemo(
    () =>
      storedSheet === undefined
        ? new Map<string, SpreadsheetDataBar>()
        : spreadsheetDataBars(storedSheet),
    [storedSheet],
  );
  const barStyles = useMemo(
    () => (storedSheet === undefined ? [] : spreadsheetBarStyles(storedSheet, dataBars)),
    [dataBars, storedSheet],
  );
  const totals = useMemo(
    () => (activeSheet === undefined ? undefined : spreadsheetSheetTotals(activeSheet)),
    [activeSheet],
  );

  const scrollingRows = Math.max(0, rowCount - frozenRows);
  const virtualizeRows = scrollingRows > SPREADSHEET_VIRTUALIZE_THRESHOLD;
  const rowVirtualizer = useVirtualizer({
    count: virtualizeRows ? scrollingRows : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => SPREADSHEET_ROW_ESTIMATE_PX,
    overscan: 10,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      const activeIndex = clampedRow - frozenRows;
      if (activeIndex >= 0 && activeIndex < scrollingRows && !indices.includes(activeIndex)) {
        return [...indices, activeIndex].sort((a, b) => a - b);
      }
      return indices;
    },
  });

  const focusCell = (rowIdx: number, colIdx: number) => {
    const address = `${indexToColumnLetters(colIdx)}${String(rowIdx + 1)}`;
    tableRef.current?.querySelector<HTMLTableCellElement>(`td[data-cell="${address}"]`)?.focus();
  };

  const moveTo = (rowIdx: number, colIdx: number, extend: boolean) => {
    const target = { row: clampRow(rowIdx), col: clampCol(colIdx) };
    if (!extend) setAnchor(target);
    setFocus(target);
    setFormulaDraft(undefined);
    if (virtualizeRows && target.row >= frozenRows) {
      rowVirtualizer.scrollToIndex(target.row - frozenRows, { align: "auto" });
      requestAnimationFrame(() => focusCell(target.row, target.col));
    } else {
      focusCell(target.row, target.col);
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

  const clearSelection = () => {
    updateActiveSheet((sheet) => clearSpreadsheetRange(sheet, selection));
    setFormulaDraft(undefined);
  };

  const fillSelection = (direction: "down" | "right") => {
    if (direction === "down" && selection.bottom > selection.top) {
      updateActiveSheet((sheet) =>
        fillSpreadsheetRange(sheet, { ...selection, bottom: selection.top }, selection),
      );
    } else if (direction === "right" && selection.right > selection.left) {
      updateActiveSheet((sheet) =>
        fillSpreadsheetRange(sheet, { ...selection, right: selection.left }, selection),
      );
    }
  };

  const commitWidth = (col: number, width: number) => {
    setWidthDraft(undefined);
    updateActiveSheet(
      (sheet) => {
        const [first, ...rest] = sheet.columns.map((column, index) =>
          index === col ? { ...column, widthPx: clampWidth(width) } : column,
        );
        return first === undefined ? sheet : { ...sheet, columns: [first, ...rest] };
      },
      `width:${String(block.blockId)}:${String(activeSheet?.sheetId ?? "")}:${String(col)}`,
    );
  };

  // The grid's handlers read the latest state through a ref, so the memoised
  // rows keep one set of callbacks for the life of the grid.
  const latest = useRef({
    editable,
    editingCell,
    formulaBarValue,
    selection,
    drag,
    filling,
    commitCellValue,
    moveTo,
    clearSelection,
    fillSelection,
  });
  latest.current = {
    editable,
    editingCell,
    formulaBarValue,
    selection,
    drag,
    filling,
    commitCellValue,
    moveTo,
    clearSelection,
    fillSelection,
  };
  const activeSheetRef = useRef(activeSheet);
  activeSheetRef.current = activeSheet;

  const updateActiveSheetRef = useRef(updateActiveSheet);
  updateActiveSheetRef.current = updateActiveSheet;

  // A drag ends wherever the pointer is let go, inside the grid or not.
  useEffect(() => {
    if (drag.kind === "none") return;
    const finish = () => {
      const state = latest.current;
      if (state.drag.kind === "fill" && state.filling !== undefined) {
        const target = state.filling;
        updateActiveSheetRef.current((sheet) =>
          fillSpreadsheetRange(sheet, state.selection, target),
        );
        setAnchor({ row: target.top, col: target.left });
        setFocus({ row: target.bottom, col: target.right });
      }
      setDrag({ kind: "none" });
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [drag.kind]);

  const handlers = useMemo<RowHandlers>(
    () => ({
      onCellPointerDown: (event, row, col) => {
        if (event.button !== 0 || latest.current.editingCell) return;
        const target = { row, col };
        if (!event.shiftKey) setAnchor(target);
        setFocus(target);
        setFormulaDraft(undefined);
        setDrag({ kind: "select" });
      },
      onCellPointerEnter: (row, col) => {
        const state = latest.current;
        if (state.drag.kind === "select") {
          setFocus({ row, col });
        } else if (state.drag.kind === "fill") {
          setDrag({ kind: "fill", target: { row, col } });
        }
      },
      onCellClick: (shift, row, col) => {
        if (latest.current.editingCell) return;
        const target = { row, col };
        if (!shift) setAnchor(target);
        setFocus(target);
        setFormulaDraft(undefined);
      },
      onFillPointerDown: (event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        setDrag({ kind: "fill", target: undefined });
      },
      onBeginEdit: (row, col) => {
        if (!latest.current.editable) return;
        const target = { row, col };
        setAnchor(target);
        setFocus(target);
        setFormulaDraft(rawCellEditorValue(activeSheetRef.current?.rows[row]?.cells[col]));
        setEditingCell(true);
      },
      onGridKeyDown: (event, row, col) => {
        const sheet = activeSheetRef.current;
        if (sheet === undefined) return;
        const state = latest.current;
        if (state.editingCell) {
          if (event.key === "Escape") {
            event.preventDefault();
            setFormulaDraft(undefined);
            setEditingCell(false);
            requestAnimationFrame(() => state.moveTo(row, col, false));
          } else if (event.key === "Enter") {
            event.preventDefault();
            state.commitCellValue(row, col, state.formulaBarValue);
            state.moveTo(row + 1, col, false);
          } else if (event.key === "Tab") {
            // Tab ends the edit as Enter does, one cell across, so a row is
            // typed without leaving the grid.
            event.preventDefault();
            state.commitCellValue(row, col, state.formulaBarValue);
            state.moveTo(row, col + (event.shiftKey ? -1 : 1), false);
          }
          return;
        }
        const command = event.metaKey || event.ctrlKey;
        const key = event.key;
        if (
          key === "ArrowDown" ||
          key === "ArrowUp" ||
          key === "ArrowLeft" ||
          key === "ArrowRight"
        ) {
          event.preventDefault();
          const rowStep = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
          const colStep = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
          state.moveTo(row + rowStep, col + colStep, event.shiftKey);
        } else if (key === "Tab") {
          event.preventDefault();
          state.moveTo(row, col + (event.shiftKey ? -1 : 1), false);
        } else if (command && (key === "a" || key === "A")) {
          event.preventDefault();
          setAnchor({ row: 0, col: 0 });
          setFocus({
            row: Math.max(0, sheet.rows.length - 1),
            col: Math.max(0, sheet.columns.length - 1),
          });
        } else if (command && (key === "d" || key === "D") && state.editable) {
          event.preventDefault();
          state.fillSelection("down");
        } else if (command && (key === "r" || key === "R") && state.editable) {
          event.preventDefault();
          state.fillSelection("right");
        } else if (key === "Enter" && state.editable) {
          event.preventDefault();
          setFormulaDraft(rawCellEditorValue(sheet.rows[row]?.cells[col]));
          setEditingCell(true);
        } else if ((key === "Backspace" || key === "Delete") && state.editable) {
          event.preventDefault();
          state.clearSelection();
        } else if (
          state.editable &&
          key.length === 1 &&
          !command &&
          !event.altKey &&
          sheet.columns[col]?.validation?.kind !== "list"
        ) {
          // Typing into a cell replaces what it holds, as in any spreadsheet.
          event.preventDefault();
          setAnchor({ row, col });
          setFocus({ row, col });
          setFormulaDraft(key);
          setEditingCell(true);
        }
      },
      onDraftChange: (value) => setFormulaDraft(value),
      onCommitEdit: (row, col, value) => latest.current.commitCellValue(row, col, value),
      onCancelEdit: () => {
        setFormulaDraft(undefined);
        setEditingCell(false);
      },
    }),
    [],
  );

  const resizeStart = useRef<{ readonly x: number; readonly width: number } | undefined>(undefined);

  if (activeSheet === undefined || storedSheet === undefined) return null;

  const marksFor = (rowIdx: number): RowMarks => {
    const inSelection = rowIdx >= selection.top && rowIdx <= selection.bottom;
    const inFill = filling !== undefined && rowIdx >= filling.top && rowIdx <= filling.bottom;
    const reads = formulaReads
      .filter((range) => rowIdx >= range.top && rowIdx <= range.bottom)
      .map((range) => ({ left: range.left, right: range.right }));
    if (!inSelection && !inFill && rowIdx !== clampedRow && reads.length === 0) return NO_MARKS;
    return {
      selected: inSelection ? { left: selection.left, right: selection.right } : undefined,
      activeCol: rowIdx === clampedRow ? clampedCol : undefined,
      filling: inFill ? { left: filling.left, right: filling.right } : undefined,
      handleCol: rowIdx === selection.bottom && drag.kind === "none" ? selection.right : undefined,
      reads,
    };
  };

  const renderRow = (rowIdx: number) => {
    const row = activeSheet.rows[rowIdx];
    if (row === undefined) return null;
    return (
      <SpreadsheetRowView
        banded={activeSheet.banded === true}
        barStyles={barStyles}
        columns={activeSheet.columns}
        cellFormats={activeSheet.cellFormats}
        conditionalFormats={activeSheet.conditionalFormats}
        dataBars={dataBars}
        editable={editable}
        editingValue={rowIdx === clampedRow && editingCell ? formulaBarValue : undefined}
        frozenOffsets={frozenOffsets}
        handlers={handlers}
        key={row.id}
        marks={marksFor(rowIdx)}
        row={row}
        rowIdx={rowIdx}
        storedRow={viewRows?.[rowIdx] ?? rowIdx}
      />
    );
  };

  const handleCopy = (event: ClipboardEvent<HTMLTableElement>) => {
    if (editingCell) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", spreadsheetRangeText(activeSheet, selection));
  };

  const handleCut = (event: ClipboardEvent<HTMLTableElement>) => {
    if (editingCell) return;
    handleCopy(event);
    if (editable) clearSelection();
  };

  const handlePaste = (event: ClipboardEvent<HTMLTableElement>) => {
    if (!editable || editingCell) return;
    const text = event.clipboardData.getData("text/plain");
    const pastedRows = text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((line, idx, all) => line.length > 0 || idx < all.length - 1)
      .map((line) => line.split("\t"));
    if (pastedRows.length === 0) return;
    const single = pastedRows.length === 1 && pastedRows[0]?.length === 1;
    const multiCell = selection.bottom > selection.top || selection.right > selection.left;
    if (single && !multiCell) return; // one value into one cell: the cell's own paste
    event.preventDefault();
    if (single) {
      // One value fills every selected cell; a formula moves with each copy.
      const value = parseUserCellInput(pastedRows[0]?.[0] ?? "");
      updateActiveSheet((sheet) => ({
        ...sheet,
        rows: sheet.rows.map((row, rowIdx) => {
          if (rowIdx < selection.top || rowIdx > selection.bottom) return row;
          const cells = [...row.cells];
          for (let col = selection.left; col <= selection.right; col += 1) {
            cells[col] = isFormulaCell(value)
              ? {
                  formula: fillSpreadsheetFormula(
                    value.formula,
                    rowIdx - selection.top,
                    col - selection.left,
                  ),
                }
              : value;
          }
          return { ...row, cells };
        }),
      }));
      setFormulaDraft(undefined);
      return;
    }
    updateActiveSheet((sheet) => {
      const nextRows: CanvasSpreadsheetRow[] = sheet.rows.map((r) => ({
        ...r,
        cells: [...r.cells],
      }));
      pastedRows.forEach((vals, rOff) => {
        const targetRow = selection.top + rOff;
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
          const targetCol = selection.left + cOff;
          if (targetCol < sheet.columns.length) {
            cells[targetCol] = parseUserCellInput(val);
          }
        });
        nextRows[targetRow] = { ...row, cells };
      });
      return { ...sheet, rows: nextRows };
    });
    const widest = Math.max(...pastedRows.map((vals) => vals.length));
    setAnchor({ row: selection.top, col: selection.left });
    setFocus({
      row: Math.min(selection.top + pastedRows.length - 1, CANVAS_MAX_SPREADSHEET_ROWS - 1),
      col: Math.min(selection.left + widest - 1, activeSheet.columns.length - 1),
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
    const next = { row: Math.max(0, clampedRow - 1), col: clampedCol };
    setAnchor(next);
    setFocus(next);
  };

  const takeCompletion = (name: string) => {
    if (completion === undefined || formulaDraft === undefined) return;
    const taken = applySpreadsheetFormulaCompletion(formulaDraft, completion, name);
    setFormulaDraft(taken.text);
    setFormulaCaret(taken.caret);
    setCompletionIndex(0);
    requestAnimationFrame(() => {
      formulaInputRef.current?.setSelectionRange(taken.caret, taken.caret);
    });
  };

  // Chart this adds a chart bound to the selected range after the sheet, so
  // it redraws as the sheet changes; a range it cannot draw says why.
  const addBlockAfter = editRuntime?.onAddBlockAfter;
  const handleChartSelection = () => {
    if (addBlockAfter === undefined) return;
    const made = spreadsheetSelectionChart({
      block,
      sheet: activeSheet,
      range: selection,
      chartBlockId: `chart-${globalThis.crypto.randomUUID()}`,
    });
    if (made.kind === "refused") {
      setRefusal(made.reason);
      return;
    }
    setRefusal(undefined);
    addBlockAfter(String(block.blockId), made.chart);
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
    setAnchor({ row: 0, col: 0 });
    setFocus({ row: 0, col: 0 });
  };

  const handleDeleteSheet = () => {
    if (!editable || block.sheets.length <= 1) return;
    const remaining = block.sheets.filter((s) => String(s.sheetId) !== String(activeSheet.sheetId));
    const first = remaining[0];
    if (first === undefined) return;
    // A name on the sheet goes with it, so no name points at a sheet the
    // block no longer holds.
    commitBlock(
      withSpreadsheetNames(
        { ...block, sheets: [first, ...remaining.slice(1)] },
        spreadsheetNamesWithoutSheet(block.names, String(activeSheet.sheetId)),
      ),
    );
    setActiveSheetId(String(first.sheetId));
    setAnchor({ row: 0, col: 0 });
    setFocus({ row: 0, col: 0 });
  };

  const resizeHandle = (col: number, column: CanvasSpreadsheetColumn) => {
    const width = widths[col] ?? columnWidth(column);
    const letter = indexToColumnLetters(col);
    return (
      <span
        aria-label={`Resize column ${letter}`}
        aria-orientation="vertical"
        aria-valuemax={MAX_COLUMN_PX}
        aria-valuemin={MIN_COLUMN_PX}
        aria-valuenow={width}
        className="canvas-spreadsheet__resize"
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const step = (event.shiftKey ? 4 : 1) * RESIZE_STEP_PX;
          commitWidth(col, width + (event.key === "ArrowRight" ? step : -step));
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          resizeStart.current = { x: event.clientX, width };
          setWidthDraft({ col, width });
        }}
        onPointerMove={(event) => {
          const start = resizeStart.current;
          if (start === undefined) return;
          setWidthDraft({ col, width: clampWidth(start.width + event.clientX - start.x) });
        }}
        onPointerUp={(event) => {
          const start = resizeStart.current;
          if (start === undefined) return;
          resizeStart.current = undefined;
          commitWidth(col, start.width + event.clientX - start.x);
        }}
        role="separator"
        tabIndex={0}
      />
    );
  };

  const totalsLabel = totals === undefined ? undefined : spreadsheetTotalsLabel(activeSheet);

  const sortedBy =
    view.sort === undefined
      ? undefined
      : storedSheet.columns.find((column) => String(column.id) === view.sort?.columnId);
  // A view says what it changed: a filter how many rows it shows, a sort
  // alone only the order, since every row is still there.
  const sortReading =
    sortedBy === undefined || view.sort === undefined
      ? undefined
      : `sorted by ${sortedBy.label}, ${view.sort.direction}`;
  const filtered = (view.query ?? "").trim() !== "";
  const viewReading =
    viewRows === undefined
      ? ""
      : filtered || sortReading === undefined
        ? `Showing ${String(viewRows.length)} of ${String(storedSheet.rows.length)} rows${
            sortReading === undefined ? "" : `, ${sortReading}`
          }.`
        : `Rows ${sortReading}.`;
  const toggleSort = (columnId: string) => {
    setView((current) => ({
      ...current,
      sort:
        current.sort?.columnId === columnId
          ? {
              columnId,
              direction: current.sort.direction === "ascending" ? "descending" : "ascending",
            }
          : { columnId, direction: "ascending" },
    }));
  };

  // The box beside the formula bar names the selection: it shows the range's
  // name when one names exactly these cells, and its address otherwise.
  // Typing a name or an address there and pressing Enter goes to it; a new
  // name names the selected cells.
  const sheetId = String(storedSheet.sheetId);
  const selectionName =
    viewRows === undefined
      ? block.names?.find((entry) => entry.sheetId === sheetId && entry.range === selectionAddress)
          ?.name
      : undefined;
  const shownAddress =
    viewRows === undefined
      ? selectionAddress
      : `${indexToColumnLetters(clampedCol)}${String((viewRows[clampedRow] ?? clampedRow) + 1)}`;
  const goToOrName = (text: string) => {
    const typed = text.trim();
    setNameDraft(undefined);
    if (typed === "" || typed === (selectionName ?? shownAddress)) return;
    const named = block.names?.find((entry) => entry.name.toLowerCase() === typed.toLowerCase());
    const target =
      named === undefined
        ? { sheetId, range: parseRangeRef(typed) }
        : { sheetId: named.sheetId, range: parseRangeRef(named.range) };
    if (target.range !== undefined && target.range.sheetName === undefined) {
      if (target.sheetId !== sheetId) {
        setActiveSheetId(target.sheetId);
        setView({});
      } else if (viewRows !== undefined) {
        setView({});
      }
      setAnchor({ row: target.range.startRow, col: target.range.startCol });
      setFocus({ row: target.range.endRow, col: target.range.endCol });
      setRefusal(undefined);
      return;
    }
    if (!editable) {
      setRefusal("No range has that name.");
      return;
    }
    if (!canvasSpreadsheetNameIsValid(typed)) {
      setRefusal(
        "A name starts with a letter, holds letters, digits, or underscores, and does not read as a cell such as Q4.",
      );
      return;
    }
    if ((block.names?.length ?? 0) >= CANVAS_MAX_SPREADSHEET_NAMES) {
      setRefusal(`A spreadsheet names at most ${String(CANVAS_MAX_SPREADSHEET_NAMES)} ranges.`);
      return;
    }
    setRefusal(undefined);
    commitBlock(
      withSpreadsheetNames(block, [
        ...(block.names ?? []),
        { name: typed, sheetId: storedSheet.sheetId, range: selectionAddress },
      ]),
    );
  };
  const removeName = (name: string) => {
    commitBlock(
      withSpreadsheetNames(
        block,
        block.names?.filter((entry) => entry.name !== name),
      ),
    );
  };

  // Summarize groups the sheet's rows by the selection's first column and
  // totals or counts the columns after it, in a summary drawn under the sheet.
  const handleSummarizeSelection = () => {
    const made = spreadsheetSelectionSummary({
      sheet: activeSheet,
      range: selection,
      summaryId: `summary-${globalThis.crypto.randomUUID()}`,
    });
    if (made.kind === "refused") {
      setRefusal(made.reason);
      return;
    }
    setRefusal(undefined);
    updateActiveSheet((sheet) => ({
      ...sheet,
      summaries: [...(sheet.summaries ?? []), made.summary],
    }));
  };
  // Format sets how the selected cells read over their column's format, or
  // gives them back their column's.
  const handleFormatSelection = (choice: SpreadsheetCellFormatChoice | undefined) => {
    const made = withSpreadsheetCellFormat(activeSheet, selection, choice);
    if (made.kind === "refused") {
      setRefusal(made.reason);
      return;
    }
    setRefusal(undefined);
    updateActiveSheet((sheet) => {
      const next = withSpreadsheetCellFormat(sheet, selection, choice);
      return next.kind === "sheet" ? next.sheet : sheet;
    });
  };
  const removeSummary = (summaryId: string) => {
    updateActiveSheet((sheet) => {
      const { summaries: _summaries, ...rest } = sheet;
      const kept = (sheet.summaries ?? []).filter(
        (summary) => String(summary.summaryId) !== summaryId,
      );
      return kept.length === 0 ? rest : { ...rest, summaries: kept };
    });
  };

  const narrow = sheetSize !== undefined && sheetSize.width < NARROW_SHEET;
  const fewActions = sheetSize !== undefined && sheetSize.width < ONE_ROW_OF_ACTIONS;
  const virtualItems = virtualizeRows ? rowVirtualizer.getVirtualItems() : [];
  const firstItem = virtualItems[0];
  const lastItem = virtualItems[virtualItems.length - 1];
  const colSpan = activeSheet.columns.length + 1;

  return (
    <div
      className="canvas-spreadsheet"
      data-editable={editRuntime === undefined ? undefined : "true"}
      data-narrow={narrow ? "true" : undefined}
      data-testid="canvas-spreadsheet-block"
      ref={sheetRef}
    >
      <div className="canvas-spreadsheet__header">
        <strong className="canvas-spreadsheet__title">{evaluated.title}</strong>
        {editable ? (
          <div className="canvas-spreadsheet__actions">
            <div className="canvas-spreadsheet__action-group">
              <OctantButton onClick={handleAddRow} size="sm" type="button" variant="ghost">
                <Plus aria-hidden="true" size={16} />
                Add row
              </OctantButton>
              <OctantButton onClick={handleAddColumn} size="sm" type="button" variant="ghost">
                <Plus aria-hidden="true" size={16} />
                Add column
              </OctantButton>
              {fewActions ? (
                <SpreadsheetMoreMenu
                  canChart={selection.right !== selection.left && activeSheet.rows.length > 0}
                  deleteLabel={
                    rowCount === 0 ? "Delete row" : `Delete row ${String(clampedRow + 1)}`
                  }
                  empty={activeSheet.rows.length === 0}
                  onChart={addBlockAfter === undefined ? undefined : handleChartSelection}
                  onChoose={handleFormatSelection}
                  onDeleteRow={handleDeleteRow}
                  onSummarize={handleSummarizeSelection}
                />
              ) : null}
            </div>
            {fewActions ? null : (
              <div className="canvas-spreadsheet__action-group">
                {addBlockAfter === undefined ? null : (
                  <OctantButton
                    disabled={selection.right === selection.left || activeSheet.rows.length === 0}
                    onClick={handleChartSelection}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Chart this
                  </OctantButton>
                )}
                <OctantButton
                  disabled={activeSheet.rows.length === 0}
                  onClick={handleSummarizeSelection}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Summarize
                </OctantButton>
                <SpreadsheetFormatMenu
                  disabled={activeSheet.rows.length === 0}
                  onChoose={handleFormatSelection}
                />
                <OctantButton
                  className="ml-2"
                  disabled={activeSheet.rows.length === 0}
                  onClick={handleDeleteRow}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {/* The active cell's row and no other, however many are selected.
                    The number keeps the room of the sheet's last row, so the
                    actions stand still as the selection moves. */}
                  {rowCount === 0 ? (
                    "Delete row"
                  ) : (
                    <span>
                      Delete row{" "}
                      <span
                        className="inline-block text-left tabular-nums"
                        style={{ minWidth: `${String(String(rowCount).length)}ch` }}
                      >
                        {clampedRow + 1}
                      </span>
                    </span>
                  )}
                </OctantButton>
              </div>
            )}
          </div>
        ) : null}
      </div>
      {refusal === undefined ? null : (
        <p className="canvas-spreadsheet__chart-refusal" role="status">
          {refusal}
        </p>
      )}
      {viewRows === undefined ? null : (
        <div className="canvas-spreadsheet__view" role="status">
          <span>
            {viewReading}
            {editRuntime === undefined ? "" : " Clear the view to edit the sheet."}
          </span>
          <OctantButton onClick={() => setView({})} size="sm" type="button" variant="ghost">
            Clear view
          </OctantButton>
        </div>
      )}

      <div
        // A sheet to edit has its row of actions in view, and the bar with it: hidden
        // under them, the bar left an empty line over the grid.
        className={
          still || editRuntime !== undefined
            ? "canvas-spreadsheet__formula-bar"
            : "canvas-spreadsheet__formula-bar canvas-block__tools"
        }
        data-in-use={(view.query ?? "") === "" ? undefined : "true"}
        data-testid="canvas-spreadsheet-formula-bar"
      >
        {still ? (
          <span className="canvas-spreadsheet__cell-ref" aria-label="Selected cells">
            {shownAddress}
          </span>
        ) : (
          <OctantInput
            aria-label="Selected cells"
            className="canvas-spreadsheet__name-box"
            onBlur={() => setNameDraft(undefined)}
            onChange={(event) => setNameDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                goToOrName(nameDraft ?? "");
              } else if (event.key === "Escape") {
                setNameDraft(undefined);
              }
            }}
            title={
              editable
                ? "Name the selected cells, or go to a name or an address"
                : "Go to a name or an address"
            }
            value={nameDraft ?? selectionName ?? shownAddress}
          />
        )}
        {selectionName === undefined || !editable || still ? null : (
          <OctantButton
            aria-label={`Remove the name ${selectionName}`}
            onClick={() => removeName(selectionName)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Remove name
          </OctantButton>
        )}
        <OctantListboxInput
          activeDescendantId={
            activeCompletion === undefined ? undefined : `${completionListId}-${activeCompletion}`
          }
          aria-autocomplete="list"
          controlsId={completionListId}
          expanded={completion !== undefined}
          aria-label="Formula bar"
          className="canvas-spreadsheet__formula-input"
          disabled={!editable || activeSheet.rows.length === 0}
          onChange={(event) => {
            setFormulaDraft(event.target.value);
            setFormulaCaret(event.target.selectionStart ?? event.target.value.length);
            setCompletionIndex(0);
          }}
          onSelect={(event) => setFormulaCaret(event.currentTarget.selectionStart ?? 0)}
          onKeyDown={(event) => {
            if (completion !== undefined) {
              const count = completion.names.length;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : count - 1;
                setCompletionIndex((index) => (Math.min(index, count - 1) + step) % count);
                return;
              }
              if (
                (event.key === "Enter" || event.key === "Tab") &&
                activeCompletion !== undefined
              ) {
                event.preventDefault();
                takeCompletion(activeCompletion);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setCompletionClosedOn(formulaDraft);
                return;
              }
            }
            if (event.key === "Enter") {
              event.preventDefault();
              commitCellValue(clampedRow, clampedCol, formulaBarValue);
            } else if (event.key === "Escape") {
              setFormulaDraft(undefined);
            }
          }}
          onBlur={() => {
            if (formulaDraft !== undefined && !editingCell) {
              commitCellValue(clampedRow, clampedCol, formulaDraft);
            }
          }}
          placeholder="Value or =SUM(B1:B4)"
          ref={formulaInputRef}
          value={formulaBarValue}
        />
        {completion === undefined ? null : (
          <OctantListbox
            aria-label="Functions"
            as="ul"
            className="canvas-spreadsheet__completions"
            id={completionListId}
          >
            {completion.names.map((name) => (
              <OctantListboxOption
                as="li"
                className="canvas-spreadsheet__completion"
                id={`${completionListId}-${name}`}
                key={name}
                // The bar keeps focus, so taking a name never commits the draft.
                onMouseDown={(event) => {
                  event.preventDefault();
                  takeCompletion(name);
                }}
                selected={name === activeCompletion}
              >
                <span className="canvas-spreadsheet__completion-name">{name}</span>
                <span className="canvas-spreadsheet__completion-arguments">
                  {spreadsheetFunctionArguments(name)}
                </span>
              </OctantListboxOption>
            ))}
          </OctantListbox>
        )}
        {/* A compact field at the bar's right: filtering is a view, so it sits
            with the other ways of finding cells rather than over the grid. */}
        {still ? null : (
          <OctantInput
            aria-label="Filter rows"
            className="canvas-spreadsheet__filter"
            onChange={(event) => {
              const query = event.target.value;
              setView((current) => ({ ...current, query }));
            }}
            placeholder="Filter rows"
            type="search"
            value={view.query ?? ""}
          />
        )}
      </div>
      {callArguments === undefined ? null : (
        <p className="canvas-spreadsheet__formula-hint" data-testid="canvas-spreadsheet-arguments">
          {callArguments}
        </p>
      )}

      <div className="canvas-spreadsheet__scroll" ref={scrollRef}>
        <table
          aria-colcount={colSpan}
          aria-label={`${evaluated.title} — ${activeSheet.name}`}
          aria-multiselectable="true"
          aria-rowcount={rowCount + 1 + (totals === undefined ? 0 : 1)}
          className="canvas-spreadsheet__grid"
          data-dragging={drag.kind === "none" ? undefined : drag.kind}
          onCopy={handleCopy}
          onCut={handleCut}
          onPaste={handlePaste}
          ref={tableRef}
          role="grid"
        >
          <colgroup>
            <col className="canvas-spreadsheet__row-number-col" />
            {activeSheet.columns.map((column, col) => (
              <col
                key={column.id}
                style={{ width: `${String(widths[col] ?? DEFAULT_COLUMN_PX)}px` }}
              />
            ))}
          </colgroup>
          <thead>
            <tr aria-rowindex={1} className="canvas-spreadsheet__head-row">
              <th className="canvas-spreadsheet__corner" scope="col">
                <span className="visually-hidden">Row number</span>
              </th>
              {activeSheet.columns.map((column, col) => {
                const frozenLeft = frozenOffsets[col];
                const sorted = view.sort?.columnId === String(column.id);
                return (
                  <th
                    aria-colindex={col + 2}
                    className={
                      isSpreadsheetNumericColumn(column)
                        ? "canvas-spreadsheet__column canvas-spreadsheet__column--number"
                        : "canvas-spreadsheet__column"
                    }
                    data-frozen={frozenLeft === undefined ? undefined : "true"}
                    key={column.id}
                    scope="col"
                    style={
                      frozenLeft === undefined ? undefined : { left: `${String(frozenLeft)}px` }
                    }
                    {...(sorted ? { "aria-sort": view.sort?.direction } : {})}
                  >
                    {/* A column still named by its letter says it once. */}
                    {column.label === indexToColumnLetters(col) ? null : (
                      <span className="canvas-spreadsheet__column-letter">
                        {indexToColumnLetters(col)}
                      </span>
                    )}
                    {still ? (
                      <span className="canvas-spreadsheet__column-label">{column.label}</span>
                    ) : (
                      <OctantButton
                        className="canvas-spreadsheet__column-label canvas-spreadsheet__sort"
                        onClick={() => toggleSort(String(column.id))}
                        type="button"
                        variant="bare"
                      >
                        {column.label}
                        {sorted ? (
                          <span aria-hidden="true" className="canvas-spreadsheet__sortmark">
                            {view.sort?.direction === "descending" ? "↓" : "↑"}
                          </span>
                        ) : null}
                      </OctantButton>
                    )}
                    {editable ? resizeHandle(col, column) : null}
                  </th>
                );
              })}
            </tr>
            {Array.from({ length: frozenRows }, (_, rowIdx) => renderRow(rowIdx))}
          </thead>
          <tbody>
            {virtualizeRows && firstItem !== undefined && lastItem !== undefined ? (
              <>
                {firstItem.start > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={colSpan}
                      style={{ height: `${String(firstItem.start)}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                ) : null}
                {virtualItems.map((item) => renderRow(item.index + frozenRows))}
                {rowVirtualizer.getTotalSize() - lastItem.end > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={colSpan}
                      style={{
                        height: `${String(rowVirtualizer.getTotalSize() - lastItem.end)}px`,
                        padding: 0,
                        border: 0,
                      }}
                    />
                  </tr>
                ) : null}
              </>
            ) : (
              Array.from({ length: scrollingRows }, (_, index) => renderRow(index + frozenRows))
            )}
          </tbody>
          {totals === undefined ? null : (
            <tfoot>
              <tr aria-rowindex={rowCount + 2} className="canvas-spreadsheet__totals">
                <th className="canvas-spreadsheet__row-number" scope="row">
                  <span className="visually-hidden">Totals</span>
                </th>
                {activeSheet.columns.map((column, col) => {
                  const total = totals[col];
                  const frozenLeft = frozenOffsets[col];
                  return (
                    <td
                      aria-colindex={col + 2}
                      className={
                        isSpreadsheetNumericColumn(column)
                          ? "canvas-spreadsheet__total canvas-spreadsheet__cell--number"
                          : "canvas-spreadsheet__total"
                      }
                      data-frozen={frozenLeft === undefined ? undefined : "true"}
                      key={column.id}
                      role="gridcell"
                      style={
                        frozenLeft === undefined ? undefined : { left: `${String(frozenLeft)}px` }
                      }
                      title={
                        column.total === undefined
                          ? undefined
                          : `${spreadsheetTotalLabel(column.total)} of ${column.label}`
                      }
                    >
                      {column.total !== undefined
                        ? total === undefined
                          ? "—"
                          : formatSpreadsheetCell(total, column)
                        : totalsLabel?.col === col
                          ? totalsLabel.text
                          : ""}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Under the grid, so the cells being chosen never move: a range, or a
          formula, offers to ask the agent about it. */}
      {editable &&
      drag.kind === "none" &&
      (selection.bottom > selection.top ||
        selection.right > selection.left ||
        activeFormula !== undefined) ? (
        <SelectionAskBar
          part={{
            kind: "cells",
            blockId: block.blockId,
            sheet: activeSheet.name,
            range: selectionAddress,
            ...(activeFormula === undefined ? {} : { formula: activeFormula }),
          }}
        />
      ) : null}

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
                setAnchor({ row: 0, col: 0 });
                setFocus({ row: 0, col: 0 });
                setFormulaDraft(undefined);
                setEditingCell(false);
                setView({});
                setNameDraft(undefined);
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
              <Plus aria-hidden="true" size={16} />
              Add sheet
            </OctantButton>
            {evaluated.sheets.length > 1 ? (
              <OctantButton onClick={handleDeleteSheet} size="sm" type="button" variant="ghost">
                Delete sheet
              </OctantButton>
            ) : null}
          </>
        ) : null}
      </div>

      {/* A sheet's summaries follow its tabs, which stay with the grid they switch. */}
      <SpreadsheetSummaries
        sheet={storedSheet}
        {...(editRuntime === undefined ? {} : { onRemove: removeSummary })}
      />
    </div>
  );
}
