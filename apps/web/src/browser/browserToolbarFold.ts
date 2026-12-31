/** A trailing icon of the Browser toolbar, in the order it is drawn. */
export type BrowserToolbarTrailing =
  | "recording"
  | "status"
  | "hold"
  | "extensions"
  | "new-page"
  | "side-by-side"
  | "profile";

/** A trailing control and the width it takes in the row. */
export interface BrowserToolbarTrailingItem {
  readonly id: BrowserToolbarTrailing;
  readonly width: number;
}

/** The address keeps at least this much width. */
export const BROWSER_ADDRESS_MIN_WIDTH = 120;
/** Below this the profile gives its name's room to the address and keeps its icon. */
export const BROWSER_ADDRESS_NAMED_WIDTH = 160;
/** Most trailing icons the row draws besides the page buttons and the More menu. */
export const BROWSER_TRAILING_LIMIT = 3;

// Match browser-workspace.css. The three 28px history buttons share a
// 90px capsule, centred with 3px at each end. It takes a single gap.
export const BROWSER_BUTTON_WIDTH = 28;
const GAP = 8;
const INSETS = 16;
const HISTORY_WIDTH = 3 * 28 + 6;
/** The extensions button with the agent's count beside its icon. */
export const BROWSER_COUNTED_BUTTON_WIDTH = 44;

// A profile's name in the meta size, up to the 16 letters browser-workspace.css draws.
const PROFILE_NAME_LETTERS = 16;
const PROFILE_LETTER_WIDTH = 7;
const PROFILE_NAME_INSETS = 8;

/** The address field's width when controls of these widths (the More menu included) follow it. */
export function addressWidth(rowWidth: number, trailing: ReadonlyArray<number>): number {
  const widths = trailing.reduce((sum, width) => sum + width, 0);
  return rowWidth - INSETS - HISTORY_WIDTH - widths - (1 + trailing.length) * GAP;
}

/**
 * Which trailing icons move into the More menu: from the left of the list,
 * until no more than three remain and the address keeps its floor. The page
 * buttons take their width and are not among the three: New page is the way to
 * a second page while no page row is drawn, and with two pages the button that
 * puts them side by side takes its place, so neither pushes another icon out
 * by count.
 * The profile is last, so it folds only when nothing else is left to fold and
 * the floor still fails. Its name goes before anything folds, so it counts as
 * its icon's width. An unknown width only applies the limit.
 */
export function foldedTrailing(options: {
  readonly rowWidth: number | undefined;
  readonly visible: ReadonlyArray<BrowserToolbarTrailingItem>;
  /** The More menu has items of its own, so it is drawn even with nothing folded. */
  readonly moreHasItems: boolean;
}): ReadonlySet<BrowserToolbarTrailing> {
  const folded = new Set<BrowserToolbarTrailing>();
  for (const candidate of options.visible) {
    const drawn = options.visible.filter((item) => !folded.has(item.id));
    const more = options.moreHasItems || folded.size > 0;
    const widths = [
      ...drawn.map((item) => (item.id === "profile" ? BROWSER_BUTTON_WIDTH : item.width)),
      ...(more ? [BROWSER_BUTTON_WIDTH] : []),
    ];
    const fits =
      drawn.filter((item) => item.id !== "new-page" && item.id !== "side-by-side").length <=
        BROWSER_TRAILING_LIMIT &&
      (options.rowWidth === undefined ||
        addressWidth(options.rowWidth, widths) >= BROWSER_ADDRESS_MIN_WIDTH);
    if (fits) break;
    folded.add(candidate.id);
  }
  return folded;
}

/**
 * Whether the profile says its name beside its icon. The name is drawn whole or
 * not at all: a letter and a half of "Private" says less than the icon alone.
 */
export function profileNameFits(options: {
  readonly rowWidth: number | undefined;
  /** The other controls drawn after the address, the More menu included. */
  readonly others: ReadonlyArray<number>;
  readonly name: string;
}): boolean {
  if (options.rowWidth === undefined) return true;
  const letters = Math.min(options.name.length, PROFILE_NAME_LETTERS);
  const named = BROWSER_BUTTON_WIDTH + PROFILE_NAME_INSETS + letters * PROFILE_LETTER_WIDTH;
  return addressWidth(options.rowWidth, [...options.others, named]) >= BROWSER_ADDRESS_NAMED_WIDTH;
}
