import type { ComponentProps } from "react";
import { Checkbox, checkboxClassName } from "../shadcn/checkbox";
import { cn } from "../shadcn/utils";

export type OctantCheckboxProps = Omit<ComponentProps<typeof Checkbox>, "type">;

/**
 * The look of an Octant checkbox, for a box a text editor draws itself inside
 * its own text, where a React control cannot stand.
 */
export const OCTANT_CHECKBOX_CLASS = checkboxClassName;

/** Octant checkbox adapter over the owned shadcn Checkbox recipe. */
export function OctantCheckbox({ className, ...props }: OctantCheckboxProps) {
  return <Checkbox className={cn("window-no-drag", className)} {...props} />;
}
