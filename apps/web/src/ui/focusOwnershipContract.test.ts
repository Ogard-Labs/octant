import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const recipeDirectory = join(import.meta.dirname, "shadcn");

/**
 * Keyboard focus has one edge, drawn by the `:focus-visible` rule in
 * `styles/octant.css`. The style the recipes are imported from paints a ring
 * per control, so a reconcile with it brings a second edge back unless
 * something reads the recipes again.
 */
describe("the one focus edge", () => {
  const recipes = readdirSync(recipeDirectory)
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => ({ name, source: readFileSync(join(recipeDirectory, name), "utf8") }));

  it("finds recipes to check", () => {
    expect(recipes.length).toBeGreaterThan(0);
  });

  it.each(recipes)("$name leaves the focus edge to the shared rule", ({ source }) => {
    const classNames = source.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(classNames).not.toMatch(/focus-visible:ring-/);
    expect(classNames).not.toMatch(/focus-visible:border-ring/);
  });
});
