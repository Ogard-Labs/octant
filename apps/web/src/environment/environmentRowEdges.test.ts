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
    expect(styles).toMatch(
      /--environment-action-inset: calc\(\s*var\(--environment-row-inset\) - \(var\(--oct-rail-button-h\) - var\(--oct-icon-md\)\) \/ 2\s*\)/,
    );
    for (const selector of [".environment-item__actions", ".environment-subagent-item"]) {
      expect(rule(selector), selector).toContain(
        "padding-inline-end: var(--environment-action-inset)",
      );
    }
    expect(styles).not.toMatch(/var\(--oct-rail-button-h\) - var\(--oct-icon-lg\)/);
  });

  it("stands glyphs, values and hairlines 16px from the card's edge, a fill 8px, in the adjustable row height", () => {
    // The two shares of the 16px: the gutter outside a row's fill, and the
    // inset inside it.
    expect(styles).toContain("--environment-gutter: var(--oct-space-2)");
    expect(styles).toContain("--environment-row-inset: var(--oct-space-2)");
    expect(rule(".environment-list")).toContain("var(--environment-gutter)");
    expect(styles).toMatch(
      /\.environment-part:not\(:empty\)::before \{[^}]*margin: var\(--environment-part-gap\) var\(--environment-row-inset\)/,
    );
    expect(styles).toContain("--environment-row-h: var(--oct-nav-row-h)");
    expect(styles).not.toContain("--oct-type-meta: var(--oct-type-section-head)");
  });

  it("ends a menu row's chevron on the content edge, 12px in the meta ink", () => {
    const mark = rule(".environment-row__menu-mark");
    expect(mark).toMatch(/flex:\s*none/);
    expect(mark).toMatch(/color:\s*var\(--oct-meta\)/);
  });

  it("cuts the name before the value, and stretches no row past the card", () => {
    expect(rule(".environment-row__title")).toContain("text-overflow: ellipsis");
    expect(rule(".environment-row__detail")).toContain("flex: 0 0 auto");
    expect(rule(".environment-list")).toContain("grid-template-columns: minmax(0, 1fr)");
  });

  it("draws the outside-content line as a row of the list", () => {
    expect(rule(".environment-part > .outside-content-row")).toMatch(
      /min-height:\s*var\(--environment-row-h\)/,
    );
  });
});
