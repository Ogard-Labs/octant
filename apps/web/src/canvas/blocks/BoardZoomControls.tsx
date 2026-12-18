import type { ReactNode } from "react";
import { OctantButton, OctantIconButton } from "../../ui/base/OctantButton";
import { Minus, Plus } from "../../ui/icons";

/**
 * The control row a diagram board and a flow board share, as one bordered
 * segmented control: zoom out, the zoom it reads and zoom in, then Fit, then
 * the board's own action (a flow's Play) when it has one. Bare "+" and "−"
 * glyphs beside the percentage read as loose text, and gave a screen reader
 * only the label to go on; a plain Fit and a filled Play beside the bordered
 * zoom read as three looks in one row.
 */
export function BoardZoomControls(props: {
  readonly zoom: number;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFit: () => void;
  /** The board's own action, drawn as the group's last segment. */
  readonly children?: ReactNode;
}) {
  return (
    <span aria-label="Board controls" className="canvas-board__zoom-group" role="group">
      <OctantIconButton label="Zoom out" onClick={props.onZoomOut} size="icon-sm" type="button">
        <Minus aria-hidden="true" size={16} />
      </OctantIconButton>
      <span aria-live="polite" className="canvas-board__zoom">
        {`${String(Math.round(props.zoom * 100))}%`}
      </span>
      <OctantIconButton label="Zoom in" onClick={props.onZoomIn} size="icon-sm" type="button">
        <Plus aria-hidden="true" size={16} />
      </OctantIconButton>
      <span aria-hidden="true" className="canvas-board__zoom-divider" />
      <OctantButton
        aria-label="Fit board"
        onClick={props.onFit}
        size="sm"
        type="button"
        variant="ghost"
      >
        Fit
      </OctantButton>
      {props.children === undefined ? null : (
        <>
          <span aria-hidden="true" className="canvas-board__zoom-divider" />
          {props.children}
        </>
      )}
    </span>
  );
}
