import type { ActiveMemoryEntry, ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantSelectField } from "../ui/base/OctantSelect";

export interface MemoryTransferDialogProps {
  readonly busy: boolean;
  readonly destinations: ReadonlyArray<ProjectSummary>;
  readonly entry: ActiveMemoryEntry;
  readonly onClose: () => void;
  readonly onTransfer: (
    entryId: ActiveMemoryEntry["id"],
    destinationId: ProjectId,
  ) => Promise<boolean>;
}

export function MemoryTransferDialog(props: MemoryTransferDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const [destination, setDestination] = useState<ProjectId | "">("");

  function requestClose() {
    if (props.busy) return;
    props.onClose();
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (destination === "" || props.busy) return;
    if (await props.onTransfer(props.entry.id, destination)) props.onClose();
  }

  return (
    <OctantDialog
      className="project-dialog memory-transfer-dialog"
      describedBy={descriptionId}
      label="Transfer Project memory"
      labelledBy={titleId}
      onClose={requestClose}
      open
      popupId="memory-transfer-dialog"
    >
      <div className="project-dialog__header">
        <div>
          <span>Independent copy</span>
          <h1 id={titleId}>Transfer Project memory</h1>
        </div>
        <OctantButton
          aria-label="Close Transfer Project memory"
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
        The destination gets the selected content and a fixed record of where it came from. Later
        source changes do not alter it.
      </p>
      <blockquote className="memory-entry-dialog__original">{props.entry.content}</blockquote>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <label>
          Destination Project
          <OctantSelectField
            onValueChange={(value) => setDestination(value as ProjectId)}
            options={[
              { id: "", label: "Choose an active Project" },
              ...props.destinations.map((project) => ({
                id: project.id,
                label: project.name,
              })),
            ]}
            value={destination}
          />
        </label>
        {props.destinations.length === 0 ? (
          <p className="project-dialog__status">No other active Projects can receive this entry.</p>
        ) : null}
        <div className="project-dialog__actions">
          <OctantButton
            disabled={props.busy}
            onClick={requestClose}
            type="button"
            variant="outline"
          >
            Cancel
          </OctantButton>
          <OctantButton disabled={props.busy || destination === ""} type="submit">
            Transfer memory
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
