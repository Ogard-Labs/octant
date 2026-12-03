/**
 * What the window's drag layer leaves and takes in a header of the sheet's top
 * row. Electron subtracts each `window-no-drag` box from the layer, so a
 * control without the class of its own cannot be pressed there, and a box that
 * holds an empty run and has it keeps that run from moving the window.
 */

/** Boxes that hold an empty run: no-drag on one of them is a hole in the row. */
export const WIDE_BOXES: ReadonlyArray<string> = [
  "sidebar__content",
  "sidebar__projects-pane",
  "sidebar-rail__column",
  "sidebar__primary",
  "window-controls",
  "window-chrome",
  "window-chrome__drag-space",
  "window-chrome__trailing",
  "workspace-pane__header",
  "workspace-pane__lead",
  "workspace-pane__window-drag-space",
  "workspace-content-tabs",
  "workspace-content-tabs__list",
  "right-utility-dock",
  "right-utility-dock__toolbar",
  "dock-tile",
  "dock-tile__bar",
  "dock-tile__lead",
  "dock-tile__title",
  "dock-tile__lead-slot",
  "dock-tile__tool-controls",
  "panel-tabs",
  "coordinator-header-controls",
  "navigator-panel__header",
  "navigator-side-panel",
  "start-quick-tools__head",
];

const CONTROL =
  'button, a[href], input, select, textarea, [role="tab"], [role="slider"], [role="separator"]';

/** The controls in a header, by name, that a press would miss because the window takes it. */
export function controlsTheWindowTakes(header: Element): ReadonlyArray<string> {
  return [...header.querySelectorAll(CONTROL)]
    .filter((control) => !control.classList.contains("window-no-drag"))
    .map((control) => control.getAttribute("aria-label") ?? control.textContent);
}

/** The boxes of a header, itself included, that keep an empty run from the window. */
export function runsTheWindowMisses(header: Element): ReadonlyArray<string> {
  return [header, ...header.querySelectorAll(".window-no-drag")]
    .filter((box) => box.classList.contains("window-no-drag"))
    .filter((box) => WIDE_BOXES.some((name) => box.classList.contains(name)))
    .map((box) => box.className);
}
