import { useId, useState } from "react";
import type { LinkedIssueRef, ThreadLinkedIssue } from "@octant/contracts";
import { linkedIssueLabel } from "@octant/domain/tracker-issue-write-policy";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";

export interface LinkedIssuesDialogProps {
  readonly linkedIssues: ReadonlyArray<ThreadLinkedIssue>;
  /** Links one issue; answers the refusal to show, or undefined once linked. */
  readonly onLink: (reference: string) => Promise<string | undefined>;
  readonly onUnlink: (issue: LinkedIssueRef) => Promise<string | undefined>;
  readonly onClose: () => void;
}

/**
 * The issues this thread works on: the ones its pull request names as fixed,
 * and the ones Octant keeps current when the Project asks. The dialog says
 * both, since linking is what grants them. An agent may also change issues
 * that are not linked, as its Project's switch decides.
 */
export function LinkedIssuesDialog(props: LinkedIssuesDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const referenceId = useId();
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  async function run(change: () => Promise<string | undefined>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const refusal = await change();
      setMessage(refusal);
      if (refusal === undefined) setReference("");
    } catch {
      setMessage("Octant could not change this thread's issues.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <OctantDialog
      className="project-dialog"
      describedBy={descriptionId}
      label="Linked issues"
      labelledBy={titleId}
      onClose={() => {
        if (!busy) props.onClose();
      }}
      open
      popupId="linked-issues-dialog"
    >
      <OctantDialogHeader title="Linked issues" titleId={titleId} />
      <p id={descriptionId}>
        A pull request this thread opens names the issues linked here as fixed. When the Project
        keeps linked issues up to date, Octant moves Linear issues to In Progress, In Review and
        Done, and closes GitHub issues when their pull request merges.
      </p>
      {props.linkedIssues.length === 0 ? (
        <p>No issue is linked to this thread.</p>
      ) : (
        <ul className="linked-issues__list">
          {props.linkedIssues.map((entry) => {
            const label = linkedIssueLabel(entry.issue);
            return (
              <li className="linked-issues__row" key={label}>
                <span className="linked-issues__text">
                  <span>{label}</span>
                  {entry.source === "created-from" ? (
                    <span className="linked-issues__meta">Thread started from it</span>
                  ) : null}
                </span>
                <OctantButton
                  aria-label={`Unlink ${label}`}
                  disabled={busy}
                  onClick={() => void run(() => props.onUnlink(entry.issue))}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Unlink
                </OctantButton>
              </li>
            );
          })}
        </ul>
      )}
      <label className="project-dialog__field" htmlFor={referenceId}>
        Link an issue
        <OctantInput
          disabled={busy}
          id={referenceId}
          onChange={(event) => setReference(event.target.value)}
          placeholder="#12, owner/repo#12 or ENG-12"
          type="text"
          value={reference}
        />
      </label>
      {message === undefined ? null : <OctantAlert tone="danger">{message}</OctantAlert>}
      <OctantDialogFooter>
        <OctantButton disabled={busy} onClick={props.onClose} type="button" variant="secondary">
          Close
        </OctantButton>
        <OctantButton
          disabled={busy || reference.trim() === ""}
          onClick={() => void run(() => props.onLink(reference.trim()))}
          type="button"
          variant="solid"
        >
          Link
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
