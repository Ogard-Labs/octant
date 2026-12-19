import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OctantInput } from "./OctantInput";

describe("OctantInput", () => {
  it("wears the frame and the themed placeholder on an ordinary form field", () => {
    render(<OctantInput aria-label="Name" />);
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field.className).toContain("oct-field");
    // The muted ink reads at least 4.5:1 on the wash; the faint ink did not.
    expect(field.className).toContain(
      "placeholder:text-(--oct-field-hint,var(--octant-text-muted))",
    );
    expect(field.className).not.toContain("placeholder:text-(--oct-fg-faint)");
  });

  it("shows a search field's placeholder in the same hint ink as every other field", () => {
    render(<OctantInput type="search" placeholder="Search settings" />);
    const field = screen.getByRole("searchbox");
    expect(field.className).toContain(
      "placeholder:text-(--oct-field-hint,var(--octant-text-muted))",
    );
    expect(field.className).not.toContain("placeholder:text-(--octant-text-secondary)");
  });

  it("drops only the frame when a feature draws the box itself", () => {
    render(<OctantInput aria-label="Search" unstyled />);
    const field = screen.getByRole("textbox", { name: "Search" });
    expect(field.className.split(/\s+/)).not.toContain("oct-field");
    expect(field.className).not.toContain("rounded-lg");
    expect(field.className).not.toContain("hover:border");
    expect(field.className).not.toContain("focus-visible:bg");
    expect(field.className).toContain(
      "placeholder:text-(--oct-field-hint,var(--octant-text-muted))",
    );
    expect(field.className).not.toContain("placeholder:text-(--oct-fg-faint)");
    expect(field.className).toContain("selection:bg-primary");
  });
});
