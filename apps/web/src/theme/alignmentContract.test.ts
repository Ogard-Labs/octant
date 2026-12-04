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
  it("keeps one 4px gap between icon buttons at the sheet's corner and in the sidebar's header", () => {
    for (const selector of [".window-chrome__trailing", ".sidebar__primary-actions"]) {
      expect(rule(shell, selector), selector).toMatch(/gap:\s*var\(--oct-space-1\)/);
    }
  });

  it("draws the tool row as one tray of 28 by 24 segments 2px apart, the open tool lifted", () => {
    const tray = rule(shell, ".dock-tool-buttons");
    expect(tray).toMatch(/gap:\s*2px/);
    expect(tray).toMatch(/padding:\s*2px/);
    expect(tray).toMatch(/border-radius:\s*var\(--oct-radius-sm\)/);
    expect(tray).toMatch(/background:\s*var\(--oct-fill-3\)/);
    const segment = rule(shell, ".dock-tool-buttons .dock-tool-buttons__button");
    expect(segment).toMatch(/height:\s*var\(--oct-tray-segment-h\)/);
    // The shared icon button's 28px min-height held every segment at 28 tall.
    expect(segment).toMatch(/min-height:\s*var\(--oct-tray-segment-h\)/);
    expect(segment).toMatch(/border-radius:\s*max\(2px,\s*calc\(var\(--oct-radius-sm\) - 2px\)\)/);
    expect(octant).toMatch(/--oct-tray-segment-h:\s*24px;/);
    expect(octant).toMatch(/--oct-rail-button-h:\s*28px;/);
    expect(rule(shell, ".window-chrome__button")).toMatch(/width:\s*var\(--oct-rail-button-h\)/);
    const lifted = rule(
      shell,
      '.dock-tool-buttons .dock-tool-buttons__button[data-dock-tools-shown="true"]',
    );
    expect(lifted).toMatch(/background:\s*var\(--oct-fill-1\)/);
    expect(lifted).toMatch(/border-color:\s*var\(--oct-hairline\)/);
    expect(lifted).toMatch(/color:\s*var\(--oct-fg\)/);
  });

  it("answers hover and press on the lifted segment with its own steps over its fill", () => {
    const pressed = '.dock-tool-buttons .dock-tool-buttons__button[aria-pressed="true"]';
    const hover = rule(shell, `${pressed}:hover`);
    const active = rule(shell, `${pressed}:active`);
    expect(hover).toMatch(/background:/);
    expect(active).toMatch(/background:/);
    expect(hover).not.toBe(active);
    // They come after the lifted rule, which has the same specificity.
    expect(shell.indexOf(`\n${pressed}:hover`)).toBeGreaterThan(shell.indexOf(`\n${pressed},`));
  });

  it("keeps the open dot below the 16px glyph in a 24px segment", () => {
    const dot = rule(shell, '.dock-tool-buttons__button[data-dock-open="true"]::after');
    const px = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)(?:px)?`).exec(dot)?.[1]);
    // The glyph is centred in the segment's 22px inside the 1px border.
    const glyphBottom = (22 + 16) / 2;
    expect(22 - px("bottom") - px("height")).toBeGreaterThanOrEqual(glyphBottom);
  });

  it("draws the list's head as two rows: 36px for the filter field and New thread, 32px for the scope and the mode switch", () => {
    const row = rule(shell, ".sidebar__head-row");
    expect(row).toMatch(/min-height:\s*36px/);
    expect(row).toMatch(/gap:\s*var\(--oct-space-1\)/);
    expect(rule(shell, ".sidebar__head-scope")).toMatch(/min-height:\s*var\(--oct-nav-row-h\)/);
    expect(octant).toMatch(/--oct-nav-row-h:\s*32px;/);
    // The field and New thread are the head's 28px controls, and the field
    // takes the room New thread leaves.
    expect(rule(shell, ".sidebar-search__field")).toMatch(/height:\s*var\(--oct-rail-button-h\)/);
    expect(rule(shell, ".sidebar-search")).toMatch(/flex:\s*1 1 0/);
    // The list's own controls fill the second row up to the mode switch, which
    // keeps its width at the row's end.
    expect(rule(shell, ".sidebar__head-scope-slot")).toMatch(/flex:\s*1 1 0/);
    expect(rule(shell, ".sidebar__head-scope > .modeswitch")).toMatch(/flex:\s*none/);
  });

  it("collapses an empty place in the header's actions so it adds no second gap between controls", () => {
    expect(root).toMatch(/\.workspace-pane__actions > :empty,[^{]*\{[^}]*display:\s*none/);
  });

  it("draws Open in as a ghost button, with no border", () => {
    const trigger = rule(shell, ".open-in-menu__trigger");
    expect(trigger).toMatch(/border:\s*0/);
    expect(trigger).toMatch(/height:\s*28px/);
  });

  it("keeps the window's controls and the sheet's corner controls on one 8px end inset, and a tile bar's end on it", () => {
    const trailing = rule(shell, ".window-chrome__trailing");
    expect(trailing).toMatch(/padding:\s*0 var\(--oct-space-2\)/);
    const leading = rule(shell, ".shell-frame > .window-controls");
    expect(leading).toMatch(/padding-left:\s*var\(--oct-space-2\)/);
    const bar = rule(dock, ".dock-tile__bar");
    expect(bar).toMatch(/padding:\s*0 var\(--oct-space-2\) 0 var\(--oct-space-3\)/);
    // The hairline is inside the 32px: a border would put the controls' centre
    // on a half pixel.
    expect(bar).not.toMatch(/border-bottom/);
    expect(bar).toMatch(/box-shadow:\s*inset 0 -1px 0/);
    expect(rule(dock, ".dock-tile__control > svg")).toContain("var(--oct-icon-md)");
  });

  it("draws a 44px rail of 32px faces that start 4px under the window row, on every host", () => {
    expect(octant).toMatch(/--oct-rail-w:\s*44px;/);
    expect(octant).toMatch(/--oct-rail-face-h:\s*32px;/);
    const face = rule(shell, ".sidebar-rail__face");
    expect(face).toContain("width: var(--oct-rail-face-h);");
    expect(face).toContain("height: var(--oct-rail-face-h);");
    // The rail variant of the button draws no border, so the button is its
    // face and no negative margin gives a border back.
    expect(rule(shell, ".sidebar-rail__button")).not.toMatch(/margin/);
    expect(source("ui/shadcn/button.tsx")).toMatch(/rail:\s*"[^"]*border-0/);
    // The scrolling column starts 8px inside the window row and gives those
    // 8px back, so the first face stands 4px under the row (y 38) and its
    // badge, 4px over the face, is clear of the edge the column fades at.
    expect(rule(shell, ".sidebar-rail")).toContain(
      "padding-top: calc(var(--oct-window-row-h) - var(--oct-space-2));",
    );
    const scroll = rule(shell, ".sidebar-rail__scroll");
    expect(scroll).toContain(
      "padding: calc(var(--oct-space-2) + var(--oct-space-1)) 0 var(--oct-space-3);",
    );
    expect(scroll).toMatch(/gap:\s*var\(--oct-space-1\)/);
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

  it("keeps the dock bar's content box at the dock's width less 16px, from the 280px minimum up", () => {
    const toolbar = rule(dock, ".right-utility-dock__toolbar");
    // The bar never reserves the corner controls' room: that left a 0px content box
    // at 300px (349px of padding) and a clipped column.
    expect(toolbar).not.toContain("--octant-window-chrome-reserved-width");
    const padding = /padding:\s*4px (\S+) \S+ (\S+);/.exec(toolbar);
    expect(padding).not.toBeNull();
    const inset = (value: string | undefined) => (value === "var(--oct-space-2)" ? 8 : Number.NaN);
    const horizontal = inset(padding?.[1]) + inset(padding?.[2]);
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

  it("gives a two-line thread row 46px (42 compact) with 4px above and below, and a heading 12px of clearance", () => {
    // 4 + 20 + 18 + 4 = 46; compact lines of 18 and 16 make 4 + 18 + 16 + 4 = 42.
    expect(rule(shell, ".sidebar-navigation__thread")).toContain(
      "padding-block: var(--oct-space-1);",
    );
    expect(rule(shell, ".sidebar-navigation__thread")).toContain("--thread-line-context: 18px;");
    expect(rule(shell, ".sidebar-navigation__thread")).toContain("--thread-line-title: 20px;");
    const compact = rule(shell, 'html[data-octant-density="compact"] .sidebar-navigation__thread');
    expect(compact).toContain("--thread-line-title: 18px;");
    expect(compact).toContain("--thread-line-context: 16px;");
    // Settings draws the same row as a preview, on the same lines.
    expect(rule(read("sidebar-row-layout.css"), ".sidebar-row-layout-preview__row")).toContain(
      "--thread-line-context: 18px;",
    );
    // The preview follows the density too: it drew comfortable rows beside a
    // compact sidebar.
    expect(read("sidebar-row-layout.css")).toMatch(
      /html\[data-octant-density="compact"\] \.sidebar-row-layout-preview__row \{\s*--thread-line-context: 16px;\s*--thread-line-title: 18px;/,
    );
    // The heading's clearance is the list's own 12px gap; a margin on top of it
    // made 16px between groups.
    expect(root).not.toMatch(/\.activity-nav__group:not\(:first-child\) > h2 \{/);
    expect(rule(root, ".activity-nav")).toContain("gap: var(--oct-space-3);");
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
      /padding:\s*2px 0 2px var\(--pane-header-start\);/,
    );
    expect(splitWorkspace).toContain(
      'data-header-kind={showTabs ? "tabs" : showHeader ? "title" : "tools"}',
    );
    // With the sidebar hidden the window's controls stand over the same row,
    // and the title keeps its 20px from where they end.
    expect(rule(root, ".workspace-pane__header")).toMatch(
      /--pane-header-start:\s*calc\(\s*var\(--octant-window-controls-reach, 0px\) \+ var\(--pane-header-inset\)\s*\);/,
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

  it("draws a rail count as a small filled badge on the face's corner, with no border", () => {
    // A plain numeral at the icon's shoulder ran two digits across the glyph.
    const badge = rule(shell, ".sidebar-rail__badge");
    expect(badge).not.toMatch(/border:|outline/);
    expect(badge).toContain("border-radius: var(--oct-radius-pill);");
    expect(badge).toContain("background: var(--sidebar-tile-hue, var(--oct-fg-2));");
    // A numeral on a filled ground: the smallest step, in the strong weight
    // so it holds against the fill.
    expect(badge).toContain("font-size: var(--oct-text-2xs);");
    expect(badge).toContain("font-weight: var(--oct-weight-strong);");
    expect(badge).toContain("font-variant-numeric: tabular-nums;");
  });

  it("seats a rail badge on its face's top-right corner, ringed in the ground", () => {
    const badge = rule(shell, ".sidebar-rail__badge");
    expect(badge).toContain("top: -4px;");
    expect(badge).toContain("right: -3px;");
    expect(badge).toContain("box-shadow: 0 0 0 2px var(--octant-ground-opaque, var(--oct-bg));");
    // The ring ends where the hairline between the rail and the list starts, one
    // pixel inside the rail's edge (6 + 32 + 3 + 2 + 1), so it neither clips nor
    // paints over that line.
    expect(6 + 32 + 3 + 2 + 1).toBe(Number(/--oct-rail-w:\s*(\d+)px/.exec(octant)?.[1]));
  });

  it("draws a rail glyph at its own 20px in the 32px face, and a mode's at 16px in the tray", () => {
    expect(octant).toMatch(/--oct-icon-rail:\s*20px;/);
    const glyph = rule(shell, ".sidebar-rail__face > svg");
    expect(glyph).toContain("width: var(--oct-icon-rail);");
    expect(glyph).toContain("height: var(--oct-icon-rail);");
    const segment = rule(shell, ".sidebar-rail__modes .sidebar-rail__face");
    expect(segment).toContain("width: var(--oct-tray-segment-h);");
    expect(segment).toContain("height: var(--oct-tray-segment-h);");
    expect(rule(shell, ".sidebar-rail__modes .sidebar-rail__face > svg")).toContain(
      "width: var(--oct-icon-md);",
    );
  });

  it("heads a start screen section on its rows' glyph column and ends its count on their status chip", () => {
    // The card's 4px and a row's 8px. At 8px the title and the count each
    // stood 4px outside the rows they head.
    const homeList = source("home/home-list.css");
    expect(rule(homeList, ".home-list__head")).toContain("padding-inline: var(--oct-space-3);");
    expect(rule(homeList, ".home-list__card.home-list__card")).toContain(
      "padding: var(--oct-space-1);",
    );
    expect(rule(homeList, ".home-list__row.home-list__row")).toContain(
      "padding: var(--oct-space-2);",
    );
  });

  it("keeps one distance between every section under a start screen's composer", () => {
    const home = source("home/home.css");
    expect(rule(home, ".home-dashboard")).toContain("gap: var(--oct-space-6);");
    expect(rule(source("home/home-list.css"), ".home-list")).toContain("gap: var(--oct-space-6);");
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

  it("ends the list with the app's name, on its rows' text line and level with the rail's account face", () => {
    const foot = rule(shell, ".sidebar__primary > .sidebar__application-identity");
    expect(foot).toContain("padding-inline: calc(var(--oct-space-2) + var(--oct-nav-inset));");
    // 28px, 8px off the window's bottom edge: the account face's own box.
    expect(foot).toContain("flex-basis: var(--oct-rail-button-h);");
    expect(foot).toContain("margin-bottom: var(--oct-space-2);");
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

  it("keeps Home in one place on New thread's foot line whatever the counts say", () => {
    // Centred as one run, Home moved about 100px right when the first counts
    // arrived and again whenever a thread started or stopped working. It holds
    // the middle column, and the counts grow leftward from it.
    expect(rule(surface, ".new-thread-foot")).toMatch(
      /grid-template-columns:\s*minmax\(0, 1fr\) auto minmax\(0, 1fr\)/,
    );
    expect(rule(surface, ".new-thread-foot__counts")).toMatch(/text-align:\s*end/);
    // The link fits the line's 28px: at its own height, with the recipe's 1px
    // border, it stood 30px tall, and the line, which clipped, cut the bottom
    // off its focus edge.
    expect(rule(surface, ".new-thread-foot__home")).toMatch(/height:\s*var\(--oct-composer-cell\)/);
    expect(rule(surface, ".new-thread-foot")).not.toMatch(/overflow:/);
  });

  it("ends New thread's foot line with Home on a column too narrow for the counts to fit half of it", () => {
    // On a 390px phone the column is about 350px, and the middle column left
    // the counts half the line: "2 threads need you · 1 working" was cut to
    // "2 threads need you · 1…" while the line's right third stayed empty.
    // The column is the container, so two panes side by side ask their own
    // width, and the width is in em so the step follows the window's text size.
    expect(rule(surface, ".welcome")).toMatch(/container:\s*new-thread \/ inline-size/);
    const from = surface.indexOf("\n@container new-thread (");
    expect(from, "the foot line has a narrow-column rule").toBeGreaterThanOrEqual(0);
    const narrow = surface.slice(from, surface.indexOf("\n}", from));
    expect(narrow).toMatch(/^\n@container new-thread \(width < [\d.]+em\) \{/);
    expect(narrow).toMatch(
      /\.new-thread-foot \{\s*grid-template-columns:\s*minmax\(0, 1fr\) auto;/,
    );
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
