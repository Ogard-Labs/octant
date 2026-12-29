// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { WorkspaceTab } from "@octant/contracts/shell";
import { decodeAppBackground, DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { resolveAppBackground } from "@octant/domain/theme-policy";
import {
  hexToOklch,
  parseHexColor,
  relativeLuminance,
  type RgbChannels,
} from "@octant/theme/color";
import { paintedRoles, workspaceSurfaces } from "@octant/theme/contrast";
import { DEFAULT_DARK_TOKENS, DEFAULT_LIGHT_TOKENS } from "@octant/theme/tokens";
import { afterAll, describe, expect, it } from "vitest";
import { PEAK_ALPHA } from "./appBackdropAscii";
import {
  clearPaintedWindow,
  coat,
  paintWindow,
  type Coat,
  type WindowState,
} from "./paintedWindow.test-support";
import { readingVeil, USUAL_VEIL } from "./readingVeil";
import { glassCoat, glassGround } from "./ThemeSettingsProvider";

const styles = join(process.cwd(), "src");
const read = (name: string): string => readFileSync(join(styles, name), "utf8");
const flatten = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");

/** The frame while only start screens are open: New thread's panes, or Home with nothing to list. */
const START_SCREEN =
  ".shell-frame:has(main.workspace[data-octant-start-only]:not([hidden]), .home-columns[data-quiet])";

/** Every rule of every stylesheet the renderer ships, as its file, selector and body. */
function everyRule(): ReadonlyArray<{
  readonly file: string;
  readonly selector: string;
  readonly body: string;
}> {
  return readdirSync(styles, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".css"))
    .map((entry) => relative(styles, join(entry.parentPath, entry.name)))
    .flatMap((file) =>
      [...flatten(read(file)).matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(
        ([, selector = "", body = ""]) => ({ file, selector: selector.trim(), body }),
      ),
    );
}

/** `percent` of one colour over another. Unrounded: a whole channel moves a score by 0.06. */
function blend(one: RgbChannels, percent: number, under: RgbChannels): RgbChannels {
  const mix = (top: number, bottom: number) => (top * percent + bottom * (100 - percent)) / 100;
  return { r: mix(one.r, under.r), g: mix(one.g, under.g), b: mix(one.b, under.b) };
}

/** What a coat comes to over a desktop of one grey. */
const over = ({ color, percent }: Coat, desktop: number): RgbChannels =>
  blend(parseHexColor(color), percent, { r: desktop, g: desktop, b: desktop });

/** WCAG contrast. */
function contrast(one: RgbChannels, other: RgbChannels): number {
  const [light = 0, dark = 0] = [one, other].map(relativeLuminance).sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** What a Tint can be: none chosen, under the floor of 45%, at it, between, and near the most. */
const TINTS = [undefined, 8, 45, 60, 75, 89, 90] as const;

const MODES = ["dark", "light"] as const;
const LEVELS = ["subtle", "strong"] as const;
const WINDOW_GLASS = MODES.flatMap((mode) => LEVELS.map((glass) => ({ mode, glass })));
const ASKS = [
  "reduced transparency",
  "the system's reduced transparency",
  "increased contrast",
] as const;

const at = (tint: number | undefined): string =>
  tint === undefined ? "the level's own coat" : `a Tint of ${tint}`;

describe("the painted window", () => {
  afterAll(clearPaintedWindow);

  it.each(WINDOW_GLASS)(
    "paints the sidebar's ground and the page's at one density in two colours in $mode $glass, whatever the Tint",
    ({ mode, glass }) => {
      for (const tint of TINTS) {
        const { sidebar, page, edge } = paintWindow({
          mode,
          glass,
          ...(tint === undefined ? {} : { tint }),
        });
        // One density, worked out from the coat the provider lays: more than
        // the coat, never so much that the window reads nearly opaque.
        const laid = glassCoat(mode, tint)[glass];
        expect(sidebar.percent, at(tint)).toBe(page.percent);
        expect(page.percent, at(tint)).toBe(glassGround(mode, laid, tint !== undefined));
        expect(page.percent, at(tint)).toBeGreaterThanOrEqual(laid);
        expect(page.percent, at(tint)).toBeLessThanOrEqual(
          mode === "dark" ? 90 : tint === undefined ? 92 : 95.5,
        );
        // Two colours, the sidebar's the darker, a step the eye can see.
        expect(hexToOklch(page.color).l - hexToOklch(sidebar.color).l).toBeGreaterThanOrEqual(
          0.026,
        );
        // The step shows whatever the desktop: one colour at two densities
        // measured 1.02:1 over a bright one and nothing over a dark one.
        for (const desktop of [0, 64, 128, 192, 255]) {
          expect(
            contrast(over(page, desktop), over(sidebar, desktop)),
            `${at(tint)} over a grey of ${desktop}`,
          ).toBeGreaterThan(1.03);
        }
        // They meet where the sidebar ends.
        expect(edge).toBe("calc(0px + 240px)");
      }
    },
  );

  // Over the worst bare desktop (white behind a dark theme, black behind a light
  // one), the time on a thread's row is held to 4.5:1 as a title is
  // (DESIGN.md, Translucency).
  it.each(WINDOW_GLASS)(
    "holds every ink on the sidebar and on the page over the worst desktop in $mode $glass, whatever the Tint",
    ({ mode, glass }) => {
      const desktop = mode === "dark" ? 255 : 0;
      for (const tint of TINTS) {
        const window = paintWindow({ mode, glass, ...(tint === undefined ? {} : { tint }) });
        // The two quiet inks are the ones worked out for this density.
        const secondary = window.written(`--octant-text-secondary-glass-${glass}`);
        const muted = window.written(`--octant-text-muted-glass-${glass}`);
        for (const role of ["--octant-text-secondary", "--oct-muted", "--oct-fg-2"]) {
          expect(window.token(role), role).toBe(secondary);
        }
        for (const role of ["--octant-text-muted", "--oct-meta", "--muted-foreground"]) {
          expect(window.token(role), role).toBe(muted);
        }
        for (const [name, ground] of [
          ["sidebar", window.sidebar],
          ["page", window.page],
        ] as const) {
          const score = (role: string) =>
            contrast(parseHexColor(coat(window.token(role) ?? "").color), over(ground, desktop));
          const where = `on the ${name} at ${at(tint)}`;
          // Quiet text reads, and each ink stays a step over the one below.
          const steps = ["muted", "secondary", "primary", "strong"].map((role) =>
            score(`--octant-text-${role}`),
          );
          expect(steps[0], `the quietest text ${where}`).toBeGreaterThanOrEqual(4.5);
          for (const [step, value] of steps.slice(1).entries()) {
            expect(value, `step ${step + 1} ${where}`).toBeGreaterThan(steps[step] ?? 0);
          }
        }
      }
    },
  );

  it("keeps a light page near white and a search field's hint readable over a black desktop, whatever the Tint", () => {
    const lift = flatten(read("styles/shell.css")).match(
      /data-octant-theme-mode="light"\][^{}]*\{ --oct-field-hint: color-mix\(in srgb, var\(--octant-text-muted\) (\d+)%, var\(--octant-text-secondary\)\); \}/,
    );
    const densities: number[] = [];
    for (const tint of TINTS) {
      const window = paintWindow({
        mode: "light",
        glass: "subtle",
        ...(tint === undefined ? {} : { tint }),
      });
      const ink = (role: string) => parseHexColor(coat(window.token(role) ?? "").color);
      const hint = blend(
        ink("--octant-text-muted"),
        Number(lift?.[1]),
        ink("--octant-text-secondary"),
      );
      expect(over(window.page, 0).r, `the page at ${at(tint)}`).toBeGreaterThanOrEqual(227);
      for (const ground of [window.page, window.sidebar]) {
        const field = blend(ink("--octant-text-primary"), 4, over(ground, 0));
        expect(contrast(hint, field), `the hint at ${at(tint)}`).toBeGreaterThanOrEqual(4.5);
      }
      if (tint !== undefined && tint >= 45) densities.push(window.page.percent);
    }
    // Every step of the slider lays more.
    expect(densities).toEqual([...new Set(densities)].sort((a, b) => a - b));
  });

  it.each(MODES)("lifts no ink where the window is closed, in %s", (mode) => {
    for (const asks of ["reduced transparency", "increased contrast"] as const) {
      const window = paintWindow({ mode, glass: "subtle", asks });
      for (const role of ["--octant-text-secondary", "--octant-text-muted"]) {
        expect(window.token(role), `${asks} ${role}`).toBe(window.written(role));
      }
    }
  });

  it.each(MODES)(
    "puts glass on the sidebar alone, as dense as a whole glass window's, beside an opaque page, in %s",
    (mode) => {
      const solid = paintWindow({ mode, glass: "off" });
      const desktop = mode === "dark" ? 255 : 0;
      for (const tint of TINTS) {
        const window = paintWindow({
          mode,
          glass: "sidebar",
          ...(tint === undefined ? {} : { tint }),
        });
        expect(window.page, at(tint)).toEqual(solid.page);
        expect(window.sidebar, at(tint)).toEqual({
          color: solid.sidebar.color,
          percent: glassGround(mode, glassCoat(mode, tint).subtle, tint !== undefined),
        });
        // Text on it holds what it holds on a whole window of glass.
        const score = (role: string) =>
          contrast(
            parseHexColor(coat(window.token(role) ?? "").color),
            over(window.sidebar, desktop),
          );
        expect(score("--octant-text-secondary"), at(tint)).toBeGreaterThanOrEqual(3);
        expect(score("--octant-text-primary"), at(tint)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(MODES.flatMap((mode) => ASKS.map((asks) => ({ mode, asks }))))(
    "gives $asks the opaque pair in $mode, whatever the glass",
    ({ mode, asks }) => {
      const solid = paintWindow({
        mode,
        glass: "off",
        ...(asks === "increased contrast" ? { asks } : {}),
      });
      const pair = {
        sidebar: { color: solid.written("--octant-sidebar"), percent: 100 },
        page: { color: solid.written("--octant-workspace-base"), percent: 100 },
      };
      expect({ sidebar: solid.sidebar, page: solid.page }).toEqual(pair);
      expect(pair.sidebar.color).not.toBe(pair.page.color);
      const line = solid.token("--octant-pane-line");
      const panes = solid.panes();
      for (const glass of ["sidebar", ...LEVELS] as const) {
        const window = paintWindow({ mode, glass, asks });
        expect({ sidebar: window.sidebar, page: window.page }, glass).toEqual(pair);
        // The Glass-off line and panes too, and nothing of a picture under text.
        expect(window.token("--octant-pane-line"), glass).toBe(line);
        expect(window.panes(), glass).toEqual(panes);
        expect(window.token("--octant-sidebar-keep"), glass).toBe("100%");
        expect(window.token("--octant-reading-surface-keep"), glass).toBe("100%");
      }
    },
  );

  it.each(
    MODES.flatMap((mode) =>
      (["off", "sidebar", ...LEVELS] as const).map((glass) => ({ mode, glass })),
    ),
  )(
    "draws the page's ground alone while the sidebar is hidden, in $mode with glass $glass",
    ({ mode, glass }) => {
      const states: ReadonlyArray<Omit<WindowState, "mode" | "glass">> = [
        {},
        ...ASKS.map((asks) => ({ asks })),
      ];
      for (const state of states) {
        const { page } = paintWindow({ mode, glass, ...state });
        for (const sidebar of ["hidden", "hidden, with its rail"] as const) {
          const hidden = paintWindow({ mode, glass, ...state, sidebar });
          const where = `${sidebar}, ${state.asks ?? "nothing asked"}`;
          expect(hidden.sidebar, where).toEqual(page);
          expect(hidden.page, where).toEqual(page);
        }
      }
    },
  );

  it.each(WINDOW_GLASS)(
    "lets no pane lay a coat of its own over the two grounds in $mode $glass",
    ({ mode, glass }) => {
      const clear = ["transparent", "linear-gradient(transparent,transparent)"];
      const window = paintWindow({ mode, glass });
      const panes = window.panes();
      // The panes that paint anything are the ones that take the pane's fill.
      expect([...panes.keys()]).toEqual(
        expect.arrayContaining([".dock-tile", ".bottom-utility-panel", ".navigator-side-panel"]),
      );
      for (const [pane, fill] of panes) expect(clear, pane).toContain(fill);
      // The stage's own fill is a pseudo-element's, so its colour is read here.
      expect(clear).toContain(window.token("--octant-pane-fill"));
      expect(flatten(read("styles/shell.css"))).toMatch(
        /\.shell-frame > \.workspace-layer::before \{[^}]*background: var\(--octant-pane-fill\);/,
      );
      // Over a picture a tool's pane is solid, in the page's colour on glass.
      const over = paintWindow({ mode, glass, picture: true }).panes();
      const solid = `linear-gradient(${window.page.color},${window.page.color})`;
      expect(over.get(".dock-tile")).toBe(solid);
      expect(over.get(".bottom-utility-panel")).toBe(solid);
    },
  );

  it.each(MODES)(
    "draws every pane in the page's own colour with the window opaque, in %s",
    (mode) => {
      const window = paintWindow({ mode, glass: "off" });
      const { color } = window.page;
      const own = [color, "transparent", `linear-gradient(${color},${color})`];
      const panes = window.panes();
      expect(panes.size).toBeGreaterThan(0);
      for (const [pane, fill] of panes) expect(own, pane).toContain(fill);
      expect(own).toContain(window.token("--octant-pane-fill"));
    },
  );

  it.each(WINDOW_GLASS)(
    "paints a narrow window in the page's ground alone, once, in $mode $glass",
    ({ mode, glass }) => {
      const { page } = paintWindow({ mode, glass });
      const narrow = paintWindow({ mode, glass, width: 600 });
      // The sidebar is a drawer there: no ground of its own beside the page.
      expect(narrow.edge).toBe("0px");
      expect(narrow.page).toEqual(page);
      // The toolbar row and the stage stay clear over it: a second coat there
      // made a thinly tinted window nearly opaque.
      expect(narrow.panes().get(".window-chrome")).toBe("transparent");
      expect(narrow.panes().get(".workspace-layer")).toBe("transparent");
      const solid = paintWindow({ mode, glass: "off", width: 600 });
      expect(solid.panes().get(".window-chrome")).toBe(solid.page.color);
      expect(solid.panes().get(".workspace-layer")).toBe(solid.page.color);
    },
  );

  it("paints the dark defaults before a theme has been read", () => {
    for (const glass of ["off", "sidebar", ...LEVELS] as const) {
      const themed = paintWindow({ mode: "dark", glass });
      const before = paintWindow({ mode: "dark", glass, unthemed: true });
      expect({ sidebar: before.sidebar, page: before.page }, glass).toEqual({
        sidebar: themed.sidebar,
        page: themed.page,
      });
    }
  });

  it("reads the two grounds in one background, the window's, and nowhere else", () => {
    const rules = everyRule();
    const painters = rules.filter(({ body }) =>
      /(?:^|[; ])background(?:-[a-z]+)?: [^;]*var\(--octant-(?:window-surface|stage-ground)\b/.test(
        body,
      ),
    );
    expect(painters.map(({ file, selector }) => `${file} ${selector}`)).toEqual([
      "styles/shell.css .shell.shell-frame",
    ]);
    // What the provider writes for them is read by the two levels alone.
    const readers = rules.filter(({ body }) =>
      /var\( ?--octant-(?:sidebar|workspace)-ground-/.test(body),
    );
    expect(readers.map(({ file, selector }) => `${file} ${selector}`)).toEqual([
      "styles/shell.css .shell.shell--material-translucent",
      'styles/shell.css .shell.shell--material-translucent[data-octant-sidebar-vibrancy="strong"]',
    ]);
  });
});

describe("window glass", () => {
  afterAll(clearPaintedWindow);

  it("draws the pane line at one strength over whatever the glass shows, and no veil under the stage", () => {
    const shell = flatten(read("styles/shell.css"));
    const rule = /\.shell\.shell--material-translucent \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(rule).toContain("--octant-panel-surface: transparent;");
    // The line on glass is 12% of the ink over the ground.
    expect(rule).toContain("--octant-pane-line-ink: 12%;");
    expect(rule).toContain("--octant-pane-line-under: transparent;");
    // The two grounds are the shell's own background. The rail, the list and
    // the stage take no layer of their own over it, and the sheet that once
    // stood on the ground is gone from every stylesheet.
    expect(shell).not.toContain(".sidebar::before");
    expect(shell).not.toMatch(/sheet-shape|notch-line/);
    for (const { file, selector, body } of everyRule()) {
      expect(body, `${file} ${selector}`).not.toMatch(
        /--octant-(?:sheet-(?:veil|page|left|right)|panel-gap|stage-gap|stage-surface|bar-keep|rail-ground|depth-sheet|workspace-sheet-veil)/,
      );
    }
    // A pane's bar is the pane's own colour, never a mix with the sidebar's,
    // and dense under any ground: the pane's text scrolls under it.
    expect(shell).toContain(
      "--octant-sidebar-fill: color-mix( in srgb, var(--octant-panel-opaque) max(90%, var(--octant-sidebar-keep)), transparent );",
    );
  });

  it("keeps half a coat under a start screen's picture, and gives a page no thinner veil of its own", () => {
    const shell = flatten(read("styles/shell.css"));
    // A start screen's stage lays half of this over its picture (surface.css):
    // half of the denser ground would draw every picture fainter.
    const coats = [
      ...shell.matchAll(/--octant-veil-surface: var\((--octant-workspace-translucent[^)]*)\);/g),
    ].map((match) => match[1]);
    expect(coats).toEqual([
      "--octant-workspace-translucent",
      "--octant-workspace-translucent-subtle",
      "--octant-workspace-translucent-strong",
    ]);
    // A page's veil was made of the window's ground, which is see-through: the
    // picture behind it had to step down to an eighth to be read over.
    expect(shell).not.toContain("--octant-veil-surface: var(--octant-stage-ground);");
    expect(shell).not.toContain("--octant-veil-surface: var(--octant-window-surface);");
  });

  it("draws Home's sections flat on the page, and every in-page card with the shared depth and no frost", () => {
    const shell = read("styles/shell.css").replace(/\s+/g, " ");
    const surface = read("styles/surface.css").replace(/\s+/g, " ");
    const root = read("styles.css");
    const sections = read("home/sections/home-sections.css");
    // A section is a heading over divided rows. Only a request, which asks, is
    // drawn as a card there, and that card has an edge and no shadow.
    for (const css of [shell, surface, root, sections]) {
      expect(css).not.toContain("--octant-frost");
      expect(css).not.toMatch(/\.home-section[^{]*\{[^}]*(?:backdrop-filter|box-shadow)/);
    }
    expect(read("home/sections/HomeSection.tsx")).not.toContain("octant-card");
    // The one in-page card has a hairline edge that takes no room, and draws
    // no frost of its own.
    const card = read("styles/components.css")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    expect(card).toMatch(
      /\.octant-card \{[^}]*outline: 1px solid var\(--oct-hairline\); outline-offset: -1px;/,
    );
    expect(card).not.toMatch(/\.octant-card[^{]*\{[^}]*backdrop-filter/);
    expect(card).toMatch(/\.octant-card \{[^}]*box-shadow: var\(--octant-depth-shadow\)/);
    // No part of Home takes the glass card in the markup.
    for (const component of [
      "sections/HomeSectionsView.tsx",
      "sections/HomeSection.tsx",
      "HomePage.tsx",
      "CodeHomeActivity.tsx",
    ]) {
      expect(read(`home/${component}`)).not.toContain('variant="glass"');
    }
  });

  it("keeps the rail and the list on the sidebar's opaque colour, and the thread, inspector and tool tiles on the page's", () => {
    const shell = flatten(read("styles/shell.css"));
    const base = /\.shell \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(base).toContain("--octant-ground-opaque: var(--octant-sidebar);");
    expect(base).toContain("--octant-panel-opaque: var(--octant-workspace-base);");
    expect(base).toContain("--octant-window-surface: var(--octant-ground-opaque);");
    for (const surface of ["stage-ground", "stage-page", "panel-surface"]) {
      expect(base).toContain(`--octant-${surface}: var(--octant-panel-opaque);`);
    }
    // First paint, before the provider writes the theme's own.
    const root = read("styles.css");
    for (const [page, sidebar] of [
      ["#141519", "#0e0f12"],
      ["#ffffff", "#f0f1f4"],
    ]) {
      expect(root).toContain(`--octant-workspace-base: ${page};`);
      expect(root).toContain(`--octant-sidebar: ${sidebar};`);
    }
    expect(shell).not.toContain("--oct-workspace-tint");
    expect(read("styles/octant.css")).toMatch(
      /--oct-composer-tint:[^;]*var\(--octant-workspace-base\)/,
    );
    expect(read("styles/dock.css")).toContain(
      "--workspace-tool-surface: var(--octant-workspace-base);",
    );
  });

  it("gives reduced transparency and increased contrast the Glass-off grounds, panes and line", () => {
    const shell = read("styles/shell.css");
    const fallbacks = [
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.shell, \.shell\[data-octant-sidebar-vibrancy\]\) \{([^}]*)\}/.exec(
        shell,
      )?.[1] ?? "",
      /@media \(prefers-reduced-transparency: reduce\) \{\s*:is\(\s*\.shell,\s*[^)]*\) \{([^}]*)\}/.exec(
        shell,
      )?.[1] ?? "",
    ];
    // Whatever a Glass level sets on the shell, both take back. Not the inks of
    // a thin level, which are roles and not surfaces.
    const kept = [
      "--octant-text-secondary",
      "--octant-text-muted",
      "--oct-fg-2",
      "--oct-muted",
      "--oct-meta",
    ];
    const glass = [
      ...flatten(shell).matchAll(
        /\.shell\.shell--material-translucent(?:\[data-octant-sidebar-vibrancy="\w+"\])? \{([^}]*)\}/g,
      ),
    ]
      .flatMap(([, body = ""]) => [...body.matchAll(/(--[\w-]+): /g)].map((match) => match[1]))
      .filter((property) => property !== undefined && !kept.includes(property));
    expect(glass).toContain("--octant-window-surface");
    for (const rule of fallbacks) {
      for (const property of glass) expect(rule).toContain(`${property}: `);
      expect(rule).toContain("--octant-window-surface: var(--octant-ground-opaque);");
      expect(rule).toContain("--octant-panel-opaque: var(--octant-workspace-base);");
      expect(rule).toContain("--octant-stage-ground: var(--octant-panel-opaque);");
      expect(rule).toContain("--octant-panel-surface: var(--octant-panel-opaque);");
      // Clearing these drops the glass line, so the line is the Glass-off share
      // mixed into the page's colour, and a pane's veil is the page rather than
      // the coat, which would let a picture through.
      for (const token of ["pane-line-ink", "pane-line-under", "veil-surface"]) {
        expect(rule).toContain(`--octant-${token}: initial;`);
      }
    }
    // The sidebar's ground is declared for every material, so it carries into
    // both fallbacks, and increased contrast keeps its strong line. Neither
    // gives the sidebar a fill.
    expect(shell).not.toMatch(/shell--material-opaque[^{]*\{[^}]*--octant-ground-opaque/);
    expect(shell).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.shell\.shell-frame \{\s*--octant-pane-line: var\(--octant-border-strong\);/,
    );
  });

  it("lifts the quiet inks under Glass in the sidebar alone too, and rests an idle title in the secondary ink on every window", () => {
    const shell = flatten(read("styles/shell.css"));
    // Glass on the sidebar only lifts nothing on the opaque page beside it.
    expect(shell).toMatch(
      /\.shell\.shell--sidebar-translucent:not\(\.shell--sidebar-collapsed\) :is\(\.sidebar-rail, \.sidebar\) \{[^}]*--octant-text-muted: var\(--octant-text-muted-glass-subtle\);/,
    );
    // One rule for a title at rest, whatever is behind the window: the list
    // read as one block of bright text while Glass lifted it a step more
    // (review, 2026-12-28).
    expect(shell).not.toMatch(
      /host-vibrancy="active"\][^{]*\.sidebar-navigation__thread-title\s*\{/,
    );
    expect(shell).toMatch(
      /\.sidebar-navigation__thread\[data-idle="true"\] \.sidebar-navigation__thread-title \{ color: var\(--oct-muted\); \}/,
    );
  });

  it("keeps the ask cards' meta on the reading ink in dark while the other floats step down to secondary", () => {
    const styles = read("styles.css");
    const dark =
      /--octant-float-meta: var\(--octant-text-secondary\);\s*--octant-ask-meta: var\(--octant-text-primary\);/;
    expect(styles).toMatch(dark);
    expect(styles).toMatch(/--octant-ask-meta: var\(--octant-text-muted\);/);
    const components = read("styles/components.css");
    expect(components).toMatch(
      /\.ask-card:not\(\.canvas-choice \*\)\s*\{[^}]*--octant-float-meta: var\(--octant-ask-meta\);/,
    );
  });

  it("lights no surface's top edge under Glass: the activity overlay draws no lit line, as a menu draws none", () => {
    const css = read("styles.css");
    // The menus lost their lit edge on 2026-12-09, and no slot for that line is
    // left to light.
    expect(css).not.toContain("--octant-float-rim");
    for (const pop of css.matchAll(/--octant-shadow-pop:\s*([^;]*);/g)) {
      expect(pop[1]).not.toContain("inset");
    }
    // The picture-in-picture draws no highlight in any mode, and no Glass rule
    // gives it one.
    const components = read("styles/components.css");
    const pip =
      /\n\.thread-activity-pip__card,\s*\.thread-activity-pip__collapsed-controls\s*\{([^}]*)\}/.exec(
        components,
      )?.[1] ?? "";
    expect(pip).toContain("box-shadow: var(--octant-shadow-pop);");
    expect(pip).not.toMatch(/glass-highlight|glass-border|inset/);
    expect(components).not.toMatch(
      /html\[data-octant-host-vibrancy="active"\][^{]*thread-activity-pip__card[^{]*\{/,
    );
  });

  it("lets nothing show through a float in the desktop app, Thread info included, whether Glass is on or off", () => {
    // The packaged window draws no backdrop filter, so a float a few percent
    // clear shows the conversation's words through its own. A list of the
    // surfaces to fill once left Thread info out; the fill they all share is
    // solid instead. Keyed on the desktop window's mark, not the titlebar
    // inset's, which drops in macOS full screen.
    const css = flatten(read("styles.css"));
    const desktop =
      'html:is([data-octant-desktop-window="true"], [data-octant-host-vibrancy="active"])';
    const rule = css.split(`${desktop} {`)[1]?.split("}")[0] ?? "";
    expect(rule).toContain("--octant-float-glass: var(--octant-float);");
    expect(rule).toContain("--octant-float-blur: none;");
    // Nothing later in the file gives a mode its frost back.
    expect(css.lastIndexOf("--octant-float-glass:")).toBe(
      css.indexOf("--octant-float-glass:", css.indexOf(`${desktop} {`)),
    );
    const floats = everyRule().filter(({ body }) =>
      body.includes("background: var(--octant-float-glass);"),
    );
    const shared = floats.find(({ file }) => file === "styles/components.css")?.selector ?? "";
    for (const surface of [
      ".thread-info__panel",
      '[data-slot="dropdown-menu-content"]',
      '[data-slot="popover-content"]',
      ".guided-tour__card",
      ".palette",
      ".toast",
    ]) {
      expect(shared, surface).toContain(surface);
    }
    expect(shared).not.toContain(".folderless-composer__shell");
  });

  it("paints the page under the whole desktop window while Glass is off, full screen included", () => {
    // macOS full screen drops the titlebar inset's mark; a page keyed on it
    // left the transparent window unpainted wherever the shell did not reach.
    const css = read("styles.css");
    const clear =
      /html\[data-octant-desktop-window="true"\],\s*html\[data-octant-desktop-window="true"\] body \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(clear).toContain("background: transparent;");
    expect(clear).toContain("overscroll-behavior: none;");
    const page =
      /html\[data-octant-desktop-window="true"\]:not\(\[data-octant-host-vibrancy="active"\]\) body \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(page).toContain("background: var(--octant-app-background);");
    expect(css).not.toMatch(/html\[data-octant-native-host="true"\][^{]*body \{/);
  });

  it("frosts the prompt over the thread and desktop picture while keeping user bubbles dense", () => {
    const css = read("styles/octant.css");
    // One bubble over a picture in every window, a browser's included. It is
    // dense and asks for no blur, which the desktop window could not draw.
    const bubble =
      /@media \(prefers-reduced-transparency: no-preference\) \{ html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\) \.shell--app-backdrop \.turn-user \.bubble \{([^}]*)\}/.exec(
        flatten(css),
      )?.[1] ?? "";
    const dense =
      /^ background: color-mix\(in srgb, var\(--turn-bubble\) (\d+)%, transparent\); $/.exec(
        bubble,
      );
    expect(Number(dense?.[1])).toBeGreaterThanOrEqual(84);
    for (const rule of flatten(css).matchAll(/[^{}]*\.turn-user \.bubble[^{}]*\{([^}]*)\}/g)) {
      expect(rule[1], rule[0]).not.toMatch(/backdrop-filter|--oct-glass-(?:floor|thick)/);
    }
    // The words in it hold 4.5:1 over the worst picture, with nothing between.
    const muted =
      /--turn-bubble: color-mix\(in srgb, var\(--octant-surface-muted\) (\d+)%, var\(--octant-workspace\)\);/.exec(
        read("styles/components.css"),
      )?.[1];
    for (const { mode, glass } of [
      ...MODES.map((mode) => ({ mode, glass: "off" as const })),
      ...WINDOW_GLASS,
    ]) {
      const window = paintWindow({ mode, glass, picture: true });
      const color = (role: string) => parseHexColor(coat(window.token(role) ?? "").color);
      const tinted = blend(
        color("--octant-surface-muted"),
        Number(muted),
        color("--octant-workspace"),
      );
      const picture = mode === "dark" ? 255 : 0;
      const fill = blend(tinted, Number(dense?.[1]), { r: picture, g: picture, b: picture });
      expect(
        contrast(color("--octant-text-primary"), fill),
        `${mode} with glass ${glass}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    const glassPrompt =
      /@media \(prefers-reduced-transparency: no-preference\) and \(forced-colors: none\) \{\s*html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*\.thread-composer__surface \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(glassPrompt).toMatch(
      /background-color: color-mix\(in srgb, var\(--oct-composer-tint\) \d+%, transparent\);/,
    );
    expect(glassPrompt).toContain("backdrop-filter: blur(");
    expect(css).not.toMatch(
      /\.shell--(?:app-backdrop|material-translucent)[^{]*\.thread-composer__surface[^{]*\{[^}]*backdrop-filter: none/,
    );
    // A glass card and Zen's panes are dense too, except on a Zen ground the
    // pane draws behind itself: a picture it blurs, or a colour that is
    // already smooth.
    const glass =
      /html\[data-octant-desktop-window="true"\]\s*:is\(\.zen-el, \.zen-bar, \.zen-pill, \[data-slot="card"\]\[data-variant="glass"\]\):not\(\s*\.zen-surface:is\(\[data-glass-ground="picture"\], \[data-glass-ground="smooth"\]\) \*\s*\)\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(glass).toContain("color-mix(in srgb, var(--octant-float) 96%, transparent)");
    expect(glass).toContain("backdrop-filter: none;");
    const frost = read("styles/zen.css").replace(/\s+/g, " ");
    expect(frost).toMatch(
      /html\[data-octant-desktop-window="true"\]:where\( :not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\) \) \.zen-surface:is\(\[data-glass-ground="picture"\], \[data-glass-ground="smooth"\]\) :is\( \.zen-el,[^{]*\{[^}]*var\(--zen-frost-image\);[^}]*backdrop-filter: none;/,
    );
    expect(read("styles/octant-bridge.css")).toMatch(
      /--octant-control: color-mix\(in srgb, var\(--oct-wash-ink\) 7%, transparent\);/,
    );
  });

  it("keeps what stands over the composer opaque everywhere: a decision, and the one-line pill in its fill", () => {
    const css = read("styles/components.css").replace(/\s+/g, " ");
    const pill = /\n\.thread-pill \{([^}]*)\}/.exec(read("styles/octant.css"))?.[1] ?? "";
    expect(pill).toContain("background: var(--octant-decision-surface);");
    expect(pill).not.toMatch(/backdrop-filter|float-glass|transparent/);
    for (const sheet of [css, read("styles/shell.css"), read("styles.css")]) {
      expect(sheet).not.toMatch(/\.thread-pill|\.composer-notice\b|\.thread-column > \.callout/);
    }
    // The permission card keeps its own opaque surface over every ground.
    const card = /\*\/ \.ask-card:not\(\.canvas-choice \*\) \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(card).toContain("background: var(--octant-decision-surface);");
    expect(card).toContain("box-shadow: var(--octant-shadow-card-float);");
    expect(css).not.toMatch(
      /\.shell--material-translucent:not\(\.shell--app-backdrop\) :is\([^)]*\.ask-card/,
    );
  });

  it("draws a card over the ground at least 92% opaque under Glass in the desktop app", () => {
    const shell = read("styles/shell.css");
    const rule =
      /html\[data-octant-desktop-window="true"\]:not\([\s\S]*?\)\s*\.shell\.shell--app-backdrop\.shell--material-translucent \{([^}]*)\}/.exec(
        shell,
      )?.[1] ?? "";
    const alpha = /\)\s+(\d+)%,\s*transparent\s*\)/.exec(rule)?.[1];
    expect(Number(alpha)).toBeGreaterThanOrEqual(92);
  });

  it("dims and softens the window behind Settings in every window and behind a dialog in the desktop app, and draws the sheet and a dialog over it solid", () => {
    const css = read("styles/components.css");
    // One rule softens the window for both: Settings in every window that
    // shows it as a sheet (the Mac window's mark is absent in full screen, on
    // Windows and Linux and in a browser), a dialog where the mark is set.
    const softened = String.raw`html:not\(([^)]*)\):is\(\s*\[data-octant-sheet-open="true"\],\s*\[data-octant-native-host="true"\]\[data-octant-dialog-open="true"\]\s*\)\s*\.shell-frame\s*:is\(([^)]*)\)\s*\{([^}]*)\}`;
    const modalFade = new RegExp(String.raw`\n${softened}`).exec(css);
    // The content layers blur past reading; the ground and frame stay.
    for (const layer of [
      ".window-controls",
      ".sidebar-rail",
      ".sidebar",
      ".window-chrome",
      ".workspace-layer",
      // What Navigator's own sheet holds: left out, its conversation stood sharp
      // behind the modal beside a softened thread.
      ".navigator-panel",
    ]) {
      expect(modalFade?.[2]).toContain(layer);
    }
    // The sheets' own fills and outlines are not: blurred with what it holds,
    // Navigator's outline was gone beside the stage's crisp one.
    expect(modalFade?.[2]).not.toContain(".navigator-side-panel");
    expect(Number(/blur\((\d+)px\)/.exec(modalFade?.[3] ?? "")?.[1])).toBeGreaterThanOrEqual(4);
    // Barely dimmed as well as blurred: the scrim is a separate layer.
    expect(modalFade?.[3]).toContain("opacity: 0.92;");
    expect(modalFade?.[3]).not.toMatch(/visibility|display|pointer-events/);
    // The app's reduced transparency and increased contrast draw no blur, and
    // neither does the system's reduced transparency, which sets no mark.
    expect(modalFade?.[1]).toContain('[data-octant-reduced-transparency="true"]');
    expect(modalFade?.[1]).toContain('[data-octant-increased-contrast="true"]');
    const systemReduced =
      new RegExp(String.raw`@media \(prefers-reduced-transparency: reduce\) \{\s*${softened}`).exec(
        css,
      )?.[3] ?? "";
    expect(systemReduced).toContain("filter: none;");
    expect(systemReduced).toContain("opacity: 1;");
    // The window is softened the same whichever Settings page is open: the
    // rule and its system override name the open sheet, and neither names a
    // page or a mark on the sheet. The one other rule that names it draws a
    // dialog over it solid (below).
    expect(css.match(/\[data-octant-sheet-open="true"\]/g) ?? []).toHaveLength(3);
    // The sheet is not one of the layers blurred behind a dialog, so a dialog
    // opened over it cannot be the thinned fill: Settings' rows read through
    // every line of the thread rows editor at 66%.
    const overSheet =
      /\[data-octant-sheet-open="true"\]:not\([^)]*\)\s*\.octant-dialog__popup\.octant-dialog__popup \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(overSheet).toContain("background: var(--octant-float);");
    expect(overSheet).toContain("backdrop-filter: none;");
    // The scrim behind Settings is the sheet's own, the one a browser draws:
    // the desktop app no longer thins it to a shade too faint to set Settings
    // apart from the thread behind it.
    expect(css).not.toMatch(/\.octant-sheet__backdrop\s*\{[^}]*background/);
    const dock = read("styles/dock.css");
    expect(/\n\.octant-sheet__backdrop \{([^}]*)\}/.exec(dock)?.[1]).toContain(
      "background: color-mix(in srgb, var(--octant-scrim) 34%, transparent);",
    );
    expect(
      /:root\[data-octant-theme-mode="light"\] \.octant-sheet__backdrop \{([^}]*)\}/.exec(
        dock,
      )?.[1],
    ).toContain("background: color-mix(in srgb, var(--octant-scrim) 20%, transparent);");
    // The sheet itself is solid: under Glass the apps behind the window show
    // through, and no blur in the page reaches them.
    const sheet = /\.octant-sheet__popup\.octant-sheet__popup \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(sheet).toContain("background: var(--octant-float);");
    expect(sheet).toContain("backdrop-filter: none;");
    // The rule that thins a modal where a ground is drawn names the sheet too
    // and carries a `:has()` more: the solid rule repeats that form, or the
    // sheet is 96% over a ground and the page's text reads through it.
    expect(css).toMatch(
      /\[data-octant-app-backdrop="true"\]:not\([^)]*\)\s*\.octant-sheet__popup\.octant-sheet__popup \{/,
    );
  });

  it("dims the page by 18% behind a dialog in light, and leaves dark and Zen's dimmer alone", () => {
    const bridge = read("styles/octant-bridge.css");
    const scrims = [...bridge.matchAll(/--oct-scrim:([^;]*);/g)].map((match) =>
      (match[1] ?? "").replace(/\s+/g, " ").trim(),
    );
    expect(scrims).toHaveLength(2);
    expect(scrims[0]).toMatch(/var\(--octant-scrim\) 62%, transparent/);
    expect(scrims[1]).toMatch(/var\(--oct-wash-ink\)\) 18%, transparent/);
    // The dimmer over a person's own Zen picture is their setting, not a
    // dialog's wash: it keeps its strength in a light window.
    const zen = read("styles/zen.css");
    expect(/\n\.zen-surface__overlay \{([^}]*)\}/.exec(zen)?.[1]).toContain("var(--zen-dim)");
    expect(/\[data-octant-theme-mode="light"\] \.zen-surface \{([^}]*)\}/.exec(zen)?.[1]).toMatch(
      /--zen-dim:[^;]*34%/,
    );
  });

  it("keeps the ground under every content layer, the sheet and its scrim, and out of a modal's text", () => {
    const surface = read("styles/surface.css");
    const shell = read("styles/shell.css");
    const components = read("styles/components.css");
    const dock = read("styles/dock.css");
    // The ground is a negative level inside a frame that holds its own
    // stacking context, so it can lie neither over a pane nor behind the frame.
    expect(/\.app-backdrop\[data-placement="welcome"\]\s*\{[^}]*z-index:\s*-1;/.test(surface)).toBe(
      true,
    );
    expect(/\.shell\.shell-frame\s*\{[^}]*isolation:\s*isolate;/.test(shell)).toBe(true);
    // The sheet and its scrim live outside the frame at a floating level.
    for (const layer of ["octant-sheet__backdrop", "octant-sheet__viewport"]) {
      const rule = new RegExp(`\\.${layer}\\s*\\{([^}]*)\\}`).exec(dock)?.[1] ?? "";
      expect(rule, layer).toContain("position: fixed;");
      expect(rule, layer).toContain("z-index: var(--oct-z-floating);");
    }
    // Where a ground is drawn a modal is the dense float, so the ground does not
    // run across its rows and swatches; the glass coat alone keeps the lighter fill.
    const dense =
      /\[data-octant-app-backdrop="true"\]:not\([^)]*\)\s*:is\(\.octant-sheet__popup, \.octant-dialog__popup\)\s*\{([^}]*)\}/.exec(
        components,
      )?.[1] ?? "";
    expect(dense).toContain("color-mix(in srgb, var(--octant-float) 96%, transparent)");
  });

  it("puts no blur under the translucent shell", () => {
    for (const name of ["styles/octant.css", "styles/settings.css"]) {
      const css = read(name);
      const rules = css.match(/[^{}]*\.shell--material-translucent[^{}]*\{[^}]*\}/g) ?? [];
      for (const rule of rules) {
        // The opaque-window branch keeps its blur by naming the glass out.
        if (rule.includes(":not(.shell--material-translucent)")) continue;
        const filter = /backdrop-filter:\s*([^;]+);/.exec(rule)?.[1];
        if (filter !== undefined) expect(filter.trim(), rule).toBe("none");
      }
    }
  });

  it("resolves every surface opaque under reduced transparency and increased contrast", () => {
    const shell = read("styles/shell.css");
    expect(shell).toMatch(
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.shell, \.shell\[data-octant-sidebar-vibrancy\]\) \{[^}]*--octant-panel-surface: var\(--octant-panel-opaque\);/,
    );
    // Sidebar-only transparency tints only the ground behind the rail and the
    // list and leaves the page's opaque.
    const sidebarOnly = /\.shell\.shell--sidebar-translucent \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(sidebarOnly).toContain("--octant-window-surface: var(");
    expect(sidebarOnly).toContain("--octant-sidebar-translucent");
    expect(sidebarOnly).not.toMatch(/--octant-(?:panel-surface|stage-ground)/);
    expect(shell).toMatch(
      /@media \(prefers-reduced-transparency: reduce\) \{\s*:is\([\s\S]*?\.shell\.shell--sidebar-translucent[\s\S]*?\) \{[^}]*--octant-window-surface: var\(--octant-ground-opaque\);/,
    );
    expect(read("styles/octant-bridge.css")).toContain(
      'html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"])',
    );
  });

  it("keeps the ground subtle behind threads and sidebar text, and opaque under reduced transparency and increased contrast", () => {
    const shell = read("styles/shell.css");
    // A thread pane keeps one uniform veil so the background shows smoothly
    // with no center-column seam. The ground says how thick (readingVeil.ts),
    // and until it has it is the veil of a picture that is strong all over.
    expect(shell).toContain(
      `  --octant-reading-surface-keep: var(--octant-ground-veil, ${String(USUAL_VEIL)}%);`,
    );
    // The sidebar follows it and stays denser for crisp row text: 90% where a
    // page keeps 82%.
    const [, part, whole] =
      /--octant-sidebar-keep: calc\(100% - \(100% - var\(--octant-reading-surface-keep\)\) \* (\d+) \/ (\d+)\);/.exec(
        shell,
      ) ?? [];
    expect(100 - ((100 - USUAL_VEIL) * Number(part)) / Number(whole)).toBeCloseTo(90);
    expect(read("styles/surface.css")).toMatch(
      /--octant-thread-veil: color-mix\(\s*in srgb,\s*var\(--octant-veil-surface, var\(--octant-stage-page\)\)\s*var\(--octant-reading-surface-keep, 82%\),\s*transparent\s*\);/,
    );
    expect(shell).toMatch(
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.shell, \.shell\[data-octant-sidebar-vibrancy\]\) \{[^}]*--octant-reading-surface-keep: 100%;/,
    );
    // The list has no fill of its own, so where a picture runs under it the
    // sidebar's colour lies over the picture everywhere outside the stage.
    expect(flatten(read("styles/surface.css"))).toContain(
      "box-shadow: 0 0 0 100vmax color-mix(in srgb, var(--octant-ground-opaque) var(--octant-sidebar-keep), transparent);",
    );
    expect(shell).toMatch(
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.shell, \.shell\[data-octant-sidebar-vibrancy\]\) \{[^}]*--octant-sidebar-keep: 100%;/,
    );
    expect(shell).toMatch(
      /@media \(prefers-reduced-transparency: reduce\) \{\s*:is\(\s*\.shell,\s*[^)]*\) \{[^}]*--octant-sidebar-keep: 100%;/,
    );
  });

  it("keeps a tool's pane solid wherever a ground is on, and clears only the stage", () => {
    const surface = read("styles/surface.css");
    // The stage's own fill is the one thing a start screen clears.
    expect(flatten(surface)).toContain(
      `${START_SCREEN} > .workspace-layer::before { background: transparent;`,
    );
    // The dock and the bottom panel carry an opaque pane colour of their own,
    // beside a start screen and under a ground that runs behind everything.
    const solid = flatten(surface)
      .split(
        `.shell--app-backdrop.shell-frame :is(.right-utility-dock, .bottom-utility-panel), ${START_SCREEN} :is(.right-utility-dock, .bottom-utility-panel) {`,
      )[1]
      ?.split("}")[0];
    expect(solid).toBeDefined();
    expect(solid).toContain("--octant-panel-surface: var(--octant-panel-opaque);");
    expect(solid).toMatch(
      /--octant-pane-fill: linear-gradient\(var\(--octant-panel-surface\), var\(--octant-panel-surface\)\);/,
    );
    // No see-through fill and no blur stands in for it.
    expect(solid).not.toMatch(/transparent|backdrop-filter/);
    expect(surface).not.toMatch(/--octant-start-pane-(fill|veil)/);
    const dock = read("styles/dock.css");
    expect(dock).toMatch(/\.dock-tile \{[^}]*background: var\(--octant-pane-fill\);/);
    expect(read("styles/shell.css")).toMatch(
      /\.bottom-utility-panel \{[^}]*background: var\(--octant-pane-fill\);/,
    );
  });

  it("lays one solid fill under a lone tool beside a start screen", () => {
    const rule = flatten(read("styles/surface.css"))
      .split(`${START_SCREEN} .right-utility-dock::before {`)[1]
      ?.split("}")[0];
    expect(rule).toBeDefined();
    expect(rule).toMatch(/background: var\(--octant-pane-fill\);/);
    expect(rule).not.toMatch(/backdrop-filter/);
  });

  it("gives a ground that is scoped to the stage the stage's own box, edge to edge, with no corner", () => {
    const surface = flatten(read("styles/surface.css"));
    const shape =
      /@media \(min-width: 681px\) \{ \.shell-frame > \.app-backdrop:is\(\[data-placement="welcome"\], \[data-placement="shell"\]\) \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    // From the window's top to its foot, between the sidebar's edge and
    // Navigator's pane or the window's.
    expect(shape).toContain("inset: 0 var(--octant-stage-right) 0 var(--octant-stage-left);");
    expect(shape).not.toMatch(/border-radius|mask|box-shadow|outline/);
    // It lies on the page's own colour, so the page keeps its step off the
    // sidebar where the picture is dark or has faded out. Under Glass it lays
    // none.
    const welcome =
      /\.app-backdrop\[data-placement="welcome"\] \{([^}]*)\}/.exec(surface)?.[1] ?? "";
    expect(welcome).toContain("--oct-ground-page: var(--octant-stage-page);");
    expect(shape).not.toContain("--oct-ground-page:");
    expect(surface).toMatch(
      /\.shell--material-translucent\.shell-frame > \.app-backdrop:is\([^)]*\) \{ --oct-ground-page: transparent; \}/,
    );
    // The headers and the window's controls stand on the stage's top row, so
    // the picture comes in from the list's whisper at the window's top edge to a
    // fifth under the row, with no flat strip that would draw the row as a band.
    const head = /--oct-ground-head: linear-gradient\(([\s\S]*?)\);/.exec(shape)?.[1] ?? "";
    expect(head).toContain(
      "to bottom, color-mix( in srgb, currentColor min(10%, calc(100% - var(--octant-sidebar-keep))), transparent ), color-mix(in srgb, currentColor 20%, transparent) var(--oct-pane-header-h),",
    );
    expect(head).toMatch(/currentColor calc\(var\(--oct-pane-header-h\) \* 3\)\s*$/);
    for (const placement of ["welcome", "shell"]) {
      expect(surface).toMatch(
        new RegExp(
          `\\.app-backdrop\\[data-placement="${placement}"\\] > \\* \\{[^}]*mask-image:[^;]*var\\(--oct-ground-head`,
        ),
      );
    }
  });

  it("runs a ground that goes under an open sidebar from the window's own edges, unframed, with the stage cut out of what quiets it", () => {
    const guarded =
      /@media \(min-width: 681px\) and \(prefers-reduced-transparency: no-preference\) \{(.*?\} )\} /.exec(
        flatten(read("styles/surface.css")),
      )?.[1] ?? "";
    // Every rule of the variant is off where less transparency or more contrast
    // was asked for, in Settings or by the system. The guard weighs nothing.
    const guard =
      ':where( html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"]) ) ';
    const surface = guarded.replaceAll(guard, "");
    for (const rule of guarded.split("} ").filter((part) => part.includes("{"))) {
      expect(rule.slice(0, rule.indexOf("{")).split(guard).length, rule).toBeGreaterThan(1);
    }
    const under =
      /\.shell-frame:not\(\.shell--sidebar-collapsed, \.shell--material-translucent\) > \.app-backdrop\[data-placement="welcome"\], \.shell--app-backdrop-sidebar\.shell-frame:not\( \.shell--material-translucent, \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\] \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(under).toContain("inset: 0;");
    expect(under).toContain("--oct-ground-under: var(--octant-stage-left);");
    // Square like the stage: a corner anywhere would show the picture past it.
    expect(surface).not.toContain("border-radius");
    // The hole is the stage's box, so the wash stops on the window's one line
    // and no edge shows beside the rail.
    const hole =
      /\.shell--app-backdrop-sidebar\.shell-frame:not\( \.shell--material-translucent, \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\]::after \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(hole).toContain("inset: 0 var(--octant-stage-right) 0 var(--octant-stage-left);");
    const wash =
      /color-mix\( ?in srgb, var\(--octant-ground-opaque\) var\(--octant-sidebar-keep\), transparent ?\)/;
    expect(hole).toMatch(wash);
    // Under Glass a wash of the ground would be a second coat, so there the
    // picture itself is masked down under the sidebar.
    const glass =
      /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar:not\( \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\] > \* \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(glass).toContain(
      "color-mix(in srgb, currentColor calc(100% - var(--octant-sidebar-keep)), transparent) var(--octant-stage-left)",
    );
    expect(glass).not.toContain("box-shadow");
    // The ground starts at the window's edge, and says where the stage lies by
    // its padding.
    const reach =
      /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar:not\( \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\] \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(reach).toContain("padding-left: var(--octant-stage-left);");
    expect(reach).not.toContain("mask");
  });

  it("steps a picture back behind the rail while the sidebar is hidden, and takes it away there where transparency is reduced", () => {
    const surface = flatten(read("styles/surface.css"));
    // Outside the blocks that a request for less transparency switches off: the
    // sidebar's keep is 100% there, so the mask leaves none of the picture under
    // the rail, where the panes beside it are already solid.
    const wide =
      /@media \(min-width: 681px\) \{( \.shell-frame > \.app-backdrop:is.*?\} )\} /.exec(
        surface,
      )?.[1] ?? "";
    const rail =
      / \.shell--sidebar-rail\.shell-frame > \.app-backdrop\[data-placement="shell"\] > \* \{([^}]*)\}/.exec(
        wide,
      )?.[1] ?? "";
    expect(rail).toContain(
      "color-mix(in srgb, currentColor calc(100% - var(--octant-sidebar-keep)), transparent) var(--oct-rail-w), currentColor calc(var(--oct-rail-w) + var(--oct-space-6))",
    );
    expect(rail).toContain("var(--oct-ground-foot), var(--oct-ground-head),");
  });

  it("runs a start screen's one ground under the sidebar only with the window opaque and the sidebar open", () => {
    const surface = read("styles/surface.css");
    // One layer in the frame, shown only while a start screen is open, never a second copy.
    expect(surface).not.toContain('data-placement="sidebar"');
    expect(flatten(surface)).toContain(
      `${START_SCREEN} > .app-backdrop[data-placement="welcome"] { display: block;`,
    );
    expect(surface.match(/--oct-ground-under: var\(--octant-stage-left\);/g)).toHaveLength(1);
    expect(surface).toMatch(
      /\.shell-frame:not\(\.shell--sidebar-collapsed, \.shell--material-translucent\)\s*> \.app-backdrop\[data-placement="welcome"\],[^{]*\{[^}]*--oct-ground-under: var\(--octant-stage-left\);/,
    );
    expect(surface).toMatch(
      /\.app-backdrop\[data-placement="welcome"\] \{[^}]*--oct-ground-under: 0px;/,
    );
  });

  it("keeps the start screens' ground under a thread shorter than its pane, below its text and on the stage alone", () => {
    const surface = flatten(read("styles/surface.css"));
    const frame = ".shell-frame:has(main.workspace[data-octant-short-thread]:not([hidden]))";
    const ground =
      surface.split(`${frame} > .app-backdrop[data-placement="welcome"] {`)[1]?.split("}")[0] ?? "";
    // It comes in under the last line, so no word stands on it.
    expect(ground).toMatch(
      /--oct-ground-head: linear-gradient\( to bottom, transparent calc\(var\(--oct-thread-end, 100%\) \+ var\(--oct-space-6\)\)/,
    );
    // It is gone again above what stands under the transcript, not at the stage's
    // foot: the composer, a card, the note field, a notice or the queue.
    expect(ground).toMatch(
      /--oct-ground-fade: linear-gradient\( to bottom, [^;]*transparent var\(--oct-thread-foot, 100%\) \);/,
    );
    expect(ground).toContain("--oct-ground-under: 0px;");
    expect(ground).toContain("inset: 0 var(--octant-stage-right) 0 var(--octant-stage-left);");
    // A tool beside it stays solid, as beside a start screen.
    expect(surface).toContain(`${frame} :is(.right-utility-dock, .bottom-utility-panel),`);
    expect(surface).toContain(`${frame} .right-utility-dock::before,`);
  });

  it("fades a start screen's ground from full strength at 55% of the stage to nothing at its foot, on dark and light alike", () => {
    const surface = read("styles/surface.css");
    const rule = /^\.app-backdrop \{([^}]*)\}/m.exec(surface);
    const fade =
      /--oct-ground-fade: linear-gradient\(([\s\S]*?)\);/.exec(rule?.[1] ?? "")?.[1] ?? "";
    expect(fade).toMatch(/to bottom,\s*currentColor 55%/);
    expect(fade).toMatch(/transparent 100%\s*$/);
    // One ramp for both pages: no light-mode override that ends the fade sooner.
    expect(surface).not.toMatch(
      /data-octant-theme-mode="light"\] \.app-backdrop\[data-placement="welcome"\]/,
    );
  });

  it("keeps a ground clear of a quiet Home's words in one shape, with no oval in its middle and no wash of its own", () => {
    const home = flatten(read("home/home-ground.css"));
    const over = home.split(" .app-backdrop[data-over] {")[1]?.split("}")[0] ?? "";
    // The sides and what is below open the ground together, so no corner is left.
    expect(over).toContain("mask-composite: intersect, add, intersect, add;");
    for (const edge of ["left", "right", "end"]) expect(over).toContain(`var(--oct-home-${edge})`);
    expect(home).toContain('.app-backdrop[data-over="home-note"] { --oct-home-note: radial-');
    const layers =
      home.split('.app-backdrop[data-over][data-placement="welcome"] > * {')[1]?.split("}")[0] ??
      "";
    expect(layers).toContain("mask-image: var(--oct-ground-fade)");
    expect(layers).not.toContain("radial-gradient");
    const surface = read("styles/surface.css");
    expect(surface).not.toMatch(/\.home-columns\[data-quiet\]\S*::before/);
    // The mask is long, and every window would load it at start from there.
    expect(surface).not.toContain("data-over");
  });

  it("draws the Appearance preview's ground through the workspace's own ramps", () => {
    const settings = flatten(read("styles/settings.css"));
    const preview = ".settings-appearance-preview__conversation";
    // Without the ramp the preview showed the picture whole, far darker than the
    // start screen it stands for.
    expect(settings).toContain(
      `${preview} .app-backdrop > * { mask-image: var(--oct-ground-fade), var(--preview-column);`,
    );
    expect(settings).toContain(
      `${preview}[data-ground-scope="everywhere"] .app-backdrop { --oct-ground-fade: var(--oct-ground-foot); }`,
    );
    // And New thread's clearing: the question stood dark on a dark picture.
    const start = `.settings-appearance-preview__body[data-view="start"] ${preview}`;
    const clearing =
      settings.split(`${start}[data-ground-scope="welcome"] .app-backdrop {`)[1]?.split("}")[0] ??
      "";
    for (const share of ["24%", "40%"]) {
      expect(clearing).toContain(`color-mix(in srgb, currentColor ${share}, transparent)`);
      expect(flatten(read("styles/surface.css"))).toContain(
        `color-mix(in srgb, currentColor ${share}, transparent)`,
      );
    }
    expect(settings).toContain(
      `${start}[data-ground-scope="everywhere"]:has( > .app-backdrop )::before {`,
    );
    expect(settings).not.toMatch(/--oct-ground-(?:fade|foot): linear-gradient/);
  });
});

describe("the ground behind a thread and Home", () => {
  const flat = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
  /**
   * What each pane the contract knows stands on over a ground: a start screen
   * is open on it, a pane a person reads lays the veil, and a tool keeps the
   * solid sheet. Every kind is named, so a new one has to be placed here.
   */
  const STANDS_ON = {
    welcome: "ground",
    "draft-thread": "ground",
    settings: "veil",
    project: "veil",
    thread: "veil",
    "side-chat": "veil",
    "agent-run": "veil",
    "code-file": "solid",
    "code-terminal": "solid",
    "code-test": "solid",
    "code-git": "solid",
    "code-pr": "solid",
    "code-local-review": "solid",
    "apple-workbench": "solid",
    browser: "solid",
    files: "solid",
    preview: "solid",
    canvas: "solid",
  } as const satisfies Readonly<Record<WorkspaceTab["kind"], "ground" | "veil" | "solid">>;
  const kindsIn = (selector: string): ReadonlyArray<string> =>
    [...selector.matchAll(/\[data-surface-kind="([^"]*)"\]/g)].map((match) => match[1] ?? "");
  const cleared = Object.entries(STANDS_ON)
    .filter(([, stands]) => stands !== "solid")
    .map(([kind]) => kind)
    .sort();
  const GUARD =
    'html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"])';
  /** The rules that clear the stage's fill over a ground that runs behind everything. */
  const clearing = (): ReadonlyArray<string> => {
    const block =
      /@media \(prefers-reduced-transparency: no-preference\) \{ ((?:[^{}]*\.shell--app-backdrop\.shell-frame[^{}]*> \.workspace-layer::before \{ background: transparent; \} )+)\}/.exec(
        flat(read("styles/surface.css")),
      )?.[1] ?? "";
    return block
      .split("{ background: transparent; }")
      .map((selector) => selector.trim())
      .filter((selector) => selector !== "");
  };

  it("keys every rule on a pane kind the contract writes", () => {
    const written = [
      ...new Set(WorkspaceTab.members.map((member) => String(member.fields.kind.literal))),
    ].sort();
    expect(Object.keys(STANDS_ON).sort()).toEqual(written);
    for (const name of readdirSync(styles, { recursive: true, encoding: "utf8" })) {
      if (!name.endsWith(".css")) continue;
      for (const kind of kindsIn(read(name))) {
        expect(written, `${name} names the pane kind "${kind}"`).toContain(kind);
      }
    }
  });

  it("uses one uniform edge-to-edge veil across a thread pane with no vertical mid-thread gradient plate", () => {
    const surface = flat(read("styles/surface.css"));
    const shell = read("styles/shell.css");
    // No center-column reading plate gradient or feather variables that cut a
    // vertical band through the thread.
    expect(surface).not.toContain("--octant-reading-plate-pad");
    expect(surface).not.toContain("--octant-reading-plate-feather");
    expect(shell).not.toContain("--octant-reading-plate-pad");
    expect(shell).not.toContain("--octant-reading-plate-feather");
    expect(surface).not.toContain(
      `linear-gradient( to right, transparent calc(50% - var(--oct-thread-column)`,
    );
    // A thread's kinds are named only to clear the fill under its one veil,
    // never to give it a plate of its own.
    const named = [...surface.matchAll(/([^{}]*)\{/g)]
      .map((match) => match[1] ?? "")
      .filter((selector) => kindsIn(selector).includes("thread"));
    expect(named).toHaveLength(1);
    expect(named[0]).toContain("> .workspace-layer::before");
  });

  it("keeps the reading keep at 100% where transparency is reduced or contrast increased", () => {
    const shell = read("styles/shell.css");
    for (const block of [
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.shell, \.shell\[data-octant-sidebar-vibrancy\]\) \{([^}]*)\}/,
      /@media \(prefers-reduced-transparency: reduce\) \{\s*:is\(\s*\.shell,\s*[^)]*\) \{([^}]*)\}/,
    ]) {
      const body = block.exec(shell)?.[1] ?? "";
      expect(body).toContain("--octant-reading-surface-keep: 100%;");
      expect(body).toContain("--octant-sidebar-keep: 100%;");
    }
  });

  it.each(MODES)(
    "lets more of the ASCII field through than of a bright picture, and reads the quietest ink over its strongest letter in %s",
    (mode) => {
      const tokens = mode === "dark" ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS;
      const surfaces = workspaceSurfaces(tokens, mode);
      const roles = paintedRoles(tokens, surfaces, mode);
      const muted = roles["text-muted"] ?? "";
      const field = resolveAppBackground(
        {
          ...DEFAULT_THEME_SETTINGS,
          appBackground: decodeAppBackground({ kind: "characters", scope: "everywhere" }),
        },
        false,
      );
      const keep = readingVeil(field, { mode, page: surfaces.base, ink: muted });
      expect(keep).toBeLessThan(USUAL_VEIL);
      const ink = parseHexColor(roles["text-primary"] ?? "");
      const letter = blend(ink, PEAK_ALPHA * (100 - keep), parseHexColor(surfaces.base));
      expect(contrast(parseHexColor(muted), letter)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("clears the stage's fill under every start screen, thread and Project's page over a ground, but not beside a tool, under a hidden stage, or where transparency is reduced", () => {
    const [panes = "", ...rest] = clearing();
    expect(rest).toHaveLength(1);
    expect(panes.startsWith(`${GUARD} .shell--app-backdrop.shell-frame:has(`)).toBe(true);
    const parts =
      /:has\( :where\(main\.workspace:not\(\[hidden\]\)\) \.workspace-pane:is\(([^)]*)\) \):not\( :has\( \.workspace-pane:not\(([^)]*)\) \) \) > \.workspace-layer::before$/.exec(
        panes,
      );
    // A start screen too: with the ground behind everything, the opaque fill
    // hid it on Code Home while the Start screens setting showed it.
    expect([...kindsIn(parts?.[1] ?? "")].sort()).toEqual(cleared);
    // Any other pane in the stage is a tool, and one of those keeps the solid
    // fill under the whole column.
    expect([...kindsIn(parts?.[2] ?? "")].sort()).toEqual(cleared);
    // The clearing is the fill's alone. The dock's tiles and the bottom panel
    // keep the opaque pane colour (above).
    expect(panes).not.toMatch(/right-utility-dock|bottom-utility-panel/);
  });

  it("clears the stage's fill under every destination page and under Settings, whatever pane it covers", () => {
    const [, page = ""] = clearing();
    const layers =
      /^(.*?) \.shell--app-backdrop\.shell-frame:has\( \.primary-workspace-layer > :is\(([^)]*)\), \.settings-layer:not\(\[hidden\]\) \) > \.workspace-layer::before$/.exec(
        page,
      );
    expect(layers?.[1]).toBe(GUARD);
    // The pages that go clear are the pages whose column lays the veil: one
    // without the other would leave text on the bare ground, or no ground.
    const veiled =
      /\.shell--app-backdrop\.shell-frame :is\( \.workspace-pane:not\([^)]*\), \.primary-workspace-layer:has\( > :is\(([^)]*)\) \), \.settings-layer \) \{ --octant-thread-veil:/.exec(
        flat(read("styles/surface.css")),
      )?.[1];
    expect(veiled).toContain(".inbox-layer");
    expect(layers?.[2]?.trim()).toBe(veiled?.trim());
  });

  it("shows the ground behind the panes and pages a person opens, and keeps the stage solid under a tool", () => {
    const stage = (options: {
      readonly panes: ReadonlyArray<WorkspaceTab["kind"]>;
      readonly page?: string;
      readonly settings?: "open" | "kept";
      readonly hidden?: boolean;
      readonly material?: "opaque" | "translucent";
    }): boolean => {
      const frame = document.createElement("div");
      frame.className = `shell shell-frame shell--app-backdrop shell--material-${options.material ?? "opaque"}`;
      const covered = options.page !== undefined || options.settings === "open";
      const main = `<main class="workspace"${options.hidden === true || covered ? " hidden" : ""}>${options.panes
        .map((kind) => `<section class="workspace-pane" data-surface-kind="${kind}"></section>`)
        .join("")}</main>`;
      const page = options.page === undefined ? "" : `<div class="${options.page}"></div>`;
      const settings =
        options.settings === undefined
          ? ""
          : `<div class="settings-layer"${options.settings === "kept" ? " hidden" : ""}></div>`;
      frame.innerHTML = `<div class="workspace-layer"><div class="primary-workspace-layer">${page}${main}</div>${settings}</div>`;
      document.body.replaceChildren(frame);
      const layer = frame.querySelector(".workspace-layer");
      return clearing().some(
        (selector) => layer?.matches(selector.replace("::before", "")) === true,
      );
    };
    for (const [kind, stands] of Object.entries(STANDS_ON)) {
      const pane = kind as WorkspaceTab["kind"];
      expect(stage({ panes: [pane] }), kind).toBe(stands !== "solid");
      // A tool beside a thread shares the one fill, so both stand on it.
      expect(stage({ panes: ["thread", pane] }), `${kind} beside a thread`).toBe(
        stands !== "solid",
      );
    }
    // A page covers whatever is open under it.
    expect(stage({ panes: ["thread"], page: "inbox-layer" })).toBe(true);
    expect(stage({ panes: ["browser"], page: "agents-center-layer" })).toBe(true);
    expect(stage({ panes: ["browser"], page: "inbox-layer", material: "translucent" })).toBe(true);
    expect(stage({ panes: ["thread"], material: "translucent" })).toBe(true);
    // So does Settings, and what it keeps out of sight afterwards does not.
    expect(stage({ panes: ["browser"], settings: "open" })).toBe(true);
    expect(stage({ panes: ["browser"], settings: "open", material: "translucent" })).toBe(true);
    expect(stage({ panes: ["browser"], settings: "kept" })).toBe(false);
    // A hidden stage under something that lays no veil keeps its fill.
    expect(stage({ panes: ["thread"], hidden: true })).toBe(false);
  });

  it("lays one veil on each surface: a pane that shows the ground takes the pane's, and a page leaves the panes under it clear", () => {
    const surface = flat(read("styles/surface.css"));
    const open = /\.shell--app-backdrop\.shell-frame :is\( \.workspace-pane:not\(([^)]*)\), /.exec(
      surface,
    )?.[1];
    // Only a start screen has no veil: every other kind takes one by default.
    expect([...kindsIn(open ?? "")].sort()).toEqual(
      Object.entries(STANDS_ON)
        .filter(([, stands]) => stands === "ground")
        .map(([kind]) => kind)
        .sort(),
    );
    expect(surface).toMatch(
      /\.shell--app-backdrop\.shell-frame \.primary-workspace-layer:has\( > :is\([^)]*\) \) \.workspace-pane \{ background: transparent; \}/,
    );
    // Home is a page like the others: the layer's veil is its only fill, and
    // with nothing to list it has none, as a start screen has none.
    expect(flat(read("home/sections/home-sections.css"))).not.toMatch(
      /\.home-page \{[^}]*background/,
    );
  });

  it("draws every veil in the colour of what it lies on, the page's own or the coat's under Glass, at the reading keep", () => {
    const surface = flat(read("styles/surface.css"));
    expect(surface).toContain(
      '@media (prefers-reduced-transparency: no-preference) { html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"]) .shell--app-backdrop.shell--material-translucent.shell-frame :is(.primary-workspace-layer, .settings-layer) { --octant-veil-surface: var(--octant-workspace); } }',
    );
    expect(surface).toContain(
      "--octant-thread-veil: color-mix( in srgb, var(--octant-veil-surface, var(--octant-stage-page)) var(--octant-reading-surface-keep, 82%), transparent );",
    );
  });

  it("runs a page's and a thread's veil to the window's top edge and steps a page's meta ink up", () => {
    const surface = flat(read("styles/surface.css"));
    // The stage starts a step under the window's top and the ground does not:
    // the step crossed the page as a line. A shadow lies outside the box only,
    // so the two never lay a second veil.
    expect(surface).toContain(
      ".shell--app-backdrop.shell-frame :is(.primary-workspace-layer, .settings-layer) { box-shadow: 0 calc(-1 * var(--octant-stage-top)) var(--octant-thread-veil); }",
    );
    // The stage clips a pane, so the column names a thread's veil for that step.
    // Where a start screen is open to the ground it names none.
    const threads =
      '.shell--app-backdrop.shell-frame .primary-workspace-layer:has(> .workspace:not([hidden])):not( :has(.workspace-pane:is([data-surface-kind="welcome"], [data-surface-kind="draft-thread"])) )';
    expect(surface).toContain(`${threads} { --octant-thread-veil: var(--octant-workspace); }`);
    expect(surface).toContain(
      `${threads} { --octant-thread-veil: color-mix( in srgb, var(--octant-workspace) var(--octant-reading-surface-keep, 82%), transparent ); }`,
    );
    // Home with nothing to list is open to the ground up to the same edge.
    expect(surface).toContain(
      ".shell--app-backdrop.shell-frame .primary-workspace-layer:has(> .inbox-layer .home-columns[data-quiet]) { background: transparent; box-shadow: none; }",
    );
    // A dark picture greys a light page under the meta ink's 4.5:1, and an
    // opaque window's transcript with it; Glass has stepped its times up. The
    // ASCII field is too faint to.
    expect(surface).toContain(
      '.shell--app-backdrop.shell-frame:not(:has(> .app-backdrop[data-octant-app-backdrop="characters"])) :is(.primary-workspace-layer > :not(.workspace), .settings-layer), .shell--app-backdrop.shell-frame:not( .shell--material-translucent, :has(> .app-backdrop[data-octant-app-backdrop="characters"]) ) .transcript-scroll { --octant-text-muted: var(--octant-text-secondary); --oct-meta: var(--octant-text-secondary); }',
    );
    // A picture greys the sidebar over it too, whichever setting put it there.
    // A drawn ground behind start screens only does not: the list kept its own
    // inks behind threads and grew brighter each time a start screen opened.
    // Behind everything it is strong enough to grey a light sidebar and to
    // light a dark one: only the ASCII field is too faint to.
    const pictures = '[data-octant-app-backdrop="photo"], [data-octant-app-backdrop="builtin"]';
    const lifted =
      /([^{}]*) \{ --octant-text-muted: var\(--octant-text-secondary\); --oct-meta: var\(--octant-text-secondary\); \}/g;
    const sidebar = [...surface.matchAll(lifted)]
      .map(([, selector = ""]) => selector)
      .filter((selector) => selector.includes(":is(.sidebar-rail, .sidebar)"));
    expect(sidebar).toHaveLength(1);
    expect(sidebar[0]).toContain('> .app-backdrop[data-placement="welcome"]:is(');
    expect(sidebar[0]).toContain(".shell--app-backdrop-sidebar.shell-frame:not(");
    const [behindStart, behindEverything = ""] = (sidebar[0] ?? "").split(
      ".shell--app-backdrop-sidebar.shell-frame:not(",
    );
    expect(behindStart).toContain(pictures);
    expect(behindStart).not.toMatch(/"(?:pixels|flowing)"/);
    expect(behindEverything).toContain(
      ':has(> .app-backdrop:not([data-octant-app-backdrop="characters"]))',
    );
    expect(sidebar[0]).not.toContain("data-octant-theme-mode");
    // A start screen under Glass lays its veil up to the same edge, and none
    // where less transparency leaves it clear.
    expect(surface).toContain(
      "> .workspace-layer::before { background: var(--oct-stage-veil); box-shadow: 0 calc(-1 * var(--octant-stage-top)) var(--oct-stage-veil); }",
    );
    expect(surface).toContain(
      "> .workspace-layer::before { background: transparent; box-shadow: none; }",
    );
  });

  it("lifts every word New thread sets outside its box off the ground, and gives none of that to Home's sections, whose page has a veil", () => {
    const surface = flat(read("styles/surface.css"));
    const glowed =
      /\.shell--app-backdrop\.shell-frame :is\(([^)]*)\) \{ text-shadow:/.exec(surface)?.[1] ?? "";
    expect(glowed.split(", ")).toEqual([
      ".welcome__question",
      ".welcome__status",
      ".new-thread-foot",
    ]);
    // The Project's name and the way to the tour are buttons, which start with
    // no shadow of their own.
    expect(surface).toContain(
      ".shell--app-backdrop.shell-frame :is(.welcome__question, .new-thread-foot) button { text-shadow: inherit; }",
    );
    // A glow did not carry the quiet line under the box over a bright picture
    // (1.8:1). It lies on a strip of the page, whichever setting put the ground
    // there, and takes the stronger ink over all but the faint ASCII field.
    expect(surface).toMatch(
      /\.shell-frame:has\(> \.app-backdrop\) :is\(\.composer-row\[data-start\], \.code-home__project-setup\)::before \{[^}]*background: color-mix\( ?in srgb, var\(--octant-veil-surface, var\(--octant-stage-page\)\) 84%, transparent ?\);/,
    );
    expect(surface).toContain(
      '.shell-frame:has(> .app-backdrop:not([data-octant-app-backdrop="characters"])) .composer-row[data-start] { --octant-text-muted: var(--octant-text-secondary); --oct-meta: var(--octant-text-secondary); }',
    );
  });

  it("keeps the ground at its own strength under Glass, behind a start screen, a thread, a page and Settings alike", () => {
    const surface = flat(read("styles/surface.css"));
    // A start screen's column keeps its feathered wash under Glass, in the
    // coat's own colour, rather than the whole ground at half strength.
    expect(surface).toMatch(
      /\.shell--app-backdrop\.shell--material-translucent\.shell-frame \.workspace-pane:is\(\[data-surface-kind="welcome"\], \[data-surface-kind="draft-thread"\]\) \{ --octant-start-wash: var\(--octant-workspace\); \}/,
    );
    // No half-strength ground while a start screen is up.
    expect(surface).not.toMatch(
      /\.shell--material-translucent\.shell-frame:has\( :is\(\.draft-thread[^{]*\{ opacity: 0\.5; \}/,
    );
    // An eighth of it was left behind every page, so a person who had put it
    // behind everything saw it in threads alone.
    expect(surface).not.toMatch(/> \.app-backdrop\[data-placement="shell"\] \{[^}]*opacity: /);
  });

  it("draws the Environment card as a float over the stage, never as a pane that lets the ground through", () => {
    const surface = flat(read("styles/surface.css"));
    expect(surface).not.toContain("dock-env-strip");
    expect(surface).not.toMatch(/\.floating-environment[^{]*\{[^}]*--octant-panel-surface/);
    // A panel stays opaque even when cards and menus switch materials.
    expect(read("styles/dock.css")).toMatch(
      /\.floating-environment \{[^}]*background: var\(--workspace-tool-surface\);/,
    );
    expect(flat(read("styles/components.css"))).not.toMatch(
      /\.floating-environment, [^{]*\{[^}]*background: var\(--octant-float/,
    );
    // A tile in the dock keeps the solid pane fill.
    expect(read("styles/dock.css")).toMatch(
      /\.dock-tile \{[^}]*background: var\(--octant-pane-fill\);/,
    );
  });
});
