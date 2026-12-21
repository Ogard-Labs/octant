import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyDataButton } from "./CanvasCopyButtons";

const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(() => {
  if (original === undefined) {
    Reflect.deleteProperty(navigator, "clipboard");
  } else {
    Object.defineProperty(navigator, "clipboard", original);
  }
});

function readings(): HTMLTableElement {
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th>Region</th></tr></thead><tbody><tr><td>North</td></tr></tbody>";
  return table;
}

describe("CopyDataButton", () => {
  it("says in its own name whether the copy happened, and keeps no live region", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { container } = render(<CopyDataButton source={readings} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy data" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("| Region |\n| --- |\n| North |");
    // A live region beside every chart and table would stay exposed beside an
    // open dialog, so the button names its outcome itself.
    expect(container.querySelector("[aria-live], [role='status']")).toBeNull();
  });

  it("says Not copied where the window offers no clipboard", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    render(<CopyDataButton source={readings} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy data" }));
    expect(await screen.findByRole("button", { name: "Not copied" })).toBeInTheDocument();
  });
});
