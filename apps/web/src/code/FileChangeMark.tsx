import type { DiffFileChange } from "./unifiedDiff";

/** What happened to a file, as the lists of Files, Review and Git mark it. */
export type FileChangeKind = DiffFileChange | "conflict";

const LETTERS: Readonly<Record<FileChangeKind, string>> = {
  conflict: "!",
  created: "A",
  deleted: "D",
  modified: "M",
  renamed: "R",
};

/**
 * One letter for what happened to a file, in the colour that change has
 * everywhere. It is for the eye: the row's own name says the word, and `word`
 * is the letter's tooltip where the row has none.
 */
export function FileChangeMark(props: { readonly change: FileChangeKind; readonly word?: string }) {
  return (
    <span
      aria-hidden="true"
      className="code-diff-pane__file-status"
      data-change={props.change}
      title={props.word}
    >
      {LETTERS[props.change]}
    </span>
  );
}

/** The lines a change adds and removes, green and red; a zero is not drawn. */
export function FileChangeCounts(props: {
  readonly additions: number;
  readonly deletions: number;
}) {
  return (
    <span className="code-diff-pane__file-counts">
      {props.additions === 0 ? null : (
        <span className="code-diff-pane__file-additions">
          +{props.additions.toLocaleString("en")}
        </span>
      )}
      {props.deletions === 0 ? null : (
        <span className="code-diff-pane__file-deletions">
          −{props.deletions.toLocaleString("en")}
        </span>
      )}
    </span>
  );
}
