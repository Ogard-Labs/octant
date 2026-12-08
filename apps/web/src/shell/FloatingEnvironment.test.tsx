import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  nativeSurfaceEnvironmentCardRect,
  rectClearOfEnvironmentCard,
} from "../browser/useNativeBrowserSurface";
import { setEnvironmentCardHost } from "./environmentCardHost";
import { FloatingEnvironment } from "./FloatingEnvironment";

/** The rectangle a native page would take, given the card the shell last registered. */
function pageAround(page: { left: number; top: number; right: number; bottom: number }) {
  return rectClearOfEnvironmentCard(page, nativeSurfaceEnvironmentCardRect());
}

afterEach(() => {
  act(() => setEnvironmentCardHost(null));
  globalThis.localStorage?.removeItem("octant:environment-pinned");
});

describe("the floating Environment card", () => {
  it("heads its content with its own header that names Environment once, beside a Close button", () => {
    render(
      <FloatingEnvironment onClose={vi.fn()}>
        <p>Checkout facts</p>
      </FloatingEnvironment>,
    );
    const card = screen.getByRole("region", { name: "Environment" });
    const head = card.querySelector("header");
    expect(head).not.toBeNull();
    expect(within(card).getAllByRole("heading")).toHaveLength(1);
    expect(within(card).getByRole("heading", { level: 2, name: "Environment" })).toBeVisible();
    expect(within(head as HTMLElement).getByRole("button", { name: "Close Environment" })).toBe(
      within(card).getByRole("button", { name: "Close Environment" }),
    );
    // The head stays put and the body is what scrolls.
    expect(card.querySelector(".floating-environment__body")?.textContent).toBe("Checkout facts");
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
      vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(380, 48, 308, 252));
      const page = { left: 100, top: 40, right: 700, bottom: 600 };
      expect(card).not.toHaveAttribute("data-pinned");
      expect(pageAround(page)).toEqual({ ...page, right: 372 });

      await user.click(within(host).getByRole("button", { name: "Pin Environment to thread" }));
      expect(card).toHaveAttribute("data-pinned", "true");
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

  it("keeps a pinned Environment floating in a pane too narrow for the column, and docks it when the pane widens", () => {
    globalThis.localStorage?.setItem("octant:environment-pinned", "true");
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly #changed: () => void;
        constructor(changed: () => void) {
          this.#changed = changed;
        }
        observe() {
          resized.push(this.#changed);
        }
        disconnect() {}
      },
    );
    const pane = document.createElement("div");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    const width = vi.spyOn(pane, "getBoundingClientRect");
    width.mockReturnValue(new DOMRect(0, 0, 480, 600));
    act(() => setEnvironmentCardHost(host));
    try {
      render(
        <FloatingEnvironment onClose={vi.fn()}>
          <p>Checkout facts</p>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      // A split's 480px pane: the card floats, and the pin stays on.
      expect(card).not.toHaveAttribute("data-pinned");
      expect(within(host).getByRole("button", { name: "Unpin Environment" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      width.mockReturnValue(new DOMRect(0, 0, 900, 600));
      act(() => {
        for (const changed of resized) changed();
      });
      expect(card).toHaveAttribute("data-pinned", "true");
    } finally {
      vi.unstubAllGlobals();
      pane.remove();
    }
  });
});
