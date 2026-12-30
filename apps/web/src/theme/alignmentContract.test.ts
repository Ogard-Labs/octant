import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(resolve(import.meta.dirname, "../styles", file), "utf8");
const shell = read("shell.css");
const dock = read("dock.css");
const settings = read("settings.css");
const octant = read("octant.css");
const surface = read("surface.css");
const chat = read("conversation.css");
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
  "conversation.css",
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
  it("lets the code copy target grow with its label at larger interface sizes", () => {
    const copy = rule(chat, ".code-block__copy");
    expect(copy).toMatch(/height:\s*auto;/);
    expect(copy).toMatch(/min-height:\s*24px;/);
  });

  it("keeps one 4px gap between icon buttons at a thread header's end and in the sidebar's header", () => {
    expect(rule(root, ".workspace-pane__header-tools")).toMatch(/gap:\s*var\(--oct-space-1\)/);
    expect(rule(shell, ".sidebar__primary-actions")).toMatch(/gap:\s*var\(--oct-space-1\)/);
    expect(octant).toMatch(/--oct-rail-button-h:\s*28px;/);
    expect(rule(shell, ".window-chrome__button")).toMatch(/width:\s*var\(--oct-rail-button-h\)/);
  });

  it("heads the list with the mode switch, a full-width New thread row, optional inline search, and the Project scope", () => {
    const row = rule(shell, ".sidebar__head-row");
    expect(row).toMatch(/min-height:\s*var\(--oct-nav-row-h\)/);
    expect(row).toMatch(/gap:\s*var\(--oct-space-1\)/);
    // The mode switch and Search share the first rail button’s centre line.
    const mode = rule(shell, ".sidebar__head-mode");
    expect(mode).toMatch(/min-height:\s*var\(--oct-rail-face-h\)/);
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
    // Work and Code share one head row: the labelled Search, then the
    // creating icons at its end.
    expect(
      rule(shell, ".sidebar__head-mode .sidebar__primary-actions .sidebar__search-toggle"),
    ).toMatch(/font-size:\s*var\(--oct-text-detail\)/);
    expect(shell).not.toContain(".sidebar__new-thread--row");
    expect(rule(shell, ".sidebar__head-scope")).toMatch(/min-height:\s*var\(--oct-nav-row-h\)/);
    // The search field expands inside its row when toggled.
    const search = rule(shell, ".sidebar-search");
    expect(search).toMatch(/flex:\s*1 1 auto/);
    expect(rule(shell, ".sidebar-search__field")).toMatch(/height:\s*var\(--oct-rail-button-h\)/);
    expect(rule(shell, ".sidebar-search__field::placeholder")).toMatch(
      /color:\s*var\(--oct-field-hint, var\(--octant-text-muted\)\)/,
    );
    // The 16px glyph stands 6px into the field, on the rows' text edge.
    expect(rule(shell, ".sidebar-search__icon")).toMatch(
      /inset-inline-start:\s*calc\(\(var\(--oct-rail-button-h\) - var\(--oct-icon-md\)\) \/ 2\)/,
    );
    expect(rule(shell, ".sidebar__head-scope-slot")).toMatch(/flex:\s*1 1 auto/);
    expect(rule(shell, ".sidebar__head-scope-slot")).toMatch(/min-width:\s*0/);
    expect(shell).toMatch(
      /\.sidebar__head-row > \.sidebar__primary-actions,\s*\.sidebar__head-mode > \.sidebar__primary-actions\s*\{[^}]*flex:\s*none/,
    );
    // The scope row is independent: search never takes or hides it.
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

  it("starts a name right after its glyph in the Activity view too", () => {
    // The view gives a name a longer floor. Its rule replaced the one that
    // hands a glyph its own column, so the glyph took the name's and
    // "Ship 2.0" started 54px after its coordinator mark.
    const feed = shell.slice(
      shell.indexOf("\n.project-nav[data-activity-feed] .sidebar-navigation__thread-project {"),
    );
    expect(feed).toMatch(
      /^\n[^{]*\{\s*grid-template-columns:\s*minmax\(8ch, max-content\);[^{}]*&:has\(> :not\(\.sidebar-navigation__thread-project-label\)\)\s*\{\s*grid-template-columns:\s*auto minmax\(8ch, max-content\);/,
    );
  });

  it("keeps a linked issue's ticket on the list's row when its key no longer fits", () => {
    // The room kept before the provider's mark is the line's own gap. A wider
    // one left the fullest row a pixel short at the default width, and the
    // whole ticket wrapped out of sight.
    expect(shell).toMatch(
      /padding-inline-end:\s*calc\(\s*var\(--thread-provider-slot, var\(--thread-provider-mark\)\) \+ var\(--feed-gap, var\(--oct-space-2\)\)/,
    );
    // What each place shows is one place's own; the ticket drops its key first.
    expect(shell).not.toMatch(/\.project-nav\[data-activity-feed\][^{]*issue-key/);
    // The line shows whole things: what does not fit wraps out of a box one
    // line tall, and a long key gives up its prefix, never its number.
    for (const box of [
      '.sidebar-navigation__thread-environment:not([data-display="name-only"])',
      ".sidebar-navigation__thread-issue-run,\n.sidebar-navigation__thread-issue",
    ]) {
      expect(rule(shell, box), box).toMatch(/flex-wrap:\s*wrap/);
      expect(rule(shell, box), box).toMatch(
        /max-height:\s*max\(var\(--thread-line-context\), 16px\)/,
      );
    }
    // The number is laid first, so a prefix with no room for a whole ellipsis
    // wraps out as well: cut to 12px, "…" drew two dots.
    const key = rule(shell, ".sidebar-navigation__thread-issue-key");
    expect(key).toContain("flex-flow: row-reverse wrap;");
    expect(key).toContain("justify-content: flex-end;");
    expect(key).toContain("max-height: var(--thread-line-context);");
    expect(rule(shell, ".sidebar-navigation__thread-issue-key > :last-child")).toMatch(
      /flex:\s*none;\s*order:\s*-1;/,
    );
    const prefix = rule(shell, ".sidebar-navigation__thread-issue-prefix");
    expect(prefix).toContain("flex: 1 1 1.5em;");
    expect(prefix).toContain("grid-template-columns: minmax(0, max-content);");
  });

  it("stands Zen's App background and Your picture on the grid of the pictures under them", () => {
    const zen = source("styles/zen-surface.css");
    // The button's column was as wide as its longest word, and the label round
    // the file input had no border, so the two differed in size and height.
    expect(rule(zen, ".zen-appearance__preset-grid > .zen-appearance__preset")).toContain(
      "grid-template-columns: minmax(0, 1fr);",
    );
    expect(rule(zen, ".zen-appearance__upload")).toContain("border: 1px solid transparent;");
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
    // The hairline sits inside the 32px via ::after retracted 1px from vertical
    // seams: a border would put the controls' centre on a half pixel.
    expect(bar).not.toMatch(/border-bottom/);
    const barHairline = rule(dock, ".dock-tile__bar::after");
    expect(barHairline).toMatch(/right:\s*1px;/);
    expect(barHairline).toMatch(/left:\s*1px;/);
    expect(barHairline).toMatch(/height:\s*1px;/);
    // A header's icon control is the 28px face; its glyph is the 16px drawing
    // the control asks for, never sized here.
    expect(rule(dock, ".dock-tile__control")).toContain("height: var(--oct-rail-button-h);");
    expect(dock).not.toContain(".dock-tile__control > svg");
  });

  it("draws a 52px rail of 36px faces aligned directly under the window row, on every host", () => {
    expect(octant).toMatch(/--oct-rail-w:\s*52px;/);
    expect(octant).toMatch(/--oct-rail-face-h:\s*36px;/);
    const face = rule(shell, ".sidebar-rail__face");
    expect(face).toContain("width: var(--oct-rail-face-h);");
    expect(face).toContain("height: var(--oct-rail-face-h);");
    // The button is its 36px face round the 24px glyph, and a 4px gap keeps
    // 40px from one destination to the next.
    const button = rule(shell, ".sidebar-rail__button");
    expect(button).toMatch(/padding:\s*0;/);
    const faceH = Number(/--oct-rail-face-h:\s*(\d+)px/.exec(octant)?.[1]);
    expect(faceH + 4).toBe(40);
    // The rail variant of the button draws no border, so no negative margin
    // gives a border back.
    expect(button).not.toMatch(/margin/);
    expect(source("ui/shadcn/button.tsx")).toMatch(/rail:\s*"[^"]*border-0/);
    // The focus edge follows the button's corner, matching the 8px face corner.
    expect(source("ui/shadcn/button.tsx")).toMatch(/rail:\s*"[^"]*\brounded-lg\b/);
    expect(source("styles/tailwind.css")).toMatch(/--radius-lg:\s*var\(--radius\);/);
    expect(rule(shell, ".sidebar-rail__face")).toContain("border-radius: var(--oct-radius-sm);");
    // The scrolling column starts 8px inside the window row and gives those
    // 8px back, so the first face stands directly under the window row (y 34)
    // and its fade stays clear of that face.
    expect(rule(shell, ".sidebar-rail")).toContain(
      "padding-top: calc(var(--oct-window-row-h) - var(--oct-space-2));",
    );
    const scroll = rule(shell, ".sidebar-rail__scroll");
    expect(scroll).toContain("padding: var(--oct-space-2) 0 var(--oct-space-3);");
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

  it("stands a Settings section's rows on the heading's own edge, with no edge of its own", () => {
    const group = settings.slice(
      settings.indexOf(".settings-card-section--open\n  > :is(.setgroup"),
    );
    const body = group.slice(0, group.indexOf("}"));
    expect(body).toMatch(/background:\s*none;/);
    expect(body).toMatch(/border-top:\s*1px solid var\(--oct-hairline\);/);
    expect(body).not.toMatch(/outline/);
    expect(rule(settings, ".settings-view")).toContain("--oct-settings-row-inset: 0px;");
  });

  it("draws a boxed Settings section's edge inside its box so its rows keep an exact 16px inset", () => {
    const box = settings.slice(settings.indexOf(':is(.settings-view [data-boxed="true"]'));
    const body = box.slice(0, box.indexOf("}"));
    expect(
      rule(settings, '.settings-view .settings-card-section--open[data-boxed="true"]'),
    ).toContain("--oct-settings-row-inset: 16px;");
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
    // Titles and context track separate, whole-pixel line heights.
    expect(rule(shell, ".sidebar-navigation__thread-title")).toContain(
      "line-height: var(--thread-line-title);",
    );
    expect(
      rule(shell, ".sidebar-navigation__thread-context,\n.sidebar-navigation__thread-detail"),
    ).toContain("line-height: var(--thread-line-context);");
    expect(rule(projectThreads, ".move-thread__title")).toContain("var(--oct-line-label)");
  });

  it("gives a thread row Density's room over and under its words, closer lines in compact, and 12px clearance between groups", () => {
    const row = rule(shell, ".sidebar-navigation__thread");
    expect(row).toContain("padding-block: var(--thread-row-inset);");
    // The row and what stands on it (its actions, its state) read one set.
    const lines = ":is(.sidebar-navigation__thread-row, .sidebar-navigation__thread)";
    const [set = "", compact = ""] = [...shell.matchAll(/\n[^\n{}]*\{([^{}]*)\}/g)]
      .filter((match) => match[0].includes(`${lines} {`))
      .map((match) => match[1] ?? "");
    for (const each of [set, compact]) {
      expect(each).toMatch(/--thread-line-context:[^;]+var\(--oct-type-meta\)/);
      expect(each).toMatch(/--thread-line-title:[^;]+var\(--oct-type-row-label\)/);
    }
    expect(set).toContain("--thread-row-inset: var(--oct-list-row-pad, var(--oct-space-2));");
    expect(compact).toContain("var(--oct-leading-snug)");
    expect(compact).not.toContain("--thread-row-inset:");
    // The heading's clearance is the list's own 12px gap between groups.
    expect(root).not.toMatch(/\.activity-nav__group:not\(:first-child\) > h2 \{/);
    expect(rule(root, ".activity-nav")).toContain("gap: var(--oct-space-3);");
  });

  it("gives a Project's mark one box, whether it is the letters or the Project's picture", () => {
    const mark = rule(shell, ".project-mark,\n.project-icon");
    expect(mark).toContain("width: calc(var(--project-mark-size, 16) * 1px)");
    expect(mark).toContain("height: calc(var(--project-mark-size, 16) * 1px)");
    // The mark's own recipe is the one place it is sized: a list sets its size
    // by the property, never by a rule for the letters or for the picture.
    for (const sheet of readdirSync(resolve(import.meta.dirname, "../styles"))) {
      if (!sheet.endsWith(".css") || sheet === "shell.css") continue;
      expect(read(sheet), sheet).not.toMatch(
        /\.project-(?:mark|icon)\b[^{};]*\{[^}]*\b(?:width|height):/,
      );
    }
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

  it("aligns the Project views' first pill with the navigation inset", () => {
    expect(rule(code, ".code-project-views__inline")).toMatch(
      /padding:\s*0 var\(--oct-space-1\) 0 calc\(var\(--oct-nav-inset\) - var\(--oct-space-2\)\);/,
    );
  });

  it("ends the toast's dismiss button on the toast's own padding and draws its action as a 24px button beside it", () => {
    expect(rule(octant, ".toast")).toMatch(/padding:\s*var\(--oct-space-3\)/);
    const dismiss = rule(octant, ".toast__dismiss");
    expect(dismiss).toMatch(/margin:\s*0;/);
    expect(dismiss).toContain("var(--oct-toast-control-h)");
    expect(rule(octant, ".toast .toast-title")).toContain("min-height: var(--oct-toast-control-h)");
    expect(octant).toMatch(/--oct-toast-control-h:\s*24px;/);
    expect(dismiss).not.toMatch(/-\d+px/);
    expect(toast).toContain('size="icon-sm"');
    // One action stands in the trailing slot on the title's 24px line; a
    // long label ends in an ellipsis rather than pressing on the words.
    expect(toast).toMatch(/className="toast__action"[\s\S]*?size="sm"/);
    expect(rule(octant, ".toast .toast__action")).toMatch(/max-width:/);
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
    expect(rule(shell, ".folder-workspace__transcript")).toContain(
      "width: var(--oct-thread-column)",
    );
    expect(rule(shell, ".folder-workspace__transcript-trail")).toContain(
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

  it("gives Settings one rhythm: a 24px gutter, 24px over the title and between sections, 48px under the last", () => {
    expect(rule(settings, ".settings-view")).toMatch(
      /--oct-settings-gutter:\s*var\(--oct-space-6\);/,
    );
    expect(rule(settings, ".settings-section-stack")).toMatch(/gap:\s*var\(--oct-space-6\)/);
    expect(rule(settings, ".settings-view__content-inner")).toMatch(
      /padding:\s*var\(--oct-space-6\) var\(--oct-settings-gutter\) var\(--oct-space-12\)/,
    );
    expect(rule(settings, ".settings-view__page-bar")).toMatch(
      /padding:\s*0 var\(--oct-settings-gutter\);/,
    );
  });

  it("draws Settings' two columns where they will be while it loads, and one at the same width", () => {
    const columns = "grid-template-columns: max(236px, 16.875rem) minmax(0, 1fr);";
    expect(rule(settings, ".settings-view__columns")).toContain(columns);
    expect(rule(dock, ".settings-loading__columns")).toContain(columns);
    for (const frame of [rule(settings, ".settings-view"), rule(dock, ".settings-loading")]) {
      expect(frame).toContain("container: settings-frame / inline-size;");
      expect(frame).toContain("height: 100%;");
    }
    for (const sheet of [settings, dock]) {
      expect(sheet).toContain("@container settings-frame (max-width: 919px) {");
    }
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

  it("draws a header's environment mark without a box and the rail's divider in the one hairline", () => {
    // The mark is its glyph alone, in the quiet ink, with no box round it.
    expect(rule(root, ".environment-mark")).not.toMatch(/border|background/);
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

  it("counts what waits in a 16px accent pill on the rail face's corner, in the smallest text role", () => {
    const badge = rule(shell, ".sidebar-rail__badge");
    expect(badge).not.toMatch(/border:|outline/);
    expect(badge).toContain("border-radius: var(--oct-radius-pill);");
    expect(badge).toContain("background: var(--primary);");
    expect(badge).toContain("color: var(--primary-foreground);");
    expect(badge).toContain("min-width: 16px;");
    expect(badge).toContain("height: 16px;");
    expect(badge).toContain("font-size: var(--oct-text-2xs);");
    expect(badge).toContain("font-variant-numeric: tabular-nums;");
  });

  it("steps the rail's count past its face's top-right corner, so the glyph under it stays whole", () => {
    const badge = rule(shell, ".sidebar-rail__badge");
    expect(badge).toContain("top: -3px;");
    expect(badge).toContain("right: -6px;");
    // "99+" is as wide as the glyph, so it stands over it.
    expect(rule(shell, ".sidebar-rail__badge[data-over]")).toContain("top: -5px;");
    // The ring is the ground the rail stands on: the sidebar's beside the list,
    // the page's while the list is hidden.
    expect(badge).toContain("box-shadow: 0 0 0 2px var(--sidebar-rail-ground);");
    expect(rule(shell, ".sidebar-rail")).toContain(
      "--sidebar-rail-ground: var(--octant-workspace-base);",
    );
    expect(rule(shell, ".sidebar-rail--beside")).toContain(
      "--sidebar-rail-ground: var(--octant-sidebar);",
    );
    // The 36px face sits with 8px either side inside the 52px rail.
    expect(8 + 36 + 8).toBe(Number(/--oct-rail-w:\s*(\d+)px/.exec(octant)?.[1]));
  });

  it("draws a rail glyph at the size every control draws, never sized by the stylesheet", () => {
    expect(octant).not.toContain("--oct-icon-rail");
    expect(shell).not.toContain(".sidebar-rail__face > svg");
    expect(source("shell/SidebarRail.tsx")).toMatch(/<Icon\s+size=\{16\}/);
    // The rail holds no mode switch: the sidebar's head draws it.
    expect(shell).not.toContain(".sidebar-rail__modes");
  });

  it("stands a Home section's heading, its rows' marks and the composer on the page's one left edge", () => {
    // The heading has no inset, and a row's room past its words is taken back
    // by the list's margin, so the marks stand under the heading's first
    // letter and the chips and buttons end where the composer ends.
    expect(rule(surface, ".home-section__head")).not.toMatch(/padding|margin/);
    const rows = rule(surface, ".home-section__rows");
    expect(rows).toContain("margin: 0 calc(var(--oct-space-2) * -1);");
    const row = rule(surface, ".home-section__row");
    expect(row).toContain("padding: var(--oct-space-1) var(--oct-space-2);");
    expect(row).toContain("grid-template-columns: 16px minmax(0, 1fr) auto;");
    // A row that opens is a bare button, and the button's own inline padding
    // stood its mark 8px inside the heading's edge.
    const face = rule(
      source("home/sections/home-sections.css"),
      ".home-section__face.home-section__face",
    );
    expect(face).toContain("padding: 0;");
  });

  it("stands a hover-only transcript row in the space between rows, only where it ends its turn", () => {
    const hoverRows = rule(
      components,
      [
        ".turn-user > .turn-message-meta:last-child,",
        ".turn-user > .turn-action-menu:last-child > .turn-message-meta:last-child",
      ].join("\n"),
    );
    expect(hoverRows).toContain("margin-bottom: calc(var(--oct-space-5) * -1);");
    // A reply's foot line is read at rest, so it gives up only the room its row
    // holds over its words. A line inside a turn's menu gives it through the
    // menu, so More, at the menu's foot, keeps to the line.
    const footLines = rule(
      components,
      [
        '.turn-agent > .turn-actions:last-child:not([data-latest="true"]),',
        '.turn-agent > .turn-action-menu:has(> .turn-actions:not([data-latest="true"]))',
      ].join("\n"),
    );
    expect(footLines).toContain("margin-bottom: calc(var(--oct-space-2) * -1);");
  });

  it("ends the list with its own rows, with no footer strip under them", () => {
    // The strip held the app's name, Keyboard shortcuts and Open settings;
    // Settings and the account menu hold those now (2026-12-07).
    expect(shell).not.toContain(".sidebar__primary > .sidebar__application-identity");
    expect(shell).not.toContain(".sidebar__footer-button");
    expect(rule(shell, ".sidebar-rail__column")).toContain("padding: 0 0 var(--oct-space-2);");
    // With no foot the list scrolls to the window's edge; ending 8px above it,
    // it cut its last row in two over an empty strip.
    const last =
      ".sidebar__browse:last-child > .sidebar-navigation:has(.project-nav__list:last-child)";
    expect(rule(shell, last)).toContain("margin-bottom: calc(-1 * var(--oct-space-2));");
    expect(rule(shell, last)).toMatch(
      /\.project-nav__list \{\s*padding-bottom: var\(--oct-space-2\);/,
    );
    // The same over a foot: the list runs to the foot's line.
    expect(rule(projectThreads, ".project-nav__list:not(:last-child)")).toContain(
      "padding-bottom: var(--oct-space-2);",
    );
    expect(rule(projectThreads, ".sidebar-live-dock")).not.toContain("margin-top");
  });

  it("fades a thread row at the edge the sidebar's list goes on past, and at no other time", () => {
    // The last row over the Working group was cut through its letters.
    // Without scroll timelines, in forced colours and in increased contrast none is drawn.
    const [, boxes, fades] =
      /@supports \(animation-timeline: scroll\(\)\) \{\s*@media \(forced-colors: none\) \{\s*:where\(html:not\(\[data-octant-increased-contrast="true"\]\)\)\s*:where\(([^{]*)\) \{([^}]*)\}/.exec(
        projectThreads,
      ) ?? [];
    expect(fades).toContain("animation-timeline: scroll(self block), scroll(self block);");
    expect(fades).toContain("scroll-padding-block: var(--oct-space-6);");
    // Snoozed alone in the foot scrolls its own rows, not the foot.
    expect((boxes ?? "").split(",").map((box) => box.replaceAll(/\s+/g, " ").trim())).toEqual([
      ".project-nav__list",
      ".sidebar-live-dock",
      '.sidebar-live-dock:has(> [data-shelf="snoozed"]:only-child) > .activity-nav__group > .project-threads',
    ]);
    // At rest both fades are 0px deep, so a list that fits keeps every row whole.
    for (const edge of ["top", "bottom"]) {
      expect(projectThreads).toMatch(
        new RegExp(`@property --thread-list-fade-${edge} \\{[^}]*initial-value: 0px;`),
      );
    }
    // Where the drawer scrolls as one column, the foot's ground hides the rows under it.
    const narrow = shell.slice(shell.indexOf("The drawer scrolls as one column"));
    expect(rule(narrow, "  .project-nav__list")).toContain("mask-image: none;");
    expect(rule(narrow, "  .sidebar-live-dock")).toContain("mask-image: none;");
  });

  it("draws the rule beside reasoning at 1px in the strong border, which reads where the hairline did not", () => {
    // A reasoning rule is thin, not a 2px quote bar; the hairline was 1.2:1.
    expect(rule(octant, ".thinking")).toMatch(
      /border-left:\s*1px solid var\(--octant-border-strong\)/,
    );
    // A step's reasoning is set in under its row's words instead, with no rule.
    expect(rule(components, ".turn-activity__thinking-body")).not.toContain("border");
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

  it("keeps the composer's prompt line whole", () => {
    expect(rule(octant, ".composer-input")).toContain("round(");
    expect(rule(octant, ".composer-input")).toMatch(/line-height:\s*var\(--oct-composer-line\)/);
    expect(rule(octant, ".composer-field__attach,\n.composer-field__actions")).toContain(
      "var(--oct-composer-line)",
    );
  });

  it("stands New thread's question and composer at one height from the stage's top, so nothing under them moves them", () => {
    // The question keeps its own height rather than taking the free height,
    // and the column starts at a fixed distance from the top: what comes or
    // goes under the composer (a notice, the way to the tour) never moves the
    // question or the box. The line under the question lifts the question
    // instead, so turning the coordinator option on moves no box either.
    expect(rule(surface, ".welcome__heading")).toMatch(/flex:\s*0 0 auto/);
    expect(rule(surface, ".welcome__heading")).toMatch(/align-content:\s*end/);
    expect(rule(surface, ".welcome")).toMatch(/padding-block:\s*var\(--oct-welcome-top\) 12px/);
    expect(surface).not.toContain(".home-start");
  });

  it("counts the stage's top row once in the start column's distance, so Chat's welcome and New thread stand the question at one height", () => {
    // A start pane with no header keeps the stage's top row clear, and that
    // row is part of the column's distance from the stage's top. Counted
    // twice, Chat's welcome stood the question 42px lower than a New thread
    // draft, whose tools row lies over the stage's first row.
    expect(shell.replace(/\s+/g, "")).toContain(
      '.workspace-pane:is([data-surface-kind="welcome"],[data-surface-kind="draft-thread"]):not(:has(>.workspace-pane__header)).welcome{padding-top:calc(var(--oct-welcome-top)-var(--oct-pane-header-h));}',
    );
  });

  it("stands the way to the tour at the column's foot, centred, with its focus edge unclipped", () => {
    const foot = rule(surface, ".new-thread-foot");
    expect(foot).toMatch(/min-height:\s*var\(--oct-composer-cell\)/);
    expect(foot).toMatch(/margin:\s*auto 0 0/);
    expect(foot).toMatch(/display:\s*flex/);
    expect(foot).toMatch(/justify-content:\s*center/);
    expect(foot).not.toMatch(/overflow:/);
  });
  it("stands the Inbox's rows, group heads and filters on the page's left edge, under the title and the tabs", () => {
    // The list reaches 12px past the column and each row is inset as far, so a
    // row's fill has room and its words still start where the title does. The
    // filter chips are the tabs' kind of choice and start on the tabs' edge.
    const pageList = read("page-list.css");
    expect(rule(inbox, ".inbox-card__body")).not.toContain("margin-inline");
    expect(rule(pageList, ".page-list")).toMatch(/margin:\s*0 calc\(var\(--oct-space-3\) \* -1\);/);
    expect(rule(pageList, ".page-list > li")).toMatch(/padding-inline:\s*var\(--oct-space-3\);/);
    expect(rule(inbox, ".inbox-card__head")).toMatch(
      /padding:\s*0 var\(--oct-space-4\) var\(--oct-space-2\) 0;/,
    );
    // What stands inside a row, or heads a group of them, adds no inset of its own.
    expect(rule(inbox, ".inbox-view__row")).toMatch(
      /padding:\s*var\(--oct-list-row-pad, var\(--oct-space-2\)\) 0;/,
    );
    expect(rule(inbox, ".inbox-group__head")).not.toContain("padding");
  });

  it("holds the Inbox's open question to 680px, so Reply stands near the choice it sends", () => {
    expect(rule(inbox, ".inbox-card .inbox-row.inbox-row[data-open]")).toMatch(
      /max-width:\s*680px;/,
    );
  });

  it("starts a table's heads and names on the left edge of the page or the panel around it", () => {
    // The table's rows are inset 12px for their wash, and the table reaches
    // back as far, so its words start under the title and the search field.
    const table = read("surface-table.css");
    expect(table).toMatch(
      /\.surface-table__head,\s*\.surface-table__rows \{\s*margin-inline: calc\(-1 \* var\(--oct-space-3\)\);/,
    );
    expect(table).toMatch(
      /\.surface-table__head,\s*\.surface-table__row \{[^}]*padding-inline: var\(--oct-space-3\);/,
    );
    // The side panel's 20px padding holds the same reach, so its table keeps it.
    expect(read("artifacts.css")).not.toMatch(/\.artifact-table--dock[^{]*\{[^}]*margin-inline/);
  });

  it("starts the open automation card's name where the suggested cards' names start", () => {
    // The suggested cards draw their hairline inside as a shadow; the open
    // card's dashed edge is a real 1px border, and on the same padding its
    // name stood 1px right of and below the names beside it.
    const automation = read("automation.css");
    expect(rule(automation, ".automation-center__suggestion")).toMatch(
      /padding:\s*var\(--oct-space-3\);/,
    );
    const open = rule(automation, ".automation-center__suggestion--new");
    expect(open).toMatch(/border:\s*1px dashed/);
    expect(open).toMatch(/padding:\s*calc\(var\(--oct-space-3\) - 1px\);/);
  });

  it("ends every list page on one edge: one measure, named once, that no page sets for itself", () => {
    const styles = resolve(import.meta.dirname, "../styles");
    const set = readdirSync(styles)
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) =>
        [...read(file).matchAll(/--oct-surface-measure:\s*([^;]+);/g)].map(
          (match) => `${file} ${match[1] ?? ""}`,
        ),
      );
    expect(set).toEqual(["surface.css 960px"]);
    // Nor by its own column: only the shell gives a page's column a width.
    for (const page of [inbox, todos, read("agents-center.css"), read("automation.css")]) {
      expect(page).not.toMatch(/> \.surface__inner \{[^}]*(?:width|margin-inline):/);
    }
  });

  it("keeps a Review tile's findings blocks 12px apart, as the list keeps its own blocks", () => {
    expect(
      rule(dock, ".right-utility-dock__tool .git-history__list--changes .code-local-review"),
    ).toMatch(/gap:\s*var\(--oct-space-3\)/);
  });

  it("leaves a Review tile's code more than half the height, and scrolls the findings beside it", () => {
    const review = readFileSync(
      new URL("../checkout/code-review-pane.css", import.meta.url),
      "utf8",
    );
    const tile = ".right-utility-dock__tool .git-history__list--changes";
    expect(rule(review, `${tile} .code-local-review`)).toMatch(/max-height:\s*45%/);
    expect(rule(review, `${tile} .code-review-pane__findings`)).toMatch(/flex:\s*0 1 auto/);
    // A row keeps its own height when the list is shorter than its findings.
    expect(rule(review, ".code-review-pane__findings")).toMatch(/grid-auto-rows:\s*max-content/);
  });

  it("gives a details mark 24px at the least, so one that carries words keeps them on a line", () => {
    const summary = rule(
      readFileSync(resolve(process.cwd(), "src/settings/setting-row-note.css"), "utf8"),
      ".setrow-more__summary",
    );
    expect(summary).toMatch(/(?<!-)min-width:\s*24px;/);
    expect(summary).not.toMatch(/(?<!-)width:/);
  });
});
