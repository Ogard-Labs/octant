import "../styles/project-folder-fields.css";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { homeRelativePath } from "../lib/homeRelativePath";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { X } from "../ui/icons";

export type PromoteScratchDialogOutcome =
  | { readonly status: "promoted" }
  | { readonly status: "refused"; readonly message: string };

export interface PromoteScratchProjectDialogProps {
  readonly projectType?: "work" | "code";
  /** Pre-filled name derived from the thread or scratch Project title. */
  readonly initialName: string;
  /** Canonical path of the scratch folder on this host, shown quietly for orientation. */
  readonly folderPath?: string;
  readonly onPromote: (
    name: string,
    initializeGit: boolean,
  ) => Promise<PromoteScratchDialogOutcome>;
  readonly onClose: () => void;
}

/**
 * Keeps the scratch folder and its Project type. Initialise Git starts off by
 * default and runs `git init` on the host before promotion is journaled.
 */
export function PromoteScratchProjectDialog(props: PromoteScratchProjectDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const nameId = useId();
  const gitId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const [name, setName] = useState(props.initialName);
  const [initializeGit, setInitializeGit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const projectLabel = props.projectType === "code" ? "Code" : "Work";

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function requestClose(): void {
    if (submitting) return;
    props.onClose();
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const normalized = name.trim();
    if (normalized === "" || submitting) return;
    setSubmitting(true);
    setRefusal(undefined);
    try {
      const outcome = await props.onPromote(normalized, initializeGit);
      if (!alive.current) return;
      if (outcome.status === "promoted") {
        props.onClose();
      } else {
        setRefusal(outcome.message);
      }
    } catch {
      if (!alive.current) return;
      setRefusal("The Project could not be created. Nothing changed; try again.");
    } finally {
      if (alive.current) setSubmitting(false);
    }
  }

  return (
    <OctantDialog
      className="project-dialog"
      describedBy={descriptionId}
      initialFocus={nameInputRef}
      label="Turn into project"
      labelledBy={titleId}
      onClose={requestClose}
      open
      popupId="promote-scratch-project-dialog"
    >
      <div className="project-dialog__header">
        <div>
          <h1 id={titleId}>Turn into project</h1>
        </div>
        <OctantButton
          aria-label="Close Turn into project"
          disabled={submitting}
          onClick={requestClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      <p id={descriptionId}>
        Keep this folder and its history as a {projectLabel} Project
        {props.folderPath === undefined ? "." : ` (${homeRelativePath(props.folderPath)}).`}
      </p>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <label htmlFor={nameId}>Project name</label>
        <OctantInput
          autoFocus
          disabled={submitting}
          id={nameId}
          onChange={(event) => setName(event.target.value)}
          placeholder="Untitled Project"
          ref={nameInputRef}
          required
          value={name}
        />
        <label className="project-dialog__git-init" htmlFor={gitId}>
          <OctantCheckbox
            checked={initializeGit}
            disabled={submitting}
            id={gitId}
            onChange={(event) => setInitializeGit(event.target.checked)}
          />
          <span>Initialise Git</span>
        </label>
        {refusal === undefined ? null : <OctantAlert tone="danger">{refusal}</OctantAlert>}
        <div className="project-dialog__actions">
          <OctantButton
            disabled={submitting}
            onClick={requestClose}
            type="button"
            variant="outline"
          >
            Cancel
          </OctantButton>
          <OctantButton disabled={submitting || name.trim() === ""} type="submit">
            Turn into project
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
