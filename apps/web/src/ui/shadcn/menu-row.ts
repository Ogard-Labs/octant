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
  "relative flex min-h-(--oct-menu-row-h) has-[.oct-menu-detail]:min-h-(--oct-menu-row-two-h) cursor-default items-center gap-(--oct-menu-row-gap) rounded-md px-(--oct-menu-row-inset) py-1 oct-menu-option outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-(--oct-disabled-opacity) data-highlighted:bg-accent data-highlighted:text-accent-foreground active:bg-(--octant-float-pressed) [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-(--oct-icon-md) data-destructive:text-destructive data-destructive:data-highlighted:text-destructive data-destructive:[&_svg]:text-destructive";

/** The 16px box an icon stands in, so labels without one can reserve it. */
export const menuIconColumn =
  "flex size-(--oct-icon-md) shrink-0 items-center justify-center [&_svg]:size-(--oct-icon-md)";

/** A group's heading is the navigation group label, on the rows' inset so its words line up with theirs, and 24px tall so the heading is a whole pixel at any type size. */
export const menuGroupLabel =
  "oct-nav-group flex h-(--oct-space-6) items-center px-(--oct-menu-row-inset)";

/** One hairline, as wide as the rows: it stands in from the popup's edge by the same inset as they do. */
export const menuSeparator = "my-1 h-px bg-border";

/*
 * A list of choices read at a glance: each row is the choice's name, then its
 * description on the same line, then the check on the chosen one. The list
 * lays its rows on three shared columns (the widest name, the descriptions,
 * the check), so every description starts on one edge whatever the names'
 * lengths. A caption inside the list spans the columns.
 */
export const menuChoiceList =
  "grid grid-cols-[auto_1fr_auto] gap-x-(--oct-menu-row-gap) *:col-span-full";

/*
 * Added to `menuRow` for a row of `menuChoiceList`. The description is a menu
 * detail beside the name, not under it, so the row keeps the one-line height
 * a detail would otherwise grow it to; a description too long for the menu
 * wraps under itself. Name and description stand on one baseline.
 */
export const menuChoiceRow =
  "grid grid-cols-subgrid content-center items-baseline has-[.oct-menu-detail]:min-h-(--oct-menu-row-h)";
