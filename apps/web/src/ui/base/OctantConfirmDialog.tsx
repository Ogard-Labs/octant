import { useId, useRef, type ReactNode, type RefObject } from "react";
import { OctantButton } from "./OctantButton";
import { OctantDialog } from "./OctantDialog";

/** Ordinary confirmation only; callers retain their existing authority checks. */
export function OctantConfirmDialog(props: {
  readonly title: string;
  readonly children: ReactNode;
  readonly details?: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly destructive?: boolean;
  readonly pending?: boolean;
  /** Holds the confirm back while the caller shows, in `details`, why. */
  readonly confirmDisabled?: boolean;
  /** A third answer between Cancel and the confirm, such as "Move threads first…". */
  readonly alternateLabel?: string;
  readonly onAlternate?: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  /** Mounts the dialog outside `body`, where an inert page cannot reach it. */
  readonly portalContainer?: HTMLElement | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  // The popup renders through a portal that mounts after this component, so
  // Cancel is not in the document during this component's first commit. The
  // dialog's initialFocus moves focus there on the next animation frame.
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <OctantDialog
      open
      className="octant-confirmation"
      label={props.title}
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocus={cancel}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
      {...(props.portalContainer === undefined ? {} : { portalContainer: props.portalContainer })}
      onClose={() => {
        if (!props.pending) props.onCancel();
      }}
    >
      <h2 className="octant-confirmation__title" id={titleId}>
        {props.title}
      </h2>
      <p className="octant-confirmation__description" id={descriptionId}>
        {props.children}
      </p>
      {props.details === undefined ? null : (
        <div className="octant-confirmation__details">{props.details}</div>
      )}
      <div className="octant-dialog__actions">
        <OctantButton
          ref={cancel}
          disabled={props.pending}
          onClick={props.onCancel}
          type="button"
          variant="outline"
        >
          {props.cancelLabel ?? "Cancel"}
        </OctantButton>
        {props.alternateLabel === undefined || props.onAlternate === undefined ? null : (
          <OctantButton
            disabled={props.pending}
            onClick={props.onAlternate}
            type="button"
            variant="outline"
          >
            {props.alternateLabel}
          </OctantButton>
        )}
        <OctantButton
          disabled={props.pending || props.confirmDisabled}
          onClick={props.onConfirm}
          type="button"
          variant={props.destructive ? "destructive" : "default"}
        >
          {props.confirmLabel}
        </OctantButton>
      </div>
    </OctantDialog>
  );
}
