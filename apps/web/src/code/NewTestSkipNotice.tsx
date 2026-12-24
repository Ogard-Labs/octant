import { useMemo } from "react";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import { newTestSkips, type NewTestSkip } from "@octant/domain";
import { diffLineDisplay, useDiffDisplay } from "./diffDisplayMask";

type NoticeProps = {
  readonly truncated?: boolean;
} & ({ readonly diff: string } | { readonly skips: readonly NewTestSkip[] });

export function NewTestSkipNotice(props: NoticeProps) {
  const display = useDiffDisplay();
  const diff = "diff" in props ? props.diff : undefined;
  const observed = useMemo(
    () =>
      diff === undefined
        ? []
        : newTestSkips(
            diff,
            display.enabled ? (files) => diffLineDisplay(files, display) : undefined,
          ),
    [diff, display],
  );
  const skips = "skips" in props ? props.skips : observed;
  if (skips.length === 0) return null;
  return (
    <div className="code-pr-review__notice code-pr-review__skips" role="note">
      <strong>
        {props.truncated
          ? "Possible new test skips in the partial diff"
          : "Possible new test skips"}
      </strong>
      <ul>
        {skips.slice(0, 20).map(({ title, path, line }) => (
          <li key={path + ":" + String(line)}>
            <bdi>{display.text(title)}</bdi>{" "}
            <code>
              <bdi>{display.text(path)}</bdi>:{line}
            </code>
          </li>
        ))}
      </ul>
      {skips.length > 20 ? (
        <span>Showing the first 20 of {skips.length} possible skips.</span>
      ) : null}
    </div>
  );
}

export function ReviewTestSkips({
  detail,
}: {
  readonly detail: CodeProjectPullRequestDetailObserved;
}) {
  if (detail.ambiguous || detail.freshness !== "fresh" || detail.staleSections.includes("diff"))
    return null;
  return <NewTestSkipNotice diff={detail.diff} truncated={detail.diffTruncated} />;
}
