import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const dock = readFileSync(resolve(import.meta.dirname, "../styles/dock.css"), "utf8");

function rule(selector: string): string {
  const from = dock.indexOf(`\n${selector} {`);
  expect(from, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
  return dock.slice(from, dock.indexOf("}", from));
}

describe("a dock tool's state line", () => {
  it("lifts the state of a tool under its tile's bar by half the bar", () => {
    // Review stands under a bar and Files does not: centred in what each tool
    // box left, Review's title stood 21px under Files'.
    // Only a drawn bar counts: the tile keeps a hidden one for every tool.
    const drawnBar =
      ".dock-tile__bar:not(:not([data-has-controls]):has(.dock-tile__lead-slot:only-child:empty))\n  + .right-utility-dock__tool";
    expect(dock).toContain(
      ".dock-tile__bar:not([data-has-controls]):has(.dock-tile__lead-slot:only-child:empty) {\n  display: none;",
    );
    expect(rule(drawnBar)).toMatch(/--dock-bar-lift:\s*calc\(var\(--oct-pane-header-h\) \/ 2\);/);
    expect(
      rule(
        '.right-utility-dock__tool .shell-state:not(.shell-state--page, [data-state="loading"])',
      ),
    ).toMatch(/top:\s*max\(0px, calc\(50% - 64px - var\(--dock-bar-lift, 0px\)\)\);/);
    expect(dock).toMatch(
      /inset:\s*max\(0px, calc\(50% - 40px - var\(--dock-bar-lift, 0px\)\)\) 0 auto;/,
    );
  });
});
