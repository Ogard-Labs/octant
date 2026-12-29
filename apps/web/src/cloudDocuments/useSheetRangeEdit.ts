import { indexToColumnLetters } from "@octant/domain";
import { useMemo, useRef, useState } from "react";
import type { SheetRangeEditing } from "../preview/WorkbookViewer";
import {
  cellText,
  changedCells,
  clipboardText,
  copiedCells,
  rangeCells,
  rangeText,
  type SheetRows,
} from "./sheetRangeText";

/** As in an artifact: a hundred steps back, and no further. */
const UNDO_LIMIT = 100;
/** The longest text one selection is opened, saved and read back as. */
const TEXT_LIMIT = 65_536;

interface Cell {
  readonly row: number;
  readonly col: number;
}

interface Step {
  /** The whole range after this step. */
  readonly text: string;
  /** The first cell the step changed, to go to when it is taken back. */
  readonly at: Cell;
}

interface History {
  readonly steps: ReadonlyArray<Step>;
  readonly index: number;
}

export interface SheetRangeEditInput {
  readonly anchor: string;
  /** The proposal: one text of exactly the opened rows and columns. */
  readonly text: string;
  /** The version it is compared with. */
  readonly original: string;
  readonly word: SheetRangeEditing["word"];
  readonly held: boolean;
  readonly onChange: (text: string) => void;
}

/**
 * Edits an opened range cell by cell while its owner keeps one text, which is
 * what the host compares, writes and reads back. No edit adds or removes a row
 * or a column, and each is taken whole or not at all.
 */
export function useSheetRangeEdit(input: SheetRangeEditInput | undefined) {
  const {
    anchor = "",
    text = "",
    original = "",
    word = "Was",
    held = true,
    onChange,
  } = input ?? {};
  const [history, setHistory] = useState<History>();
  const [refusal, setRefusal] = useState<string>();
  const [changed, setChanged] = useState(false);
  // What was last copied here. Its text alone can't say whether a quotation mark
  // is a cell's own or holds a cell together.
  const copied = useRef<{ readonly text: string; readonly cells: SheetRows }>(undefined);
  // A saved copy puts the original back: its steps lead nowhere any more.
  const steps = useMemo<History>(
    () =>
      history?.steps[history.index]?.text === text
        ? history
        : { steps: [{ text, at: { row: 0, col: 0 } }], index: 0 },
    [history, text],
  );
  const range = useMemo(() => rangeCells(anchor, text), [anchor, text]);
  const before = useMemo(() => rangeCells(anchor, original)?.rows, [anchor, original]);
  // A save, a copy form or another address starts something new.
  if (held && refusal !== undefined) setRefusal(undefined);

  const editing = useMemo<SheetRangeEditing | undefined>(() => {
    if (!range || !onChange) return undefined;
    const { rows, firstRow, firstColumn } = range;
    const refuse = (reason: string) => {
      setRefusal(reason);
      return false;
    };
    const commit = (next: ReadonlyArray<ReadonlyArray<string>>) => {
      setRefusal(undefined);
      const nextText = rangeText(next);
      if (nextText === text) return true;
      if (nextText.length > TEXT_LIMIT)
        return refuse("Nothing was changed. This range can't hold more text.");
      const row = next.findIndex((cells, r) => cells.some((cell, c) => cell !== rows[r]?.[c]));
      const col = next[row]?.findIndex((cell, c) => cell !== rows[row]?.[c]) ?? 0;
      const kept = [...steps.steps.slice(0, steps.index + 1), { text: nextText, at: { row, col } }];
      const taken = kept.slice(-UNDO_LIMIT - 1);
      setHistory({ steps: taken, index: taken.length - 1 });
      setChanged(true);
      onChange(nextText);
      return true;
    };
    const go = (index: number, at: Cell | undefined) => {
      const step = steps.steps[index];
      if (held || !step || !at) return undefined;
      setRefusal(undefined);
      setHistory({ ...steps, index });
      onChange(step.text);
      return at;
    };
    return {
      original: before,
      word,
      held,
      copy: (area) => {
        const cells = rows
          .slice(area.startRow - 1, area.endRow)
          .map((row) => row.slice(area.startColumn - 1, area.endColumn));
        copied.current = { text: clipboardText(cells), cells };
        return copied.current.text;
      },
      write: (area, value) => {
        const cell = cellText(value);
        return commit(
          rows.map((row, r) =>
            r < area.startRow - 1 || r >= area.endRow
              ? row
              : row.map((old, c) => (c < area.startColumn - 1 || c >= area.endColumn ? old : cell)),
          ),
        );
      },
      paste: (area, clipboard) => {
        if (clipboard === "") return undefined;
        const own = copied.current?.text === clipboard.replace(/\r\n?/g, "\n");
        const block = own ? copied.current?.cells : copiedCells(clipboard);
        if (!block) {
          refuse("Nothing was pasted. A copied cell holds a tab or a line break.");
          return undefined;
        }
        const top = area.startRow - 1;
        const left = area.startColumn - 1;
        const single = block.length === 1 && block[0]?.length === 1 ? block[0][0] : undefined;
        const width = Math.max(...block.map((row) => row.length));
        if (
          single === undefined &&
          (top + block.length > rows.length || left + width > (rows[0]?.length ?? 0))
        ) {
          const from = indexToColumnLetters(firstColumn + left - 1) + String(firstRow + top);
          refuse(`Nothing was pasted. The copied cells don't fit from ${from}.`);
          return undefined;
        }
        const written =
          single === undefined
            ? {
                startRow: area.startRow,
                endRow: top + block.length,
                startColumn: area.startColumn,
                endColumn: left + width,
              }
            : area;
        const inside = (r: number, c: number) =>
          r >= top && r < written.endRow && c >= left && c < written.endColumn;
        // A shorter copied row leaves the cells past its end as they are.
        const taken = commit(
          rows.map((row, r) =>
            row.map((old, c) =>
              inside(r, c) ? (single ?? block[r - top]?.[c - left] ?? old) : old,
            ),
          ),
        );
        return taken ? written : undefined;
      },
      undo: () => go(steps.index - 1, steps.steps[steps.index]?.at),
      redo: () => go(steps.index + 1, steps.steps[steps.index + 1]?.at),
    };
  }, [range, before, steps, text, word, held, onChange]);

  return {
    /** Undefined when the text is no exact range, and there is no table to edit. */
    editing,
    /** How many cells differ, or undefined when there is nothing to compare with. */
    count: range && before && changedCells(before, range.rows),
    refusal,
    /** Whether the table was ever changed here, so there is a step to speak of. */
    changed,
    canUndo: !held && steps.index > 0,
    undo: () => void editing?.undo(),
  };
}
