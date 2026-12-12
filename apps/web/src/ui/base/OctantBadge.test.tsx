import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OctantBadge } from "./OctantBadge";

describe("OctantBadge", () => {
  it("renders a label as a filled chip sized on the type ramp", () => {
    render(<OctantBadge variant="success">Passed</OctantBadge>);

    const badge = screen.getByText("Passed");
    expect(badge).toHaveAttribute("data-slot", "badge");
    expect(badge).toHaveAttribute("data-variant", "success");
    // The type ramp has no size below `text-xs`; the label used to be drawn at 10px.
    expect(badge.className).toContain("text-xs");
    expect(badge.className).not.toContain("text-[10px]");
  });

  it("carries a status fill rather than an outline", () => {
    render(<OctantBadge variant="success">Passed</OctantBadge>);

    const badge = screen.getByText("Passed");
    expect(badge.className).toContain("bg-[var(--octant-success-surface)]");
    expect(badge.className).not.toContain("bg-transparent");
  });

  it("has no amber variant: a waiting state is the neutral status chip", () => {
    const recipe = readFileSync(resolve(process.cwd(), "src/ui/shadcn/badge.tsx"), "utf8");
    expect(recipe).not.toMatch(/warning:\s*"/);
    expect(recipe).not.toContain("--octant-warning-");
  });
});
