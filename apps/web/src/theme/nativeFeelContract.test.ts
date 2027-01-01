import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(relative: string): string {
  return readFileSync(join(webRoot, relative), "utf8");
}

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is declared`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start) + 1);
}

/** The renderer's stylesheets and components, without their tests. */
function sourceFiles(directory: string): ReadonlyArray<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const octant = read("styles/octant.css");

/** Every stylesheet the renderer ships, as its path under the web root. */
const stylesheets: ReadonlyArray<string> = sourceFiles(webRoot)
  .filter((file) => file.endsWith(".css"))
  .map((file) => relative(webRoot, file));

describe("native feel", () => {
  it("smooths text only where the display is dense, and leaves the weight a person set alone", () => {
    const bridge = read("styles/octant-bridge.css");
    // At one pixel per point a thinned stem falls between pixels and 14px text
    // reads grey and broken, so nothing outside the query may ask for it.
    const dense = bridge.split("@media (min-resolution: 1.5dppx) {");
    expect(dense).toHaveLength(2);
    expect(dense[0]).not.toContain("font-smoothing:");
    for (const name of stylesheets.filter((each) => !each.endsWith("octant-bridge.css"))) {
      expect(read(name), name).not.toMatch(/font-smoothing:/);
    }
    const smooth = rule(bridge, 'html:not([data-octant-font-smoothing="off"])');
    expect(smooth).toContain("-webkit-font-smoothing: antialiased");
    expect(smooth).not.toContain("--oct-weight-");
    // The body's own weight, which a person can set, is drawn as set.
    expect(read("styles.css")).toContain("font-weight: var(--octant-ui-font-weight);");
    // The utility classes follow the tokens, so no component keeps a weight of its own.
    expect(bridge).toContain("--font-weight-medium: var(--oct-weight-medium);");
  });

  it("keeps code and the terminal off the body's tracking so their columns stay whole", () => {
    expect(octant).toMatch(
      /:where\(code, pre, kbd, samp, \.xterm, \.monaco-editor\) \{\s*letter-spacing: normal;/,
    );
  });

  it("selects and copies what is read, and neither selects nor drags the chrome around it", () => {
    expect(octant).toMatch(/html \{[^}]*(?<!-)user-select: none;/);
    expect(octant).toMatch(
      /:where\(button, \[role="button"\], \[role="option"\], \[role="menuitem"\], \[role="tab"\]\) \{\s*user-select: none;/,
    );
    expect(octant).toMatch(/:where\(img, svg, a\) \{\s*-webkit-user-drag: none;/);
    const selectable = [...octant.matchAll(/([^{}]*)\{[^{}]*(?<!-)user-select: text;/g)]
      .map((match) => match[1] ?? "")
      .join(" ");
    for (const reading of [".conversation-transcript", "pre", "textarea", "input"]) {
      expect(selectable, reading).toContain(reading);
    }
  });

  it("adds the window's top row up from the stage's inset and a pane's header, so the drag layer covers both and no more", () => {
    expect(octant).toContain(
      "--oct-window-row-h: calc(var(--oct-sheet-top) + var(--oct-pane-header-h));",
    );
    expect(read("styles/shell.css")).toContain("--octant-stage-top: var(--oct-sheet-top);");
  });

  it("gives the icon rail one width in both sidebar states", () => {
    expect(read("styles/shell.css")).toMatch(
      /\.shell\.shell-frame\.shell--sidebar-rail \{\s*--octant-sidebar-target-width: var\(--oct-rail-w\);/,
    );
    expect(read("styles/shell.css")).toMatch(
      /\.shell\.shell-frame\.shell--rail-beside \{\s*--octant-rail-offset: var\(--oct-rail-w\);/,
    );
  });

  it("puts a dragged sidebar width on a whole pixel", () => {
    expect(read("shell/ShellFrame.tsx")).toContain("Math.round(props.sidebarWidth)");
    expect(read("shell/ShellFrame.tsx")).toContain("Math.round(props.contextSidebarWidth)");
  });
});
