import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(relative: string): string {
  return readFileSync(join(webRoot, relative), "utf8");
}

/** Every stylesheet under the renderer's source, as paths from it. */
function stylesheets(directory = ""): ReadonlyArray<string> {
  const found: string[] = [];
  for (const entry of readdirSync(join(webRoot, directory), { withFileTypes: true })) {
    const relative = directory === "" ? entry.name : `${directory}/${entry.name}`;
    if (entry.isDirectory()) found.push(...stylesheets(relative));
    else if (entry.name.endsWith(".css")) found.push(relative);
  }
  return found;
}

/**
 * A selector list's selectors, or a selector's compounds: split only outside
 * brackets, since `:is(.a, .b)` and `[data-x="a b"]` hold commas and spaces
 * of their own.
 */
function splitOutsideBrackets(text: string, separator: RegExp): ReadonlyArray<string> {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    if (depth === 0 && separator.test(char)) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/**
 * The classes a compound selector asks of its own element. `:has()` and
 * `:not()` name other elements or what the element is not, so what they hold
 * is left out; `:is()` and `:where()` describe the element itself and stay.
 */
function ownClasses(compound: string): ReadonlyArray<string> {
  let own = "";
  let skipUntilDepth: number | undefined;
  let depth = 0;
  for (let index = 0; index < compound.length; index += 1) {
    const char = compound[index] ?? "";
    if (skipUntilDepth === undefined && /^:(?:has|not)\($/.test(compound.slice(index, index + 5))) {
      skipUntilDepth = depth;
    }
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    if (skipUntilDepth === undefined) own += char;
    else if (char === ")" && depth === skipUntilDepth) skipUntilDepth = undefined;
  }
  return own.match(/\.[A-Za-z0-9_-]+/g) ?? [];
}

describe("the lines inside a page and Settings", () => {
  const sheet = (name: string) => read(`styles/${name}`).replace(/\/\*[\s\S]*?\*\//g, "");

  it("are clear at rest and come back with more contrast", () => {
    const tokens = sheet("octant-bridge.css");
    expect(tokens).toMatch(/:root[^{]*\{[^}]*--oct-part-line: transparent;/);
    expect(tokens).toMatch(
      /html\[data-octant-increased-contrast="true"\] \{\s*--oct-part-line: var\(--octant-border-strong\);/,
    );
  });

  it("come back in forced colours where they are painted as gradients, which those drop", () => {
    const settings = sheet("settings.css");
    expect(settings).toMatch(/linear-gradient\([^;]*--oct-part-line/);
    const forced = settings.slice(settings.lastIndexOf("@media (forced-colors: active)"));
    expect(forced).toContain(".setrow");
    expect(forced).toMatch(/border-top: 1px solid;/);
  });

  it("part no lanes, days or panes with a hairline of their own", () => {
    for (const name of ["board.css", "list-reader.css", "review.css", "agents-center.css"]) {
      expect(sheet(name)).not.toMatch(/border(?:-[a-z-]+)?: 1px solid var\(--oct-hairline\)/);
    }
  });
});

describe("surface language", () => {
  it("loads the faces the typeface settings offer", () => {
    expect(read("styles.css")).toContain('@import "@fontsource-variable/geist/index.css";');
    expect(read("styles.css")).toContain('@import "@fontsource-variable/geist-mono/index.css";');
  });

  it("defines every type role and page part a surface wears", () => {
    const surface = read("styles/surface.css");
    for (const role of [
      ".oct-title {",
      ".oct-title--hero {",
      ".oct-page-title {",
      ".oct-subject-title {",
      ".oct-section-label {",
      ".oct-nav-name {",
      ".oct-nav-group {",
      ".oct-activity-line {",
      ".oct-menu-option {",
      ".oct-row-label {",
      ".oct-row-detail {",
      ".oct-meta {",
      ".oct-meta--mono {",
      ".surface-header {",
      ".surface-toolbar {",
      ".surface-row {",
      ".surface-empty {",
    ]) {
      expect(surface).toContain(role);
    }
  });

  it("draws the Automations list as the one page table", () => {
    expect(read("styles/surface-table.css")).toContain("var(--surface-table-columns)");
    // The table loads with the pages that draw it, not with the window.
    expect(read("styles/surface.css")).not.toContain(".surface-table");
    // Each page names its columns and draws its cells; the head, the rows'
    // rail and hover, and the open button's reset are the table's. Three
    // hand-drawn copies had three row heights and two label sizes, so a page's
    // own head, row and open button may place themselves and nothing more.
    const pages = [
      {
        markup: "automation/AutomationCenter.tsx",
        sheet: "styles/automation.css",
        own: [".automation-table__head", ".automation-row", ".automation-row__open"],
      },
    ] as const;
    const theTables =
      /(?:^|[\s;])(?:min-height|height|padding(?:-block|-inline)?|border(?:-bottom|-width)?|background|grid-template-columns|column-gap|font-size|font-weight)\s*:/;
    for (const page of pages) {
      const component = read(page.markup);
      expect(component).toContain('className="surface-table__head ');
      expect(component).toMatch(/className="surface-table__row /);
      const rules = read(page.sheet).replace(/\/\*[\s\S]*?\*\//g, "");
      expect(rules).toContain("--surface-table-columns:");
      const redrawn: string[] = [];
      for (const block of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = splitOutsideBrackets(block[1] ?? "", /,/);
        // What a selector styles is its last compound, whatever it stands
        // under and whatever state it is in: a hover on the row is the
        // table's, and so is the row inside the dock's list. A rule about a
        // cell inside the row is the page's own.
        const named = selectors.filter((selector) => {
          const subject = splitOutsideBrackets(selector, /[\s>+~]/).at(-1) ?? "";
          const classes = ownClasses(subject);
          return page.own.some((own) => classes.includes(own));
        });
        if (named.length > 0 && theTables.test(block[2] ?? "")) redrawn.push(...named);
      }
      expect(redrawn).toEqual([]);
    }
  });

  it("draws every page's title from the one title role, with no size, weight or tracking of its own", () => {
    expect(read("surface/SurfaceHeader.tsx")).toContain('className="oct-page-title"');
    // Settings' name is only heard where the page's first part has the same one.
    expect(read("shell/SettingsView.tsx")).toContain(
      'className={namedByParts ? "sr-only" : "oct-page-title"}',
    );
    // A page may place its title; the role and the page shell alone say how it reads.
    const shell = ":is(.surface, .pr-page) .surface-header .oct-page-title";
    const restyled: string[] = [];
    for (const sheet of stylesheets()) {
      const rules = read(sheet).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const block of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = (block[1] ?? "").trim();
        if (!selectors.includes(".oct-page-title") || selectors === ".oct-page-title") continue;
        if (sheet === "styles/surface.css" && selectors === shell) continue;
        if (/(?:^|[\s;])(?:font-size|font-weight|letter-spacing|font)\s*:/.test(block[2] ?? "")) {
          restyled.push(`${sheet} ${selectors}`);
        }
      }
    }
    expect(restyled).toEqual([]);
  });

  it("sizes a reply by the Transcript text size the person chose", () => {
    const sizes = [
      ...read("styles/octant.css").matchAll(
        /\.shell\[data-transcript-text-size="[a-z]+"\] \{[^}]*--oct-transcript-font-size: (\d+)px;/g,
      ),
    ].map((match) => match[1]);
    expect(new Set(sizes).size).toBe(3);
    // The prose takes that size from the reply round it, so it sets none of its own.
    const text =
      read("styles/conversation.css").match(/\.thread-rich-text :is\(p, li\) \{[^}]*\}/)?.[0] ?? "";
    expect(text).not.toBe("");
    expect(text).not.toContain("font-size");
  });
});
