import type { RefObject } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";

export interface CanvasRestoreQuestionProps {
  /** Present while an older version would replace edits made after it. */
  readonly conflict:
    | {
        /** The host's own count of the edits, in its own words. */
        readonly message: string;
        readonly onConfirm: () => void;
        readonly onCancel: () => void;
      }
    | undefined;
  readonly busy: boolean;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

/**
 * The question before a card in a thread takes its artifact back over later
 * changes, in the words the artifact's own page uses. A card has no version
 * list beside it, so it counts the changes and names none.
 */
export function CanvasRestoreQuestion(props: CanvasRestoreQuestionProps) {
  const { conflict } = props;
  return (
    <OctantDialogPresence>
      {conflict === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel="Go back"
          onCancel={conflict.onCancel}
          onConfirm={conflict.onConfirm}
          pending={props.busy}
          {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
          title="Go back to before this turn?"
        >
          {`${conflict.message} They stay in the version history, so you can bring them back.`}
        </OctantConfirmDialog>
      )}
    </OctantDialogPresence>
  );
}
