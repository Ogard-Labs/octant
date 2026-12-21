import type { CanvasChartPoint } from "@octant/contracts/canvas";
import {
  canvasChartAxisShare,
  canvasChartValueAxis,
  type CanvasChartValueAxis,
} from "./canvasChartReadings";

/**
 * How a bullet chart reads each row against its target and bands, worked out
 * from the points alone so the window, the exports, and a share's readings
 * agree.
 *
 * Every row shares one value axis from zero, so rows compare by length as a
 * bar chart's do. A row's bands lie behind it from zero, each to its upper
 * bound, drawn in neutral fills that lighten as they rise, so hue stays on the
 * reading. The reading is a narrow bar in the series hue, and the target is a
 * tick across it. Whether a reading met its target is written in its tooltip
 * and its table, never told by colour alone.
 */

export interface CanvasBulletRow {
  /** The row's place in the series. */
  readonly index: number;
  readonly x: number | string;
  readonly reading: number;
  readonly target: number;
  readonly bands: ReadonlyArray<number>;
  /**
   * The band the reading falls in, counted from 1 at the lowest; one past the
   * last when it is above every band, and undefined when the row has none.
   */
  readonly band: number | undefined;
  /** The reading as a share of its target, or undefined when the target is zero. */
  readonly ofTarget: number | undefined;
  readonly met: boolean;
}

/** Each row with its band and its standing against its target, in series order. */
export function canvasBulletRows(
  points: ReadonlyArray<Pick<CanvasChartPoint, "x" | "y" | "target" | "bands">>,
): ReadonlyArray<CanvasBulletRow> {
  return points.map((point, index) => {
    const target = point.target ?? 0;
    const bands = point.bands ?? [];
    const within = bands.findIndex((upper) => point.y <= upper);
    return {
      index,
      x: point.x,
      reading: point.y,
      target,
      bands,
      band: bands.length === 0 ? undefined : within === -1 ? bands.length + 1 : within + 1,
      ofTarget: target === 0 ? undefined : point.y / target,
      met: point.y >= target,
    };
  });
}

/** A row's band as the readings table writes it: "2 of 3", or "Above 3 bands". */
export function canvasBulletBandReading(row: CanvasBulletRow): string {
  if (row.band === undefined) return "—";
  const count = row.bands.length;
  if (row.band > count) return `Above ${String(count)} ${count === 1 ? "band" : "bands"}`;
  return `${String(row.band)} of ${String(count)}`;
}

export interface CanvasBulletRowLayout extends CanvasBulletRow {
  /** The row's band area, top to bottom. */
  readonly top: number;
  readonly height: number;
  /** The row's centre down, where its label sits. */
  readonly middle: number;
  /** Each band behind the row, lowest first; `level` counts from 0. */
  readonly bandRects: ReadonlyArray<{
    readonly level: number;
    readonly x: number;
    readonly width: number;
  }>;
  readonly bar: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly targetX: number;
  /**
   * Where the row's marks end on the right: its last band, its reading, or
   * its target, whichever reaches furthest. The reading is written just after
   * it, so it stays beside its own row rather than at the axis's far end.
   */
  readonly end: number;
}

export interface CanvasBulletLayout {
  readonly width: number;
  readonly height: number;
  readonly plot: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly axis: CanvasChartValueAxis;
  readonly ticks: ReadonlyArray<{ readonly value: number; readonly x: number }>;
  readonly rows: ReadonlyArray<CanvasBulletRowLayout>;
}

const ROW_HEIGHT = 24;
const ROW_GAP = 12;
// The reading bar fills a third of its row, so the bands show above and below it.
const BAR_SHARE = 1 / 3;

/**
 * Rows top to bottom in series order, each `rowHeight` tall with a gap
 * between, labels in a left gutter of `gutter`, and room on the right of
 * `tail` for a reading written after a row that reaches the axis's end. The axis's labels sit below the last
 * row in `bottom`.
 */
export function layoutCanvasBullet(input: {
  readonly points: ReadonlyArray<Pick<CanvasChartPoint, "x" | "y" | "target" | "bands">>;
  readonly width: number;
  readonly gutter: number;
  readonly tail?: number;
  readonly rowHeight?: number;
  readonly bottom?: number;
}): CanvasBulletLayout {
  const rows = canvasBulletRows(input.points);
  const rowHeight = input.rowHeight ?? ROW_HEIGHT;
  const axis = canvasChartValueAxis({
    values: rows.flatMap((row) => [row.reading, row.target, ...row.bands]),
    includeZero: true,
  });
  const left = input.gutter;
  const right = Math.max(left + 40, input.width - (input.tail ?? 0));
  const top = 4;
  const bottom = top + rows.length * rowHeight + Math.max(0, rows.length - 1) * ROW_GAP;
  const xAt = (value: number) => left + canvasChartAxisShare(axis, value) * (right - left);
  const placed = rows.map((row) => {
    const rowTop = top + row.index * (rowHeight + ROW_GAP);
    const barHeight = Math.max(2, rowHeight * BAR_SHARE);
    const bandRects = row.bands.map((upper, level) => {
      const lower = level === 0 ? 0 : (row.bands[level - 1] ?? 0);
      const x = xAt(lower);
      return { level, x, width: Math.max(0, xAt(upper) - x) };
    });
    const barWidth = Math.max(1, xAt(row.reading) - xAt(0));
    const targetX = xAt(row.target);
    return {
      ...row,
      top: rowTop,
      height: rowHeight,
      middle: rowTop + rowHeight / 2,
      bandRects,
      bar: {
        x: xAt(0),
        y: rowTop + (rowHeight - barHeight) / 2,
        width: barWidth,
        height: barHeight,
      },
      targetX,
      end: Math.max(xAt(0) + barWidth, targetX, ...bandRects.map((band) => band.x + band.width)),
    };
  });
  return {
    width: input.width,
    height: bottom + (input.bottom ?? 24),
    plot: { left, right, top, bottom },
    axis,
    ticks: axis.ticks.map((value) => ({ value, x: xAt(value) })),
    rows: placed,
  };
}
