// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { WorkspaceTab } from "@octant/contracts/shell";
import { decodeAppBackground, DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { resolveAppBackground } from "@octant/domain/theme-policy";
import { parseHexColor, relativeLuminance, type RgbChannels } from "@octant/theme/color";
import { paintedRoles, workspaceSurfaces } from "@octant/theme/contrast";
import { DEFAULT_DARK_TOKENS, DEFAULT_LIGHT_TOKENS } from "@octant/theme/tokens";
import { afterAll, describe, expect, it } from "vitest";
import { PEAK_ALPHA } from "./appBackdropAscii";
import { throughGlass } from "./glassFilter.test-support";
import { clearPaintedWindow, coat, paintWindow, type Coat } from "./paintedWindow.test-support";
import { readingVeil, USUAL_VEIL } from "./readingVeil";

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
    "draws a tool's pane solid over a picture in $mode $glass, whose text has no veil of its own",
    ({ mode, glass }) => {
      const panes = paintWindow({ mode, glass, picture: true }).panes();
      for (const pane of [".dock-tile", ".bottom-utility-panel"]) {
        expect(panes.get(pane), pane).toMatch(
          /^(?:#[0-9a-f]{6}|linear-gradient\((#[0-9a-f]{6}), ?\1\))$/,
        );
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

  it("draws one glass float in the desktop app and in a browser, Thread info included", () => {
    // Electron draws a backdrop filter in a transparent window, over the
    // system's material too, so no rule of the desktop window's own makes a
    // float solid.
    const css = flatten(read("styles.css"));
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/--octant-float-(?:glass|blur):/.test(rule[2] ?? "")) continue;
      expect(rule[1]).not.toMatch(/data-octant-(?:desktop-window|host-vibrancy|native-host)/);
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

  it.each(MODES)("keeps the words on a float readable over any page behind it, in %s", (mode) => {
    const css = flatten(read("styles.css"));
    const block =
      mode === "dark"
        ? css
        : (/html\[data-octant-theme-mode="light"\] \{([^}]*)\}/.exec(css)?.[1] ?? "");
    const share = Number(
      /--octant-float-glass: color-mix\(in srgb, var\(--octant-float\) (\d+)%, transparent\);/.exec(
        block,
      )?.[1],
    );
    const blur = /--octant-float-blur: ([^;]+);/.exec(block)?.[1] ?? "";
    // Blurred past reading: a line of text is about 20px, so it becomes an even tone.
    expect(Number(/blur\((\d+)px\)/.exec(blur)?.[1])).toBeGreaterThanOrEqual(20);
    const tokens = mode === "dark" ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS;
    const popup = parseHexColor(workspaceSurfaces(tokens, mode).popup);
    const meta = mode === "dark" ? "text-secondary" : "text-muted";
    for (const page of [0, 255]) {
      const grey = throughGlass(blur, page);
      const ground = blend(popup, share, { r: grey, g: grey, b: grey });
      for (const ink of ["text-strong", "text-primary", "text-secondary", meta]) {
        expect(
          contrast(parseHexColor(tokens[ink]!), ground),
          `${ink} with ${String(page)} behind`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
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

  it("keeps the words in a person's message readable over the worst picture, with no blur to help them", () => {
    const css = flatten(read("styles/octant.css"));
    // The desktop window draws no blur, so the fill alone has to carry them.
    for (const rule of css.matchAll(/[^{}]*\.turn-user \.bubble[^{}]*\{([^}]*)\}/g)) {
      expect(rule[1], rule[0]).not.toMatch(/backdrop-filter|--oct-glass-(?:floor|thick)/);
    }
    const dense =
      /\.shell--app-backdrop \.turn-user \.bubble \{ background: color-mix\(in srgb, var\(--turn-bubble\) (\d+)%, transparent\); \}/.exec(
        css,
      )?.[1];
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
      const fill = blend(tinted, Number(dense), { r: picture, g: picture, b: picture });
      expect(
        contrast(color("--octant-text-primary"), fill),
        `${mode} with glass ${glass}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps a glass card and Zen's panes dense in the desktop window, which draws no blur", () => {
    // Not on a Zen ground the pane draws behind itself: a picture it blurs, or
    // a colour that is already smooth.
    const glass =
      /html\[data-octant-desktop-window="true"\]\s*:is\(\.zen-el, \.zen-bar, \.zen-pill, \[data-slot="card"\]\[data-variant="glass"\]\):not\(\s*\.zen-surface:is\(\[data-glass-ground="picture"\], \[data-glass-ground="smooth"\]\) \*\s*\)\s*\{([^}]*)\}/.exec(
        read("styles/octant.css"),
      )?.[1] ?? "";
    expect(
      Number(/var\(--octant-float\) (\d+)%, transparent/.exec(glass)?.[1]),
    ).toBeGreaterThanOrEqual(92);
    expect(glass).toContain("backdrop-filter: none;");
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

  it("draws Settings' sheet and a dialog over it solid, so nothing reads through their rows", () => {
    const css = read("styles/components.css");
    // Settings' rows read through every line of the thread rows editor at 66%.
    const overSheet =
      /\[data-octant-sheet-open="true"\]:not\([^)]*\)\s*\.octant-dialog__popup\.octant-dialog__popup \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(overSheet).toContain("background: var(--octant-float);");
    expect(overSheet).toContain("backdrop-filter: none;");
    // Under Glass the apps behind the window show through, and no blur in the
    // page reaches them.
    const sheet = /\.octant-sheet__popup\.octant-sheet__popup \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(sheet).toContain("background: var(--octant-float);");
    expect(sheet).toContain("backdrop-filter: none;");
    // The rule that thins a modal where a ground is drawn names the sheet too
    // and carries a mark more: the solid rule repeats that form, or the sheet
    // is thinned over a ground and the page's text reads through it.
    expect(css).toMatch(
      /\[data-octant-app-backdrop="true"\]:not\([^)]*\)\s*\.octant-sheet__popup\.octant-sheet__popup \{/,
    );
  });

  it("keeps a picture behind the window out of a modal's text", () => {
    const dense =
      /\[data-octant-app-backdrop="true"\]:not\([^)]*\)\s*:is\(\.octant-sheet__popup, \.octant-dialog__popup\)\s*\{([^}]*)\}/.exec(
        read("styles/components.css"),
      )?.[1] ?? "";
    expect(
      Number(/var\(--octant-float\) (\d+)%, transparent/.exec(dense)?.[1]),
    ).toBeGreaterThanOrEqual(92);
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
    const fallbacks = [
      ...read("styles/surface.css").matchAll(/var\(--octant-reading-surface-keep, (\d+)%\)/g),
    ].map((match) => Number(match[1]));
    expect(new Set(fallbacks)).toEqual(new Set([USUAL_VEIL]));
  });

  it("keeps a tool's pane solid beside a start screen and under a ground that runs behind everything", () => {
    const solid = flatten(read("styles/surface.css"))
      .split(
        `.shell--app-backdrop.shell-frame :is(.right-utility-dock, .bottom-utility-panel), ${START_SCREEN} :is(.right-utility-dock, .bottom-utility-panel) {`,
      )[1]
      ?.split("}")[0];
    expect(solid).toContain("--octant-panel-surface: var(--octant-panel-opaque);");
    expect(solid).toMatch(/--octant-pane-fill: [^;]*var\(--octant-panel-surface\)/);
    // No see-through fill and no blur stands in for it.
    expect(solid).not.toMatch(/transparent|backdrop-filter/);
    expect(read("styles/dock.css")).toMatch(
      /\.dock-tile \{[^}]*background: var\(--octant-pane-fill\);/,
    );
    expect(read("styles/shell.css")).toMatch(
      /\.bottom-utility-panel \{[^}]*background: var\(--octant-pane-fill\);/,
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
    // A wash of the sidebar's own colour lies over the picture there...
    const wash =
      /\.app-backdrop\[data-placement="shell"\]::after \{([^}]*)\}/.exec(surface)?.[1] ?? "";
    expect(wash).toMatch(
      /color-mix\( ?in srgb, var\(--octant-ground-opaque\) var\(--octant-sidebar-keep\), transparent ?\)/,
    );
    // ...and under Glass, where that would be a second coat, the picture itself is thinned.
    const glass =
      /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar:not\( \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\] > \* \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(glass).toContain("calc(100% - var(--octant-sidebar-keep))");
  });

  it("thins a picture behind the rail while the sidebar is hidden, and takes it away there where transparency is reduced", () => {
    // Outside the blocks that a request for less transparency switches off: the
    // sidebar's keep is 100% there, so the mask leaves none of the picture under
    // the rail, where the panes beside it are already solid.
    const wide =
      /@media \(min-width: 681px\) \{( \.shell-frame > \.app-backdrop:is.*?\} )\} /.exec(
        flatten(read("styles/surface.css")),
      )?.[1] ?? "";
    const rail =
      / \.shell--sidebar-rail\.shell-frame > \.app-backdrop\[data-placement="shell"\] > \* \{([^}]*)\}/.exec(
        wide,
      )?.[1] ?? "";
    expect(rail).toMatch(/mask-image: [^;]*calc\(100% - var\(--octant-sidebar-keep\)\)/);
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
    expect(surface).toContain(`${frame} :is(.right-utility-dock, .bottom-utility-panel),`);
  });

  it("keeps a picture clear of a quiet Home's words, wherever the page says they are", () => {
    const over =
      flatten(read("home/home-ground.css"))
        .split(" .app-backdrop[data-over] {")[1]
        ?.split("}")[0] ?? "";
    const mask = /mask-image: ([^;]*);/.exec(over)?.[1] ?? "";
    expect(mask).toContain("transparent var(--oct-home-left) var(--oct-home-right)");
    expect(mask).toContain("transparent var(--oct-home-end)");
  });

  it("draws the Appearance preview's ground through the workspace's own ramps, so it shows what the window will", () => {
    const settings = flatten(read("styles/settings.css"));
    expect(settings).toMatch(
      /\.settings-appearance-preview__conversation \.app-backdrop > \* \{ mask-image: [^;]*var\(--oct-ground-fade\)/,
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

  it.each(MODES)("reads the quietest ink over the ASCII field's strongest letter in %s", (mode) => {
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
    const ink = parseHexColor(roles["text-primary"] ?? "");
    const letter = blend(ink, PEAK_ALPHA * (100 - keep), parseHexColor(surfaces.base));
    expect(contrast(parseHexColor(muted), letter)).toBeGreaterThanOrEqual(4.5);
  });

  it("shows no ground through the stage where transparency is reduced or contrast increased", () => {
    const rules = clearing();
    expect(rules.length).toBeGreaterThan(0);
    // The system's own request is the block they stand in.
    for (const rule of rules) expect(rule.startsWith(`${GUARD} `), rule).toBe(true);
  });

  it("clears the stage's fill under the pages that lay a veil, and no others, so no page's text stands on a bare ground", () => {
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

  it("lays a veil under every pane but a start screen, a new kind included", () => {
    const open = /\.shell--app-backdrop\.shell-frame :is\( \.workspace-pane:not\(([^)]*)\), /.exec(
      flat(read("styles/surface.css")),
    )?.[1];
    expect([...kindsIn(open ?? "")].sort()).toEqual(
      Object.entries(STANDS_ON)
        .filter(([, stands]) => stands === "ground")
        .map(([kind]) => kind)
        .sort(),
    );
  });

  it("steps the meta ink up over a picture, on a page, in Settings, in a transcript and in the sidebar", () => {
    const surface = flat(read("styles/surface.css"));
    // A dark picture greys a light page under the meta ink's 4.5:1, and an
    // opaque window's transcript with it; Glass has stepped its times up.
    const lifted = [
      ...surface.matchAll(
        /([^{}]*) \{ --octant-text-muted: var\(--octant-text-secondary\); --oct-meta: var\(--octant-text-secondary\); \}/g,
      ),
    ].map(([, selector = ""]) => selector);
    const pages = lifted.find((selector) => selector.includes(".settings-layer")) ?? "";
    expect(pages).toContain(".primary-workspace-layer > :not(.workspace)");
    expect(pages).toContain(".transcript-scroll");
    // A picture greys the sidebar over it too, whichever setting put it there.
    const sidebar =
      lifted.find((selector) => selector.includes(":is(.sidebar-rail, .sidebar)")) ?? "";
    const [behindStart = "", behindEverything = ""] = sidebar.split(
      ".shell--app-backdrop-sidebar.shell-frame:not(",
    );
    for (const kind of ["photo", "builtin"]) {
      expect(behindStart).toContain(`[data-octant-app-backdrop="${kind}"]`);
    }
    // The ASCII field alone is too faint to grey anything.
    expect(behindEverything).toContain(
      ':has(> .app-backdrop:not([data-octant-app-backdrop="characters"]))',
    );
  });

  it("lays a strip of the page under New thread's quiet line over any ground, and steps its ink up over a picture", () => {
    const surface = flat(read("styles/surface.css"));
    // A glow did not carry it over a bright picture (1.8:1).
    const strip =
      /\.shell-frame:has\(> \.app-backdrop\) :is\(\.composer-row\[data-start\], \.code-home__project-setup\)::before \{[^}]*background: color-mix\( ?in srgb, var\(--octant-veil-surface, var\(--octant-stage-page\)\) (\d+)%, transparent ?\);/.exec(
        surface,
      )?.[1];
    expect(Number(strip)).toBeGreaterThanOrEqual(USUAL_VEIL);
    expect(surface).toContain(
      '.shell-frame:has(> .app-backdrop:not([data-octant-app-backdrop="characters"])) .composer-row[data-start] { --octant-text-muted: var(--octant-text-secondary); --oct-meta: var(--octant-text-secondary); }',
    );
  });
});
