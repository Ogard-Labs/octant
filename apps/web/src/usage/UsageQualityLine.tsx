import type { UsageQuality } from "@octant/contracts";

/**
 * How exact the totals are, as one line in words ("13 exact · 1 estimated").
 * It was a row of bordered chips reading "Exact: 13", which read as debug
 * output beside the totals it qualifies.
 */
export function UsageQualityLine(props: {
  readonly counts: ReadonlyArray<readonly [number, UsageQuality]>;
}) {
  const parts = props.counts
    .filter(([count]) => count > 0)
    .map(([count, quality]) => `${count.toLocaleString("en")} ${quality}`);
  if (parts.length === 0) return null;
  return (
    <p className="oct-meta usage-dashboard__quality">
      <span className="sr-only">Data quality: </span>
      {parts.join(" · ")}
    </p>
  );
}
