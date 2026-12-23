import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { STATUS_TONES } from "@octant/theme/status-presentation";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OctantStatusChip } from "./OctantStatusChip";

const components = readFileSync(
  resolve(process.cwd(), "src/styles/components.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(components)?.[1] ?? "";
}

describe("OctantStatusChip", () => {
  it("says the state in a word beside its glyph, whatever its tone", () => {
    render(
      <>
        {STATUS_TONES.map((tone) => (
          <OctantStatusChip glyph="dot" key={tone} tone={tone}>
            {`State ${tone}`}
          </OctantStatusChip>
        ))}
      </>,
    );
    for (const tone of STATUS_TONES) {
      const chip = screen.getByText(`State ${tone}`);
      expect(chip).toHaveAttribute("data-slot", "status-chip");
      expect(chip).toHaveAttribute("data-tone", tone);
      expect(chip).toHaveClass("octant-status-chip");
      expect(chip.querySelector("svg")).not.toBeNull();
    }
  });

  it("draws one 20px chip with the small corner, a quiet fill and no edge", () => {
    const base = rule(".octant-status-chip");
    expect(base).toMatch(/height:\s*20px;/);
    expect(base).toMatch(/border-radius:\s*var\(--oct-radius-sm\);/);
    expect(base).toMatch(/background:\s*var\(--oct-fg-soft\);/);
    expect(base).toMatch(/border:\s*0;/);
    expect(base).toMatch(/font-size:\s*var\(--oct-text-xs\);/);
    expect(base).toMatch(/font-weight:\s*var\(--oct-weight-medium\);/);
    expect(base).not.toMatch(/box-shadow|outline/);
  });

  it("inks a word without a glyph only when the state passed or failed, never in amber or blue", () => {
    expect(rule(".octant-status-chip")).toMatch(/color:\s*var\(--oct-fg-2\);/);
    expect(rule('.octant-status-chip[data-tone="positive"]')).toMatch(
      /color:\s*var\(--oct-success-fg\);/,
    );
    expect(rule('.octant-status-chip[data-tone="negative"]')).toMatch(
      /color:\s*var\(--oct-danger-fg\);/,
    );
    // Held, in progress and neutral keep the neutral ink: no rule of their own for the word.
    for (const tone of ["held", "progress", "neutral"]) {
      expect(rule(`.octant-status-chip[data-tone="${tone}"]`)).toBe("");
    }
    const wordRules = [...components.matchAll(/([^{}]*\.octant-status-chip[^{}]*)\{([^}]*)\}/g)]
      .filter((match) => !(match[1] ?? "").includes("> svg"))
      .map((match) => match[2] ?? "")
      .join("\n");
    expect(wordRules).not.toMatch(/warning|--oct-held|--oct-in-progress|accent/);
  });

  it("keeps the word neutral beside a glyph, which carries the colour", () => {
    expect(rule(".octant-status-chip[data-tone]:has(> svg)")).toMatch(
      /color:\s*var\(--oct-fg-2\);/,
    );
    expect(rule('.octant-status-chip[data-tone="positive"] > svg')).toMatch(
      /color:\s*var\(--oct-success-fg\);/,
    );
    expect(rule('.octant-status-chip[data-tone="negative"] > svg')).toMatch(
      /color:\s*var\(--oct-danger-fg\);/,
    );
  });

  it("draws the glyph of a wait on the person in amber and of work under way in blue", () => {
    expect(rule('.octant-status-chip[data-tone="held"] > svg')).toMatch(
      /color:\s*var\(--octant-warning-text\);/,
    );
    expect(rule('.octant-status-chip[data-tone="progress"] > svg')).toMatch(
      /color:\s*var\(--oct-in-progress\);/,
    );
    expect(components).not.toContain('.octant-status-chip[data-tone="neutral"]');
  });
});
