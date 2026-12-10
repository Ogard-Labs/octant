import { act, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantToast } from "../ui/base/OctantToast";
import { useRendererOverlayReport } from "./useRendererOverlayReport";

function overlayBridge(setRendererOverlayOpen: (open: boolean) => Promise<void>): OctantHostBridge {
  return { setRendererOverlayOpen } as unknown as OctantHostBridge;
}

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
    const bridge = overlayBridge(setRendererOverlayOpen);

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

  it("re-reports an open overlay when a toast, disclosure, sheet, or second dialog opens above the narrow Right Utility Dock", async () => {
    const callbacks: Array<FrameRequestCallback> = [];
    let nextId = 1;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = nextId++;
      callbacks.push(callback);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);

    const flushFrame = async () => {
      await Promise.resolve();
      act(() => {
        while (callbacks.length > 0) callbacks.shift()?.(16);
      });
    };

    const setRendererOverlayOpen = vi.fn(async (_open: boolean) => undefined);
    const bridge = overlayBridge(setRendererOverlayOpen);

    function NarrowDockShell(props: {
      readonly dockOpen: boolean;
      readonly showToast?: boolean;
      readonly showDisclosure?: boolean;
      readonly showSheet?: boolean;
      readonly showSecondDialog?: boolean;
    }) {
      useRendererOverlayReport(bridge);
      return (
        <>
          {props.dockOpen ? (
            <OctantDialog
              label="Browser"
              onClose={() => undefined}
              open
              popupId="right-utility-dock"
            >
              <div>Narrow dock Browser</div>
              {props.showDisclosure ? <div className="workspace-disclosure">Tabs</div> : null}
            </OctantDialog>
          ) : null}
          {props.showSecondDialog ? (
            <OctantDialog label="Settings" onClose={() => undefined} open popupId="settings-dialog">
              <p>Dialog above the dock</p>
            </OctantDialog>
          ) : null}
          {props.showSheet ? <div className="octant-sheet__popup">Settings sheet</div> : null}
          <div className="toast-stack">
            {props.showToast ? (
              <OctantToast
                detail="Overlay notice"
                onDismiss={() => undefined}
                title="Notice above dock"
              />
            ) : null}
          </div>
        </>
      );
    }

    const { rerender, unmount } = render(<NarrowDockShell dockOpen />);
    try {
      await flushFrame();
      // Narrow dock itself keeps Code approvals obscured.
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(1);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true);

      // Opening a toast above the narrow dock re-emits true to dismiss any dock extension popup.
      rerender(<NarrowDockShell dockOpen showToast />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(2);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true);

      // Closing the toast leaves the narrow dock open without un-obscuring approvals.
      rerender(<NarrowDockShell dockOpen />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(2);

      // Opening a dock disclosure menu re-emits true.
      rerender(<NarrowDockShell dockOpen showDisclosure />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(3);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true);

      rerender(<NarrowDockShell dockOpen />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(3);

      // Opening a Settings sheet re-emits true.
      rerender(<NarrowDockShell dockOpen showSheet />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(4);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true);

      rerender(<NarrowDockShell dockOpen />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(4);

      // Opening a second dialog above the narrow dock re-emits true.
      rerender(<NarrowDockShell dockOpen showSecondDialog />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(5);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true);

      // Closing both the second dialog and the narrow dock reports false once.
      rerender(<NarrowDockShell dockOpen={false} />);
      await flushFrame();
      expect(setRendererOverlayOpen).toHaveBeenCalledTimes(6);
      expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(false);
    } finally {
      unmount();
    }
  });

  it("reports the window question, which stands in its own element outside body", async () => {
    const setRendererOverlayOpen = vi.fn(async (_open: boolean) => undefined);
    const { unmount } = renderHook(() =>
      useRendererOverlayReport(overlayBridge(setRendererOverlayOpen)),
    );
    const host = document.createElement("div");
    host.dataset.octantWindowAsk = "";
    document.documentElement.append(host);
    try {
      expect(setRendererOverlayOpen).not.toHaveBeenCalled();
      const popup = document.createElement("div");
      popup.className = "octant-dialog__popup";
      host.append(popup);
      await vi.waitFor(() => expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(true));

      popup.remove();
      await vi.waitFor(() => expect(setRendererOverlayOpen).toHaveBeenLastCalledWith(false));
    } finally {
      host.remove();
      unmount();
    }
  });
});
