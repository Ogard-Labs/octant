/*
 * The one row every pick-list draws: a menu, a context menu, a select, a
 * combobox and the model list. Its height, inset, gap and type are the
 * `--oct-menu-*` tokens and the Menu option role, so the same line of text
 * stands on the same x in every menu: a row with an icon puts the words at
 * 4 (the popup) + 8 (the row) + 16 (the icon column) + 8 (the gap) = 36px
 * from the popup's edge, and a row with none at 12px. A menu where any row has
 * an icon reserves the column for all of them (`menuIconColumn`), so no menu
 * has two edges. A row that carries a second line (`oct-menu-detail`) is 44px;
 * it never shrinks under the height.
 *
 * An icon that is a direct child takes the 16px column whatever size the call
 * site drew it at, and so does one inside `menuIconColumn` (an adapter's item),
 * so every menu draws one glyph size; a feature stylesheet that sets a row's own
 * font size, gap or padding is repainting the recipe.
 *
 * A destructive row (`data-destructive`, set by the item's `destructive` prop)
 * draws its label and icon in the danger ink at rest and when highlighted; its
 * hover fill is the one every row has, never a red fill (maintainer request,
 * 2026-11-16).
 */
export const menuRow =
  "relative flex min-h-(--oct-menu-row-h) has-[.oct-menu-detail]:min-h-(--oct-menu-row-two-h) cursor-default items-center gap-(--oct-menu-row-gap) rounded-(--oct-radius-md) px-(--oct-menu-row-inset) py-1 oct-menu-option outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-(--oct-disabled-opacity) data-highlighted:bg-accent data-highlighted:text-accent-foreground active:bg-(--octant-float-pressed) [&>svg]:shrink-0 [&>svg:not([width]):not([class*='size-'])]:size-(--oct-icon-md) data-destructive:text-destructive data-destructive:data-highlighted:text-destructive data-destructive:[&_svg]:text-destructive";

/** The 16px box an icon stands in, so labels without one can reserve it. */
export const menuIconColumn =
  "flex size-(--oct-icon-md) shrink-0 items-center justify-center [&_svg:not([width])]:size-(--oct-icon-md)";

/** A group's heading is the navigation group label, on the rows' inset so its words line up with theirs, and 24px tall so the heading is a whole pixel at any type size. */
export const menuGroupLabel =
  "oct-nav-group flex h-(--oct-space-6) items-center px-(--oct-menu-row-inset)";

/** Mostly room, with a faint line on the rows' own inset: it parts two groups and never cuts the panel. */
export const menuSeparator = "mx-(--oct-menu-row-inset) my-1 h-px bg-(--octant-float-rule)";

/*
 * A list of two-line choice cards: each row leads with an optional semantic
 * icon, stacks the choice's name (+ one quiet word) above its description,
 * and aligns the check on the chosen row's trailing edge.
 */
export const menuChoiceList = "flex flex-col gap-px";

/*
 * Added to `menuRow` for a row of `menuChoiceList`: top-aligned so leading
 * icons and the trailing check sit on the title line while the description
 * wraps comfortably within a compact popup width. As tall as any row with a
 * second line.
 */
export const menuChoiceRow = "group items-start gap-2 py-1";
