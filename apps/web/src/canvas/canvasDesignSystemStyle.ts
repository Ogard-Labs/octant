import { canvasBrandScheme, type CanvasDesignSystem } from "@octant/contracts/canvas";
import { designDeclaredFamilies } from "@octant/domain/canvas-design-frame-kit";
import { canvasDesignSystemProperties } from "@octant/domain/canvas-design-system-policy";
import type { CSSProperties } from "react";
import { installCanvasLookFonts, withCanvasLookDeclaredFamilies } from "./canvasLookFonts";

/**
 * The inline custom properties that make a Canvas's typed blocks draw with its
 * design system, or undefined when it follows none. Set on the document and
 * on any surface drawn outside it (a deck's player opens in a dialog), so a
 * chart reads the same wherever it is shown. A look also sets the scheme the
 * document draws in.
 */
export function canvasDesignSystemStyle(
  designSystem: CanvasDesignSystem | undefined,
): CSSProperties | undefined {
  const properties = canvasDesignSystemProperties(designSystem);
  if (properties.length === 0) return undefined;
  // A look sets its text in the bundled faces, which the window adds once,
  // the first time a surface draws a look; nothing loads until text uses one.
  if (canvasBrandScheme(designSystem?.brand) !== undefined) installCanvasLookFonts();
  // React passes a custom property through its style object by name; the
  // scheme is an ordinary property, which React names in camel case.
  // A face the look declares is added to the window under a name of its own
  // (`useCanvasLookFaces`), so the stacks name it by that name.
  const declared = designDeclaredFamilies(designSystem?.fonts);
  const style: Record<string, string> = {};
  for (const [name, value] of properties) {
    style[name === "color-scheme" ? "colorScheme" : name] = withCanvasLookDeclaredFamilies(
      value,
      declared,
    );
  }
  return style;
}

/**
 * The scheme of the look a Canvas wears, or undefined when its design system
 * is not a look. A surface marks itself with it (`data-look`), so it paints
 * the look's ground and sets its text in the look's faces.
 */
export function canvasLookScheme(
  designSystem: CanvasDesignSystem | undefined,
): "light" | "dark" | undefined {
  return canvasBrandScheme(designSystem?.brand);
}
