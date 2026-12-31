import { DOT_GRID, DOT_GRID_FINE, type DotGrid } from "../ui/dotBar";

/** The plot's height in pixels: whole rows of both sizes of dots. */
export const USAGE_PLOT_HEIGHT = 165;
/** The room past the plot's end for the scale's figures. */
export const USAGE_SCALE_ROOM = 60;
/** A date needs this much room to stand centred under its bar. */
export const USAGE_DATE_ROOM = 48;

/** Where a chart's days stand, and the dots each has room for. All in pixels. */
export interface UsagePlot {
  readonly grid: DotGrid;
  /** How many dots a bar has across. */
  readonly columns: number;
  /** How many rows of dots the plot is tall. */
  readonly rows: number;
  readonly bar: number;
  /** From one day to the next. */
  readonly band: number;
  /** Where the first day begins, and where the plot ends. */
  readonly start: number;
  readonly end: number;
}

export function usagePlot(width: number, days: number, mostColumns: number): UsagePlot {
  const end = Math.max(1, Math.round(width) - USAGE_SCALE_ROOM);
  const even = end / Math.max(days, 1);
  // Where the days are many they are whole pixels wide, or the ground between
  // two would be a pixel wider here and there and show as stripes.
  const band = even > 24 || even < DOT_GRID_FINE.pitch ? even : Math.floor(even);
  const grid = band < DOT_GRID.pitch ? DOT_GRID_FINE : DOT_GRID;
  const columns = Math.max(1, Math.min(mostColumns, Math.round((band * 0.7) / grid.pitch)));
  return {
    grid,
    columns,
    rows: USAGE_PLOT_HEIGHT / grid.pitch,
    bar: columns * grid.pitch - (grid.pitch - grid.square),
    band,
    start: Math.round((end - band * days) / 2),
    end,
  };
}

/** The middle of a day. */
export function usageDayCentre(plot: UsagePlot, index: number): number {
  return plot.start + (index + 0.5) * plot.band;
}

/**
 * The left edge of a day's bar, on a whole pixel. Days narrower than a dot
 * share the columns of one grid, where the tallest of them is what shows.
 */
export function usageBarLeft(plot: UsagePlot, index: number): number {
  const left = usageDayCentre(plot, index) - plot.bar / 2;
  const step = plot.band < plot.grid.pitch ? plot.grid.pitch : 1;
  return Math.round(left / step) * step;
}

/** Where a date stands: under its bar, or level with the plot's end where it is wider than the day. */
export function usageDatePlace(
  plot: UsagePlot,
  index: number,
  last: number,
): { readonly x: number; readonly textAnchor: "start" | "middle" | "end" } {
  if (plot.band < USAGE_DATE_ROOM && index === 0) {
    return { x: usageBarLeft(plot, index), textAnchor: "start" };
  }
  if (plot.band < USAGE_DATE_ROOM && index === last) {
    return { x: usageBarLeft(plot, index) + plot.bar, textAnchor: "end" };
  }
  return { x: usageDayCentre(plot, index), textAnchor: "middle" };
}
