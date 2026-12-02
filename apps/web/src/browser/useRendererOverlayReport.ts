import { useEffect } from "react";
import type { OctantHostBridge } from "../shell/hostBridge";
import { RENDERER_OVERLAY_SELECTOR } from "./rendererOverlaySelector";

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
    let frame: number | undefined;
    const sync = () => {
      const next = document.querySelector(RENDERER_OVERLAY_SELECTOR) !== null;
      if (next === open) return;
      open = next;
      void report.call(hostBridge, next);
    };
    // Every DOM insertion anywhere in the document reaches here, streamed
    // transcript text included. Coalesce to one selector scan per frame and
    // report only transitions.
    const observer = new MutationObserver(() => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        sync();
      });
    });
    // `hidden` covers overlays that stay mounted while closed, such as the
    // thread info panel and kept-mounted Base UI popups; `data-sidebar-drawer-open`
    // covers the narrow-viewport sidebar drawer toggling over the workspace.
    observer.observe(document.body, {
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
