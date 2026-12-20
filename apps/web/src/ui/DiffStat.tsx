/**
 * Lines added and removed. A side with nothing on it keeps the surrounding
 * ink: "−0" in the removal colour read as a removal.
 */
export function DiffStat(props: { readonly additions: number; readonly deletions: number }) {
  return (
    <>
      <span {...(props.additions === 0 ? {} : { "data-diff-kind": "addition" })}>
        +{props.additions.toLocaleString("en")}
      </span>{" "}
      <span {...(props.deletions === 0 ? {} : { "data-diff-kind": "deletion" })}>
        −{props.deletions.toLocaleString("en")}
      </span>
    </>
  );
}
