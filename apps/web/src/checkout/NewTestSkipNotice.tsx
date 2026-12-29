import { Fragment, useMemo } from "react";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import { newTestSkips, type NewTestSkip } from "@octant/domain";
import { OctantAlert } from "../ui/base/OctantAlert";
import { scrollFadeRef } from "../ui/scrollFade";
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

/**
 * Ends a list that scrolls after a whole line of text: at the stylesheet's
 * height, or the less a dialog leaves it, the cut fell through a file's name.
 */
function endOnWholeLine(list: HTMLElement): void {
  list.style.maxHeight = "";
  const room = list.clientHeight;
  if (list.scrollHeight <= room) return;
  const start = list.getBoundingClientRect().top - list.scrollTop;
  const lines: { readonly top: number; readonly bottom: number }[] = [];
  const texts = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (texts.nextNode()) {
    range.selectNodeContents(texts.currentNode);
    for (const { top, bottom } of range.getClientRects()) {
      lines.push({ top: top - start, bottom: Math.ceil(bottom - start) + 1 });
    }
  }
  const ends = lines
    .map(({ bottom }) => bottom)
    .filter((end) => end <= room && lines.every(({ top, bottom }) => top >= end || bottom <= end));
  if (ends.length > 0) list.style.maxHeight = `${String(Math.max(...ends))}px`;
}

function skipListRef(list: HTMLUListElement | null): (() => void) | undefined {
  if (list === null) return undefined;
  endOnWholeLine(list);
  const unmark = scrollFadeRef(list);
  const resized =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => endOnWholeLine(list))
      : undefined;
  resized?.observe(list);
  return () => {
    resized?.disconnect();
    unmark?.();
  };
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
        `${String(skips.length)} possible new test ${skips.length === 1 ? "skip" : "skips"}` +
        (props.truncated ? " in the partial diff" : "")
      }
      tone="warning"
    >
      <ul className="scroll-fade" ref={skipListRef}>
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
