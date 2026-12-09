// The family's drawings shown at a size the family does not draw them at.
// Four glyphs have no drawing at a size a surface needs: a terminal at 12 and
// 16 (the family draws it at 20 only), a pull request at 24 for the rail (16
// and 20 only), a key at 12 for the sign-in card's kind mark (16 and up only),
// and a power mark at 16 for a menu row (20 and up only). Each is the family's
// nearest drawing fitted to the box, so its line is a little lighter or heavier
// than its neighbours' (0.6px to 1.2px beside their 1px or 1.5px). Drawings
// made by hand stood here before and read as foreign beside the family's
// (maintainer decision, 2026-12-08). See DESIGN.md Icons.
import { forwardRef } from "react";
import {
  BranchRequest20Filled,
  BranchRequest20Regular,
} from "@fluentui/react-icons/headless/svg/branch-request";
import { Key16Regular } from "@fluentui/react-icons/headless/svg/key";
import { Power20Regular } from "@fluentui/react-icons/headless/svg/power";
import { WindowConsole20Regular } from "@fluentui/react-icons/headless/svg/window-console";
import type { DrawingProps, IconDrawing } from "./makeIcon";

function fitted(displayName: string, Drawing: IconDrawing, size: number) {
  const Fitted = forwardRef<SVGSVGElement, Omit<DrawingProps, "ref">>(
    function FittedDrawing(props, ref) {
      // The family writes its own width and height attributes after the props
      // it is handed, so the box is given as a style, which outranks them. The
      // view box stays the drawing's own, and the browser fits it.
      return <Drawing {...props} ref={ref} style={{ ...props.style, width: size, height: size }} />;
    },
  );
  Fitted.displayName = displayName;
  return Fitted;
}

export const Terminal12Fitted = /* @__PURE__ */ fitted(
  "Terminal12Fitted",
  WindowConsole20Regular,
  12,
);
export const Terminal16Fitted = /* @__PURE__ */ fitted(
  "Terminal16Fitted",
  WindowConsole20Regular,
  16,
);
export const PullRequest24Fitted = /* @__PURE__ */ fitted(
  "PullRequest24Fitted",
  BranchRequest20Regular,
  24,
);
export const PullRequest24FittedFilled = /* @__PURE__ */ fitted(
  "PullRequest24FittedFilled",
  BranchRequest20Filled,
  24,
);
export const Key12Fitted = /* @__PURE__ */ fitted("Key12Fitted", Key16Regular, 12);
export const Power16Fitted = /* @__PURE__ */ fitted("Power16Fitted", Power20Regular, 16);
