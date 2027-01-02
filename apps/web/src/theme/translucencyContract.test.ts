// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { WorkspaceTab } from "@octant/contracts/shell";
import { resolveThemePresetTokens, THEME_PRESETS } from "@octant/theme";
import {
  hexToOklch,
  oklchToHex,
  parseHexColor,
  relativeLuminance,
  type RgbChannels,
} from "@octant/theme/color";
import { mixHex, paintedRoles, workspaceSurfaces } from "@octant/theme/contrast";
import { USUAL_VEIL } from "@octant/theme/reading-veil";
import { sidePanels } from "@octant/theme/side-panels";
import { afterAll, describe, expect, it } from "vitest";
import { throughGlass } from "./glassFilter.test-support";
import { clearPaintedWindow, coat, paintWindow, type Coat } from "./paintedWindow.test-support";

const styles = join(process.cwd(), "src");
const read = (name: string): string => readFileSync(join(styles, name), "utf8");
const flatten = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");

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

  // Over the worst bare desktop: white behind a dark theme, black behind a light
  // one (DESIGN.md, Translucency). The time on a thread's row is held to 4.5:1
  // as a title is.
  it.each(WINDOW_GLASS)(
    "holds every ink on the sidebar and on the page over the worst desktop in $mode $glass, whatever the Tint",
    ({ mode, glass }) => {
      const desktop = mode === "dark" ? 255 : 0;
      for (const tint of TINTS) {
        const window = paintWindow({ mode, glass, ...(tint === undefined ? {} : { tint }) });
        for (const [name, ground] of [
          ["sidebar", window.sidebar],
          ["page", window.page],
        ] as const) {
          for (const role of [
            "--octant-text-muted",
            "--oct-meta",
            "--muted-foreground",
            "--octant-text-secondary",
            "--oct-muted",
            "--oct-fg-2",
            "--octant-text-primary",
            "--octant-text-strong",
          ]) {
            expect(
              contrast(parseHexColor(coat(window.token(role) ?? "").color), over(ground, desktop)),
              `${role} on the ${name} at ${at(tint)}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    },
  );

  it("keeps a search field's hint readable on a light window over a black desktop, and lays more at every step of the Tint", () => {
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
      for (const ground of [window.page, window.sidebar]) {
        const field = blend(ink("--octant-text-primary"), 4, over(ground, 0));
        expect(contrast(hint, field), `the hint at ${at(tint)}`).toBeGreaterThanOrEqual(4.5);
      }
      if (tint !== undefined && tint >= 45) densities.push(window.page.percent);
    }
    // Every step of the slider lays more.
    expect(densities).toEqual([...new Set(densities)].sort((a, b) => a - b));
  });

  it.each(MODES)(
    "puts glass on the sidebar alone, beside an opaque page, and keeps the sidebar's text readable, in %s",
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
        expect(window.page.percent, at(tint)).toBe(100);
        expect(window.sidebar.percent, at(tint)).toBeLessThan(100);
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
    "gives $asks an opaque window in $mode, whatever the glass",
    ({ mode, asks }) => {
      const solid = paintWindow({
        mode,
        glass: "off",
        ...(asks === "increased contrast" ? { asks } : {}),
      });
      expect([solid.sidebar.percent, solid.page.percent]).toEqual([100, 100]);
      const pair = { sidebar: solid.sidebar, page: solid.page };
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

  it.each(WINDOW_GLASS)(
    "lays the sidebar's colour thick over a picture under a tool in $mode $glass, whose text has no sheet of its own",
    ({ mode, glass }) => {
      const panes = paintWindow({ mode, glass, picture: true }).panes();
      const { sidebar } = paintWindow({ mode, glass: "off" });
      for (const pane of [".bottom-utility-panel", ".navigator-side-panel"]) {
        const painted = panes.get(pane) ?? "";
        // One flat coat of the sidebar's colour, over the picture's frost.
        const coats = painted.match(
          /color-mix\(in srgb, ?#[0-9a-f]{6} calc\(100% - \(100% - 82%\) ?\* ?10 ?\/ ?18\), ?transparent\)/g,
        );
        expect(coats, painted).toHaveLength(2);
        expect(new Set(coats).size, painted).toBe(1);
        expect(coats?.[0]).toContain(sidebar.color);
      }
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
});

describe("window glass", () => {
  afterAll(clearPaintedWindow);

  it("takes back whatever Glass sets on the window under reduced transparency and increased contrast, and draws a strong line in the latter", () => {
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
    }
    // Increased contrast keeps its strong line between the panes.
    expect(shell).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.shell\.shell-frame \{\s*--octant-pane-line: var\(--octant-border-strong\);/,
    );
  });

  it("gives the quietest words of a sidebar that is glass on its own the ink lifted for glass", () => {
    expect(flatten(read("styles/shell.css"))).toMatch(
      /\.shell\.shell--sidebar-translucent:not\(\.shell--sidebar-collapsed\) :is\(\.sidebar-rail, \.sidebar\) \{[^}]*--octant-text-muted: var\(--octant-text-muted-glass-subtle\);/,
    );
  });

  it("draws one glass float in the desktop app and in a browser, Thread info included", () => {
    // Electron draws a backdrop filter in a transparent window, over the
    // system's material too, so no rule of the desktop window's own makes a
    // float solid. A Glass window lays more of the fill, since no filter reaches
    // the desktop behind it.
    const css = flatten(read("styles.css"));
    for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/--octant-float-(?:glass|blur):/.test(body)) continue;
      expect(selector).not.toMatch(/data-octant-(?:desktop-window|native-host)/);
      if (!selector.includes("data-octant-host-vibrancy")) continue;
      expect(body).not.toContain("--octant-float-blur:");
      expect(
        Number(
          /--octant-float-glass: color-mix\(in srgb, [^ ]+ (\d+)%, transparent\)/.exec(body)?.[1],
        ),
      ).toBeLessThanOrEqual(75);
    }
    const floats = everyRule().filter(({ body }) =>
      body.includes("background: var(--octant-float-glass);"),
    );
    const shared = floats.find(({ file }) => file === "styles/components.css");
    expect(shared?.body).toContain("backdrop-filter: var(--octant-float-blur);");
    for (const surface of [
      ".thread-info__panel",
      '[data-slot="dropdown-menu-content"]',
      '[data-slot="popover-content"]',
      ".palette",
      ".toast",
    ]) {
      expect(shared?.selector ?? "", surface).toContain(surface);
    }
  });

  it.each(MODES)("blurs what is behind a float and a thread's foot past reading, in %s", (mode) => {
    const window = paintWindow({ mode, glass: "off" });
    // A line of text is about 20px, so it becomes an even tone.
    for (const blur of ["--octant-float-blur", "--octant-foot-blur"]) {
      expect(
        Number(/blur\((\d+)px\)/.exec(window.token(blur) ?? "")?.[1]),
        blur,
      ).toBeGreaterThanOrEqual(20);
    }
  });

  // The page's own filter reaches what the page draws and not the desktop behind
  // a window that is glass itself: there the fill alone has to carry the words.
  // Every preset is scored over a page that is all there is in
  // floatContrastContract.test.ts.
  it.each(WINDOW_GLASS)(
    "keeps the words on a float, a dialog and a thread's foot readable over the worst desktop in $mode $glass, whatever the Tint",
    ({ mode, glass }) => {
      const desktop = mode === "dark" ? 255 : 0;
      for (const tint of TINTS) {
        const window = paintWindow({ mode, glass, ...(tint === undefined ? {} : { tint }) });
        for (const [fill, blur] of [
          ["--octant-float-glass", "--octant-float-blur"],
          ["--octant-modal-glass", "--octant-float-blur"],
          ["--octant-foot-glass", "--octant-foot-blur"],
        ] as const) {
          const filter = window.token(blur) ?? "";
          const { r, g, b } = parseHexColor(window.page.color);
          const seen: RgbChannels = {
            r: throughGlass(filter, r),
            g: throughGlass(filter, g),
            b: throughGlass(filter, b),
          };
          const behind = blend(seen, window.page.percent, { r: desktop, g: desktop, b: desktop });
          const { color, percent } = coat(window.token(fill) ?? "");
          const ground = blend(parseHexColor(color), percent, behind);
          for (const ink of [
            "--octant-text-strong",
            "--octant-text-primary",
            "--octant-text-secondary",
            "--octant-float-meta",
            "--octant-danger-text",
          ]) {
            expect(
              contrast(parseHexColor(coat(window.token(ink) ?? "").color), ground),
              `${ink} on ${fill} at ${at(tint)}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    },
  );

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

  it("keeps the words in a person's message readable over the worst picture, with no blur to help them", () => {
    const css = flatten(read("styles/octant.css"));
    // A bubble lies flat on its thread's sheet with no blur of its own: the sheet's
    // coat and the bubble's wash carry them, whatever the picture is.
    for (const rule of css.matchAll(/[^{}]*\.turn-user \.bubble[^{}]*\{([^}]*)\}/g)) {
      expect(rule[1], rule[0]).not.toMatch(/backdrop-filter|--oct-glass-(?:floor|thick)/);
    }
    expect(flatten(read("styles/components.css"))).toMatch(
      /\.turn-user \.bubble \{ background: var\(--oct-fill-3\); outline: 0; \}/,
    );
    const wash = /--oct-fill-3: color-mix\( in oklab, var\(--oct-wash-ink\) calc\((\d+)% \*/.exec(
      flatten(read("styles/octant-bridge.css")),
    )?.[1];
    for (const { mode, glass } of [
      ...MODES.map((mode) => ({ mode, glass: "off" as const })),
      ...WINDOW_GLASS,
    ]) {
      const window = paintWindow({ mode, glass, picture: true });
      const color = (role: string) => parseHexColor(coat(window.token(role) ?? "").color);
      const picture = mode === "dark" ? 255 : 0;
      const sheet = blend(color("--octant-workspace"), USUAL_VEIL, {
        r: picture,
        g: picture,
        b: picture,
      });
      const ink = mode === "dark" ? 255 : 0;
      const fill = blend({ r: ink, g: ink, b: ink }, Number(wash), sheet);
      expect(
        contrast(color("--octant-text-primary"), fill),
        `${mode} with glass ${glass}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("draws Zen's windows, bars and sheets in the floats' one glass, opaque where less is asked for", () => {
    const css = flatten(read("styles/components.css"));
    const recipe = /\} \.octant-glass \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(recipe).toContain("background: var(--octant-float-glass);");
    expect(recipe).toContain("backdrop-filter: var(--octant-float-blur);");
    // Each list that takes the frost off the floats names it too: the app's two
    // settings, the system's one, and forced colours, which draw its edge.
    // And the one for an engine that draws no backdrop filter.
    expect(css.match(/\.guided-tour__card, \.octant-glass,/g)).toHaveLength(6);
    expect(css).toMatch(
      /@supports not \(backdrop-filter: blur\(1px\)\) \{ :is\([^@{]*\.octant-glass,[^@{]*\) \{ background: var\(--octant-float\); \}/,
    );
    // A space with its own wish for less transparency.
    expect(flatten(read("styles/zen.css"))).toContain(
      '.zen-surface[data-opaque="true"] { --octant-float-glass: var(--octant-float); --octant-float-blur: none; }',
    );
    // Nothing on the desk paints a glass of its own beside it.
    for (const { file, body, selector } of everyRule()) {
      if (!/\.zen-(?:el|bar|pill|research|surface__(?:empty|message))(?![\w-])/.test(selector))
        continue;
      expect(body, `${file}: ${selector}`).not.toMatch(/backdrop-filter: (?!none)|-glass\)/);
    }
  });

  it("draws the message box, its pills and what asks as one glass, opaque where the person or the system asks for less", () => {
    const css = flatten(read("styles/octant.css"));
    const parts = [
      ".thread-composer__surface",
      ".thread-pill",
      ".ask-card:not(.canvas-choice *)",
    ] as const;
    // Opaque first: an engine that draws no backdrop filter keeps this fill.
    const opaque =
      /([^{}]*)\{ --oct-meta: var\(--octant-text-secondary\); background-color: var\(--oct-composer-tint\); \}/.exec(
        css,
      )?.[1];
    const glazed =
      /@supports \(backdrop-filter: blur\(1px\)\)[^{]*\{ @media \(prefers-reduced-transparency: no-preference\) and \(forced-colors: none\) \{ (html:not\([^{]*)\{([^}]*)\}/.exec(
        css,
      );
    // The box's glass is a layer behind what it holds, in the same block.
    const box =
      /^ (html:not\([^{]*) \.thread-composer__surface \{([^}]*)\} (html:not\([^{]*) \.thread-composer__surface::before \{([^}]*)\}/.exec(
        css.slice((glazed?.index ?? 0) + (glazed?.[0].length ?? 0)),
      );
    const unless =
      'html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"])';
    for (const part of parts) {
      expect(opaque, part).toContain(part);
      if (part !== ".thread-composer__surface") expect(glazed?.[1], part).toContain(part);
    }
    expect(glazed?.[1]).toContain(unless);
    expect([box?.[1], box?.[3]]).toEqual([unless, unless]);
    expect(box?.[2]).toContain("isolation: isolate;");
    for (const glass of [glazed?.[2], box?.[4]]) {
      expect(glass).toContain("background-color: var(--octant-foot-glass);");
      expect(glass).toContain("backdrop-filter: var(--octant-foot-blur);");
    }
    // Nothing else paints one of them see-through, in a window or on a ground.
    for (const { file, body, selector } of everyRule()) {
      if (!/\.thread-pill(?![\w-])|\.ask-card(?![\w-])/.test(selector)) continue;
      if (selector.includes("html:not([data-octant-reduced-transparency")) continue;
      expect(body, `${file}: ${selector}`).not.toMatch(/backdrop-filter: (?!none)|-glass\)/);
    }
  });

  it("blurs nothing behind Settings or a dialog where transparency is reduced or contrast increased", () => {
    const css = read("styles/components.css");
    const softened = String.raw`html:not\(([^)]*)\):is\(\s*\[data-octant-sheet-open="true"\],\s*\[data-octant-native-host="true"\]\[data-octant-dialog-open="true"\]\s*\)\s*\.shell-frame\s*:is\(([^)]*)\)\s*\{([^}]*)\}`;
    const fade = new RegExp(String.raw`\n${softened}`).exec(css);
    expect(fade?.[3]).toContain("blur(");
    expect(fade?.[1]).toContain('[data-octant-reduced-transparency="true"]');
    expect(fade?.[1]).toContain('[data-octant-increased-contrast="true"]');
    // The system's reduced transparency sets no mark, so it has a rule of its own.
    const systemReduced =
      new RegExp(String.raw`@media \(prefers-reduced-transparency: reduce\) \{\s*${softened}`).exec(
        css,
      )?.[3] ?? "";
    expect(systemReduced).toContain("filter: none;");
    expect(systemReduced).toContain("opacity: 1;");
  });

  it("draws a sheet solid in a window that is glass, so another app's lines never read through its rows", () => {
    // The apps behind the window are sharp there, and no blur in the page
    // reaches them. Every other sheet and dialog is the floats' glass, fuller.
    const css = flatten(read("styles/components.css"));
    expect(css).toContain(
      'html[data-octant-host-vibrancy="active"] .octant-sheet__popup { --octant-modal-glass: var(--octant-float); }',
    );
    expect(css).toContain("--octant-float-glass: var(--octant-modal-glass);");
    // Nothing paints a dialog or a sheet a fill of its own over that.
    for (const { file, selector, body } of everyRule()) {
      if (file !== "styles/components.css" || !/\.octant-(?:sheet|dialog)__popup$/.test(selector))
        continue;
      expect(body, selector).not.toMatch(/(?:^| )background(?:-color)?:/);
    }
  });

  it("asks for no blur in the translucent shell, whose window draws none", () => {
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

  it("starts from the veil the code works out from until a picture has been read, in every stylesheet that lays it", () => {
    expect(read("styles/shell.css")).toContain(
      `  --octant-reading-surface-keep: var(--octant-ground-veil, ${String(USUAL_VEIL)}%);`,
    );
  });

  it("stands the tools, the bottom panel and Navigator's pane on one ground, solid beside a start screen's picture", () => {
    const beside = ":is(.right-utility-dock, .bottom-utility-panel, .navigator-side-panel) {";
    const shell = flatten(read("styles/shell.css"));
    const ground = shell.split(` .shell-frame ${beside}`)[1]?.split("}")[0] ?? "";
    expect(ground).toContain("--octant-side-fill: var(--octant-side-ground);");
    // A part inside that paints the page's own colour paints that ground's tone.
    for (const own of ["--octant-workspace", "--octant-panel-opaque", "--oct-bg"])
      expect(ground).toContain(`${own}: var(--octant-ground-opaque);`);
    // Each pane lays it once, and the terminal and the editor lay nothing on it.
    for (const pane of [".right-utility-dock__surface::before", ".bottom-utility-panel"])
      expect(shell, pane).toMatch(
        new RegExp(
          ` \\.shell-frame ${pane.replaceAll(".", "\\.")} \\{[^}]*background: var\\(--octant-side-fill\\);`,
        ),
      );
    expect(ground).toContain("--octant-terminal-well: transparent;");
    // A picture that shows behind the message box alone has no sheet for them.
    const surface = flatten(read("styles/surface.css"));
    expect(surface).toMatch(
      /\.shell-frame:not\(\.shell--app-backdrop\):has\([^{]*\) :is\(\.right-utility-dock, \.bottom-utility-panel\) \{ --octant-side-fill: var\(--octant-ground-opaque\); \}/,
    );
  });

  it("runs a picture under an open sidebar only where transparency is not reduced nor contrast increased, and quiets it under the list's words", () => {
    const guarded =
      /@media \(min-width: 681px\) and \(prefers-reduced-transparency: no-preference\) \{(.*?\} )\} /.exec(
        flatten(read("styles/surface.css")),
      )?.[1] ?? "";
    // The guard weighs nothing.
    const guard =
      ':where( html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"]) ) ';
    const rules = guarded.split("} ").filter((part) => part.includes("{"));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.slice(0, rule.indexOf("{")).split(guard).length, rule).toBeGreaterThan(1);
    }
    const surface = guarded.replaceAll(guard, "");
    // A wash of the sidebar's own colour lies over the picture there.
    const wash =
      /\.app-backdrop\[data-placement="welcome"\]::after \{([^}]*)\}/.exec(surface)?.[1] ?? "";
    expect(wash).toMatch(
      /color-mix\( ?in srgb, var\(--octant-ground-opaque\) var\(--octant-sidebar-keep\), transparent ?\)/,
    );
  });

  it("floats the rail on the floats' own glass while the sidebar is hidden", () => {
    expect(flatten(read("styles/shell.css"))).toMatch(
      /\.sidebar-rail:not\(\.sidebar-rail--beside\) :is\(\.sidebar-rail__places, \.sidebar-rail__foot\)::before \{[^}]*background: var\(--octant-float-glass\);[^}]*backdrop-filter: var\(--octant-float-blur\);/,
    );
  });

  it("draws a picture under a short thread only between its last line and what stands at its foot, and a tool beside it solid", () => {
    const surface = flatten(read("styles/surface.css"));
    const frame = ".shell-frame:has(main.workspace[data-octant-short-thread]:not([hidden]))";
    const ground =
      surface.split(`${frame} > .app-backdrop[data-placement="welcome"] {`)[1]?.split("}")[0] ?? "";
    // It comes in under the last line, so no word stands on it, and is gone
    // again above the composer, a card, the note field, a notice or the queue.
    expect(ground).toMatch(
      /--oct-ground-head: linear-gradient\( to bottom, transparent calc\(var\(--oct-thread-end, 100%\)/,
    );
    expect(ground).toMatch(
      /--oct-ground-fade: linear-gradient\( to bottom, [^;]*transparent var\(--oct-thread-foot, 100%\) \);/,
    );
    expect(surface).toMatch(
      /main\.workspace:is\(\[data-octant-short-thread\], [^{]*:is\(\.right-utility-dock, \.bottom-utility-panel\) \{ --octant-side-fill: var\(--octant-ground-opaque\);/,
    );
  });

  it("keeps a picture clear of a quiet Home's words, wherever the page says they are", () => {
    const over =
      flatten(read("home/home-ground.css"))
        .split(' .app-backdrop[data-over][data-placement="welcome"] {')[1]
        ?.split("}")[0] ?? "";
    const mask = /mask-image: ([^;]*);/.exec(over)?.[1] ?? "";
    expect(mask).toContain("transparent var(--oct-home-left) var(--oct-home-right)");
    expect(mask).toContain("transparent var(--oct-home-end)");
  });
});

describe("the ground behind the whole window", () => {
  const ground = flatten(read("styles/ground.css"));
  /**
   * How each pane the contract knows is read over the picture: a start screen
   * is open to it around its question, a conversation at both its sides, and
   * everything else is read from edge to edge. Every kind is named, so a new
   * one has to be placed here.
   */
  const READ = {
    welcome: "a question",
    "draft-thread": "a question",
    thread: "a column",
    "side-chat": "a column",
    "agent-run": "a column",
    settings: "a page",
    project: "a page",
    "code-file": "a page",
    "code-terminal": "a page",
    "code-test": "a page",
    "code-git": "a page",
    "code-pr": "a page",
    "code-local-review": "a page",
    "apple-workbench": "a page",
    browser: "a page",
    files: "a page",
    preview: "a page",
    canvas: "a page",
  } as const satisfies Readonly<Record<WorkspaceTab["kind"], "a question" | "a column" | "a page">>;
  const kindsIn = (selector: string): ReadonlyArray<string> =>
    [...selector.matchAll(/\[data-surface-kind="([^"]*)"\]/g)].map((match) => match[1] ?? "");
  const kindsRead = (how: (typeof READ)[WorkspaceTab["kind"]]): ReadonlyArray<string> =>
    Object.entries(READ)
      .filter(([, read]) => read === how)
      .map(([kind]) => kind)
      .sort();
  const rules = [...ground.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(
    ([, selector = "", body = ""]) => ({ selector: selector.trim(), body }),
  );

  it("keys every rule on a pane kind the contract writes", () => {
    const written = [
      ...new Set(WorkspaceTab.members.map((member) => String(member.fields.kind.literal))),
    ].sort();
    expect(Object.keys(READ).sort()).toEqual(written);
    for (const name of readdirSync(styles, { recursive: true, encoding: "utf8" })) {
      if (!name.endsWith(".css")) continue;
      for (const kind of kindsIn(read(name))) {
        expect(written, `${name} names the pane kind "${kind}"`).toContain(kind);
      }
    }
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

  it("lays the page's sheet under every pane, a new kind included, and opens only a start screen's and a conversation's", () => {
    // No kind is named where the sheet is laid, so none can be left without it.
    const laid = rules.find(({ selector }) =>
      selector.endsWith(".shell-frame .workspace-pane::before"),
    );
    expect(laid?.body).toContain("background: var(--octant-page-sheet);");
    const opened = rules.filter(
      ({ selector, body }) =>
        selector.includes("[data-surface-kind=") && body.includes("mask-image"),
    );
    const open = (part: string) => opened.find(({ body }) => body.includes(part))?.selector ?? "";
    expect([...new Set(kindsIn(open("var(--oct-sheet-column)")))].sort()).toEqual(
      kindsRead("a column"),
    );
    expect([...new Set(kindsIn(open("radial-gradient(")))].sort()).toEqual(kindsRead("a question"));
    expect(opened).toHaveLength(2);
    // Both keep it whole under the pane's header.
    for (const { body, selector } of opened)
      expect(body, selector).toContain("var(--oct-sheet-header)");
  });

  it("reads a conversation's column, a step past its text on both sides, on the whole sheet", () => {
    expect(ground).toContain(
      "--oct-sheet-half: calc(var(--oct-thread-measure, 680px) / 2 + var(--oct-space-2));",
    );
    const column = /--oct-sheet-column: (.*?); \}/.exec(ground)?.[1] ?? "";
    expect(column).toContain(
      "currentColor calc(50% - var(--oct-sheet-half)) calc(50% + var(--oct-sheet-half)),",
    );
  });

  it("runs a conversation's sheet on past its pane as far as the stage lets it out, so a pane beside it has no edge", () => {
    const thread = rules.find(({ body }) =>
      body.includes("inset-inline: calc(-1 * var(--oct-sheet-reach));"),
    );
    expect([...new Set(kindsIn(thread?.selector ?? ""))].sort()).toEqual(kindsRead("a column"));
    const lets = rules.find(({ selector }) =>
      selector.endsWith(":is(.primary-workspace-layer, .workspace)"),
    );
    expect(lets?.body).toContain("overflow: clip;");
    expect(lets?.body).toContain("overflow-clip-margin: var(--oct-sheet-reach);");
  });

  it("opens a tools pane with no tool in it to the picture, with its bar and its list on the page's sheet", () => {
    const empty = rules.find(({ selector }) =>
      selector.endsWith('[data-dock-surface="empty"]::before'),
    );
    expect(empty?.body).toContain("background: var(--octant-page-sheet);");
    expect(empty?.body).toContain("radial-gradient(");
    expect(empty?.body).toContain("var(--oct-sheet-header)");
  });

  it("covers a page and a full conversation with a sheet of the stage's own, over whatever is open under it", () => {
    const stage = rules.find(({ selector }) =>
      selector.includes('[data-octant-stage="page"], [data-octant-stage="conversation"]'),
    );
    expect(stage?.selector).toMatch(/> \.workspace-layer::before$/);
    expect(stage?.body).toContain("background: var(--octant-page-sheet);");
  });

  it("makes a sheet of the picture's frost under a coat of the page's colour, as thick as the ground asks", () => {
    expect(ground).toMatch(
      /--octant-page-coat: color-mix\( in srgb, var\(--octant-stage-page\) var\(--octant-reading-surface-keep\), transparent \);/,
    );
    expect(ground).toMatch(
      /--octant-side-coat: color-mix\( in srgb, var\(--octant-ground-opaque\) var\(--octant-sidebar-keep\), transparent \);/,
    );
    for (const sheet of ["page", "side"])
      expect(ground).toContain(
        `--octant-${sheet}-sheet: linear-gradient(var(--octant-${sheet}-coat), var(--octant-${sheet}-coat)), var(--octant-ground-frost);`,
      );
    // Placed by the window, so two sheets that meet show no seam.
    expect(ground).toMatch(/--octant-ground-frost: [^;]* 0 0 \/ 100vw 100vh no-repeat fixed;/);
  });

  it("reads a conversation from edge to edge on the page itself where transparency is reduced", () => {
    const guard = 'html[data-octant-reduced-transparency="true"] ';
    const system =
      /@media \(prefers-reduced-transparency: reduce\) \{ (.*? \}) \}/.exec(ground)?.[1] ?? "";
    // The column first, then the strip under a rail that floats alone, which
    // stays open beside a start screen.
    for (const rule of [
      ".shell--app-backdrop.shell-frame { --oct-sheet-column: linear-gradient(currentColor, currentColor); }",
      '.shell--sidebar-rail:not( [data-octant-stage="page"], :has(main.workspace[data-octant-start-only]:not([hidden])) ) > .app-backdrop[data-placement="shell"]::before { mask-image: none; }',
    ]) {
      expect(ground).toContain(`${guard}${rule}`);
      expect(system).toContain(rule);
    }
  });

  it("leaves no picture in forced colours, the frost in a sheet included", () => {
    const forced = /@media \(forced-colors: active\) \{(.*?\} )\}/.exec(ground)?.[1] ?? "";
    expect(forced).toContain('.app-backdrop[data-placement="shell"] { display: none; }');
    expect(forced).toContain("--octant-ground-frost: none;");
    // A sheet is made of pictures too, and a part that hides what scrolls under
    // it is a piece of one: here it is filled with a colour.
    expect(forced).toContain("--octant-page-sheet: var(--octant-stage-page);");
    expect(forced).toContain("--octant-side-sheet: var(--octant-ground-opaque);");
  });

  const GLASS =
    'html[data-octant-side-glass="true"]:not( [data-octant-reduced-transparency="true"]';
  const onGlass = rules.find(({ selector }) => selector.startsWith(GLASS));
  const PANELS = [
    ".sidebar-rail",
    ".sidebar",
    ".right-utility-dock",
    ".bottom-utility-panel",
    ".navigator-side-panel",
    ':where(.floating-environment[data-pinned="true"][data-placement="column"])',
  ];

  it("lifts every ink of the side panels on their glass, under each name the design system has for it", () => {
    const { inks } = sidePanels(["#082438", "#134562"], { mode: "dark", painted: {} });
    for (const role of Object.keys(inks))
      expect(onGlass?.body, role).toContain(`var(--octant-side-${role});`);
    // A name is worked out where it is declared, so one that the root gives a
    // role has to be said again here, or it keeps the ink of the page.
    const said = new Set(
      [...(onGlass?.body ?? "").matchAll(/(--[\w-]+):/g)].map(([, name = ""]) => name),
    );
    const bridge = flatten(read("styles/octant-bridge.css")).split(":root {")[1]?.split("}")[0];
    const named = [...(bridge ?? "").matchAll(/(--[\w-]+): var\((--[\w-]+)\);/g)];
    expect(named.length).toBeGreaterThan(20);
    expect(
      named.flatMap(([, name = "", role = ""]) =>
        said.has(role) && !said.has(name) ? [name] : [],
      ),
    ).toEqual([]);
    // One mixed from a quiet ink is such a name too, as a field's hint is. A float
    // and an artifact's picture stand on grounds of their own.
    const quiet =
      /var\(--(?:octant-text-(?:secondary|muted)|oct-(?:fg-2|muted|meta)|muted-foreground)\)/;
    const mixed = everyRule().flatMap(({ file, selector, body }) =>
      /^(?::root|html)\S*$/.test(selector) && !file.endsWith("octant.css")
        ? [...body.matchAll(/(--[\w-]+):([^;]*)/g)].flatMap(([, name = "", value = ""]) =>
            quiet.test(value) && !/^--(?:octant-float|artifact)-/.test(name) ? [name] : [],
          )
        : [],
    );
    expect(mixed).toContain("--oct-field-hint");
    expect(mixed.filter((name) => !said.has(name))).toEqual([]);
  });

  it("says a lifted name on the panels as Mono and a window out of front say it at the root", () => {
    for (const [state, sheet] of [
      ['[data-octant-style="mono"]', "styles/octant.css"],
      ['[data-octant-window-inactive="true"]', "styles/window-inactive.css"],
    ] as const) {
      const atRoot = everyRule().find(
        ({ file, selector }) =>
          file === sheet && /^(?:html)?:root\[[^\]]*\]$/.test(selector) && selector.endsWith(state),
      );
      const again = [...(atRoot?.body ?? "").matchAll(/(--[\w-]+): [^;]*;/g)].flatMap(
        ([declaration, name = ""]) => (onGlass?.body.includes(` ${name}:`) ? [declaration] : []),
      );
      expect(again.length, state).toBeGreaterThan(0);
      const onPanels = rules.find(({ selector }) =>
        selector.startsWith(`html:root${state} .shell`),
      );
      for (const declaration of again) expect(onPanels?.body, state).toContain(declaration);
      for (const panel of PANELS)
        expect(onPanels?.selector, state).toContain(/\.[\w-]+/.exec(panel)?.[0]);
    }
  });

  it("draws a file's mark at 3:1 on the glass of a light window and on a chosen row there, in every theme", () => {
    // On a page the mark is paler than its hue. The glass is darker than a page.
    expect(onGlass?.body).toContain("--file-mark-lift: 0;");
    const [, lift, chroma] =
      /--file-mark: oklch\(from var\(--hue\) calc\(l \+ var\(--file-mark-lift, ([\d.]+)\)\) calc\(c \* ([\d.]+)\) h\);/.exec(
        flatten(read("styles/colour.css")),
      ) ?? [];
    expect(Number(lift)).toBeGreaterThan(0);
    for (const { id } of THEME_PRESETS) {
      const tokens = resolveThemePresetTokens(id, "light");
      const painted = paintedRoles(tokens, workspaceSurfaces(tokens, "light"), "light");
      const { ground, inks } = sidePanels(["#93bdc2", "#f2fbf8"], { mode: "light", painted });
      const chosen = mixHex(ground, painted["text-strong"] ?? "", 0.12);
      for (const [role, hue] of Object.entries(inks)) {
        if (!role.startsWith("palette-")) continue;
        const { l, c, h } = hexToOklch(hue);
        const mark = parseHexColor(oklchToHex({ l, c: c * Number(chroma), h }));
        for (const under of [ground, chosen])
          expect(
            contrast(mark, parseHexColor(under)),
            `${role} in ${id} on ${under}`,
          ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("keeps an artifact's cards solid on the glass, and covers what stays in place while its tables scroll", () => {
    const inShell = (rest: string) =>
      rules.find(({ selector }) => selector === `.shell--app-backdrop.shell-frame ${rest}`)?.body;
    const panels = ":is(.right-utility-dock, .bottom-utility-panel)";
    const cards = inShell(`${panels} .canvas-view:not([data-look])`);
    expect(cards).toContain("--octant-card: var(--octant-card-surface);");
    expect(cards).toContain("--card: var(--octant-card);");
    expect(cards).toContain("--oct-surface: var(--octant-card);");
    // A look, and a document in a thread, have a page of their own.
    const ownPage =
      ".canvas-workspace-tab .canvas-view:not([data-look], .canvas-view--thread, .canvas-view--studio)";
    expect(inShell(ownPage)).toContain("--canvas-cover: var(--octant-page-sheet);");
    expect(inShell(`${panels} ${ownPage}`)).toContain(
      "--canvas-cover: var(--octant-pane-cover, none);",
    );
    // A slide has a page of its own too.
    const slide = everyRule().find(({ selector }) => selector === ".canvas-deck-slide");
    expect(slide?.body).toContain("--canvas-cover: none;");
  });

  it("fills what lies over other content beside the stage with the solid card, as the glass makes a tint of its other names", () => {
    // An artifact's cards are solid, a chart's readout among them. Settings and
    // Zen are never beside the stage.
    const apart = /^styles\/(?:canvas|settings|zen)|\.chart-tip/;
    const over = everyRule().filter(
      ({ file, selector, body }) =>
        /position: (?:absolute|fixed|sticky);/.test(body) && !apart.test(`${file} ${selector}`),
    );
    const filled = (name: string) =>
      over.filter(({ body }) =>
        new RegExp(`background(?:-color)?: [^;]*var\\(--(?:${name})[,)]`).test(body),
      );
    expect(filled("octant-card-surface").length).toBeGreaterThan(3);
    expect(
      filled("octant-card|card|oct-surface")
        .filter(({ body }) => !body.includes("var(--octant-pane-cover,"))
        .map(({ file, selector }) => `${selector} in ${file}`),
    ).toEqual([]);
  });

  it("lays the glass's tints and its lifted inks on the same panels, a pinned Environment too", () => {
    const tinted = everyRule().find(
      ({ file, selector }) =>
        file === "styles/octant-bridge.css" && selector.includes('data-octant-side-glass="true"'),
    );
    const listed = (selector = "") =>
      /:is\( ?(\.sidebar-rail, .*) ?\)$/.exec(selector)?.[1]?.trim().split(", ");
    expect(listed(onGlass?.selector)).toEqual(PANELS);
    expect(listed(tinted?.selector)).toEqual(PANELS);
    // Both go with the picture's transparency: neither is drawn where less is asked for.
    for (const selector of [onGlass?.selector, tinted?.selector])
      expect(selector).toContain('[data-octant-increased-contrast="true"]');
  });

  it("stands a pinned Environment on the panels' sheet up to the window's top edge, as its rows cannot be read on a picture", () => {
    const column = rules.find(({ selector }) =>
      selector.endsWith(
        '.workspace-pane__environment:has(> [data-pinned="true"][data-placement="column"])::before',
      ),
    );
    expect(column?.body).toContain("background: var(--octant-side-sheet);");
    expect(column?.body).toContain("inset: calc(-1 * var(--octant-stage-top, 0px)) 0 0;");
  });

  it("hides what scrolls under a part that stays with a piece of the panel's own sheet, and with its solid colour where there is none", () => {
    const covers = everyRule().flatMap(({ file, body }) =>
      [...body.matchAll(/var\(--(?:octant-pane-(?:cover|tone)|canvas-cover)([,)])/g)].map(
        ([, after]) => ({ file, fallback: after === "," }),
      ),
    );
    expect(covers.length).toBeGreaterThan(8);
    expect(covers.filter(({ fallback }) => !fallback)).toEqual([]);
    expect(onGlass?.body).toContain("--octant-pane-cover: var(--octant-side-sheet);");
  });

  it("keeps the glass window's own veil for a picture behind the message box, so it never takes a sheet's place", () => {
    const surface = flatten(read("styles/surface.css"));
    const veils = [...surface.matchAll(/([^{}]+)\{[^{}]*background: var\(--oct-stage-veil\)/g)].map(
      ([, selector = ""]) => selector.trim(),
    );
    expect(veils.length).toBeGreaterThan(0);
    for (const selector of veils)
      expect(selector).toContain(':has(> .app-backdrop[data-placement="welcome"])');
  });

  it("floats the rail over the stage's sheet, which runs on under it to the window's edge", () => {
    const under = rules.find(({ selector }) =>
      selector.endsWith('.shell--sidebar-rail > .app-backdrop[data-placement="shell"]::before'),
    );
    expect(under?.body).toContain("width: var(--oct-rail-w);");
    expect(under?.body).toContain("background: var(--octant-page-sheet);");
  });

  it("stands New thread's quiet words on glass over any ground, a landscape too", () => {
    const surface = flatten(read("styles/surface.css"));
    const system = flatten(read("styles/octant.css"));
    // A glow did not carry them over a bright picture (1.8:1). The glass is the
    // box's own, whose contrast is measured over every picture
    // (floatContrastContract.test.ts). Where the thread runs is on the box's
    // tray, which is that glass on every page.
    const words =
      ":is(.shell-frame:has(> .app-backdrop), .workspace[data-octant-scenery]) :is(.code-home__project-setup, .new-thread-foot__pill)";
    expect(system).toContain(
      `.follow-up-card, ${words} { --oct-meta: var(--octant-text-secondary); background-color: var(--oct-composer-tint); }`,
    );
    const glass =
      /:is\( \.composer-row\[data-start\], .*? \) \{ background-color: var\(--octant-foot-glass\); backdrop-filter: var\(--octant-foot-blur\); \}/.exec(
        system,
      )?.[0];
    expect(glass).toContain(words);
    expect(surface).toContain(`${words} { --octant-text-muted: var(--octant-text-secondary);`);
  });
});
