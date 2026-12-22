import { useLayoutEffect, useRef, useState } from "react";

interface Cell {
  readonly row: number;
  readonly col: number;
}

// CSV and TSV start at a selectable header. Workbook labels sit outside the data.
const TABLE_HEADER: Cell = { row: -1, col: 0 };
const WORKBOOK_FIRST_CELL: Cell = { row: 0, col: 0 };

/** Refresh adjusts the roving tab stop without moving keyboard focus into the grid. */
export function usePreviewGridCell(bodyRows: number, columns: number, sheet?: string) {
  const first = sheet === undefined ? TABLE_HEADER : WORKBOOK_FIRST_CELL;
  const [activeCell, setActiveCell] = useState(first);
  const pendingFocusRef = useRef<Cell | undefined>(undefined);
  const previousSheet = useRef(sheet);
  useLayoutEffect(() => {
    if (sheet !== previousSheet.current) {
      previousSheet.current = sheet;
      pendingFocusRef.current = undefined;
      setActiveCell(first);
      return;
    }
    const row = Math.max(first.row, Math.min(activeCell.row, bodyRows - 1));
    const col = Math.min(activeCell.col, Math.max(0, columns - 1));
    if (row !== activeCell.row || col !== activeCell.col) {
      pendingFocusRef.current = undefined;
      setActiveCell({ row, col });
    }
  }, [activeCell, bodyRows, columns, first, sheet]);
  return { activeCell, setActiveCell, pendingFocusRef };
}
