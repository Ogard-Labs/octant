import type {
  CanvasBlock,
  CanvasDeckBlock,
  CanvasDefinition,
  CanvasSpreadsheetBlock,
  CanvasSpreadsheetCellValue,
} from "@octant/contracts/canvas";
import type { CanvasSuggestionChange } from "@octant/contracts/canvas-suggestion";
import { indexToColumnLetters } from "@octant/domain";
import { canvasBlockLabel } from "./canvasBlockLabel";

/** A run of words the suggestion keeps, takes out, or puts in. */
export interface CanvasSuggestionWordRun {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
}

/** A cell whose value or formula the suggestion changes, by its address in the sheet. */
export interface CanvasSuggestionCellChange {
  readonly sheet: string;
  readonly address: string;
  readonly before: string;
  readonly after: string;
}

export interface CanvasSuggestionSheetComparison {
  /** The changed cells, in reading order, at most `CELLS_SHOWN` of them. */
  readonly cells: ReadonlyArray<CanvasSuggestionCellChange>;
  /** Changed cells beyond those listed. */
  readonly moreCells: number;
  readonly rowsAdded: number;
  readonly rowsRemoved: number;
  readonly columnsAdded: number;
  readonly columnsRemoved: number;
  readonly sheetsAdded: ReadonlyArray<string>;
  readonly sheetsRemoved: ReadonlyArray<string>;
  /** Something besides cells, rows, columns, and sheets changed: names, formats, or tools. */
  readonly otherwise: boolean;
}

export interface CanvasSuggestionSlideChange {
  readonly kind: "added" | "removed" | "changed";
  /** The slide's place, counted from one, in the deck it is in. */
  readonly place: number;
  readonly title: string;
}

/** What one change of a suggestion does, ready for the review to draw. */
export type CanvasSuggestionChangeView =
  | {
      readonly kind: "text";
      readonly change: CanvasSuggestionChange;
      readonly label: string;
      readonly runs: ReadonlyArray<CanvasSuggestionWordRun>;
      /** What else of the block changes, as a sentence names it ("the heading level"). */
      readonly settings: ReadonlyArray<string>;
    }
  | {
      readonly kind: "sheet";
      readonly change: CanvasSuggestionChange;
      readonly label: string;
      readonly sheet: CanvasSuggestionSheetComparison;
    }
  | {
      readonly kind: "deck";
      readonly change: CanvasSuggestionChange;
      readonly label: string;
      readonly slides: ReadonlyArray<CanvasSuggestionSlideChange>;
      /** The deck's title, transition, header, or footer changed too. */
      readonly otherwise: boolean;
    }
  | {
      readonly kind: "block";
      readonly change: CanvasSuggestionChange;
      readonly label: string;
    }
  | {
      readonly kind: "order";
      readonly change: CanvasSuggestionChange;
      readonly label: string;
      readonly before: ReadonlyArray<string>;
      readonly after: ReadonlyArray<string>;
    }
  | {
      readonly kind: "canvas";
      readonly change: CanvasSuggestionChange;
      readonly label: string;
      /** Each field the change touches, as a sentence names it ("the title"). */
      readonly fields: ReadonlyArray<string>;
      readonly title?: { readonly before: string; readonly after: string };
    };

const CELLS_SHOWN = 50;
/** Past this many word pairs a text reads as taken out whole and put in whole. */
const WORD_DIFF_MAX_PAIRS = 250_000;

const CANVAS_FIELDS: ReadonlyArray<{
  readonly key: keyof CanvasDefinition;
  readonly name: string;
}> = [
  { key: "title", name: "the title" },
  { key: "presentation", name: "the presentation" },
  { key: "designSystem", name: "the look" },
  { key: "document", name: "the page setup" },
  { key: "directions", name: "the directions" },
];

/**
 * What a change does, as a sentence: "Changes the title." or "Changes the
 * title, the look and the page setup." With nothing named, it names `whole`.
 */
export function canvasSuggestionChangesSentence(
  names: ReadonlyArray<string>,
  whole: string,
): string {
  const last = names.at(-1);
  const named =
    last === undefined
      ? whole
      : names.length === 1
        ? last
        : `${names.slice(0, -1).join(", ")} and ${last}`;
  return `Changes ${named}.`;
}

/** What a change to the Canvas's own fields does, as a sentence. */
export function canvasSuggestionFieldsSentence(fields: ReadonlyArray<string>): string {
  return canvasSuggestionChangesSentence(fields, "the artifact");
}

/**
 * What a text block's change does besides its words, as a sentence names it,
 * so a change that keeps every word still says what it changes.
 */
function textSettingsChanged(was: CanvasBlock, now: CanvasBlock): ReadonlyArray<string> {
  if (was.kind !== now.kind) return ["the kind of block"];
  if (was.kind === "heading" && now.kind === "heading" && was.level !== now.level) {
    return ["the heading level"];
  }
  if (was.kind === "callout" && now.kind === "callout" && was.tone !== now.tone) {
    return ["the tone"];
  }
  return [];
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const same = (a: unknown, b: unknown): boolean => stableJson(a) === stableJson(b);

/**
 * The words of `before` and `after`, each kept, taken out, or put in, from
 * the longest run of words the two share. Spaces stay with the word before
 * them, so the runs read back as the two texts.
 */
export function canvasSuggestionWordDiff(
  before: string,
  after: string,
): ReadonlyArray<CanvasSuggestionWordRun> {
  const a = before.match(/\S+\s*|\s+/gu) ?? [];
  const b = after.match(/\S+\s*|\s+/gu) ?? [];
  if (a.length * b.length > WORD_DIFF_MAX_PAIRS) {
    return [
      ...(before.length === 0 ? [] : [{ kind: "removed" as const, text: before }]),
      ...(after.length === 0 ? [] : [{ kind: "added" as const, text: after }]),
    ];
  }
  const key = (word: string) => word.trimEnd();
  // lengths[i][j]: the longest shared run of a[i..] and b[j..].
  const lengths: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = lengths[i] as number[];
    const below = lengths[i + 1] as number[];
    for (let j = b.length - 1; j >= 0; j -= 1) {
      row[j] =
        key(a[i] as string) === key(b[j] as string)
          ? (below[j + 1] as number) + 1
          : Math.max(below[j] as number, row[j + 1] as number);
    }
  }
  const runs: CanvasSuggestionWordRun[] = [];
  const push = (kind: CanvasSuggestionWordRun["kind"], text: string) => {
    const last = runs.at(-1);
    if (last !== undefined && last.kind === kind) {
      runs[runs.length - 1] = { kind, text: last.text + text };
    } else {
      runs.push({ kind, text });
    }
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const wordA = a[i] as string;
    const wordB = b[j] as string;
    if (key(wordA) === key(wordB)) {
      push("same", wordB);
      i += 1;
      j += 1;
    } else if (
      ((lengths[i + 1] as number[])[j] as number) >= ((lengths[i] as number[])[j + 1] as number)
    ) {
      push("removed", wordA);
      i += 1;
    } else {
      push("added", wordB);
      j += 1;
    }
  }
  for (; i < a.length; i += 1) push("removed", a[i] as string);
  for (; j < b.length; j += 1) push("added", b[j] as string);
  return runs;
}

/** The words a text block shows, as one string, or undefined for a block with none. */
function blockWords(block: CanvasBlock): string | undefined {
  switch (block.kind) {
    case "heading":
    case "rich-text":
      return block.text;
    case "callout":
      return block.title === undefined ? block.text : `${block.title}\n${block.text}`;
    default:
      return undefined;
  }
}

function cellText(value: CanvasSpreadsheetCellValue | undefined): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return value.formula;
  return String(value);
}

/** The cells, rows, columns, and sheets a suggestion changes in a spreadsheet. */
export function canvasSuggestionSheetComparison(
  before: CanvasSpreadsheetBlock,
  after: CanvasSpreadsheetBlock,
): CanvasSuggestionSheetComparison {
  const cells: CanvasSuggestionCellChange[] = [];
  let changedCells = 0;
  let rowsAdded = 0;
  let rowsRemoved = 0;
  let columnsAdded = 0;
  let columnsRemoved = 0;
  let otherwise = !same(before.names, after.names) || before.title !== after.title;
  const beforeSheets = new Map(before.sheets.map((sheet) => [String(sheet.sheetId), sheet]));
  const afterIds = new Set(after.sheets.map((sheet) => String(sheet.sheetId)));
  for (const sheet of after.sheets) {
    const earlier = beforeSheets.get(String(sheet.sheetId));
    if (earlier === undefined) continue;
    const earlierColumns = new Map(
      earlier.columns.map((column, index) => [String(column.id), index]),
    );
    const laterColumnIds = new Set(sheet.columns.map((column) => String(column.id)));
    columnsAdded += sheet.columns.filter((column) => !earlierColumns.has(String(column.id))).length;
    columnsRemoved += earlier.columns.filter(
      (column) => !laterColumnIds.has(String(column.id)),
    ).length;
    const earlierRows = new Map(earlier.rows.map((row) => [String(row.id), row]));
    const laterRowIds = new Set(sheet.rows.map((row) => String(row.id)));
    rowsRemoved += earlier.rows.filter((row) => !laterRowIds.has(String(row.id))).length;
    sheet.rows.forEach((row, rowIndex) => {
      const earlierRow = earlierRows.get(String(row.id));
      if (earlierRow === undefined) {
        rowsAdded += 1;
        return;
      }
      sheet.columns.forEach((column, columnIndex) => {
        const earlierIndex = earlierColumns.get(String(column.id));
        if (earlierIndex === undefined) return;
        const was = cellText(earlierRow.cells[earlierIndex]);
        const now = cellText(row.cells[columnIndex]);
        if (was === now) return;
        changedCells += 1;
        if (cells.length < CELLS_SHOWN) {
          cells.push({
            sheet: sheet.name,
            address: `${indexToColumnLetters(columnIndex)}${String(rowIndex + 1)}`,
            before: was,
            after: now,
          });
        }
      });
    });
    const { rows: _rows, columns: laterColumns, ...laterRest } = sheet;
    const { rows: _earlierRows, columns: earlierColumnList, ...earlierRest } = earlier;
    const columnLooks = (columns: typeof laterColumns) =>
      columns.map(({ id, label, type, format, currencyCode, widthPx, validation, total }) => ({
        id,
        label,
        type,
        format,
        currencyCode,
        widthPx,
        validation,
        total,
      }));
    if (
      !same(laterRest, earlierRest) ||
      !same(
        columnLooks(laterColumns).filter((column) => earlierColumns.has(String(column.id))),
        columnLooks(earlierColumnList).filter((column) => laterColumnIds.has(String(column.id))),
      )
    ) {
      otherwise = true;
    }
  }
  return {
    cells,
    moreCells: changedCells - cells.length,
    rowsAdded,
    rowsRemoved,
    columnsAdded,
    columnsRemoved,
    sheetsAdded: after.sheets
      .filter((sheet) => !beforeSheets.has(String(sheet.sheetId)))
      .map((sheet) => sheet.name),
    sheetsRemoved: before.sheets
      .filter((sheet) => !afterIds.has(String(sheet.sheetId)))
      .map((sheet) => sheet.name),
    otherwise,
  };
}

function slideTitle(
  slide: CanvasDeckBlock["slides"][number],
  place: number,
  blocks: ReadonlyArray<CanvasBlock>,
): string {
  if (slide.title !== undefined) return slide.title;
  const shown = blocks.find((block) => String(block.blockId) === String(slide.blockId));
  return shown === undefined ? `Slide ${String(place)}` : canvasBlockLabel(shown);
}

/** The slides a suggestion adds, takes out, or changes in a deck. */
export function canvasSuggestionDeckComparison(
  before: CanvasDeckBlock,
  after: CanvasDeckBlock,
  beforeBlocks: ReadonlyArray<CanvasBlock>,
  afterBlocks: ReadonlyArray<CanvasBlock>,
): { readonly slides: ReadonlyArray<CanvasSuggestionSlideChange>; readonly otherwise: boolean } {
  const earlier = new Map(before.slides.map((slide) => [String(slide.slideId), slide]));
  const laterIds = new Set(after.slides.map((slide) => String(slide.slideId)));
  const slides: CanvasSuggestionSlideChange[] = [];
  after.slides.forEach((slide, index) => {
    const was = earlier.get(String(slide.slideId));
    if (was !== undefined && same(was, slide)) return;
    slides.push({
      kind: was === undefined ? "added" : "changed",
      place: index + 1,
      title: slideTitle(slide, index + 1, afterBlocks),
    });
  });
  before.slides.forEach((slide, index) => {
    if (laterIds.has(String(slide.slideId))) return;
    slides.push({
      kind: "removed",
      place: index + 1,
      title: slideTitle(slide, index + 1, beforeBlocks),
    });
  });
  const { slides: _after, ...afterRest } = after;
  const { slides: _before, ...beforeRest } = before;
  return { slides, otherwise: !same(afterRest, beforeRest) };
}

/**
 * What a change of the suggestion does, drawn from the Canvas it was made
 * against and the Canvas it would leave.
 */
export function canvasSuggestionChangeView(
  change: CanvasSuggestionChange,
  base: CanvasDefinition,
  proposed: CanvasDefinition,
): CanvasSuggestionChangeView {
  if (change.kind === "order") {
    const shared = new Set(proposed.blocks.map((block) => String(block.blockId)));
    const kept = new Set(base.blocks.map((block) => String(block.blockId)));
    return {
      kind: "order",
      change,
      label: "Order of the blocks",
      before: base.blocks
        .filter((block) => shared.has(String(block.blockId)))
        .map((block) => canvasBlockLabel(block)),
      after: proposed.blocks
        .filter((block) => kept.has(String(block.blockId)))
        .map((block) => canvasBlockLabel(block)),
    };
  }
  if (change.kind === "canvas") {
    const fields = CANVAS_FIELDS.filter((field) => !same(base[field.key], proposed[field.key])).map(
      (field) => field.name,
    );
    return {
      kind: "canvas",
      change,
      label: "The artifact itself",
      fields,
      ...(base.title === proposed.title
        ? {}
        : { title: { before: base.title, after: proposed.title } }),
    };
  }
  const id = String(change.blockId);
  const was = base.blocks.find((block) => String(block.blockId) === id);
  const now = proposed.blocks.find((block) => String(block.blockId) === id);
  const shown = now ?? was;
  const label = shown === undefined ? id : canvasBlockLabel(shown);
  const wordsBefore = was === undefined ? undefined : blockWords(was);
  const wordsAfter = now === undefined ? undefined : blockWords(now);
  if (
    (wordsBefore !== undefined || wordsAfter !== undefined) &&
    (was === undefined || wordsBefore !== undefined) &&
    (now === undefined || wordsAfter !== undefined)
  ) {
    return {
      kind: "text",
      change,
      label,
      runs: canvasSuggestionWordDiff(wordsBefore ?? "", wordsAfter ?? ""),
      settings: was === undefined || now === undefined ? [] : textSettingsChanged(was, now),
    };
  }
  if (was?.kind === "spreadsheet" && now?.kind === "spreadsheet") {
    return { kind: "sheet", change, label, sheet: canvasSuggestionSheetComparison(was, now) };
  }
  if (was?.kind === "deck" && now?.kind === "deck") {
    return {
      kind: "deck",
      change,
      label,
      ...canvasSuggestionDeckComparison(was, now, base.blocks, proposed.blocks),
    };
  }
  return { kind: "block", change, label };
}
