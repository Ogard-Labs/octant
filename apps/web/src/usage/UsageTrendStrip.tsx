import { useState } from "react";
import { DotColumns } from "../ui/DotColumns";
import "./turnDiagnostics.css";

/** The rows of dots a strip's chart is tall. */
const STRIP_ROWS = 18;

/**
 * One measure over the range, on a scale of its own: its name and its peak, or
 * the reading under the pointer, over a chart of dots. The table under the
 * strips gives the same readings in words.
 */
export function UsageTrendStrip(props: {
  readonly label: string;
  readonly readings: ReadonlyArray<{ readonly when: string; readonly value: number }>;
  readonly words: (value: number) => string;
  readonly note?: string;
}) {
  const { readings } = props;
  const [readAt, setReadAt] = useState<number>();
  const read = readAt === undefined ? undefined : readings[readAt];
  const peak = readings.reduce<(typeof readings)[number] | undefined>(
    (best, reading) => (best === undefined || reading.value > best.value ? reading : best),
    undefined,
  );
  const words = (reading: (typeof readings)[number]) =>
    `${props.words(reading.value)} · ${reading.when}`;
  return (
    <figure className="usage-strip">
      <figcaption>
        <span className="usage-strip__label">{props.label}</span>
        {/* The reading under the pointer stands where the peak does. */}
        <span className="usage-strip__peak">
          {read !== undefined
            ? words(read)
            : peak === undefined
              ? "Unavailable"
              : peak.value === 0
                ? props.words(0)
                : `Peak ${words(peak)}`}
        </span>
      </figcaption>
      <DotColumns
        className="usage-strip__chart"
        max={peak === undefined || peak.value === 0 ? 1 : peak.value}
        onRead={setReadAt}
        read={read === undefined ? undefined : readAt}
        rows={STRIP_ROWS}
        values={readings.map((reading) => reading.value)}
      />
      {props.note === undefined ? null : <p className="usage-workspace__note">{props.note}</p>}
    </figure>
  );
}
