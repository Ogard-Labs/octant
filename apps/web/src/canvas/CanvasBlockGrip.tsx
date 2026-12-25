import type { DragEvent } from "react";
import { IconButton } from "../shell/IconButton";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { GripVertical } from "../ui/icons";

/**
 * A block's grip in the document's left margin while the person edits: drag
 * it to move the block, or open it for the same moves a step at a time, as a
 * Home section's grip offers them to a keyboard or a person who would rather not
 * drag.
 */
export function CanvasBlockGrip(props: {
  readonly blockId: string;
  readonly label: string;
  /** Absent for the first block. */
  readonly onMoveUp?: (() => void) | undefined;
  /** Absent for the last block. */
  readonly onMoveDown?: (() => void) | undefined;
  /** The way to the block's own tools, which are not drawn while it only reads. */
  readonly tools?: { readonly label: string; readonly onOpen: () => void };
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}) {
  const label = `Move ${props.label}`;
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        render={
          <IconButton
            className="canvas-block__grip"
            data-grip-for={props.blockId}
            draggable
            icon={GripVertical}
            label={label}
            onDragEnd={props.onDragEnd}
            onDragStart={props.onDragStart}
            type="button"
          />
        }
      />
      <OctantMenuPortal>
        <OctantMenuPositioner align="start">
          <OctantMenuPopup aria-label={label}>
            <OctantMenuItem
              disabled={props.onMoveUp === undefined}
              onClick={() => props.onMoveUp?.()}
            >
              Move up
            </OctantMenuItem>
            <OctantMenuItem
              disabled={props.onMoveDown === undefined}
              onClick={() => props.onMoveDown?.()}
            >
              Move down
            </OctantMenuItem>
            {props.tools === undefined ? null : (
              <OctantMenuItem onClick={props.tools.onOpen}>{props.tools.label}</OctantMenuItem>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
