import { useId, type FormEvent, type ReactNode, type RefObject } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantFieldGroup } from "../ui/base/OctantField";

export interface SettingsFormDialogProps {
  readonly open: boolean;
  /** The dialog's title, also its accessible name and the form's. */
  readonly title: string;
  /** One sentence under the title. */
  readonly description?: ReactNode;
  readonly submitLabel: string;
  readonly submitDisabled?: boolean;
  /** Holds both answers while a change is on its way. */
  readonly pending?: boolean;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onClose: () => void;
  /** The fields, one under the other in one column. */
  readonly children: ReactNode;
  /** What went wrong, under the fields, read out as it appears. */
  readonly problem?: ReactNode;
  /** Where focus goes back to when the dialog closes, for a dialog its opener outlives. */
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

/**
 * A Settings form that opens on demand: the title, the fields on one column,
 * then Cancel and the acting answer last. Forms that stood open on the page
 * (a speech voice, an agent grant, a pairing code, a cloud machine) put their
 * fields at whatever column the row's control fell on, and every one of them
 * was always open.
 */
export function SettingsFormDialog(props: SettingsFormDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <OctantDialog
      className="settings-form-dialog"
      {...(props.description === undefined ? {} : { describedBy: descriptionId })}
      label={props.title}
      labelledBy={titleId}
      onClose={() => {
        if (props.pending !== true) props.onClose();
      }}
      open={props.open}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <form
        aria-labelledby={titleId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit(event);
        }}
      >
        <h2 className="octant-dialog__title" id={titleId}>
          {props.title}
        </h2>
        {props.description === undefined ? null : (
          <p className="octant-confirmation__description" id={descriptionId}>
            {props.description}
          </p>
        )}
        <OctantFieldGroup className="settings-form-dialog__fields">
          {props.children}
        </OctantFieldGroup>
        <div aria-live="polite" className="settings-form-dialog__problem">
          {props.problem}
        </div>
        <div className="octant-dialog__actions">
          <OctantButton
            disabled={props.pending}
            onClick={props.onClose}
            type="button"
            variant="outline"
          >
            Cancel
          </OctantButton>
          <OctantButton
            disabled={props.pending === true || props.submitDisabled === true}
            type="submit"
          >
            {props.submitLabel}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}
