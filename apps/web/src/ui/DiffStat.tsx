export function DiffStat(props: { readonly additions: number; readonly deletions: number }) {
  return (
    <>
      <span data-diff-kind="addition">+{props.additions.toLocaleString("en")}</span>{" "}
      <span data-diff-kind="deletion">−{props.deletions.toLocaleString("en")}</span>
    </>
  );
}
