import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./utils";

/*
 * Focus stays free of outline and ring utilities: the shared keyboard focus
 * edge in octant.css is the indicator, and a recipe ring would draw a second
 * one. The ghost's focus fill is emphasis, not the indicator.
 *
 * A press darkens the fill and moves nothing. The button used to sink a pixel
 * unless it opened a menu, so one row of sidebar controls had some that bounced
 * and some that did not, and the list wobbled under the pointer.
 *
 * `held:` is a button that cannot be pressed now, whether it is `disabled` or
 * stays in the keyboard's reach with `aria-disabled` (tailwind.css). Only the
 * disabled one lets the pointer through: the other keeps its tooltip, which
 * says why it is held.
 *
 * A button is a fill, never a frame: one main button in the accent, the
 * ordinary one in a share of ink over whatever it lies on, and words alone. An
 * outlined ordinary button stood beside the filled one on half the pages, so a
 * toolbar, a dialog and a card each mixed the two (maintainer decision,
 * 2026-12-30). Increased contrast draws the edge.
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-default items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap outline-none select-none disabled:pointer-events-none held:opacity-(--oct-disabled-opacity) aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-md)",
  {
    variants: {
      variant: {
        // A button is flat: a fill, no bevel, gradient or shadow. Pointing at it
        // or pressing it changes its fill. The fill runs to the button's own
        // edge, under the clear border kept for focus, so a button is as tall as
        // the field beside it.
        //
        // The primary action is the accent as a fill, wherever it stands: a
        // dialog's confirm, a card's answer and the composer's Send are one
        // colour, and `default` draws exactly as `solid`.
        //
        // `octant-button-ink` is what the focus rule in octant.css reads to
        // draw the edge in the page colour. It is a class, not the variant
        // attribute, because a menu trigger that wears these classes is not a
        // button element with that attribute: its edge was ink on ink.
        //
        // Held back, the primary steps down to a quiet ink wash with the
        // secondary ink, under the shared disabled opacity like every other
        // button. Faded alone, the ink fill stayed the darkest thing in a
        // dialog whose answer could not yet be given.
        default:
          "octant-button-ink bg-clip-border bg-primary text-primary-foreground hover:bg-(--oct-accent-hover) active:bg-(--oct-accent-active) held:bg-(--oct-fill-2) held:text-(--oct-fg-2)",
        solid:
          "octant-button-ink bg-clip-border bg-primary text-primary-foreground hover:bg-(--oct-accent-hover) active:bg-(--oct-accent-active) held:bg-(--oct-fill-2) held:text-(--oct-fg-2)",
        // Work that is under way and can be ended: the composer's Stop, in Send's
        // place and shape but a quiet tile with a strong square, since it ends
        // the work and does not send any. A card that asks stays the brightest
        // thing above it.
        ink: "bg-clip-border bg-(--oct-fill-1) text-(--oct-fg-strong) held:bg-(--oct-fill-2) held:text-(--oct-fg-2) [html[data-octant-increased-contrast=true]_&]:border-(--octant-border-strong)",
        // The answer that moves waiting work on, in the ember of what waits: a
        // wash of it with its own line and ink, so it is found at once without
        // being the brightest thing in the window. Only an ask's answer takes it
        // (AskAnswer).
        ask: "bg-clip-border border-[color-mix(in_srgb,var(--oct-held-mark)_36%,transparent)] bg-[color-mix(in_srgb,var(--oct-held-mark)_20%,transparent)] text-(--octant-warning-text) hover:bg-[color-mix(in_srgb,var(--oct-held-mark)_28%,transparent)] active:bg-[color-mix(in_srgb,var(--oct-held-mark)_34%,transparent)] held:border-transparent held:bg-(--oct-fill-2) held:text-(--oct-fg-2) [html[data-octant-increased-contrast=true]_&]:border-(--octant-border-strong)",
        // The one danger look: the ordinary button with its label and glyph in
        // the danger ink, the colour mixed into the fill only while pointed at
        // (10%) or pressed (20%), where the label takes a quarter of the strong
        // ink, as a destructive menu row does, to stay 4.5:1 on the tinted fill.
        // A pink fill at rest in a confirm and on a Settings row beside red text
        // in a menu read as two danger styles (review, 2026-12-18).
        destructive:
          "bg-clip-border bg-(--secondary) text-destructive hover:bg-[color-mix(in_srgb,var(--destructive)_10%,var(--secondary))] hover:text-[color-mix(in_srgb,var(--destructive)_76%,var(--octant-text-strong))] active:bg-[color-mix(in_srgb,var(--destructive)_16%,var(--secondary))] active:text-[color-mix(in_srgb,var(--destructive)_56%,var(--octant-text-strong))] focus-visible:bg-[color-mix(in_srgb,var(--destructive)_10%,var(--secondary))] focus-visible:text-[color-mix(in_srgb,var(--destructive)_76%,var(--octant-text-strong))] aria-expanded:bg-[color-mix(in_srgb,var(--destructive)_10%,var(--secondary))] aria-expanded:text-[color-mix(in_srgb,var(--destructive)_76%,var(--octant-text-strong))] held:bg-(--oct-fill-2) held:text-(--oct-fg-2) [html[data-octant-increased-contrast=true]_&]:border-(--octant-border-strong)",
        // The answer in a confirmation that cannot be undone: the primary's
        // shape in the danger fill, so the dialog has one clear button. Only a
        // dialog's answer takes it; on a page a danger action keeps the look above.
        danger:
          "octant-button-ink bg-clip-border bg-(--oct-danger-fill) text-white hover:bg-(--oct-danger-fill-hover) active:bg-(--oct-danger-fill-hover) held:bg-(--oct-fill-2) held:text-(--oct-fg-2)",
        // The ordinary button. Held back it takes the primary's quiet wash and
        // the secondary ink, so it never reads as ready beside a held-back
        // primary (review, 2026-12-18). It keeps its pointed-at fill while the
        // menu it opened is open.
        secondary:
          "bg-clip-border bg-secondary text-secondary-foreground held:bg-(--oct-fill-2) held:text-(--oct-fg-2) hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] active:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_10%)] aria-expanded:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:text-secondary-foreground [html[data-octant-increased-contrast=true]_&]:border-(--octant-border-strong)",
        ghost:
          "aria-disabled:not-focus-visible:bg-transparent hover:bg-(--oct-fill-4) active:bg-(--oct-fill-2) hover:text-foreground focus-visible:bg-(--oct-fill-4) focus-visible:text-foreground aria-expanded:bg-(--oct-fill-4) aria-expanded:text-foreground",
        link: "h-auto p-0 text-foreground underline-offset-4 hover:underline",
        // A card-shaped button (a rail entry, a live card, a Home row) whose
        // feature stylesheet owns the paint. It keeps the button's behaviour,
        // focus handling, and disabled state and draws nothing of its own, so
        // the feature never fights a ghost hover fill or a fixed height.
        bare: "h-auto rounded-none p-0 text-inherit",
        // An icon rail entry: bare, and without the recipe's transparent 1px
        // border, so the button is its face and the 2px the rail's stylesheet
        // stands round it, and needs no negative margin to give the border back.
        // Its corner is the face's, because the keyboard's focus edge follows
        // the button: square, it drew square corners round a rounded face.
        rail: "h-auto rounded-lg border-0 p-0 text-foreground",
        // A small chip that suggests something to type or pick: a
        // suggestion chip. Quiet until hovered, so a row of them reads as a
        // set rather than a row of calls to action.
        chip: "aria-disabled:not-focus-visible:bg-(--oct-fill-4) border-transparent bg-(--oct-fill-4) text-muted-foreground hover:bg-(--oct-fill-2) active:bg-(--oct-fill-1) hover:text-foreground focus-visible:bg-(--oct-fill-2) focus-visible:text-foreground",
      },
      // Heights are rem so a control grows with the interface size. The root is
      // 13px, not the 16px these steps assume, so the odd steps landed between
      // pixels: 1.75rem was 22.75px and 2.25rem was 29.25px, and about a hundred
      // small buttons drew a blurred edge. Each step rounds to a whole 2px,
      // which gives 20, 24, 28, and 32 at the default size.
      size: {
        default:
          "h-(--octant-button-h,round(2rem,2px)) gap-(--oct-icon-gap) px-(--octant-button-inset,8px) has-data-[icon=inline-end]:pr-(--oct-icon-gap) has-data-[icon=inline-start]:pl-(--oct-icon-gap)",
        xs: "h-[round(1.429rem,2px)] gap-1 rounded-md px-2 text-xs has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-xs)",
        sm: "h-[round(1.714rem,2px)] gap-(--oct-icon-gap) rounded-md px-2 text-xs has-data-[icon=inline-end]:pr-(--oct-icon-gap) has-data-[icon=inline-start]:pl-(--oct-icon-gap) [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-md)",
        lg: "h-[round(2.286rem,2px)] gap-(--oct-icon-gap) px-2 has-data-[icon=inline-end]:pr-(--oct-icon-gap) has-data-[icon=inline-start]:pl-(--oct-icon-gap)",
        icon: "size-[round(2rem,2px)]",
        "icon-xs":
          "size-[round(1.429rem,2px)] rounded-md [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-xs)",
        "icon-sm":
          "size-[round(1.714rem,2px)] rounded-md [&_svg:not([width]):not([class*='size-'])]:size-(--oct-icon-md)",
      },
    },
    compoundVariants: [
      // Every look that is one line of words stands on the chrome line
      // (octant.css). Bare, rail and link keep the line of what they are in:
      // a whole card can be one, and so can a word in a sentence.
      {
        variant: [
          "default",
          "solid",
          "ink",
          "ask",
          "destructive",
          "danger",
          "secondary",
          "ghost",
          "chip",
        ],
        class: "octant-control-line",
      },
      // A chip is one line, 28px at the default size, borderless on a resting
      // ink fill. Its own padding and height win over the size step.
      {
        variant: "chip",
        class: "h-[round(2rem,2px)] px-3 py-0 text-xs",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonProps = ComponentProps<typeof ButtonPrimitive> &
  VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <ButtonPrimitive
      className={cn(buttonVariants({ variant, size }), className)}
      data-size={size ?? "default"}
      data-slot="button"
      data-variant={variant ?? "default"}
      {...props}
    />
  );
}

export { buttonVariants };
