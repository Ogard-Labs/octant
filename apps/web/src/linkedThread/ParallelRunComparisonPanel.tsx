import "./parallel-runs.css";
import type { ParallelRunComparison, ParallelRunComparisonEntry } from "@octant/domain";
import { GitMerge } from "../ui/icons";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";

export interface ParallelRunComparisonPanelProps {
  readonly comparison: ParallelRunComparison;
  readonly busy: boolean;
  readonly message?: string;
  readonly onBringHome: (threadId: string) => void;
  readonly onRefresh: () => void;
  /** Opens an attempt's own thread from its name. */
  readonly onOpenThread?: (threadId: string, label: string) => void;
}

const STATE_TEXT: Record<ParallelRunComparisonEntry["state"], string> = {
  "no-outcome": "Not reviewed yet",
  uncommitted: "A merge would leave uncommitted changes behind",
  empty: "Nothing to bring home",
  conflicts: "Conflicts with the base branch",
  unknown: "Git could not verify a clean merge",
  ready: "Ready to bring home",
};

const FILE_TEXT = {
  committed: "Committed",
  uncommitted: "Uncommitted",
  both: "Committed and uncommitted",
};
const VISIBLE_FILES = 5;

function RunFiles({ entry }: { readonly entry: ParallelRunComparisonEntry }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const more = entry.files.length - VISIBLE_FILES;
  const shared = new Set(entry.overlappingPaths);
  const files = expanded ? entry.files : entry.files.slice(0, VISIBLE_FILES);
  return (
    <>
      <ul aria-label={`Files changed by ${entry.label}`} className="parallel-runs__files" id={id}>
        {files.map(({ path, kind }) => (
          <li key={path}>
            <code>{path}</code>
            <span>
              {FILE_TEXT[kind]}
              {shared.has(path) ? " · Shared" : ""}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <OctantButton
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          size="sm"
          type="button"
          variant="link"
        >
          {expanded
            ? "Show fewer files"
            : more === 1
              ? "Show 1 more file"
              : `Show ${more} more files`}
        </OctantButton>
      ) : null}
    </>
  );
}

/** A thread's name, which opens the thread where this surface can. */
export function LinkedThreadName(props: {
  readonly label: string;
  readonly threadId: string | undefined;
  readonly onOpen: ((threadId: string, label: string) => void) | undefined;
}) {
  const { label, onOpen, threadId } = props;
  const name = <span className="reply-card__title">{label}</span>;
  if (threadId === undefined || onOpen === undefined) return name;
  return (
    <OctantButton
      className="linked-threads__open"
      onClick={() => onOpen(threadId, label)}
      size={null}
      type="button"
      variant="link"
    >
      {name}
    </OctantButton>
  );
}

/**
 * The attempts on one task, side by side, and the one gesture that takes one.
 *
 * The panel states facts and stops: how much each attempt changed and where
 * they overlap. It does not rank them, because which attempt is better is a
 * judgement about the work rather than about its size. Bringing one home is
 * always an explicit choice, and the host decides whether it may happen.
 */
export function ParallelRunComparisonPanel(props: ParallelRunComparisonPanelProps) {
  const [confirming, setConfirming] = useState<ParallelRunComparisonEntry>();

  return (
    <section aria-label="Parallel run outcomes" className="parallel-runs">
      <header className="parallel-runs__header">
        <span>Outcomes</span>
        <OctantButton
          disabled={props.busy}
          onClick={props.onRefresh}
          size="sm"
          type="button"
          variant="ghost"
        >
          Re-read
        </OctantButton>
      </header>

      {props.comparison.contestedPaths.length === 0 ? null : (
        <p className="parallel-runs__contested">
          {props.comparison.contestedPaths.length === 1
            ? "1 file was changed by more than one attempt"
            : `${String(props.comparison.contestedPaths.length)} files were changed by more than one attempt`}
          : {props.comparison.contestedPaths.slice(0, 6).join(", ")}
          {props.comparison.contestedPaths.length > 6
            ? ` and ${props.comparison.contestedPaths.length - 6} more`
            : ""}
        </p>
      )}

      <ul className="parallel-runs__list">
        {props.comparison.entries.map((entry) => (
          <li
            aria-label={entry.label}
            className="parallel-runs__entry"
            data-state={entry.state}
            key={entry.threadId}
          >
            <div className="parallel-runs__entry-header">
              <LinkedThreadName
                label={entry.label}
                onOpen={props.onOpenThread}
                threadId={entry.threadId}
              />
              <span className="parallel-runs__entry-state">{STATE_TEXT[entry.state]}</span>
            </div>
            {entry.state === "no-outcome" ? null : (
              <p className="parallel-runs__entry-facts">
                {entry.commits === 1 ? "1 commit" : `${String(entry.commits)} commits`} ·{" "}
                {entry.changedPaths === 1 ? "1 file" : `${String(entry.changedPaths)} files`}
                {entry.overlappingPaths.length === 0
                  ? ""
                  : ` · ${String(entry.overlappingPaths.length)} also changed elsewhere`}
              </p>
            )}
            {entry.files.length > 0 ? <RunFiles entry={entry} /> : null}
            {entry.state !== "ready" ? null : confirming === entry ? (
              <div className="parallel-runs__confirm">
                <span>Merge this attempt into the Project&rsquo;s checkout?</span>
                <span className="reply-card__answers">
                  <OctantButton
                    disabled={props.busy}
                    onClick={() => setConfirming(undefined)}
                    type="button"
                    variant="secondary"
                  >
                    Cancel
                  </OctantButton>
                  <OctantButton
                    disabled={props.busy}
                    onClick={() => {
                      props.onBringHome(entry.threadId);
                      setConfirming(undefined);
                    }}
                    type="button"
                  >
                    Merge it
                  </OctantButton>
                </span>
              </div>
            ) : (
              <OctantButton
                disabled={props.busy}
                onClick={() => setConfirming(entry)}
                type="button"
                variant="secondary"
              >
                <GitMerge aria-hidden="true" size={16} />
                Bring it home
              </OctantButton>
            )}
          </li>
        ))}
      </ul>

      {props.message === undefined ? null : (
        <p className="parallel-runs__message" role="status">
          {props.message}
        </p>
      )}
    </section>
  );
}
