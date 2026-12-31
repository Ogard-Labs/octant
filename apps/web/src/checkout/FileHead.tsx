import type { ReactNode } from "react";
import { pathParent } from "../lib/fileName";
import { MiddleTruncatedText } from "../lib/MiddleTruncatedText";

/**
 * The one line over an open file: where it is, what may not be done to it
 * here, and its controls at the end. The tab above names the file, so the line
 * names its folder alone. It keeps its height with nothing in it, so no file's
 * text starts anywhere else and nothing under it moves when a control comes.
 */
export function FileHead(props: {
  /** The path as the reader may see it. */
  readonly path: string;
  /** False where no tab says this file's own name: the whole path stands here. */
  readonly tabShowsFileName?: boolean;
  readonly notes?: ReadonlyArray<string>;
  /** What the file's folder is read in, such as a branch, after the path. */
  readonly within?: string;
  readonly children?: ReactNode;
}) {
  const where = props.tabShowsFileName === false ? props.path : pathParent(props.path);
  return (
    <header className="file-head">
      {where === "" ? null : (
        <nav aria-label="File location" className="file-head__path">
          <MiddleTruncatedText title={props.path} value={where} />
        </nav>
      )}
      {props.within === undefined ? null : <span className="file-head__note">{props.within}</span>}
      {(props.notes ?? []).map((note) => (
        <span className="file-head__note" key={note}>
          {note}
        </span>
      ))}
      {props.children === undefined ? null : (
        <div className="file-head__controls">{props.children}</div>
      )}
    </header>
  );
}
