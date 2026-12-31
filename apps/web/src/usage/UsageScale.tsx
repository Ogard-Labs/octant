import { USAGE_PLOT_HEIGHT, USAGE_SCALE_ROOM, type UsagePlot } from "./usageChartPlot";

/** How far up the plot a value stands, in whole pixels. */
export function usageHeight(value: number, top: number): number {
  return Math.round((value / top) * USAGE_PLOT_HEIGHT);
}

/**
 * A usage chart's scale: the baseline is zero, and each step over it is a line
 * of dots with its figure past the plot's end.
 */
export function UsageScale(props: {
  readonly plot: UsagePlot;
  readonly baseline: number;
  readonly steps: ReadonlyArray<number>;
  readonly figure: (step: number) => string;
}) {
  const { baseline, plot, steps } = props;
  const top = steps[steps.length - 1] ?? 1;
  return (
    <g className="usage-scale">
      {steps.map((step) => {
        const y = baseline - usageHeight(step, top);
        return step === 0 ? (
          <line
            className="usage-scale__base"
            key={step}
            x1={0}
            x2={plot.end}
            y1={y + 0.5}
            y2={y + 0.5}
          />
        ) : (
          <g key={step}>
            <line className="usage-scale__step" x1={0} x2={plot.end} y1={y + 0.5} y2={y + 0.5} />
            <text
              className="usage-scale__figure"
              x={plot.end + USAGE_SCALE_ROOM}
              y={y + 4}
              textAnchor="end"
            >
              {props.figure(step)}
            </text>
          </g>
        );
      })}
    </g>
  );
}
