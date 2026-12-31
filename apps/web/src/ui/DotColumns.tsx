import { useRef } from "react";
import { useElementWidth } from "../lib/useElementWidth";
import { DOT_GRID_FINE, dotColumnsPath, dotRows } from "./dotBar";
import { cn } from "./shadcn/utils";
import "./dots.css";

const { pitch, square } = DOT_GRID_FINE;
/** The width a chart is drawn at where nothing can measure it. */
const UNMEASURED_WIDTH = 300;

export interface DotColumnsProps {
  /** Readings in the order they were taken, the newest last. */
  readonly values: ReadonlyArray<number>;
  /** A second reading of the same kind. It hangs from the line, on the same scale. */
  readonly below?: ReadonlyArray<number> | undefined;
  /** What a column as tall as the plot stands for. */
  readonly max: number;
  /** How many rows of dots there are on each side of the line that has any. */
  readonly rows: number;
  /** A width in pixels the chart always has. Left out, it is as wide as its place. */
  readonly width?: number | undefined;
  /** What the chart shows. Left out, the words beside it say all of it. */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
  /** Which of the values the pointer is at, for whoever shows it in words. */
  readonly read?: number | undefined;
  readonly onRead?: ((index: number | undefined) => void) | undefined;
}

/** Where a reading's columns begin. Few readings are several columns wide, many share one. */
function columnOf(index: number, count: number, columns: number): number {
  return Math.min(columns - 1, Math.floor((index * columns) / count));
}

/** The place in `values` of the highest reading each column stands for. */
function columnReadings(values: ReadonlyArray<number>, columns: number): ReadonlyArray<number> {
  const count = values.length;
  if (count === 0) return [];
  return Array.from({ length: columns }, (_, column) => {
    const first = Math.floor((column * count) / columns);
    const next = Math.floor(((column + 1) * count) / columns);
    let highest = first;
    for (let index = first + 1; index < next; index += 1) {
      if ((values[index] ?? 0) > (values[highest] ?? 0)) highest = index;
    }
    return highest;
  });
}

/**
 * A small chart of readings over time, in columns of dots on whole pixels. It
 * is as wide as its place, and a history longer than that keeps the highest
 * reading of each column, so a short spike never falls out of it.
 */
export function DotColumns(props: DotColumnsProps) {
  const { below, max, rows, values } = props;
  const place = useRef<HTMLDivElement>(null);
  const measured = useElementWidth(place);
  const width = props.width ?? measured ?? UNMEASURED_WIDTH;
  const columns = Math.max(1, Math.floor((width + pitch - square) / pitch));
  const readings = columnReadings(values, columns);
  const line = rows * pitch;
  const drawn = (of: ReadonlyArray<number>) =>
    dotColumnsPath(
      DOT_GRID_FINE,
      columnReadings(of, columns).map((index) => dotRows((of[index] ?? 0) / max, rows)),
      rows,
    );
  const { onRead, read } = props;
  const readColumn = read === undefined ? undefined : columnOf(read, values.length, columns);
  return (
    <div
      ref={props.width === undefined ? place : undefined}
      {...(props.label === undefined
        ? { "aria-hidden": true }
        : { "aria-label": props.label, role: "img" })}
      className={cn("dot-columns", props.className)}
      {...(onRead === undefined
        ? {}
        : {
            onPointerLeave: () => onRead(undefined),
            onPointerMove: (event) => {
              const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
              onRead(readings[Math.min(columns - 1, Math.max(0, Math.floor(at / pitch)))]);
            },
          })}
    >
      <svg height={below === undefined ? line + 1 : 2 * line + 1} width={columns * pitch}>
        {readColumn === undefined ? null : (
          <rect
            className="dot-columns__read"
            height={line}
            width={square}
            x={readColumn * pitch}
            y={0}
          />
        )}
        <path d={drawn(values)} transform={`translate(0 ${String(line)})`} />
        {below === undefined ? null : (
          <path
            className="dot-columns__below"
            d={drawn(below)}
            transform={`translate(0 ${String(line + 1)}) scale(1 -1)`}
          />
        )}
        <rect className="dot-columns__line" height={1} width={columns * pitch} y={line} />
      </svg>
    </div>
  );
}
