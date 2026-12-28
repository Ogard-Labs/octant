import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";

export type UnsavedFileChoice = "save" | "discard" | "cancel";

/**
 * Asks what to do with a file's unsaved edits as its tab closes. Cancel is the
 * default and the Escape answer, so closing the dialog never loses anything.
 * When a save already failed, `failure` says so before the question repeats.
 */
export function UnsavedFileDialog(props: {
  readonly name: string;
  readonly failure?: string;
  readonly onChoose: (choice: UnsavedFileChoice) => void;
}) {
  return (
    <OctantConfirmDialog
      alternateLabel="Don't save"
      confirmLabel="Save"
      {...(props.failure === undefined
        ? {}
        : { details: <OctantAlert tone="warning">{props.failure}</OctantAlert> })}
      onAlternate={() => props.onChoose("discard")}
      onCancel={() => props.onChoose("cancel")}
      onConfirm={() => props.onChoose("save")}
      title={`Save changes to ${props.name}?`}
    >
      {"Your edits will be lost if you don't save them."}
    </OctantConfirmDialog>
  );
}
