import { forwardRef, type ComponentProps } from "react";
import { fieldHint, fieldPaint } from "./field-paint";
import { cn } from "./utils";

export type TextareaProps = ComponentProps<"textarea"> & {
  /** Skip the field recipe. The composer prompt is Octant-owned. */
  readonly unstyled?: boolean;
};

/*
 * `field-sizing-content` grows the box with what is typed instead of holding a
 * fixed height, so `min-h` is a floor rather than the size.
 */
const fieldRecipe = cn(
  "flex field-sizing-content min-h-[4rem] w-full px-2 py-2 text-[length:var(--oct-text-detail)] text-foreground outline-none disabled:pointer-events-none disabled:cursor-default disabled:opacity-(--oct-disabled-opacity) aria-invalid:border-destructive aria-invalid:ring-destructive/20 pointer-coarse:text-base",
  fieldPaint,
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, unstyled, ...props },
  ref,
) {
  return (
    <textarea
      className={cn(
        "resize-none",
        fieldHint,
        unstyled === true ? undefined : fieldRecipe,
        className,
      )}
      data-slot="textarea"
      ref={ref}
      {...props}
    />
  );
});
