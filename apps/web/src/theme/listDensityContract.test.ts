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
  it.each([
    ["Home, one line", "styles/surface.css", ".home-section__row"],
    ["Home, two lines", "styles/surface.css", '.home-section__row[data-lines="two"]'],
    ["Inbox, Agents, Archive and Navigator", "styles/page-list.css", ".page-row"],
    ["what opens such a row", "styles/page-list.css", ".page-row__open"],
    [
      "a notice among such rows",
      "styles/page-list.css",
      ":is(.page-list > li, .inbox-card__body) > .callout--row",
    ],
    ["To-dos", "styles/todos.css", ".todo-row__line"],
    ["a to-do not sent yet", "styles/todos.css", ".todo-unsent__row"],
    ["Pull requests, Issues and Linear issues", "styles/work-list.css", ".work-list__row"],
    ["a Project's threads", "styles/project-overview.css", `${PROJECT} .code-project-thread__row`],
    ["a Project with no threads", "styles/project-overview.css", ".code-project-overview__empty"],
    ["Settings' search", "styles/settings.css", ".settings-search-results__option"],
    [
      "the model endpoints and the provider catalog",
      "styles/provider-settings.css",
      ".endpoint-row__link",
    ],
    ["which job uses which role", "harness/model-roles.css", ".native-harness-job"],
    ["Automations, Workflows and Artifacts", "styles/surface-table.css", ".surface-table__row"],
  ])("moves the row height: %s", (_name, stylesheet, selector) => {
    expect(ends(read(stylesheet), selector, "min-height")).toContain(`+ ${STEP})`);
  });

  it.each([
    [
      "a request on Home",
      "home/sections/home-sections.css",
      '.home-section__custom > .pending-request[data-presentation="slot"]',
      "padding",
    ],
    [
      "a row of two lines",
      "styles/page-list.css",
      ".page-row__open:has(> .page-row__title > .oct-meta)",
      "padding-block",
    ],
    [
      "a notice, which has no inset of its own among the rows",
      "styles/page-list.css",
      ":is(.page-list > li, .inbox-card__body) > .callout--row",
      "padding",
    ],
    ["a table row", "styles/surface-table.css", ".surface-table__open", "padding-block"],
    ["a message in Inbox", "styles/inbox.css", ".inbox-view__row", "padding"],
    ["an issue in Inbox", "styles/inbox.css", ".inbox-view__row.inbox-view__row--work", "padding"],
    ["a to-do", "styles/todos.css", ".todo-row__title", "padding-block"],
    ["a suggested to-do", "styles/todos.css", ".todo-suggestions__row", "padding-block"],
    ["a pull request or an issue", "styles/work-list.css", ".work-list__row", "padding"],
    [
      "a pull request's chips",
      "checkout/pull-request-page.css",
      ".pr-page__row-controls",
      "padding",
    ],
    ["a thread to review", "styles/review.css", ".review-row__face", "padding"],
    ["a Project's memory", "styles/project-memory.css", ".memory-row > .page-row", "padding-block"],
    ["a row of a page's section", "styles/surface.css", ".surface-row", "padding"],
    ["Search", "styles/thread-search.css", ".thread-search__result", "padding-block"],
    [
      "a thread in the sidebar",
      "styles/shell.css",
      ":is(.sidebar-navigation__thread-row, .sidebar-navigation__thread)",
      "--thread-row-inset",
    ],
    [
      "the sidebar's search results",
      "styles/sidebar-search-results.css",
      ".sidebar-search-results__show-all",
      "padding-block",
    ],
    [
      "which job uses which role",
      "harness/model-roles.css",
      ".native-harness-job",
      "padding-block",
    ],
  ])("moves the room above and under the words: %s", (_name, stylesheet, selector, property) => {
    expect(ends(read(stylesheet), selector, property)).toContain(PAD);
  });

  it("moves the room of a model endpoint or a provider in the catalog with its Settings rows", () => {
    expect(ends(read("styles/provider-settings.css"), ".endpoint-row__link", "padding")).toContain(
      "var(--oct-settings-row-pad",
    );
  });

  // The usual height is the least such a row's control stands in, so Compact has nothing to take.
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
    const [, least, usual, step] =
      /^max\((\d+)px, calc\((\d+)px \+ (.+)\)\)$/.exec(
        ends(read(stylesheet), selector, "min-height") ?? "",
      ) ?? [];
    expect(least).toBeDefined();
    expect(usual).toBe(least);
    expect(step).toBe(STEP);
  });

  it("gives a memory Project's thread, which is a button, more room and never less", () => {
    expect(
      ends(
        read("styles/memory-project-overview.css"),
        ".memory-project-overview__items .project-button",
        "min-height",
      ),
    ).toContain(`+ max(0px, ${STEP}))`);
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

  it("draws lists closer in Compact and roomier in Spacious, and leaves Compact at the usual height under a finger", () => {
    const css = read("styles/octant-bridge.css");
    const compact = rule(css, 'html[data-octant-density="compact"]');
    const spacious = rule(css, 'html[data-octant-density="spacious"]');
    const px = (body: string, name: string) =>
      Number(new RegExp(`${name}: (-?\\d+)px;`).exec(body)?.[1]);
    expect(px(compact, "--oct-list-row-step")).toBeLessThan(0);
    expect(px(spacious, "--oct-list-row-step")).toBeGreaterThan(0);
    expect(px(compact, "--oct-list-row-pad")).toBeLessThan(px(spacious, "--oct-list-row-pad"));
    const finger =
      /@media \(pointer: coarse\) \{ html\[data-octant-density="compact"\] \{([^}]*)\} \}/.exec(
        css.replace(/\s+/g, " "),
      )?.[1] ?? "";
    expect(px(finger, "--oct-list-row-step")).toBe(0);
    expect(px(finger, "--oct-list-row-pad")).toBeGreaterThan(px(compact, "--oct-list-row-pad"));
  });
});
