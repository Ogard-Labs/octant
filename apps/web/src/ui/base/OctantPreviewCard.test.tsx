import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantPreviewCard } from "./OctantPreviewCard";

function TwoCards() {
  return (
    <>
      <OctantPreviewCard content="About one" delay={60} label="Card one">
        <button type="button">One</button>
      </OctantPreviewCard>
      <OctantPreviewCard content="About two" delay={60} label="Card two">
        <button type="button">Two</button>
      </OctantPreviewCard>
    </>
  );
}

describe("OctantPreviewCard", () => {
  it("closes the card the keyboard opened when the pointer opens another, and the other way round", async () => {
    const user = userEvent.setup();
    render(<TwoCards />);

    await user.tab();
    expect(screen.getByRole("button", { name: "One" })).toHaveFocus();
    expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();

    await user.hover(screen.getByRole("button", { name: "Two" }));
    expect(await screen.findByRole("group", { name: "Card two" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("group", { name: "Card one" })).toBeNull());

    // Focus is still on the first; moving it to a third place and back asks again.
    act(() => screen.getByRole("button", { name: "One" }).blur());
    await user.tab();
    expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("group", { name: "Card two" })).toBeNull());
  });

  it("waits its full delay for a second card while the first is still open", async () => {
    const user = userEvent.setup();
    render(
      <>
        <OctantPreviewCard content="About one" delay={0} label="Card one">
          <button type="button">One</button>
        </OctantPreviewCard>
        <OctantPreviewCard content="About two" delay={5_000} label="Card two">
          <button type="button">Two</button>
        </OctantPreviewCard>
      </>,
    );
    await user.tab();
    expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();

    await user.hover(screen.getByRole("button", { name: "Two" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(screen.getByRole("group", { name: "Card one" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Card two" })).toBeNull();
  });

  it("closes when the list its trigger stands in leaves the window", async () => {
    const observers = new Set<(entries: ReadonlyArray<never>) => void>();
    const resize = () => act(() => observers.forEach((changed) => changed([])));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        #changed: (entries: ReadonlyArray<never>) => void;
        constructor(changed: (entries: ReadonlyArray<never>) => void) {
          this.#changed = changed;
        }
        observe() {
          observers.add(this.#changed);
        }
        unobserve() {}
        disconnect() {
          observers.delete(this.#changed);
        }
      },
    );
    try {
      const user = userEvent.setup();
      render(<TwoCards />);
      await user.tab();
      const trigger = screen.getByRole("button", { name: "One" });
      const boxes = vi.spyOn(trigger, "getClientRects");
      boxes.mockReturnValue([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList);
      expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();
      resize();
      expect(screen.getByRole("group", { name: "Card one" })).toBeVisible();

      boxes.mockReturnValue([] as unknown as DOMRectList);
      resize();
      await waitFor(() => expect(screen.queryByRole("group", { name: "Card one" })).toBeNull());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
