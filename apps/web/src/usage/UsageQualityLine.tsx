import type { UsageQuality } from "@octant/contracts";

/**
 * How exact the totals are, as one line in words ("13 exact · 1 estimated", or
 * "All measured exactly" when every request was).
 * It was a row of bordered chips reading "Exact: 13", which read as debug
 * output beside the totals it qualifies.
 */
export function UsageQualityLine(props: {
  readonly counts: ReadonlyArray<readonly [number, UsageQuality]>;
}) {
  const present = props.counts.filter(([count]) => count > 0);
  if (present.length === 0) return null;
  // "4 exact" alone under a count of four did not say what was exact; when
  // every request was, the line says so in words.
  const words =
    present.length === 1 && present[0]?.[1] === "exact"
      ? "All measured exactly"
      : present.map(([count, quality]) => `${count.toLocaleString("en")} ${quality}`).join(" · ");
  return (
    <p className="oct-meta usage-dashboard__quality">
      <span className="sr-only">Data quality: </span>
      {words}
    </p>
  );
}
