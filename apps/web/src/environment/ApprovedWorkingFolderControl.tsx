import { OctantAlert } from "../ui/base/OctantAlert";
import {
  decodeThreadWorkingDirectory,
  type ApprovedWorkingFolder,
  type ThreadWorkingFolderChoice,
} from "@octant/contracts";
import { ChevronDown, FolderTree } from "../ui/icons";
import { useId, useState } from "react";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";

/**
 * Which approved folder a new task works in, and the subfolder inside it: one
 * chip in the start screen's context row that opens the two fields over the
 * page. Drawn as an open form in that row, it put a select, a labelled input
 * and a paragraph between the person and the prompt.
 */
export function ApprovedWorkingFolderControl(props: {
  readonly folders: ReadonlyArray<ApprovedWorkingFolder>;
  readonly value: ThreadWorkingFolderChoice;
  readonly onChange: (choice: ThreadWorkingFolderChoice) => void;
  readonly code: boolean;
  /**
   * Draw the fields in place with a "Subfolder" label, for a panel that is
   * already the popup, instead of a chip that opens them.
   */
  readonly inline?: boolean;
  readonly rejected: string | undefined;
  readonly onReject: (path: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const valid = props.rejected === undefined;
  const selected = props.folders.find((folder) => folder.id === props.value.workingFolderId);
  const subfolder = String(props.value.workingDirectory);
  const shown = props.rejected ?? subfolder;
  const chipLabel =
    selected === undefined
      ? "Folder unavailable"
      : shown === "."
        ? selected.label
        : `${selected.label} / ${shown}`;
  // The note under the field. Inline, in the Where panel, it is one line in one
  // slot, so a refusal takes the slot's place instead of adding a block.
  const note =
    !valid && props.inline === true
      ? "Use . or a relative subfolder without .. before starting."
      : selected === undefined
        ? "Working folder unavailable. Choose a current Project folder."
        : selected.kind === "extra" && props.code
          ? "This folder is shared. Git, changed files and Review cover only the main checkout."
          : props.inline === true || props.code
            ? "Use . for the whole folder, or a path inside it."
            : "Provider, terminal, saved actions and new artifacts use this folder. Choose another root in a new thread.";
  const fields = (
    <div className="working-directory-control">
      {props.inline === true && props.folders.length < 2 ? null : (
        <OctantSelectField
          aria-label="Thread working folder"
          value={props.value.workingFolderId}
          options={props.folders.map((folder) => ({ id: folder.id, label: folder.label }))}
          onValueChange={(value) => {
            const folder = props.folders.find((candidate) => candidate.id === value);
            if (folder === undefined) return;
            props.onChange({
              workingFolderId: folder.id,
              workingDirectory: decodeThreadWorkingDirectory("."),
            });
          }}
        />
      )}
      <label htmlFor={id}>
        {props.inline === true ? "Subfolder" : "Subfolder within working folder"}
      </label>
      <OctantInput
        id={id}
        key={String(props.value.workingFolderId)}
        defaultValue={shown}
        onChange={(event) => {
          try {
            const directory = decodeThreadWorkingDirectory(event.currentTarget.value);
            props.onChange({ ...props.value, workingDirectory: directory });
            event.currentTarget.setCustomValidity("");
          } catch {
            props.onReject(event.currentTarget.value);
            event.currentTarget.setCustomValidity("Use . or a relative subfolder without ..");
          }
        }}
      />
      {!valid && props.inline !== true ? (
        <OctantAlert tone="danger">Before you start, use . or a subfolder without ..</OctantAlert>
      ) : null}
      <small
        {...(!valid && props.inline === true ? { "data-invalid": true, role: "alert" } : {})}
        title={note}
      >
        {note}
      </small>
    </div>
  );
  if (props.inline === true) return fields;
  return (
    <OctantPopover
      className="working-folder-popover"
      onOpenChange={setOpen}
      open={open}
      title="Working folder"
      trigger={
        <>
          <FolderTree aria-hidden="true" size={16} />
          {/* Said in words too: the danger ink alone is colour, and the alert
              that explains it is inside the closed popup. */}
          <span>{valid ? chipLabel : `${chipLabel} · not usable`}</span>
          <ChevronDown aria-hidden="true" size={12} />
        </>
      }
      triggerClassName="composer-tray__item working-folder-chip"
      {...(valid ? {} : { triggerDataAttributes: { "data-invalid": true } })}
      triggerLabel={
        valid
          ? `Working folder: ${chipLabel}`
          : `Working folder: ${chipLabel}, not a usable subfolder`
      }
    >
      {fields}
    </OctantPopover>
  );
}
