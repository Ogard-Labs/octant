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

/** Every stylesheet the renderer ships, as its path under the web root. */
const stylesheets: ReadonlyArray<string> = sourceFiles(webRoot)
  .filter((file) => file.endsWith(".css"))
  .map((file) => relative(webRoot, file));

/**
 * The rules that tighten their letters, and why each may. Tightening is for
 * display type: a fixed negative tracking on text of 17px and under closed up
 * the platform face, which already spaces itself for small sizes (the measured
 * design draws every such line at normal tracking; maintainer decision,
 * 2026-12-02). A rule is named as `file selector`.
 */
const DISPLAY_TIGHTENING: ReadonlyArray<readonly [rule: string, why: string]> = [
  // The title roles.
  ["styles/surface.css .oct-title", "the large title, 30px at the default"],
  ["styles/surface.css .oct-title--hero", "the hero title, 39px"],
  ["styles/surface.css .oct-page-title", "the page title, 22px"],
  [
    "styles/surface.css :is(.surface, .pr-page) .surface-header .oct-page-title",
    "a page's title, 28px",
  ],
  [
    "styles/navigator.css .navigator-panel--start .navigator-panel__header h2",
    "Navigator's name while its page is empty, 28px as every page's title",
  ],
  [
    "styles/settings.css .settings-view__list-title",
    "the title of Settings' index in one column, the page title's 22px",
  ],
  [
    "composer/welcome-heading.css .oct-title.oct-title--hero.welcome__question",
    "the welcome question, 22px",
  ],
  // The heading classes of reading pages. `.h4` is under the display steps
  // (18px at the default size), so it keeps the face's own spacing.
  ["styles/octant.css .h1", "a page's first heading, 56px and up"],
  ["styles/octant.css .h2", "a page's second heading, 30px and up"],
  ["styles/octant.css .h3", "a 22px heading"],
  ["styles/octant.css .quote", "a pulled quote, 24px and up"],
  ["onboarding/first-run.css .first-run__step-title", "the setup step heading, 20px and up"],
  // Headings of 22px that open a page, a pane or a reply.
  ["styles/conversation.css .thread-rich-text h1", "a reply's first heading, 22px"],
  ["styles/conversation.css .conversation-transcript__empty h2", "an empty thread's heading, 22px"],
  [
    "checkout/pull-request-page.css .pr-detail .pr-detail__title",
    "the shared pull request and issue page title, 22px",
  ],
  ["styles/canvas.css .canvas-view__header h1", "an artifact document's title, 22px"],
  [
    "styles/canvas.css .canvas-view[data-look] > .canvas-view__header h1",
    "an artifact document's title under a look, 28px and up",
  ],
  [
    'styles/canvas.css :is(.canvas-view, .canvas-share__snapshot-document)[data-look] :is(h1.canvas-block__heading, .canvas-block__rich-text h1):not([data-block-kind="deck"] *)',
    "a first heading in an artifact wearing a look, 36px",
  ],
  [
    'styles/canvas.css :is(.canvas-view, .canvas-share__snapshot-document)[data-look] :is(h2.canvas-block__heading, .canvas-block__rich-text h2):not([data-block-kind="deck"] *)',
    "a second heading in an artifact wearing a look, 22px",
  ],
  [
    "styles/memory-project-overview.css .memory-project-overview__quick-start h2",
    "the Project page's prompt heading, 22px",
  ],
  [
    "styles/checkout-overview.css .checkout-overview__card h2",
    "a Project page card's heading, 22px",
  ],
  [
    "styles/checkout-overview.css .checkout-overview__toolbar .project-overview__name",
    "a Project's name heading its page, 22px",
  ],
  [
    "styles/project-threads.css .project-overview:has(.memory-project-overview--home) .project-overview__name",
    "a Project's name heading its page, 22px",
  ],
  // Large figures.
  ["styles/octant.css .stat .stat-num", "a figure of 56px and up"],
  ["styles/canvas.css .canvas-block__metric .cmetric-value", "a metric's figure, 28px"],
  ["styles/canvas.css .canvas-chart__headline-value", "a chart's headline figure, 28px"],
  ["styles/usage.css .usage-total__value", "a usage total, 22px"],
  ["styles/usage.css .provider-limits__headline strong", "a limit's headline figure, 39px"],
  ["styles/vitals.css .vitals__value", "one reading of a machine's load, 28px"],
  ["usage/providerUsageHistory.css .provider-history__summary h3", "a history total, 39px"],
];

describe("native feel", () => {
  it("keeps the face's own spacing on interface text: no tracking on the body, a role or a bare heading", () => {
    // A `letter-spacing` inherits as a length, so the body's 14px tracking
    // reached every size under it, and a label drawn as a bare heading took
    // the heading's.
    expect(rule(octant, "body")).not.toContain("letter-spacing");
    expect(octant).not.toContain("--oct-tracking-sf-");
    expect(surface).not.toContain("--oct-tracking-sf-");
    for (const role of [
      ".oct-nav-name",
      ".oct-nav-group",
      ".oct-menu-option",
      ".oct-row-label",
      ".oct-meta",
      ".oct-section-label",
    ]) {
      expect(rule(surface, role), `${role} sets no tracking`).not.toContain("letter-spacing");
    }
    const base = octant.slice(octant.indexOf("@layer base {"));
    for (const heading of ["h1", "h2", "h3", "h4"]) {
      expect(rule(base, `\n  ${heading}`), `a bare ${heading} sets no tracking`).not.toContain(
        "letter-spacing",
      );
    }
  });

  it("tightens letters only on display type", () => {
    const tightening: string[] = [];
    for (const name of stylesheets) {
      const css = read(name).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const block of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const tracking = block[2]?.match(/letter-spacing:\s*([^;]+);/)?.[1]?.trim() ?? "";
        if (!/^(-|var\(--oct-tracking-(snug|tight|stat)\))/.test(tracking)) continue;
        tightening.push(`${name} ${(block[1] ?? "").trim().replace(/\s+/g, " ")}`);
      }
    }
    const display = DISPLAY_TIGHTENING.map(([named]) => named);
    expect([...new Set(tightening)].sort()).toEqual([...display].sort());
    // A utility class or an inline style tightens letters as surely as a rule
    // does: an empty state's title kept a negative tracking at 16px through a
    // utility after every stylesheet rule had lost its own.
    const inMarkup = sourceFiles(webRoot)
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        /tracking-\[-|tracking-tight(?:er)?\b|letterSpacing:\s*["'`]?-/.test(
          readFileSync(file, "utf8"),
        ),
      )
      .map((file) => relative(webRoot, file));
    expect(inMarkup).toEqual([]);
  });

  it("thins text only where the display is dense, at the plain weights, so Smooth text switches smoothing and nothing else", () => {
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
    for (const name of stylesheets) {
      expect(read(name), `${name} lifts no weight`).not.toContain("--oct-weight-smooth-lift");
    }
    expect(octant).toMatch(/--oct-weight-regular:\s*400;/);
    expect(octant).toMatch(/--oct-weight-medium:\s*500;/);
    expect(octant).toMatch(/--oct-weight-strong:\s*600;/);
    // The utility classes follow the tokens, so no component keeps a weight of its own.
    expect(bridge).toContain("--font-weight-medium: var(--oct-weight-medium);");
  });

  it("keeps code and the terminal off the body's tracking so their columns stay whole", () => {
    expect(octant).toMatch(
      /:where\(code, pre, kbd, samp, \.xterm, \.monaco-editor\) \{\s*letter-spacing: normal;/,
    );
  });

  it("draws a line of chrome at the native height in even pixels, and keeps reading text airier", () => {
    // Rows and controls are an even number of pixels tall. An odd line in one
    // left half a pixel over, and its words were drawn a pixel low on some rows.
    expect(octant).toMatch(/--oct-line-chrome:\s*round\(calc\(1\.23 \* 1em\), 2px\);/);
    expect(octant).toMatch(/--oct-line-chrome-sm:\s*round\(calc\(1\.2 \* 1em\), 2px\);/);
    for (const role of [".oct-nav-name", ".oct-menu-option", ".oct-row-label"]) {
      expect(rule(surface, role)).toContain("line-height: var(--oct-line-chrome);");
    }
    expect(rule(surface, ".oct-nav-group")).toContain("line-height: var(--oct-line-chrome-sm);");
    expect(octant).toMatch(
      /:where\(\[role="button"\], \[role="menuitem"\], \[role="option"\], \[role="tab"\]\),\s*\.octant-control-line \{\s*line-height: var\(--oct-line-chrome\);/,
    );
    // `button { font: inherit }` outranks the rule for bare elements, so every
    // recipe for one line of words names the class itself.
    for (const recipe of ["button", "select", "tabs", "toggle-group", "radio-group"]) {
      expect(read(`ui/shadcn/${recipe}.tsx`), recipe).toContain("octant-control-line");
    }
    expect(octant).toMatch(/--oct-leading-reading:\s*1\.6;/);
    expect(octant).toContain(
      "--oct-line-reading: round(calc(var(--oct-leading-reading) * 1em), 1px);",
    );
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
    for (const reading of [".conversation-transcript", "pre", "textarea", "input"]) {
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
      // A pull request, an issue or a thread named in reading text.
      ["ui/inline-reference.css", ".inline-reference"],
      // A file a reply cites, in its prose: the link it was written as,
      // opened in Files rather than the browser.
      ["styles/conversation.css", ".markdown-cited-file"],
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
    for (const file of ["styles.css", "styles/automation.css", "styles/board.css"]) {
      expect(read(file)).not.toMatch(/__card-open:hover[^{]*\{[^}]*text-decoration: underline/);
      expect(read(file)).not.toMatch(/__open:hover[^{]*\{[^}]*text-decoration: underline/);
    }
    // A group's caption in the thread list folds its group. It is drawn with
    // the link recipe, whose hover underlined "Idle" and its count like a link
    // on a web page; it answers with its ink instead.
    const fold = rule(read("styles.css"), ".sidebar-fold:hover");
    expect(fold).toContain("text-decoration: none;");
    expect(
      rule(
        read("styles.css"),
        ".sidebar-fold:hover > :is(.sidebar-fold__label, .sidebar-fold__count, .sidebar-fold__chevron)",
      ),
    ).toContain("color: var(--oct-fg);");
  });

  it("aligns pane starts below a header with five pixels above and below each tab", () => {
    const shell = read("styles/shell.css");
    const declared = (source: string, name: string) =>
      new RegExp(`${name}:\\s*([^;]+);`).exec(source)?.[1]?.trim() ?? "";
    const px = (value: string): number => {
      const token = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
      if (token !== undefined) return px(declared(octant, token));
      return Number(/^(\d+)px$/.exec(value)?.[1]);
    };
    const inset = declared(shell, "--octant-stage-top");
    const header = declared(octant, "--oct-pane-header-h");
    expect(px(inset)).toBe(2);
    expect(px(header)).toBe(42);
    const tab = px(declared(octant, "--oct-workspace-tab-h"));
    expect(tab).toBe(32);
    expect((px(header) - tab) / 2).toBe(5);
    // It is the only inset: the stage runs to the window's right edge and foot.
    const stage = /\.shell-frame > \.workspace-layer \{([^}]*margin[^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(stage.match(/(?<![a-z-])(?:margin|padding|inset|right|bottom)[a-z-]*: [^;]+;/g)).toEqual(
      ["margin-top: var(--octant-stage-top);"],
    );
    // The row's height is written as the sum of the other two, so neither can
    // move without it: the rail and the list would stop lining up with the
    // thread and the dock, and the drag layer with both.
    const sum = /^calc\((var\([^)]+\)) \+ (var\([^)]+\))\)$/.exec(
      declared(octant, "--oct-window-row-h"),
    );
    expect(sum?.[1]).toBe(inset);
    expect(sum?.[2]).toBe("var(--oct-pane-header-h)");
    expect(px(sum?.[1] ?? "") + px(sum?.[2] ?? "")).toBe(44);
    expect(px(inset) + px(header) / 2).toBe(23);
    // Headers that are not on the stage keep their own 44px.
    expect(px(declared(octant, "--oct-toolbar-h"))).toBe(44);
    // The design system names the same two heights in both of its tables: its
    // Heights table had kept 36 and 40 after the tokens moved to 32 and 34.
    const design = readFileSync(join(webRoot, "../../../DESIGN.md"), "utf8");
    const heightsRow = (token: string) =>
      new RegExp(`^\\|\\s*(\\d+)\\s*\\|\\s*\`${token}\`\\s*\\|`, "m").exec(design)?.[1];
    const frameRow = (token: string) =>
      new RegExp(`^\\|\\s*\`${token}\`\\s*\\|\\s*(\\d+)px`, "m").exec(design)?.[1];
    for (const [token, height] of [
      ["--oct-pane-header-h", px(header)],
      ["--oct-window-row-h", 44],
    ] as const) {
      expect(Number(heightsRow(token)), `${token} in Heights`).toBe(height);
      expect(Number(frameRow(token)), `${token} in Window frame`).toBe(height);
    }
  });

  it("gives the icon rail one width in both sidebar states", () => {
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
      /:is\(\.window-chrome, \.workspace-pane__header, \.sidebar__head, \.window-controls\) \{\s*opacity: var\(--oct-window-inactive-opacity\);/,
    );
    expect(inactive).not.toMatch(/transition|animation/);
    expect(read("App.tsx")).toContain("root.dataset.octantWindowInactive");
  });

  it("puts a dragged sidebar width on a whole pixel", () => {
    expect(read("shell/ShellFrame.tsx")).toContain("Math.round(props.sidebarWidth)");
    expect(read("shell/ShellFrame.tsx")).toContain("Math.round(props.contextSidebarWidth)");
  });
});
