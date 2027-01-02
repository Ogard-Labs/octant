import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { ThemeTypographyProvider } from "../theme/TypographyProvider";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  nativeSurfaceEnvironmentCardRect,
  rectClearOfEnvironmentCard,
} from "../browser/useNativeBrowserSurface";
import {
  PANE_TOOL_OPENED_EVENT,
  PANEL_TOOL_OPENED_EVENT,
  setEnvironmentCardHost,
} from "./environmentCardHost";
import { writeEnvironmentPinned } from "./environmentPinned";
import { useEnvironmentPictureSlot } from "./environmentPictureSlot";
import { EnvironmentPart } from "../environment/EnvironmentGroup";
import { FloatingEnvironment } from "./FloatingEnvironment";
import { PaneDockToolsContext } from "./PaneDockTools";
import { followPanelToggleSlot } from "./panelToggleSlot";

/** The rectangle a native page would take, given the card the shell last registered. */
function pageAround(page: { left: number; top: number; right: number; bottom: number }) {
  return rectClearOfEnvironmentCard(page, nativeSurfaceEnvironmentCardRect());
}

afterEach(() => {
  act(() => setEnvironmentCardHost(null));
  act(() => writeEnvironmentPinned(false));
});

describe("the floating Environment card", () => {
  it("leads its sheet with Back to thread on a phone, where nothing is left beside it", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 680px)",
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 390, 844));
    act(() => setEnvironmentCardHost(host));
    const onClose = vi.fn();
    try {
      render(
        <FloatingEnvironment onClose={onClose}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "thread");
      const back = within(card).getByRole("button", { name: "Back to thread" });
      expect(back).toHaveFocus();
      expect(within(card).queryByRole("button", { name: "Close Environment" })).toBeNull();
      await userEvent.click(back);
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      pane.remove();
    }
  });

  it("holds Pin and Close in its header at the top, pinned or not, and keeps the keyboard on Pin", async () => {
    const user = userEvent.setup();
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    document.body.append(host);
    act(() => setEnvironmentCardHost(host));
    try {
      render(
        <FloatingEnvironment note="Nothing starts until you send." onClose={vi.fn()}>
          <EnvironmentPart group="git" label="Git">
            <p>Checkout facts</p>
          </EnvironmentPart>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      const bar = card.firstElementChild as HTMLElement;
      expect(within(bar).getByRole("heading", { name: "Environment" })).toBeVisible();
      const close = within(bar).getByRole("button", { name: "Close Environment" });
      const pin = within(bar).getByRole("button", { name: "Pin Environment to thread" });
      expect(bar.lastElementChild).toBe(close);
      expect(within(card).getAllByRole("button", { name: "Close Environment" })).toHaveLength(1);
      // Unpinned, the last row is what the thread can be given, and a note.
      const foot = card.lastElementChild as HTMLElement;
      expect(foot.firstElementChild).toHaveAttribute("data-octant-environment-foot");
      expect(foot).toHaveTextContent("Nothing starts until you send.");
      expect(within(foot).queryAllByRole("button")).toHaveLength(0);
      await user.tab();
      expect(pin).toHaveFocus();
      await user.tab();
      expect(close).toHaveFocus();

      // Pinned as a column nothing in the header moves, and the foot goes: the
      // Add menu ends the list, and the note ends the body.
      act(() => pin.focus());
      await user.keyboard("{Enter}");
      expect(within(bar).getByRole("button", { name: "Unpin Environment" })).toBe(pin);
      expect(pin).toHaveFocus();
      expect(within(bar).getByRole("button", { name: "Close Environment" })).toBe(close);
      expect(card.querySelector("[data-octant-environment-foot]")).toBeNull();
      expect(card.querySelector(".floating-environment__body")).toHaveTextContent(
        "Checkout factsNothing starts until you send.",
      );
      await user.keyboard("{Enter}");
      expect(within(bar).getByRole("button", { name: "Pin Environment to thread" })).toHaveFocus();
    } finally {
      host.remove();
    }
  });

  it("shows Close while content is loading", () => {
    render(
      <FloatingEnvironment onClose={vi.fn()}>
        <p>Checkout facts</p>
      </FloatingEnvironment>,
    );
    const card = screen.getByRole("region", { name: "Environment" });
    expect(within(card).getByRole("button", { name: "Close Environment" })).toBeVisible();
    expect(card.querySelector(".floating-environment__body")?.textContent).toContain(
      "Checkout facts",
    );
  });

  it("keeps focus on Close, and Escape still closing the card, when the content arrives after the card", () => {
    const onClose = vi.fn();
    const content = (arrived: boolean) =>
      arrived ? (
        <EnvironmentPart group="git" label="Git">
          <p>Checkout facts</p>
        </EnvironmentPart>
      ) : (
        <p>Loading</p>
      );
    const { rerender } = render(
      <FloatingEnvironment onClose={onClose}>{content(false)}</FloatingEnvironment>,
    );
    const close = screen.getByRole("button", { name: "Close Environment" });
    act(() => close.focus());
    expect(close).toHaveFocus();
    rerender(<FloatingEnvironment onClose={onClose}>{content(true)}</FloatingEnvironment>);
    expect(screen.getByRole("group", { name: "Git" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Close Environment" })).toBe(close);
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on Pin while the inspector content is replaced", async () => {
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    document.body.append(host);
    act(() => setEnvironmentCardHost(host));
    try {
      const content = (arrived: boolean) =>
        arrived ? (
          <EnvironmentPart group="git" label="Git">
            <p>Checkout facts</p>
          </EnvironmentPart>
        ) : (
          <p>Loading</p>
        );
      const { rerender } = render(
        <FloatingEnvironment onClose={vi.fn()}>{content(true)}</FloatingEnvironment>,
      );
      const pin = await within(host).findByRole("button", { name: "Pin Environment to thread" });
      act(() => pin.focus());
      expect(pin).toHaveFocus();
      rerender(<FloatingEnvironment onClose={vi.fn()}>{content(false)}</FloatingEnvironment>);
      expect(within(host).getByText("Loading")).toBeVisible();
      expect(within(host).getByRole("button", { name: "Pin Environment to thread" })).toBe(pin);
      expect(pin).toHaveFocus();
    } finally {
      host.remove();
    }
  });

  it("closes from its Close button without taking the keyboard", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <FloatingEnvironment onClose={onClose}>
        <p>Checkout facts</p>
      </FloatingEnvironment>,
    );
    await user.click(screen.getByRole("button", { name: "Close Environment" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from Escape inside it, unless something inside it used the key first", () => {
    const onClose = vi.fn();
    render(
      <FloatingEnvironment onClose={onClose}>
        <button type="button">Row</button>
        <button
          onKeyDown={(event) => {
            if (event.key === "Escape") event.preventDefault();
          }}
          type="button"
        >
          Menu trigger
        </button>
      </FloatingEnvironment>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Menu trigger" }), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Row" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Environment open when the person presses in the thread or presses Escape there", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <main>
          <button type="button">Thread</button>
        </main>
        <FloatingEnvironment onClose={onClose}>
          <p>Checkout facts</p>
        </FloatingEnvironment>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Thread" }));
    await user.keyboard("{Escape}");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Environment" })).toBeVisible();
  });

  it("stands in the shell's place for it, outside the dock that draws it", () => {
    const place = document.createElement("div");
    document.body.append(place);
    act(() => setEnvironmentCardHost(place));
    const { container } = render(
      <FloatingEnvironment onClose={vi.fn()}>
        <p>Checkout facts</p>
      </FloatingEnvironment>,
    );
    expect(within(place).getByRole("region", { name: "Environment" })).toBeVisible();
    expect(container.querySelector(".floating-environment")).toBeNull();
    place.remove();
  });

  it("names the page it leads back to when it takes the place of a page that is not a thread", () => {
    const layer = document.createElement("div");
    layer.className = "workspace-layer";
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    pane.dataset.active = "true";
    pane.dataset.surfaceKind = "git-review";
    pane.dataset.paneTitle = "Git";
    layer.append(pane);
    document.body.append(layer);
    vi.spyOn(layer, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 600));
    act(() => setEnvironmentCardHost(layer));
    try {
      render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(layer).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "thread");
      expect(within(card).getByRole("button", { name: "Back to Git" })).toBeVisible();
      expect(within(card).queryByRole("button", { name: "Back to thread" })).toBeNull();
    } finally {
      layer.remove();
      vi.restoreAllMocks();
    }
  });

  it("names the thread again when the pane under the card goes back to one", async () => {
    const layer = document.createElement("div");
    layer.className = "workspace-layer";
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    pane.dataset.active = "true";
    pane.dataset.surfaceKind = "git-review";
    pane.dataset.paneTitle = "Git";
    layer.append(pane);
    document.body.append(layer);
    vi.spyOn(layer, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 600));
    act(() => setEnvironmentCardHost(layer));
    try {
      render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(layer).getByRole("region", { name: "Environment" });
      expect(within(card).getByRole("button", { name: "Back to Git" })).toBeVisible();
      pane.dataset.surfaceKind = "thread";
      pane.dataset.paneTitle = "Why does the list jump";
      await waitFor(() =>
        expect(within(card).getByRole("button", { name: "Back to thread" })).toBeVisible(),
      );
    } finally {
      layer.remove();
      vi.restoreAllMocks();
    }
  });

  it("leads back to the thread, with its pending count, where it takes the thread's place", () => {
    const layer = document.createElement("div");
    layer.className = "workspace-layer";
    document.body.append(layer);
    vi.spyOn(layer, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 600));
    act(() => setEnvironmentCardHost(layer));
    try {
      render(
        <PaneDockToolsContext.Provider
          value={{
            model: { buttons: [], more: [] },
            sidePanelShown: false,
            onPress: vi.fn(),
            onMenuAction: vi.fn(),
            onTogglePanel: vi.fn(),
            pendingCount: 2,
          }}
        >
          <FloatingEnvironment onClose={vi.fn()}>
            <p>Checkout facts</p>
          </FloatingEnvironment>
        </PaneDockToolsContext.Provider>,
      );
      const card = within(layer).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "thread");
      expect(within(card).getByRole("button", { name: "Back to thread" })).toHaveFocus();
      expect(within(card).getByRole("status")).toHaveTextContent("2 pending");
    } finally {
      layer.remove();
      vi.restoreAllMocks();
    }
  });

  it("makes a native page give way to it while it is on screen, and stops when it closes", () => {
    const { unmount } = render(
      <FloatingEnvironment onClose={vi.fn()}>
        <p>Checkout facts</p>
      </FloatingEnvironment>,
    );
    const card = screen.getByRole("region", { name: "Environment" });
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(380, 48, 310, 252));
    const page = { left: 100, top: 40, right: 700, bottom: 600 };
    expect(pageAround(page)).toEqual({ ...page, right: 372 });
    unmount();
    expect(pageAround(page)).toBe(page);
  });

  it("pins inside a thread pane host, stops displacing a native page, and remembers the choice", async () => {
    const user = userEvent.setup();
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    document.body.append(host);
    act(() => setEnvironmentCardHost(host));
    try {
      const first = render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(380, 48, 328, 252));
      const page = { left: 100, top: 40, right: 700, bottom: 600 };
      expect(card).not.toHaveAttribute("data-pinned");
      expect(pageAround(page)).toEqual({ ...page, right: 372 });
      expect(card).toHaveAttribute("data-placement", "column");
      expect(card).toHaveClass("floating-environment--card");
      expect(card.style.width).toBe("280px");

      await user.click(within(host).getByRole("button", { name: "Pin Environment to thread" }));
      expect(card).toHaveAttribute("data-pinned", "true");
      // Pinned it is a part of the pane, not a card on it, and a little wider.
      expect(card).not.toHaveClass("floating-environment--card");
      expect(card.style.width).toBe("320px");
      expect(pageAround(page)).toBe(page);
      first.unmount();

      const second = render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const restored = within(host).getByRole("region", { name: "Environment" });
      expect(restored).toHaveAttribute("data-pinned", "true");
      await user.click(within(host).getByRole("button", { name: "Unpin Environment" }));
      expect(restored).not.toHaveAttribute("data-pinned");
      second.unmount();
    } finally {
      host.remove();
    }
  });

  it("gives way to a tool opened in the pane it covers, and stays beside one it does not cover", () => {
    const resized = new Set<() => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(readonly changed: () => void) {}
        observe() {
          resized.add(this.changed);
        }
        disconnect() {
          resized.delete(this.changed);
        }
      },
    );
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    const width = vi.spyOn(pane, "getBoundingClientRect");
    function resize(px: number) {
      width.mockReturnValue(new DOMRect(0, 0, px, 600));
      act(() => {
        for (const changed of resized) changed();
      });
    }
    resize(1100);
    act(() => setEnvironmentCardHost(host));
    try {
      const onClose = vi.fn();
      render(
        <FloatingEnvironment onClose={onClose}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "column");
      act(() => {
        window.dispatchEvent(new Event(PANE_TOOL_OPENED_EVENT));
      });
      expect(onClose).not.toHaveBeenCalled();
      resize(640);
      expect(card).toHaveAttribute("data-placement", "thread");
      // A sheet docked in the pane: it takes the sheet's width, not the pane's,
      // and knows how far above the pane's foot to stop.
      expect(card.style.width).toBe("");
      expect(card.style.getPropertyValue("--octant-side-sheet-clearance")).toBe("0px");
      act(() => {
        window.dispatchEvent(new Event(PANE_TOOL_OPENED_EVENT));
      });
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      pane.remove();
    }
  });

  it("keeps the pin on across pane and type changes, returning to a complete thread on Escape", async () => {
    const user = userEvent.setup();
    const resized = new Set<() => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(readonly changed: () => void) {}
        observe() {
          resized.add(this.changed);
        }
        disconnect() {
          resized.delete(this.changed);
        }
      },
    );
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    const draft = document.createElement("textarea");
    draft.value = "Keep this draft";
    pane.append(draft, host);
    document.body.append(pane);
    const width = vi.spyOn(pane, "getBoundingClientRect");
    function resize(px: number) {
      width.mockReturnValue(new DOMRect(0, 0, px, 600));
      act(() => {
        for (const changed of resized) changed();
      });
    }
    resize(820);
    draft.focus();
    act(() => setEnvironmentCardHost(host));
    try {
      const onClose = vi.fn();
      const typography = DEFAULT_THEME_SETTINGS.typography;
      const view = (pending: number, size = 13) => (
        <ThemeTypographyProvider typography={{ ...typography, ui: { ...typography.ui, size } }}>
          <PaneDockToolsContext.Provider
            value={{
              model: { buttons: [], more: [] },
              sidePanelShown: false,
              onPress: vi.fn(),
              onMenuAction: vi.fn(),
              onTogglePanel: vi.fn(),
              pendingCount: pending,
            }}
          >
            <FloatingEnvironment onClose={onClose}>
              <p>Checkout facts</p>
            </FloatingEnvironment>
          </PaneDockToolsContext.Provider>
        </ThemeTypographyProvider>
      );
      const { rerender, unmount } = render(view(0));
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "column");
      await user.click(within(card).getByRole("button", { name: "Pin Environment to thread" }));
      resize(812);
      expect(card).toHaveAttribute("data-placement", "column");
      resize(811);
      expect(card).toHaveAttribute("data-placement", "thread");
      // Docked as the pane's sheet beside the thread, its Close is the way back.
      expect(within(card).getByRole("button", { name: "Close Environment" })).toHaveFocus();
      expect(within(card).queryByRole("button", { name: "Back to thread" })).toBeNull();
      expect(within(card).getByRole("button", { name: "Unpin Environment" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      resize(900);
      expect(card).toHaveAttribute("data-placement", "column");
      expect(within(card).getByRole("button", { name: "Close Environment" })).toHaveFocus();
      rerender(view(0, 18));
      expect(card).toHaveAttribute("data-placement", "thread");
      rerender(view(2, 18));
      // The pending requests show in the thread beside the sheet.
      expect(within(card).queryByRole("status")).toBeNull();
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledOnce();
      unmount();
      await waitFor(() => expect(draft).toHaveFocus());
      expect(draft.value).toBe("Keep this draft");
    } finally {
      vi.unstubAllGlobals();
      pane.remove();
    }
  });

  it("floats over the thread beside a tool, leaving focus where it was, until it is pinned", async () => {
    const user = userEvent.setup();
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const draft = document.createElement("textarea");
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(draft, host);
    document.body.append(pane);
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1100, 600));
    act(() => setEnvironmentCardHost(host));
    draft.focus();
    const onClose = vi.fn();
    const onStand = vi.fn();
    try {
      render(
        <FloatingEnvironment onClose={onClose} onStand={onStand} tools="busy">
          <button type="button">Checkout facts</button>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card).toBeVisible();
      expect(card).toHaveAttribute("data-placement", "over");
      expect(draft).toHaveFocus();
      // The panel keeps its tool in view: nothing of its column is taken.
      expect(onStand).toHaveBeenLastCalledWith("apart");
      // The thread's live cards stand beside it, out of the corner it takes.
      const taken = () => pane.style.getPropertyValue("--octant-environment-over-width");
      expect(taken()).toBe("288px");

      // A pin asks for the column by name, where the thread has room for one.
      await user.click(within(card).getByRole("button", { name: "Pin Environment to thread" }));
      expect(card).toHaveAttribute("data-placement", "column");
      expect(card).toHaveAttribute("data-pinned", "true");
      expect(taken()).toBe("");
      await user.click(within(card).getByRole("button", { name: "Unpin Environment" }));
      expect(card).toHaveAttribute("data-placement", "over");

      // A tool one of its rows opens in the pane would open unseen under it.
      act(() => {
        window.dispatchEvent(new Event(PANE_TOOL_OPENED_EVENT));
      });
      expect(onClose).toHaveBeenCalledOnce();
      within(card).getByRole("button", { name: "Checkout facts" }).focus();
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      pane.remove();
    }
  });

  it("gives the panel's column back when a tool is opened in it from outside the bar", () => {
    const onClose = vi.fn();
    const onStand = vi.fn();
    // No thread pane: the card stands in the panel's column, over its tools.
    const layer = document.createElement("div");
    layer.className = "workspace-layer";
    document.body.append(layer);
    act(() => setEnvironmentCardHost(layer));
    const { rerender } = render(
      <FloatingEnvironment onClose={onClose} onStand={onStand} tools="busy">
        <button type="button">Changes</button>
      </FloatingEnvironment>,
    );
    expect(onStand).toHaveBeenLastCalledWith("covering");
    act(() => {
      window.dispatchEvent(new Event(PANEL_TOOL_OPENED_EVENT));
    });
    expect(onClose).toHaveBeenCalledOnce();

    // A card beside the panel covers none of its tools, so it stays.
    rerender(
      <FloatingEnvironment onClose={onClose} onStand={onStand}>
        <button type="button">Changes</button>
      </FloatingEnvironment>,
    );
    expect(onStand).toHaveBeenLastCalledWith("apart");
    act(() => {
      window.dispatchEvent(new Event(PANEL_TOOL_OPENED_EVENT));
    });
    expect(onClose).toHaveBeenCalledOnce();
    layer.remove();
  });

  it("stands in the margin beside the conversation where that holds it, so opening it moves nothing", async () => {
    const user = userEvent.setup();
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const composer = document.createElement("div");
    composer.className = "thread-composer";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(composer, host);
    document.body.append(pane);
    let paneWidth = 1588;
    vi.spyOn(pane, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, paneWidth, 900),
    );
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(new DOMRect(394, 780, 800, 80));
    act(() => setEnvironmentCardHost(host));
    try {
      const { rerender } = render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "margin");
      // The thread's Browser cards still have their place under it.
      expect(host.querySelector(".floating-environment__pictures")).not.toBeNull();

      // Pinned, it is the thread's column by name.
      await user.click(within(card).getByRole("button", { name: "Pin Environment to thread" }));
      expect(card).toHaveAttribute("data-placement", "column");
      await user.click(within(card).getByRole("button", { name: "Unpin Environment" }));
      expect(card).toHaveAttribute("data-placement", "margin");

      // Another page in the thread's place has no margin to lend, and neither
      // has a pane too narrow for both.
      composer.remove();
      await waitFor(() => expect(card).toHaveAttribute("data-placement", "column"));
      pane.append(composer);
      await waitFor(() => expect(card).toHaveAttribute("data-placement", "margin"));
      paneWidth = 1400;
      pane.append(document.createElement("i"));
      await waitFor(() => expect(card).toHaveAttribute("data-placement", "column"));

      rerender(
        <FloatingEnvironment onClose={vi.fn()} tools="busy">
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      expect(card).toHaveAttribute("data-placement", "over");
    } finally {
      vi.restoreAllMocks();
      pane.remove();
    }
  });

  it("floats over the thread beside a tool, pinned or not, where the thread has no column to spare", () => {
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 560, 600));
    act(() => setEnvironmentCardHost(host));
    act(() => writeEnvironmentPinned(true));
    try {
      render(
        <FloatingEnvironment onClose={vi.fn()} tools="busy">
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card).toHaveAttribute("data-placement", "over");
      expect(card).not.toHaveAttribute("data-pinned");
      expect(within(card).getByRole("button", { name: "Unpin Environment" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    } finally {
      vi.restoreAllMocks();
      pane.remove();
    }
  });

  it("offers the thread's Browser cards a place at the foot of its column, and the panel toggles the end of its head once pinned, and neither as the pane's sheet", async () => {
    const user = userEvent.setup();
    const resized = new Set<() => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(readonly changed: () => void) {}
        observe() {
          resized.add(this.changed);
        }
        disconnect() {
          resized.delete(this.changed);
        }
      },
    );
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    const width = vi.spyOn(pane, "getBoundingClientRect");
    function resize(px: number) {
      width.mockReturnValue(new DOMRect(0, 0, px, 600));
      act(() => {
        for (const changed of resized) changed();
      });
    }
    resize(1100);
    act(() => setEnvironmentCardHost(host));
    let offered: HTMLElement | null = null;
    let corner: HTMLElement | null = null;
    function Offered() {
      offered = useEnvironmentPictureSlot();
      return null;
    }
    const stopFollowing = followPanelToggleSlot((place) => {
      corner = place;
    });
    try {
      // The thread pane that draws the cards is no part of the card.
      render(<Offered />);
      const { unmount } = render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      const place = () => host.querySelector<HTMLElement>(".floating-environment__pictures");
      expect(card).toHaveAttribute("data-placement", "column");
      // Under the unpinned card, as wide as it is.
      expect(place()?.previousElementSibling).toBe(card);
      expect(place()?.style.width).toBe(card.style.width);
      expect(offered).toBe(place());
      expect(corner).toBeNull();

      await user.click(within(card).getByRole("button", { name: "Pin Environment to thread" }));
      expect(offered).toBe(place());
      // Pinned it has the pane's corner, so the header's panel toggles end its head.
      expect(corner).toBe(card.querySelector("header")?.lastElementChild);
      expect(corner).toBeEmptyDOMElement();
      // Under the sections, so it stays in view while they scroll.
      expect(card.lastElementChild).toBe(place());
      expect(place()?.previousElementSibling).toHaveClass("floating-environment__body");

      // As the pane's sheet the card lies over the thread, where the cards float.
      resize(640);
      expect(card).toHaveAttribute("data-placement", "thread");
      expect(place()).toBeNull();
      expect(offered).toBeNull();
      expect(corner).toBeNull();

      resize(1100);
      expect(offered).toBe(place());
      expect(corner).not.toBeNull();
      unmount();
      expect(offered).toBeNull();
      expect(corner).toBeNull();
    } finally {
      stopFollowing();
      vi.unstubAllGlobals();
      pane.remove();
    }
  });
});
