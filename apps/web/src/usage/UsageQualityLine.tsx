import type { UsageQuality } from "@octant/contracts";

/** How a request's tokens came to be known, in words, wherever Usage says it. */
export const TOKEN_COUNT_WORDS: Readonly<Record<UsageQuality, string>> = {
  exact: "Exact",
  estimated: "Estimated",
  reconciled: "Corrected later",
  stale: "Out of date",
  unavailable: "Not counted",
};

/**
 * How exact the totals are, as one line in words: "13 exact · 1 estimated".
 * Where every request was counted exactly there is nothing to qualify, and the
 * page's own explanation says that no line means exact.
 */
export function UsageQualityLine(props: {
  readonly counts: ReadonlyArray<readonly [number, UsageQuality]>;
}) {
  const present = props.counts.filter(([count]) => count > 0);
  if (present.every(([, quality]) => quality === "exact")) return null;
  const words = present
    .map(
      ([count, quality]) =>
        `${count.toLocaleString("en")} ${TOKEN_COUNT_WORDS[quality].toLowerCase()}`,
    )
    .join(" · ");
  return (
    <p className="oct-meta usage-dashboard__quality">
      <span className="sr-only">How the tokens were counted: </span>
      {words}
    </p>
  );
}
