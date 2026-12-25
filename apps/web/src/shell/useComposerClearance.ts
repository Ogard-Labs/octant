import { useLayoutEffect, useState, type RefObject } from "react";

/** The room the narrow sheet leaves between its foot and the composer's top. */
const SHEET_COMPOSER_GAP = 8;

/** The composer and the cards that ask over it: what a thread needs to be answered. */
export const THREAD_FOOT = ".thread-composer, .ask-stack";

const parentLayer = (sheet: HTMLElement): Element | null => sheet.parentElement;

/**
 * How far above the workspace's foot the narrow sheet stops: over the
 * composers it would otherwise lie on, so the person can still type while a
 * tool is open. A composer inside the sheet (Side Chat's) is the sheet's own.
 * The layer is the sheet's parent: the workspace's layer for the side panel,
 * the thread's pane for Environment. `clear` names what the sheet stands
 * clear of, the composers unless a caller names more.
 */
export function useComposerClearance(
  dock: RefObject<HTMLElement | null>,
  active: boolean,
  layerOf: (sheet: HTMLElement) => Element | null = parentLayer,
  clear = ".thread-composer",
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
      for (const composer of Array.from(layer.querySelectorAll(clear))) {
        if (sheet.contains(composer)) continue;
        if (!watched.has(composer)) {
          watched.add(composer);
          resize?.observe(composer);
        }
        const rect = composer.getBoundingClientRect();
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
    // A thread chosen while the sheet is open brings its own composer; what
    // changes inside the sheet never moves one.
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
  }, [active, clear, dock, layerOf]);
  return clearance;
}
