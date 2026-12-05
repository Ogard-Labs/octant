/**
 * Renderer chrome a native page must never be painted over. A native view is a
 * window-level sibling rather than a node in the document, so nothing drawn in
 * React can cover it; while any of these is up the page leaves the window.
 *
 * Every entry excludes `[hidden]` elements and descendants of `[hidden]`
 * ancestors: Base UI popups with `keepMounted` (and Select's closed-trigger
 * typeahead) stay mounted inside a `hidden` positioner while closed, and the
 * thread info panel toggles `hidden` rather than unmounting. A closing popup's
 * positioner stays unhidden until its exit finishes, so leaving chrome still
 * keeps the native view out of the window.
 */
export const RENDERER_OVERLAY_SELECTOR = [
  ".code-board-layer",
  // A divider being dragged across a tile, or a tab being dragged onto the dock.
  ".dock-tiles__drag-shield",
  // A shell or split divider mid-drag: the native page would swallow the pointer.
  ".shell-resize-shield",
  ".rail-placeholder",
  ".workspace-drag-preview",
  ".workspace-drop-overlay",
  // A kept capture being drawn on: the page leaves the window for as long as it is up.
  ".browser-markup",
  ".octant-dialog__backdrop",
  ".octant-dialog__viewport",
  ".octant-dialog__popup",
  // Settings floats over a workspace that stays mounted, Browser pane and all.
  ".octant-sheet__backdrop",
  ".octant-sheet__viewport",
  ".octant-sheet__popup",
  // Floating chrome a click opens over the page area: notices, menus,
  // popovers and disclosures. Tooltips stay out on purpose: they open on
  // hover, and the page leaving the window whenever any tooltip in the window
  // opened would flash it away. The Browser toolbar uses native titles, which
  // the system draws above the native view.
  // The stack stays mounted in the shell for lazy notice hosts, so match only
  // an active toast inside it rather than the empty stack itself.
  ".toast-stack .toast",
  // Live Computer Use approval and Stop panel floating above the workspace.
  ".computer-use-activity",
  // Right Utility Dock tab overflow disclosure menu.
  ".workspace-disclosure",
  // Guided tour callout card and spotlight ring.
  ".guided-tour__card",
  ".guided-tour__ring",
  // Narrow-viewport (<= 680px) sidebar overlay drawer covering the workspace;
  // absent on wide viewports where the sidebar sits side by side.
  '.shell-frame[data-sidebar-drawer-open="true"] > .sidebar',
  '[data-slot="popover-content"]',
  '[data-slot="combobox-content"]',
  '[data-slot="select-content"]',
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="context-menu-content"]',
  ".thread-info__panel",
  ".window-chrome__disclosure",
  ".zen-panel",
]
  .map((selector) => `${selector}:not([hidden]):not([hidden] *)`)
  .join(", ");

/**
 * Overlays that take the page out of the window wherever they stand: a dialog
 * or sheet backdrop stands over the whole window, and a drag or a held divider
 * holds the pointer, which a native page under it would swallow.
 */
const WINDOW_OVERLAY_SELECTOR = [
  ".dock-tiles__drag-shield",
  ".shell-resize-shield",
  ".workspace-drag-preview",
  ".workspace-drop-overlay",
  ".octant-dialog__backdrop",
  ".octant-sheet__backdrop",
].join(", ");

/**
 * The visible renderer overlays matching `selector` that do not host
 * `mountElement`.
 *
 * At narrow widths (<= 960px), the Right Utility Dock wraps its contents —
 * including Browser — inside `<OctantDialog>`. That dialog's viewport and
 * popup are ancestors of `mountElement`, and its `.octant-dialog__backdrop` is
 * the sibling preceding that viewport in the same portal. Those belong to the
 * dialog hosting the Browser itself; any other overlay — including a second
 * dialog, sheet, popover, disclosure, or toast — does not host `mountElement`.
 */
function overlaysAround(selector: string, mountElement: Element): ReadonlyArray<Element> {
  const hostViewport = mountElement.closest(".octant-dialog__viewport");
  const hostPortal = hostViewport?.parentElement ?? null;
  return [...document.querySelectorAll(selector)].filter(
    (match) =>
      !match.contains(mountElement) &&
      !(
        hostPortal !== null &&
        match.classList.contains("octant-dialog__backdrop") &&
        match.parentElement === hostPortal &&
        match.nextElementSibling === hostViewport
      ),
  );
}

/** Whether any visible renderer overlay matching `selector` is open outside `mountElement`. */
export function hasCoveringRendererOverlay(selector: string, mountElement: Element): boolean {
  return overlaysAround(selector, mountElement).length > 0;
}

/**
 * Whether a visible renderer overlay matching `selector` stands over
 * `mountElement`'s rectangle, stands over the whole window or holds the pointer. A native page left the
 * window for any menu anywhere, so opening More tools in the thread's header
 * blanked a Browser page it never touched (reported 2026-12-05); a menu,
 * popover or dialog now takes the page away only where their rectangles meet.
 */
export function hasRendererOverlayOver(selector: string, mountElement: Element): boolean {
  const page = mountElement.getBoundingClientRect();
  return overlaysAround(selector, mountElement).some((overlay) => {
    if (overlay.matches(WINDOW_OVERLAY_SELECTOR)) return true;
    const box = overlay.getBoundingClientRect();
    return (
      box.left < page.right &&
      box.right > page.left &&
      box.top < page.bottom &&
      box.bottom > page.top
    );
  });
}

const NARROW_RIGHT_UTILITY_DOCK_POPUP_SELECTOR =
  "#right-utility-dock.octant-dialog__popup:not([hidden]):not([hidden] *)";

/**
 * Whether any visible renderer overlay matching `selector` is open outside the
 * narrow Right Utility Dock's own dialog shell.
 *
 * When the narrow dock is open, `RENDERER_OVERLAY_SELECTOR` already matches the
 * dock dialog itself so background Code approval views stay hidden, while a
 * Browser surface hosted inside the dock remains interactive and may open a
 * native extension popup. Tracking overlays outside the dock dialog lets
 * `useRendererOverlayReport` re-notify the desktop host to dismiss that popup
 * when a toast, disclosure, sheet, or second dialog opens above the dock.
 */
export function hasNonDockRendererOverlay(selector: string): boolean {
  const dockPopup = document.querySelector(NARROW_RIGHT_UTILITY_DOCK_POPUP_SELECTOR);
  if (dockPopup !== null) {
    return hasCoveringRendererOverlay(selector, dockPopup);
  }
  return document.querySelector(selector) !== null;
}
