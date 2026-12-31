import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OctantCard } from "./OctantCard";

describe("a card's material", () => {
  it("draws the page card as the one in-page card recipe by default", () => {
    render(<OctantCard aria-label="Plain" />);
    const card = screen.getByLabelText("Plain");
    expect(card).toHaveAttribute("data-variant", "default");
    expect(card).toHaveClass("octant-card");
  });

  it("draws a glass card in the shared glass, and paints nothing of its own", () => {
    render(<OctantCard aria-label="Frosted" variant="glass" />);
    const card = screen.getByLabelText("Frosted");
    expect(card).toHaveAttribute("data-variant", "glass");
    expect(card).toHaveClass("octant-glass");
    expect(card.className).not.toContain("octant-card");
    expect(card.className).not.toContain("ring-");
  });
});
