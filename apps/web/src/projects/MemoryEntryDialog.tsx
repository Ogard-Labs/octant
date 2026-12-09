import "../styles/project-memory.css";
import type { MemoryEntryId, MemoryKind } from "@octant/contracts/projects";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";

type MemoryEntryDialogMode =
  | { readonly kind: "create" }
  | { readonly kind: "supersede"; readonly entryId: MemoryEntryId; readonly content: string }
  | { readonly kind: "retract"; readonly entryId: MemoryEntryId; readonly content: string };

export interface MemoryEntryDialogProps {
  readonly busy: boolean;
  readonly mode: MemoryEntryDialogMode;
  readonly onClose: () => void;
  readonly onCreate: (kind: MemoryKind, content: string) => Promise<boolean>;
  readonly onRetract: (entryId: MemoryEntryId, reason: string) => Promise<boolean>;
  readonly onSupersede: (entryId: MemoryEntryId, content: string) => Promise<boolean>;
}

export function MemoryEntryDialog(props: MemoryEntryDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const [kind, setKind] = useState<MemoryKind>("decision");
  const [value, setValue] = useState("");
  const title =
    props.mode.kind === "create"
      ? "Add Project memory"
      : props.mode.kind === "supersede"
        ? "Replace Project memory"
        : "Retract Project memory";

  function requestClose() {
    if (props.busy) return;
    props.onClose();
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    const normalized = value.trim();
    if (normalized === "" || props.busy) return;
    const succeeded =
      props.mode.kind === "create"
        ? await props.onCreate(kind, normalized)
        : props.mode.kind === "supersede"
          ? await props.onSupersede(props.mode.entryId, normalized)
          : await props.onRetract(props.mode.entryId, normalized);
    if (succeeded) props.onClose();
  }

  return (
    <OctantDialog
      className="project-dialog memory-entry-dialog"
      describedBy={descriptionId}
      label={title}
      labelledBy={titleId}
      onClose={requestClose}
      open
      popupId="memory-entry-dialog"
    >
      <div className="project-dialog__header">
        <div>
          <span>Approved context</span>
          <h1 id={titleId}>{title}</h1>
        </div>
        <OctantButton
          aria-label={`Close ${title}`}
          disabled={props.busy}
          onClick={requestClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      <p id={descriptionId}>
        {props.mode.kind === "create"
          ? "Choose exactly what this Project may remember. Nothing is guessed from conversations."
          : props.mode.kind === "supersede"
            ? "The original entry stays in the audit history. The replacement is a new entry."
            : "Retracting keeps the original text and records your reason in the audit history."}
      </p>
      {props.mode.kind === "create" ? (
        <label>
          Memory kind
          <OctantSelectField
            onValueChange={(value) => setKind(value as MemoryKind)}
            options={[
              { id: "decision", label: "Decision" },
              { id: "fact", label: "Fact" },
              { id: "preference", label: "Preference" },
              { id: "summary", label: "Summary" },
              { id: "outcome", label: "Outcome" },
            ]}
            value={kind}
          />
        </label>
      ) : (
        <blockquote className="memory-entry-dialog__original">{props.mode.content}</blockquote>
      )}
      <form noValidate onSubmit={(event) => void submit(event)}>
        <label>
          {props.mode.kind === "create"
            ? "Memory content"
            : props.mode.kind === "supersede"
              ? "Replacement content"
              : "Retraction reason"}
          <OctantTextarea
            autoFocus
            onChange={(event) => setValue(event.target.value)}
            required
            rows={5}
            value={value}
          />
        </label>
        <div className="project-dialog__actions">
          <OctantButton
            disabled={props.busy}
            onClick={requestClose}
            type="button"
            variant="outline"
          >
            Cancel
          </OctantButton>
          <OctantButton disabled={props.busy || value.trim() === ""} type="submit">
            {props.mode.kind === "create"
              ? "Add memory"
              : props.mode.kind === "supersede"
                ? "Replace memory"
                : "Confirm retraction"}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
