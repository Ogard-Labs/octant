import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantNumberStepper } from "./OctantNumberStepper";

describe("OctantNumberStepper", () => {
  it("increments, decrements, and accepts a bounded typed value", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <OctantNumberStepper
        label="Interface font size"
        max={32}
        min={8}
        onChange={onChange}
        suffix="px"
        value={13}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Increase Interface font size" }));
    expect(onChange).toHaveBeenLastCalledWith(14);

    rerender(
      <OctantNumberStepper
        label="Interface font size"
        max={32}
        min={8}
        onChange={onChange}
        suffix="px"
        value={14}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Decrease Interface font size" }));
    expect(onChange).toHaveBeenLastCalledWith(13);

    const input = screen.getByRole("spinbutton", { name: "Interface font size" });
    await user.clear(input);
    await user.type(input, "18");
    expect(onChange).toHaveBeenLastCalledWith(18);
  });
});

describe("OctantNumberStepper as a field", () => {
  it("draws no buttons, keeps its unit inside, and clamps a typed value on blur", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <OctantNumberStepper
        field
        label="CPU target"
        max={90}
        min={20}
        onChange={onChange}
        suffix="%"
        value={60}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("%")).toBeVisible();
    const input = screen.getByRole("spinbutton", { name: "CPU target" });
    await user.clear(input);
    await user.type(input, "75");
    expect(onChange).toHaveBeenLastCalledWith(75);
    await user.clear(input);
    await user.type(input, "5");
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith(20);
  });

  it("restores the current value when blurred empty and commits clamped input on Enter", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <OctantNumberStepper
        field
        label="CPU target"
        max={90}
        min={20}
        onChange={onChange}
        suffix="%"
        value={60}
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "CPU target" });
    await user.clear(input);
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue(60);

    await user.clear(input);
    await user.type(input, "120{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(90);
  });

  it("says the allowed range while a typed number is past the top, and after the clamp", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <OctantNumberStepper
        field
        label="Times messages may start a thread in an hour"
        max={99}
        min={1}
        onChange={onChange}
        value={30}
      />,
    );
    const input = screen.getByRole("spinbutton", {
      name: "Times messages may start a thread in an hour",
    });
    await user.clear(input);
    await user.type(input, "999999");
    expect(screen.getByRole("alert")).toHaveTextContent("Up to 99");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Up to 99");
    expect(onChange).not.toHaveBeenCalledWith(999999);

    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith(99);
    expect(input).toHaveValue(99);
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("alert")).toHaveTextContent("Up to 99");

    await user.click(input);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stands a number and its unit in one box, with the range's note under it", async () => {
    const user = userEvent.setup();
    render(
      <OctantNumberStepper
        field
        label="Threads"
        max={99}
        min={1}
        onChange={vi.fn()}
        suffix="threads"
        value={4}
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "Threads" });
    const unit = screen.getByText("threads");
    const box = input.closest(".octant-number-field__box");
    expect(box).toContainElement(unit);

    await user.clear(input);
    await user.type(input, "999");
    expect(box).toHaveAttribute("data-invalid", "true");
    expect(box).not.toContainElement(screen.getByRole("alert"));
  });

  it("puts the caret in the number when its unit is pressed", async () => {
    const user = userEvent.setup();
    render(
      <OctantNumberStepper
        field
        label="Threads"
        max={99}
        min={1}
        onChange={vi.fn()}
        suffix="threads"
        value={4}
      />,
    );

    await user.click(screen.getByText("threads"));

    expect(screen.getByRole("spinbutton", { name: "Threads" })).toHaveFocus();
  });

  it("keeps a read-only value in the same box", () => {
    render(
      <OctantNumberStepper
        field
        label="Threads"
        max={99}
        min={1}
        onChange={vi.fn()}
        readOnlyText="No limit"
        value={4}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Threads" });
    expect(input).toHaveValue("No limit");
    expect(input.closest(".octant-number-field__box")).not.toBeNull();
  });

  it("names the bottom of the range only once a low number is committed", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <OctantNumberStepper
        field
        label="Font size"
        max={32}
        min={8}
        onChange={onChange}
        suffix="px"
        value={13}
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "Font size" });
    await user.clear(input);
    await user.type(input, "1");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(8);
    expect(screen.getByRole("alert")).toHaveTextContent("At least 8 px");
  });
});
