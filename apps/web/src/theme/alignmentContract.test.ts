import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(resolve(import.meta.dirname, "../styles", file), "utf8");
const shell = read("shell.css");
const dock = read("dock.css");
const settings = read("settings.css");
const octant = read("octant.css");
const surface = read("surface.css");
const chat = read("chat.css");
const projectThreads = read("project-threads.css");
const components = read("components.css");
const code = read("code.css");
const inbox = read("inbox.css");
const todos = read("todos.css");
const root = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");
const source = (file: string) => readFileSync(resolve(import.meta.dirname, "..", file), "utf8");
const toggleGroup = source("ui/shadcn/toggle-group.tsx");
const slider = source("ui/shadcn/slider.tsx");
const toast = source("ui/base/OctantToast.tsx");
const splitWorkspace = source("shell/SplitWorkspace.tsx");
const everyStylesheet = [
  "agents-center.css",
  "chat.css",
  "environment.css",
  "octant.css",
  "shell.css",
  "surface.css",
].map(read);

function rule(source: string, selector: string): string {
  const from = source.indexOf(`\n${selector} {`);
  expect(from, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
  return source.slice(from, source.indexOf("}", from));
}

describe("the shell's edges and gaps", () => {
  it("keeps one 4px gap between icon buttons at a thread header's end and in the sidebar's header", () => {
    expect(rule(root, ".workspace-pane__header-tools")).toMatch(/gap:\s*var\(--oct-space-1\)/);
    expect(rule(shell, ".sidebar__primary-actions")).toMatch(/gap:\s*var\(--oct-space-1\)/);
    expect(octant).toMatch(/--oct-rail-button-h:\s*28px;/);
    expect(rule(shell, ".window-chrome__button")).toMatch(/width:\s*var\(--oct-rail-button-h\)/);
  });

  it("heads the list with the mode switch as its title, then the search field and New thread, then the Project scope", () => {
    // Every row of the head is a navigation row (2026-12-10: 36px read loose
    // beside the thread rows), so compact density tightens it with them.
    const row = rule(shell, ".sidebar__head-row");
    expect(row).toMatch(/min-height:\s*var\(--oct-nav-row-h\)/);
    expect(row).toMatch(/gap:\s*var\(--oct-space-1\)/);
    // The switch heads the list on its own row (2026-12-10): at the end of
    // the scope's row it read as one more control beside the view.
    const mode = rule(shell, ".sidebar__head-mode");
    expect(mode).toMatch(/min-height:\s*var\(--oct-nav-row-h\)/);
    // The name starts on the rows' text edge: the trigger's 4px inset comes
    // out of the row's.
    expect(mode).toMatch(
      /padding-inline-start:\s*calc\(var\(--oct-nav-inset\) - var\(--oct-space-1\)\)/,
    );
    // The icon pair's first glyph stands on the same edge.
    expect(rule(shell, ".sidebar__head-mode:has(> .modeswitch)")).toMatch(
      /padding-inline-start:\s*calc\(\s*var\(--oct-nav-inset\) - 2px - \(var\(--oct-tray-segment-h\) - var\(--oct-icon-md\)\) \/ 2\s*\)/,
    );
    // It keeps its own width, so the menu drops from the name's start.
    expect(rule(shell, ".sidebar__head-mode > :is(.modeswitch, .mode-trigger)")).toMatch(
      /width:\s*auto/,
    );
    const title = rule(shell, ".sidebar__head-mode > .mode-trigger .mode-switcher__context");
    expect(title).toMatch(/color:\s*var\(--oct-fg-strong\)/);
    expect(title).toMatch(/font-size:\s*var\(--oct-text-lg\)/);
    expect(rule(shell, ".sidebar__head-scope")).toMatch(/min-height:\s*var\(--oct-nav-row-h\)/);
    // The search is the first row's field, always shown, and takes the row up
    // to New thread.
    const search = rule(shell, ".sidebar-search");
    expect(search).toMatch(/flex:\s*1 1 auto/);
    expect(rule(shell, ".sidebar-search__field")).toMatch(/height:\s*var\(--oct-rail-button-h\)/);
    expect(rule(shell, ".sidebar-search__field::placeholder")).toMatch(
      /color:\s*var\(--oct-meta\)/,
    );
    // The 16px glyph stands 6px into the field, on the rows' text edge.
    expect(rule(shell, ".sidebar-search__icon")).toMatch(
      /inset-inline-start:\s*calc\(\(var\(--oct-rail-button-h\) - var\(--oct-icon-md\)\) \/ 2\)/,
    );
    expect(rule(shell, ".sidebar__head-scope-slot")).toMatch(/flex:\s*1 1 auto/);
    expect(rule(shell, ".sidebar__head-scope-slot")).toMatch(/min-width:\s*0/);
    expect(rule(shell, ".sidebar__head-row > .sidebar__primary-actions")).toMatch(/flex:\s*none/);
    // The second row is the scope's own: the search never takes or hides it.
    expect(shell).not.toContain(".sidebar__head-scope-slot[hidden]");
  });

  it("shows the open search's key hint only beside the whole placeholder, which ends in an ellipsis if it still does not fit", () => {
    // With the hint's room always kept, the open field left 7px for text at
    // 760 and read "Search thre" (2026-12-08).
    expect(shell).toMatch(
      /@container \(max-width: 187px\)\s*\{\s*\.sidebar-search__hint\s*\{\s*display:\s*none/,
    );
    expect(rule(shell, ".sidebar-search__field")).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("drops a quiet line's chips whole from its end once every name is at its floor, and never cuts one", () => {
    // Clipped at its end, the line cut chips through: the stack mark kept 2px
    // of its 28px at 760 (2026-12-08). The line now wraps inside a box one
    // line tall, so a chip that does not fit moves to a line nobody sees.
    const quiet = shell.match(
      /:is\(\.sidebar-navigation__thread-context, \.sidebar-navigation__thread-detail\):not\(\s*:has\(\.sidebar-navigation__thread-title\)\s*\)\s*\{([^}]*)\}/,
    )?.[1];
    expect(quiet).toMatch(/flex-wrap:\s*wrap/);
    expect(quiet).toMatch(/max-height:\s*max\(var\(--thread-line-context\), 16px\)/);
    // Names start at their floor and grow far faster than a spacer, so they
    // fill out before a spacer takes what is left.
    const names = shell.match(
      /:is\(\.sidebar-navigation__thread-context, \.sidebar-navigation__thread-detail\)\s*:is\([^)]*thread-project,[^{]*\{([^}]*)\}/,
    )?.[1];
    expect(names).toMatch(/flex:\s*1000 1 0/);
    expect(names).toMatch(/max-width:\s*max-content/);
    expect(rule(shell, ".sidebar-navigation__thread-spacer")).toMatch(/flex:\s*1 1 0/);
  });

  it("collapses an empty place in the header's actions so it adds no second gap between controls", () => {
    expect(root).toMatch(/\.workspace-pane__actions > :empty,[^{]*\{[^}]*display:\s*none/);
  });

  it("draws a split button as one silhouette: one height, one seam, only the outside corners rounded", () => {
    const split = source("ui/base/OctantSplitButton.tsx");
    // Both halves are the recipe's 2rem step: the action at its default size,
    // the chevron as its square icon size.
    expect(split).toContain('variant="outline"');
    expect(split).toContain('octantButtonClassName({ variant: "outline", size: "icon" })');
    expect(split).toContain("rounded-e-none");
    expect(split).toContain("-ms-px rounded-s-none");
  });

  it("keeps the window's controls and a thread header's own controls on one 8px inset, and a tile bar's end on it", () => {
    const trailing = rule(root, ".workspace-pane__header-tools");
    expect(trailing).toMatch(/margin-right:\s*var\(--oct-space-2\)/);
    const leading = rule(shell, ".shell-frame > .window-controls");
    expect(leading).toMatch(/padding-left:\s*var\(--oct-space-2\)/);
    const bar = rule(dock, ".dock-tile__bar");
    expect(bar).toMatch(/padding:\s*0 var\(--oct-space-2\) 0 var\(--oct-space-3\)/);
    // The hairline is inside the 32px: a border would put the controls' centre
    // on a half pixel.
    expect(bar).not.toMatch(/border-bottom/);
    expect(bar).toMatch(/box-shadow:\s*inset 0 -1px 0/);
    // A header's icon control is the 28px face; its glyph is the 16px drawing
    // the control asks for, never sized here.
    expect(rule(dock, ".dock-tile__control")).toContain("height: var(--oct-rail-button-h);");
    expect(dock).not.toContain(".dock-tile__control > svg");
  });

  it("draws a 52px rail of 36px faces that start 4px under the window row, on every host", () => {
    expect(octant).toMatch(/--oct-rail-w:\s*52px;/);
    expect(octant).toMatch(/--oct-rail-face-h:\s*36px;/);
    const face = rule(shell, ".sidebar-rail__face");
    expect(face).toContain("width: var(--oct-rail-face-h);");
    expect(face).toContain("height: var(--oct-rail-face-h);");
    // The button is its face round the 24px glyph (2026-12-09), so a
    // destination is 44px from the next (36 + the 8px gap).
    const button = rule(shell, ".sidebar-rail__button");
    expect(button).toMatch(/padding:\s*0;/);
    const faceH = Number(/--oct-rail-face-h:\s*(\d+)px/.exec(octant)?.[1]);
    expect(faceH + 8).toBe(44);
    // The rail variant of the button draws no border, so no negative margin
    // gives a border back.
    expect(button).not.toMatch(/margin/);
    expect(source("ui/shadcn/button.tsx")).toMatch(/rail:\s*"[^"]*border-0/);
    // The focus edge follows the button's corner, not the face's: with a
    // square rail button it drew square corners round a rounded face (seen
    // in a render, 2026-12-09). The variant's corner is the face's token.
    expect(source("ui/shadcn/button.tsx")).toMatch(/rail:\s*"[^"]*\brounded-xl\b/);
    expect(source("styles/tailwind.css")).toMatch(/--radius-xl:\s*var\(--oct-radius-md\);/);
    expect(rule(shell, ".sidebar-rail__face")).toContain("border-radius: var(--oct-radius-md);");
    // The scrolling column starts 8px inside the window row and gives those
    // 8px back, so the first face stands 4px under the row (y 38) and its
    // badge is clear of the edge the column fades at.
    expect(rule(shell, ".sidebar-rail")).toContain(
      "padding-top: calc(var(--oct-window-row-h) - var(--oct-space-2));",
    );
    const scroll = rule(shell, ".sidebar-rail__scroll");
    expect(scroll).toContain(
      "padding: calc(var(--oct-space-2) + var(--oct-space-1)) 0 var(--oct-space-3);",
    );
    expect(scroll).toMatch(/gap:\s*var\(--oct-space-2\)/);
    // No host keeps a row of its own for the window's buttons.
    expect(shell).not.toMatch(/sidebar-rail__traffic-lights|--sidebar-rail-top/);
  });

  it("parts the rail's groups with a 16px rule in an 8px box, so every face stays on the 4px grid", () => {
    const box = rule(shell, ".sidebar-rail__divider");
    expect(box).toContain("width: var(--oct-space-4);");
    expect(box).toContain("height: var(--oct-space-2);");
    expect(box).not.toMatch(/margin|background/);
    const line = rule(shell, ".sidebar-rail__divider::after");
    expect(line).toContain("height: 1px;");
    expect(line).toContain("top: var(--oct-space-1);");
  });

  it("keeps the side panel bar's content box at the panel's width less 16px, from the 280px minimum up", () => {
    const bar = rule(dock, ".side-panel-bar");
    const padding = /padding:\s*0 (\S+);/.exec(bar);
    expect(padding).not.toBeNull();
    const inset = (value: string | undefined) => (value === "var(--oct-space-2)" ? 8 : Number.NaN);
    const horizontal = 2 * inset(padding?.[1]);
    for (const width of [280, 300, 330, 360, 640]) {
      expect(width - horizontal, `content box at ${width}px`).toBe(width - 16);
    }
  });

  it("stands a dock card's title and every row's name on one edge", () => {
    expect(rule(dock, ".dock-card__head")).toMatch(/border:\s*0;/);
    // 4 + 6 + 4 is the 14px an icon takes, so icon and dot rows share a column.
    expect(rule(octant, '.octant-status-dot[data-size="sm"]')).toMatch(/width:\s*6px/);
    expect(rule(dock, ".dock-card__dot")).toMatch(/margin-inline:\s*var\(--oct-space-1\)/);
  });

  it("draws a Settings card's edge inside its box so its rows keep an exact 16px inset", () => {
    const card = settings.slice(
      settings.indexOf(".settings-card-section--open\n  > :is(.setgroup"),
    );
    const body = card.slice(0, card.indexOf("}"));
    expect(body).toMatch(/border:\s*0;/);
    expect(body).toMatch(/outline:\s*1px solid var\(--oct-hairline\);/);
    expect(body).toMatch(/outline-offset:\s*-1px;/);
  });

  it("sets the lines of a row that is a sum of lines in whole pixels", () => {
    expect(octant).toMatch(
      /--oct-line-label:\s*round\(calc\(var\(--oct-leading-label\) \* 1em\), 1px\)/,
    );
    expect(rule(settings, ".setrow-label")).toContain("var(--oct-line-label)");
    expect(rule(settings, ".setrow-hint")).toContain("var(--oct-line-detail)");
    // A thread row is up to three whole-pixel lines: the title (20, 18
    // compact), the quiet line (18, 16 compact) and the detail line.
    expect(rule(shell, ".sidebar-navigation__thread-title")).toContain(
      "line-height: var(--thread-line-title);",
    );
    expect(
      rule(shell, ".sidebar-navigation__thread-context,\n.sidebar-navigation__thread-detail"),
    ).toContain("line-height: var(--thread-line-context);");
    expect(rule(projectThreads, ".move-thread__title")).toContain("var(--oct-line-label)");
  });

  it("gives a two-line thread row generous padding (compact 4px) and 20px clearance between groups", () => {
    expect(rule(shell, ".sidebar-navigation__thread")).toContain(
      "padding-block: var(--oct-space-2);",
    );
    expect(rule(shell, ".sidebar-navigation__thread")).toContain("--thread-line-context: 16px;");
    expect(rule(shell, ".sidebar-navigation__thread")).toContain("--thread-line-title: 20px;");
    const compact = rule(shell, 'html[data-octant-density="compact"] .sidebar-navigation__thread');
    expect(compact).toContain("--thread-line-title: 18px;");
    expect(compact).toContain("--thread-line-context: 14px;");
    expect(compact).toContain("padding-block: var(--oct-space-1);");
    // Settings draws the same row as a preview, on the same lines.
    expect(rule(read("sidebar-row-layout.css"), ".sidebar-row-layout-preview__row")).toContain(
      "--thread-line-context: 16px;",
    );
    // The preview follows the density too: it drew comfortable rows beside a
    // compact sidebar.
    expect(read("sidebar-row-layout.css")).toMatch(
      /html\[data-octant-density="compact"\] \.sidebar-row-layout-preview__row \{\s*--thread-line-context: 14px;\s*--thread-line-title: 18px;/,
    );
    // The heading's clearance is the list's own 20px gap between groups.
    expect(root).not.toMatch(/\.activity-nav__group:not\(:first-child\) > h2 \{/);
    expect(rule(root, ".activity-nav")).toContain("gap: var(--oct-space-5);");
  });

  it("gives the Move to Project list one icon box, whether the Project has a picture or not", () => {
    const mark = rule(projectThreads, ".move-thread__title > :is(svg, .project-icon)");
    expect(mark).toContain("width: var(--oct-icon-md)");
    expect(mark).toContain("height: var(--oct-icon-md)");
  });

  it("ends the account row's chevron on the navigation inset a thread's status mark ends on", () => {
    expect(rule(root, ".sidebar-profile .sidebar-item")).toMatch(
      /padding-inline:\s*calc\(var\(--oct-nav-inset\) - \(20px - var\(--oct-icon-md\)\) \/ 2\) var\(--oct-nav-inset\)/,
    );
  });

  it("centres the account row's 20px avatar on the centre line of the 16px navigation icons", () => {
    // 12px inset + 8px half an icon = 20px; the avatar starts at 12 - 2 = 10px
    // so its centre is the same 20px in from the row's start.
    expect(octant).toMatch(/--oct-nav-inset:\s*12px;/);
    expect(octant).toMatch(/--oct-icon-md:\s*16px;/);
    expect(rule(root, ".sidebar-profile .sidebar-item")).toMatch(
      /\(20px - var\(--oct-icon-md\)\) \/ 2/,
    );
  });

  it("makes every control height one of 24, 28, 32 and 44: tray segments, the rail's faces and the account row", () => {
    expect(octant).toMatch(/--oct-tray-segment-h:\s*24px;/);
    expect(octant).toMatch(/--oct-nav-head-h:\s*44px;/);
    expect(rule(octant, ".modeswitch .modeswitch__tray > .mode")).toMatch(
      /height:\s*var\(--oct-tray-segment-h\)/,
    );
    // Two pixels of padding around a 24px segment make every tray 28px tall.
    expect(rule(octant, ".modeswitch__tray")).toMatch(/padding:\s*2px;/);
    expect(toggleGroup).toContain("p-[2px]");
    expect(toggleGroup).toContain("h-[round(1.714rem,2px)]");
    expect(toggleGroup).not.toContain("h-[round(1.75rem,2px)]");
  });

  it("keeps a tray's inner corner on the tray's corner less its padding, never under 2px", () => {
    expect(rule(octant, ".modeswitch .modeswitch__tray > .mode")).toMatch(
      /border-radius:\s*max\(2px, calc\(var\(--oct-radius-sm\) - 2px\)\)/,
    );
    expect(rule(octant, ".segment")).toMatch(
      /border-radius:\s*max\(2px, calc\(var\(--oct-radius-sm\) - 2px\)\)/,
    );
  });

  it("centres the Project views' first button on the icon column, so its folder shares the rows' centre line", () => {
    expect(rule(code, ".code-project-views__inline")).toMatch(
      /padding:\s*0 4px 0\s+calc\(var\(--oct-nav-inset\) - \(var\(--oct-rail-button-h\) - var\(--oct-icon-md\)\) \/ 2\);/,
    );
  });

  it("ends the toast's dismiss button on the toast's own padding and keeps the action's line as tall as every other", () => {
    expect(rule(octant, ".toast")).toMatch(/padding:\s*var\(--oct-space-3\)/);
    const dismiss = rule(octant, ".toast__dismiss");
    expect(dismiss).toMatch(/margin:\s*0;/);
    expect(dismiss).toContain("var(--oct-toast-control-h)");
    expect(rule(octant, ".toast .toast-title")).toContain("min-height: var(--oct-toast-control-h)");
    expect(octant).toMatch(/--oct-toast-control-h:\s*24px;/);
    expect(dismiss).not.toMatch(/-\d+px/);
    expect(toast).toContain('size="icon-sm"');
    const action = rule(octant, ".toast .toast__action");
    expect(action).toMatch(/display:\s*inline;/);
    expect(action).toMatch(/min-height:\s*0;/);
  });

  it("keeps a phone's thread gutter at 20px, the width of the start screen's, by taking none from the column", () => {
    expect(octant).toMatch(/--oct-thread-gutter:\s*40px;/);
    expect(octant).toMatch(
      /@media \(max-width: 680px\) \{\s*:root \{\s*--oct-thread-gutter:\s*0px;/,
    );
    // The panel the column sits in is padded 20px at that width already.
    expect(root).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?\.workspace-pane__panel \{\s*padding:\s*24px var\(--oct-space-5\);/,
    );
    for (const sheet of everyStylesheet) {
      expect(sheet).not.toMatch(/min\(100% - 40px, var\(--oct-(thread-measure|composer-width)\)\)/);
    }
    expect(rule(octant, ".composer.thread-composer")).toContain("100% - var(--oct-thread-gutter)");
    expect(rule(octant, ".thread-column")).toContain("var(--oct-thread-column)");
  });

  it("starts a thread's title text 20px after the stage's edge, on the transcript's left edge, with the mark and the request chip after it", () => {
    const header = rule(root, '.workspace-pane__header[data-header-kind="title"]');
    // The title's edge no longer reads the thread column, so it cannot move
    // when a thread opens or the dock narrows the pane.
    expect(header).not.toContain("thread-column");
    expect(header).toMatch(
      /--pane-title-start:\s*calc\(var\(--oct-space-5\) - var\(--oct-space-1\) - 1px\);/,
    );
    expect(header).toMatch(/--pane-header-inset:\s*var\(--pane-title-start\);/);
    // A header with content tabs keeps the insets it had: the tabs lead it.
    // The start is a variable so the lead can take it off its own width.
    expect(rule(root, ".workspace-pane__header")).toMatch(/--pane-header-inset:\s*4px;/);
    expect(rule(root, ".workspace-pane__header")).toMatch(
      /padding:\s*2px 0 2px var\(--pane-header-inset\);/,
    );
    expect(splitWorkspace).toContain(
      'data-header-kind={showTabs ? "tabs" : showHeader ? "title" : "tools"}',
    );
    const title = splitWorkspace.indexOf('className="oct-nav-name workspace-pane__title"');
    const afterTitle = splitWorkspace.indexOf("{gripMark}", title);
    expect(title).toBeGreaterThan(0);
    expect(afterTitle).toBeGreaterThan(title);
    expect(splitWorkspace.indexOf("{pullRequestChip}", title)).toBeGreaterThan(afterTitle);
  });

  it("reads the column's edge from one property, so the title and the transcript cannot drift", () => {
    expect(octant).toMatch(
      /:root,\s*\.shell \{\s*--oct-thread-column:\s*min\(100% - var\(--oct-thread-gutter\), var\(--oct-thread-measure\)\);/,
    );
    // The column and every transcript piece take the property as their width...
    expect(rule(octant, ".thread-column")).toContain("width: var(--oct-thread-column)");
    expect(rule(chat, ".thread-connection-notice")).toContain("width: var(--oct-thread-column)");
    expect(rule(shell, ".work-thread-workspace__transcript")).toContain(
      "width: var(--oct-thread-column)",
    );
    expect(rule(shell, ".work-thread-workspace__transcript-trail")).toContain(
      "width: var(--oct-thread-column)",
    );
    // ...and none re-derives it from the measure and the gutter.
    for (const sheet of [chat, shell, ...everyStylesheet]) {
      expect(sheet).not.toMatch(
        /width:\s*min\(100% - var\(--oct-thread-gutter\), var\(--oct-thread-measure\)\)/,
      );
    }
    expect(root).not.toMatch(/--oct-thread-measure/);
  });

  it("gives Settings one rhythm: a 32px gutter on the band, 24px between sections, 48px under the last", () => {
    expect(rule(settings, ".settings-section-stack")).toMatch(/gap:\s*var\(--oct-space-6\)/);
    expect(rule(settings, ".settings-view__content-inner")).toMatch(
      /padding:\s*var\(--oct-space-12\) var\(--oct-settings-gutter\) var\(--oct-space-12\)/,
    );
    expect(settings).toMatch(
      /\.settings-view__workspace-titlebar \{[^}]*padding:\s*0 var\(--oct-settings-gutter\);/,
    );
  });

  it("stands the Settings sheet's close control in its top right corner, as far from the right edge as from the top", () => {
    const band = rule(settings, ".settings-view--sheet .settings-view__workspace-titlebar");
    // The rail head's inset from the top, so the control is on the line of
    // the rail's "Settings" title...
    expect(rule(settings, ".settings-view--sheet .settings-view__sidebar-content")).toContain(
      "padding-top: var(--oct-space-3);",
    );
    expect(band).toContain("padding-top: var(--oct-space-3);");
    // ...and the same 14px from the right edge that its box then stands from
    // the top: that inset and the 2px a 28px button stands inside a 32px line.
    expect(band).toContain(
      "padding-inline-end: calc(var(--oct-space-3) + var(--oct-space-1) / 2);",
    );
    // Nothing pulls the control back onto the page's column.
    expect(rule(settings, ".settings-view__close")).not.toContain("margin-inline-end");
  });

  it("leaves 12px under a Settings label and 12px under its note, in whole pixels", () => {
    expect(settings).not.toMatch(/> h2:has\(\+ \.settings-section-note\) \{/);
    expect(settings).not.toMatch(/> \.settings-section-head:has\(\+ \.settings-section-note\) \{/);
    const note = settings.slice(
      settings.indexOf(".settings-view .settings-card-section--open > .settings-section-note {"),
    );
    const body = note.slice(0, note.indexOf("}"));
    expect(body).toMatch(/padding:\s*0 0 var\(--oct-space-3\)/);
    expect(body).toContain("line-height: var(--oct-line-detail)");
  });

  it("draws a header's environment mark and the rail's divider in the one hairline", () => {
    expect(rule(root, ".environment-mark")).toMatch(/border:\s*1px solid var\(--oct-hairline\)/);
    expect(rule(shell, ".sidebar-rail__divider::after")).toMatch(
      /background:\s*var\(--oct-hairline\)/,
    );
  });

  it("parts a turn's steps by their row height alone, with no line between them", () => {
    // Each step is a 28px line with its kind icon in one column; a hairline
    // between every pair made a settled turn read as a table.
    expect(components).not.toContain(".turn-activity__disclosure + .turn-activity__disclosure");
    expect(components).not.toContain(
      ".turn-activity__toolchain > .turn-activity__disclosure:first-child",
    );
    expect(components).not.toMatch(/\.turn-activity[^{]*\{[^}]*border-(?:top|bottom):\s*1px/);
  });

  it("draws a rail count as a small neutral badge on the face's corner, with no border", () => {
    // A plain numeral at the icon's shoulder ran two digits across the glyph.
    const badge = rule(shell, ".sidebar-rail__badge");
    expect(badge).not.toMatch(/border:|outline/);
    expect(badge).toContain("border-radius: var(--oct-radius-pill);");
    // Neutral in the rail and the list alike: a hue on a count read as an
    // alarm the state words already carry (2026-12-07).
    expect(badge).toMatch(
      /background:\s*linear-gradient\(var\(--oct-fill-1\), var\(--oct-fill-1\)\)/,
    );
    expect(badge).toContain("color: var(--oct-fg-strong);");
    expect(badge).not.toContain("hue");
    // A numeral on a filled ground: the smallest step, in the strong weight
    // so it holds against the fill.
    expect(badge).toContain("font-size: var(--oct-text-2xs);");
    expect(badge).toContain("font-weight: var(--oct-weight-strong);");
    expect(badge).toContain("font-variant-numeric: tabular-nums;");
  });

  it("seats a rail badge inside its face's top-right corner, ringed in the ground", () => {
    const badge = rule(shell, ".sidebar-rail__badge");
    expect(badge).toContain("top: 0;");
    expect(badge).toContain("right: 0;");
    // Ringed in what the rail stands on: the ground, or the pane's colour
    // where a hidden sidebar leaves one surface.
    expect(badge).toContain(
      "box-shadow: 0 0 0 2px var(--octant-rail-ground, var(--octant-ground-opaque, var(--oct-bg)));",
    );
    // The 36px face sits with 8px either side inside the 52px rail, so the
    // tucked badge + 2px ring leaves 6px clear of the rail's right divider.
    expect(8 + 36 + 2 + 6).toBe(Number(/--oct-rail-w:\s*(\d+)px/.exec(octant)?.[1]));
    // 14px over the 24px glyphs, about a third of the drawing's corner
    // (2026-12-09).
    expect(badge).toContain("height: 14px;");
    expect(badge).toContain("min-width: 14px;");
  });

  it("draws a rail glyph as the family's own 24px drawing, never sized by the stylesheet", () => {
    // The rail asks for the 24px drawing (2026-12-09); a CSS size other than
    // the drawing's would scale it and soften its line, so the stylesheet
    // sizes no glyph in the face and the rail has no size token of its own.
    expect(octant).not.toContain("--oct-icon-rail");
    expect(shell).not.toContain(".sidebar-rail__face > svg");
    expect(source("shell/SidebarRail.tsx")).toMatch(/<Icon\s+size=\{24\}/);
    // The rail holds no mode switch: the sidebar's head draws it, and the
    // window's row while the sidebar is hidden.
    expect(shell).not.toContain(".sidebar-rail__modes");
  });

  it("heads a Home tile on its rows' glyph column and ends its count on their status chip", () => {
    // The head and every slot share one inset, so the head's glyph stands over
    // the rows' 16px glyph column and its count and See all end where the
    // rows' chips and answers end.
    const inset = "padding: 0 var(--oct-space-3);";
    expect(rule(surface, ".home-tile__head")).toContain(inset);
    const slot = rule(surface, ".home-tile__slot");
    expect(slot).toContain(inset);
    expect(slot).toContain("grid-template-columns: 16px minmax(0, 1fr) auto;");
    // A row that opens is a bare button, and the button's own inline padding
    // stood its glyph 8px inside the head's.
    expect(rule(source("home/board/home-board.css"), ".home-tile__face")).toContain("padding: 0;");
  });

  it("stands a hover-only transcript row in the space between rows, only where it ends its turn", () => {
    const hoverRows = rule(
      components,
      [
        ".turn-user > .turn-message-meta:last-child,",
        ".turn-user > .turn-action-menu:last-child > .turn-message-meta:last-child,",
        '.turn-agent > .turn-actions:last-child:not([data-latest="true"])',
      ].join("\n"),
    );
    expect(hoverRows).toContain("margin-bottom: calc(var(--oct-space-5) * -1);");
  });

  it("ends the list with its own rows, with no footer strip under them", () => {
    // The strip held the app's name, Keyboard shortcuts and Open settings;
    // Settings and the account menu hold those now (2026-12-07).
    expect(shell).not.toContain(".sidebar__primary > .sidebar__application-identity");
    expect(shell).not.toContain(".sidebar__footer-button");
    expect(rule(shell, ".sidebar-rail__column")).toContain("padding: 0 0 var(--oct-space-2);");
  });

  it("draws the rule beside reasoning at 1px in the strong border, which reads where the hairline did not", () => {
    // A reasoning rule is thin, not a 2px quote bar; the hairline was 1.2:1.
    expect(rule(octant, ".thinking")).toMatch(
      /border-left:\s*1px solid var\(--octant-border-strong\)/,
    );
    expect(rule(components, ".turn-activity__thinking-body")).toMatch(
      /border-left:\s*1px solid var\(--octant-border-strong\)/,
    );
  });

  it("paints a slider's track in the strong divider role, which holds 3:1 on a card in dark and light", () => {
    // The control fill is the card's own colour in dark, the soft ink was
    // 1.2:1 against it and the stronger hairline 1.5:1.
    expect(rule(components, ".octant-slider::-webkit-slider-runnable-track")).toMatch(
      /background:\s*var\(--octant-divider-strong\)/,
    );
    expect(rule(components, ".octant-slider::-moz-range-track")).toMatch(
      /background:\s*var\(--octant-divider-strong\)/,
    );
    expect(slider).not.toContain("bg-(--oct-hairline-strong)");
    expect(slider).not.toContain("bg-(--oct-fg-soft)");
    expect(slider).not.toContain("bg-secondary");
  });

  it("starts the composer row on the box's columns in Chat as in Code, and keeps the prompt line whole", () => {
    expect(rule(chat, ".chat-composer__leading:empty")).toMatch(/display:\s*none/);
    expect(rule(octant, ".composer-input")).toContain("round(");
    expect(rule(octant, ".composer-input")).toMatch(/line-height:\s*var\(--oct-composer-line\)/);
    expect(rule(octant, ".composer-field__attach,\n.composer-field__actions")).toContain(
      "var(--oct-composer-line)",
    );
  });

  it("stands New thread's question and composer at one height from the sheet's top, so nothing under them moves them", () => {
    // The question keeps its own height rather than taking the free height,
    // and the column starts at a fixed distance from the top: what comes or
    // goes under the composer (a notice, a Project setup, the foot's counts)
    // never moves the question or the box.
    expect(rule(surface, ".welcome__heading")).toMatch(/flex:\s*0 0 auto/);
    expect(rule(surface, ".welcome")).toMatch(/padding-block:\s*var\(--oct-welcome-top\) 12px/);
    expect(surface).not.toContain(".home-start");
  });

  it("holds New thread's foot line at one height whatever it says, at the column's foot", () => {
    const foot = rule(surface, ".new-thread-foot");
    expect(foot).toMatch(/height:\s*var\(--oct-composer-cell\)/);
    expect(foot).toMatch(/margin:\s*auto 0 0/);
    expect(foot).toMatch(/white-space:\s*nowrap/);
  });

  it("centres New thread's foot line as one run, shortens counts on narrow widths, and keeps Home's focus edge unclipped", () => {
    const foot = rule(surface, ".new-thread-foot");
    expect(foot).toMatch(/display:\s*flex/);
    expect(foot).toMatch(/justify-content:\s*center/);
    expect(foot).not.toMatch(/overflow:/);
    const counts = rule(surface, ".new-thread-foot__counts");
    expect(counts).toMatch(/min-width:\s*0/);
    expect(counts).toMatch(/overflow:\s*hidden/);
    expect(counts).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(surface, ".new-thread-foot__count")).toContain("color: var(--oct-fg-strong);");
    // The link fits the line's 28px: at its own height, with the recipe's 1px
    // border, it stood 30px tall, and the line, which clipped, cut the bottom
    // off its focus edge.
    const home = rule(surface, ".new-thread-foot__home");
    expect(home).toMatch(/height:\s*var\(--oct-composer-cell\)/);
    expect(home).toMatch(/flex:\s*none/);
  });
  it("stands an Inbox card's rows, group heads and notes on the 16px its label and filters stand on", () => {
    // The card's body takes 8px and each row 8px more; a row at 12px put its
    // glyph and text 4px right of the label above it.
    expect(rule(inbox, ".inbox-card__body")).toMatch(/padding:\s*0 var\(--oct-space-2\)/);
    expect(rule(inbox, ".inbox-card__head")).toMatch(/padding:\s*0 var\(--oct-space-4\)/);
    expect(rule(inbox, ".inbox-view__row")).toMatch(/padding:\s*var\(--oct-space-2\);/);
    expect(rule(inbox, ".inbox-card .inbox-row:has(> :not(.inbox-view__row))")).toMatch(
      /padding:\s*var\(--oct-space-2\);/,
    );
    expect(rule(inbox, ".inbox-group__head")).toMatch(/padding:\s*0 var\(--oct-space-2\)/);
  });

  it("ends the To-dos card on the edge the Inbox's cards end on, at every window width", () => {
    const measure = (sheet: string, selector: string) =>
      [
        ...sheet.matchAll(new RegExp(`${selector} \\{\\s*--oct-surface-measure:\\s*(\\d+)px`, "g")),
      ].map((match) => match[1]);
    expect(measure(todos, "\\.todos-page")).toEqual(measure(inbox, "\\.inbox-page"));
    expect(measure(inbox, "\\.inbox-page")).toEqual(["980", "1240"]);
  });

  it("keeps a Review tile's findings blocks 12px apart, as the list keeps its own blocks", () => {
    expect(
      rule(dock, ".right-utility-dock__tool .git-history__list--changes .code-local-review"),
    ).toMatch(/gap:\s*var\(--oct-space-3\)/);
  });
});
