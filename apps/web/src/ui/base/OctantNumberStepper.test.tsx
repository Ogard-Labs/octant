import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

  it("keeps a Settings field's unit level with the field while the range's note stands under it", () => {
    // The note joins the field's box as a second row, so the unit's slot is as
    // tall as the field and not as the box.
    const sheet = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    const slot =
      /\.settings-view \.octant-number-field > \.octant-number-field__suffix \{([^}]*)\}/u.exec(
        sheet,
      )?.[1];
    expect(slot).toContain("inset-block-start: 0;");
    expect(slot).toContain("height: var(--oct-settings-control-height, var(--oct-field-height));");
    expect(slot).not.toMatch(/inset-block:/u);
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
