import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(resolve(import.meta.dirname, "../styles", file), "utf8");
const source = (file: string) => readFileSync(resolve(import.meta.dirname, "..", file), "utf8");
const shell = read("shell.css");
const dock = read("dock.css");
const settings = read("settings.css");
const octant = read("octant.css");
const surface = read("surface.css");
const chat = read("conversation.css");
const projectThreads = read("project-threads.css");
const components = read("components.css");
const stylesheets = readdirSync(resolve(import.meta.dirname, "../styles")).filter((file) =>
  file.endsWith(".css"),
);

function rule(source: string, selector: string): string {
  const from = source.indexOf(`\n${selector} {`);
  expect(from, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
  return source.slice(from, source.indexOf("}", from));
}

describe("what a layout may not break", () => {
  it("lets the code copy target grow with its label at larger interface sizes", () => {
    const copy = rule(chat, ".code-block__copy");
    expect(copy).toMatch(/height:\s*auto;/);
    expect(copy).toMatch(/min-height:\s*24px;/);
  });

  it("sizes a Project's mark in its own recipe alone, whether it is the letters or the Project's picture", () => {
    // A list sets the size by the property, never by a rule for the letters or the picture.
    expect(rule(shell, ".project-mark,\n.project-icon")).toContain("var(--project-mark-size");
    for (const sheet of stylesheets.filter((file) => file !== "shell.css")) {
      expect(read(sheet), sheet).not.toMatch(
        /\.project-(?:mark|icon)\b[^{};]*\{[^}]*\b(?:width|height):/,
      );
    }
  });

  it("gives a toast's dismiss button a target of 24px at the least", () => {
    const dismiss = rule(octant, ".toast__dismiss");
    expect(dismiss).toContain("width: var(--oct-toast-control-h);");
    expect(dismiss).toContain("height: var(--oct-toast-control-h);");
    expect(Number(/--oct-toast-control-h:\s*(\d+)px;/.exec(octant)?.[1])).toBeGreaterThanOrEqual(
      24,
    );
  });

  it("reads the thread column's width from one property, so the composer's column and the transcript cannot drift", () => {
    for (const [sheet, selector] of [
      [octant, ".thread-column"],
      [shell, ".folder-workspace__transcript"],
      [shell, ".folder-workspace__transcript-trail"],
    ] as const) {
      expect(rule(sheet, selector), selector).toContain("width: var(--oct-thread-column)");
    }
    // None works it out again from the measure and the gutter.
    for (const sheet of stylesheets) {
      expect(read(sheet), sheet).not.toMatch(
        /width:\s*min\(100% - var\(--oct-thread-gutter\), var\(--oct-thread-measure\)\)/,
      );
    }
  });

  it("draws Settings' columns where they will be while it loads, so nothing moves when it has", () => {
    const columns = (sheet: string, selector: string) =>
      /grid-template-columns:\s*([^;]+);/.exec(rule(sheet, selector))?.[1];
    const loaded = columns(settings, ".settings-view__columns");
    expect(loaded).toBeDefined();
    expect(columns(dock, ".settings-loading__columns")).toBe(loaded);
    // Both turn to one column at the same width, asked of the same frame.
    for (const frame of [rule(settings, ".settings-view"), rule(dock, ".settings-loading")]) {
      expect(frame).toContain("container: settings-frame / inline-size;");
    }
    const narrow = /@container settings-frame \(max-width: \d+px\) \{/.exec(dock)?.[0];
    expect(narrow).toBeDefined();
    expect(settings).toContain(narrow);
  });

  it("fades no thread row in a list that fits, in forced colours or in increased contrast", () => {
    const fade =
      /@supports \(animation-timeline: scroll\(\)\) \{\s*@media \(forced-colors: none\) \{\s*:where\(html:not\(\[data-octant-increased-contrast="true"\]\)\)[^{]*\{([^}]*)\}/.exec(
        projectThreads,
      )?.[1];
    expect(fade).toContain("animation-timeline: scroll(");
    // At rest both fades are 0px deep, so a list that fits keeps every row whole.
    for (const edge of ["top", "bottom"]) {
      expect(projectThreads).toMatch(
        new RegExp(`@property --thread-list-fade-${edge} \\{[^}]*initial-value: 0px;`),
      );
    }
  });

  it("paints the dots a slider has not reached in the strong divider role, which holds 3:1 on a card in dark and light", () => {
    expect(rule(components, ".octant-slider-field::before")).toMatch(
      /linear-gradient\(\s*90deg,\s*var\(--oct-slider-ink\) var\(--oct-slider-x\),\s*var\(--octant-divider-strong\) 0\s*\)/,
    );
    // Forced colours paint no mask, so the browser's own track stands in.
    const forced = components.slice(
      components.indexOf(".octant-slider-field::before {\n    display: none;"),
    );
    for (const track of ["-webkit-slider-runnable-track", "-moz-range-track"]) {
      expect(forced).toContain(`.octant-slider::${track} {\n    border: 1px solid ButtonText;`);
    }
  });

  it("leaves the focus edge of the way to the tour unclipped", () => {
    expect(rule(surface, ".new-thread-foot")).not.toMatch(/overflow:/);
  });

  it("ends every list page on one edge: one measure, named once, that no page sets for itself", () => {
    const set = stylesheets.flatMap((file) =>
      [...read(file).matchAll(/--oct-surface-measure:\s*[^;]+;/g)].map(() => file),
    );
    expect(set).toEqual(["surface.css"]);
    // Nor by its own column: only the shell gives a page's column a width.
    for (const page of ["inbox.css", "todos.css", "agents-center.css", "automation.css"]) {
      expect(read(page), page).not.toMatch(/> \.surface__inner \{[^}]*(?:width|margin-inline):/);
    }
  });

  it("keeps each of a Review tile's findings at its own height where the list is shorter than they are", () => {
    const review = source("checkout/code-review-pane.css");
    expect(rule(review, ".code-review-pane__findings")).toMatch(/grid-auto-rows:\s*max-content/);
  });

  it("gives a details mark 24px at the least, so one that carries words keeps them on a line", () => {
    const summary = rule(source("settings/setting-row-note.css"), ".setrow-more__summary");
    expect(summary).toMatch(/(?<!-)min-width:\s*24px;/);
    expect(summary).not.toMatch(/(?<!-)width:/);
  });
});
