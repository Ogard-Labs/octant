import { useEffect } from "react";
import type { OctantHostBridge } from "../shell/hostBridge";
import {
  hasNonDockRendererOverlay,
  hasReportableRendererOverlay,
  RENDERER_OVERLAY_SELECTOR,
} from "./rendererOverlaySelector";

/**
 * Tells the desktop host whenever renderer chrome that native views must not
 * cover opens or closes. The host closes an open extension popup and hides
 * the Code approval view while it is up: both are native windows the renderer
 * cannot paint over. Reports only transitions, and only on hosts that listen.
 */
export function useRendererOverlayReport(hostBridge: OctantHostBridge | undefined): void {
  useEffect(() => {
    const report = hostBridge?.setRendererOverlayOpen;
    if (report === undefined || typeof MutationObserver === "undefined") return;
    let open = false;
    let nonDockOpen = false;
    let frame: number | undefined;
    const sync = () => {
      const next = hasReportableRendererOverlay(RENDERER_OVERLAY_SELECTOR);
      // While the narrow Right Utility Dock dialog is open, `next` is already
      // true so background Code approval views stay hidden, yet a Browser
      // surface inside the dock can still open a native extension popup.
      // Re-reporting `true` when any overlay opens outside the dock dismisses
      // that popup on the host without changing the IPC contract.
      const nextNonDock = next && hasNonDockRendererOverlay(RENDERER_OVERLAY_SELECTOR);
      const shouldReport = next !== open || (nextNonDock && !nonDockOpen);
      open = next;
      nonDockOpen = nextNonDock;
      if (!shouldReport) return;
      void report.call(hostBridge, next);
    };
    // Skip pure childList insertions/removals inside streaming transcripts and
    // terminals unless an added/removed element carries an overlay role/slot,
    // avoiding a whole-document 27-branch selector scan on every streaming frame.
    const observer = new MutationObserver((records) => {
      if (frame !== undefined) return;
      if (!mutationMayAffectOverlay(records)) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        sync();
      });
    });
    // `hidden` covers overlays that stay mounted while closed, such as the
    // thread info panel and kept-mounted Base UI popups; `data-sidebar-drawer-open`
    // covers the narrow-viewport sidebar drawer toggling over the workspace.
    // The window question stands in an element of its own under <html>, outside
    // body (WindowAskHost), so the whole document is watched, not body alone.
    observer.observe(document.documentElement, {
      attributeFilter: ["hidden", "data-sidebar-drawer-open"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    sync();
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (open) void report.call(hostBridge, false);
    };
  }, [hostBridge]);
}

function mutationMayAffectOverlay(records: ReadonlyArray<MutationRecord>): boolean {
  for (const record of records) {
    const target = record.target;
    if (!(target instanceof Element)) return true;
    const inIgnoredSubtree =
      target.closest("[data-transcript-window], .xterm, .monaco-editor, .composer-input") !== null;
    if (record.type !== "childList") {
      if (!inIgnoredSubtree || target.matches(RENDERER_OVERLAY_SELECTOR)) return true;
      continue;
    }
    if (!inIgnoredSubtree) return true;
    for (const node of record.addedNodes) {
      if (node instanceof Element && node.matches(RENDERER_OVERLAY_SELECTOR)) return true;
    }
    for (const node of record.removedNodes) {
      if (node instanceof Element && node.matches(RENDERER_OVERLAY_SELECTOR)) return true;
    }
  }
  return false;
}
