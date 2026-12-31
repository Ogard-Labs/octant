import { useId, useState } from "react";
import "../styles/project-folder-fields.css";
import "../styles/worktree-launch.css";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { branchNameProblem } from "./branchNameProblem";

/** What the host answered for one move, as this dialog shows it. */
export type MoveToWorktreeAnswer =
  | { readonly status: "moved"; readonly branch: string }
  | { readonly status: "refused"; readonly message: string };

export interface MoveToWorktreeDialogProps {
  /** Where the thread works now: the checkout it shares with the Project. */
  readonly sourceLabel: string;
  readonly onMove: (branchName: string | undefined) => Promise<MoveToWorktreeAnswer>;
  readonly onClose: () => void;
}

/**
 * Moves this thread off the checkout it shares onto a worktree of its own.
 * The host copies the uncommitted changes and leaves the source as it was, so
 * the dialog says so before and after: the move is never silent, and nothing
 * is discarded here. The branch name is optional; the host names one when it
 * is left empty. A name Git would refuse is said under the field and holds
 * Move back, rather than going to the host to be refused there.
 */
export function MoveToWorktreeDialog(props: MoveToWorktreeDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const branchId = useId();
  const errorId = useId();
  const reasonId = useId();
  const [branch, setBranch] = useState("");
  const [left, setLeft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<MoveToWorktreeAnswer>();
  const problem = branchNameProblem(branch.trim());
  // A name that only stops short ("feature/") is said wrong once the person
  // leaves the field; one Git can never take is said at once.
  const shownProblem = problem !== undefined && (left || !problem.unfinished) ? problem : undefined;

  async function move(): Promise<void> {
    if (busy) return;
    if (problem !== undefined) {
      setLeft(true);
      return;
    }
    setBusy(true);
    try {
      const trimmed = branch.trim();
      setAnswer(await props.onMove(trimmed === "" ? undefined : trimmed));
    } catch {
      setAnswer({ status: "refused", message: "The move could not be started." });
    } finally {
      setBusy(false);
    }
  }

  const moved = answer?.status === "moved" ? answer : undefined;
  return (
    <OctantDialog
      className="project-dialog move-to-worktree"
      describedBy={descriptionId}
      label="Move to a new worktree"
      labelledBy={titleId}
      onClose={() => {
        if (!busy) props.onClose();
      }}
      open
      popupId="move-to-worktree-dialog"
    >
      <OctantDialogHeader title="Move to a new worktree" titleId={titleId} />
      {moved === undefined ? (
        <>
          {/* The decision in two lines; the rest waits under What happens, so
              one choice is not a five-line paragraph. */}
          <p id={descriptionId}>
            This thread moves to a worktree of its own on a new branch, with its uncommitted
            changes.
          </p>
          <OctantCollapsible
            className="move-to-worktree__more"
            summary="What happens"
            summaryClassName="text-sm text-(--oct-muted)"
          >
            <p>
              The changes are copied there, and {props.sourceLabel} keeps them as they are. The
              current session ends; the next message continues this conversation.
            </p>
          </OctantCollapsible>
          <div className="move-to-worktree__field">
            <label className="project-dialog__field-label" htmlFor={branchId}>
              Branch (optional)
            </label>
            <OctantInput
              aria-describedby={shownProblem === undefined ? undefined : errorId}
              aria-invalid={shownProblem === undefined ? undefined : true}
              disabled={busy}
              id={branchId}
              onBlur={() => setLeft(true)}
              onChange={(event) => setBranch(event.target.value)}
              placeholder="Named for you when left empty"
              type="text"
              value={branch}
            />
            {shownProblem === undefined ? null : (
              <OctantFieldError id={errorId}>{shownProblem.message}</OctantFieldError>
            )}
          </div>
          {answer?.status === "refused" ? (
            <OctantAlert tone="danger">{answer.message}</OctantAlert>
          ) : null}
        </>
      ) : (
        <p id={descriptionId} role="status">
          Moved to worktree {moved.branch}. Your changes were copied; {props.sourceLabel} still has
          them, and Octant does not remove them there.
        </p>
      )}
      <OctantDialogFooter
        reason={
          moved === undefined && shownProblem !== undefined
            ? "Fix the branch name to move."
            : undefined
        }
        reasonId={reasonId}
      >
        <OctantButton disabled={busy} onClick={props.onClose} type="button" variant="secondary">
          {moved === undefined ? "Cancel" : "Close"}
        </OctantButton>
        {moved === undefined ? (
          <OctantButton
            aria-describedby={shownProblem === undefined ? undefined : reasonId}
            disabled={busy || shownProblem !== undefined}
            onClick={() => void move()}
            type="button"
            variant="solid"
          >
            Move
          </OctantButton>
        ) : null}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
