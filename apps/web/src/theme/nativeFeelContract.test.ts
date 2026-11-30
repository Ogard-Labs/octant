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
const surface = read("styles/surface.css");

/** Apple's published SF Pro tracking, in points at each size. */
const PLATFORM_TRACKING_POINTS: ReadonlyArray<readonly [size: number, points: number]> = [
  [11, 0.06],
  [12, 0],
  [13, -0.08],
  [14, -0.15],
  [15, -0.2],
  [16, -0.31],
  [17, -0.43],
  [20, -0.45],
  [24, 0.07],
];

describe("native feel", () => {
  it("sets every size's tracking to the platform face's own, within a hundredth of a point", () => {
    for (const [size, points] of PLATFORM_TRACKING_POINTS) {
      const match = octant.match(
        new RegExp(`--oct-tracking-sf-${String(size)}:\\s*(-?[\\d.]+)em;`),
      );
      expect(match, `a tracking token for ${String(size)}px`).not.toBeNull();
      const drawn = Number(match?.[1]) * size;
      expect(Math.abs(drawn - points)).toBeLessThan(0.1);
    }
  });

  it("gives the body the 14px tracking and each interface role its own size's tracking", () => {
    expect(rule(octant, "body")).toContain("letter-spacing: var(--oct-tracking-sf-14);");
    expect(rule(surface, ".oct-nav-name")).toContain("var(--oct-tracking-sf-14)");
    expect(rule(surface, ".oct-nav-group")).toContain("var(--oct-tracking-sf-12)");
    expect(rule(surface, ".oct-menu-option")).toContain("var(--oct-tracking-sf-14)");
    expect(rule(surface, ".oct-row-label")).toContain("var(--oct-tracking-sf-14)");
    expect(rule(surface, ".oct-meta")).toContain("var(--oct-tracking-sf-12)");
    expect(rule(surface, ".oct-page-title")).toContain("var(--oct-tracking-sf-26)");
  });

  it("smooths text by default and lifts each weight a little with it, so smooth text keeps its strength without reading bold", () => {
    const bridge = read("styles/octant-bridge.css");
    const smooth = rule(bridge, 'html:not([data-octant-font-smoothing="off"])');
    expect(smooth).toContain("-webkit-font-smoothing: antialiased");
    expect(smooth).toContain("--oct-weight-regular: 450");
    // A label is a medium, not a semibold: at 600 every name in the sidebar,
    // a menu and the Environment panel read as bold.
    expect(smooth).toContain("--oct-weight-medium: 520");
    expect(smooth).toContain("--oct-weight-strong: 620");
    // The body's own weight, which a person can set, takes the same half step.
    expect(read("styles.css")).toContain(
      "font-weight: calc(var(--octant-ui-font-weight) + var(--oct-weight-smooth-lift, 0));",
    );
    // The utility classes follow the tokens, so no component keeps a plain 500.
    expect(bridge).toContain("--font-weight-medium: var(--oct-weight-medium);");
  });

  it("keeps code and the terminal off the body's tracking so their columns stay whole", () => {
    expect(octant).toMatch(
      /:where\(code, pre, kbd, samp, \.xterm, \.monaco-editor\) \{\s*letter-spacing: normal;/,
    );
  });

  it("draws a line of chrome at the native 16px, and keeps reading text airier", () => {
    expect(octant).toMatch(/--oct-line-chrome:\s*round\(calc\(1\.23 \* 1em\), 1px\);/);
    expect(octant).toMatch(/--oct-line-chrome-sm:\s*round\(calc\(1\.2 \* 1em\), 1px\);/);
    for (const role of [".oct-nav-name", ".oct-menu-option", ".oct-row-label"]) {
      expect(rule(surface, role)).toContain("line-height: var(--oct-line-chrome);");
    }
    expect(rule(surface, ".oct-nav-group")).toContain("line-height: var(--oct-line-chrome-sm);");
    expect(octant).toMatch(
      /:where\(button, \[role="button"\], \[role="menuitem"\], \[role="option"\], \[role="tab"\]\) \{\s*line-height: var\(--oct-line-chrome\);/,
    );
    expect(read("styles/octant.css")).toMatch(/--oct-leading-reading:\s*1\.6;/);
  });

  it("makes chrome unselectable with an arrow cursor, and lets only reading matter select", () => {
    expect(octant).toMatch(
      /html \{\s*cursor: default;\s*user-select: none;\s*-webkit-user-select: none;\s*-webkit-tap-highlight-color: transparent;\s*\}/,
    );
    expect(octant).toMatch(
      /:where\(button, \[role="button"\], \[role="option"\], \[role="menuitem"\], \[role="tab"\]\) \{\s*user-select: none;/,
    );
    expect(octant).toMatch(/:where\(a\[href\]\) \{\s*cursor: pointer;/);
    expect(octant).toMatch(/:where\(img, svg, a\) \{\s*-webkit-user-drag: none;/);
    for (const reading of [".chat-transcript", "pre", "textarea", "input"]) {
      expect(octant).toContain(reading);
    }
  });

  it("declares the hand only on a document link or a mention in text", () => {
    // Every other control, a disclosure's summary and a choice's label
    // included, keeps the arrow, as a native window's controls do.
    const handAllowed: ReadonlyArray<readonly [file: string, selector: string]> = [
      ["styles/octant.css", ":where(a[href])"],
      ["threadReferences/thread-reference.css", ".thread-reference"],
      ["threadReferences/thread-reference.css", ".thread-reference-link"],
      ["trackerMentions/tracker-mention.css", ".tracker-mention"],
      // A file a reply cites, in its prose: the link it was written as,
      // opened in Files rather than the browser.
      ["styles/chat.css", ".markdown-cited-file"],
      // A subagent's name in the row above the composer is drawn as an
      // underlined link to its thread.
      ["agents/agent-hierarchy.css", ".composer-subagents__name--link"],
      // The questionnaire's own styles move with the questionnaire's redesign.
      ["styles/octant.css", ".questionnaire__checkbox"],
      ["styles/octant.css", ".questionnaire-summary summary"],
    ];
    const hands: Array<readonly [file: string, selector: string]> = [];
    for (const file of sourceFiles(webRoot)) {
      const name = relative(webRoot, file);
      if (file.endsWith(".css")) {
        const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        for (const match of css.matchAll(/cursor:\s*pointer/g)) {
          const before = css.slice(0, match.index);
          const open = before.lastIndexOf("{");
          const selector = before.slice(before.lastIndexOf("}", open) + 1, open).trim();
          hands.push([name, selector]);
        }
      } else {
        const source = readFileSync(file, "utf8");
        if (/\bcursor-pointer\b/.test(source)) hands.push([name, "cursor-pointer"]);
        if (/cursor:\s*["'`]pointer["'`]/.test(source)) hands.push([name, "style cursor"]);
      }
    }
    const allowed = new Set(handAllowed.map(([file, selector]) => `${file} ${selector}`));
    expect(hands.filter(([file, selector]) => !allowed.has(`${file} ${selector}`))).toEqual([]);
  });

  it("underlines nothing in chrome on pointer hover", () => {
    for (const file of ["styles.css", "styles/automation.css"]) {
      expect(read(file)).not.toMatch(/__card-open:hover[^{]*\{[^}]*text-decoration: underline/);
      expect(read(file)).not.toMatch(/__open:hover[^{]*\{[^}]*text-decoration: underline/);
    }
  });

  it("makes the title band 44px, the Mac toolbar height, with a 52px icon rail beside it", () => {
    expect(octant).toMatch(/--oct-title-rail-h:\s*44px;/);
    expect(read("styles/shell.css")).toMatch(
      /\.shell\.shell-frame\.shell--sidebar-rail \{\s*--octant-sidebar-target-width: var\(--oct-rail-w\);/,
    );
    expect(read("styles/shell.css")).toMatch(
      /\.shell\.shell-frame\.shell--rail-beside \{\s*--octant-rail-offset: var\(--oct-rail-w\);/,
    );
  });

  it("greys the toolbar and the accent of a window that is not in front, at once, and leaves the theme's own accent alone", () => {
    const inactive = read("styles/window-inactive.css");
    const accent = rule(inactive, 'html:root[data-octant-window-inactive="true"]');
    for (const alias of ["--primary", "--sidebar-primary", "--oct-accent", "--oct-accent-fg"]) {
      expect(accent, `${alias} steps back to a neutral`).toMatch(
        new RegExp(`${alias}: var\\(--octant-(control-hover|text-muted)\\);`),
      );
    }
    // The drawn ground reads the theme's role, so the role itself stays.
    expect(inactive).not.toMatch(/^\s*--octant-accent:/m);
    expect(inactive).toMatch(
      /:is\(\.window-chrome, \.workspace-pane__header, \.sidebar__chrome, \.sidebar__native-leading\) \{\s*opacity: var\(--oct-window-inactive-opacity\);/,
    );
    expect(inactive).not.toMatch(/transition|animation/);
    expect(read("App.tsx")).toContain("root.dataset.octantWindowInactive");
  });

  it("puts a dragged sidebar width on a whole pixel", () => {
    expect(read("shell/ShellFrame.tsx")).toContain("Math.round(props.sidebarWidth)");
    expect(read("shell/ShellFrame.tsx")).toContain("Math.round(props.contextSidebarWidth)");
  });
});
