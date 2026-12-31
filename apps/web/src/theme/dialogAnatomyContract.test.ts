import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");
const dock = read("styles/dock.css");
const system = read("styles/octant.css");

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("one dialog in every feature", () => {
  it("offers four widths", () => {
    const widths = [...system.matchAll(/--oct-dialog-(sm|md|lg|xl): (\d+)px/g)];
    expect(widths.map((width) => width[1])).toEqual(["sm", "md", "lg", "xl"]);
    const sizes = widths.map((width) => Number(width[2]));
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  });

  it("is as tall as what it holds until the window ends", () => {
    const popup = rule(dock, "\n.octant-dialog__popup");
    expect(popup).toMatch(/height: auto;/);
    expect(popup).toMatch(/max-height: min\([^;]*calc\(100vh - 48px\)\);/);
  });

  it("keeps the title and the answers in place, also when a form wraps them", () => {
    const title = dock.slice(
      dock.indexOf("@media (min-height: 600px) {\n  .octant-dialog__header"),
    );
    expect(title).toMatch(
      /\.octant-dialog__popup > :first-child,\s+\.octant-dialog__popup > :last-child > :first-child\s+\) \{\s+position: sticky;/,
    );
    expect(dock).toMatch(
      /\.octant-dialog__actions:where\([^{]*> :last-child > :last-child\s+\) \{\s+position: sticky;/,
    );
  });

  it("draws what a person chooses between as rows, with no box round an option", () => {
    const option = rule(dock, ".octant-option.octant-option");
    expect(option).not.toMatch(/(?:border|background|box-shadow):/);
    expect(rule(dock, ".octant-options")).not.toMatch(/(?:border|background|box-shadow):/);
  });

  it("does not let a small window offer Connect before what it allows has passed", () => {
    const library = read("styles/extension-library.css");
    expect(library).toMatch(
      /@media \(max-width: 640px\), \(max-height: 760px\) \{\s+\.library-detail > \.library-detail__foot \{\s+position: static;/,
    );
  });
});
