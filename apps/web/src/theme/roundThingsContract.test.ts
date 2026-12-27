import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = join(process.cwd(), "src");

function sourceFiles(directory: string, suffix: string): ReadonlyArray<string> {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path, suffix));
    else if (entry.endsWith(suffix) && !entry.includes(".test.")) found.push(path);
  }
  return found;
}

// Limit the pill token to inherently round marks and the deliberately round
// controls listed below. Other controls use the shared control radius.
const ROUND_SELECTORS: ReadonlyArray<string> = [
  // Switches and radio buttons.
  "input.switch",
  "input.switch::after",
  '.octant-switch[data-slot="switch"]',
  '.octant-switch[data-slot="switch"] > [data-slot="switch-thumb"]',
  ".canvas-mockup__switch",
  ".canvas-mockup__knob",
  '.check input[type="radio"]',
  '.check input[type="radio"]:checked::after',
  ".device-pick__radio",
  ".code-where__dot",
  ".sidebar-row-layout-height__dot",
  // A question card's one-choice mark and its chosen dot.
  ".questionnaire__mark",
  '[data-checked] > .questionnaire__mark::after, .questionnaire__mark[data-checked]:not([data-shape="check"])::after',
  // A to-do's tick: the To-dos design draws it as a circle, as a radio is.
  ".todo-row__check",
  // Avatars and monogram glyphs.
  ".avatar",
  ".user-avatar",
  // The rail's account face is the avatar's hover and focus ring.
  ".rail-account, .rail-account__face",
  // Navigator keeps a round mark at the head of its panel.
  ".navigator-panel__face",
  ".skeleton-circle",
  ".canvas-mockup__avatar",
  ".provider-glyph--monogram",
  // A pull request's author, by initial, at the head of its overview.
  ".pr-detail__initial",
  ".pr-detail__timeline-dot",
  ".pr-comment__avatar",
  ".pr-state-pill",
  // Status dots, live marks and unread marks.
  ".octant-status-dot",
  ".tag .dot",
  ".statuslist .dot",
  ".filetab .dirty",
  ".chart-dot",
  ".prov-state::before",
  ".endpoint-state__dot",
  ".thread-row-info-card__pr-checks",
  '.dock-tile__control[data-active="true"]::after',
  '.code-diff-pane__controls .octant-menu__trigger[data-active="true"]::after',
  ".library__dot",
  ".project-color-dot",
  ".device-dot",
  ".canvas-block__summary-dot",
  ".canvas-workspace-tab__agent-dot",
  // Who wrote a comment: a person's or the agent's mark.
  ".canvas-comments__face",
  ".design-studio__agent-dot",
  ".canvas-block__note::before",
  // A callout's tone dot before its first line, as the frame kit draws it.
  ".canvas-block__callout-title::before, .canvas-block__callout > .chat-rich-text:first-child > :is(p, h2, h3, h4):first-child::before",
  // The page's annotation toolbar under a Browser page: one pill, and the
  // tools in it are circles because they sit inside a pill.
  ".browser-annotate__pill",
  ".browser-annotate__tool",
  // The line a message from another thread or agent shows as, 36px high.
  ".sender-line__pill",
  // The one-line things at a thread's foot, 36px high, and the controls inside
  // the notice's round end.
  ".thread-pill",
  ".composer-notice > button:not(.work-pill__open)",
  // The whole work pill is its button, so the focus edge follows the pill.
  ".work-pill > .work-pill__open",
  // Send and Stop, the one round control in the composer's field.
  '.composer-field__actions > button[data-size="icon"]:is( [data-variant="default"], [data-variant="ink"], [data-variant="secondary"] )',
  ".content-tab__busy",
  ".content-tab__dirty",
  ".settings-accent__dot",
  ".thread-activity-pip__pulse",
  ".code-project-views__color-dot",
  ".code-project-views__filter-dot",
  // The state a group of the sidebar's list is in, before its heading's words.
  ".sidebar-fold__dot::before",
  // A thread's state on its row: working on Home, in the list, in search and on
  // a Project's mark in the rail; and that a thread asks while the list is hidden.
  ".home-section__row-dot",
  ".sidebar-navigation__thread-live",
  '.sidebar-search-result__state[data-status="working"]::before',
  ".sidebar-rail__state",
  '.window-controls .window-chrome__button[data-needs-you="true"]::after',
  ".code-overview__lifecycle-mark",
  ".code-debug-breakpoint::before, .code-debug-breakpoint-unresolved::before",
  ".run-debug__breakpoint-mark",
  // A to-do's thread at work, beside its state's words.
  ".todo-row__state[data-phase]::before",
  ".project-overview[data-project-type] .project-overview__availability-dot",
  '.pull-request-chip[data-checks="failing"]::before, .pull-request-chip[data-checks="pending"]::before',
  '.inbox-view__row[data-unseen="true"] .oct-row-label::after',
  ".inbox-view__unseen::after",
  ".thread-task-viewer__mark",
  '.thread-task-viewer__steps > li[data-step-status="in-progress"] .thread-task-viewer__mark::after',
  // Count badges and numbered marks.
  ".bell .bell-count",
  // The rail's count on a destination's face.
  ".sidebar-rail__badge",
  ".first-run__rail-marker",
  ".first-run__session-total",
  ".endpoint-flow__step-number",
  ".provider-catalog__step-marker",
  ".library__step-mark",
  ".add-provider-wizard__steps li > span",
  // The round tick a to-do wears, on a list pinned to the Zen desk.
  '.zen-check .zen-checklist__label > [data-slot="checkbox"]',
  ".canvas-flow-board__callout",
  ".canvas-mockup__callout-mark",
  // Map route legend dots and numbered pin/stop marks.
  ".canvas-map__pin-badge",
  ".canvas-map__stop-index",
  ".canvas-map__route-chip-dot",
  ".settings-app-background__preset-mark",
  // A touch on the device's screen.
  ".device-touch",
  // Round colour swatches.
  ".bot-avatar-picker__swatch",
  ".browser-markup__swatch",
  ".claude-account-accent-picker__swatch",
  ".design-studio__swatch",
  ".provider-history__swatch",
  ".provider-history__token-swatch",
  // Meters, progress bars, and their fills.
  ".meter",
  ".zen-timer-bar",
  ".context-window-popover__meter",
  ".context-window-popover__limit-meter",
  ".rail-usage-card__bar",
  ".plan-usage-line__meter",
  ".plan-usage-line__meter-fill",
  ".home-meter__track",
  ".home-preview__track",
  ".canvas-mockup__progress-track, .canvas-mockup__slider-track",
  ".canvas-mockup__progress-fill",
  ".canvas-ref__progress-track",
  ".canvas-ref__progress-fill",
  ".goal-loop__burn-bar",
  ".environment-context__bar, .environment-context__meter",
  // A progress block under a look, drawn in the look's accent on its fill.
  "[data-look] .canvas-block__progress progress",
  ".provider-limits__window meter",
  ".provider-limits__window meter::-webkit-meter-bar",
  ".provider-limits__window meter::-webkit-meter-optimum-value",
  ".provider-limits__window meter::-moz-meter-bar",
  // A pooled window's placeholder for an account with no reading stands in
  // the meter track beside the other accounts' meters, so it keeps their shape.
  ".provider-limits__segment-empty",
  // Usage's token bar is a meter; the pace mark is a thin tick standing on a
  // limit's meter, rounded at its ends as the meter is.
  ".provider-history__token-bar",
  ".provider-limits__pace",
  // How many of a run's tests passed.
  ".code-test-pane__share > span",
  // Vitals' meters, one style for every amount that fills.
  ".vitals__meter",
  ".vitals__meter::-webkit-meter-bar",
  ".vitals__meter::-webkit-meter-optimum-value, .vitals__meter::-webkit-meter-suboptimum-value, .vitals__meter::-webkit-meter-even-less-good-value",
  // A slider's track and thumb, a scrollbar's thumb, and a sheet's grabber.
  ".octant-slider::-webkit-slider-runnable-track",
  ".octant-slider::-moz-range-track",
  ".octant-slider::-webkit-slider-thumb",
  ".octant-slider::-moz-range-thumb",
  ".canvas-mockup__slider-knob",
  ":where(*)::-webkit-scrollbar-thumb",
  ".monaco-scrollable-element > .scrollbar > .slider",
];

// The stylesheet blocks whose declaration reaches for a circle or the pill.
// It reads the shorthand (with a `/` second radius), the physical corner
// longhands (`border-top-left-radius`) and the logical ones
// (`border-start-start-radius`).
const roundDeclaration =
  /border(?:-[a-z]+-[a-z]+)?-radius:\s*[^;]*(?:--oct-radius-pill|\b9999?9px\b|\b50%|\b100%)/;

function roundBlocks(css: string): ReadonlyArray<string> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const stack: string[] = [];
  const hits: string[] = [];
  let buffer = "";
  for (const char of stripped) {
    if (char === "{") {
      stack.push(buffer.replace(/\s+/g, " ").trim());
      buffer = "";
    } else if (char === "}") {
      const selector = stack.pop() ?? "";
      if (roundDeclaration.test(buffer)) hits.push(selector);
      buffer = "";
    } else buffer += char;
  }
  return hits;
}

describe("what is allowed to be round", () => {
  it("rounds a control at the control radius and only inherently round things at the pill or a circle", () => {
    const allowed = new Set(ROUND_SELECTORS);
    const stray: string[] = [];
    for (const path of sourceFiles(webRoot, ".css")) {
      for (const selector of roundBlocks(readFileSync(path, "utf8"))) {
        if (!allowed.has(selector)) stray.push(`${relative(webRoot, path)}: ${selector}`);
      }
    }
    expect(stray).toEqual([]);
  });

  it("keeps every allow-listed selector alive, so the list cannot outlive what it names", () => {
    const seen = new Set<string>();
    for (const path of sourceFiles(webRoot, ".css")) {
      for (const selector of roundBlocks(readFileSync(path, "utf8"))) seen.add(selector);
    }
    expect(ROUND_SELECTORS.filter((selector) => !seen.has(selector))).toEqual([]);
  });

  it("uses the pill token and 9999px for nothing but the token's own definition", () => {
    const literal = /\b9999?9px\b/;
    const offenders = sourceFiles(webRoot, ".css")
      .filter((path) => literal.test(readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")))
      .map((path) => relative(webRoot, path));
    expect(offenders).toEqual(["styles/octant.css"]);
    const octant = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(octant.match(/\b9999?9px\b/g)).toHaveLength(1);
  });

  it("sees every spelling of a round corner", () => {
    for (const declaration of [
      "border-radius: var(--oct-radius-pill)",
      "border-radius: 4px / 50%",
      "border-radius: 9999px 0 0 9999px",
      "border-top-left-radius: 50%",
      "border-start-start-radius: var(--oct-radius-pill)",
      "border-end-end-radius: 9999px",
    ]) {
      expect(roundBlocks(`.x { ${declaration}; }`), declaration).toEqual([".x"]);
    }
    expect(roundBlocks(".x { border-radius: var(--oct-radius-sm); }")).toEqual([]);
  });

  it("gives a recipe the full round class only for a switch (2), a slider (1), and a colour swatch (1), counted per file", () => {
    const full = /\brounded(?:-[a-z]+)?-full\b|\brounded(?:-[a-z]+)?-\[(?:9999?9px|50%|100%)\]/g;
    const counts: Record<string, number> = {};
    for (const path of [...sourceFiles(webRoot, ".tsx"), ...sourceFiles(webRoot, ".ts")]) {
      const found = readFileSync(path, "utf8").match(full);
      if (found) counts[relative(webRoot, path)] = found.length;
    }
    expect(counts).toEqual({
      "profile/ProfileEditor.tsx": 1,
      "ui/shadcn/slider.tsx": 1,
      "ui/shadcn/switch.tsx": 2,
    });
  });
});
