import type { ReactNode } from "react";

/** How strong each step of a dot is drawn, from none to whole. */
const STRENGTH = [0, 0.16, 0.35, 0.55, 0.8, 1] as const;

/**
 * Marks of dots, one box under the other, as one path for each strength. A mark
 * is nine digits, three rows of three, each the step its dot is drawn at. A dot
 * is 2px with 2px to the next, so every edge falls on a whole pixel.
 */
export function dotPaths(marks: ReadonlyArray<string>, box: number): ReactNode {
  const inset = (box - 10) / 2;
  const paths = STRENGTH.map(() => "");
  marks.forEach((mark, at) => {
    [...mark].forEach((digit, dot) => {
      const x = inset + (dot % 3) * 4;
      const y = at * box + inset + Math.floor(dot / 3) * 4;
      paths[Number(digit)] += `M${String(x)} ${String(y)}h2v2h-2z`;
    });
  });
  return paths.map((path, step) =>
    step === 0 || path === "" ? null : (
      <path d={path} key={step} opacity={step === 5 ? undefined : STRENGTH[step]} />
    ),
  );
}
