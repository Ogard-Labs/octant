import { Fragment, useMemo } from "react";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import { newTestSkips, type NewTestSkip } from "@octant/domain";
import { OctantAlert } from "../ui/base/OctantAlert";
import { diffLineDisplay, useDiffDisplay } from "./diffDisplayMask";
import "./new-test-skips.css";

type NoticeProps = {
  readonly truncated?: boolean;
} & ({ readonly diff: string } | { readonly skips: readonly NewTestSkip[] });

/** A path that breaks after its slashes, and before the line number only when the name fills the line. */
function SkipPlace(props: { readonly path: string; readonly line: number }) {
  const folders = props.path.split("/");
  const file = folders.pop();
  return (
    <code className="new-test-skips__place">
      {folders.map((folder, index) => (
        <Fragment key={index}>
          <bdi>{folder}/</bdi>
          <wbr />
        </Fragment>
      ))}
      <span className="new-test-skips__file">
        <bdi>{file}</bdi>
        <wbr />
        <span className="new-test-skips__line">:{props.line}</span>
      </span>
    </code>
  );
}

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
    <OctantAlert
      className="new-test-skips"
      layout="row"
      role="note"
      title={
        props.truncated ? "Possible new test skips in the partial diff" : "Possible new test skips"
      }
      tone="warning"
    >
      <ul>
        {skips.slice(0, 20).map(({ title, path, line }) => (
          <li key={path + ":" + String(line)}>
            <bdi className="new-test-skips__title">{display.text(title)}</bdi>{" "}
            <SkipPlace line={line} path={display.text(path)} />
          </li>
        ))}
      </ul>
      {skips.length > 20 ? <p>Showing the first 20 of {skips.length} possible skips.</p> : null}
    </OctantAlert>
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
