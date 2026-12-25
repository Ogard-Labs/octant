import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RENDERER_OVERLAY_SELECTOR } from "./rendererOverlaySelector";
import {
  NATIVE_SURFACE_RESIZE_GUARD_PX,
  NATIVE_SURFACE_CARD_GAP_PX,
  coveredByMaximizedSidePanel,
  rectClearOfEnvironmentCard,
  rectClearOfResizeGuard,
  setNativeSurfaceEnvironmentCard,
  setNativeSurfaceResizeGuard,
  signalNativeSurfaceLayoutChange,
  useNativeBrowserSurface,
} from "./useNativeBrowserSurface";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantToast } from "../ui/base/OctantToast";
import { ShellFrame } from "../shell/ShellFrame";

class NoopObserver {
  observe(): void {}
  disconnect(): void {}
}

function Surface(props: { readonly bridge: OctantHostBridge; readonly overlaySelector?: string }) {
  const surface = useNativeBrowserSurface({
    contextId: "60000000-0000-4000-8000-000000000001",
    enabled: true,
    hostBridge: props.bridge,
    overlaySelector: props.overlaySelector ?? "[data-overlay]",
    threadId: "10000000-0000-4000-8000-000000000001",
  });
  return <div ref={surface.mount}>{surface.cover}</div>;
}

/** A menu popup standing at a rectangle of its own. */
function openMenuAt(rect: { x: number; y: number; width: number; height: number }) {
  const menu = document.createElement("div");
  menu.setAttribute("data-slot", "dropdown-menu-content");
  // Its own property: a spy on the element would re-mock the prototype's spy
  // that places the page, and move the page with the menu.
  Object.defineProperty(menu, "getBoundingClientRect", { value: () => DOMRect.fromRect(rect) });
  document.body.append(menu);
  return menu;
}

describe("a native page under a maximized side panel", () => {
  it("is covered in the thread column and the bottom panel, never in the side panel itself", () => {
    document.body.innerHTML = `
      <div class="workspace-layer" data-side-panel-maximized="true">
        <div class="primary-workspace-layer"><div id="thread"></div></div>
        <div class="bottom-utility-panel"><div id="bottom"></div></div>
        <aside class="right-utility-dock"><div id="panel"></div></aside>
      </div>
      <div class="workspace-layer"><div id="beside"></div></div>`;
    const at = (id: string) => {
      const found = document.getElementById(id);
      if (found === null) throw new Error(id);
      return found;
    };
    expect(coveredByMaximizedSidePanel(at("thread"))).toBe(true);
    expect(coveredByMaximizedSidePanel(at("bottom"))).toBe(true);
    expect(coveredByMaximizedSidePanel(at("panel"))).toBe(false);
    expect(coveredByMaximizedSidePanel(at("beside"))).toBe(false);
    document.body.innerHTML = "";
  });
});

describe("a native browser surface", () => {
  afterEach(() => {
    // The card is module state: a test that fails before closing it must not
    // leave the next test's page giving way to it.
    setNativeSurfaceEnvironmentCard(undefined);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup() {
    vi.stubGlobal("ResizeObserver", NoopObserver);
    vi.stubGlobal("IntersectionObserver", NoopObserver);
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue({
      length: 1,
    } as unknown as DOMRectList);
    let left = 100;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
      DOMRect.fromRect({ x: left, y: 200, width: 300, height: 400 }),
    );
    const update = vi.fn(async () => undefined);
    const bridge = {
      attachBrowserSurface: vi.fn(async () => ({})),
      updateBrowserSurfaceBounds: update,
      detachBrowserSurface: vi.fn(async () => undefined),
    } as unknown as OctantHostBridge;
    return { bridge, update, moveTo: (next: number) => (left = next) };
  }

  const frame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

  it("reads its bounds again when the layout around it moves it without resizing it", async () => {
    const { bridge, update, moveTo } = setup();
    render(<Surface bridge={bridge} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());

    moveTo(500);
    signalNativeSurfaceLayoutChange();
    signalNativeSurfaceLayoutChange();
    await frame();

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ bounds: { x: 500, y: 200, width: 300, height: 400 } }),
    );
  });

  it("does not call the host when the signal finds it where it already was", async () => {
    const { bridge, update } = setup();
    render(<Surface bridge={bridge} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());

    signalNativeSurfaceLayoutChange();
    await frame();

    expect(update).not.toHaveBeenCalled();
  });

  it("re-syncs bounds when an ancestor shell frame toggles Navigator and translates the page without resizing it", async () => {
    const { bridge, update, moveTo } = setup();
    const { container } = render(
      <div className="shell shell-frame">
        <div className="workspace-layer">
          <Surface bridge={bridge} />
        </div>
      </div>,
    );
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());

    const frameEl = container.querySelector<HTMLElement>(".shell-frame");
    expect(frameEl).not.toBeNull();
    moveTo(420);
    act(() => {
      frameEl?.classList.add("shell--navigator-open");
    });

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ bounds: { x: 420, y: 200, width: 300, height: 400 } }),
    );
  });

  it("keeps the page clear of a held divider and shows it at the final bounds when the divider is let go", async () => {
    const { bridge, update, moveTo } = setup();
    render(<Surface bridge={bridge} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalled());

    // The tile's left edge is at 100 and its pointer is dragging the divider there.
    setNativeSurfaceResizeGuard({ axis: "x", at: 90 });
    await frame();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        bounds: { x: 90 + NATIVE_SURFACE_RESIZE_GUARD_PX, y: 200, width: 270, height: 400 },
      }),
    );
    expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();

    moveTo(160);
    setNativeSurfaceResizeGuard(undefined);
    await frame();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ bounds: { x: 160, y: 200, width: 300, height: 400 } }),
    );
    expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();
  });

  it("takes the page out of the window while the Environment card covers it, and brings it back when the card closes", async () => {
    const { bridge } = setup();
    render(<Surface bridge={bridge} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));

    // The page stands at (100, 200) to (400, 600); the card covers all of it,
    // with no room beside it or below it.
    const card = document.createElement("div");
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 90, y: 150, width: 320, height: 490 }),
    );
    act(() => setNativeSurfaceEnvironmentCard(card));
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

    act(() => setNativeSurfaceEnvironmentCard(undefined));
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
  });

  it("takes the page out of the window when the side panel is maximized over it with its bounds unchanged, and brings it back", async () => {
    const { bridge, update } = setup();
    const { container } = render(
      <div className="workspace-layer">
        <div className="primary-workspace-layer">
          <Surface bridge={bridge} />
        </div>
      </div>,
    );
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
    const layer = container.querySelector<HTMLElement>(".workspace-layer");

    act(() => layer?.setAttribute("data-side-panel-maximized", "true"));
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

    act(() => layer?.removeAttribute("data-side-panel-maximized"));
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
    expect(update).not.toHaveBeenCalled();
  });

  it("takes the page out of the window while its panel is out of sight behind Settings, and brings it back", async () => {
    const { bridge } = setup();
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class extends NoopObserver {
        constructor(callback: () => void) {
          super();
          resized.push(callback);
        }
      },
    );
    const { container } = render(
      <aside className="right-utility-dock">
        <Surface bridge={bridge} />
      </aside>,
    );
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
    const panel = container.querySelector<HTMLElement>(".right-utility-dock");
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(
      () => ({ length: panel?.hidden === true ? 0 : 1 }) as DOMRectList,
    );
    const show = (shown: boolean) =>
      act(() => {
        panel?.toggleAttribute("hidden", !shown);
        // A panel taken out of the layout measures nothing, which the browser reports.
        for (const report of resized) report();
      });

    show(false);
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));
    expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1);

    show(true);
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
  });

  it("keeps a Browser page in the window while a menu opens elsewhere", async () => {
    const { bridge } = setup();
    render(<Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));

    // The page stands at (100, 200) to (400, 600); the menu opens from the
    // thread's header, clear of it.
    const menu = openMenuAt({ x: 600, y: 40, width: 220, height: 300 });
    try {
      await frame();
      await frame();
      expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();
    } finally {
      menu.remove();
    }
  });

  it("takes the page out for a menu that reaches over it once settled, measured on its first frame", async () => {
    const { bridge } = setup();
    render(<Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));

    // Settled, the menu stands at x 396 to 616, over the page's right edge
    // (400) by 4px. It arrives at 98% about its top-right corner, so on its
    // first frame it is drawn from x 400.4, clear of the page.
    const menu = openMenuAt({ x: 400.4, y: 250, width: 215.6, height: 294 });
    menu.style.setProperty("scale", "0.98");
    menu.style.setProperty("transform-origin", "220px 0px");
    try {
      await frame();
      await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));
    } finally {
      menu.remove();
    }
  });

  it("shows the page's last picture while a menu covers it", async () => {
    const { bridge } = setup();
    const picture = "data:image/jpeg;base64,/9j/bGFzdA==";
    const capture = vi.fn(async () => picture);
    const { container } = render(
      <Surface
        bridge={{ ...bridge, captureBrowserSurfacePreview: capture }}
        overlaySelector={RENDERER_OVERLAY_SELECTOR}
      />,
    );
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));

    const menu = openMenuAt({ x: 300, y: 250, width: 220, height: 300 });
    try {
      await frame();
      await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(container.querySelector("img.native-page-picture")).toHaveAttribute("src", picture),
      );
      expect(capture).toHaveBeenCalledWith({
        contextId: "60000000-0000-4000-8000-000000000001",
        threadId: "10000000-0000-4000-8000-000000000001",
      });
    } finally {
      menu.remove();
    }
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
    expect(container.querySelector("img.native-page-picture")).toBeNull();
  });

  it("attaches again only after a slow detach has finished when an overlay comes and goes", async () => {
    const { bridge } = setup();
    const order: string[] = [];
    let finishDetach: () => void = () => {};
    vi.mocked(bridge.attachBrowserSurface as () => Promise<unknown>).mockImplementation(
      async () => {
        order.push("attach");
        return {};
      },
    );
    vi.mocked(bridge.detachBrowserSurface as () => Promise<void>).mockImplementation(async () => {
      order.push("detach:start");
      await new Promise<void>((done) => {
        finishDetach = done;
      });
      order.push("detach:end");
    });
    render(<Surface bridge={bridge} />);
    await waitFor(() => expect(order).toEqual(["attach"]));

    const overlay = document.createElement("div");
    overlay.setAttribute("data-overlay", "");
    document.body.append(overlay);
    await waitFor(() => expect(order).toEqual(["attach", "detach:start"]));
    overlay.remove();
    // The overlay is already gone while the host is still taking the page out.
    await frame();
    expect(order).toEqual(["attach", "detach:start"]);

    finishDetach();
    await waitFor(() => expect(order).toEqual(["attach", "detach:start", "detach:end", "attach"]));
  });

  it("attaches with an empty toast stack, detaches while a toast is shown, and attaches again after dismissal", async () => {
    const { bridge } = setup();
    function ShellWithToasts(props: { readonly showToast: boolean }) {
      return (
        <>
          <Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />
          <div className="toast-stack">
            {props.showToast ? (
              <OctantToast
                detail="Press Q again to quit."
                onDismiss={() => undefined}
                title="Quit Octant?"
              />
            ) : null}
          </div>
        </>
      );
    }

    const { rerender } = render(<ShellWithToasts showToast={false} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
    expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();

    rerender(<ShellWithToasts showToast />);
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

    rerender(<ShellWithToasts showToast={false} />);
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
  });

  it("ignores a closed keepMounted popover, detaches while it is open, and attaches again when it closes", async () => {
    const user = userEvent.setup();
    const { bridge } = setup();
    function ShellWithKeepMountedPopover() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />
          <OctantPopover
            keepMounted
            onOpenChange={setOpen}
            open={open}
            title="Workspace options"
            trigger="Options"
            triggerLabel="Workspace options"
          >
            <p>Kept form state</p>
          </OctantPopover>
        </>
      );
    }

    render(<ShellWithKeepMountedPopover />);
    expect(document.querySelector('[data-slot="popover-content"]')).not.toBeNull();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
    expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Workspace options" }));
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

    await user.keyboard("{Escape}");
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
  });

  it.each([
    "popover-content",
    "combobox-content",
    "select-content",
    "dropdown-menu-content",
    "context-menu-content",
  ])("ignores a hidden %s popup positioner and detaches once it becomes visible", async (slot) => {
    const { bridge } = setup();
    const positioner = document.createElement("div");
    positioner.hidden = true;
    const popup = document.createElement("div");
    popup.setAttribute("data-slot", slot);
    positioner.append(popup);
    document.body.append(positioner);
    try {
      render(<Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />);
      await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
      expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();

      positioner.hidden = false;
      await frame();
      await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

      positioner.hidden = true;
      await frame();
      await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
    } finally {
      positioner.remove();
    }
  });

  it("stays attached inside the narrow side panel sheet and detaches when a second dialog or toast opens above it", async () => {
    const { bridge } = setup();
    function NarrowDockShell(props: {
      readonly secondDialogOpen: boolean;
      readonly showToast?: boolean;
    }) {
      return (
        <>
          <aside className="right-utility-dock" data-sheet="true" id="right-utility-dock">
            <Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />
          </aside>
          {props.secondDialogOpen ? (
            <OctantDialog label="Settings" onClose={() => undefined} open popupId="settings-dialog">
              <p>Dialog above the dock</p>
            </OctantDialog>
          ) : null}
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

    const { rerender } = render(<NarrowDockShell secondDialogOpen={false} />);
    expect(document.querySelector('#right-utility-dock[data-sheet="true"]')).not.toBeNull();
    expect(document.querySelector(".octant-dialog__backdrop")).toBeNull();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
    expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();

    rerender(<NarrowDockShell secondDialogOpen />);
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

    rerender(<NarrowDockShell secondDialogOpen={false} />);
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));

    rerender(<NarrowDockShell secondDialogOpen={false} showToast />);
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["computer use activity panel", "computer-use-activity"],
    ["dock overflow disclosure", "workspace-disclosure"],
    ["guided tour card", "guided-tour__card"],
    ["guided tour ring", "guided-tour__ring"],
  ])(
    "detaches while a %s is shown and attaches again once it closes",
    async (_label, className) => {
      const { bridge } = setup();
      render(<Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />);
      await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));

      const overlay = document.createElement("div");
      overlay.className = className;
      document.body.append(overlay);
      try {
        await frame();
        await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

        overlay.remove();
        await frame();
        await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
      } finally {
        overlay.remove();
      }
    },
  );

  it("detaches when the narrow sidebar overlay drawer opens without detaching for the side-by-side desktop sidebar", async () => {
    const { bridge } = setup();
    function FramedShell(props: { readonly sidebarDrawerOpen: boolean }) {
      return (
        <ShellFrame
          chrome={<header>Chrome</header>}
          contextSidebarWidth={420}
          material="opaque"
          onCommitSidebarWidth={vi.fn()}
          onPreviewSidebarWidth={vi.fn()}
          sidebar={<aside className="sidebar">Sidebar</aside>}
          sidebarDrawerOpen={props.sidebarDrawerOpen}
          sidebarResizable={false}
          sidebarWidth={240}
          wideContextOpen={false}
          workspace={<Surface bridge={bridge} overlaySelector={RENDERER_OVERLAY_SELECTOR} />}
        />
      );
    }

    const { rerender } = render(<FramedShell sidebarDrawerOpen={false} />);
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(1));
    expect(bridge.detachBrowserSurface).not.toHaveBeenCalled();

    rerender(<FramedShell sidebarDrawerOpen />);
    await frame();
    await waitFor(() => expect(bridge.detachBrowserSurface).toHaveBeenCalledTimes(1));

    rerender(<FramedShell sidebarDrawerOpen={false} />);
    await frame();
    await waitFor(() => expect(bridge.attachBrowserSurface).toHaveBeenCalledTimes(2));
  });
});

describe("keeping a native page clear of a held divider", () => {
  const rect = { left: 100, top: 200, right: 400, bottom: 600 };

  it("pulls the near edge back on the side of the pointer the page is on", () => {
    expect(rectClearOfResizeGuard(rect, { axis: "x", at: 90 })).toEqual({
      ...rect,
      left: 90 + NATIVE_SURFACE_RESIZE_GUARD_PX,
    });
    expect(rectClearOfResizeGuard(rect, { axis: "x", at: 420 })).toEqual({
      ...rect,
      right: 420 - NATIVE_SURFACE_RESIZE_GUARD_PX,
    });
    expect(rectClearOfResizeGuard(rect, { axis: "y", at: 190 })).toEqual({
      ...rect,
      top: 190 + NATIVE_SURFACE_RESIZE_GUARD_PX,
    });
  });

  it("leaves a page that is already clear, or a drag that is over, as it was", () => {
    expect(rectClearOfResizeGuard(rect, { axis: "x", at: 20 })).toEqual(rect);
    expect(rectClearOfResizeGuard(rect, undefined)).toBe(rect);
  });
});

describe("giving way to the floating Environment card", () => {
  const rect = { left: 100, top: 40, right: 700, bottom: 600 };

  it("ends the page before the card's left edge where the card stands over its corner", () => {
    const card = { left: 380, top: 48, right: 690, bottom: 300 };
    expect(rectClearOfEnvironmentCard(rect, card)).toEqual({
      ...rect,
      right: 380 - NATIVE_SURFACE_CARD_GAP_PX,
    });
    expect(NATIVE_SURFACE_CARD_GAP_PX).toBe(8);
  });

  it("leaves a page the card does not touch, or no card, as it was", () => {
    expect(
      rectClearOfEnvironmentCard(rect, { left: 380, top: 48, right: 690, bottom: 300 }),
    ).not.toBe(rect);
    expect(rectClearOfEnvironmentCard(rect, { left: 720, top: 48, right: 1000, bottom: 300 })).toBe(
      rect,
    );
    expect(rectClearOfEnvironmentCard(rect, { left: 380, top: 620, right: 690, bottom: 700 })).toBe(
      rect,
    );
    expect(rectClearOfEnvironmentCard(rect, undefined)).toBe(rect);
  });

  it("leaves no page where the card covers it with no room beside or below it", () => {
    expect(
      rectClearOfEnvironmentCard(
        { left: 720, top: 110, right: 1000, bottom: 400 },
        { left: 682, top: 52, right: 990, bottom: 650 },
      ),
    ).toBeUndefined();
  });

  it("starts the page below the card when the card covers the page's whole width", () => {
    const card = { left: 90, top: 48, right: 710, bottom: 300 };
    expect(rectClearOfEnvironmentCard(rect, card)).toEqual({
      ...rect,
      top: 300 + NATIVE_SURFACE_CARD_GAP_PX,
    });
  });
});
