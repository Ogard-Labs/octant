import type { HostResourceSnapshot } from "@octant/contracts/host-resources";

/** Five minutes at the host's five-second sample cache. */
export const VITALS_HISTORY_LIMIT = 60;
/** The same five minutes by the clock, for a window that read with a break in it. */
export const VITALS_HISTORY_MS = 5 * 60_000;

/**
 * Appends a sample to a rolling window. A sample at or before the newest one
 * (the host's cache answering twice) adds no point, so a flat repeated reading
 * is not drawn as time passing.
 */
export function appendVitalsSample(
  history: ReadonlyArray<HostResourceSnapshot>,
  next: HostResourceSnapshot,
): ReadonlyArray<HostResourceSnapshot> {
  const newest = history[history.length - 1];
  if (newest !== undefined && next.sampledAt <= newest.sampledAt) return history;
  const oldest = Date.parse(next.sampledAt) - VITALS_HISTORY_MS;
  return [...history.filter((sample) => Date.parse(sample.sampledAt) >= oldest), next].slice(
    -VITALS_HISTORY_LIMIT,
  );
}

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1_000 && unit < UNITS.length - 1) {
    value /= 1_000;
    unit += 1;
  }
  // One decimal says enough of a figure that changes every few seconds, and a
  // round amount carries none.
  const digits = unit === 0 || value >= 100 || Number.isInteger(value) ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}

/**
 * The top of a rate's scale: the next 1, 2 or 5 of its size above the highest
 * reading, so the scale's name is a round figure and does not change with
 * every sample.
 */
export function rateCeiling(values: ReadonlyArray<number>): number {
  // A quiet machine's few bytes would otherwise fill the whole height.
  const highest = Math.max(100_000, ...values);
  const size = 10 ** Math.floor(Math.log10(highest));
  return ([1, 2, 5, 10].find((step) => step * size >= highest) ?? 10) * size;
}

/** How long ago the first drawn sample was taken; the newest stands at "Now". */
export function historySpanLabel(first: string, latest: string): string | undefined {
  const seconds = Math.round((Date.parse(latest) - Date.parse(first)) / 1_000);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return seconds < 60 ? `${seconds} sec ago` : `${Math.round(seconds / 60)} min ago`;
}

/** SVG polyline points for `values` scaled into a width x height box, `max` at the top. */
export function sparklinePoints(
  values: ReadonlyArray<number>,
  max: number,
  width: number,
  height: number,
): string {
  if (values.length === 0 || max <= 0) return "";
  // The history so far spans the row: drawn on the scale of a full history,
  // two samples were a 4px stub at the row's far end that read as a broken
  // chart. The newest sample stays at the right edge.
  const step =
    values.length === 1 ? 0 : width / (Math.min(values.length, VITALS_HISTORY_LIMIT) - 1);
  const offset = width - step * (values.length - 1);
  return values
    .map((value, index) => {
      const x = offset + index * step;
      const y = height - (Math.min(Math.max(value, 0), max) / max) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
