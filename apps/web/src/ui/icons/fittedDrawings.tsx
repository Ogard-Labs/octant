// The family's drawings shown at a size the family does not draw them at.
// Five glyphs have no drawing at a size a surface needs: a terminal at 16
// (the family draws it at 20 only), a bottom panel at 16 (20 only), a key at 12 for the sign-in card's kind
// mark (16 and up only), a power mark at 16 for a menu row (20 and up only),
// and a pull request at 24 for the rail (16 and 20 only). Each is the family's
// nearest drawing fitted to the box. The first three draw a line a little
// lighter than their neighbours' (0.75px to 0.8px beside their 1px); the pull
// request is thickened to its neighbours' 1.5px (see RAIL_LINE). Drawings
// made by hand stood here before and read as foreign beside the family's
// (maintainer decision, 2026-12-08). See DESIGN.md Icons.
import { forwardRef, type CSSProperties } from "react";
import {
  BranchRequest20Filled,
  BranchRequest20Regular,
} from "@fluentui/react-icons/headless/svg/branch-request";
import { CircleSmall24Filled } from "@fluentui/react-icons/headless/svg/circle-small";
import { Key16Regular } from "@fluentui/react-icons/headless/svg/key";
import { PanelBottom20Regular } from "@fluentui/react-icons/headless/svg/panel-bottom";
import { Power20Regular } from "@fluentui/react-icons/headless/svg/power";
import { RadioButton24Regular } from "@fluentui/react-icons/headless/svg/radio-button";
import { WindowConsole20Regular } from "@fluentui/react-icons/headless/svg/window-console";
import type { DrawingProps, IconDrawing } from "./makeIcon";

function fitted(displayName: string, Drawing: IconDrawing, size: number, line?: CSSProperties) {
  const Fitted = forwardRef<SVGSVGElement, Omit<DrawingProps, "ref">>(
    function FittedDrawing(props, ref) {
      // The family writes its own width and height attributes after the props
      // it is handed, so the box is given as a style, which outranks them. The
      // view box stays the drawing's own, and the browser fits it.
      return (
        <Drawing
          {...props}
          ref={ref}
          style={{ ...props.style, width: size, height: size, ...line }}
        />
      );
    },
  );
  Fitted.displayName = displayName;
  return Fitted;
}

/**
 * The rail's other glyphs are the family's 24px drawings on a 1.5px line. The
 * pull request's 20px drawing measures a 1-unit line in its 20-unit box (its
 * rings run from radius 2 to 3, its stem from x 4.5 to 5.5), which is 1.2px
 * once enlarged to 24. A stroke of the current colour 0.25 units wide adds
 * 0.125 on each side of every edge, so the line is 1.25 units, 1.5px at 24,
 * and the glyph stands at its neighbours' weight.
 */
const RAIL_LINE: CSSProperties = {
  stroke: "currentColor",
  strokeWidth: 0.25,
  strokeLinejoin: "round",
};

export const Terminal16Fitted = /* @__PURE__ */ fitted(
  "Terminal16Fitted",
  WindowConsole20Regular,
  16,
);
export const PullRequest24Fitted = /* @__PURE__ */ fitted(
  "PullRequest24Fitted",
  BranchRequest20Regular,
  24,
  RAIL_LINE,
);
export const PullRequest24FittedFilled = /* @__PURE__ */ fitted(
  "PullRequest24FittedFilled",
  BranchRequest20Filled,
  24,
  RAIL_LINE,
);
export const Key12Fitted = /* @__PURE__ */ fitted("Key12Fitted", Key16Regular, 12);
export const Power16Fitted = /* @__PURE__ */ fitted("Power16Fitted", Power20Regular, 16);
export const PanelBottom16Fitted = /* @__PURE__ */ fitted(
  "PanelBottom16Fitted",
  PanelBottom20Regular,
  16,
);

/**
 * The open issue's mark at the rail's size: the family's 24px ring (a 1.5px
 * line, the rail's weight) with the family's small dot at the centre. The
 * family has no ring with a small dot at 24: Record and the filled radio
 * button both put a 12-unit disc inside it, which on the rail read as a record
 * button beside the outline glyphs. The dot is drawn at half its size (a
 * 4-unit disc) at rest and whole when the place is selected.
 */
function issue(displayName: string, dot: number, size = 24) {
  const Issue = forwardRef<SVGSVGElement, Omit<DrawingProps, "ref">>(
    function IssueDrawing(props, ref) {
      const at = (24 - dot) / 2;
      return (
        <svg {...props} ref={ref} height={size} viewBox="0 0 24 24" width={size}>
          <RadioButton24Regular />
          <g transform={`translate(${String(at)} ${String(at)}) scale(${String(dot / 24)})`}>
            <CircleSmall24Filled />
          </g>
        </svg>
      );
    },
  );
  Issue.displayName = displayName;
  return Issue;
}

export const Issue24Fitted = /* @__PURE__ */ issue("Issue24Fitted", 12);
/**
 * The same ring and small dot at a sidebar row's 16 (a 1px line, the row
 * glyphs' weight): the family's filled 16px radio button drew a heavy disc in
 * the narrow window's list beside the rail's thin ring for the same place.
 */
export const Issue16Fitted = /* @__PURE__ */ issue("Issue16Fitted", 12, 16);
export const Issue24FittedFilled = /* @__PURE__ */ issue("Issue24FittedFilled", 18);
