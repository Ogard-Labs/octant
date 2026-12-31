import type { CSSProperties } from "react";
import "./dots.css";

/** Which squares go first as a bar thins out, in cells of four by four. */
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;
/** The columns after which the squares repeat. */
const COLUMNS = 4;

export interface DotGrid {
  /** The side of a square, in pixels. */
  readonly square: number;
  /** From one square to the next, in pixels. */
  readonly pitch: number;
}

/** A chart that has a page to itself. */
export const DOT_GRID: DotGrid = { square: 4, pitch: 5 };
/** A small chart among other things, or one with many days. */
export const DOT_GRID_FINE: DotGrid = { square: 2, pitch: 3 };

/** How many rows of dots stand for a share of the plot. What is there at all has one. */
export function dotRows(share: number, plotRows: number): number {
  return share > 0 ? Math.max(1, Math.round(Math.min(1, share) * plotRows)) : 0;
}

/**
 * One square, standing on the path's origin, where so much of its row is there,
 * from 0 to 1. The same squares always go first, so rows of one density line up.
 */
function square(grid: DotGrid, row: number, column: number, share: number): string {
  const place = ORDER[(row % COLUMNS) * COLUMNS + (column % COLUMNS)] ?? 0;
  if (share * ORDER.length <= place) return "";
  const side = String(grid.square);
  return `M${String(column * grid.pitch)} ${String(-(row + 1) * grid.pitch)}h${side}v${side}h-${side}z`;
}

/** How much of a row is there in a bar of so many rows: all at its top, a quarter at its foot. */
function thinning(row: number, rows: number): number {
  return 0.24 + 0.86 * ((row + 1) / rows) ** 1.2;
}

/**
 * The squares of a bar. It is whole at its top, where the value is read, and
 * thins out to a quarter at its foot. A bar too narrow to show which squares are
 * missing on purpose is whole all the way: thinned out it is only noise.
 */
export function dotBarPath(grid: DotGrid, rows: number, columns: number): string {
  let path = "";
  for (let row = 0; row < rows; row += 1) {
    const share = columns < COLUMNS ? 1 : thinning(row, rows);
    for (let column = 0; column < columns; column += 1) path += square(grid, row, column, share);
  }
  return path;
}

/**
 * The squares of columns standing side by side, each so many rows high, drawn
 * as one bar with an uneven top. What stands up out of the others only a few
 * columns wide is a narrow bar there, and whole. So is all of it in a chart of
 * only a few rows, where there is no height to thin out over.
 */
export function dotColumnsPath(
  grid: DotGrid,
  heights: ReadonlyArray<number>,
  plotRows: number,
): string {
  const low = plotRows < 2 * COLUMNS;
  let path = "";
  const tallest = Math.max(0, ...heights);
  for (let row = 0; row < tallest; row += 1) {
    let start = 0;
    while (start < heights.length) {
      let end = start;
      while ((heights[end] ?? 0) > row) end += 1;
      for (let column = start; column < end; column += 1) {
        const share = low || end - start < COLUMNS ? 1 : thinning(row, heights[column] ?? 0);
        path += square(grid, row, column, share);
      }
      start = end + 1;
    }
  }
  return path;
}

/** The end of a bar that goes on for nobody knows how long: it dissolves upwards. */
export function dotOpenEndPath(grid: DotGrid, columns: number): string {
  let path = "";
  for (const [row, share] of OPEN_END.entries()) {
    for (let column = 0; column < columns; column += 1) path += square(grid, row, column, share);
  }
  return path;
}
const OPEN_END = [0.75, 0.5, 0.25] as const;
export const DOT_OPEN_END_ROWS: number = OPEN_END.length;

const cuts = new Map<string, string>();

/** What a bar of so many rows is cut out of its ink with. A plot has few heights, so each is made once. */
function dotBarCut(grid: DotGrid, rows: number): string {
  const key = `${String(grid.pitch)}/${String(rows)}`;
  const made = cuts.get(key);
  if (made !== undefined) return made;
  const width = String(COLUMNS * grid.pitch);
  const height = String(rows * grid.pitch);
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' viewBox='0 -${height} ${width} ${height}' shape-rendering='crispEdges'><path d='${dotBarPath(grid, rows, COLUMNS)}'/></svg>`;
  const cut = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  cuts.set(key, cut);
  return cut;
}

/** What `.dot-bar` is drawn from, for a bar of so many rows. */
export function dotBar(grid: DotGrid, rows: number): CSSProperties {
  return {
    "--dot-bar-cut": rows === 0 ? "none" : dotBarCut(grid, rows),
    "--dot-bar-height": `${String(rows * grid.pitch)}px`,
    "--dot-bar-pitch": `${String(grid.pitch)}px`,
  } as CSSProperties;
}
