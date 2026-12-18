/**
 * How the side panel's tool tabs fit the bar. A tab shows its whole name or
 * its icon alone, never a cut word: a bar of "Ter…", "Revi…" and "Nav…" named
 * nothing (measured 2026-12-17 at 550px). When the names do not fit, the
 * idle tabs turn to icons together while the open tool keeps its name; then
 * the open tool turns to its icon too; then the tabs that still do not fit
 * move into one menu at the end of the strip.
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
  /** Every tab is an icon and only `shown` of them fit beside the menu. */
  | { readonly kind: "overflow"; readonly shown: number };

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
  if (rowWidth(icons) <= available || labelWidths.length === 1) {
    return { kind: "icons", named: false };
  }
  const room = available - SIDE_PANEL_TAB.moreWidth - SIDE_PANEL_TAB.gap;
  const shown = Math.floor(
    (room + SIDE_PANEL_TAB.gap) / (SIDE_PANEL_TAB.iconWidth + SIDE_PANEL_TAB.gap),
  );
  return { kind: "overflow", shown: Math.max(1, Math.min(labelWidths.length - 1, shown)) };
}

/**
 * The tabs the strip draws when some go into the menu: the first ones in
 * order, with the open tool always among them in its own place.
 */
export function shownSidePanelTabs<T extends { readonly id: string }>(
  tabs: ReadonlyArray<T>,
  activeTabId: string | undefined,
  shown: number,
): { readonly visible: ReadonlyArray<T>; readonly folded: ReadonlyArray<T> } {
  if (shown >= tabs.length) return { visible: tabs, folded: [] };
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId);
  const keep = new Set<number>();
  for (let index = 0; index < shown; index += 1) keep.add(index);
  if (activeIndex >= shown) {
    keep.delete(shown - 1);
    keep.add(activeIndex);
  }
  return {
    visible: tabs.filter((_, index) => keep.has(index)),
    folded: tabs.filter((_, index) => !keep.has(index)),
  };
}
