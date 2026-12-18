/**
 * How the side panel's tool tabs fit the bar. A tab shows its whole name or
 * its icon alone, never a cut word: a bar of "Ter…", "Revi…" and "Nav…" named
 * nothing (measured 2026-12-17 at 550px). When the names do not fit, the
 * idle tabs turn to icons together while the open tool keeps its name; then
 * the idle tabs that do not fit beside it move into one menu at the end of
 * the strip. Only where too few icons would stay beside it does the open tool
 * turn to its icon too: a strip of icons alone had to be hovered to tell
 * Tasks, Agents and Artifacts apart.
 *
 * The widths mirror the tab recipe in `styles.css` and `dock.css`.
 */
export const SIDE_PANEL_TAB = {
  /** Leading inset, the 16px mark, the gap after it, and the close's room. */
  namedChrome: 8 + 16 + 8 + 32,
  maxWidth: 216,
  iconWidth: 32,
  gap: 4,
  /** The menu that holds the tabs that do not fit: the bar's 28px icon button. */
  moreWidth: 28,
} as const;

export type SidePanelTabFit =
  | { readonly kind: "names" }
  /** Idle tabs are icons; the open tool keeps its name when `named` is set. */
  | { readonly kind: "icons"; readonly named: boolean }
  /**
   * The first `shown` tabs stay in the strip whatever is open, so the strip
   * never changes under the pointer; an open tool from the menu takes one
   * slot of its own after them. The open tool keeps its name when `named`.
   */
  | { readonly kind: "overflow"; readonly shown: number; readonly named: boolean };

/** Fewer idle icons than this beside a named open tool: the name gives way. */
const MIN_ICONS_BESIDE_NAME = 3;

export function namedTabWidth(labelWidth: number): number {
  return Math.min(SIDE_PANEL_TAB.maxWidth, SIDE_PANEL_TAB.namedChrome + Math.ceil(labelWidth));
}

function rowWidth(widths: ReadonlyArray<number>): number {
  if (widths.length === 0) return 0;
  return widths.reduce((sum, width) => sum + width, 0) + SIDE_PANEL_TAB.gap * (widths.length - 1);
}

/**
 * `available` is the room the strip has in the bar; `labelWidths` the width
 * each tab's name needs, in tab order. A bar that has not been measured yet
 * (no room reported) shows names.
 */
export function fitSidePanelTabs(input: {
  readonly available: number;
  readonly labelWidths: ReadonlyArray<number>;
  readonly selectedIndex: number;
  /**
   * The narrow window's sheet shows one tool at a time, so the open tool keeps
   * its name beside a single icon: a strip of icons alone named nothing there.
   */
  readonly keepOpenName?: boolean;
}): SidePanelTabFit {
  const { available, labelWidths, selectedIndex } = input;
  if (available <= 0 || labelWidths.length === 0) return { kind: "names" };
  if (rowWidth(labelWidths.map(namedTabWidth)) <= available) return { kind: "names" };
  const icons = labelWidths.map(() => SIDE_PANEL_TAB.iconWidth);
  const selectedLabel = labelWidths[selectedIndex];
  if (selectedLabel !== undefined) {
    const withName = icons.map((width, index) =>
      index === selectedIndex ? namedTabWidth(selectedLabel) : width,
    );
    if (rowWidth(withName) <= available) return { kind: "icons", named: true };
  }
  if (labelWidths.length === 1) return { kind: "icons", named: false };
  // The slot the open tool takes is kept for the widest name, so choosing
  // another tool never changes how many tabs stay in the strip.
  const widestNamed = Math.max(...labelWidths.map(namedTabWidth));
  const namedShown = iconsBeside(available, widestNamed);
  if (namedShown >= (input.keepOpenName === true ? 1 : MIN_ICONS_BESIDE_NAME)) {
    return { kind: "overflow", shown: Math.min(labelWidths.length - 1, namedShown), named: true };
  }
  if (rowWidth(icons) <= available) return { kind: "icons", named: false };
  return {
    kind: "overflow",
    shown: Math.max(1, Math.min(labelWidths.length - 1, iconsBeside(available, 0))),
    named: false,
  };
}

/** How many icon tabs fit beside the menu and one slot `slot` wide (none: an icon's). */
function iconsBeside(available: number, slot: number): number {
  const reserved = SIDE_PANEL_TAB.moreWidth + SIDE_PANEL_TAB.gap;
  const room = available - reserved - (slot > 0 ? slot + SIDE_PANEL_TAB.gap : 0);
  const fits = Math.floor(
    (room + SIDE_PANEL_TAB.gap) / (SIDE_PANEL_TAB.iconWidth + SIDE_PANEL_TAB.gap),
  );
  // Without a named slot one icon's room is kept for an open tool from the menu.
  return slot > 0 ? fits : fits - 1;
}

/**
 * The tabs the strip draws when some go into the menu: the first `shown` in
 * order, and an open tool from beyond them in one slot of its own after
 * them, so the first tabs never move or change.
 */
export function shownSidePanelTabs<T extends { readonly id: string }>(
  tabs: ReadonlyArray<T>,
  activeTabId: string | undefined,
  shown: number,
): { readonly visible: ReadonlyArray<T>; readonly folded: ReadonlyArray<T> } {
  if (shown >= tabs.length) return { visible: tabs, folded: [] };
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId);
  const keep = (index: number) => index < shown || index === activeIndex;
  return {
    visible: tabs.filter((_, index) => keep(index)),
    folded: tabs.filter((_, index) => !keep(index)),
  };
}
