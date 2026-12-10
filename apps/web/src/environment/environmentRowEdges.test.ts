import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(process.cwd(), "src/styles/environment.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function rule(selector: string): string {
  const at = styles.indexOf(`${selector} {`);
  if (at < 0) return "";
  return styles.slice(at, styles.indexOf("}", at));
}

describe("the Environment list's edges", () => {
  it("runs a row's value to the content edge when the row has no action, and ends every action's glyph on that edge", () => {
    // A row with nothing to open kept an empty 16px slot and a gap, so its
    // value ended 24px short of the "+" and Close beside it.
    expect(styles).not.toMatch(/\.environment-row:not\([^{]*::after\s*\{/);
    expect(styles).not.toMatch(/\.environment-group__header--static::after\s*\{/);
    // Only a row that opens a menu ends in a chevron, and it is drawn in the
    // row at all times, so its room never shifts: a chevron drawn only under
    // the pointer kept a 16px slot and a gap on rows that never had one.
    expect(styles).not.toMatch(/\.environment-row__trailing|\.environment-group__chevron/);
    expect(styles).not.toMatch(/\.environment-row:not\([^{]*::after\s*\{/);
    // A 28px control draws its 16px glyph centred, so its end inset is the
    // row inset less 6px; reckoned from the 20px glyph it drew until
    // 2026-12-09 it would stand 2px short of the edge.
    for (const selector of [
      ".environment-card__title-action",
      ".environment-card__controls",
      ".environment-group__head-action:has(.environment-menu-trigger)",
    ]) {
      expect(rule(selector), selector).toMatch(
        /var\(--environment-row-inset\) - \(var\(--oct-rail-button-h\) - var\(--oct-icon-md\)\) \/ 2/,
      );
    }
    expect(styles).not.toMatch(/var\(--oct-rail-button-h\) - var\(--oct-icon-lg\)/);
  });

  it("draws rows at the menu row's 28px, comfortable or compact", () => {
    expect(styles).toMatch(/--environment-row-h:\s*var\(--oct-menu-row-h\);/);
    // Compact density takes room from rows that are taller than this; it
    // never makes the Environment's taller than comfortable draws them.
    const bridge = readFileSync(resolve(process.cwd(), "src/styles/octant-bridge.css"), "utf8");
    expect(bridge).not.toMatch(/--environment-row-h:\s*32px/);
  });

  it("ends a menu row's chevron on the content edge, 12px in the meta ink", () => {
    const mark = rule(".environment-row__menu-mark");
    expect(mark).toMatch(/flex:\s*none/);
    expect(mark).toMatch(/color:\s*var\(--oct-meta\)/);
    // Open in's own chevron trigger is the 28px control, ended on the same edge.
    expect(rule(".environment-open-in__menu")).toMatch(
      /var\(--environment-row-inset\) - \(var\(--oct-rail-button-h\) - 12px\) \/ 2/,
    );
  });

  it("stands an action that drops under its head on the rows' own height", () => {
    const action = rule(".environment-group__head-action");
    expect(action).toMatch(/min-height:\s*var\(--environment-row-h\)/);
    expect(action).toMatch(/align-items:\s*center/);
  });

  it("draws the outside-content line as a row of the list", () => {
    expect(rule(".thread-environment-dock__body > .outside-content-row")).toMatch(
      /min-height:\s*var\(--environment-row-h\)/,
    );
  });
});
