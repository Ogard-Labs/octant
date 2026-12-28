import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(SOURCE, path), "utf8");

const STEP = "var(--oct-list-row-step, 0px)";
const PAD = "var(--oct-list-row-pad, var(--oct-space-2))";

/** The declarations of the last rule that has the selector alone on its line. */
function rule(css: string, selector: string): string {
  const start = css.lastIndexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("\n}", start));
}

describe("Density and the list pages", () => {
  // A fallback is what Comfortable draws, since it declares nothing.
  it.each([
    ["Home, one line", "styles/surface.css", ".home-section__row", `calc(46px + ${STEP})`],
    [
      "Home, two lines",
      "styles/surface.css",
      '.home-section__row[data-lines="two"]',
      `calc(60px + ${STEP})`,
    ],
    ["Inbox and Agents", "styles/page-list.css", ".page-row", `calc(48px + ${STEP})`],
    ["what opens such a row", "styles/page-list.css", ".page-row__open", `calc(48px + ${STEP})`],
    ["Automations", "styles/surface-table.css", ".surface-table__row", `calc(3.25rem + ${STEP})`],
  ])("moves the row height: %s", (_name, stylesheet, selector, height) => {
    expect(rule(read(stylesheet), selector)).toContain(`min-height: ${height};`);
  });

  it.each([
    [
      "a request on Home",
      "home/sections/home-sections.css",
      '.home-section__custom > .pending-request[data-presentation="slot"]',
      `padding: ${PAD} 0;`,
    ],
    [
      "a row of two lines",
      "styles/page-list.css",
      ".page-row__open:has(> .page-row__title > .oct-meta)",
      `padding-block: ${PAD};`,
    ],
    ["a table row", "styles/surface-table.css", ".surface-table__open", `padding-block: ${PAD};`],
    ["a message in Inbox", "styles/inbox.css", ".inbox-view__row", `padding: ${PAD} 0;`],
  ])("moves the room above and under the words: %s", (_name, stylesheet, selector, padding) => {
    expect(rule(read(stylesheet), selector)).toContain(padding);
  });

  it("takes one step each way, and leaves Compact at the usual height under a finger", () => {
    const css = read("styles/octant-bridge.css");
    const compact = rule(css, 'html[data-octant-density="compact"]');
    expect(compact).toContain("--oct-list-row-step: -8px;");
    expect(compact).toContain("--oct-list-row-pad: 4px;");
    const spacious = rule(css, 'html[data-octant-density="spacious"]');
    expect(spacious).toContain("--oct-list-row-step: 8px;");
    expect(spacious).toContain("--oct-list-row-pad: 12px;");
    expect(css.replace(/\s+/g, " ")).toContain(
      '@media (pointer: coarse) { html[data-octant-density="compact"] { --oct-list-row-step: 0px; --oct-list-row-pad: 8px; } }',
    );
  });
});
