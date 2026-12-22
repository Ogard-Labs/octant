import { useLayoutEffect, useRef, useState } from "react";

interface Cell {
  readonly row: number;
  readonly col: number;
}

const FIRST_CELL: Cell = { row: -1, col: 0 };

/** Refresh adjusts the roving tab stop without moving keyboard focus into the grid. */
export function usePreviewGridCell(bodyRows: number, columns: number, sheet?: string) {
  const [activeCell, setActiveCell] = useState(FIRST_CELL);
  const pendingFocusRef = useRef<Cell | undefined>(undefined);
  const previousSheet = useRef(sheet);
  useLayoutEffect(() => {
    if (sheet !== previousSheet.current) {
      previousSheet.current = sheet;
      pendingFocusRef.current = undefined;
      setActiveCell(FIRST_CELL);
      return;
    }
    const row = Math.min(activeCell.row, bodyRows - 1);
    const col = Math.min(activeCell.col, Math.max(0, columns - 1));
    if (row !== activeCell.row || col !== activeCell.col) {
      pendingFocusRef.current = undefined;
      setActiveCell({ row, col });
    }
  }, [activeCell, bodyRows, columns, sheet]);
  return { activeCell, setActiveCell, pendingFocusRef };
}
