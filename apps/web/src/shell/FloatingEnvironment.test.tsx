import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setEnvironmentCardHost } from "./environmentCardHost";
import { FloatingEnvironment } from "./FloatingEnvironment";

afterEach(() => {
  act(() => setEnvironmentCardHost(null));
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
});
