import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { OctantTooltip } from "./OctantTooltip";
import { OctantButton } from "./OctantButton";
import { OctantDialog } from "./OctantDialog";

describe("OctantTooltip", () => {
  it("describes an icon control on hover and closes when the control is used", async () => {
    const user = userEvent.setup();
    render(
      <OctantTooltip label="Toggle environment">
        <OctantButton aria-label="Toggle environment" type="button" />
      </OctantTooltip>,
    );

    const trigger = screen.getByRole("button", { name: "Toggle environment" });
    await user.hover(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Toggle environment");

    await user.click(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("draws the control's key as a key cap after the label and keeps it out of the name", async () => {
    const user = userEvent.setup();
    render(
      <OctantTooltip label="New thread" shortcut="⌘N">
        <OctantButton aria-label="New thread" type="button" />
      </OctantTooltip>,
    );

    await user.hover(screen.getByRole("button", { name: "New thread" }));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("New thread⌘N");
    expect(tooltip.querySelector("kbd")).toHaveAttribute("aria-hidden", "true");
  });

  it("marks itself as over another float when its control stands inside one", async () => {
    const user = userEvent.setup();
    render(
      <>
        <OctantTooltip label="On the page">
          <OctantButton aria-label="Page control" type="button" />
        </OctantTooltip>
        <OctantDialog label="Details" onClose={() => undefined} open>
          <OctantTooltip label="In the dialog">
            <OctantButton aria-label="Dialog control" type="button" />
          </OctantTooltip>
        </OctantDialog>
      </>,
    );
    await user.hover(await screen.findByRole("button", { name: "Dialog control" }));
    expect(await screen.findByRole("tooltip")).toHaveAttribute("data-over-float");
    await user.unhover(screen.getByRole("button", { name: "Dialog control" }));
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Page control", hidden: true }));
    fireEvent.mouseMove(screen.getByRole("button", { name: "Page control", hidden: true }));
    expect(await screen.findByRole("tooltip", { hidden: true })).not.toHaveAttribute(
      "data-over-float",
    );
  });

  it("stands beside a rail where the window has room and above it where it has none, never across the list", async () => {
    const user = userEvent.setup();
    function Rail() {
      const rail = useRef<HTMLDivElement>(null);
      return (
        <div data-testid="rail" ref={rail}>
          <OctantTooltip label="Claude Team: Near usage limit" outsideOf={rail} side="left">
            <OctantButton aria-label="Claude Team" type="button" />
          </OctantTooltip>
        </div>
      );
    }
    render(<Rail />);
    const rail = screen.getByTestId("rail");
    const trigger = screen.getByRole("button", { name: "Claude Team" });
    // The rail's leading edge at 1440, 1024 and 700 wide, and at 1440 again.
    for (const [left, side] of [
      [434, "left"],
      [226, "top"],
      [14, "top"],
      [434, "left"],
    ] as const) {
      vi.spyOn(rail, "getBoundingClientRect").mockReturnValue(new DOMRect(left, 344, 36, 352));
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
        new DOMRect(left + 4, 512, 28, 28),
      );
      await user.hover(trigger);
      expect((await screen.findByRole("tooltip")).closest("[data-side]")).toHaveAttribute(
        "data-side",
        side,
      );
      await user.unhover(trigger);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    }
  });

  it("does not open for focus that a click or a returning sheet caused", async () => {
    const user = userEvent.setup();
    render(
      <>
        <OctantTooltip label="Settings">
          <OctantButton aria-label="Settings" type="button" />
        </OctantTooltip>
        <button type="button">Elsewhere</button>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Settings" });
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    // A sheet closed by a click hands focus back to its trigger in code.
    act(() => trigger.focus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    act(() => screen.getByRole("button", { name: "Elsewhere" }).focus());
    act(() => trigger.focus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("opens for keyboard focus and closes on Escape and on pointer leave", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before</button>
        <OctantTooltip label="Settings">
          <OctantButton aria-label="Settings" type="button" />
        </OctantTooltip>
      </>,
    );
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Settings" })).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Settings");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());

    const trigger = screen.getByRole("button", { name: "Settings" });
    await user.hover(trigger);
    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    await user.unhover(trigger);
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  });
});
