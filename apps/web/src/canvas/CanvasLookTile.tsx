import "../styles/canvas-miniature.css";
import type { CanvasDesignSystem } from "@octant/contracts/canvas";
import { OctantButton } from "../ui/base/OctantButton";
import { canvasDesignSystemStyle } from "./canvasDesignSystemStyle";

/**
 * A look drawn in itself: a heading in its heading face, a line of body, and
 * three bars in its series colours, on its own ground. It takes the roles the
 * look gives a Canvas, so the tile and the Canvas agree whatever the theme.
 */
function LookPicture(props: { readonly designSystem: Pick<CanvasDesignSystem, "name" | "brand"> }) {
  return (
    <span
      aria-hidden="true"
      className="look-picture"
      style={canvasDesignSystemStyle(props.designSystem)}
    >
      <span className="look-picture__heading">Autumn</span>
      <span className="look-picture__body">What changed</span>
      <span className="look-picture__bars">
        <span className="look-picture__bar" data-series="1" />
        <span className="look-picture__bar" data-series="2" />
        <span className="look-picture__bar" data-series="3" />
      </span>
    </span>
  );
}

/** The button that puts one scheme of a look on the Canvas: its picture, ringed while worn. */
export function CanvasLookTile(props: {
  readonly designSystem: Pick<CanvasDesignSystem, "name" | "brand">;
  /** The look and its scheme, as the button is read: "Quiet, light". */
  readonly label: string;
  readonly worn: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
}) {
  return (
    <OctantButton
      aria-label={props.label}
      aria-pressed={props.worn}
      className="picture-tile look-tile"
      disabled={props.disabled}
      onClick={props.onChoose}
      type="button"
      variant="bare"
    >
      <LookPicture designSystem={props.designSystem} />
    </OctantButton>
  );
}
