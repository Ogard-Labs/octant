import type { EnvironmentChangedFile } from "@octant/contracts";
import type { ReactNode } from "react";
import { FileGlyph } from "../checkout/FileGlyph";
import { DiffStat } from "../ui/DiffStat";
import { OctantButton } from "../ui/base/OctantButton";
import { Folder } from "../ui/icons";

/** As many files as stand beside the thread without pushing usage out of view. */
const SHOWN_FILES = 8;

/** What happened to a file, where no line count says it. */
const CHANGE_WORD: Readonly<Record<EnvironmentChangedFile["change"], string>> = {
  modified: "Changed",
  added: "New",
  untracked: "New",
  deleted: "Deleted",
  renamed: "Renamed",
  conflicted: "Conflict",
};

/**
 * The files a commit would take, under the branch of a pinned Environment:
 * each by its name with its own lines, and a press opens Review at it. A name
 * that stands twice also says its folder. Past the first eight the last row
 * says how many more there are and opens Git, which lists them all.
 */
export function EnvironmentChangedFiles(props: {
  readonly files: ReadonlyArray<EnvironmentChangedFile>;
  /** Every uncommitted file, also those the host did not name. */
  readonly total: number;
  readonly onOpenFile: ((path: string) => void) | undefined;
  readonly onOpenAll: (() => void) | undefined;
}) {
  const { onOpenAll, onOpenFile } = props;
  const files = props.files.slice(0, SHOWN_FILES);
  const names = files.map((file) => nameAndFolder(file.path));
  const more = Math.max(props.total, props.files.length) - files.length;
  return (
    <ul aria-label="Files to commit" className="environment-files">
      {files.map((file, index) => {
        const { folder, name } = names[index] ?? nameAndFolder(file.path);
        const twice = names.filter((other) => other.name === name).length > 1;
        const lines = linesOf(file);
        return (
          <FileRow
            key={file.path}
            label={`${file.path}, ${lines.spoken}${onOpenFile === undefined ? "" : ". Open in Review"}`}
            title={file.path}
            {...(onOpenFile === undefined ? {} : { onClick: () => onOpenFile(file.path) })}
          >
            {name.endsWith("/") ? (
              <Folder aria-hidden="true" size={16} />
            ) : (
              <FileGlyph path={name} />
            )}
            <span className="environment-file__name">{name}</span>
            {!twice || folder === undefined ? null : (
              <span className="environment-file__folder">{folder}</span>
            )}
            <span
              className="environment-file__lines"
              data-change={file.change === "conflicted" ? "conflicted" : undefined}
            >
              {lines.drawn}
            </span>
          </FileRow>
        );
      })}
      {more <= 0 ? null : (
        <FileRow
          label={`${more.toLocaleString("en")} more${onOpenAll === undefined ? "" : ". Open Git"}`}
          {...(onOpenAll === undefined ? {} : { onClick: onOpenAll })}
        >
          <span className="environment-file__more">{`${more.toLocaleString("en")} more`}</span>
        </FileRow>
      )}
    </ul>
  );
}

function FileRow(props: {
  readonly label: string;
  readonly title?: string;
  readonly onClick?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li>
      {props.onClick === undefined ? (
        <p className="environment-file" title={props.title}>
          <span className="sr-only">{props.label}</span>
          <span aria-hidden="true" className="environment-row__drawn">
            {props.children}
          </span>
        </p>
      ) : (
        <OctantButton
          aria-label={props.label}
          className="environment-file environment-link window-no-drag"
          onClick={props.onClick}
          title={props.title}
          type="button"
          variant="bare"
        >
          {props.children}
        </OctantButton>
      )}
    </li>
  );
}

/** A folder too large to list stands as itself, with its slash. */
function nameAndFolder(path: string): { readonly name: string; readonly folder?: string } {
  const parts = path.split("/");
  const last = parts.at(-1) === "" ? parts.length - 2 : parts.length - 1;
  const folder = parts[last - 1];
  return {
    name: parts.slice(last).join("/"),
    ...(folder === undefined ? {} : { folder }),
  };
}

function linesOf(file: EnvironmentChangedFile): {
  readonly drawn: ReactNode;
  readonly spoken: string;
} {
  const word = CHANGE_WORD[file.change];
  const { deletions = 0, insertions = 0 } = file;
  if (file.change === "conflicted" || insertions + deletions === 0) {
    return { drawn: word, spoken: word.toLowerCase() };
  }
  const plural = (count: number) => (count === 1 ? "line" : "lines");
  return {
    drawn: <DiffStat additions={insertions} deletions={deletions} sides="changed" />,
    spoken: [
      ...(file.change === "modified" ? [] : [word.toLowerCase()]),
      ...(insertions === 0
        ? []
        : [`${insertions.toLocaleString("en")} ${plural(insertions)} added`]),
      ...(deletions === 0
        ? []
        : [`${deletions.toLocaleString("en")} ${plural(deletions)} removed`]),
    ].join(", "),
  };
}
