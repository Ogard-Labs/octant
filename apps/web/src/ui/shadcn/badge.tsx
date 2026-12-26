import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./utils";

/*
 * A filled chip on the type ramp. The previous outline-only label was
 * drawn at 10px, a size the type hierarchy does not have, and read as a second
 * kind of border next to the hairlines that already separate rows.
 *
 * `success` is an Octant status the style has no equivalent for. It follows
 * the same tonal shape as `destructive` so the statuses read as one set.
 * There is no amber variant: a state is the shared status chip
 * (OctantStatusChip), and a chip never carries amber.
 */
const badgeVariants = cva(
  "inline-flex h-[round(1.143rem,2px)] w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0 text-xs font-medium whitespace-nowrap has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&>svg]:pointer-events-none [&>svg:not([width])]:size-(--oct-icon-xs)",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground",
        secondary: "bg-secondary text-secondary-foreground",
        destructive: "bg-destructive/10 text-destructive",
        outline: "border-border text-foreground",
        // The outline's dashed twin marks the one-off kind of a pair, such as a
        // one-time schedule beside the recurring ones.
        dashed: "border-dashed border-border text-foreground",
        // What Octant or an agent points out among equals, such as a recommended
        // answer: the accent as a wash, never the accent's fill, which is a button's.
        accent:
          "bg-[color-mix(in_oklab,var(--octant-accent)_20%,transparent)] text-(--octant-accent-text)",
        success: "bg-[var(--octant-success-surface)] text-[var(--octant-success-text)]",
      },
    },
    defaultVariants: { variant: "secondary" },
  },
);

export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants>;

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span
      className={cn(badgeVariants({ variant }), className)}
      data-slot="badge"
      data-variant={variant ?? "secondary"}
      {...props}
    />
  );
}

export { badgeVariants };
