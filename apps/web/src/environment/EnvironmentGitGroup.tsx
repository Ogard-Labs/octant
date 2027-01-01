import type { CheckoutEnvironmentObservation } from "@octant/contracts";
import { FileText, ReviewDiff, Plus, TriangleAlert } from "../ui/icons";
import type { ReactNode, Ref } from "react";
import type { CheckoutEnvironmentControllerStatus } from "./useCheckoutEnvironmentController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { DiffStat } from "../ui/DiffStat";
import { EnvironmentItem, EnvironmentRow } from "./EnvironmentGroup";

export interface EnvironmentGitGroupProps {
  /**
   * A way out of an unusable checkout. A thread whose Project was rebound can
   * never observe its own checkout again, so the panel used to state that and
   * stop — a dead end with nothing to press.
   */
  readonly action?: { readonly label: string; readonly onClick: () => void } | undefined;
  readonly errorMessage?: string | undefined;
  readonly observation?: CheckoutEnvironmentObservation | undefined;
  readonly status: CheckoutEnvironmentControllerStatus;
  /**
   * The host is still reconnecting the checkout after a restart, so nothing
   * has been read yet. The panel said "Repository unavailable" for this, the
   * words for a folder that is gone, while the workbench beside it said it was
   * connecting.
   */
  readonly connecting?: boolean | undefined;
  /**
   * The Git actions that need no reading of the checkout, at the end of the
   * row that says why there is none. A checkout that was read has them on its
   * branch's row.
   */
  readonly menu?: ReactNode;
  /** The failure block, so a parent can hand it the keyboard when a re-read fails. */
  readonly failureRef?: Ref<HTMLDivElement>;
  readonly onOpenChanges?: (() => void) | undefined;
}

/** The checkout's changes, or why there is no reading of them. */
export function EnvironmentGitGroup(props: EnvironmentGitGroupProps) {
  const reason =
    props.status === "error"
      ? (props.errorMessage ?? "Environment inspection is unavailable.")
      : props.observation?.status === "unavailable" || props.observation?.status === "failed"
        ? props.observation.reason
        : undefined;

  if (props.connecting === true || props.status === "loading") {
    return (
      <div className="environment-git-group__state" role="status">
        <EnvironmentItem>
          {props.connecting === true ? (
            <EnvironmentRow icon={ReviewDiff} label="Connecting repository…" muted />
          ) : (
            <EnvironmentRow detail="Reading" icon={ReviewDiff} label="Changes" />
          )}
          <RowMenu menu={props.menu} />
        </EnvironmentItem>
      </div>
    );
  }
  if (props.status !== "ready" || props.observation === undefined) {
    const full = reason ?? "Repository environment is unavailable.";
    return (
      <div className="environment-git-group__state" ref={props.failureRef} tabIndex={-1}>
        <UnavailableRow menu={props.menu} reason={full} />
        <WayOut action={props.action} />
      </div>
    );
  }
  if (props.observation.status !== "ready") {
    return (
      <div className="environment-git-group__state">
        <UnavailableRow menu={props.menu} reason={props.observation.reason} />
        <WayOut action={props.action} />
      </div>
    );
  }
  const reading = changesReading(props.observation);
  const opens = props.onOpenChanges !== undefined && reading.any;
  return (
    <>
      <EnvironmentRow
        ariaLabel={`Changes, ${reading.spoken}${opens ? ". Open Review" : ""}`}
        // What the lines count against stands on the row only where it fits.
        title={`Changes, ${reading.spoken}`}
        {...(opens ? { onClick: props.onOpenChanges } : {})}
        detail={reading.value}
        icon={ReviewDiff}
        label="Changes"
        {...(reading.base === undefined ? {} : { aside: `vs ${reading.base}` })}
        tool="review"
      />
      {props.observation.changes !== "clean" && props.observation.newFilesUncounted === true ? (
        <EnvironmentRow
          detail="Some new files"
          icon={FileText}
          label="Lines not counted"
          muted
          title="Octant counts the lines of up to 200 new files, 2 MB each and 8 MB in all. Review lists every file."
        />
      ) : null}
    </>
  );
}

function RowMenu(props: { readonly menu: ReactNode }) {
  if (props.menu === undefined || props.menu === null) return null;
  return <div className="environment-item__actions">{props.menu}</div>;
}

/** One muted line with the warning glyph; the full reason is its tooltip and description. */
function UnavailableRow(props: { readonly reason: string; readonly menu: ReactNode }) {
  return (
    <>
      <EnvironmentItem>
        <EnvironmentRow
          icon={TriangleAlert}
          label="Repository unavailable"
          muted
          title={props.reason}
        />
        <RowMenu menu={props.menu} />
      </EnvironmentItem>
      <OctantAlert className="visually-hidden" tone="danger">
        {props.reason}
      </OctantAlert>
    </>
  );
}

const counted = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

interface ChangesReading {
  readonly value: ReactNode;
  readonly spoken: string;
  /** What the lines are counted against, when that is the branch's base. */
  readonly base?: string;
  /** Whether Review has anything to show. */
  readonly any: boolean;
}

/**
 * The whole branch against its base where the host measured it, committed and
 * uncommitted together: a thread that commits as it goes read "None" while its
 * work was all there. An older host, a branch with no known base and a tree
 * whose edits undo its commits say what is not committed yet. The row draws the
 * lines; the branch over it counts the files.
 */
function changesReading(
  observation: Extract<CheckoutEnvironmentObservation, { readonly status: "ready" }>,
): ChangesReading {
  const clean = observation.changes === "clean";
  const branch = observation.branchChanges;
  if (branch !== undefined && (clean || branch.changedFileCount > 0)) {
    const against = ` against ${branch.baseRef}`;
    if (branch.changedFileCount === 0) {
      return { value: "None", spoken: `none${against}`, base: branch.baseRef, any: false };
    }
    const counts = countsReading(branch);
    const uncommitted = clean ? undefined : observation.changedFileCount;
    return {
      value: counts.lines ?? counts.files,
      spoken: `${counts.spoken}${against}${
        uncommitted === undefined || uncommitted === 0
          ? ""
          : `, ${counted(uncommitted, "file", "files")} not committed`
      }`,
      base: branch.baseRef,
      any: true,
    };
  }
  if (clean) return { value: "None", spoken: "none", any: false };
  const counts = countsReading(observation);
  if (counts.lines === undefined && counts.files === undefined) {
    return { value: "Uncommitted", spoken: "uncommitted", any: true };
  }
  return { value: counts.lines ?? counts.files, spoken: counts.spoken, any: true };
}

/**
 * Changes in the units a reader acts on: the files, then the lines. The lines
 * stand only where the host measured some: a binary file has none, and
 * "+0 −0" beside "3 files" read as nothing changed.
 */
function countsReading(counts: {
  readonly changedFileCount?: number | undefined;
  readonly insertions?: number | undefined;
  readonly deletions?: number | undefined;
}): { readonly files?: string; readonly lines?: ReactNode; readonly spoken: string } {
  const { changedFileCount, insertions, deletions } = counts;
  const files =
    changedFileCount === undefined || changedFileCount === 0
      ? undefined
      : counted(changedFileCount, "file", "files");
  const measured =
    insertions === undefined || deletions === undefined || (insertions === 0 && deletions === 0)
      ? undefined
      : { insertions, deletions };
  return {
    ...(files === undefined ? {} : { files }),
    ...(measured === undefined
      ? {}
      : {
          lines: (
            <span className="environment-diffstat">
              <DiffStat additions={measured.insertions} deletions={measured.deletions} />
            </span>
          ),
        }),
    spoken: [
      ...(files === undefined ? [] : [files]),
      ...(measured === undefined
        ? []
        : [
            `${counted(measured.insertions, "line", "lines")} added`,
            `${counted(measured.deletions, "line", "lines")} removed`,
          ]),
    ].join(", "),
  };
}

function WayOut(props: Pick<EnvironmentGitGroupProps, "action">) {
  if (props.action === undefined) return null;
  return <EnvironmentRow icon={Plus} label={props.action.label} onClick={props.action.onClick} />;
}
