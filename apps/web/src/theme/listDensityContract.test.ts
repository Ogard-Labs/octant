import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(SOURCE, path), "utf8");

const STEP = "var(--oct-list-row-step, 0px)";
const PAD = "var(--oct-list-row-pad, var(--oct-space-2))";
const PROJECT = ".project-overview[data-project-type]";

/** The declarations of the last rule that has the selector alone on its line. */
function rule(css: string, selector: string): string {
  const start = css.lastIndexOf(`\n${selector} {\n`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("\n}", start));
}

/** What a property ends on, over every rule that has the selector alone on its line. */
function ends(css: string, selector: string, property: string): string | undefined {
  const head = `\n${selector} {\n`;
  const declaration = new RegExp(`\\n\\s+${property}:([^;]+);`);
  let value: string | undefined;
  for (let at = css.indexOf(head); at >= 0; at = css.indexOf(head, at + 1)) {
    const said = declaration.exec(css.slice(at, css.indexOf("\n}", at)))?.[1];
    value = said?.replace(/\s+/g, " ").trim() ?? value;
  }
  return value;
}

describe("Density and the list pages", () => {
  // A fallback is what Comfortable draws, since it declares nothing.
  it.each([
    ["Home, one line", "styles/surface.css", ".home-section__row", 46],
    ["Home, two lines", "styles/surface.css", '.home-section__row[data-lines="two"]', 60],
    ["Inbox, Agents, Archive and Navigator", "styles/page-list.css", ".page-row", 48],
    ["what opens such a row", "styles/page-list.css", ".page-row__open", 48],
    [
      "a notice among such rows",
      "styles/page-list.css",
      ":is(.page-list > li, .inbox-card__body) > .callout--row",
      48,
    ],
    ["To-dos", "styles/todos.css", ".todo-row__line", 48],
    ["a to-do not sent yet", "styles/todos.css", ".todo-unsent__row", 48],
    ["Pull requests, Issues and Linear issues", "styles/work-list.css", ".work-list__row", 52],
    [
      "a Project's threads",
      "styles/project-overview.css",
      `${PROJECT} .code-project-thread__row`,
      44,
    ],
    [
      "a Project with no threads",
      "styles/project-overview.css",
      ".code-project-overview__empty",
      44,
    ],
    ["Settings' search", "styles/settings.css", ".settings-search-results__option", 40],
    [
      "the model endpoints and the provider catalog",
      "styles/provider-settings.css",
      ".endpoint-row__link",
      60,
    ],
    ["which job uses which role", "harness/model-roles.css", ".native-harness-job", 44],
  ])("moves the row height: %s", (_name, stylesheet, selector, height) => {
    expect(ends(read(stylesheet), selector, "min-height")).toBe(
      `calc(${String(height)}px + ${STEP})`,
    );
  });

  it("moves the row height: Automations, Workflows and Artifacts", () => {
    expect(ends(read("styles/surface-table.css"), ".surface-table__row", "min-height")).toBe(
      `calc(3.25rem + ${STEP})`,
    );
  });

  it.each([
    [
      "a request on Home",
      "home/sections/home-sections.css",
      '.home-section__custom > .pending-request[data-presentation="slot"]',
      "padding",
      `${PAD} 0`,
    ],
    [
      "a row of two lines",
      "styles/page-list.css",
      ".page-row__open:has(> .page-row__title > .oct-meta)",
      "padding-block",
      PAD,
    ],
    [
      "a notice, which has no inset of its own among the rows",
      "styles/page-list.css",
      ":is(.page-list > li, .inbox-card__body) > .callout--row",
      "padding",
      `${PAD} 0`,
    ],
    ["a table row", "styles/surface-table.css", ".surface-table__open", "padding-block", PAD],
    ["a message in Inbox", "styles/inbox.css", ".inbox-view__row", "padding", `${PAD} 0`],
    [
      "an issue in Inbox",
      "styles/inbox.css",
      ".inbox-view__row.inbox-view__row--work",
      "padding",
      `${PAD} 0`,
    ],
    ["a to-do", "styles/todos.css", ".todo-row__title", "padding-block", PAD],
    ["a suggested to-do", "styles/todos.css", ".todo-suggestions__row", "padding-block", PAD],
    [
      "a pull request or an issue",
      "styles/work-list.css",
      ".work-list__row",
      "padding",
      `${PAD} var(--oct-space-2)`,
    ],
    [
      "a pull request's chips",
      "checkout/pull-request-page.css",
      ".pr-page__row-controls",
      "padding",
      `0 var(--oct-space-2) ${PAD} var(--pr-row-inset)`,
    ],
    [
      "a thread to review",
      "styles/review.css",
      ".review-row__face",
      "padding",
      `${PAD} var(--oct-space-3)`,
    ],
    [
      "a Project's memory",
      "styles/project-memory.css",
      ".memory-row > .page-row",
      "padding-block",
      PAD,
    ],
    [
      "a row of a page's section",
      "styles/surface.css",
      ".surface-row",
      "padding",
      `calc(${PAD} + var(--oct-space-1)) 0`,
    ],
    ["Search", "styles/thread-search.css", ".thread-search__result", "padding-block", PAD],
    [
      "a thread in the sidebar",
      "styles/shell.css",
      ":is(.sidebar-navigation__thread-row, .sidebar-navigation__thread)",
      "--thread-row-inset",
      PAD,
    ],
    [
      "the sidebar's search results",
      "styles/sidebar-search-results.css",
      ".sidebar-search-results__show-all",
      "padding-block",
      PAD,
    ],
    [
      "a model endpoint or a provider in the catalog, as its Settings rows",
      "styles/provider-settings.css",
      ".endpoint-row__link",
      "padding",
      "var(--oct-settings-row-pad, var(--oct-space-3)) var(--oct-space-2)",
    ],
    [
      "which job uses which role",
      "harness/model-roles.css",
      ".native-harness-job",
      "padding-block",
      PAD,
    ],
  ])(
    "moves the room above and under the words: %s",
    (_name, stylesheet, selector, property, padding) => {
      expect(ends(read(stylesheet), selector, property)).toBe(padding);
    },
  );

  // 36px is the least a 28px control stands in, so Compact has nothing to take there.
  it.each([
    ["a compact row", "styles/settings.css", ".crow__line"],
    ["Plugins and skills", "styles/extension-library.css", ".library__row"],
    [
      "Sidebar destinations",
      "styles/settings-specialty.css",
      ".settings-view .sidebar-destinations li",
    ],
    ["Keybindings", "keybindings/keybinding-settings.css", ".keybinding-settings__list > li"],
    ["an account's models", "styles/provider-settings.css", ".provider-model-visibility li"],
  ])("gives a one-line Settings row more room, never less: %s", (_name, stylesheet, selector) => {
    expect(ends(read(stylesheet), selector, "min-height")).toBe(`max(36px, calc(36px + ${STEP}))`);
  });

  it("gives a memory Project's thread, which is a button, more room and never less", () => {
    expect(
      ends(
        read("styles/memory-project-overview.css"),
        ".memory-project-overview__items .project-button",
        "min-height",
      ),
    ).toBe(`calc(round(2rem, 2px) + max(0px, ${STEP}))`);
  });

  it("keeps what is pressed as tall as its row, since a title alone is under 28px in Compact", () => {
    expect(ends(read("styles/todos.css"), ".todo-row__open", "align-self")).toBe("stretch");
    expect(
      ends(
        read("styles/project-overview.css"),
        `${PROJECT} .code-project-thread__title`,
        "align-self",
      ),
    ).toBe("stretch");
  });

  it("keeps a row's own buttons in its middle, and joins stacked pull requests at its first line", () => {
    const project = read("styles/project-overview.css");
    expect(ends(project, `${PROJECT} .code-project-thread__pin`, "top")).toBe(PAD);
    expect(ends(project, `${PROJECT} .code-project-thread__more > summary`, "top")).toBe(PAD);
    const list = read("styles/work-list.css");
    expect(ends(list, ".work-list__list > li::before", "height")).toBe(PAD);
    expect(ends(list, ".work-list__list > li::after", "top")).toContain(`calc( ${PAD} + `);
    expect(
      ends(
        read("checkout/pull-request-page.css"),
        ".pr-page__row-controls:not(:has(> :not(.pr-page__row-actions)))",
        "margin-top",
      ),
    ).toBe(`calc(-1 * round(2rem, 2px) - ${PAD})`);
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
