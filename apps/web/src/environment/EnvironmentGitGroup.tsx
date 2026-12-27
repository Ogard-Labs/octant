import type { CodeEnvironmentObservation } from "@octant/contracts";
import { FileText, ReviewDiff, Plus, TriangleAlert } from "../ui/icons";
import type { ReactNode, Ref } from "react";
import type { CodeEnvironmentControllerStatus } from "./useCodeEnvironmentController";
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
  readonly observation?: CodeEnvironmentObservation | undefined;
  readonly status: CodeEnvironmentControllerStatus;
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
  const opens = props.onOpenChanges !== undefined && props.observation.changes !== "clean";
  return (
    <>
      <EnvironmentRow
        ariaLabel={`Changes, ${reading.spoken}${opens ? ". Open Review" : ""}`}
        {...(opens ? { onClick: props.onOpenChanges } : {})}
        detail={reading.value}
        icon={ReviewDiff}
        label="Changes"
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

/**
 * What the working tree has changed, in the units a reader acts on: the files,
 * then the lines. The lines stand only where the host measured some: a binary
 * file has none, and "+0 −0" beside "3 files" read as nothing changed.
 */
export function changesReading(
  observation: Extract<CodeEnvironmentObservation, { readonly status: "ready" }>,
): { readonly value: ReactNode; readonly spoken: string } {
  if (observation.changes === "clean") return { value: "None", spoken: "none" };
  const { changedFileCount, insertions, deletions } = observation;
  const files =
    changedFileCount === undefined || changedFileCount === 0
      ? undefined
      : counted(changedFileCount, "file", "files");
  const lines =
    insertions === undefined || deletions === undefined || (insertions === 0 && deletions === 0)
      ? undefined
      : { insertions, deletions };
  if (lines === undefined) {
    return files === undefined
      ? { value: "Uncommitted", spoken: "uncommitted" }
      : { value: files, spoken: files };
  }
  return {
    value: (
      <>
        {files === undefined ? null : `${files} `}
        <span className="environment-diffstat">
          <DiffStat additions={lines.insertions} deletions={lines.deletions} />
        </span>
      </>
    ),
    spoken: [
      ...(files === undefined ? [] : [files]),
      `${counted(lines.insertions, "line", "lines")} added`,
      `${counted(lines.deletions, "line", "lines")} removed`,
    ].join(", "),
  };
}

function WayOut(props: Pick<EnvironmentGitGroupProps, "action">) {
  if (props.action === undefined) return null;
  return <EnvironmentRow icon={Plus} label={props.action.label} onClick={props.action.onClick} />;
}
