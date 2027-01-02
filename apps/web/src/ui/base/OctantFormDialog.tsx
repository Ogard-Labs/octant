import { useId } from "react";
import { OctantButton } from "./OctantButton";
import type { OctantAnswerDialogProps } from "./OctantConfirmDialog";
import { OctantDialog } from "./OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "./OctantDialogParts";
import "./octant-form-dialog.css";

export interface OctantFormDialogProps extends OctantAnswerDialogProps {
  /** What the dialog is for, as a name or a phrase: "New account profile". */
  readonly title: string;
  /** "Close" once the work is done or under way; before that the way out is Cancel. */
  readonly cancelLabel?: string;
  /** Why `confirmDisabled` holds the answer back, in one line at the footer's leading edge. */
  readonly confirmReason?: string | undefined;
  /** The answer cannot be taken back, so it is the filled red one, as a question's is. */
  readonly destructive?: boolean;
}

/**
 * A dialog that asks for input or walks through a review: the shared title, a
 * sentence on what it is for, fields that scroll, and answers that stay in
 * view. Such forms were once built on the confirm, so a question's narrow
 * width and its focus on Cancel met a page of fields.
 */
export function OctantFormDialog(props: OctantFormDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  return (
    <OctantDialog
      open
      className="octant-form-dialog"
      label={props.title}
      labelledBy={titleId}
      describedBy={descriptionId}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
      onClose={() => {
        if (!props.pending) props.onCancel();
      }}
    >
      <OctantDialogHeader
        description={props.children}
        descriptionId={descriptionId}
        title={props.title}
        titleId={titleId}
      />
      {props.details === undefined ? null : (
        <div className="octant-form-dialog__body">{props.details}</div>
      )}
      <OctantDialogFooter reason={props.confirmReason} reasonId={reasonId}>
        <OctantButton
          disabled={props.pending}
          onClick={props.onCancel}
          type="button"
          variant="secondary"
        >
          {props.cancelLabel ?? "Cancel"}
        </OctantButton>
        <OctantButton
          {...(props.confirmReason === undefined ? {} : { "aria-describedby": reasonId })}
          disabled={props.pending || props.confirmDisabled}
          onClick={props.onConfirm}
          type="button"
          variant={props.destructive === true ? "danger" : "default"}
        >
          {props.confirmLabel}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
