// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { WorkspaceTab } from "@octant/contracts/shell";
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
    expect(rule).toContain("--octant-stage-surface: transparent;");
    expect(rule).toContain("--octant-panel-surface: var(--octant-sheet-veil);");
    // Nothing outside the sheet takes the veil: the panel surface above is its
    // one reader, so the rail and the list are the ground alone.
    const readers = shell.match(/var\(--octant-sheet-veil/g) ?? [];
    expect(readers).toHaveLength(1);
    expect(shell).not.toContain(".sidebar::before");
    // With the sidebar hidden the sheet starts under the window's controls, so
    // nothing is cut from it for them and the ground there is the window's one.
    expect(shell).not.toMatch(/sheet-shape|notch-line/);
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

  it("gives Home tiles the shared depth without frosting them under Glass", () => {
    const shell = read("styles/shell.css").replace(/\s+/g, " ");
    const surface = read("styles/surface.css").replace(/\s+/g, " ");
    const root = read("styles.css");
    const board = read("home/board/home-board.css");
    // The shared recipe owns the shadow and leaves the tiles opaque.
    for (const css of [shell, surface, root, board]) {
      expect(css).not.toContain("--octant-frost");
      expect(css).not.toMatch(/\.home-tile[^{]*\{[^}]*backdrop-filter/);
      for (const shadow of css.matchAll(/\.home-tile[^{]*\{[^}]*box-shadow:\s*([^;]+);/g)) {
        expect(shadow[1]).toMatch(/^(none|var\(--octant-depth-shadow, none\))$/);
      }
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
    expect(card).not.toMatch(/\.octant-card[^{]*\{[^}]*backdrop-filter/);
    expect(card).toMatch(/\.octant-card \{[^}]*box-shadow: var\(--octant-depth-shadow\)/);
    // New thread's suggestions are the plain chips of every start screen,
    // flat on the sheet.
    expect(shell).not.toContain("code-home__suggestions");
    expect(surface).toContain(".start-suggestions {");
    // Transparent overview sections must not cast a second, square shadow
    // around the decision card or a separate one behind each work list.
    expect(surface).toMatch(/\.home-overview \.home-tile\[data-size\] \{[^}]*box-shadow: none/);
    expect(surface).toMatch(
      /\.home-overview > \.home-tile \.home-tile__slots \{[^}]*box-shadow: var\(--octant-depth-shadow/,
    );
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

  it("keeps the rail, thread, inspector and tool tiles on one opaque colour", () => {
    const shell = flatten(read("styles/shell.css"))
      .replaceAll("color-mix( ", "color-mix(")
      .replaceAll(" )", ")");
    for (const surface of ["ground-opaque", "panel-opaque", "sheet-page"]) {
      expect(shell).toContain(`--octant-${surface}: var(--octant-workspace-base);`);
    }
    expect(read("styles.css")).toContain("--octant-workspace-base: #232322;");
    expect(read("styles.css")).toContain("--octant-workspace-base: #f7f7f6;");
    expect(shell).not.toContain("--oct-workspace-tint");
    expect(read("styles/octant.css")).toMatch(
      /--oct-composer-tint:[^;]*var\(--octant-workspace-base\)/,
    );
    expect(read("styles/dock.css")).toContain(
      "--workspace-tool-surface: var(--octant-workspace-base);",
    );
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

  it("keeps the desktop menus and widget gallery opaque without covering the composer", () => {
    const css = read("styles/components.css");
    const selector = css.slice(
      css.indexOf(
        'html:is([data-octant-desktop-window="true"], [data-octant-host-vibrancy="active"])',
      ),
    );
    const rule = selector.slice(0, selector.indexOf("}"));
    expect(rule).toContain('[data-slot="dropdown-menu-content"]');
    expect(rule).toContain('[data-slot="popover-content"]');
    expect(rule).toContain(".home-gallery");
    expect(rule).not.toContain(".chat-composer__shell");
    expect(rule).toContain("background: var(--octant-float);");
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

  it("frosts the prompt over the thread and desktop picture while keeping user bubbles dense", () => {
    const css = read("styles/octant.css");
    const bubble =
      /html\[data-octant-desktop-window="true"\]:not\([\s\S]*?\)\s*\.shell--app-backdrop\s*\.turn-user\s*\.bubble\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(bubble).toContain("color-mix(in srgb, var(--octant-card) 84%, transparent)");
    expect(bubble).toContain("backdrop-filter: none;");
    const glassPrompt =
      /@media \(prefers-reduced-transparency: no-preference\) and \(forced-colors: none\) \{\s*html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*\.thread-composer__surface \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(glassPrompt).toMatch(
      /background-color: color-mix\(in srgb, var\(--oct-composer-tint\) \d+%, transparent\);/,
    );
    expect(glassPrompt).toContain("backdrop-filter: blur(");
    expect(glassPrompt).toContain("-webkit-backdrop-filter: blur(");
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
      /--octant-control: color-mix\(in srgb, var\(--octant-text-strong\) 7%, transparent\);/,
    );
  });

  it("lets the glass through the composer's notices only under Glass with no ground, and keeps a decision opaque everywhere", () => {
    const css = read("styles/components.css").replace(/\s+/g, " ");
    const rule =
      /html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\) \.shell--material-translucent:not\(\.shell--app-backdrop\) :is\(\.callout\.composer-notice, \.thread-column > \.callout\) \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    // Half of an opaque step, so the glass shows through a notice at about half
    // the pane's share, and no blur.
    expect(rule).toMatch(/\) 50%, transparent \)/);
    expect(rule).not.toContain("backdrop-filter");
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
    // Sidebar-only transparency tints only the window ground behind the
    // sidebar/rail and leaves the workspace sheet opaque.
    const sidebarOnly = /\.shell\.shell--sidebar-translucent \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(sidebarOnly).toContain("--octant-window-surface: var(");
    expect(sidebarOnly).toContain("--octant-sidebar-translucent");
    expect(sidebarOnly).not.toContain("--octant-panel-surface");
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
    // The sheet's box alone: it has no cut for the window's controls.
    expect(shape).not.toContain("mask");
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

  it("runs a ground that goes under an open sidebar from the window's own edges, unframed, with the sheet cut out of what quiets it", () => {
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
    expect(under).toContain("border-radius: 0;");
    expect(under).toContain("--oct-ground-under: var(--octant-sheet-left);");
    // The hole is the sheet's box and corners, so no square corner of the
    // picture shows outside the sheet and no edge shows beside the rail.
    const hole =
      /\.shell--app-backdrop-sidebar\.shell-frame:not\( \.shell--material-translucent, \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\]::after \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(hole).toContain(
      "inset: var(--octant-panel-gap-top) var(--octant-sheet-right) var(--octant-panel-gap) var(--octant-sheet-left);",
    );
    expect(hole).toContain("border-radius: var(--oct-radius-md);");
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
      "color-mix(in srgb, currentColor calc(100% - var(--octant-sidebar-keep)), transparent) var(--octant-sheet-left)",
    );
    expect(glass).not.toContain("box-shadow");
    // The ground starts at the window's edge, and says where the sheet lies by
    // its padding.
    const reach =
      /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar:not\( \.shell--sidebar-collapsed \) > \.app-backdrop\[data-placement="shell"\] \{([^}]*)\}/.exec(
        surface,
      )?.[1] ?? "";
    expect(reach).toContain("padding-left: var(--octant-sheet-left);");
    expect(reach).not.toContain("mask");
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
    "chat-thread": "veil",
    "work-thread": "veil",
    "code-overview": "veil",
    "side-chat": "veil",
    "agent-run": "veil",
    "code-file": "sheet",
    "code-terminal": "sheet",
    "code-test": "sheet",
    "code-git": "sheet",
    "code-pr": "sheet",
    "code-local-review": "sheet",
    "apple-workbench": "sheet",
    browser: "sheet",
    files: "sheet",
    preview: "sheet",
    canvas: "sheet",
  } as const satisfies Readonly<Record<WorkspaceTab["kind"], "ground" | "veil" | "sheet">>;
  const kindsIn = (selector: string): ReadonlyArray<string> =>
    [...selector.matchAll(/\[data-surface-kind="([^"]*)"\]/g)].map((match) => match[1] ?? "");
  const cleared = Object.entries(STANDS_ON)
    .filter(([, stands]) => stands !== "sheet")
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
    const written = WorkspaceTab.members.map((member) => String(member.fields.kind.literal)).sort();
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
      .filter((selector) => kindsIn(selector).includes("chat-thread"));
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

  it("clears the stage's fill under every destination page in an opaque window, whatever pane it covers", () => {
    const [, page = ""] = clearing();
    const layers =
      /^(.*?) \.shell--app-backdrop\.shell-frame:not\(\.shell--material-translucent\):has\( \.primary-workspace-layer > :is\(([^)]*)\) \) > \.workspace-layer::before$/.exec(
        page,
      );
    expect(layers?.[1]).toBe(GUARD);
    // The pages that go clear are the pages whose column lays the veil: one
    // without the other would leave text on the bare ground, or no ground.
    const veiled =
      /\.shell--app-backdrop\.shell-frame :is\( \.workspace-pane:not\([^)]*\), \.primary-workspace-layer:has\( > :is\(([^)]*)\) \) \) \{ --octant-thread-veil:/.exec(
        flat(read("styles/surface.css")),
      )?.[1];
    expect(veiled).toContain(".inbox-layer");
    expect(layers?.[2]?.trim()).toBe(veiled?.trim());
  });

  it("shows the ground behind the panes and pages a person opens, and keeps the sheet solid under a tool", () => {
    const stage = (options: {
      readonly panes: ReadonlyArray<WorkspaceTab["kind"]>;
      readonly page?: string;
      readonly hidden?: boolean;
      readonly material?: "opaque" | "translucent";
    }): boolean => {
      const frame = document.createElement("div");
      frame.className = `shell shell-frame shell--app-backdrop shell--material-${options.material ?? "opaque"}`;
      const main = `<main class="workspace"${options.hidden === true || options.page !== undefined ? " hidden" : ""}>${options.panes
        .map((kind) => `<section class="workspace-pane" data-surface-kind="${kind}"></section>`)
        .join("")}</main>`;
      const page = options.page === undefined ? "" : `<div class="${options.page}"></div>`;
      frame.innerHTML = `<div class="workspace-layer"><div class="primary-workspace-layer">${page}${main}</div></div>`;
      document.body.replaceChildren(frame);
      const layer = frame.querySelector(".workspace-layer");
      return clearing().some(
        (selector) => layer?.matches(selector.replace("::before", "")) === true,
      );
    };
    for (const [kind, stands] of Object.entries(STANDS_ON)) {
      const pane = kind as WorkspaceTab["kind"];
      expect(stage({ panes: [pane] }), kind).toBe(stands !== "sheet");
      // A tool beside a thread shares the one fill, so both stand on the sheet.
      expect(stage({ panes: ["code-overview", pane] }), `${kind} beside a thread`).toBe(
        stands !== "sheet",
      );
    }
    // A page covers whatever is open under it.
    expect(stage({ panes: ["chat-thread"], page: "inbox-layer" })).toBe(true);
    expect(stage({ panes: ["browser"], page: "agents-center-layer" })).toBe(true);
    // Under Glass a page keeps the sheet's one small step under its veil.
    expect(stage({ panes: ["chat-thread"], page: "inbox-layer", material: "translucent" })).toBe(
      false,
    );
    expect(stage({ panes: ["chat-thread"], material: "translucent" })).toBe(true);
    // A hidden stage under something that lays no veil keeps its fill.
    expect(stage({ panes: ["chat-thread"], hidden: true })).toBe(false);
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
    // Home is a page like the others: the layer's veil is its only fill.
    expect(flat(read("home/board/home-board.css"))).not.toMatch(/\.home-page \{[^}]*background/);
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
    expect(parts.reduce((sum, part) => sum + environments(part), 0)).toBeGreaterThanOrEqual(3);
    expect(parts.filter((part) => count(part, /\.home-gallery,/g) !== environments(part))).toEqual(
      [],
    );
  });
});
