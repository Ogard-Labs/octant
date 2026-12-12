import "../styles/code-thread.css";
import type { CodeCheckoutId } from "@octant/contracts/code";
import type { CodeTurnChangedFile, CodeTurnChangedFiles } from "@octant/contracts/code-operations";
import { ChevronDown } from "../ui/icons";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { fileTreeKindOf } from "./fileTreeKinds";

/** Rows shown before the rest fold behind one line; a long list must not bury the reply. */
const VISIBLE_AT_REST = 5;

interface ChangedFileGroup {
  readonly repository: string;
  readonly files: ReadonlyArray<CodeTurnChangedFile>;
}

function groupByRepository(
  files: ReadonlyArray<CodeTurnChangedFile>,
): ReadonlyArray<ChangedFileGroup> {
  const groups: Array<{ readonly repository: string; readonly files: CodeTurnChangedFile[] }> = [];
  const byRepo = new Map<string, CodeTurnChangedFile[]>();
  for (const file of files) {
    const repo = file.repository ?? "Repository";
    let bucket = byRepo.get(repo);
    if (bucket === undefined) {
      bucket = [];
      byRepo.set(repo, bucket);
      groups.push({ repository: repo, files: bucket });
    }
    bucket.push(file);
  }
  return groups;
}

/**
 * "+18 −3", leaving out a side with no lines: a new file's "−0" read as a
 * figure to check when there was nothing there.
 */
function LineCounts(props: { readonly insertions: number; readonly deletions: number }) {
  return (
    <span className="code-turn-files__counts">
      {props.insertions === 0 ? null : (
        <span className="code-turn-files__insertions">{`+${props.insertions.toLocaleString("en")}`}</span>
      )}
      {props.deletions === 0 ? null : (
        <span className="code-turn-files__deletions">{`−${props.deletions.toLocaleString("en")}`}</span>
      )}
    </span>
  );
}

/**
 * What changed in the checkout while one turn ran.
 *
 * The host compares two states of a folder, so this is an observation and never
 * an attribution: the copy says "changed while this ran", not "wrote" or
 * "created", because a file the person saved from an editor during the turn is
 * recorded exactly like one the provider wrote.
 *
 * When files carry a `repository` label (multi-repository threads), rows are
 * grouped under each repository's heading. Single-repository turns omit
 * `repository` and keep the flat list unchanged.
 */
export function CodeTurnChangedFilesCard(props: {
  readonly changedFiles: CodeTurnChangedFiles;
  readonly onReviewFile?: (path: string, checkoutId?: CodeCheckoutId) => void;
  readonly onReviewAll?: () => void;
  readonly onUndo?: () => void;
  readonly undoDisabled?: boolean;
  readonly reviewUnavailable?: string;
  readonly comparison?: "current-checkout" | "captured-turn";
}) {
  const { files, total, truncated } = props.changedFiles;
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (total === 0 && !truncated) return null;
  const shown = open ? files : files.slice(0, VISIBLE_AT_REST);
  const folded = files.length - shown.length;
  const insertions = files.reduce((sum, file) => sum + file.insertions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const grouped = files.some((file) => file.repository !== undefined);
  const renderRow = (file: CodeTurnChangedFile) => {
    const slash = file.path.lastIndexOf("/");
    const basename = slash === -1 ? file.path : file.path.slice(slash + 1);
    const { kind, glyph: KindIcon } = fileTreeKindOf(basename);
    const rowKey = file.repository === undefined ? file.path : `${file.repository}:${file.path}`;
    const pathText = (
      <>
        {slash === -1 ? null : (
          <span className="code-turn-files__directory">{file.path.slice(0, slash + 1)}</span>
        )}
        <span className="code-turn-files__name">{basename}</span>
      </>
    );
    return (
      <li className="code-turn-files__row" key={rowKey} title={file.path}>
        <KindIcon
          aria-hidden="true"
          className="code-turn-files__icon"
          data-file-kind={kind}
          size={16}
        />
        {props.onReviewFile === undefined ? (
          <span className="code-turn-files__path">{pathText}</span>
        ) : (
          <OctantButton
            type="button"
            variant="link"
            className="code-turn-files__path"
            aria-label={
              file.repository === undefined
                ? `Review ${file.path}`
                : `Review ${file.path} in ${file.repository}`
            }
            onClick={() => props.onReviewFile?.(file.path, file.checkoutId)}
          >
            {pathText}
          </OctantButton>
        )}
        {file.binary === true ? (
          <span className="code-turn-files__binary">Binary</span>
        ) : (
          <LineCounts deletions={file.deletions} insertions={file.insertions} />
        )}
      </li>
    );
  };
  const showHeaderActions =
    !truncated || props.onUndo !== undefined || props.onReviewAll !== undefined;
  return (
    <section aria-label="Files changed while this ran" className="code-turn-files">
      <header className="code-turn-files__head">
        <h3 className="code-turn-files__title">
          {total === 1 ? "1 file changed while this ran" : `${total} files changed while this ran`}
        </h3>
        {showHeaderActions ? (
          <div className="code-turn-files__head-actions">
            {/* Totals cover the rows listed, so a truncated record does not claim
                a sum it never saw. */}
            {truncated ? null : <LineCounts deletions={deletions} insertions={insertions} />}
            {props.onUndo === undefined ? null : (
              <OctantButton
                disabled={props.undoDisabled}
                onClick={props.onUndo}
                size="sm"
                type="button"
                variant="ghost"
              >
                Undo
              </OctantButton>
            )}
            {props.onReviewAll === undefined ? null : (
              <OctantButton onClick={props.onReviewAll} size="sm" type="button" variant="outline">
                Review
              </OctantButton>
            )}
          </div>
        ) : null}
      </header>
      {shown.length === 0 ? null : grouped ? (
        <div className="code-turn-files__groups" id={listId}>
          {groupByRepository(shown).map((group) => (
            <div className="code-turn-files__group" key={group.repository}>
              <h4 className="code-turn-files__repo">{group.repository}</h4>
              <ul
                aria-label={`Files changed in ${group.repository}`}
                className="code-turn-files__list"
              >
                {group.files.map(renderRow)}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <ul className="code-turn-files__list" id={listId}>
          {shown.map(renderRow)}
        </ul>
      )}
      {files.length <= VISIBLE_AT_REST ? null : (
        <OctantButton
          aria-controls={listId}
          aria-expanded={open}
          className="code-turn-files__fold"
          onClick={() => setOpen((current) => !current)}
          type="button"
          variant="link"
        >
          {open ? "Show fewer" : `Show ${folded} more`}
          <ChevronDown aria-hidden="true" data-open={open} size={12} />
        </OctantButton>
      )}
      {props.reviewUnavailable === undefined ? null : (
        <p className="code-turn-files__note" role="status">
          {props.reviewUnavailable}
        </p>
      )}
      {truncated ? (
        <p className="code-turn-files__note" role="status">
          {files.length === 0
            ? "More changed than could be listed here. Review shows the current checkout comparison."
            : props.comparison === "captured-turn"
              ? `Showing ${files.length} of ${total}. Some captured paths are omitted.`
              : `Showing ${files.length} of ${total}. Review shows the current checkout comparison.`}
        </p>
      ) : null}
    </section>
  );
}
