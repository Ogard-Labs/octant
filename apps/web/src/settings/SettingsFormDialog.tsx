import { useId, type FormEvent, type ReactNode, type RefObject } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantFieldGroup } from "../ui/base/OctantField";

export interface SettingsFormDialogProps {
  readonly open: boolean;
  /** The dialog's title, also its accessible name and the form's. */
  readonly title: string;
  /** One sentence under the title. */
  readonly description?: ReactNode;
  readonly submitLabel: string;
  readonly submitDisabled?: boolean;
  /**
   * Why the acting answer is held back, in one line at the footer's leading
   * edge while `submitDisabled` holds it. A held answer with no reason beside
   * it left a person guessing what the form wanted.
   */
  readonly reason?: ReactNode;
  /** Holds both answers while a change is on its way. */
  readonly pending?: boolean;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onClose: () => void;
  /**
   * The fields, one under the other in one column. A field's own problem is
   * its `OctantFieldError` under it, with the field marked invalid.
   */
  readonly children: ReactNode;
  /**
   * What went wrong with the whole answer (a refusal from the computer, a save
   * that failed), above the answers and read out as it appears. A wrong value
   * in one field is said under that field instead.
   */
  readonly problem?: ReactNode;
  /** Where focus goes back to when the dialog closes, for a dialog its opener outlives. */
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

/**
 * A Settings form that opens on demand, on the shared dialog parts: the title
 * block, the fields on one column, then the footer with Cancel and the acting
 * answer last and the reason a held answer waits at its leading edge. Forms
 * that stood open on the page (a speech voice, an agent grant, a pairing code,
 * a cloud machine) put their fields at whatever column the row's control fell
 * on, and every one of them was always open.
 */
export function SettingsFormDialog(props: SettingsFormDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const held = props.pending !== true && props.submitDisabled === true;
  const reason = held ? props.reason : undefined;
  const hasReason = reason !== undefined && reason !== null && reason !== false;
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
        <OctantDialogHeader
          title={props.title}
          titleId={titleId}
          {...(props.description === undefined
            ? {}
            : { description: props.description, descriptionId })}
        />
        <OctantFieldGroup className="settings-form-dialog__fields">
          {props.children}
        </OctantFieldGroup>
        <div aria-live="polite" className="settings-form-dialog__problem">
          {props.problem}
        </div>
        <OctantDialogFooter {...(hasReason ? { reason, reasonId } : {})}>
          <OctantButton
            disabled={props.pending}
            onClick={props.onClose}
            type="button"
            variant="secondary"
          >
            Cancel
          </OctantButton>
          <OctantButton
            {...(hasReason ? { "aria-describedby": reasonId } : {})}
            disabled={props.pending === true || props.submitDisabled === true}
            type="submit"
          >
            {props.submitLabel}
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}
