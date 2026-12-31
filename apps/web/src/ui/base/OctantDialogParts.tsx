import type { ReactNode, Ref } from "react";
import { X } from "../icons";
import { cn } from "../shadcn/utils";
import { OctantIconButton } from "./OctantButton";

export interface OctantDialogHeaderProps {
  readonly title: ReactNode;
  /** Pass the same id to the dialog's `labelledBy`. */
  readonly titleId: string;
  /** Lets the dialog start at its title, where there is something to read before the first field. */
  readonly titleRef?: Ref<HTMLHeadingElement>;
  /** At most one line under the title saying what the dialog is for. */
  readonly description?: ReactNode;
  /** Pass the same id to the dialog's `describedBy`. */
  readonly descriptionId?: string;
  /**
   * Draws the close mark at the end of the title's line. Only for a dialog
   * with no dismissing answer in its footer: where Cancel or Close stands
   * there, a second way out in the corner is one too many.
   */
  readonly onClose?: () => void;
  readonly closeDisabled?: boolean;
  readonly className?: string;
}

/**
 * The one title block: the dialog title role at the popup's 16px inset and an
 * optional line in the detail role under it. Dialog families once drew their
 * own (a 20px line 18px down, a 24px line 16px down), so titles stood at three
 * heights from one dialog to the next.
 */
export function OctantDialogHeader(props: OctantDialogHeaderProps) {
  return (
    <div className={cn("octant-dialog__header", props.className)}>
      <div className="octant-dialog__head">
        <h2
          className="octant-dialog__title"
          id={props.titleId}
          {...(props.titleRef === undefined ? {} : { ref: props.titleRef, tabIndex: -1 })}
        >
          {props.title}
        </h2>
        {props.onClose === undefined ? null : (
          <OctantIconButton
            className="octant-dialog__close"
            disabled={props.closeDisabled}
            label="Close"
            onClick={props.onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
      </div>
      {props.description === undefined ? null : (
        <p className="octant-dialog__description" id={props.descriptionId}>
          {props.description}
        </p>
      )}
    </div>
  );
}

export interface OctantDialogFooterProps {
  /** The answers: the dismissing one first, the acting one last and solid. */
  readonly children: ReactNode;
  /**
   * Why the acting answer is held back, in one line at the footer's leading
   * edge. Give it only while the answer is disabled, and point the answer's
   * `aria-describedby` at `reasonId`.
   */
  readonly reason?: ReactNode;
  readonly reasonId?: string;
  /** Something else that belongs to the footer's leading edge, such as a page count. */
  readonly leading?: ReactNode;
  readonly className?: string;
}

/**
 * The one footer: answers in one row at the trailing edge, 16px under the
 * body, with the reason a held answer waits at the leading edge. A held answer
 * with no reason beside it left a person guessing what the dialog wanted.
 */
export function OctantDialogFooter(props: OctantDialogFooterProps) {
  const hasReason = props.reason !== undefined && props.reason !== null && props.reason !== false;
  return (
    <div className={cn("octant-dialog__actions", props.className)}>
      {props.leading === undefined ? null : (
        <div className="octant-dialog__lead">{props.leading}</div>
      )}
      {hasReason ? (
        <p className="octant-dialog__reason" id={props.reasonId}>
          {props.reason}
        </p>
      ) : null}
      {props.children}
    </div>
  );
}
