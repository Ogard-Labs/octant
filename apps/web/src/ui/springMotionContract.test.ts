import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const stylesDir = resolve(process.cwd(), "src/styles");
const components = readFileSync(resolve(stylesDir, "components.css"), "utf8");
const shell = readFileSync(resolve(stylesDir, "shell.css"), "utf8");

/** The rule bodies whose selector names `subject`, with that selector. */
function rulesFor(source: string, subject: string): ReadonlyArray<string> {
  const rules: Array<string> = [];
  for (const match of source.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = match[1] ?? "";
    if (selector.includes(subject)) rules.push(`${selector.trim()} {${match[2] ?? ""}}`);
  }
  return rules;
}

const SPRING = "var(--oct-ease-spring-surface)";

// `ui:check` keeps the spring off every other surface and behind both Reduce
// motion switches; this keeps the three surfaces it was chosen for on it.
describe("spring motion", () => {
  it("settles a dialog and Settings' sheet into place on the spring, and lets them leave at once", () => {
    for (const subject of [".octant-dialog__popup", ".octant-sheet__popup"]) {
      const spring = rulesFor(components, subject).filter((rule) => rule.includes(SPRING));
      expect(spring.length, subject).toBe(1);
      expect(spring[0]).toContain("scale var(--oct-motion-spring-surface)");
      expect(spring[0]).toContain("translate var(--oct-motion-spring-surface)");
      expect(spring[0]).toContain("opacity var(--oct-motion-fast) var(--oct-ease-motion)");
    }
    const leaving = rulesFor(components, "[data-ending-style]").find((rule) =>
      rule.includes("transition-timing-function"),
    );
    expect(leaving).toContain(".octant-sheet__popup");
    expect(leaving).toContain("transition-timing-function: var(--oct-ease-color)");
  });

  it("slides the sidebar open and shut on the spring", () => {
    const slides = rulesFor(shell, "[data-octant-sidebar-sliding]").filter((rule) =>
      rule.includes("--octant-rendered-sidebar-width var(--oct-motion-panel)"),
    );
    expect(slides).toHaveLength(1);
    expect(slides[0]).toContain(
      `--octant-rendered-sidebar-width var(--oct-motion-panel) ${SPRING}`,
    );
    // Everything that travels is on the one spring: the sheet is round at all
    // four corners in both states, so no corner waits for the slide to land.
    expect(slides[0]?.match(/var\(--oct-motion-panel\)/g)).toHaveLength(3);
    expect(slides[0]).toContain(`--octant-rail-offset var(--oct-motion-panel) ${SPRING}`);
    expect(slides[0]).toContain(`--octant-stage-gap-left var(--oct-motion-panel) ${SPRING}`);
    expect(rulesFor(shell, "[data-octant-sidebar-sliding]").join("\n")).not.toContain(
      "transition-delay",
    );
  });
});
