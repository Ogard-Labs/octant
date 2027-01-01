import { forwardRef, type ComponentProps } from "react";
import { fieldHint, fieldPaint } from "./field-paint";
import { cn } from "./utils";

export type InputProps = ComponentProps<"input"> & {
  /** Skip the frame (height, border, background, radius, padding) where a feature
   * draws it itself, such as a search box inside a bordered toolbar or a
   * stepper's middle segment. Placeholder, selection and font stay. */
  readonly unstyled?: boolean;
};

/*
 * A page that gives its rows one control height sets `--octant-field-h` once,
 * and its fields, menus and choices follow it, as its buttons follow
 * `--octant-button-h`.
 *
 * The frame is what a feature replaces when it draws the field's box itself;
 * the rest is the field's semantics (font, caret, selection, placeholder,
 * disabled and invalid states) and stays with every input so those states keep
 * following the theme.
 */
const frameRecipe = cn("h-(--octant-field-h,round(2rem,2px)) px-2 py-1", fieldPaint);

const fieldRecipe = cn(
  "w-full min-w-0 text-[length:var(--oct-text-detail)] text-foreground outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-(--oct-space-5) file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground disabled:pointer-events-none disabled:cursor-default disabled:opacity-(--oct-disabled-opacity) aria-invalid:border-destructive aria-invalid:ring-destructive/20 pointer-coarse:text-base",
  fieldHint,
);

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, type = "text", unstyled, ...props },
  ref,
) {
  return (
    <input
      className={cn(fieldRecipe, unstyled === true ? undefined : frameRecipe, className)}
      data-slot="input"
      ref={ref}
      type={type}
      {...props}
    />
  );
});
