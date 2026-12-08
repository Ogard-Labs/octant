// The only drawings the app makes itself. Each fills a gap where the icon
// family has no drawing at a size a surface needs: a terminal at 12 and 16
// (the family draws one at 20 only), a pull request at 24 for the rail (16 and
// 20 only), a commit (none), a key at 12 for the sign-in card's kind mark
// (16 and up only), and a power mark at 16 for a menu row (20 and up only).
// They sit on the family's grid with its line
// weight: 1px at 12, 16 and 20, 1.5px at 24. Every shape sets its own fill and
// stroke, so a stylesheet rule that fills an `svg` cannot fill them.
import { forwardRef, type ReactNode } from "react";
import type { DrawingProps } from "./makeIcon";

function drawing(displayName: string, size: number, shapes: ReactNode) {
  const Drawing = forwardRef<SVGSVGElement, Omit<DrawingProps, "ref">>(
    function OwnDrawing(props, ref) {
      const named = props["aria-label"] !== undefined || props["aria-labelledby"] !== undefined;
      return (
        <svg
          {...props}
          {...(named ? { role: "img" } : {})}
          fill="none"
          height={size}
          ref={ref}
          viewBox={`0 0 ${String(size)} ${String(size)}`}
          width={size}
          xmlns="http://www.w3.org/2000/svg"
        >
          {shapes}
        </svg>
      );
    },
  );
  Drawing.displayName = displayName;
  return Drawing;
}

const line = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export const Terminal12Own = /* @__PURE__ */ drawing(
  "Terminal12Own",
  12,
  <>
    <rect {...line} height="9" rx="1.5" strokeWidth="1" width="9" x="1.5" y="1.5" />
    <path {...line} d="M3.75 4.5 5.5 6 3.75 7.5M6.5 7.75h1.75" strokeWidth="1" />
  </>,
);

export const Terminal16Own = /* @__PURE__ */ drawing(
  "Terminal16Own",
  16,
  <>
    <rect {...line} height="11" rx="2" strokeWidth="1" width="11" x="2.5" y="2.5" />
    <path {...line} d="M5.25 6.25 7.25 8l-2 1.75M8.75 10h2" strokeWidth="1" />
  </>,
);

const pullRequestPaths = (
  <>
    <path {...line} d="M6 7.5v9" strokeWidth="1.5" />
    <path {...line} d="M18 16.5V9a3.75 3.75 0 0 0-3.75-3.75H11.25" strokeWidth="1.5" />
    <path {...line} d="M13.75 2.75 11.25 5.25l2.5 2.5" strokeWidth="1.5" />
  </>
);

export const PullRequest24Own = /* @__PURE__ */ drawing(
  "PullRequest24Own",
  24,
  <>
    <circle {...line} cx="6" cy="5.25" r="2.25" strokeWidth="1.5" />
    <circle {...line} cx="6" cy="18.75" r="2.25" strokeWidth="1.5" />
    <circle {...line} cx="18" cy="18.75" r="2.25" strokeWidth="1.5" />
    {pullRequestPaths}
  </>,
);

export const PullRequest24OwnFilled = /* @__PURE__ */ drawing(
  "PullRequest24OwnFilled",
  24,
  <>
    <circle {...line} cx="6" cy="5.25" fill="currentColor" r="2.25" strokeWidth="1.5" />
    <circle {...line} cx="6" cy="18.75" fill="currentColor" r="2.25" strokeWidth="1.5" />
    <circle {...line} cx="18" cy="18.75" fill="currentColor" r="2.25" strokeWidth="1.5" />
    {pullRequestPaths}
  </>,
);

export const Commit16Own = /* @__PURE__ */ drawing(
  "Commit16Own",
  16,
  <>
    <circle {...line} cx="8" cy="8" r="2.5" strokeWidth="1" />
    <path {...line} d="M1.5 8h4M10.5 8h4" strokeWidth="1" />
  </>,
);

export const Commit20Own = /* @__PURE__ */ drawing(
  "Commit20Own",
  20,
  <>
    <circle {...line} cx="10" cy="10" r="3" strokeWidth="1" />
    <path {...line} d="M2.5 10h4.5M13 10h4.5" strokeWidth="1" />
  </>,
);

export const Key12Own = /* @__PURE__ */ drawing(
  "Key12Own",
  12,
  <>
    <circle {...line} cx="7.75" cy="4.25" r="2.75" strokeWidth="1" />
    <circle cx="8.5" cy="3.5" fill="currentColor" r="0.6" stroke="none" />
    <path {...line} d="M5.8 6.2 1.75 10.25M3.25 8.75l1.5 1.5" strokeWidth="1" />
  </>,
);

export const Power16Own = /* @__PURE__ */ drawing(
  "Power16Own",
  16,
  <path {...line} d="M8 2v4.5M10.75 3.74a5.5 5.5 0 1 1-5.5 0" strokeWidth="1" />,
);
