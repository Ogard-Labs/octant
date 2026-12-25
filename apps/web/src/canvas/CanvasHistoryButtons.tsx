import type { ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Redo2, Undo2 } from "../ui/icons";

/**
 * Undo and Redo as a Canvas bar shows them: two glyphs that keep their places
 * while there is nothing to undo, so an edit moves nothing beside them.
 */
export function CanvasHistoryButtons(props: {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
}): ReactNode {
  return (
    <span className="canvas-bar__history">
      <OctantTooltip label="Undo" side="bottom">
        <OctantButton
          aria-label="Undo"
          disabled={!props.canUndo}
          onClick={props.onUndo}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Undo2 aria-hidden="true" size={16} />
        </OctantButton>
      </OctantTooltip>
      <OctantTooltip label="Redo" side="bottom">
        <OctantButton
          aria-label="Redo"
          disabled={!props.canRedo}
          onClick={props.onRedo}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Redo2 aria-hidden="true" size={16} />
        </OctantButton>
      </OctantTooltip>
    </span>
  );
}
