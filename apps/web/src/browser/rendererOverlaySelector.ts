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
  // The workspace and its Browser remain mounted behind a full page.
  ".octant-page",
  // The narrow window's side panel, docked over the thread: a page under it
  // leaves the window, and a page inside it stays (it contains its mount).
  '#right-utility-dock[data-sheet="true"]',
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
  // The ⌘Q hint, a small message centred in the window.
  ".quit-hint .toast",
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
  // The hidden sidebar's list, floating beside the rail while Home is pointed at.
  ".shell-frame > .sidebar[data-octant-sidebar-peek]",
  '[data-slot="popover-content"]',
  '[data-slot="combobox-content"]',
  '[data-slot="select-content"]',
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="context-menu-content"]',
  ".thread-info__panel",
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
  ".shell-resize-shield",
  ".workspace-drag-preview",
  ".workspace-drop-overlay",
  ".octant-dialog__backdrop",
  ".octant-page",
  ".octant-sheet__backdrop",
].join(", ");

/**
 * The visible renderer overlays matching `selector` that do not host
 * `mountElement`.
 *
 * A Browser can stand inside a dialog, or inside the narrow window's side
 * panel sheet: that dialog's viewport and popup, or the sheet, are ancestors
 * of `mountElement`, and a dialog's `.octant-dialog__backdrop` is the sibling
 * preceding its viewport in the same portal. Those belong to what hosts the
 * Browser itself; any other overlay (a second dialog, a sheet, a popover, a
 * disclosure or a toast) does not host `mountElement`.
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

/**
 * Whether the window has renderer chrome open that the desktop host must
 * know of (it hides the native Code approval view and closes an extension
 * popup). A lasting notice, one that stands for as long as a condition does
 * (a lost connection), is left out: reported, it would hide the approval view
 * for the whole outage. A native Browser page still leaves the window where
 * such a notice stands over it, through `hasRendererOverlayOver`.
 */
export function hasReportableRendererOverlay(selector: string): boolean {
  return [...document.querySelectorAll(selector)].some(
    (overlay) => overlay.closest('[data-lasting="true"]') === null,
  );
}

/** Whether any visible renderer overlay matching `selector` is open outside `mountElement`. */
export function hasCoveringRendererOverlay(selector: string, mountElement: Element): boolean {
  return overlaysAround(selector, mountElement).length > 0;
}

/**
 * Whether a visible renderer overlay matching `selector` stands over
 * `mountElement`'s rectangle, stands over the whole window or holds the pointer. A native page left the
 * window for any menu anywhere, so opening a menu in the thread's header
 * blanked a Browser page it never touched (reported 2026-12-05); a menu,
 * popover or dialog now takes the page away only where their rectangles meet.
 */
export function hasRendererOverlayOver(selector: string, mountElement: Element): boolean {
  const page = mountElement.getBoundingClientRect();
  return overlaysAround(selector, mountElement).some((overlay) => {
    if (overlay.matches(WINDOW_OVERLAY_SELECTOR)) return true;
    const box = settledBox(overlay);
    return (
      box.left < page.right &&
      box.right > page.left &&
      box.top < page.bottom &&
      box.bottom > page.top
    );
  });
}

/**
 * The box an overlay settles into. A popup arrives at 98% about the point it
 * opened from (components.css), and it is measured on its first frame, when
 * nothing changes after: a menu that would reach a few pixels over the page
 * measured clear, and the page stayed drawn over its edge. A scale moves no
 * layout, so undoing the overlay's own scale about its transform origin gives
 * the box it ends at.
 */
function settledBox(overlay: Element): {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
} {
  const box = overlay.getBoundingClientRect();
  const style = getComputedStyle(overlay);
  const scale = Number.parseFloat(style.scale);
  if (!Number.isFinite(scale) || scale <= 0 || scale === 1) return box;
  const [originX = 0, originY = 0] = style.transformOrigin
    .split(" ")
    .map((value) => Number.parseFloat(value) || 0);
  const left = box.left - originX * (1 - scale);
  const top = box.top - originY * (1 - scale);
  return { left, top, right: left + box.width / scale, bottom: top + box.height / scale };
}

const NARROW_RIGHT_UTILITY_DOCK_POPUP_SELECTOR =
  '#right-utility-dock[data-sheet="true"]:not([hidden]):not([hidden] *)';

/**
 * Whether any visible renderer overlay matching `selector` is open outside the
 * narrow window's side panel sheet.
 *
 * When the narrow sheet is open, `RENDERER_OVERLAY_SELECTOR` already matches the
 * sheet itself so background Code approval views stay hidden, while a
 * Browser surface hosted inside the dock remains interactive and may open a
 * native extension popup. Tracking overlays outside the sheet lets
 * `useRendererOverlayReport` re-notify the desktop host to dismiss that popup
 * when a toast, disclosure, sheet, or second dialog opens above the dock.
 */
export function hasNonDockRendererOverlay(selector: string): boolean {
  const dockPopup = document.querySelector(NARROW_RIGHT_UTILITY_DOCK_POPUP_SELECTOR);
  if (dockPopup !== null) {
    return hasCoveringRendererOverlay(selector, dockPopup);
  }
  return hasReportableRendererOverlay(selector);
}
