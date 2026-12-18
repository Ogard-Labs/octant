import { OctantButton, OctantIconButton } from "../../ui/base/OctantButton";
import { Minus, Plus } from "../../ui/icons";

/**
 * The zoom row a diagram board and a flow board share: named icon buttons
 * either side of the zoom it reads, then Fit. Bare "+" and "−" glyphs read as
 * text and gave a screen reader only the label to go on.
 */
export function BoardZoomControls(props: {
  readonly zoom: number;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFit: () => void;
}) {
  return (
    <>
      <OctantIconButton label="Zoom out" onClick={props.onZoomOut} size="icon-sm" type="button">
        <Minus aria-hidden="true" size={16} />
      </OctantIconButton>
      <span aria-live="polite" className="canvas-board__zoom">
        {`${String(Math.round(props.zoom * 100))}%`}
      </span>
      <OctantIconButton label="Zoom in" onClick={props.onZoomIn} size="icon-sm" type="button">
        <Plus aria-hidden="true" size={16} />
      </OctantIconButton>
      <OctantButton
        aria-label="Fit board"
        onClick={props.onFit}
        size="sm"
        type="button"
        variant="ghost"
      >
        Fit
      </OctantButton>
    </>
  );
}
