import { THEME_PRESETS } from "@octant/theme";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const styles = join(process.cwd(), "src");
const read = (name: string): string => readFileSync(join(styles, name), "utf8");
const flatten = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");

describe("window glass", () => {
  it("paints the window's ground once, with the rail and the list read on it, and lays the sheet one small veil over it", () => {
    const shell = flatten(read("styles/shell.css"));
    const rule = /\.shell\.shell--material-translucent \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    const strong =
      /\.shell\.shell--material-translucent\[data-octant-sidebar-vibrancy="strong"\] \{([^}]*)\}/.exec(
        shell,
      )?.[1] ?? "";
    // The ground is the coat and what the list used to be read on over it, as
    // one colour, and the sheet is one step over that. The theme provider writes
    // both per level; the fallbacks are what it writes for the dark defaults.
    for (const [level, body, ground] of [
      ["subtle", rule, "86.4"],
      ["strong", strong, "78.02"],
    ] as const) {
      expect(body).toContain(
        `--octant-window-surface: var( --octant-workspace-ground-${level}, color-mix(in srgb, var(--octant-workspace) ${ground}%, transparent) );`,
      );
      expect(body).toContain(
        `--octant-sheet-veil: var( --octant-workspace-sheet-veil-${level}, color-mix(in srgb, var(--octant-workspace) 14%, transparent) );`,
      );
    }
    for (const surface of ["sheet", "stage"]) {
      expect(rule).toContain(`--octant-${surface}-surface: transparent;`);
    }
    expect(rule).toContain("--octant-panel-surface: var(--octant-sheet-veil);");
    // Nothing outside the sheet takes the veil: the panel surface above is its
    // one reader, so the rail and the list are the ground alone.
    const readers = shell.match(/var\(--octant-sheet-veil/g) ?? [];
    expect(readers).toHaveLength(1);
    expect(shell).not.toContain(".sidebar::before");
    // Where the sheet steps aside for the window's controls the veil is cut
    // away, so what is under them is the window's one ground. The ground painted
    // over the sheet there would be a second, and read as a darker patch.
    expect(shell).toMatch(
      /\.shell-frame > \.workspace-layer \{[^}]*mask: var\(--octant-sheet-shape, none\);/,
    );
    for (const [, body = ""] of shell.matchAll(/notch-line[^{]*\{([^}]*)\}/g)) {
      expect(body).not.toMatch(/background|box-shadow|backdrop-filter/);
    }
    // A bar inside the sheet takes next to nothing over the veil, so it does
    // not read as a second, darker coat.
    expect(rule).toContain("--octant-bar-keep: 90%;");
    // The sheet's edge on glass is 12% of the ink over the ground.
    expect(rule).toContain("--octant-pane-line-ink: 12%;");
    expect(rule).toContain("--octant-pane-line-under: transparent;");
  });

  it("keeps half a coat under a start screen's picture, and reads a page over a picture on a veil of the ground", () => {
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
    // A page's own veil makes up for what the sheet's smaller step lets through.
    // It is set on the page's column, where the shell's resets do not reach, so
    // it is never set where less transparency or more contrast was asked for.
    expect(shell).toContain(
      '@media (prefers-reduced-transparency: no-preference) { html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"]) .shell.shell--material-translucent .primary-workspace-layer { --octant-veil-surface: var(--octant-window-surface); } }',
    );
    expect(shell.match(/--octant-veil-surface: var\(--octant-window-surface\);/g)).toHaveLength(1);
  });

  it("draws Home's tiles flat with a hairline and never frosted under Glass", () => {
    const shell = read("styles/shell.css").replace(/\s+/g, " ");
    const surface = read("styles/surface.css").replace(/\s+/g, " ");
    const root = read("styles.css");
    const board = read("home/board/home-board.css");
    // Home's tiles are flat on the sheet (maintainer decision, 2026-12-03): no
    // rule dresses a tile, and no frost is defined for any other rule to ask for.
    for (const css of [shell, surface, root, board]) {
      expect(css).not.toContain("--octant-frost");
      expect(css).not.toMatch(/\.home-tile[^{]*\{[^}]*(backdrop-filter|box-shadow)/);
    }
    // The tile is the one in-page card, whose edge is a hairline that takes
    // no room and which draws no frost of its own.
    expect(read("home/board/HomeTile.tsx")).toContain('className="home-tile octant-card"');
    const card = read("styles/components.css")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    expect(card).toMatch(
      /\.octant-card \{[^}]*outline: 1px solid var\(--oct-hairline\); outline-offset: -1px;/,
    );
    expect(card).not.toMatch(/\.octant-card[^{]*\{[^}]*(backdrop-filter|box-shadow: var)/);
    // New thread's suggestions are the plain chips of every start screen,
    // flat on the sheet.
    expect(shell).not.toContain("code-home__suggestions");
    expect(surface).toContain(".start-suggestions {");
    // Every tile on Home is the ordinary one in the markup.
    for (const component of [
      "board/HomeBoard.tsx",
      "board/HomeTile.tsx",
      "HomePage.tsx",
      "CodeHomeActivity.tsx",
    ]) {
      expect(read(`home/${component}`)).not.toContain('variant="glass"');
    }
  });

  it("stands the rail and the list on a ground one step under the sheet, in every theme", () => {
    const shell = read("styles/shell.css")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    // One ground for the whole window, said once for each mode: no second,
    // darker step for a frame round the sheet.
    const grounds = [...shell.matchAll(/--octant-ground-opaque: ([^;]+);/g)].map(
      (match) => match[1],
    );
    expect(grounds).toEqual([
      "color-mix( in srgb, var(--octant-workspace) 35%, var(--octant-sidebar-opaque) )",
      "color-mix( in srgb, var(--octant-sidebar-opaque) 97%, var(--octant-text-strong) )",
    ]);
    const mix = (a: string, share: number, b: string) =>
      [1, 3, 5].map((at) =>
        Math.round(
          Number.parseInt(a.slice(at, at + 2), 16) * share +
            Number.parseInt(b.slice(at, at + 2), 16) * (1 - share),
        ),
      );
    const tone = (value: ReadonlyArray<number>) => value.reduce((sum, channel) => sum + channel, 0);
    for (const preset of THEME_PRESETS) {
      for (const mode of ["dark", "light"] as const) {
        const tokens = preset.tokens[mode];
        if (tokens === undefined) continue;
        const role = (name: string) => tokens[name] ?? "";
        const ground =
          mode === "dark"
            ? mix(role("workspace"), 0.35, role("sidebar"))
            : mix(role("sidebar"), 0.97, role("text-strong"));
        const sheet = mix(role("workspace"), mode === "dark" ? 0.98 : 0.995, role("text-strong"));
        // The sheet is lighter than what it lies on, on a true-black page too.
        expect(tone(sheet), `${preset.id} ${mode}`).toBeGreaterThan(tone(ground));
        if (preset.id !== mode) continue;
        // The design's pair, at the default theme.
        expect(ground).toEqual(mode === "dark" ? [0x14, 0x14, 0x14] : [0xf3, 0xf3, 0xf3]);
        expect(sheet).toEqual(mode === "dark" ? [0x1e, 0x1e, 0x1e] : [0xfe, 0xfe, 0xfe]);
      }
    }
  });

  it("gives reduced transparency and increased contrast the Glass-off sheet, line and ground", () => {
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
      expect(rule).toContain("--octant-panel-surface: var(--octant-panel-opaque);");
      // Clearing these drops the veil and the glass line, so the sheet is its
      // opaque colour and the line is the Glass-off share mixed into it; a bar
      // takes its own step again, and a pane's veil is the sheet rather than
      // the coat, which is the ground's colour here.
      for (const token of [
        "sheet-veil",
        "pane-line-ink",
        "pane-line-under",
        "bar-keep",
        "veil-surface",
      ]) {
        expect(rule).toContain(`--octant-${token}: initial;`);
      }
    }
    // The ground is declared for every material, so it carries into both
    // fallbacks, and increased contrast keeps its strong line. Neither gives the
    // sidebar a fill.
    expect(shell).not.toMatch(/shell--material-opaque[^{]*\{[^}]*--octant-ground-opaque/);
    expect(shell).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.shell\.shell-frame \{\s*--octant-pane-line: var\(--octant-border-strong\);/,
    );
  });

  it("gives meta the secondary ink under Glass and idle thread titles the reading ink, so the two steps stay apart", () => {
    // The thin-Glass attribute used to stand in for this; the stylesheet now
    // states it directly.
    const shell = flatten(read("styles/shell.css"));
    const glass =
      /html\[data-octant-host-vibrancy="active"\]\s*:is\(\s*\.shell\.shell--material-translucent[^{]*\{([^}]*)\}/.exec(
        shell,
      )?.[1] ?? "";
    expect(glass).toContain("--oct-meta: var(--octant-text-secondary);");
    expect(glass).not.toContain("--octant-text-secondary: var(--octant-text-primary)");
    const idle =
      /html\[data-octant-host-vibrancy="active"\]\s*:where\([^{]*\.sidebar-navigation__thread\[data-idle="true"\]:not\(\[aria-current="page"\]\)\s*\.sidebar-navigation__thread-title\s*\{([^}]*)\}/.exec(
        shell,
      )?.[1] ?? "";
    expect(idle).toContain("color: var(--oct-fg);");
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

  it("draws a float on host glass dense and without a backdrop filter", () => {
    const css = read("styles.css");
    const rule =
      /html\[data-octant-host-vibrancy="active"\]:not\([^)]*\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("var(--octant-float) 96%, transparent");
    expect(rule).toContain("--octant-float-blur: none;");
  });

  it("lights no surface's top edge under Glass: a composer notice and the activity overlay draw no lit line, as a menu draws none", () => {
    const css = read("styles.css");
    const glass =
      /html\[data-octant-host-vibrancy="active"\]:not\(([^)]*)\)\s*\{([^}]*)\}/.exec(css) ?? [];
    expect(glass[1]).toContain('[data-octant-reduced-transparency="true"]');
    expect(glass[1]).toContain('[data-octant-increased-contrast="true"]');
    // After the menus lost their lit edge (2026-12-09), a composer notice
    // still lit its top line under Glass and read as the glass the product
    // had dropped. No slot for that line is left to light.
    expect(css).not.toContain("--octant-float-rim");
    for (const pop of css.matchAll(/--octant-shadow-pop:\s*([^;]*);/g)) {
      expect(pop[1]).not.toContain("inset");
    }
    // A composer notice floats on its own soft shadow alone.
    const notice =
      /\.callout\.composer-notice,\s*\.thread-column > \.callout\s*\{([^}]*)\}/.exec(
        read("styles/octant.css"),
      )?.[1] ?? "";
    expect(notice).toContain("box-shadow: var(--oct-shadow-float);");
    expect(notice).not.toMatch(/inset|\brim\b/);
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

  it("draws a float dense and without a backdrop filter in the desktop app whether Glass is on or off, full screen included", () => {
    // Keyed on the desktop window's mark, not the titlebar inset's, which drops
    // in macOS full screen; the window draws no backdrop filter there either.
    const css = read("styles.css");
    const rule =
      /html\[data-octant-desktop-window="true"\]:not\(\[data-octant-host-vibrancy="active"\]\)\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(rule).toContain("var(--octant-float) 96%, transparent");
    expect(rule).toContain("--octant-float-blur: none;");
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

  it("lets the background shine through the composer and keeps user bubbles legible in the desktop app, with no blur", () => {
    const css = read("styles/octant.css");
    const bubble =
      /html\[data-octant-desktop-window="true"\]:not\([\s\S]*?\)\s*\.shell--app-backdrop\s*\.turn-user\s*\.bubble\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(bubble).toContain("color-mix(in srgb, var(--octant-card) 84%, transparent)");
    expect(bubble).toContain("backdrop-filter: none;");
    const desktopComposer =
      /html\[data-octant-desktop-window="true"\]:not\([\s\S]*?\)\s*\.shell--app-backdrop:not\(\.shell--material-translucent\)\s*:is\(\.thread-composer__surface, \.composer:not\(\.composer--carded\)\)\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(desktopComposer).toContain("color-mix(in srgb, var(--octant-card) 72%, transparent)");
    expect(desktopComposer).toContain("backdrop-filter: none;");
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
    // Under Glass, the composer stays softly translucent without backdrop blur.
    const wash =
      /\.shell--material-translucent\s*:is\(\.thread-composer__surface, \.composer:not\(\.composer--carded\)\) \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(wash).toContain("color-mix(in srgb, var(--octant-card) 68%, transparent)");
    expect(wash).toContain("backdrop-filter: none;");
    expect(read("styles/octant-bridge.css")).toMatch(
      /--octant-control: color-mix\(in srgb, var\(--octant-text-strong\) 7%, transparent\);/,
    );
  });

  it("lets the glass through the composer's notices only under Glass with no ground, and draws a card that asks as a dense float everywhere", () => {
    const css = read("styles/components.css").replace(/\s+/g, " ");
    const rule =
      /html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\) \.shell--material-translucent:not\(\.shell--app-backdrop\) :is\(\.callout\.composer-notice, \.thread-column > \.callout\) \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    // Half of an opaque step, so the glass shows through a notice at about half
    // the pane's share, and no blur.
    expect(rule).toMatch(/\) 50%, transparent \)/);
    expect(rule).not.toContain("backdrop-filter");
    // A card that asks is drawn as the composer's box is, flat with the
    // hairline, and keeps the float token everywhere (96% in the desktop app,
    // with Glass on and off, over a ground and not), never the see-through
    // fill. The material's own rule, after a comment, not a list that names
    // the card.
    const card = /\*\/ \.ask-card:not\(\.canvas-choice \*\) \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(card).toContain("background: var(--octant-float-glass);");
    expect(card).toContain("box-shadow: none;");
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
    const softened = String.raw`html:not\(([^)]*)\):is\(\s*:has\(\.octant-sheet__popup\[data-open\]\),\s*\[data-octant-native-host="true"\]:has\(\.octant-dialog__popup\[data-open\]\)\s*\)\s*\.shell-frame\s*:is\(([^)]*)\)\s*\{([^}]*)\}`;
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
    expect(css.match(/\.octant-sheet__popup\[data-open\]/g) ?? []).toHaveLength(3);
    // The sheet is not one of the layers blurred behind a dialog, so a dialog
    // opened over it cannot be the thinned fill: Settings' rows read through
    // every line of the thread rows editor at 66%.
    const overSheet =
      /:has\(\.octant-sheet__popup\[data-open\]\)\s*\.octant-dialog__popup\.octant-dialog__popup \{([^}]*)\}/.exec(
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
      /:has\(\.shell-frame > \.app-backdrop\)\s*\.octant-sheet__popup\.octant-sheet__popup \{/,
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
      /:has\(\.shell-frame > \.app-backdrop\)\s*:is\(\.octant-sheet__popup, \.octant-dialog__popup\)\s*\{([^}]*)\}/.exec(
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
    // Sidebar-only transparency tints only the window ground behind the
    // sidebar/rail and leaves the workspace sheet opaque.
    const sidebarOnly = /\.shell\.shell--sidebar-translucent \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(sidebarOnly).toContain("--octant-window-surface: var(");
    expect(sidebarOnly).toContain("--octant-sidebar-translucent");
    expect(sidebarOnly).not.toContain("--octant-sheet-surface");
    expect(shell).toMatch(
      /@media \(prefers-reduced-transparency: reduce\) \{\s*:is\([\s\S]*?\.shell\.shell--sidebar-translucent[\s\S]*?\) \{[^}]*--octant-window-surface: var\(--octant-ground-opaque\);/,
    );
    expect(read("styles/octant-bridge.css")).toContain(
      'html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"])',
    );
  });

  it("keeps the ground subtle behind threads and sidebar text, and opaque under reduced transparency and increased contrast", () => {
    const shell = read("styles/shell.css");
    // A thread pane keeps a uniform 82% veil so the background shows smoothly
    // with no center-column seam; the sidebar keeps 90% for crisp row text.
    const keep = /--octant-reading-surface-keep:\s*(\d+)%;/.exec(shell)?.[1];
    expect(Number(keep)).toBe(82);
    const sidebarKeep = /--octant-sidebar-keep:\s*(\d+)%;/.exec(shell)?.[1];
    expect(Number(sidebarKeep)).toBeGreaterThanOrEqual(90);
    expect(read("styles/surface.css")).toMatch(
      /--octant-thread-veil: color-mix\(\s*in srgb,\s*var\(--octant-veil-surface, var\(--octant-sheet-page\)\)\s*var\(--octant-reading-surface-keep, 82%\),\s*transparent\s*\);/,
    );
    expect(shell).toMatch(
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.shell, \.shell\[data-octant-sidebar-vibrancy\]\) \{[^}]*--octant-reading-surface-keep: 100%;/,
    );
    // The list has no fill of its own, so where a picture runs under it the
    // ground's colour lies over the picture everywhere outside the sheet.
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
    const start = ".shell-frame:has(main.workspace[data-octant-start-only]:not([hidden]))";
    // The stage's own fill is the one thing a start screen clears.
    expect(surface).toContain(`${start} > .workspace-layer::before {\n  background: transparent;`);
    // The dock and the bottom panel carry an opaque pane colour of their own,
    // beside a start screen and under a ground that runs behind everything.
    const solid =
      /\.shell--app-backdrop\.shell-frame :is\(\.right-utility-dock, \.bottom-utility-panel\),\s*\.shell-frame:has\(main\.workspace\[data-octant-start-only\]:not\(\[hidden\]\)\)\s*:is\(\.right-utility-dock, \.bottom-utility-panel\) \{([^}]*)\}/.exec(
        surface,
      )?.[1];
    expect(solid).toBeDefined();
    expect(solid).toMatch(
      /--octant-panel-surface: color-mix\(\s*in srgb,\s*var\(--octant-workspace\) 98%,\s*var\(--octant-text-strong\)\s*\);/,
    );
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
    const rule =
      /\.shell-frame:has\(main\.workspace\[data-octant-start-only\]:not\(\[hidden\]\)\)\s*\.right-utility-dock::before \{([^}]*)\}/.exec(
        read("styles/surface.css"),
      )?.[1];
    expect(rule).toBeDefined();
    expect(rule).toMatch(/background: var\(--octant-pane-fill\);/);
    expect(rule).not.toMatch(/backdrop-filter/);
  });

  it("gives a ground that is scoped to the stage the sheet's own shape", () => {
    const surface = flatten(read("styles/surface.css"));
    const shape =
      /@media \(min-width: 681px\) \{ \.shell-frame > \.app-backdrop:is\(\[data-placement="welcome"\], \[data-placement="shell"\]\) \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(shape).toContain("top: var(--octant-panel-gap-top);");
    expect(shape).toContain("right: var(--octant-sheet-right);");
    expect(shape).toContain("bottom: var(--octant-panel-gap);");
    expect(shape).toContain("left: var(--octant-sheet-left);");
    expect(shape).toContain("border-radius: var(--oct-radius-md);");
    // The notch included, from the one definition the stage is cut by, so the
    // picture cannot show behind the window's controls.
    expect(shape).toContain("mask: var(--octant-sheet-shape, none);");
    expect(read("styles/shell.css").match(/--octant-sheet-shape:/g)).toHaveLength(1);
    expect(surface).not.toContain("--octant-sheet-shape:");
    // It lies on the sheet's colour, so the sheet is still a step over the
    // ground around it where the picture is dark or has faded out. Under Glass
    // it lays none.
    expect(shape).toContain("--oct-ground-page: var(--octant-sheet-page);");
    expect(surface).toMatch(
      /\.shell--material-translucent\.shell-frame > \.app-backdrop:is\([^)]*\) \{ --oct-ground-page: transparent; \}/,
    );
    // The headers and the window's controls stand on the sheet's top row, so
    // the picture comes in from the list's whisper at the sheet's top edge to a
    // fifth under the row, with no flat strip that would draw the row as a band.
    const head = /--oct-ground-head: linear-gradient\(([\s\S]*?)\);/.exec(shape)?.[1] ?? "";
    expect(head).toContain(
      "to bottom, color-mix(in srgb, currentColor calc(100% - var(--octant-sidebar-keep)), transparent), color-mix(in srgb, currentColor 20%, transparent) var(--oct-pane-header-h),",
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

  it("runs a ground that goes under the sidebar from the window's own edges, unframed, with the sheet cut out of what quiets it", () => {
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
      /\.shell-frame:not\(\.shell--sidebar-collapsed, \.shell--material-translucent\) > \.app-backdrop\[data-placement="welcome"\], \.shell--app-backdrop-sidebar\.shell-frame:not\(\.shell--material-translucent\) > \.app-backdrop\[data-placement="shell"\] \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(under).toContain("inset: 0;");
    expect(under).toContain("border-radius: 0;");
    expect(under).toContain("--oct-ground-under: var(--octant-sheet-left);");
    // The hole is the sheet's box and corners, so no square corner of the
    // picture shows outside the sheet and no edge shows beside the rail.
    const hole =
      /\.shell--app-backdrop-sidebar\.shell-frame:not\(\.shell--material-translucent\) > \.app-backdrop\[data-placement="shell"\]::after \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(hole).toContain(
      "inset: var(--octant-panel-gap-top) var(--octant-sheet-right) var(--octant-panel-gap) var(--octant-sheet-left);",
    );
    expect(hole).toContain("border-radius: var(--oct-radius-md);");
    // A shadow is cast by a box, so the notch is washed on its own: the ground's
    // colour once, in the hole that shadow leaves and everywhere but the sheet.
    const cut =
      /\.shell--app-backdrop-sidebar\.shell-frame:not\(\.shell--material-translucent\) > \.app-backdrop\[data-placement="shell"\]::before \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(cut).toContain(/inset: [^;]*;/.exec(hole)?.[0]);
    expect(cut).toContain("border-radius: var(--oct-radius-md);");
    const wash =
      /color-mix\( ?in srgb, var\(--octant-ground-opaque\) var\(--octant-sidebar-keep\), transparent ?\)/;
    expect(hole).toMatch(wash);
    expect(cut).toMatch(wash);
    expect(cut).toContain(
      "mask: linear-gradient(currentColor, currentColor) exclude, var(--octant-sheet-shape, linear-gradient(currentColor, currentColor));",
    );
    // Under Glass a wash of the ground would be a second coat, so there the
    // picture itself is masked down under the sidebar.
    const glass =
      /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar > \.app-backdrop\[data-placement="shell"\] > \* \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(glass).toContain(
      "color-mix(in srgb, currentColor calc(100% - var(--octant-sidebar-keep)), transparent) var(--octant-sheet-left)",
    );
    expect(glass).not.toContain("box-shadow");
    // The notch is cut from that picture by the same shape, which lies in the
    // sheet's box: the ground starts at the window's edge, and says so by its
    // padding.
    const reach =
      /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar > \.app-backdrop\[data-placement="shell"\] \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(reach).toContain("padding-left: var(--octant-sheet-left);");
    expect(reach).toMatch(/mask: [^;]*, var\(--octant-sheet-shape, /);
  });

  it("runs a start screen's one ground under the sidebar only with the window opaque and the sidebar open", () => {
    const surface = read("styles/surface.css");
    // One layer in the frame, shown only while a start screen is open, never a second copy.
    expect(surface).not.toContain('data-placement="sidebar"');
    expect(surface).toMatch(
      /\.shell-frame:has\(main\.workspace\[data-octant-start-only\]:not\(\[hidden\]\)\)\s*> \.app-backdrop\[data-placement="welcome"\] \{[^}]*display: block;/,
    );
    expect(surface.match(/--oct-ground-under: var\(--octant-sheet-left\);/g)).toHaveLength(1);
    expect(surface).toMatch(
      /\.shell-frame:not\(\.shell--sidebar-collapsed, \.shell--material-translucent\)\s*> \.app-backdrop\[data-placement="welcome"\],[^{]*\{[^}]*--oct-ground-under: var\(--octant-sheet-left\);/,
    );
    expect(surface).toMatch(
      /\.app-backdrop\[data-placement="welcome"\] \{[^}]*--oct-ground-under: 0px;/,
    );
  });

  it("fades a start screen's ground from full strength at 55% of the stage to nothing at its foot, on dark and light alike", () => {
    const surface = read("styles/surface.css");
    const rule = /\.app-backdrop\[data-placement="welcome"\] \{([^}]*?)display: none;/.exec(
      surface,
    );
    const fade =
      /--oct-ground-fade: linear-gradient\(([\s\S]*?)\);/.exec(rule?.[1] ?? "")?.[1] ?? "";
    expect(fade).toMatch(/to bottom,\s*currentColor 55%/);
    expect(fade).toMatch(/transparent 100%\s*$/);
    // One ramp for both pages: no light-mode override that ends the fade sooner.
    expect(surface).not.toMatch(
      /data-octant-theme-mode="light"\] \.app-backdrop\[data-placement="welcome"\]/,
    );
  });
});

describe("the ground behind a thread and Home", () => {
  const flat = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
  const threadPane =
    '.workspace-pane:is([data-surface-kind="thread"], [data-surface-kind="side-chat"])';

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
    expect(surface).not.toContain(threadPane);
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

  it("clears the pane fill under a thread or a start screen over a ground, but not under a page, beside a tool pane, or where transparency is reduced", () => {
    const surface = flat(read("styles/surface.css"));
    const clear =
      /@media \(prefers-reduced-transparency: no-preference\) \{ html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\) \.shell--app-backdrop\.shell-frame:has\( (\.workspace-pane:is\([^)]*\)) \):not\( :has\( \.primary-workspace-layer > :is\(([^)]*)\) \), :has\( \.workspace-pane:not\(([^)]*)\) \) \) > \.workspace-layer::before \{ background: transparent; \}/.exec(
        surface,
      );
    // A start screen too: with the ground behind everything, the opaque fill
    // hid it on Code Home while the Start screens setting showed it.
    expect(clear?.[1]).toBe(
      '.workspace-pane:is( [data-surface-kind="thread"], [data-surface-kind="side-chat"], [data-surface-kind="welcome"], [data-surface-kind="draft-thread"] )',
    );
    expect(clear?.[2]).toContain(".agents-center-layer");
    // Any pane that is not a thread or a start screen keeps the solid fill.
    expect(clear?.[3]?.trim()).toBe(
      '[data-surface-kind="welcome"], [data-surface-kind="draft-thread"], [data-surface-kind="thread"], [data-surface-kind="side-chat"]',
    );
  });

  it("draws every pane's veil in the colour of what it lies on, the sheet's own or the coat's under Glass, at the reading keep", () => {
    const surface = flat(read("styles/surface.css"));
    expect(surface).toContain(
      '@media (prefers-reduced-transparency: no-preference) { html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"]) .shell--app-backdrop.shell--material-translucent.shell-frame .workspace-pane:not([data-surface-kind="welcome"], [data-surface-kind="draft-thread"]) { --octant-veil-surface: var(--octant-workspace); } }',
    );
    expect(surface).toContain(
      "--octant-thread-veil: color-mix( in srgb, var(--octant-veil-surface, var(--octant-sheet-page)) var(--octant-reading-surface-keep, 82%), transparent );",
    );
  });

  it("lifts New thread's foot line off the ground with the question's glow, and gives none to Home's tiles, whose page hides the ground", () => {
    const surface = flat(read("styles/surface.css"));
    const glowed =
      /\.shell--app-backdrop\.shell-frame :is\(([^)]*(?:\([^)]*\))?[^)]*)\) \{ text-shadow:/.exec(
        surface,
      )?.[1] ?? "";
    expect(glowed).toContain(".welcome__question");
    expect(glowed).toContain(".new-thread-foot");
    expect(glowed).not.toContain(".home-tile");
  });

  it("keeps the ground at its own strength behind a thread and a start screen under Glass, and steps it down only under a destination page", () => {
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
    const stepDown = [
      ...surface.matchAll(
        /([^{}]*) > \.app-backdrop\[data-placement="shell"\] \{ opacity: ([\d.]+); \}/g,
      ),
    ];
    expect(stepDown).toHaveLength(1);
    const [, selector, opacity] = stepDown[0] ?? [];
    expect(opacity).toBe("0.12");
    expect(selector).toContain(".primary-workspace-layer > :is(");
    expect(selector).not.toContain(".workspace-pane");
  });

  it("draws the Environment card as a float over the stage, never as a pane that lets the ground through", () => {
    const surface = flat(read("styles/surface.css"));
    expect(surface).not.toContain("dock-env-strip");
    expect(surface).not.toMatch(/\.floating-environment[^{]*\{[^}]*--octant-panel-surface/);
    // It wears the in-page card's look (dock.css), not the float's shadow and
    // frost, but takes the floats' fallbacks: the dense float under reduced
    // transparency and increased contrast, and the system's own setting.
    const components = flat(read("styles/components.css"));
    expect(components).not.toMatch(
      /\.floating-environment, [^{]*\{ background: var\(--octant-float-glass\);/,
    );
    // Every other list that names the thread's info panel as a float names
    // the card after it: the three fallbacks (reduced transparency, increased
    // contrast, the system's setting), the forced-colours edge, the strong
    // border and the float's roles.
    const lists = components.match(/\.thread-info__panel, /g) ?? [];
    expect(lists.length).toBeGreaterThanOrEqual(7);
    expect(components.match(/\.thread-info__panel, \.floating-environment, /g) ?? []).toHaveLength(
      lists.length - 1,
    );
    // A tile in the dock keeps the solid pane fill.
    expect(read("styles/dock.css")).toMatch(
      /\.dock-tile \{[^}]*background: var\(--octant-pane-fill\);/,
    );
  });

  it("floats Home's widget gallery in Environment's place as the same float", () => {
    const components = flat(read("styles/components.css"));
    // Every selector list that floats Environment's card floats the gallery
    // too. Other floats share these lists (the cards that ask stand right
    // after Environment's card), so where the gallery stands in one says
    // nothing. One rule joins two :is() lists, so each part between braces
    // holds as many galleries as Environment cards.
    const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
    const parts = components
      .split(/[{}]/)
      .filter((part) => part.includes(".floating-environment, "));
    const environments = (part: string) => count(part, /\.floating-environment, /g);
    expect(parts.reduce((sum, part) => sum + environments(part), 0)).toBeGreaterThanOrEqual(6);
    expect(parts.filter((part) => count(part, /\.home-gallery,/g) !== environments(part))).toEqual(
      [],
    );
  });
});
