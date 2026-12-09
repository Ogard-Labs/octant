import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  nativeSurfaceEnvironmentCardRect,
  rectClearOfEnvironmentCard,
} from "../browser/useNativeBrowserSurface";
import { setEnvironmentCardHost } from "./environmentCardHost";
import { EnvironmentCard } from "../environment/EnvironmentGroup";
import { FloatingEnvironment } from "./FloatingEnvironment";
import { ENVIRONMENT_CARD_WIDTH } from "./rightUtilityDockModel";

/** The rectangle a native page would take, given the card the shell last registered. */
function pageAround(page: { left: number; top: number; right: number; bottom: number }) {
  return rectClearOfEnvironmentCard(page, nativeSurfaceEnvironmentCardRect());
}

afterEach(() => {
  act(() => setEnvironmentCardHost(null));
  globalThis.localStorage?.removeItem("octant:environment-pinned");
});

describe("the floating Environment card", () => {
  it("has no title row: Pin and Close end the first section's caption row, named and reached by Tab", async () => {
    const user = userEvent.setup();
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    document.body.append(host);
    act(() => setEnvironmentCardHost(host));
    try {
      render(
        <FloatingEnvironment onClose={vi.fn()}>
          <EnvironmentCard caption="Where" controls groupId="where">
            <p>Checkout facts</p>
          </EnvironmentCard>
          <EnvironmentCard caption="Running" groupId="running">
            <p>Nothing running</p>
          </EnvironmentCard>
        </FloatingEnvironment>,
      );
      const card = within(host).getByRole("region", { name: "Environment" });
      expect(card.querySelector("header")).toBeNull();
      expect(within(card).queryByRole("heading")).toBeNull();
      const where = within(card).getByRole("group", { name: "Where" });
      const caption = where.querySelector(".environment-card__head") as HTMLElement;
      const close = await within(caption).findByRole("button", { name: "Close Environment" });
      const pin = within(caption).getByRole("button", { name: "Pin Environment to thread" });
      // They end the row: nothing follows them on it.
      expect(caption.lastElementChild?.contains(close)).toBe(true);
      expect(within(card).getAllByRole("button", { name: "Close Environment" })).toHaveLength(1);
      await user.tab();
      expect(pin).toHaveFocus();
      await user.tab();
      expect(close).toHaveFocus();
    } finally {
      host.remove();
    }
  });

  it("keeps Pin and Close in a row of their own over content with no caption row to hold them", () => {
    render(
      <FloatingEnvironment onClose={vi.fn()}>
        <p>Checkout facts</p>
      </FloatingEnvironment>,
    );
    const card = screen.getByRole("region", { name: "Environment" });
    expect(within(card).getByRole("button", { name: "Close Environment" })).toBeVisible();
    expect(within(card).queryByRole("heading")).toBeNull();
    expect(card.querySelector(".floating-environment__body")?.textContent).toContain(
      "Checkout facts",
    );
  });

  it("keeps focus on Close, and Escape still closing the card, when the caption row appears after the card", async () => {
    const onClose = vi.fn();
    const content = (withCaption: boolean) =>
      withCaption ? (
        <EnvironmentCard caption="Where" controls groupId="where">
          <p>Checkout facts</p>
        </EnvironmentCard>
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
    const where = screen.getByRole("group", { name: "Where" });
    await vi.waitFor(() =>
      expect(where.querySelector(".environment-card__head")?.contains(close)).toBe(true),
    );
    expect(screen.getByRole("button", { name: "Close Environment" })).toBe(close);
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on Pin when the caption row that held it goes away", async () => {
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    document.body.append(host);
    act(() => setEnvironmentCardHost(host));
    try {
      const content = (withCaption: boolean) =>
        withCaption ? (
          <EnvironmentCard caption="Where" controls groupId="where">
            <p>Checkout facts</p>
          </EnvironmentCard>
        ) : (
          <p>Loading</p>
        );
      const { rerender } = render(
        <FloatingEnvironment onClose={vi.fn()}>{content(true)}</FloatingEnvironment>,
      );
      const where = within(host).getByRole("group", { name: "Where" });
      const pin = await within(where).findByRole("button", { name: "Pin Environment to thread" });
      act(() => pin.focus());
      expect(pin).toHaveFocus();
      // The section goes, and the row with it: the buttons move to the card's
      // own row, and focus, lost with the row before the move, comes back.
      rerender(<FloatingEnvironment onClose={vi.fn()}>{content(false)}</FloatingEnvironment>);
      await vi.waitFor(() =>
        expect(host.querySelector(".floating-environment__controls")?.contains(pin)).toBe(true),
      );
      expect(within(host).getByRole("button", { name: "Pin Environment to thread" })).toBe(pin);
      expect(pin).toHaveFocus();
    } finally {
      host.remove();
    }
  });

  it("keeps the thread's column clear of the floating card, by the card's own width, and leaves the pinned column alone", () => {
    const styles = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");
    const at = styles.indexOf(
      '> .workspace-pane__environment > .floating-environment:not([data-pinned="true"])',
    );
    expect(at).toBeGreaterThan(-1);
    const rule = styles.slice(at, styles.indexOf("}", at));
    expect(rule).toContain("> .workspace-pane__panel");
    expect(rule).toContain(
      `--environment-card-clear: calc(${String(ENVIRONMENT_CARD_WIDTH)}px + 10px`,
    );
    expect(rule).toMatch(/padding-inline-end:\s*max\(\s*0px,/);
    // In a pane too narrow to keep the thread's text 360px beside the card
    // (under about 710px), no clearance: the card lies over the column rather
    // than squeezing it. The step is read from the pane's width, not the
    // window's.
    expect(rule).toMatch(
      /\(100% - 360px - var\(--environment-card-clear\) - var\(--oct-thread-gutter\) \/ 2\) \* 1000/,
    );
    // The 10px is the place's own inset from the pane's edge.
    expect(styles).toMatch(/\.workspace-pane > \.workspace-pane__environment \{[^}]*right: 10px;/);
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
      // A 700px pane would leave the thread's text 351px beside the column
      // (its 40px gutter, the 308px card and the column's line), so the card
      // floats there; from 709px the text keeps 360px and the card docks.
      for (const [paneWidth, docked] of [
        [700, false],
        [708, false],
        [709, true],
      ] as const) {
        width.mockReturnValue(new DOMRect(0, 0, paneWidth, 600));
        act(() => {
          for (const changed of resized) changed();
        });
        expect(card.hasAttribute("data-pinned"), `a ${String(paneWidth)}px pane`).toBe(docked);
      }
    } finally {
      vi.unstubAllGlobals();
      pane.remove();
    }
  });
});
