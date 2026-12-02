import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OctantHostBridge } from "../shell/hostBridge";
import { useRendererOverlayReport } from "./useRendererOverlayReport";

describe("reporting renderer overlays to the desktop host", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports an initial open overlay synchronously, coalesces bursts per animation frame, and cancels pending frames on unmount", async () => {
    const callbacks: Array<FrameRequestCallback> = [];
    const cancelled: number[] = [];
    let nextId = 1;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = nextId++;
      callbacks.push(callback);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      cancelled.push(id);
    });

    const initial = document.createElement("div");
    initial.className = "computer-use-activity";
    document.body.append(initial);
    const setRendererOverlayOpen = vi.fn(async (_open: boolean) => undefined);
    const bridge = { setRendererOverlayOpen } as unknown as OctantHostBridge;

    const { unmount } = renderHook(() => useRendererOverlayReport(bridge));
    try {
      // Initial mount reports synchronously before any animation frame runs.
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(1);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true);

      // Multiple mutations in one turn schedule at most one animation frame.
      initial.remove();
      const text = document.createElement("span");
      text.textContent = "streamed";
      document.body.append(text);
      const more = document.createElement("span");
      more.textContent = "more";
      document.body.append(more);
      await Promise.resolve();

      expect(callbacks).toHaveLength(1);
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(1);

      act(() => {
        callbacks.shift()?.(16);
      });
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(2);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(false);

      // A mutation followed by unmount cancels the queued animation frame.
      const added = document.createElement("div");
      added.className = "workspace-disclosure";
      document.body.append(added);
      await Promise.resolve();
      expect(callbacks).toHaveLength(1);

      unmount();
      expect(cancelled).toHaveLength(1);
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(2);

      text.remove();
      more.remove();
      added.remove();
    } finally {
      initial.remove();
    }
  });
});
