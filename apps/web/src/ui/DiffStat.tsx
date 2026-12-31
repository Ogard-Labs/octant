/**
 * Lines added and removed. A side with nothing on it keeps the surrounding
 * ink: "−0" in the removal colour read as a removal. In a list of files, where
 * most have one side only, `sides="changed"` leaves such a side out.
 */
export function DiffStat(props: {
  readonly additions: number;
  readonly deletions: number;
  readonly sides?: "both" | "changed";
}) {
  const { additions, deletions } = props;
  const both = props.sides !== "changed";
  return (
    <>
      {additions === 0 && !both ? null : (
        <span {...(additions === 0 ? {} : { "data-diff-kind": "addition" })}>
          +{additions.toLocaleString("en")}
        </span>
      )}
      {both || (additions > 0 && deletions > 0) ? " " : null}
      {deletions === 0 && !both ? null : (
        <span {...(deletions === 0 ? {} : { "data-diff-kind": "deletion" })}>
          −{deletions.toLocaleString("en")}
        </span>
      )}
    </>
  );
}
