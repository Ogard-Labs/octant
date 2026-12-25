import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OctantCheckbox } from "./OctantCheckbox";

describe("OctantCheckbox", () => {
  it("says mixed while some but not all is chosen, and is named by its label", () => {
    const box = createRef<HTMLInputElement>();
    render(
      <label>
        <OctantCheckbox checked={false} indeterminate onChange={vi.fn()} ref={box} />
        Every file
      </label>,
    );
    const checkbox = screen.getByRole("checkbox", { name: "Every file" });
    expect(checkbox).toBePartiallyChecked();
    expect(checkbox).toHaveAttribute("aria-checked", "mixed");
    expect(checkbox).not.toBeChecked();
    expect(box.current).toBe(checkbox);
  });

  it("asks for the rest when a mixed box is pressed, and stays mixed until its owner agrees", async () => {
    const user = userEvent.setup();
    const asked = vi.fn<(checked: boolean) => void>();
    render(
      <OctantCheckbox
        aria-label="Every file"
        checked={false}
        indeterminate
        onChange={(event) => asked(event.target.checked)}
      />,
    );
    const checkbox = screen.getByRole("checkbox", { name: "Every file" });
    await user.click(checkbox);
    expect(asked).toHaveBeenLastCalledWith(true);
    expect(checkbox).toBePartiallyChecked();

    checkbox.focus();
    await user.keyboard(" ");
    expect(asked).toHaveBeenCalledTimes(2);
    expect(checkbox).toBePartiallyChecked();
  });

  it("turns into a tick once the rest is chosen", async () => {
    const user = userEvent.setup();
    function Owner() {
      const [all, setAll] = useState(false);
      return (
        <OctantCheckbox
          aria-label="Every file"
          checked={all}
          indeterminate={!all}
          onChange={(event) => setAll(event.target.checked)}
        />
      );
    }
    render(<Owner />);
    const checkbox = screen.getByRole("checkbox", { name: "Every file" });
    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(checkbox).not.toBePartiallyChecked();
    expect(checkbox).not.toHaveAttribute("aria-checked");
  });
});
