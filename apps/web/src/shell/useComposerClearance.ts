import { useLayoutEffect, useState, type RefObject } from "react";

/** The room the narrow sheet leaves between its foot and the composer's top. */
const SHEET_COMPOSER_GAP = 8;

/**
 * What stands at a thread's foot: the composer with its pill, the cards that
 * ask over it or the line they are folded to, and the pill alone where a
 * thread is only read. A folded stack keeps the transcript's room over its
 * line, so the line itself is what counts.
 */
const THREAD_FOOT =
  ".thread-composer, .ask-stack:not([data-folded]), .ask-fold, .composer-notices--alone";

const parentLayer = (sheet: HTMLElement): Element | null => sheet.parentElement;

/**
 * How far above the workspace's foot the narrow sheet stops: over the thread's
 * foot it would otherwise lie on, so the person can still type, answer a
 * request and read the pill while a tool is open. A composer inside the sheet
 * (Side Chat's) is the sheet's own. The layer is the sheet's parent: the
 * workspace's layer for the side panel, the thread's pane for Environment.
 */
export function useComposerClearance(
  dock: RefObject<HTMLElement | null>,
  active: boolean,
  layerOf: (sheet: HTMLElement) => Element | null = parentLayer,
): number {
  const [clearance, setClearance] = useState(0);
  useLayoutEffect(() => {
    const sheet = dock.current;
    const layer = sheet === null ? null : layerOf(sheet);
    if (!active || sheet === null || layer === null) {
      setClearance(0);
      return;
    }
    let frame = 0;
    const watched = new Set<Element>();
    const resize =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => schedule());
    const measure = () => {
      frame = 0;
      const box = layer.getBoundingClientRect();
      const left = box.right - sheet.getBoundingClientRect().width;
      let next = 0;
      for (const foot of Array.from(layer.querySelectorAll(THREAD_FOOT))) {
        if (sheet.contains(foot)) continue;
        if (!watched.has(foot)) {
          watched.add(foot);
          resize?.observe(foot);
        }
        const rect = foot.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0 || rect.right <= left) continue;
        next = Math.max(next, Math.ceil(box.bottom - rect.top) + SHEET_COMPOSER_GAP);
      }
      setClearance(next);
    };
    function schedule() {
      if (frame === 0) frame = requestAnimationFrame(measure);
    }
    measure();
    resize?.observe(layer);
    // The live cards' stack grows wider with its second card.
    resize?.observe(sheet);
    // A thread chosen while the sheet is open brings its own foot, and so
    // does a request; what changes inside the sheet never moves one.
    const mutations =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver((records) => {
            if (records.some((record) => !sheet.contains(record.target))) schedule();
          });
    mutations?.observe(layer, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutations?.disconnect();
    };
  }, [active, dock, layerOf]);
  return clearance;
}
