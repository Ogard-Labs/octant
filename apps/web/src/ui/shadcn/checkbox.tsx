import type { ComponentProps } from "react";
import { cn } from "./utils";

/** The checkbox's look, for a box drawn outside React, such as one inside a text editor. */
export const checkboxClassName =
  "octant-checkbox size-(--oct-icon-sm) shrink-0 cursor-default appearance-none border border-(--octant-divider-strong) bg-transparent outline-none checked:border-primary checked:bg-primary disabled:pointer-events-none disabled:cursor-default disabled:opacity-(--oct-disabled-opacity) aria-invalid:border-destructive";

/*
 * A styled native checkbox rather than the style's Base UI composition.
 *
 * The composition renders a button, and a `<label>` only names a labelable
 * element, so wrapping one the way every call site here does leaves the control
 * with no accessible name. The style solves that with a Field system this repo
 * does not have; swapping without it silently unnamed nine surfaces.
 *
 * `appearance: none` still buys the thing that mattered: `accent-color` let the
 * browser draw its own checkbox, so the operating system's control appeared in
 * the middle of Octant's surfaces and ignored the theme. The mark below is
 * drawn from theme tokens instead.
 */
export function Checkbox({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(checkboxClassName, className)}
      data-slot="checkbox"
      type="checkbox"
      {...props}
    />
  );
}
