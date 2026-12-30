import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { LIGHT_SEARCH_HIT } from "@octant/theme/editor-colors";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_CATEGORY_ORDER,
  PROVIDER_PART_ORDER,
  contextCategoryTone,
} from "../context/contextInspectorModel";

const webRoot = join(process.cwd(), "src");
const leftoverRadius = /border-radius:\s*(?:[5-9]|1[0-4])px\b/;
const leftoverButtonPaint = /\.btn-(?:primary|secondary|ghost|danger|icon|group)\b/;
const leftoverButtonClass = /\bbtn-(?:icon|group)\b/;

function sourceFiles(directory: string, suffix: string): ReadonlyArray<string> {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      found.push(...sourceFiles(path, suffix));
      continue;
    }
    if (entry.endsWith(suffix)) found.push(path);
  }
  return found;
}

function cssFiles(directory: string): ReadonlyArray<string> {
  return sourceFiles(directory, ".css");
}

describe("the public-block visual language", () => {
  it("does not leave old 5–14px radii on product chrome", () => {
    const leftovers = cssFiles(webRoot)
      .map((path) => ({
        path: relative(webRoot, path),
        css: readFileSync(path, "utf8"),
      }))
      .filter((file) => leftoverRadius.test(file.css))
      .map((file) => file.path);

    expect(leftovers).toEqual([]);
  });

  it("never underlines the model picker's settings group", () => {
    // The group holds labels and a slider, not a link. A leftover link recipe
    // on the same class underlined Effort, Default, Faster and Smarter.
    const rules = cssFiles(webRoot).flatMap((path) =>
      [
        ...readFileSync(path, "utf8").matchAll(/\.composer-model-picker__settings\s*\{([^}]*)\}/g),
      ].map((match) => match[1] ?? ""),
    );

    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).not.toMatch(/text-decoration/);
  });

  it("rounds every corner from a radius token", () => {
    // One role, one number: a corner is a token, square, a circle, or the 1–4px
    // of a mark. Rem literals rounded seven panels at seven sizes, and a rem
    // corner also shrinks with the interface font size while a token does not.
    const corner =
      /^(?:0|50%|inherit|[1-4]px|var\(--(?:oct-radius-[a-z-]+|radius-(?:sm|md|lg|xl))\))$/;
    // A part inside a control or a container is that radius less the gap
    // between them, written as one calc(), never below 2px for a control.
    const derived = /(?:max\(2px,\s*)?calc\(var\(--oct-radius-(?:sm|md|lg)\) - \d+px\)\)?/g;
    const declaration = /border(?:-[a-z]+-[a-z]+)?-radius:\s*([^;]+);/g;
    const strays = cssFiles(webRoot).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(declaration)]
        .map((match) => (match[1] ?? "").trim())
        .filter(
          (value) =>
            !value
              .replace(derived, "0")
              .split(/[\s/]+/)
              .every((part) => corner.test(part)),
        )
        .map((value) => `${relative(webRoot, path)}: ${value}`),
    );

    expect(strays).toEqual([]);
  });

  it("keeps no inset, corner, veil or shadow of a frame round the stage in any stylesheet", () => {
    // The window is two flat grounds and one line. The parts a framed stage was
    // built from are gone, so nothing can read a gap or a sheet's edge again.
    const framed =
      /--octant-(?:panel-gap|sheet-|stage-(?:gap-left|surface|inset|radius)|window-(?:row-top|radius)|bar-keep|rail-ground|depth-sheet|workspace-sheet-veil)/;
    for (const path of [
      ...cssFiles(webRoot),
      ...["tsx", "ts"]
        .flatMap((suffix) => sourceFiles(webRoot, `.${suffix}`))
        .filter((each) => !each.includes(".test.")),
    ]) {
      expect(readFileSync(path, "utf8"), relative(webRoot, path)).not.toMatch(framed);
    }
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    expect(shell).not.toMatch(/border-radius: 0 var\(--oct-radius-md\) var\(--oct-radius-md\) 0;/);
  });

  it("keeps the find bar below the transcript's edge fade", () => {
    // The find bar sits below the transcript's edge fade so it is never dimmed.
    const chat = readFileSync(join(webRoot, "styles/conversation.css"), "utf8");
    expect(chat).toMatch(/\.transcript-find \{[^}]*top: var\(--oct-space-3\);/);
  });

  it("gives every divider a rest, hover, grabbed and keyboard state without accent", () => {
    const dock = readFileSync(join(webRoot, "styles/dock.css"), "utf8");
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    for (const [source, handle] of [
      [dock, ".right-utility-dock__resize"],
      [dock, ".bottom-utility-panel__resize"],
      [shell, ".shell-frame__sidebar-resize"],
    ] as const) {
      expect(source).toContain(
        `${handle}:hover::before {\n  background: var(--octant-border-strong);`,
      );
      expect(source).toMatch(
        new RegExp(
          `${handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:active::before \\{\\s*(?:width|height): 2px;\\s*background: var\\(--oct-meta\\);`,
        ),
      );
    }
    expect(styles).toMatch(
      /\.workspace-split\[data-orientation="horizontal"\] > \.workspace-split__resize:active::before \{\s*width: 2px;\s*background: var\(--oct-meta\);/,
    );
    expect(styles).toMatch(
      /\.workspace-split\[data-orientation="vertical"\] > \.workspace-split__resize:active::before \{\s*height: 2px;\s*background: var\(--oct-meta\);/,
    );
    // A pane split's focusable element is an invisible range input; the
    // visible handle takes the one shared focus edge when it has the keyboard.
    expect(system).toMatch(
      /\n\.workspace-split__resize:has\(:focus-visible\) \{\s*outline: 2px solid var\(--oct-focus-edge\);\s*outline-offset: -2px;/,
    );
  });

  it("fades the transcript at its edges and keeps the rail's foot on screen", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const code = readFileSync(join(webRoot, "styles/checkout-workspace.css"), "utf8");
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const rail = readFileSync(join(webRoot, "shell/SidebarRail.tsx"), "utf8");
    // Chat, Work, and Code share one frame, so one fade: text under the pane
    // header's edge or above the composer ends in a fade, not a cut line.
    expect(system).toMatch(
      /\.transcript-scroll \{[^}]*mask-image: linear-gradient\(\s*to bottom,\s*transparent,\s*var\(--oct-fg\) var\(--oct-space-3\),\s*var\(--oct-fg\) calc\(100% - var\(--oct-space-3\) - var\(--oct-composer-overlap, 0px\)\),\s*var\(--oct-composer-fade, transparent\)\s*\);/,
    );
    // Extending the scrollport under the prompt must leave the last row and
    // keyboard targets above it when the reader follows the end.
    expect(system).toContain("margin-bottom: calc(-1 * var(--oct-composer-overlap));");
    expect(system).toContain("padding-bottom: calc(32px + var(--oct-composer-overlap, 0px));");
    expect(system).toContain("scroll-padding-bottom: var(--oct-composer-overlap, 0px);");
    expect(code).not.toMatch(/\.checkout-workspace__conversation \{[^}]*mask-image/);
    // Only the destinations scroll; Settings and usage stay put, so a short
    // window never cuts the last item through its icon or hides the foot.
    expect(shell).toMatch(/\.sidebar-rail__scroll \{[^}]*overflow-y: auto;[^}]*mask-image:/);
    expect(shell).toMatch(/\.sidebar-rail__column \{[^}]*overflow: hidden;/);
    expect(shell).toMatch(/\.sidebar-rail__foot \{[^}]*flex: none;/);
    expect(rail).toContain('className="sidebar-rail__scroll"');
    expect(rail).toContain('className="sidebar-rail__foot"');
  });

  it("gives the controls at a thread header's end one shape and no accent on a pressed divider", () => {
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    // A label, a chip with a chevron, and a square icon sat side by side as
    // three shapes at 24px and 28px: they are the 28px rail button's shape.
    expect(shell).toMatch(
      /\.project-action-buttons \[data-slot="button"\] \{\s*height: var\(--oct-rail-button-h\);\s*border-radius: var\(--oct-radius-sm\);/,
    );
    // The controls at the end of a thread's header are the window button
    // itself, so they cannot be a fourth shape.
    expect(readFileSync(join(webRoot, "shell/DockToolButtons.tsx"), "utf8")).toContain(
      'className="window-chrome__button"',
    );
    expect(readFileSync(join(webRoot, "shell/PaneDockTools.tsx"), "utf8")).toContain(
      'className="window-chrome__button"',
    );
    // A divider the pointer rests on after a click kept a bright accent line.
    // Hover is the strong border, grabbed the meta ink; keyboard focus is the one
    // shared focus edge.
    const strays: string[] = [];
    for (const path of cssFiles(webRoot)) {
      const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = (match[1] ?? "").trim();
        if (!/(?:resize|split-handle)/.test(selector)) continue;
        if (!/:(?:hover|focus-visible|active)/.test(selector)) continue;
        if (/accent|focus-ring/.test(match[2] ?? ""))
          strays.push(`${relative(webRoot, path)}: ${selector}`);
      }
    }
    expect(strays).toEqual([]);
  });

  it("gives every control one outline and every container another", () => {
    // Three numbers: a control's outline is the small token (8px), a container's
    // the medium one (12px), and the composer's box the large one (16px). The
    // recipes' control steps (`rounded-md`, `rounded-lg`) both land on the
    // control token and their `rounded-xl` on the container token, so a menu
    // and a popover share a corner and no recipe class is rewritten.
    const px = (source: string, pattern: RegExp) => Number(source.match(pattern)?.[1]);
    const tailwind = readFileSync(join(webRoot, "styles/tailwind.css"), "utf8");
    const theme = readFileSync(join(webRoot, "styles/shadcn-theme.css"), "utf8");
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(px(system, /--oct-radius-sm:\s*(\d+)px;/)).toBe(8);
    expect(px(system, /--oct-radius-md:\s*(\d+)px;/)).toBe(12);
    expect(px(system, /--oct-radius-lg:\s*(\d+)px;/)).toBe(16);
    expect(theme).toMatch(/--radius:\s*var\(--oct-radius-sm\);/);
    expect(tailwind).toMatch(/--radius-md:\s*var\(--radius\);/);
    expect(tailwind).toMatch(/--radius-lg:\s*var\(--radius\);/);
    expect(tailwind).toMatch(/--radius-xl:\s*var\(--oct-radius-md\);/);
    // The dialog is a container; the old 14px and 22px container radii and the
    // composer's own token are gone.
    expect(system).not.toMatch(/--oct-radius-composer:/);
    // The radius scale has one definition; the second, unread set is gone.
    const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
    expect(styles).not.toMatch(/--octant-radius-[a-z]+:/);
  });

  it("does not keep leftover .btn colour recipes beside the adapter", () => {
    const leftovers = cssFiles(webRoot)
      .map((path) => ({
        path: relative(webRoot, path),
        css: readFileSync(path, "utf8"),
      }))
      .filter((file) => leftoverButtonPaint.test(file.css))
      .map((file) => file.path);

    expect(leftovers).toEqual([]);
  });

  it("does not leave leftover OctantNativeSelect on product surfaces", () => {
    const leftovers = ["tsx", "ts"]
      .flatMap((suffix) => sourceFiles(webRoot, `.${suffix}`))
      .filter((path) => !path.includes(".test."))
      .map((path) => ({
        path: relative(webRoot, path),
        source: readFileSync(path, "utf8"),
      }))
      .filter((file) => file.source.includes("OctantNativeSelect"))
      .map((file) => file.path);

    expect(leftovers).toEqual([]);
  });

  it("draws every spacing utility on the pixel scale at the default interface size", () => {
    // Tailwind's step was a quarter rem and the root is the 13px interface
    // size, so `px-2.5` drew 8.125px and `p-1` 3.25px. The theme now sets the
    // step to 4px, and a utility may only name a step that lands on the scale
    // (4, 8, 12, 16, 20, 24, 32, 48, and 28 for a control's height): no half steps
    // and no 9, 10 or 11. A width that follows the type (a menu's minimum, a
    // terminal's height) is written in rem instead.
    const theme = readFileSync(join(webRoot, "styles/tailwind.css"), "utf8");
    expect(theme).toMatch(/--spacing:\s*4px;/);

    const scale = new Set([0, 4, 8, 12, 16, 20, 24, 28, 32, 48]);
    // Every utility Tailwind multiplies by the spacing step: padding, margin,
    // gap, the logical and inset forms, scroll offsets, sizes, and the
    // numeric forms of leading, columns and auto rows.
    const step =
      /(?<![\w-])-?(?:[\w[\]()=&>*#.,'^-]+:)*(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap-x|gap-y|h|w|size|min-h|min-w|max-h|max-w|top|left|right|bottom|start|end|inset|inset-x|inset-y|inset-s|inset-e|space-x|space-y|translate-x|translate-y|basis|indent|scroll-m|scroll-mx|scroll-my|scroll-mt|scroll-mb|scroll-ml|scroll-mr|scroll-p|scroll-px|scroll-py|scroll-pt|scroll-pb|scroll-pl|scroll-pr|leading|columns|auto-rows|auto-cols)-(\d+(?:\.\d+)?)(?![\w.%/\])-])/g;
    // A class fragment that builds a step at run time cannot be scanned.
    const built =
      /className=\{?[`"][^`"]*(?<![\w-])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|h|w|size|leading)-\$\{/;
    const files = ["tsx", "ts"]
      .flatMap((suffix) => sourceFiles(webRoot, `.${suffix}`))
      .filter((path) => !path.includes(".test."));
    const strays = files.flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(step)]
        .filter((match) => !scale.has(Number(match[1]) * 4))
        .map((match) => `${relative(webRoot, path)}: ${match[0]}`),
    );
    const buildsAStep = files
      .filter((path) =>
        readFileSync(path, "utf8")
          .split("\n")
          .some((line) => built.test(line)),
      )
      .map((path) => relative(webRoot, path));
    expect(buildsAStep).toEqual([]);
    expect(strays).toEqual([]);
  });

  it("takes a shared recipe's control height in rem so it follows the interface size", () => {
    // Spacing is pixels now, so `h-7` would draw a 28px control that no longer
    // grows with the interface size. A recipe's height is `round(…rem,2px)` or a
    // pixel token; a bare step of 20px or more is a control height.
    const height =
      /(?<![\w-])(?:[\w[\]()=&>*#.,'^-]+:)*(?:min-h|h|size)-(\d+(?:\.\d+)?)(?![\w.%/\])-])/g;
    const strays = sourceFiles(join(webRoot, "ui/shadcn"), ".tsx").flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(height)]
        .filter((match) => Number(match[1]) >= 5)
        .map((match) => `${relative(webRoot, path)}: ${match[0]}`),
    );

    expect(strays).toEqual([]);
  });

  it("does not leave leftover btn-icon or btn-group class names on product surfaces", () => {
    const leftovers = ["tsx", "ts"]
      .flatMap((suffix) => sourceFiles(webRoot, `.${suffix}`))
      .filter((path) => !path.includes(".test."))
      .map((path) => ({
        path: relative(webRoot, path),
        source: readFileSync(path, "utf8"),
      }))
      .filter((file) => leftoverButtonClass.test(file.source))
      .map((file) => file.path);

    expect(leftovers).toEqual([]);
  });

  it("draws the window as two flat grounds parted by one line from its top to its foot, with nothing framed and one hairline between the rail and the list", () => {
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8")
      .replace(/\s+/g, " ")
      .replace(/inset\( /g, "inset(");
    const browserWorkspace = readFileSync(
      join(webRoot, "styles/browser-workspace.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    const panel = (selector: string) => {
      const source = shell.includes(`${selector} {`) ? shell : browserWorkspace;
      const start = source.indexOf(`${selector} {`);
      expect(start, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
      return source.slice(start, source.indexOf("}", start));
    };
    const at = shell.indexOf("The window's frame.");
    expect(at).toBeGreaterThanOrEqual(0);
    const frame = shell.slice(at);
    const inFrame = (selector: string) => {
      const start = frame.indexOf(`${selector} {`);
      expect(start, `${selector} has a wide rule`).toBeGreaterThanOrEqual(0);
      return frame.slice(start, frame.indexOf("}", start));
    };
    // Both grounds are the shell's own paint, laid once: the sidebar's up to
    // the stage's left edge and the page's from there, each one flat colour.
    expect(shell).toMatch(
      /background: linear-gradient\( to right, var\(--octant-window-surface\) var\(--octant-stage-left, 0px\), var\(--octant-stage-ground\) 0 \); border: 0; border-radius: 0; box-shadow: none;/,
    );
    const tones = /\} \.shell \{ (--octant-ground-opaque[^}]*)\}/.exec(shell)?.[1] ?? "";
    expect(tones).toContain("--octant-ground-opaque: var(--octant-sidebar);");
    expect(tones).toContain("--octant-window-surface: var(--octant-ground-opaque);");
    expect(tones).toContain("--octant-panel-opaque: var(--octant-workspace-base);");
    expect(tones).toContain("--octant-stage-ground: var(--octant-panel-opaque);");
    // The stage's edges are said once, on the shell. The line, the panes and
    // the application ground read them from there: its left edge is the
    // sidebar's right edge with no gap, its right the window's, and its row
    // starts 2px down, on the line of the window's own controls.
    const edges =
      /\.shell\.shell-frame \{ (?:\/\*[^}]*?\*\/ )?(--octant-stage-top: [^}]*)\}/.exec(
        shell,
      )?.[1] ?? "";
    expect(edges).toContain("--octant-stage-top: var(--oct-sheet-top);");
    expect(edges).toContain("--octant-stage-right: 0px;");
    expect(edges).toMatch(
      /--octant-stage-left: calc\( var\(--octant-rail-offset, 0px\) \+ var\(--octant-rendered-sidebar-width\) \);/,
    );
    expect(readFileSync(join(webRoot, "styles/octant.css"), "utf8")).toMatch(
      /--oct-sheet-top: 2px;/,
    );
    // Only Navigator's pane moves an edge, and no state moves the row.
    expect(shell.match(/--octant-stage-top:/g)).toHaveLength(1);
    expect(shell.match(/--octant-stage-left:/g)).toHaveLength(1);
    expect(shell.match(/--octant-stage-right:/g)).toHaveLength(2);
    // One line colour is said for the window, and Settings' page list, which
    // stands in the stage, takes that same line.
    expect(shell).toMatch(
      /[^,] \.shell\.shell-frame \{ --octant-stage-edge-ink: 9%; --octant-pane-line: color-mix\(/,
    );
    expect(readFileSync(join(webRoot, "styles/settings.css"), "utf8")).toMatch(
      /\.settings-view__list \{[^}]*border-inline-end: 1px solid var\(--octant-pane-line, var\(--octant-border-soft\)\);/,
    );
    // The line between them runs the window's height and is the only thing the
    // frame draws: no side but its left, no corner, no shadow, no fill.
    const line = inFrame(".shell-frame::after");
    expect(line).toMatch(/top:\s*0;/);
    expect(line).toMatch(/bottom:\s*0;/);
    expect(line).toMatch(/left:\s*var\(--octant-stage-left\);/);
    expect(line).toMatch(/border-left:\s*1px solid var\(--octant-pane-line\);/);
    expect(line).not.toMatch(
      /[^-]right:|border(?:-top|-right|-bottom)?:|border-radius|box-shadow|background|inset/,
    );
    // The stage meets the window's edges. Its one inset is the 2px over its top
    // row, which it cuts at without cutting the dock's line that runs over it.
    const stage = inFrame(".shell-frame > .workspace-layer");
    expect(stage).toMatch(/margin-top:\s*var\(--octant-stage-top\);/);
    expect(stage).not.toMatch(/(?<!clip-)margin(?:-right|-bottom|-left)?:|padding/);
    expect(stage).toContain("overflow: clip;");
    expect(stage).toContain("overflow-clip-margin: var(--octant-stage-top);");
    expect(stage).toContain("isolation: isolate;");
    expect(stage).not.toMatch(/mask|clip-path|border|box-shadow|background/);
    // The thread's pane follows its grid column, starts at the stage's top and
    // stops where the bottom panel starts; every pane draws the shared fill,
    // never a literal colour.
    const thread = panel(".shell-frame > .workspace-layer::before");
    expect(thread).toMatch(/grid-column:\s*1/);
    expect(thread).toMatch(/background:\s*var\(--octant-pane-fill\)/);
    expect(thread).not.toMatch(/rgb\(|#[0-9a-f]{3,6}|margin/i);
    expect(panel(".shell-frame .bottom-utility-panel")).toMatch(
      /background:\s*var\(--octant-pane-fill\)/,
    );
    const overview = ".shell-frame .right-utility-dock:not(:has(.dock-tiles))";
    expect(panel(`${overview}::before`)).toMatch(/inset:\s*0/);
    // Nothing in the frame has a corner, a shadow, a gap or the depth a card
    // may wear.
    const panes = frame.slice(0, frame.indexOf("The window's clusters float"));
    expect(panes).not.toMatch(/box-shadow|border-radius|octant-depth/);
    expect(panes).not.toMatch(/row-gap|sheet-inset/);
    // A divider stands between two panes of the stage, on the left edge of the
    // second or the top edge of the lower one, over its content. The side panel
    // draws its own leading line, tiled or not, from the window's top edge to
    // its foot: drawn by its tiles alone, the line started under the tab bar.
    const dockLine = panel(".shell-frame .right-utility-dock::after");
    expect(dockLine).toMatch(/inset:\s*calc\(-1 \* var\(--octant-stage-top\)\) 0 0;/);
    expect(dockLine).toMatch(/border-left:\s*1px solid var\(--octant-pane-line\)/);
    expect(dockLine).not.toMatch(/border-(top|right|bottom)/);
    const bottomRule = panel(".shell-frame .bottom-utility-panel::after");
    expect(bottomRule).toMatch(/border-top:\s*1px solid var\(--octant-pane-line\)/);
    expect(bottomRule).not.toMatch(/border-(left|right|bottom)/);
    expect(shell).not.toContain(".shell-frame > .workspace-layer::after");
    // The line is a share of the ink mixed into the page's opaque colour, so it
    // shows on a near-black preset and on a glass tint alike: 9% in dark and 14%
    // in light, where both grounds are near white and need the firmer line; the
    // strong border under increased contrast.
    expect(shell).toMatch(
      /--octant-pane-line: color-mix\( in oklab, var\(--octant-text-strong\) calc\( var\(--octant-pane-line-ink, var\(--octant-stage-edge-ink\)\) \* var\(--oct-contrast-scale, 1\) \), var\(--octant-pane-line-under, var\(--octant-panel-opaque\)\) \);/,
    );
    expect(panel('html[data-octant-theme-mode="light"] .shell.shell-frame')).toMatch(
      /--octant-stage-edge-ink:\s*14%/,
    );
    expect(panel('html[data-octant-increased-contrast="true"] .shell.shell-frame')).toMatch(
      /--octant-pane-line:\s*var\(--octant-border-strong\)/,
    );
    // A header's rule inside a tile is the same line as the frame's: the tile
    // bar, its control row and the Browser's address row take the pane line, not
    // the softer border, so no two rules in the dock read at different strengths.
    const dockStyles = readFileSync(join(webRoot, "styles/dock.css"), "utf8");
    expect(dockStyles).not.toMatch(/inset 0 -1px 0 var\(--octant-border-soft\)/);
    // The panel's tab bar is the stage's top row: every pane draws its own top
    // line under the bar.
    expect(dockStyles).not.toContain("data-dock-tile-edge");
    // Inside the row, as the tile bar's, so the address row is the header's
    // height and its rule stands on the tile bar's line beside it.
    expect(panel(".browser-workspace__chrome")).toMatch(
      /box-shadow:\s*inset 0 -1px 0 var\(--octant-pane-line/,
    );
    expect(panel(".browser-workspace__chrome")).toMatch(/border-bottom:\s*0/);
    // Home's roof starts 8px inside its button. The rail divider meets
    // that painted edge whether the thread list is open or collapsed.
    expect(shell).not.toContain(".shell-frame::before {");
    expect(shell).not.toContain(".shell-frame > .sidebar::before");
    const divider = inFrame(".shell-frame > .sidebar-rail::after");
    expect(divider).toContain("top: calc(var(--oct-window-row-h) + var(--oct-space-2));");
    expect(divider).toMatch(/right:\s*0/);
    expect(divider).toMatch(/bottom:\s*var\(--oct-space-2\);/);
    expect(divider).toMatch(/width:\s*1px/);
    expect(divider).toMatch(/background:\s*var\(--oct-hairline\)/);
    expect(shell.match(/\.sidebar-rail::after/g)).toHaveLength(1);
    const sidebar = inFrame(".shell-frame > .sidebar");
    expect(sidebar).toMatch(/border-right:\s*0/);
    expect(sidebar).not.toMatch(/background|margin|padding|box-shadow/);
    // The edge between the thread and the dock has an 8px hit area centred on
    // the line, and the dock has no column of its own for it.
    expect(shell).toMatch(
      /\.shell-frame \.right-utility-dock \{ grid-template-columns: 0 [^}]*overflow: visible/,
    );
    expect(panel(".shell-frame .right-utility-dock__resize")).toMatch(/width:\s*8px/);
    expect(panel(".shell-frame .right-utility-dock__resize")).toMatch(/margin-left:\s*-4px/);
  });

  it("leaves the page alone under a hidden sidebar: the window's row, the rail and the page are one surface parted by the rail's divider", () => {
    const flat = (file: string) =>
      readFileSync(join(webRoot, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\s+/g, " ");
    const shell = flat("styles/shell.css");
    const surface = flat("styles/surface.css");
    const frame = shell.slice(shell.indexOf("--octant-stage-edge-ink: 9%;"));
    const body = (source: string, selector: string) => {
      const at = source.indexOf(`${selector} {`);
      expect(at, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
      return source.slice(at, source.indexOf("}", at));
    };
    // The sidebar's ground takes the page's own, whatever the page is there:
    // the opaque colour or the glass one. The second selector outranks the rule
    // that makes the window opaque, and the first comes after every glass level
    // and the system's reduced transparency at the same rank.
    const hidden = body(
      frame,
      '.shell.shell--sidebar-collapsed.shell-frame, html:is([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"]) .shell.shell--sidebar-collapsed.shell-frame',
    );
    expect(hidden).toContain("--octant-window-surface: var(--octant-stage-ground);");
    expect(shell.lastIndexOf("--octant-window-surface: var(--octant-ground-opaque);")).toBeLessThan(
      shell.indexOf("--octant-window-surface: var(--octant-stage-ground);"),
    );
    expect(shell).not.toMatch(/--octant-ground-opaque: var\(--octant-panel-opaque\)/);
    // The row keeps its place: no rule of the hidden sidebar's moves the stage.
    expect(hidden).not.toMatch(/--octant-(?:stage|panel)-[a-z]+:/);
    // Navigator's pane is the same pane with one leading line either way.
    expect(shell).not.toContain(".shell--sidebar-collapsed > .navigator-side-panel");
    // No line where the sidebar stood, and nothing round a picture behind it.
    expect(body(frame, ".shell-frame.shell--sidebar-collapsed::after")).toContain("content: none;");
    const picture = body(
      surface,
      '.shell--sidebar-collapsed.shell-frame > .app-backdrop:is([data-placement="welcome"], [data-placement="shell"])',
    );
    expect(picture).toContain("left: 0;");
    expect(picture).not.toMatch(/radius|top:|right:|bottom:/);
    // The rail stands on the page there, so a picture behind everything steps
    // back behind it to the share it keeps under a list.
    expect(
      body(surface, '.shell--sidebar-rail.shell-frame > .app-backdrop[data-placement="shell"] > *'),
    ).toMatch(
      /linear-gradient\( to right, color-mix\(in srgb, currentColor calc\(100% - var\(--octant-sidebar-keep\)\), transparent\) var\(--oct-rail-w\), currentColor calc\(var\(--oct-rail-w\) \+ var\(--oct-space-6\)\) \)/,
    );
    // A picture that runs under an open sidebar keeps to the page while it is
    // hidden: under the rail it drew a wash with the stage's box cut out.
    expect(surface).toContain(
      ".shell--app-backdrop-sidebar.shell-frame:not( .shell--material-translucent, .shell--sidebar-collapsed )",
    );
    expect(surface).not.toMatch(
      /\.shell--app-backdrop-sidebar\.shell-frame:not\(\.shell--material-translucent\)/,
    );
    expect(
      surface.match(
        /\.shell--material-translucent\.shell-frame\.shell--app-backdrop-sidebar:not\( \.shell--sidebar-collapsed \)/g,
      ),
    ).toHaveLength(2);
    expect(shell).not.toMatch(/sheet-shape|sheet-notch|notch-line|window-controls-reach/);
  });

  it("keeps compact pane headers and separates the tool and navigation rows", () => {
    const read = (file: string) =>
      readFileSync(join(webRoot, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\s+/g, " ");
    const shell = read("styles/shell.css");
    const dock = read("styles/dock.css");
    const browser = read("styles/browser-workspace.css");
    const start = read("styles/start-quick-tools.css");
    const rule = (source: string, selector: string) => {
      const at = source.indexOf(`${selector} {`);
      expect(at, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
      return source.slice(at, source.indexOf("}", at));
    };
    for (const [source, selector] of [
      [shell, ".shell-frame .workspace-pane__header"],
      [dock, ".dock-tile__bar"],
      [dock, ".bottom-utility-panel__toolbar"],
      [start, ".start-quick-tools__head"],
    ] as const) {
      expect(rule(source, selector), selector).toMatch(
        /(?:min-)?height:\s*var\(--oct-pane-header-h\)/,
      );
    }
    expect(rule(dock, ".side-panel-bar")).toContain("height: var(--oct-pane-header-h);");
    // A tool's own row is the strip's height in every tool: the Browser's address
    // and find rows, a pull request's tabs, Run and debug.
    for (const [source, selector] of [
      [browser, ".browser-workspace__chrome"],
      [browser, ".browser-find"],
      [read("styles/debug.css"), ".run-debug__toolbar"],
      [read("styles/code.css"), ".code-delivery-pane__toolbar"],
      [read("checkout/pull-request-page.css"), ".pr-detail__bar"],
    ] as const) {
      expect(rule(source, selector), selector).toMatch(
        /[^-](?:min-)?height:\s*var\(--oct-pane-header-h\);/,
      );
    }
    const barRule = rule(
      dock,
      ".side-panel-bar:has(+ .right-utility-dock__content > .dock-tiles)::after",
    );
    expect(barRule).toMatch(/bottom: 0;/);
    expect(barRule).toMatch(/border-bottom: 1px solid var\(--octant-pane-line\);/);
    expect(rule(dock, ".floating-environment__controls")).toContain(
      "height: var(--oct-pane-header-h);",
    );
    expect(dock).not.toContain("dock-env-strip");
    // A page's header stands in that row, at its height, over the page's
    // scroller, so rows are cut where the header ends. A
    // Project's page is in a pane under that pane's header, as a thread is,
    // so it scrolls under the row and needs no cut of its own.
    expect(shell).toMatch(
      /\.shell-frame \.primary-workspace-layer \{ --oct-surface-head-pad: 0px; --oct-surface-header-h: var\(--oct-pane-header-h\); \}/,
    );
    expect(shell).not.toContain("clip-path: inset(var(--oct-pane-header-h)");
    expect(
      rule(read("styles/project-threads.css"), ".projects-workspace--detail-only"),
    ).not.toContain("clip-path");
    // Navigator is a pane beside the stage: its row on the stage's, one leading
    // line that runs the window's height, and no gap, corner or other side.
    const navigatorPane = rule(shell, ".shell-frame > .navigator-side-panel");
    expect(navigatorPane).toContain("padding-top: var(--octant-stage-top, 0px);");
    expect(navigatorPane).toContain(
      "border-left: 1px solid var(--octant-pane-line, var(--oct-border));",
    );
    expect(navigatorPane).toContain("background: var(--octant-pane-fill);");
    expect(navigatorPane).not.toMatch(/margin|border:|border-radius|box-shadow/);
    expect(rule(shell, ".shell--navigator-open.shell-frame")).toContain(
      "--octant-stage-right: var(--octant-navigator-width);",
    );
    // Its head is a header of that row at every interface size: the name and the
    // model are one line, where two lines made it 42px at size 16, and the model
    // gives way before the name and the word for a reply.
    const navigator = read("styles/navigator.css");
    const head = rule(navigator, ".navigator-side-panel .navigator-panel__header");
    expect(head).toMatch(/[^-]height: var\(--oct-pane-header-h\)/);
    expect(head).toContain("min-height: 0;");
    const about = rule(navigator, ".navigator-side-panel .navigator-panel__about");
    expect(about).toContain("display: flex;");
    expect(about).not.toContain("flex-direction");
    expect(rule(navigator, ".navigator-side-panel .navigator-panel__about :is(h2, p)")).toContain(
      "white-space: nowrap;",
    );
    expect(rule(navigator, ".navigator-side-panel .navigator-panel__detail")).toContain(
      "text-overflow: ellipsis;",
    );
    // A Canvas and the Design Studio wear one bar at that height, wherever they
    // are open, and the studio's panel tabs stand on that row too.
    expect(rule(read("styles/canvas-bar.css"), ".canvas-bar")).toContain(
      "min-height: var(--oct-pane-header-h);",
    );
    const studio = read("styles/canvas-design-studio.css");
    expect(rule(studio, ".design-studio__side-tabs")).toContain(
      "height: var(--oct-pane-header-h);",
    );
    expect(studio).not.toContain("--oct-toolbar-h");
    // Settings stands in the stage too: the names of its list and its Saved mark
    // take that row, and nothing in it is the toolbar's 44px. No stylesheet
    // reads the one height that once meant all of these.
    const settings = read("styles/settings.css");
    expect(rule(settings, ".settings-view__list-head")).toContain(
      "min-height: var(--oct-pane-header-h);",
    );
    expect(rule(settings, ".settings-view__page-bar")).toContain(
      "height: var(--oct-pane-header-h);",
    );
    expect(settings).not.toContain("--oct-toolbar-h");
    for (const path of cssFiles(webRoot)) {
      expect(readFileSync(path, "utf8"), relative(webRoot, path)).not.toContain("title-rail-h");
    }
  });

  it("keeps every edge a surface needs when forced colours drop the shadows, and the strong border under increased contrast", () => {
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    const forced =
      components.match(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}\n/)?.[1] ?? "";
    // A floating surface's edge is a shadow, so each one that has no border gets
    // one back here, and a chip that is pressed is told by the system highlight.
    for (const selector of [
      ".octant-dialog__popup",
      ".palette",
      ".toast",
      ".turn-user .bubble",
      ".approval-row",
      ".provider-question-card",
      ".canvas-choice .ask-card",
      ".octant-chip",
    ]) {
      expect(forced, `${selector} keeps an edge in forced colours`).toContain(selector);
    }
    expect(forced).toMatch(/border:\s*1px solid CanvasText/);
    expect(forced).toMatch(/\.octant-chip\[aria-pressed="true"\][\s\S]*background:\s*Highlight/);
    const increased = components.match(
      /html\[data-octant-increased-contrast="true"\]\s+:is\([\s\S]*?\) \{\s*border: 1px solid var\(--octant-border-strong\)/,
    );
    expect(increased).not.toBeNull();
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    const contrast =
      runtime.match(/:root\[data-octant-increased-contrast="true"\] \{([^}]*)\}/)?.[1] ?? "";
    expect(contrast).not.toMatch(/--octant-rim/);
  });

  it("draws no sheen, bevel or glow on a button, a card or a panel at rest", () => {
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    for (const token of [
      "--octant-accent-sheen",
      "--octant-shadow-primary",
      "--octant-shadow-control",
      "--octant-shadow-control-pressed",
      "--octant-shadow-selected",
      "--octant-shadow-well",
      "--octant-shadow-xs",
      "--octant-shadow-sm",
      "--octant-shadow-md",
      "--octant-shadow-lg",
    ]) {
      expect(runtime, token).toMatch(new RegExp(`${token}:\\s*none;`));
    }
    for (const gone of [
      "--octant-accent-away",
      "--octant-rim",
      "--octant-sheen",
      "--octant-edge-light",
      "--octant-control-top",
      "--octant-control-lift",
      "--octant-card-lift",
      "--octant-card-drop",
      "--octant-float-sheen",
      "--octant-panel-band",
      "--octant-panel-sheen",
      "--octant-shadow-panel",
    ]) {
      expect(runtime, gone).not.toContain(gone);
    }
    const button = readFileSync(join(webRoot, "ui/shadcn/button.tsx"), "utf8");
    expect(button).not.toMatch(/shadow-\(--octant|--octant-accent-sheen/);
  });

  it("gives a floating surface one hairline and one soft drop, and dims what shows through a dark menu", () => {
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    // A float is the only thing that casts a shadow: at most one ring and one
    // soft drop, with no sheen and no inset line (the recipe's float draws its
    // hairline as an outline; see the next test).
    for (const token of ["--octant-shadow-overlay", "--octant-shadow-pop"]) {
      for (const match of runtime.matchAll(new RegExp(`${token}:\\s*([^;]*);`, "g"))) {
        const value = match[1] ?? "";
        expect(value, token).not.toContain("inset");
        expect(value.split("),").length, token).toBeLessThanOrEqual(2);
      }
    }
    // The bottom panel's row has nothing of the frame's to subtract any more.
    expect(runtime).toMatch(/max\(0px, calc\(100% - 320px\)\)/);
    expect(runtime).not.toContain("sheet-inset");
    // A clearer fill is only legible because the blur dims the page behind it.
    const dark = runtime.match(/--octant-float-blur:\s*([^;]*);/)?.[1] ?? "";
    expect(Number(dark.match(/brightness\(([\d.]+)\)/)?.[1])).toBeLessThan(0.5);
    const light =
      runtime.match(/html\[data-octant-theme-mode="light"\]\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(light).toMatch(/--octant-float-blur:[^;]*contrast\(0\.5\)/);
  });

  it("draws a float's edge as one hairline in the card's line ink, with no white ring and no lit inner line", () => {
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    // The float's shadow is only the drop that stands it off the page, in dark
    // and light alike: no ring drawn by the shadow, white or otherwise, and no
    // inset line along its top.
    const pops = [...runtime.matchAll(/--octant-shadow-pop:\s*([^;]*);/g)].map((m) => m[1] ?? "");
    expect(pops.length).toBeGreaterThanOrEqual(2);
    for (const pop of pops) {
      expect(pop).not.toMatch(/inset|0 0 0 1px|255 255 255|--octant-float-rim/);
      expect(pop.split("),").length).toBe(1);
    }
    // Every float on the recipe wears the in-page card's outline, which
    // follows the corner. Increased contrast already draws the strong border
    // on the same pixel (the outline sits inside it), so the edge stays one
    // line there too.
    const recipe =
      /\.palette,\n\.toast \{\n  background: var\(--octant-float-glass\);([^}]*)\}/.exec(
        components,
      )?.[1] ?? "";
    expect(recipe).toContain("box-shadow: var(--octant-shadow-pop);");
    expect(recipe).toContain("outline: 1px solid var(--oct-hairline);");
    expect(recipe).toContain("outline-offset: -1px;");
    // A popup that holds the keyboard itself keeps that edge: the rules that
    // hide a container's focus edge set `outline: none`, which would take the
    // float's only line. This rule outranks both of them, and stands with
    // them in the stylesheet that owns the focus edge.
    expect(readFileSync(join(webRoot, "styles/octant.css"), "utf8")).toMatch(
      /html:root\s*:is\(\s*\.octant-dialog__popup,[^{]*\[data-slot="popover-content"\][^{]*\):focus-visible \{\s*outline: 1px solid var\(--oct-hairline\);\s*outline-offset: -1px;\s*\}/,
    );
    expect(components).toMatch(
      /html\[data-octant-increased-contrast="true"\]\s*:is\(\s*\.octant-dialog__popup,[^{]*\[data-slot="dropdown-menu-content"\][^{]*\{\s*border: 1px solid var\(--octant-border-strong\);\s*\}/,
    );
  });

  it("draws the activity overlay, Zen's panes and bars, and a composer notice with one outline and no lit inner edge", () => {
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    const zen = readFileSync(join(webRoot, "styles/zen.css"), "utf8");
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // After the menus took the card's hairline (2026-12-09) these three still
    // wore a glass rim: a lit inner line along the top (and, on Zen, round
    // every side with a glow inside it) and a brighter white border. Each now
    // draws the card's one outline inside its edge; its fill, blur, radius and
    // drop are its own.
    const hairline = [
      "border: 0;",
      "outline: 1px solid var(--oct-hairline);",
      "outline-offset: -1px;",
    ];
    const pip =
      /\n\.thread-activity-pip__card,\s*\.thread-activity-pip__collapsed-controls\s*\{([^}]*)\}/.exec(
        components,
      )?.[1] ?? "";
    const panes =
      /\n\.zen-surface \.zen-el,\n\.zen-surface \.zen-research:not\(\.zen-research--collapsed\),\n\.zen-surface \.zen-bar,[^{]*\{([^}]*)\}/.exec(
        zen,
      )?.[1] ?? "";
    // A Zen pane's outline weighs nothing, so the keyboard's focus edge on a
    // window still replaces it.
    const paneEdge =
      /\n:where\(\.zen-surface\)\s*:where\(\s*\.zen-el,[^{]*\{([^}]*)\}/.exec(zen)?.[1] ?? "";
    // A pane stands on a picture, where the card's 8% hairline is lost, so its
    // one outline is the ink at 14%.
    const paneOutline = hairline.map((declaration) =>
      declaration.replace("--oct-hairline", "--zen-glass-edge"),
    );
    expect(zen).toMatch(
      /--zen-glass-edge:\s*color-mix\(\s*in oklab,\s*var\(--octant-text-strong\) calc\(14% \* var\(--oct-contrast-scale, 1\)\),\s*transparent\s*\);/,
    );
    for (const [surface, rule, outline] of [
      ["the activity overlay", pip, hairline],
      ["Zen's panes and bars", `${panes}${paneEdge}`, paneOutline],
    ] as const) {
      for (const declaration of outline) expect(rule, surface).toContain(declaration);
      expect(rule, surface).not.toMatch(/inset|glass-highlight|glass-border|glass-stroke|\brim\b/);
    }
    expect(panes).not.toContain("outline");
    expect(pip).toContain("box-shadow: var(--octant-shadow-pop);");
    expect(panes).toContain("box-shadow: var(--zen-glass-lift);");
    // The pane in front says so with a stronger drop alone, and a pane tiled
    // on a wall casts nothing.
    const focused = /\n\.zen-surface \.zen-el\.zen-element--focused\s*\{([^}]*)\}/.exec(zen)?.[1];
    expect(focused).toBeDefined();
    expect(focused).not.toMatch(/inset|border-color|\brim\b/);
    expect(zen).not.toContain("--zen-glass-rim");
    expect(system).not.toContain("--zen-glass-rim");
    expect(system).toMatch(/\.zen-surface\[data-layout="wall"\] \.zen-el \{[^}]*box-shadow: none;/);
    // The pill at a thread's foot has one hairline and casts nothing.
    const pill = /\n\.thread-pill\s*\{([^}]*)\}/.exec(system)?.[1] ?? "";
    expect(pill).toContain("border: 1px solid var(--oct-hairline);");
    expect(pill).not.toMatch(/box-shadow|outline|inset|\brim\b/);
    // Increased contrast takes the strong line on the same outline.
    expect(components).toMatch(
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.thread-activity-pip__card, \.thread-activity-pip__collapsed-controls\) \{\s*outline-color: var\(--octant-border-strong\);/,
    );
    expect(zen).toMatch(
      /:where\(\s*html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*\.zen-surface\s*\)\s*:where\([^{]*\{\s*outline-color: var\(--octant-border-strong\);\s*\}/,
    );
  });

  it("does not flatten the checkout composer into two hairline boxes", () => {
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const styles = readFileSync(join(webRoot, "styles.css"), "utf8");

    // The adapter card is a layout hook on `.composer`. Flattening it
    // (transparent, no radius, no lift) and boxing the input and row as
    // separate fields is what left Code welcome looking like the old chrome
    // after the shared recipe shipped.
    expect(shell).not.toMatch(/\.checkout-composer-adapter__card\s*\{[^}]*box-shadow:\s*none/);
    expect(shell).not.toMatch(/\.checkout-composer-adapter__card\s*>\s*\.composer-row\s*\{/);
    expect(styles).not.toMatch(/\.checkout-workspace__composer\s*\{[^}]*box-shadow:\s*none/);
  });

  it("keeps a quiet inset edge and the same soft corners as the prompt grows", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const frame = system.match(/^\.composer \{\n(?:.*\n)*?\}/m)?.[0] ?? "";
    const surface = system.match(/^\.thread-composer__surface \{\n(?:.*\n)*?\}/m)?.[0] ?? "";

    expect(frame).toMatch(/border-radius:\s*var\(--oct-radius-lg\)/);
    expect(frame).toMatch(/box-shadow:\s*none/);
    expect(frame).toMatch(/outline:\s*1px solid var\(--oct-border\)/);
    expect(surface).toContain("border-radius: var(--oct-radius-lg);");
    expect(surface).toContain("background: var(--oct-composer-tint);");
    expect(surface).toContain("box-shadow: var(--oct-shadow-rest);");
    expect(surface).toContain("outline: 1px solid var(--oct-hairline);");
    expect(surface).toContain("outline-offset: -1px;");
    // One fill over the prompt and its row, with no line between them.
    expect(system).not.toMatch(/\.composer-(?:field|row)\b[^{]*\{[^}]*border-(?:top|bottom):/);
    // The resting shadow is the float's own ink in each scheme, drawn closer
    // and shorter, so the box sits on the page rather than hovering over it.
    expect(system).toMatch(/--oct-shadow-rest:\s*0 2px 12px -6px rgb\(0 0 0 \/ 30%\);/);
    expect(system).toMatch(
      /--oct-shadow-rest:\s*0 2px 12px -6px color-mix\(in srgb, var\(--octant-text-strong\) 7%, transparent\);/,
    );
    // A carded composer's box is the surface inside it: the frame draws no
    // second line around it.
    expect(system).toMatch(/\.composer\.composer--carded \{[^}]*outline:\s*0;/);
  });

  it("writes the composer's strip at the regular weight in the meta ink, with no fill until the pointer is on it", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // Every rule that names the selector on its own, read together: one may
    // set its ink and another only its corner.
    const block = (selector: string) => {
      const bodies: string[] = [];
      for (let from = system.indexOf(`\n${selector} {`); from >= 0;) {
        bodies.push(system.slice(from, system.indexOf("}", from)));
        from = system.indexOf(`\n${selector} {`, from + 1);
      }
      expect(bodies.length, selector).toBeGreaterThan(0);
      return bodies.join("\n");
    };
    const controls =
      '.composer-row :is(button:not([data-variant="default"], [data-variant="ink"]), [role="combobox"])';
    for (const selector of [".composer-place", controls]) {
      const body = block(selector);
      expect(body, selector).toContain("color: var(--oct-meta);");
      expect(body, selector).toContain("font-weight: var(--oct-weight-regular);");
      expect(body, selector).not.toContain("var(--oct-weight-medium)");
    }
    expect(block(controls)).toContain("background: transparent;");
    // The wash comes under the pointer and stays while what it opens is open.
    expect(system).toMatch(
      /\.composer-row\s*:is\(button:not\(\[data-variant="default"\], \[data-variant="ink"\]\), \[role="combobox"\]\):is\(\s*:hover:not\(:disabled\),\s*\[aria-expanded="true"\]\s*\) \{\s*background: color-mix\(in oklab, var\(--oct-wash-ink\) 8%, transparent\);\s*color: var\(--oct-fg\);/,
    );
    // Full access is the danger ink on the same rules: no fill at rest.
    const full = block('.composer-row .checkout-composer-choice__trigger[data-mode="full-access"]');
    expect(full).toContain("color: var(--oct-danger-fg);");
    expect(full).not.toContain("background");
    // No control in the strip carries a chevron.
    expect(system).toMatch(
      /\.composer-row \.checkout-composer-choice__chevron,\s*\.composer-row \.composer-model-picker__chevron,[^{]*\{\s*display: none;/,
    );
  });

  it("keeps the place's name in a phone's strip", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // The place is cut with an ellipsis; a bare branch glyph said nothing.
    expect(system).not.toMatch(
      /\.composer-row__where \.composer-mark__name[^{]*\{\s*display: none/,
    );
  });

  it("keeps each request on one opaque decision surface with a quiet edge, 24px above the composer", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // The card's layout loads with the card; the answer's width is the
    // system's, since a waiting request's row answers with it too.
    const cards = readFileSync(join(webRoot, "styles/ask-cards.css"), "utf8");
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    const stack = readFileSync(join(webRoot, "transcript/pending-requests.css"), "utf8");
    const block = (css: string, selector: string) =>
      css.match(
        new RegExp(
          `^${selector.replace(/[.*+?^${}()|[\]\\>:-]/g, "\\$&")} \\{\\n(?:.*\\n)*?\\}`,
          "m",
        ),
      )?.[0] ?? "";
    expect(block(cards, ".ask-card")).toMatch(/display:\s*grid/);
    // LOCKED (maintainer decisions, 2026-12-08: "I essentially want all cards
    // to look the same. and I don't like that yellow accent", updated
    // 2026-12-13 for the permission redesign). The assertions from here to the
    // answers are that lock. A wider redesign that touches the card does not
    // get to change them: stop and ask the maintainer.
    //
    // The cards keep their material independently of the translucent prompt.
    const panel = components.match(/\n\.ask-card:not\(\.canvas-choice \*\) \{([^}]*)\}/)?.[1] ?? "";
    for (const declaration of [
      "background: var(--octant-decision-surface);",
      "border-radius: var(--oct-radius-lg);",
      "box-shadow: var(--octant-shadow-card-float);",
      "outline: 1px solid var(--oct-hairline);",
      "outline-offset: -1px;",
    ]) {
      expect(panel, `the card: ${declaration}`).toContain(declaration);
    }
    expect(panel).toMatch(/animation:\s*composer-notice-in var\(--oct-motion-base\)/);
    expect(panel).not.toMatch(/backdrop-filter|float-glass/);
    expect(block(cards, ".ask-card[hidden]")).toContain("display: none");
    // No rail, no tint and no colour per kind: every kind is one card.
    expect(cards).not.toContain(".ask-card:not(.canvas-choice *)::before");
    expect(cards).not.toContain("--ask-card-");
    expect(cards).not.toMatch(/\.ask-card[^{]*\[data-ask-kind/);
    // The question stands on the head's own line beside the kind's glyph, with
    // the card's place at the trailing edge.
    const head = block(cards, ".ask-card__head");
    expect(head).not.toContain("border-bottom");
    expect(head).not.toMatch(/color:|background/);
    // The kind's glyph is the one colour: the accent, or amber where work waits
    // for a yes. It has no fill or badge round it.
    expect(block(cards, ".ask-card__glyph")).toContain("color: var(--octant-accent-text)");
    expect(cards).toMatch(
      /\.ask-card__glyph\[data-kind="permission"\] \{\s*color: var\(--oct-held-mark\);/,
    );
    expect(cards.match(/--oct-held-mark/g)).toHaveLength(1);
    expect(cards).not.toMatch(/\.ask-card__(?:badge|glyph)[^{]*\{[^}]*background/);
    expect(cards).not.toMatch(/--oct-warn|--octant-warning/);
    expect(block(cards, ".ask-card__place")).toContain("margin-inline-start: auto");
    // Who asks is one line in the head, in its quiet ink, never above the card
    // (maintainer decision, 2026-12-18).
    expect(block(cards, ".ask-card__meta")).toContain("color: var(--oct-fg-2);");
    expect(block(cards, ".ask-card__meta")).not.toContain("background");
    expect(readFileSync(join(webRoot, "agents/ChildRunRequests.tsx"), "utf8")).not.toContain(
      '<p className="oct-meta">{connection}</p>',
    );
    // The question in the strong ink stacked cleanly above why it is asked.
    expect(block(cards, ".ask-card__title")).toContain("color: var(--oct-fg-strong)");
    expect(block(cards, ".ask-card__reason")).toContain("color: var(--oct-fg-2)");
    expect(block(cards, ".ask-card__question")).toMatch(/display:\s*grid/);
    // The foot is part of the one surface: no rule above it and no band.
    expect(block(cards, ".ask-card__foot")).not.toMatch(/border-top|background/);
    // The composer's note field and queue line are the shown card's last rows
    // (maintainer decision, 2026-12-18): two blocks at a thread's foot, not
    // four. The tail is the card's surface too, with no rule and no band.
    const tail = block(cards, ".ask-card__tail");
    expect(tail).toContain("padding: 0 var(--oct-space-4) var(--oct-space-4);");
    expect(tail).not.toMatch(/border|background/);
    // A slot whose section has nothing to say takes no room either (maintainer
    // decision, 2026-12-30): it left an empty strip under the answers.
    expect(cards.replace(/\/\*[^]*?\*\//g, "").replace(/\s+/g, " ")).toContain(
      ".ask-card__tail > :not(:has(> * > *)), .ask-card__tail:not(:has(> * > * > *)) { display: none; }",
    );
    expect(readFileSync(join(webRoot, "composer/cardFoot.tsx"), "utf8")).toContain(
      'element.className = "ask-card__tail";',
    );
    // Inside its padding the stack is as wide as the composer: its width gives
    // back the room the padding leaves the card's shadow at the sides, 16px or
    // what the pane has beside the composer.
    const place = block(stack, ".ask-stack.thread-pending-requests").replace(/\s+/g, " ");
    expect(place).toContain(
      "width: calc(min(100% - var(--oct-thread-gutter), var(--oct-composer-width)) + var(--oct-space-8)); max-width: 100%; max-height: 60%;",
    );
    expect(place).toContain(
      "padding-block: var(--oct-space-1) var(--oct-space-3); padding-inline: min( var(--oct-space-4), (100% - min(100% - var(--oct-thread-gutter), var(--oct-composer-width))) / 2 );",
    );
    // Over a composer the last card has 32px for its shadow to fade out in,
    // where 12px cut it off in a hard line. The margin takes them all back, so
    // the composer's 24px top margin is the gap, and the greatest height grows
    // by the 20px more, so the card keeps its size.
    const over = block(
      stack,
      ".ask-stack.thread-pending-requests:has(+ .composer.thread-composer)",
    );
    expect(over).toContain("max-height: calc(60% + var(--oct-space-5));");
    expect(over).toContain("margin-bottom: calc(-1 * var(--oct-space-8));");
    expect(over).toContain("padding-bottom: var(--oct-space-8);");
    // The body scrolls, so it keeps 4px under its last field for the 2px focus
    // ring, and takes them back from the row under it. A field that focus
    // scrolls into view stops as far from the edge.
    const body = block(stack, ".ask-stack .ask-card__body");
    expect(body).toContain("overflow-y: auto;");
    expect(body).toContain("min-height: calc(2lh + var(--oct-space-1));");
    expect(body).toContain("margin-bottom: calc(-1 * var(--oct-space-1));");
    expect(body).toContain("padding-bottom: var(--oct-space-1);");
    expect(body).toContain("scroll-padding-block: var(--oct-space-1);");
    expect(block(system, ".composer.thread-composer")).toContain("margin: 24px auto 12px;");
    // The answers stand from the trailing edge, the one that proceeds at least 72px wide.
    const answers = block(cards, ".ask-card__answers");
    expect(answers).toMatch(/justify-content:\s*flex-end/);
    expect(answers).toMatch(/margin-inline-start:\s*auto/);
    expect(block(system, '.ask-card__answer[data-ask-answer="proceed"]')).toContain(
      "min-width: 72px",
    );
    // One primary answer (maintainer decision, 2026-12-26): only the answer that
    // proceeds is solid, a further choice is grey and the way out is quiet.
    expect(readFileSync(join(webRoot, "ui/base/AskAnswer.tsx"), "utf8")).toContain(
      'variant={tone === "proceed" ? "solid" : tone === "quiet" ? "secondary" : "ghost"}',
    );
    // An answer that cannot be given yet is the ordinary quiet held button,
    // never the ink fill faded (maintainer decision, 2026-12-18).
    expect(system).not.toMatch(/\.ask-stack \.octant-button-ink:disabled/);
    // Keep the one-call and denial controls paired on a narrow card.
    expect(cards).toMatch(
      /@container decision [^{]+\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/,
    );
    expect(cards).toMatch(/\[data-ask-answer="quiet"\]\s*\{\s*grid-column: 1 \/ -1/);
    // The call sits in a recessed terminal well with no edge of its own, mono,
    // wrapped, and three lines before Show all.
    const well = block(cards, ".approval-row__well");
    expect(well).toContain("background: var(--octant-well)");
    expect(well).not.toContain("border:");
    expect(well).toContain("border-radius: var(--oct-radius-sm)");
    const code = block(cards, ".approval-row__well > code");
    expect(code).toContain("font-family: var(--oct-font-mono)");
    expect(code).toMatch(/overflow-wrap:\s*anywhere/);
    expect(code).toMatch(/-webkit-line-clamp:\s*3/);
    expect(code).toContain("user-select: text");
    expect(block(cards, ".approval-row__well > .approval-row__well-copy")).toContain(
      "grid-column: 2",
    );
    // A card takes the floats' own roles, so an answer with an edge rests clear
    // on it and its lines are the float's.
    const flat = components.replace(/\s+/g, " ");
    expect(flat).toMatch(
      /\.floating-environment, \.ask-card:not\(\.canvas-choice \*\),[^{]*\{ \/\*[^*]*\*\/ --oct-surface: var\(--octant-float\); --octant-outline-rest: transparent;/,
    );
    // The decision stays opaque under reduced transparency. Increased
    // contrast and forced colours give it a strong edge and clear its shadow.
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    expect(runtime).toMatch(
      /html\[data-octant-increased-contrast="true"\]\s*\{\s*--octant-shadow-card-float:\s*none;/,
    );
    expect(runtime).toMatch(
      /@media \(forced-colors: active\)\s*\{\s*:root\s*\{\s*--octant-shadow-card-float:\s*none;/,
    );
    expect(flat).not.toMatch(
      /\.ask-card:not\(\.canvas-choice \*\)[^{]*\{[^}]*background: var\(--octant-float\)/,
    );
    expect(flat).toMatch(
      /@media \(forced-colors: active\) \{ :is\([^)]*\.ask-card:not\(\.canvas-choice \*\)[^{]*\{ border: 1px solid CanvasText;/,
    );
    expect(flat).toMatch(
      /html\[data-octant-increased-contrast="true"\] :is\([^)]*\.ask-card:not\(\.canvas-choice \*\)[^{]*\{ border: 1px solid var\(--octant-border-strong\);/,
    );
    // The stilled rise names the card as the material does, so it outweighs it.
    expect(components).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.ask-card:not\(\.canvas-choice \*\)\s*\{\s*animation:\s*none/,
    );
    expect(components).toMatch(
      /html\[data-octant-reduced-motion="true"\] \.ask-card:not\(\.canvas-choice \*\)\s*\{\s*animation:\s*none/,
    );
    // A Canvas form is a card on the page, not a float: a card's fill and edge.
    expect(flat).toMatch(
      /\.provider-question-card, \.canvas-choice \.ask-card \{ border: 0; background: var\(--octant-card\); outline: 1px solid var\(--oct-hairline\);/,
    );
    // Every card that asks is drawn on this one card: the question cards'
    // older header and their own card class are gone.
    expect(system).not.toMatch(/\.composer-card\b/);
    expect(components).not.toMatch(/\.composer-card\b/);
  });

  it("keeps the composer prompt frameless so the shadcn textarea cannot paint a second field", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const input = system.match(/\.composer-input\s*\{[^}]+\}/)?.[0] ?? "";

    // OctantTextarea ships rounded-md + shadow-xs. Those must not survive
    // inside `.composer`, or Code/Chat welcome read as a 10px field sitting
    // in a 20px frame — the old two-box chrome.
    expect(input).toMatch(/border-radius:\s*0/);
    expect(input).toMatch(/box-shadow:\s*none/);
    expect(input).toMatch(/border:\s*0/);
    // One line as tall as Send, so the words and the controls beside them stand
    // on one centre line.
    expect(input).toMatch(
      /padding:\s*calc\(\(var\(--oct-composer-send\) - var\(--oct-composer-line\)\) \/ 2\) var\(--oct-space-1\);/,
    );
  });

  it("highlights only the prompt edge when typing without raising the frame", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");

    expect(system).toMatch(
      /\.thread-composer__surface:where\(:has\(\.composer-input:focus\)\) \{\s*outline-color: color-mix\(in srgb, var\(--octant-text-strong\) \d+%, transparent\);\s*\}/,
    );
    expect(system).not.toMatch(/\.composer[\w.-]*:focus-within/);
    expect(system).not.toMatch(/\.thread-composer__surface:focus-within/);
  });

  it("wraps the model picker's catalog filters instead of hiding the later ones behind a sideways scroll", () => {
    const css = readFileSync(join(webRoot, "styles.css"), "utf8");
    const rule = /\.composer-model-picker__catalogs\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/flex-wrap:\s*wrap/);
    expect(rule).not.toMatch(/overflow-x:\s*auto/);
  });

  it("draws a card that asks narrower than the composer, from one expression that follows the pane", () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const system = strip(readFileSync(join(webRoot, "styles/octant.css"), "utf8"));
    const cards = strip(readFileSync(join(webRoot, "styles/ask-cards.css"), "utf8"));
    const stack = strip(readFileSync(join(webRoot, "transcript/pending-requests.css"), "utf8"));
    const subagent = strip(readFileSync(join(webRoot, "agents/subagent-thread.css"), "utf8"));
    const sender = strip(readFileSync(join(webRoot, "transcript/sender-line.css"), "utf8"));
    // Maintainer decisions, 2026-12-23 and 2026-12-27: 640px over an 800px
    // composer, 600 over 720, 560 over 640, and never the composer's own width.
    expect(system.match(/--oct-foot-width:[^;]*;/g)).toEqual([
      "--oct-foot-width: min(100% - var(--oct-space-8), 50% + 240px);",
    ]);
    // One expression in one place: the card and the pill take it, and no sheet
    // sets a second width or a width per window for a card at a thread's foot.
    expect(cards).toMatch(
      /\.ask-stack > :not\(\.thread-pill, \.visually-hidden\) \{\s*width: var\(--oct-foot-width\);\s*margin-inline: auto;\s*\}/,
    );
    expect(system).toMatch(/\.thread-pill \{[^}]*max-width: var\(--oct-foot-width\);/);
    // The stack's inset is what is left beside the composer, never the card's own width.
    expect(stack).toMatch(
      /padding-inline: min\(\s*var\(--oct-space-4\),\s*\(100% - min\(100% - var\(--oct-thread-gutter\), var\(--oct-composer-width\)\)\) \/ 2\s*\);/,
    );
    for (const sheet of [system, cards, stack, subagent]) {
      // A Canvas form is on a page, at a reading measure of its own.
      expect(sheet.replace(/\.canvas-choice \.ask-card \{[^}]*\}/g, "")).not.toMatch(
        /\.ask-card(?![\w-])[^{]*\{[^}]*(?:^|[\s;{])(?:max-)?width:/m,
      );
    }
    expect(sender).toMatch(/\.sender-line \{[^}]*max-width: var\(--oct-foot-width\);/);
    // What only stands there takes the same width: suggested next steps, and the
    // canvases, pictures, captures and clips a thread keeps over its composer.
    const followUps = strip(
      readFileSync(join(webRoot, "followUps/follow-up-suggestions.css"), "utf8"),
    );
    expect(followUps).toMatch(/\.follow-up-cards > \* \{\s*width: var\(--oct-foot-width\);\s*\}/);
    expect(system).toMatch(
      /\.thread-foot > \* \{\s*width: var\(--oct-foot-width\);\s*margin-inline: auto;\s*\}/,
    );
    for (const sheet of [cards, stack, subagent]) {
      expect(sheet).not.toMatch(/@media[^{]*width/);
    }
    for (const sheet of [cards, stack, subagent, sender, followUps]) {
      expect(sheet).not.toContain("50% + 240px");
    }
  });

  it("folds a request to the one pill in the card's place, which keeps the card and gives no answer", () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const cards = strip(readFileSync(join(webRoot, "styles/ask-cards.css"), "utf8"));
    const card = readFileSync(join(webRoot, "ui/base/OctantApprovalCard.tsx"), "utf8");
    // Hidden, never unmounted: what the person half wrote is still in it
    // (maintainer decision, 2026-12-23).
    expect(cards).toMatch(
      /\.ask-stack\[data-folded\] > :not\(\.thread-pill, \.visually-hidden\) \{\s*display: none;\s*\}/,
    );
    // The line, and only the line, stands 8px above the composer and 24px under
    // the transcript, as every pill there does (maintainer decision,
    // 2026-12-25): 16px under it, the 32px the stack takes back and the
    // composer's own 24px margin.
    expect(cards).toMatch(
      /\.ask-stack\.thread-pending-requests\[data-folded\]:has\(\+ \.composer\.thread-composer\) \{\s*padding-block: var\(--oct-space-6\) var\(--oct-space-4\);\s*\}/,
    );
    const line = /function FoldedRequest\([\s\S]*?\n\}\n/.exec(card)?.[0] ?? "";
    expect(line).toContain('className="thread-pill ask-fold"');
    expect(line).toContain("Waiting for you");
    // No answer, no cross and no status colour on the line.
    expect(line).not.toMatch(/AskAnswer|Dismiss|<X\b/);
    expect(cards).not.toMatch(/\.ask-fold[^{]*\{[^}]*(warn|warning|accent|danger)/);
    // The question's words have the room first: the state gives way before it.
    expect(cards).toMatch(/\.ask-fold__waiting \{[^}]*flex: 0 1000000 auto;/);
    // It keeps the pill's fill, edge and shape: its own rule sets none of them
    // but the wash under a pointer.
    expect(cards).toMatch(/\.ask-fold \{\s*font-weight: var\(--oct-weight-regular\);\s*\}/);
  });

  it("says what a composer has to say in one flat pill 8px from the box, with the tone only in its glyph", () => {
    const css = readFileSync(join(webRoot, "styles/octant.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const rule = (selector: string) =>
      new RegExp(`\\n${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(
        css,
      )?.[1] ?? "";
    // The request card's fill and one hairline, 30px high with round ends, as
    // wide as its words, and nothing under it.
    const pill = rule(".thread-pill");
    for (const declaration of [
      "width: fit-content;",
      "height: 30px;",
      "margin-inline: auto;",
      "background: var(--octant-decision-surface);",
      "border: 1px solid var(--oct-hairline);",
      "border-radius: var(--oct-radius-pill);",
    ]) {
      expect(pill, declaration).toContain(declaration);
    }
    expect(pill).not.toMatch(/box-shadow|backdrop-filter|background-image|--composer-notice-tone/);
    // One line, cut at its end.
    const words = rule(".thread-pill__words");
    expect(words).toContain("white-space: nowrap;");
    expect(words).toContain("text-overflow: ellipsis;");
    // 4px and the frame's 4px gap: 8px from the box above which it stands in a
    // thread, and from the line under the box on a start screen, and no room
    // when there is nothing to say.
    expect(rule(".composer-notices")).toContain("margin-bottom: var(--oct-space-1);");
    expect(rule(".composer-row[data-start] + .composer-notices")).toContain(
      "margin-block: var(--oct-space-1) 0;",
    );
    expect(css).toMatch(/\.composer-notices:empty\s*\{\s*display:\s*none/);
    // The tone is the glyph's ink and nothing else.
    expect(rule(".composer-notice > svg")).toContain("color: var(--composer-notice-tone);");
    expect(rule(".work-pill > .work-pill__open > svg")).toContain(
      "color: var(--composer-notice-tone);",
    );
    expect(css.match(/var\(--composer-notice-tone\)/g)).toHaveLength(2);
    // The same short rise as the card's (200ms), none under reduced motion.
    expect(pill).toMatch(/animation:\s*composer-notice-in var\(--oct-motion-base\)/);
    expect(css).toMatch(/@keyframes composer-notice-in\s*\{\s*from\s*\{[^}]*translateY\(4px\)/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.thread-pill\s*\{\s*animation:\s*none/,
    );
    expect(css).toMatch(
      /html\[data-octant-reduced-motion="true"\] \.thread-pill \{\s*animation:\s*none/,
    );
    // Its edge is the strong line under increased contrast and a system colour
    // under forced colours, where its fill cannot carry it.
    expect(css).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.thread-pill \{\s*border-color: var\(--octant-border-strong\);/,
    );
    expect(css).toMatch(
      /@media \(forced-colors: active\) \{\s*\.thread-pill \{\s*border-color: CanvasText;/,
    );
    // A finger has 44px of each control round the 30px line.
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.composer-notice > button \{[^}]*min-width: 40px;[^}]*\}\s*\.composer-notice > button::after \{[^}]*inset: -11px -2px;/,
    );
    // No card for a notice survives, over the box or in it.
    expect(css).not.toMatch(/\.callout\.composer-notice|\.thread-column > \.callout/);
    expect(css).not.toMatch(/\.thread-composer__feedback/);
    expect(css).not.toMatch(/\.composer-status\b/);
    // An alert on a page keeps the in-page card's paint and has none of its own.
    const card = rule(".callout");
    expect(card).not.toMatch(/background|outline|border-radius|box-shadow/);
    expect(card).toMatch(/padding:\s*var\(--oct-space-2\) var\(--oct-space-3\)/);
    expect(card).toMatch(/flex-wrap:\s*wrap/);
    const icon = rule(".callout > svg");
    expect(icon).toMatch(/color:\s*var\(--callout-tone\)/);
    expect(icon).not.toMatch(/background|border-radius/);
  });

  it("draws the field's controls as 28px rounded squares under the prompt with Send as the accent, in a round 32px disc", () => {
    const css = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const controls =
      /\.composer-field__attach :is\(button, \[role="button"\]\),\s*\.composer-field__actions :is\(button, \[role="button"\]\)\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    expect(controls).toMatch(/height:\s*var\(--oct-composer-cell\)/);
    expect(controls).toMatch(/border-radius:\s*var\(--oct-radius-sm\)/);
    expect(css).toMatch(/--oct-composer-cell:\s*28px/);
    // No fill at rest, and the wash under the pointer and while open reaches the
    // plus as a menu's trigger too, which carries no variant.
    expect(css).toMatch(
      /\.composer-field\s*:is\(\s*\.composer-field__attach :is\(button, \[role="button"\]\),\s*\.composer-field__actions :is\(button, \[role="button"\]\)\[data-variant="ghost"\]\s*\):is\(:hover:not\(:disabled\), \[aria-expanded="true"\]\)\s*\{\s*background:\s*color-mix\(in oklab, var\(--oct-wash-ink\) 8%, transparent\)/,
    );
    const send =
      /\.composer-field__actions button:is\(\[data-variant="default"\], \[data-variant="ink"\]\)\s*\{([^}]*)\}/.exec(
        css,
      )?.[1] ?? "";
    // Send is the one primary button, so it keeps that button's accent; Stop is
    // the ink, so the two never look alike.
    expect(send).not.toMatch(/background|(?:^|\s)color:/);
    expect(readFileSync(join(webRoot, "ui/shadcn/button.tsx"), "utf8")).toMatch(
      /\bink: "octant-button-ink bg-\(--octant-text-strong\) text-\(--octant-workspace\)/,
    );
    expect(readFileSync(join(webRoot, "composer/ThreadComposer.tsx"), "utf8")).toContain(
      'variant={stopInPlace ? "ink" : "ghost"}',
    );
    // Nothing to send: a quiet ink-8% disc with a secondary-ink arrow, which
    // reads as "not yet" and not as a broken control.
    expect(css).toMatch(
      /\.composer-field__actions button:is\(\[data-variant="default"\], \[data-variant="ink"\]\):disabled\s*\{[^}]*background:\s*color-mix\(in oklab, var\(--oct-wash-ink\) 8%, transparent\);[^}]*color:\s*var\(--octant-text-secondary\);[^}]*opacity:\s*1/,
    );
    expect(css).toMatch(
      /\.composer-field__actions\s+button\[data-size="icon"\]:is\(\s*\[data-variant="default"\],\s*\[data-variant="ink"\]\s*\)\s*\{\s*width:\s*var\(--oct-composer-send\)/,
    );
    // The prompt and its controls are one line; what grows is the prompt, and
    // the controls stay on its last line.
    const field = /\n\.composer-field\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(field).toMatch(/display:\s*flex/);
    expect(field).toMatch(/align-items:\s*flex-end/);
  });

  it("draws the outside-content mark as one of the strip's own marks and a meta row in Environment, with the strong ink only on the row while it has effect and no amber", () => {
    const css = readFileSync(join(webRoot, "composer/outside-content-notice.css"), "utf8");
    // It has no paint of its own: the strip's one rule draws it.
    const tsx = readFileSync(join(webRoot, "composer/OutsideContentNotice.tsx"), "utf8");
    expect(tsx).toMatch(/className="composer-mark window-no-drag"/);
    expect(css).not.toMatch(/outside-content-mark|\.composer-row|\.composer-mark/);
    expect(css).toMatch(/\.outside-content-row\s*\{[^}]*color:\s*var\(--oct-meta\)/);
    expect(css).not.toMatch(/--octant-warning|--oct-held/);
    expect(css).toMatch(
      /\.outside-content-row\[data-effective="true"\] \.outside-content-row__icon\s*\{[^}]*color:\s*var\(--oct-fg-strong\)/,
    );
  });

  it("keeps the ask card's outside-content source rows plain before and after the Review dialog has opened", () => {
    // The note in the ask card and the Review dialog share the list classes,
    // and the dialog's sheet loads with the dialog: an unscoped rule there boxed
    // the card's rows from the first time the dialog opened.
    const unscoped = cssFiles(webRoot).flatMap((path) =>
      [
        ...readFileSync(path, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .matchAll(/(^|[{}])\s*([^{}@;]+)\{/g),
      ]
        .map((match) => match[2]?.trim() ?? "")
        .flatMap((selectors) => selectors.split(","))
        .map((selector) => selector.trim())
        .filter(
          (selector) =>
            selector.includes(".outside-content-sources") &&
            !selector.startsWith(".outside-content-dialog "),
        )
        .map((selector) => `${relative(webRoot, path)}: ${selector}`),
    );
    expect(unscoped).toEqual([]);
  });

  it("lets a Project overview's actions drop below the name so a half-width pane never draws the name field over its kind chip", () => {
    const css = readFileSync(join(webRoot, "styles/project-threads.css"), "utf8");
    const toolbar = /\.project-overview__toolbar\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const name = /\.project-overview__name\s*\{([^}]*min-width:[^}]*)\}/.exec(css)?.[1] ?? "";
    expect(toolbar).toMatch(/flex-wrap:\s*wrap/);
    expect(name).toMatch(/max-width:\s*100%/);
  });

  it("keeps focused buttons free of a drawn outline", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");

    // The button recipe owns interaction semantics, while the app keeps focus
    // visually quiet so selected and expanded fills carry the state cue.
    expect(system).not.toMatch(/\[data-slot="button"\]:focus-visible\s*\{[^}]*outline:/);
  });

  it("keeps number steppers free of a focus halo", () => {
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    const focus =
      components.match(/\.octant-number-stepper:focus-within\s*\{([\s\S]*?)\}/)?.[1] ?? "";

    expect(focus).not.toBe("");
    expect(focus).toMatch(/background:\s*var\(--octant-control-hover\)/);
    expect(focus).not.toMatch(/box-shadow:\s*(?!none\s*;)[^;]+;/);
  });

  it("draws one neutral keyboard focus edge that no surface suppresses or repaints", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const bridge = readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8");
    const withoutComments = system.replace(/\/\*[\s\S]*?\*\//g, "");

    // Assert the rule was found before asserting about it, so the negative
    // checks below cannot pass on an empty string.
    const rule = withoutComments.match(/(?:^|\n)\s*:focus-visible\s*\{[^}]+\}/)?.[0] ?? "";
    expect(rule).not.toBe("");

    // A focus fill alone was the hover fill, so keyboard focus could not be
    // told from the pointer. One inset edge, declared once, is the indicator.
    expect(rule).toMatch(/outline:\s*2px solid var\(--oct-focus-edge\)/);
    expect(rule).toMatch(/outline-offset:\s*-2px/);
    expect(rule).not.toMatch(/background|box-shadow|border-radius/);
    expect(withoutComments).not.toMatch(/:focus-visible[^{]*\{[^}]*text-decoration:\s*underline/);

    // Mixed from the foreground, never from the accent or the focus-ring theme
    // role, so it holds contrast on any surface without a coloured halo.
    const edge = bridge.match(/--oct-focus-edge:[^;]+;/)?.[0] ?? "";
    expect(edge).toMatch(/var\(--oct-fg\)/);
    expect(edge).not.toMatch(/accent|focus-ring/);

    // A control filled with the accent inverts the edge, or it draws the edge
    // in the colour it is already painted with.
    expect(withoutComments).toMatch(
      /\.octant-checkbox:checked:focus-visible[^{]*\{[^}]*--oct-focus-edge-on-accent/,
    );
    // The primary button is filled with the accent, as the composer's Send is,
    // so both draw the edge in the page colour. The rule
    // reads a class the recipe carries, so a menu trigger wearing the
    // button's classes gets the same edge: matched by the button's variant
    // attribute alone, the Merge chevron's edge was ink on its own ink fill.
    expect(withoutComments).toMatch(
      /\.octant-button-ink:focus-visible\s*\{[^}]*outline-color:[^;]*--octant-workspace/,
    );
    const buttonRecipe = readFileSync(join(webRoot, "ui", "shadcn", "button.tsx"), "utf8");
    for (const variant of ["default", "solid"]) {
      expect(buttonRecipe).toMatch(
        new RegExp(`${variant}:\\s*"octant-button-ink bg-primary text-primary-foreground`),
      );
    }

    // A feature stylesheet may move the edge (an inline link, a drawn mark)
    // but may not suppress it, colour it, or draw a second ring of its own.
    for (const file of cssFiles(webRoot)) {
      if (file.endsWith(join("styles", "octant.css"))) continue;
      const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const block of source.matchAll(/([^{}]*):focus-visible[^{}]*\{([^}]*)\}/g)) {
        const where = `${relative(webRoot, file)} on ${block[1]?.trim() ?? ""}`;
        // A hidden file input has no box to edge, so its tile wears the shared
        // edge for it; the rule is pinned to that edge colour further down.
        if (block[1]?.includes(".zen-appearance__upload:has(")) continue;
        expect(block[2], `${where} suppresses the focus edge`).not.toMatch(
          /outline:\s*(?:none|0)\b/,
        );
        expect(block[2], `${where} draws its own focus ring`).not.toMatch(
          /outline(?:-color)?:[^;]*(?:solid|focus-ring)|box-shadow:[^;]*focus-ring|stroke:/,
        );
      }
    }

    // An unconditional reset in a feature stylesheet loads after octant.css at
    // the same specificity, so it removes the edge as surely as a focus rule
    // does: the dock and sidebar resize handles lost it that way. Only these
    // may reset it: containers that hold the keyboard for the item inside
    // them, and text fields set inside a frame that is itself the field.
    const mayReset = new Set([
      ".octant-menu__positioner",
      ".model-picker__listbox",
      // The Project picker's list holds the keyboard when it shows no search
      // field; the row the keyboard is on carries the highlight.
      ".composer-folder-selector__list",
      ".settings-search-results",
      ".review-page__body",
      ".zen-surface",
      ".browser-workspace__remote",
      ".octant-dialog__popup",
      ".octant-sheet__popup",
      ".folder-picker__search input",
      ".octant-popover-search input",
      ".composer-model-picker__search input",
      ".command-palette__field > input",
      ".artifact-tags__input",
      ".browser-workspace__omnibox input",
      // A document's own text while it is edited: the caret and the bar over it
      // say where the keyboard is.
      ".rich-text-editor .rich-text-editor__content",
      // On the To-dos page the line round it is the field and takes the edge.
      ".todo-quick-add__input",
      // Static cards that draw a fill and no edge; nothing in them takes focus
      // for the card itself.
      ".turn-user .bubble",
      // A request standing in one of Home's own sections is a row of it, with the
      // section's lines and not a card's edge; its answers take focus.
      '.home-section__custom > .pending-request[data-presentation="slot"]',
    ]);
    const resets: string[] = [];
    for (const file of cssFiles(webRoot)) {
      if (file.endsWith(join("styles", "octant.css"))) continue;
      const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const block of source.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        const selector = (block[1] ?? "").trim();
        if (selector.includes(":focus-visible") || selector.startsWith("@")) continue;
        if (!/(?:^|;|\s)outline:\s*(?:none|0)\s*;/.test(block[2] ?? "")) continue;
        for (const part of selector.split(",").map((each) => each.trim())) {
          if (!mayReset.has(part)) resets.push(`${relative(webRoot, file)}: ${part}`);
        }
      }
    }
    expect(resets).toEqual([]);
  });

  it("keeps one transcript rhythm across Chat, Work, and Code", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const chat = readFileSync(join(webRoot, "styles/conversation.css"), "utf8");
    const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
    const transcripts = [
      "folderless/FolderlessTranscript.tsx",
      "folder/FolderWorkspace.tsx",
      "checkout/CheckoutWorkspace.tsx",
    ].map((path) => readFileSync(join(webRoot, path), "utf8"));
    const composers = [
      "folderless/FolderlessComposer.tsx",
      "folder/FolderWorkspace.tsx",
      "checkout/CheckoutWorkspace.tsx",
    ].map((path) => readFileSync(join(webRoot, path), "utf8"));

    // The bubble, its time, the reply, the composer frame, its controls, and
    // its status line are painted once, in the system. Before this Work's
    // message was a full-width sticky slab, Chat's bubble carried a hairline
    // shadow over its border, Code drew message and status classes of its
    // own, and each mode's composer row sized its controls differently.
    expect(system).not.toMatch(/\.turn-user \.bubble \{[^}]*border:/);
    expect(system).toMatch(/\.turn-user \{[^}]*justify-items:\s*end/);
    expect(system).not.toMatch(/\.turn-user \{[^}]*position:\s*sticky/);
    // The conversation supplies the reading background even over a pattern;
    // individual reply cards must not return and compete with the composer.
    expect(system).toMatch(/\n\.turn-agent \{[^}]*background:\s*transparent/);
    expect(system).toMatch(/\n\.turn-agent \{[^}]*border:\s*0;/);
    expect(system).not.toMatch(
      /\.shell--(?:app-backdrop|workspace-material-translucent) \.turn-agent/,
    );
    expect(system).toMatch(/\.composer\.thread-composer \{[^}]*margin:\s*24px auto 12px;/);
    expect(system).toMatch(
      /\.composer-row button,\n\.composer-row \[role="button"\],\n\.composer-row \[role="combobox"\] \{\n  min-height: var\(--oct-composer-cell\);\n  height: var\(--oct-composer-cell\);/,
    );
    expect(chat).not.toMatch(/\.conversation-transcript \.turn-user/);
    expect(chat).not.toMatch(/\.folderless-composer__status \{/);
    expect(styles).not.toMatch(/\.checkout-workspace__message--user/);
    expect(styles).not.toMatch(/\.checkout-workspace__composer \.composer-(?:input|row)\b/);
    expect(styles).not.toMatch(/\.checkout-workspace__status \{/);
    for (const source of transcripts) {
      expect(source).toContain("transcript-scroll");
      expect(source).toContain("turn-user");
      expect(source).toContain("turn-agent");
      expect(source).toContain("<TurnTime");
      expect(source).toContain("<AssistantMessageBody");
    }
    for (const source of composers) {
      expect(source).toContain("thread-composer");
      // What the surface says about its thread or about sending goes to the
      // composer's pill, never into a strip inside the box.
      expect(source).toMatch(/\bnotices=\{/);
      expect(source).not.toMatch(/\bfooter=\{/);
    }
  });

  it("keeps running text at a measure that follows the width the person chose, and nothing else", () => {
    const chat = readFileSync(join(webRoot, "styles/conversation.css"), "utf8");
    const octant = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // A cap on the wrapper kept tables narrow, so only running text carries
    // one; tables, code and receipts take the whole column.
    const parts = chat.match(/\.conversation-transcript__parts\s*\{[^}]+\}/)?.[0] ?? "";
    expect(parts).not.toContain("max-width");
    expect(chat).toMatch(
      /\.thread-rich-text > :is\(p, ul, ol, blockquote, h1, h2, h3, h4\) \{\s*max-width: var\(--oct-thread-prose\);\s*\}/,
    );
    // Every Transcript width moves the prose as well as the column. A fixed cap
    // stopped each paragraph at one width whatever the person chose.
    const measures = (["narrow", "medium", "wide"] as const).map((width) => {
      const rule =
        octant.match(
          new RegExp(`\\.shell\\[data-transcript-width="${width}"\\] \\{[^}]+\\}`),
        )?.[0] ?? "";
      const px = (name: string) => Number(rule.match(new RegExp(`${name}: (\\d+)px`))?.[1]);
      return { column: px("--oct-thread-measure"), prose: px("--oct-thread-prose") };
    });
    for (const { column, prose } of measures) expect(prose).toBeLessThanOrEqual(column);
    const proses = measures.map(({ prose }) => prose);
    expect(proses).toEqual([...new Set(proses)].toSorted((a, b) => a - b));
    expect(proses).toHaveLength(3);
  });

  it("draws a solid thumb on the off track without a second outline, including on glass", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const bridge = readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8");
    const thumb =
      system.match(
        /\.octant-switch\[data-slot="switch"\]\s*>\s*\[data-slot="switch-thumb"\]\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(thumb).toMatch(/background:\s*var\(--oct-switch-knob\)/);
    expect(thumb).toMatch(/box-shadow:\s*none/);
    expect(bridge).not.toMatch(/\[data-slot="switch-thumb"\]\s*\{[^}]*transparent/);
  });

  it("distinguishes a saved but unavailable choice from an active switch", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const disabled =
      system.match(
        /\.octant-switch\[data-slot="switch"\]\[data-checked\]\[data-disabled\]\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(disabled).toContain("--oct-accent: var(--octant-text-secondary)");
    expect(disabled).toContain("--oct-accent-on: var(--octant-workspace)");
  });

  it("does not add a switch-specific focus ring after its reset", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const track = system.match(/\.octant-switch\[data-slot="switch"\]\s*\{[^}]+\}/)?.[0] ?? "";

    // The track drops the adapter's drop shadow and does not reintroduce a
    // focus halo; checked state fills the track with the active accent and
    // draws its thumb in the contrasting accent-on ink.
    expect(track).toMatch(/box-shadow:\s*none/);
    expect(system).toMatch(
      /\.octant-switch\[data-slot="switch"\]:focus-visible:not\(\[data-checked\]\)/,
    );
    const checkedTrack =
      system.match(/\.octant-switch\[data-slot="switch"\]\[data-checked\]\s*\{[^}]+\}/)?.[0] ?? "";
    expect(checkedTrack).toMatch(/background:\s*var\(--oct-accent\)/);
    expect(checkedTrack).toMatch(/border-color:\s*var\(--oct-accent\)/);
    const checkedThumb =
      system.match(
        /\.octant-switch\[data-slot="switch"\]\[data-checked\]\s*>\s*\[data-slot="switch-thumb"\]\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(checkedThumb).toMatch(/background:\s*var\(--oct-accent-on\)/);
  });

  it("keeps the light theme's faint controls and dimmed text readable", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const rule = (css: string, selector: string) =>
      css.match(new RegExp(`${selector}\\s*\\{[^}]+\\}`))?.[0] ?? "";

    // The chosen segment is every segmented choice's, not the tray's own tint.
    const chosen = rule(system, '\\.modeswitch__tray > \\.mode\\[aria-current="page"\\]');
    expect(chosen).toMatch(/background:\s*var\(--oct-tray-thumb\)/);
    expect(chosen).toMatch(/box-shadow:\s*var\(--oct-tray-thumb-shadow\)/);
    const bridge = readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8");
    // On white the tray is the darker one and the chosen segment the page.
    const light = rule(bridge, 'html\\[data-octant-theme-mode="light"\\]');
    expect(light).toMatch(/--oct-tray:\s*var\(--oct-fill-2\)/);
    expect(light).toMatch(/--oct-tray-thumb:\s*var\(--octant-workspace-base\)/);
    // Washes on white keep the theme's hue. Named on the axes: the browser
    // calls the hue of a near-black ink powerless and drew every wash pink.
    expect(light).toMatch(/--oct-wash-ink:\s*oklab\(\s*from var\(--octant-text-strong\)/);
    for (const wash of ["fill-1", "fill-4", "wash-hover", "wash-selected", "hairline"]) {
      expect(bridge).toMatch(
        new RegExp(`--oct-${wash}: color-mix\\(\\s*in oklab,\\s*var\\(--oct-wash-ink\\)`),
      );
    }
    // Dimming a muted role with opacity fell under 4.5:1 on the page.
    for (const selector of [
      "\\.project-threads__more",
      "\\.draft-thread__hint,\\s*\\.folder-composer-adapter__hint",
    ]) {
      expect(rule(shell, selector)).not.toMatch(/opacity/);
    }
    // An off switch's edge and an unchecked checkbox are found at a glance.
    expect(rule(system, '\\.octant-switch\\[data-slot="switch"\\]')).toMatch(
      /border:\s*1px solid var\(--octant-divider-strong\)/,
    );
    expect(readFileSync(join(webRoot, "ui/shadcn/checkbox.tsx"), "utf8")).toContain(
      "border-(--octant-divider-strong)",
    );
    // The inverse tooltip takes no inset bevel: its white line drew on the dark tooltip.
    expect(rule(system, "\\.octant-tooltip").match(/box-shadow:[^;]+;/)?.[0]).not.toContain(
      "inset",
    );
    // Only a locked model's picker keeps full ink.
    expect(system).toMatch(
      /\.composer-model-picker__trigger--locked:disabled\s*\{\s*opacity:\s*1;/,
    );
    expect(system).not.toMatch(/\.composer-model-picker__trigger:disabled\s*\{/);
  });

  it("dims a disabled control by one shared opacity that keeps its label readable", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // 0.75 keeps the muted ink at 3:1 or more on the light page and the dark card.
    expect(system).toMatch(/--oct-disabled-opacity:\s*0\.75;/);
    const recipes = sourceFiles(join(webRoot, "ui/shadcn"), ".tsx").map((path) => ({
      path: relative(webRoot, path),
      source: readFileSync(path, "utf8"),
    }));
    for (const { path, source } of recipes) {
      expect(source, path).not.toMatch(/(?:disabled|data-disabled):opacity-\d/);
    }
    // The visible switch is a span. Only the hidden input matches :disabled.
    const switchRecipe = readFileSync(join(webRoot, "ui/shadcn/switch.tsx"), "utf8");
    expect(switchRecipe).toContain("data-disabled:opacity-(--oct-disabled-opacity)");
    // A select's chevron is not dimmed while the select is enabled.
    const select = readFileSync(join(webRoot, "ui/shadcn/select.tsx"), "utf8");
    expect(select).not.toMatch(/text-muted-foreground opacity-/);
  });

  it("does not add a wrapper focus halo around the Issues search", () => {
    const github = readFileSync(join(webRoot, "styles/github.css"), "utf8");
    const input =
      github.match(/\.github-issue-browser__search input\[type="search"\]\s*\{[^}]+\}/)?.[0] ?? "";

    // The inner input keeps its compact reset, and the wrapper stays free of a
    // second focus treatment.
    expect(input).toMatch(/box-shadow:\s*none/);
    expect(github).not.toMatch(/:has\(input\[type="search"\]:focus-visible\)/);
  });

  it("keeps a composer's empty model picker free of a field's frame, so Set up a provider is the one filled control", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const emptyPicker =
      system.match(/\.composer-row \.composer-model-picker--empty\s*\{[^}]+\}/)?.[0] ?? "";

    expect(emptyPicker).toMatch(/padding:\s*0/);
    expect(emptyPicker).toMatch(/border:\s*0/);
    expect(emptyPicker).toMatch(/background:\s*transparent/);
  });

  it("gives every composer one prompt, one line high at rest, on a start screen as under a thread", () => {
    const surface = readFileSync(join(webRoot, "styles/surface.css"), "utf8");
    const stack = surface.match(/\.composer-stack \{\n(?:.*\n)*?\}/m)?.[0] ?? "";
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const prompt = system.match(/\.composer-input \{\n(?:.*\n)*?\}/m)?.[0] ?? "";
    expect(stack).toMatch(/flex-direction:\s*column/);
    // A start screen redefining it made the same message change shape between
    // the first send and the next. The empty prompt is one line, as tall as
    // Send, and no surface or presentation sizes it again.
    expect(prompt).toMatch(/min-height:\s*var\(--oct-composer-send\);/);
    expect(prompt).toMatch(/max-height:\s*180px;/);
    expect(system).not.toMatch(/\.composer--follow-up \.composer-input \{/);
    expect(surface).not.toMatch(/\.composer-stack > \.composer > \.composer-input \{/);
  });

  it("leads a start screen's strip with where the thread will run, and keeps no row of its own above or below the box", () => {
    for (const path of [
      "folderless/FolderlessWelcome.tsx",
      "folder/composer/FolderComposerAdapter.tsx",
      "checkout/composer/CheckoutComposerAdapter.tsx",
      "shell/DraftThreadWorkspace.tsx",
    ]) {
      const source = readFileSync(join(webRoot, path), "utf8");
      expect(source, path).toContain("startContext={");
      expect(source, path).not.toContain("context-strip");
    }
    for (const path of cssFiles(webRoot)) {
      expect(readFileSync(path, "utf8"), path).not.toMatch(
        /\.composer-(?:tray|top-context|under|actions|row__leading)\b/,
      );
    }
  });

  it("does not keep a native select recipe on the composer row", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(system).not.toMatch(/\.composer-row select\b/);
  });

  it("keeps the labeled mode switcher compact enough to preserve the Octant name", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const trigger = system.match(/\.mode-trigger\s*\{[^}]+\}/)?.[0] ?? "";

    expect(trigger).toMatch(/gap:\s*var\(--oct-space-1\)/);
    expect(trigger).toMatch(/padding-inline:\s*var\(--oct-space-1\)/);
  });

  it("keeps true tabs, segmented choices, and pane identity visually distinct", () => {
    const tabs = readFileSync(join(webRoot, "ui/shadcn/tabs.tsx"), "utf8");
    const toggles = readFileSync(join(webRoot, "ui/shadcn/toggle-group.tsx"), "utf8");
    const shell = readFileSync(join(webRoot, "styles.css"), "utf8");
    const activePane =
      shell.match(
        /\.workspace-pane\[data-active="true"\] \.workspace-pane__grip\s*\{[^}]+\}/,
      )?.[0] ?? "";

    expect(tabs).toContain(
      "inline-flex h-[round(2rem,2px)] w-fit items-center gap-1 text-muted-foreground",
    );
    expect(tabs).not.toContain("rounded-lg bg-muted p-[3px]");
    // Base UI writes `data-active` on the selected tab, never `data-selected`.
    expect(tabs).toContain("data-active:bg-muted");
    expect(tabs).not.toContain("data-selected");
    expect(tabs).not.toContain("data-active:shadow-sm");
    // Two pixels of padding around a 24px segment make the tray 28px tall.
    expect(toggles).toContain("rounded-lg bg-(--oct-tray) p-[2px]");
    expect(toggles).toContain("data-pressed:bg-(--oct-tray-thumb)");
    // An item inside the padded track takes the control corner less the
    // padding, never below 2px.
    expect(toggles).toContain("gap-1 rounded-sm border");
    expect(activePane).toMatch(/background:\s*transparent/);
    expect(activePane).not.toMatch(/border-color:\s*var\(--octant-border-strong\)/);
  });

  it("gives icon-only controls two sizes: the rail button and the row action", () => {
    const styles = readFileSync(join(webRoot, "styles/project-threads.css"), "utf8");
    const code = readFileSync(join(webRoot, "styles/code.css"), "utf8");
    // A panel's icon control is the 28px rail button. The terminal's actions
    // button was 26px and both Refresh buttons took a rem size from the recipe,
    // which rendered 25px and 29px beside the 28px controls around them.
    const terminal = code.match(/\.code-terminal-pane__actions-trigger\s*\{[^}]+\}/)?.[0] ?? "";
    expect(terminal).toContain("width: var(--oct-rail-button-h);");
    expect(terminal).toContain("height: var(--oct-rail-button-h);");
    for (const file of ["checkout/CodeFileExplorer.tsx", "folder/WorkFilesPanel.tsx"]) {
      const source = readFileSync(join(webRoot, file), "utf8");
      expect(source).toMatch(/<OctantIconButton[^>]*label="Refresh files"/s);
    }
    // An action inside a row is a 24px square, on a Project row as on a thread row.
    const projectAction = styles.match(/\.project-row__action--icon\s*\{[^}]+\}/)?.[0] ?? "";
    expect(projectAction).toContain("height: 24px;");
    expect(projectAction).not.toContain("height: var(--oct-nav-row-h);");
  });

  it("retires the legacy underline tab paint from feature surfaces", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const artifacts = readFileSync(join(webRoot, "artifacts/ArtifactLibraryView.tsx"), "utf8");

    expect(system).not.toMatch(/^\.tabs\s*\{/m);
    expect(system).not.toMatch(/^\.tab\s*\{/m);
    expect(artifacts).not.toContain('className="artifact-library__tabs tabs"');
    expect(artifacts).not.toContain('className="artifact-library__tab tab"');
  });

  it("aligns Appearance subgroups to the open section edge like every other row", () => {
    const settings = readFileSync(join(webRoot, "styles/settings.css"), "utf8");
    const themeGroup = settings.match(/\.settings-view__theme-group \{[^}]+\}/)?.[0] ?? "";
    const legend = settings.match(/\.settings-view__theme-group legend \{[^}]+\}/)?.[0] ?? "";

    expect(themeGroup).toMatch(/padding:\s*0;/);
    expect(themeGroup).not.toMatch(/padding:\s*12px 20px 8px/);
    // An unfloated legend is the fieldset's rendered legend and notches the
    // group's top rule; the subgroup label has to lay out as an ordinary child
    // wearing the section-label recipe over its own hairline.
    expect(legend).toMatch(/float:\s*left/);
    expect(legend).toMatch(/border-bottom:\s*1px solid var\(--oct-hairline\)/);
    expect(legend).toMatch(/font-size:\s*var\(--oct-text-sm\)/);
    expect(legend).toMatch(/color:\s*var\(--octant-text-secondary\)/);
    expect(legend).toMatch(/font-weight:\s*var\(--oct-weight-strong\)/);
  });

  it("uses the open layout for Settings groups and inline editors", () => {
    const settings = readFileSync(join(webRoot, "styles/settings.css"), "utf8");

    expect(settings).toMatch(
      /\.settings-view\s*\{[^}]*background:\s*var\(--octant-panel-opaque, var\(--octant-app-background\)\)/,
    );
    expect(settings).toMatch(/--oct-settings-reading-width:\s*760px/);
    expect(settings).toMatch(/\.settings-view__content-inner\s*\{[^}]*margin:\s*0/);
    expect(settings).toMatch(/\.settings-card-section\s*\{[^}]*box-shadow:\s*none/);
    expect(settings).toMatch(/\.settings-card-section--open\s*\{[^}]*box-shadow:\s*none/);
    // The section itself stays unboxed: its label and description sit on the
    // page, and the card is the group inside it (see sectionObject.test.ts).
    expect(settings).toMatch(/\.settings-card-section\s*\{[^}]*border:\s*0/);
    expect(settings).not.toMatch(/border-inline:\s*1px solid var\(--oct-hairline\)/);
    const baseSectionLabel =
      settings.match(
        /\.settings-card-section\s*>\s*h2,[\s\S]*?\.settings-card-section\s*>\s*legend\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(baseSectionLabel).toMatch(/color:\s*var\(--octant-text-secondary\)/);
    expect(baseSectionLabel).toMatch(/font-weight:\s*var\(--oct-weight-strong\)/);
    expect(baseSectionLabel).toMatch(/text-transform:\s*none/);
    const openSectionHeading =
      settings.match(
        /\.settings-view\s+\.settings-card-section\.settings-card-section--open\s*>\s*h2,[\s\S]*?\.settings-section-head\s*>\s*h2\s*\{[^}]+\}/,
      )?.[0] ?? "";
    // A Settings section heading is 15px semibold in the primary ink, so it
    // never reads as the description under it.
    expect(openSectionHeading).toMatch(/font-size:\s*var\(--oct-text-sm\)/);
    expect(openSectionHeading).toMatch(/color:\s*var\(--octant-text-primary\)/);
    expect(openSectionHeading).toMatch(/font-weight:\s*var\(--oct-weight-strong\)/);
    const openSectionDisclosure =
      settings.match(
        /\.settings-view\s+\.settings-card-section\.settings-card-section--open\s*>\s*:is\(legend,\s*summary\)\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(openSectionDisclosure).toMatch(/color:\s*var\(--octant-text-secondary\)/);
    expect(openSectionDisclosure).toMatch(/font-weight:\s*var\(--oct-weight-strong\)/);
    const providerLimitsLabel =
      settings.match(
        /\.settings-view\s+\.provider-limits\s*>\s*\.oct-section-label,[\s\S]*?\.surface-section__head\s*>\s*\.oct-section-label\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(providerLimitsLabel).toMatch(/color:\s*var\(--octant-text-secondary\)/);
    expect(providerLimitsLabel).toMatch(/font-weight:\s*var\(--oct-weight-strong\)/);
    expect(settings).not.toMatch(
      /\.settings-theme-editor__disclosure,\n\.settings-theme-editor__accessibility \{\n(?:.*\n)*?background:\s*none/,
    );
    // Chat and Code defaults are SettingRows in the open grammar; the
    // bespoke field recipes that laid them out as a form are gone, and their
    // free-text controls take the shared control column.
    expect(settings).not.toMatch(/\.code-settings__field/);
    expect(settings).not.toMatch(/\.code-settings__section/);
    expect(settings).toMatch(
      /\.code-settings \.setrow-control > \.settings-view__text-input\s*\{[^}]*width:\s*var\(--oct-settings-control\)/,
    );
    // Actions that act on a whole collection sit on the label line, not in a
    // card header or a floating toolbar.
    expect(settings).toMatch(/\.settings-section-head\s*\{[^}]*justify-content:\s*space-between/);
    expect(settings).not.toMatch(/\.octant-switch\s*\{/);
  });

  it("keeps Settings navigation and explanatory text readable without shouting", () => {
    const settings = readFileSync(join(webRoot, "styles/settings.css"), "utf8");
    const rule = (selector: string) =>
      settings.match(new RegExp(`(?:^|\\n)${selector}\\s*\\{[^}]+\\}`))?.[0] ?? "";
    // A gap parts the groups of pages: no hairline, and their names are said
    // to a screen reader on the lists themselves.
    expect(rule("\\.settings-navigation")).toMatch(/gap:\s*var\(--oct-space-4\)/);
    expect(settings).not.toMatch(
      /\.settings-navigation__group \+ \.settings-navigation__group\s*\{[^}]*border-top/,
    );
    expect(readFileSync(join(webRoot, "shell/SettingsNavigation.tsx"), "utf8")).toContain(
      '<ul aria-label={label} className="settings-navigation__group"',
    );
    const hint = settings.match(/\.setrow-hint\s*\{[^}]+\}/)?.[0] ?? "";
    expect(hint).toMatch(/font-size:\s*var\(--oct-type-meta\)/);
    // A row's name is what a person looks for; what explains it is meta
    // (review, 2026-12-28).
    expect(hint).toMatch(/color:\s*var\(--oct-meta\)/);
  });

  it("gives every single-line Settings control one height", () => {
    const settings = readFileSync(join(webRoot, "styles/settings.css"), "utf8");
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    // The recipe's default is 28px. The older field rows set 32px while the
    // newer sections took the recipe's height, so the same select was 32px on
    // one page and 28px on the next, and steppers stood 32px beside both.
    const heights = [...settings.matchAll(/--oct-settings-control-height:\s*([^;]+);/g)].map(
      (match) => match[1],
    );
    expect(heights.length).toBeGreaterThan(0);
    expect(new Set(heights)).toEqual(new Set(["var(--oct-field-height)"]));
    // 28px at the default interface size, and taller as the type grows.
    expect(readFileSync(join(webRoot, "styles/octant.css"), "utf8")).toContain(
      "--oct-field-height: max(28px, round(calc(26 * var(--oct-text-step)), 1px));",
    );
    // The stepper is a primitive, so its rules load with the app.
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    expect(components).toMatch(
      /\.octant-number-stepper__input \{[^}]*height: calc\(var\(--oct-settings-control-height, var\(--oct-field-height\)\) - 2px\);/,
    );
    expect(runtime).toMatch(
      /\.settings-view__text-input\[type="color"\] \{[^}]*height: var\(--oct-settings-control-height, var\(--oct-field-height\)\);/,
    );
    // A dialog stands outside the page that names the height, so a field in it
    // falls back to the same growing one: at a fixed 28px the letters of the
    // largest size were taller than their field.
    for (const sheet of [settings, runtime, components]) {
      expect(sheet).not.toMatch(/var\(--oct-settings-control-height, *[0-9]/);
    }
  });

  describe("categorical colour in the context window", () => {
    const css = readFileSync(join(webRoot, "context/context.css"), "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      selector: (match[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
      body: match[2] ?? "",
    }));
    const toneRule = (tone: number) =>
      rules.find((rule) => rule.selector.endsWith(`[data-tone="${String(tone)}"]`));
    const hues = ["blue", "orange", "purple", "teal", "green", "pink", "yellow"];

    it("gives the parts of the window a hue in every style, from the palette roles", () => {
      // The Default style is monochrome chrome; the parts of a context window
      // are categorical data, which DESIGN.md allows to keep colour beside a
      // name. Seven hues in two steps; red stays the ring's near-full warning.
      hues.forEach((hue, index) => {
        expect(toneRule(index + 1)?.body).toContain(`var(--octant-palette-${hue},`);
        const shaded = toneRule(index + 8)?.body ?? "";
        expect(shaded).toContain(`var(--octant-palette-${hue},`);
        expect(shaded).toContain("var(--octant-text-strong)");
      });
      expect(toneRule(15)).toBeUndefined();
      expect(css).not.toMatch(/data-tone[^{]*\{[^}]*--octant-palette-red/);
    });

    it("confines palette colour in that sheet to the window's tones, the ring and the limit bars", () => {
      const withPalette = rules.filter((rule) => rule.body.includes("--octant-palette-"));

      expect(withPalette.length).toBeGreaterThan(0);
      for (const rule of withPalette) {
        expect(rule.selector).toMatch(
          /\[data-tone="\d+"\]|\.composer-context-meter\b|\.context-window-popover__limit/,
        );
      }
    });

    it("keeps free space and reserved room neutral", () => {
      const neutral = rules.find(
        (rule) =>
          rule.selector.includes(".context-window-popover,") &&
          rule.selector.includes(".context-entry-card"),
      );

      // A segment with no tone takes the neutral fill: ink over the panel.
      expect(neutral?.body).toMatch(
        /--context-window-tone:\s*color-mix\(\s*in oklab,\s*var\(--octant-text-strong\)[^;]*var\(--octant-floating\)\s*\)/,
      );
      expect(neutral?.body).not.toContain("--octant-palette-");
      // Free space is the empty track, drawn as the track.
      const freeSwatch = rules.find((rule) =>
        rule.selector.includes('tr[data-kind="free"] .context-window-popover__swatch'),
      );
      expect(freeSwatch?.body).toContain("background: var(--context-window-track)");
      expect(
        rules.some(
          (rule) =>
            /data-kind="(?:free|reserved)"/.test(rule.selector) &&
            rule.body.includes("--octant-palette-"),
        ),
      ).toBe(false);
    });

    it("keeps every tone legible on the popover and every pair of neighbours clearly apart, in both themes", () => {
      // Seven hues cannot all be far apart in lightness while each holds 5:1
      // against the panel, so neighbours are separated by hue: a perceptual
      // distance in OKLab, on top of the one-pixel gap and the names beside
      // every swatch.
      const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
      const lightAt = styles.indexOf('html[data-octant-theme-mode="light"] {');
      const sheets = { dark: styles.slice(0, lightAt), light: styles.slice(lightAt) };
      const shade =
        Number(/\[data-tone="8"\][^{]*\{[^}]*?\)\s*(\d+)%,/.exec(css)?.[1] ?? "NaN") / 100;
      expect(shade).toBeGreaterThan(0);

      const channel = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const rgb = (value: string) =>
        [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255) as [number, number, number];
      const oklab = ([r, g, b]: readonly [number, number, number]) => {
        const [R, G, B] = [channel(r), channel(g), channel(b)] as const;
        const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
        const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
        const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
        return [
          0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
          1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
          0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
        ] as const;
      };
      const luminance = (value: readonly [number, number, number]) =>
        0.2126 * channel(value[0]) + 0.7152 * channel(value[1]) + 0.0722 * channel(value[2]);
      const ratio = (
        a: readonly [number, number, number],
        b: readonly [number, number, number],
      ) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
        return (hi + 0.05) / (lo + 0.05);
      };
      // The shaded step mixes the hue toward the ink in OKLab, as color-mix does.
      const shaded = (
        hue: readonly [number, number, number],
        ink: readonly [number, number, number],
      ) => {
        const [h, i] = [oklab(hue), oklab(ink)];
        const [L, a, b] = h.map((v, n) => v * shade + (i[n] ?? 0) * (1 - shade)) as [
          number,
          number,
          number,
        ];
        const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
        const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
        const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
        const lin = [
          4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
          -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
          -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        ];
        return lin.map((c) =>
          Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)),
        ) as [number, number, number];
      };
      const distance = (
        a: readonly [number, number, number],
        b: readonly [number, number, number],
      ) => {
        const [x, y] = [oklab(a), oklab(b)];
        return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
      };

      const planned = [
        ...CONTEXT_CATEGORY_ORDER.filter((key) => key !== "reserves"),
        "observed-overhead",
      ];
      // A part Octant counted appears only when the runtime reported none, so
      // the two never stand in one bar.
      const octantOnly: ReadonlyArray<string> = [
        "octant-instructions",
        "octant-tools",
        "attachments",
      ];
      const reported = [
        ...PROVIDER_PART_ORDER.filter((key) => key !== "reserved" && !octantOnly.includes(key)),
        "other-provider",
      ];
      // Everything Octant can count for a runtime that reports one figure, in
      // the order the bar lists it.
      const counted = [
        ...PROVIDER_PART_ORDER.filter((key) => octantOnly.includes(key) || key === "skills"),
        "other-provider",
      ];

      for (const [theme, sheet] of Object.entries(sheets)) {
        const grab = (name: string) =>
          new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(sheet)?.[1] ?? "";
        const floating = rgb(grab("--octant-floating"));
        const ink = rgb(grab("--octant-text-strong"));
        const tones = new Map<number, [number, number, number]>();
        hues.forEach((hue, index) => {
          const base = rgb(grab(`--octant-palette-${hue}`));
          tones.set(index + 1, base);
          tones.set(index + 8, shaded(base, ink));
        });
        const colour = (key: string) => {
          const tone = contextCategoryTone(key);
          expect(tone, `${key} has a tone`).toBeDefined();
          return tones.get(tone as number) as [number, number, number];
        };
        for (const order of [planned, reported, counted]) {
          order.forEach((key, index) => {
            expect(
              ratio(colour(key), floating),
              `${theme} ${key} against the popover`,
            ).toBeGreaterThanOrEqual(3);
            const before = order[index - 1];
            if (before !== undefined) {
              expect(
                distance(colour(key), colour(before)),
                `${theme}: ${before} next to ${key}`,
              ).toBeGreaterThanOrEqual(0.1);
            }
          });
        }
      }
    });

    it("keeps the context ring monochrome while healthy, the strong ink on warning, and red when nearly full or exhausted", () => {
      expect(css).toMatch(
        /\.composer-context-meter \{\s*--composer-context-meter-ink: var\(--oct-meta\)/,
      );
      expect(css).toMatch(
        /\.composer-context-meter\[data-limit-alert="warning"\] \{\s*--composer-context-meter-ink: var\(--oct-fg-strong\)/,
      );
      expect(css).toMatch(
        /\.composer-context-meter\[data-fill="high"\],\s*\.composer-context-meter\[data-limit-alert="exhausted"\] \{\s*--composer-context-meter-ink: var\(--oct-danger-fg\)/,
      );
    });
  });

  it("never lets the list's head shrink the mode switch, or the head lose its rows to a long list", () => {
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const rule = (selector: string) =>
      shell.match(new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

    expect(rule("\\.sidebar__head-mode > :is\\(\\.modeswitch, \\.mode-trigger\\)")).toMatch(
      /flex:\s*none/,
    );
    expect(rule("\\.sidebar__head-scope-slot")).toMatch(/min-width:\s*0/);
    // The head sits in a scrolling column: a long thread list must not shrink
    // it under its row.
    expect(rule("\\.sidebar__head")).toMatch(/flex:\s*0 0 auto/);
  });

  it("keeps a Project's mark grey under Mono, as the colour style's own sheet says", () => {
    // Rendered under data-octant-style="mono" the "Octant" Project's mark
    // stayed olive-yellow on every row: its hue was not tied to the style.
    const colour = readFileSync(join(webRoot, "styles/colour.css"), "utf8");
    const mono =
      colour.match(
        /(?:^|\n):root\[data-octant-style="mono"\] \.project-mark:not\(\[data-neutral="true"\]\)\s*\{([^}]*)\}/,
      )?.[1] ?? "";
    expect(mono).toMatch(/--project-mark-fill:\s*var\(--oct-fill-\d\)/);
    expect(mono).toMatch(/--project-mark-ink:\s*var\(--oct-fg(?:-\d)?\)/);
    expect(mono).not.toContain("--project-mark-hue");
  });

  it("lets the Review tool's heads wrap instead of overlapping or clipping at the dock's 280px minimum", () => {
    // jsdom has no layout, so the rules are pinned in the CSS. At 280px the
    // findings head kept its nowrap status line at full width, ran 14px past
    // the edge, and drew the "Review" label over it; the view switch's last
    // item was cut off. Both now wrap to a second row.
    const dock = readFileSync(join(webRoot, "styles/dock.css"), "utf8");
    const history = readFileSync(join(webRoot, "gitHistory/git-history.css"), "utf8");
    const rule = (css: string, selector: string) =>
      css.match(new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

    expect(rule(dock, "\\.right-utility-dock__tool \\.code-delivery-pane__toolbar")).toMatch(
      /flex-wrap:\s*wrap/,
    );
    const status = rule(dock, "\\.right-utility-dock__tool \\.code-delivery-pane__toolbar > p");
    expect(status).toMatch(/white-space:\s*normal/);
    expect(status).toMatch(/max-width:\s*100%/);
    const views = rule(history, '\\.git-history__toolbar \\[data-slot="toggle-group"\\]');
    expect(views).toMatch(/flex-wrap:\s*wrap/);
    expect(views).toMatch(/max-width:\s*100%/);
  });

  it("keeps Usage on the open grammar instead of stat cards", () => {
    const usage = readFileSync(join(webRoot, "styles/usage.css"), "utf8");
    const dashboard = readFileSync(join(webRoot, "usage/UsageDashboard.tsx"), "utf8");
    const limits = readFileSync(join(webRoot, "usage/ProviderUsageLimitsPanel.tsx"), "utf8");

    // Totals are labelled numbers, exports are ordinary buttons, and provider
    // limits are rows over hairlines: no tile or card recipe carries a lift.
    expect(usage).not.toMatch(
      /\.usage-(?:stat-card|dashboard__total-card|total)[^{]*\{[^}]*box-shadow/,
    );
    expect(usage).not.toMatch(/text-transform:\s*uppercase/);
    expect(usage).toMatch(/\.usage-total__value\s*\{[^}]*font-size:\s*var\(--oct-text-xl\)/);
    expect(dashboard).not.toMatch(/text-transform:\s*uppercase|\buppercase\b/);
    expect(dashboard).not.toContain("OctantCard");
    expect(dashboard).toContain('className="surface-toolbar"');
    expect(dashboard).toContain("<SurfaceSection");
    expect(dashboard).toMatch(/<OctantEmpty\s+layout="line"/);
    expect(limits).not.toContain("OctantCard");
    expect(limits).toContain('className="surface-row provider-limits__row"');
  });

  describe("counts in the rail", () => {
    const shell = readFileSync(join(webRoot, "styles", "shell.css"), "utf8");

    it("rests the rail's icons in the meta ink and keeps its counts neutral in every style", () => {
      // A count is neutral in the rail and the list (2026-12-07): no
      // destination hue is defined or painted on a face, a glyph or a badge.
      // A glyph rests in the meta ink and takes the reading ink under the
      // pointer; strong ink is for the current place alone (2026-12-10).
      expect(shell).not.toContain("--sidebar-tile-hue");
      expect(shell).toMatch(/\.sidebar-rail__face \{[^}]*color:\s*var\(--oct-meta\)/);
      expect(shell).toMatch(
        /\.sidebar-rail__button:hover \.sidebar-rail__face,\s*\.sidebar-rail__button:focus-visible \.sidebar-rail__face \{[^}]*color:\s*var\(--oct-fg\);/,
      );
    });
  });

  describe("overlays and pick-lists", () => {
    const components = readFileSync(join(webRoot, "styles", "components.css"), "utf8");
    const system = readFileSync(join(webRoot, "styles", "octant.css"), "utf8");
    const base = readFileSync(join(webRoot, "styles.css"), "utf8");
    const overlays = [
      '[data-slot="dropdown-menu-content"]',
      '[data-slot="context-menu-content"]',
      '[data-slot="popover-content"]',
      '[data-slot="select-content"]',
      '[data-slot="combobox-content"]',
      '[data-slot="tooltip-content"]',
      '[data-slot="preview-card-content"]',
      ".octant-dialog__popup",
      ".octant-dialog__backdrop",
      ".octant-sheet__popup",
      ".octant-sheet__backdrop",
    ];
    /** The rules whose selector list names every overlay, flattened to one line each. */
    const overlayRules = [...components.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map((match) => ({
        selector: (match[1] ?? "")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\s+/g, " ")
          .trim(),
        body: (match[2] ?? "").replace(/\s+/g, " ").trim(),
      }))
      .filter((rule) => overlays.every((overlay) => rule.selector.includes(overlay)));
    const bodyOf = (selector: RegExp) => overlayRules.find((rule) => selector.test(rule.selector));

    it("moves every overlay in and out the same way, on the motion tokens", () => {
      // A menu and a popover settled in over 150ms while a context menu, a
      // select, a tooltip, a dialog and a sheet appeared and vanished
      // in one frame. In is the base duration, out the fast one.
      const rest = bodyOf(/^:is\([^)]*\)$/);
      for (const property of ["opacity", "scale", "translate"]) {
        expect(rest?.body).toContain(`${property} var(--oct-motion-fast) var(--oct-ease-motion)`);
      }
      const hidden = bodyOf(/\):is\(\[data-starting-style\], \[data-ending-style\]\)$/);
      expect(hidden?.body).toBe("opacity: 0;");
      const leaving = bodyOf(/\)\[data-ending-style\]$/);
      expect(leaving?.body).toContain("transition-duration: var(--oct-dur-fast);");
      expect(leaving?.body).toContain("transition-timing-function: var(--oct-ease-color);");
      // A popup and a dialog settle from 98%; the sheet rises instead.
      expect(components).toMatch(
        /\.octant-dialog__popup\s*\):is\(\[data-starting-style\], \[data-ending-style\]\) \{\s*scale: 0\.98;\s*\}/,
      );
      expect(components).toMatch(
        /\.octant-sheet__popup:is\(\[data-starting-style\], \[data-ending-style\]\) \{\s*translate: 0 var\(--oct-space-2\);\s*\}/,
      );
      // No overlay rests on a scale or a translate of its own: `scale: 1`
      // makes a popup the containing block of what is position-fixed in it.
      expect(rest?.body).not.toMatch(/(?:^|; )(?:scale|translate|transform):/);
    });

    it("gives a dialog or sheet that is mounted already open the same arrival", () => {
      // Most dialogs are rendered only while open, so the library never marks
      // them as starting; `@starting-style` is their way in.
      const starting = components.slice(components.indexOf("@starting-style {"));
      const block = starting.slice(0, starting.indexOf("\n}\n"));
      for (const overlay of overlays) expect(block).toContain(overlay);
      expect(block).toMatch(/\.octant-dialog__popup \{\s*scale: 0\.98;/);
      expect(block).toMatch(/\.octant-sheet__popup \{\s*translate: 0 var\(--oct-space-2\);/);
    });

    it("takes the motion away under reduced motion, from the system or from Octant's setting", () => {
      const media = components.slice(components.indexOf("Reduced motion, from the system"));
      const system = media.slice(media.indexOf("@media (prefers-reduced-motion: reduce) {"));
      const systemBlock = system.slice(0, system.indexOf("\n}\n"));
      for (const overlay of overlays) expect(systemBlock).toContain(overlay);
      expect(systemBlock).toMatch(/\{\s*transition: none;\s*\}/);
      const setting = bodyOf(/^html\[data-octant-reduced-motion="true"\] :is\(/);
      expect(setting?.body).toContain("transition: none;");
      // A feature's own animation on the shared popup stops with it.
      expect(setting?.body).toContain("animation: none;");
    });

    it("leaves no recipe with an arrival or a departure of its own", () => {
      // One definition: a recipe that carried its own classes animated while
      // its neighbours did not, and none of them heard Octant's setting.
      const own = /data-(?:starting|ending)-style:|transition-\[opacity|motion-reduce:/;
      const strays = sourceFiles(join(webRoot, "ui"), ".tsx")
        .filter((path) => !path.includes(".test."))
        .filter((path) => own.test(readFileSync(path, "utf8")))
        .map((path) => relative(webRoot, path));

      expect(strays).toEqual([]);
      expect(components).not.toContain("@keyframes octant-dialog-enter");
    });

    it("draws every pick-list row at one height and one inset", () => {
      // The same one-line row was 24px in a menu, 26px in a context menu and
      // a select, 30px in a combobox and a picker, 34px in the palette and
      // 24px in a typeahead, on a 6.5, 8 or 12px inset.
      expect(system).toMatch(/--oct-menu-row-h:\s*32px;/);
      expect(system).toMatch(/--oct-menu-row-inset:\s*var\(--oct-space-3\);/);
      expect(system).toMatch(/--oct-menu-inset:\s*var\(--oct-space-1\);/);

      const row = readFileSync(join(webRoot, "ui/shadcn/menu-row.ts"), "utf8");
      expect(row).toContain("min-h-(--oct-menu-row-h)");
      expect(row).toContain("px-(--oct-menu-row-inset)");
      for (const recipe of ["dropdown-menu", "context-menu", "select", "combobox"]) {
        const source = readFileSync(join(webRoot, "ui/shadcn", `${recipe}.tsx`), "utf8");
        expect(source, recipe).toContain("menuRow");
        // The rows stand in from the popup's edge by one inset.
        expect(source, recipe).toContain("p-(--oct-menu-inset)");
        // No recipe sizes a row of its own beside the shared one.
        expect(source, recipe).not.toMatch(/data-highlighted:bg-accent/);
      }

      const palette = readFileSync(join(webRoot, "styles", "palette.css"), "utf8");
      const chat = readFileSync(join(webRoot, "styles", "conversation.css"), "utf8");
      const rule = (source: string, selector: string) =>
        source.match(
          new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")} \\{([^}]*)\\}`),
        )?.[1] ?? "";
      for (const body of [
        rule(components, ".octant-popover-option"),
        rule(palette, ".command-palette__result"),
      ]) {
        expect(body).toContain("min-height: var(--oct-menu-row-h);");
        expect(body).toContain("var(--oct-menu-row-inset)");
      }
      for (const body of [
        rule(palette, ".folderless-composer__command-option > button"),
        rule(chat, ".thread-mention__option > button"),
      ]) {
        expect(body).toContain("height: var(--oct-menu-row-h);");
        expect(body).toContain("padding-inline: var(--oct-menu-row-inset);");
      }
    });

    it("marks a search hit one way in light: the marker's yellow, wherever the app finds words", () => {
      // Mixed from the warning ink, the mark was brown behind the word.
      const system = readFileSync(join(webRoot, "styles", "octant.css"), "utf8");
      expect(system).toMatch(new RegExp(`--oct-hit: light-dark\\(\\s*${LIGHT_SEARCH_HIT.match},`));
      expect(system).toMatch(
        new RegExp(`--oct-hit-current: light-dark\\(\\s*${LIGHT_SEARCH_HIT.current},`),
      );
      const marks: ReadonlyArray<readonly [file: string, selector: string]> = [
        ["sidebar-search-results.css", "\\.sidebar-search-result__mark"],
        ["thread-search.css", "\\.thread-search__result-mark"],
        ["settings.css", "\\.settings-search-results__match"],
        ["conversation.css", "::highlight\\(transcript-find\\)"],
      ];
      for (const [file, selector] of marks) {
        const css = readFileSync(join(webRoot, "styles", file), "utf8");
        expect(css, file).toMatch(
          new RegExp(`${selector} \\{[^}]*background(?:-color)?:[^;]*var\\(--oct-hit\\)`),
        );
      }
    });

    it("rules a floating surface in the float's own line, the palette's footer included", () => {
      // The soft line is mixed for the page: on a dark float it was one step
      // from the fill, so the palette's list ran straight into its key hints.
      const rebased = components.match(
        /\.palette,\n\.toast \{([^}]*--octant-control:[^}]*)\}/,
      )?.[1];
      for (const line of ["--border", "--oct-border", "--oct-border-soft"]) {
        expect(rebased, line).toContain(`${line}: var(--octant-float-line);`);
      }
      const palette = readFileSync(join(webRoot, "styles", "palette.css"), "utf8");
      expect(palette).toMatch(
        /\.command-palette__footer \{[^}]*border-top: 1px solid var\(--oct-border-soft\);/,
      );
      // The air above the line stands outside the scroll, so a long list keeps it.
      expect(palette).toMatch(/\.command-palette__results \{[^}]*margin-bottom: 8px;/);
    });

    it("draws every menu as one row: 32px, a 16px icon column, one gap, the Menu option type", () => {
      // The words stood 36px from a menu's edge in More tools, 40 in a thread's
      // context menu and 12 in the mode menu, in 12px and 13px type, behind
      // separators inset 0.8px and 4px, on rows of 28px and 40px.
      expect(system).toMatch(/--oct-menu-row-h:\s*32px;/);
      expect(system).toMatch(/--oct-menu-row-two-h:\s*48px;/);
      expect(system).toMatch(/--oct-menu-row-gap:\s*var\(--oct-space-2\);/);
      expect(system).toMatch(/--oct-icon-md:\s*16px;/);

      const row = readFileSync(join(webRoot, "ui/shadcn/menu-row.ts"), "utf8");
      expect(row).toContain("gap-(--oct-menu-row-gap)");
      expect(row).toContain("has-[.oct-menu-detail]:min-h-(--oct-menu-row-two-h)");
      expect(row).toContain("oct-menu-option");
      expect(row).toContain("size-(--oct-icon-md)");
      expect(row).toMatch(/menuGroupLabel =\s*"oct-nav-group /);
      // One separator, as wide as the rows: no negative margin, no inset of its own.
      expect(row).toMatch(/menuSeparator = "my-1 h-px bg-border"/);
      expect(system).toMatch(
        /--oct-menu-row-trail:\s*calc\(\s*var\(--oct-menu-row-inset\) \+ var\(--oct-icon-md\) \+ var\(--oct-menu-row-gap\)\s*\);/,
      );
      expect(readFileSync(join(webRoot, "ui/shadcn/select.tsx"), "utf8")).toContain(
        "pr-(--oct-menu-row-trail)",
      );

      for (const recipe of ["dropdown-menu", "context-menu"]) {
        const source = readFileSync(join(webRoot, "ui/shadcn", `${recipe}.tsx`), "utf8");
        expect(source, recipe).toContain("menuSeparator");
        expect(source, recipe).not.toMatch(/-mx-|my-1 h-px/);
      }
      // A menu where any row has an icon reserves the column for all of them.
      for (const adapter of ["OctantMenu", "OctantContextMenu"]) {
        const source = readFileSync(join(webRoot, "ui/base", `${adapter}.tsx`), "utf8");
        expect(source, adapter).toContain("menuIconColumn");
        expect(source, adapter).toContain("hasIcons");
        expect(source, adapter).toContain("oct-menu-detail");
      }

      // No call site gives a menu row its own padding, height, gap or type.
      const itemTag =
        /<(?:Octant[A-Za-z]*Menu[A-Za-z]*(?:Item|SubTrigger)|(?:Dropdown|Context)Menu[A-Za-z]*(?:Item|SubTrigger))\b(?:(?!\/?>)[\s\S])*?className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
      const ownLayout =
        /(?:^|\s)(?:p|px|py|pt|pb|pl|pr|gap|gap-x|gap-y|h|min-h|leading-\S+|text-(?:xs|sm|base|lg)|font-\S+)(?:-\S+)?(?=\s|$)/;
      const overrides = ["tsx"]
        .flatMap((suffix) => sourceFiles(webRoot, `.${suffix}`))
        .filter((path) => !path.includes(".test.") && !path.includes("/ui/"))
        .flatMap((path) =>
          [...readFileSync(path, "utf8").matchAll(itemTag)]
            .filter((match) => ownLayout.test(match[1] ?? match[2] ?? ""))
            .map((match) => `${relative(webRoot, path)}: ${match[1] ?? match[2] ?? ""}`),
        );
      expect(overrides).toEqual([]);

      // A feature stylesheet gives its menu's rows no size, gap or type of their own.
      const shell = readFileSync(join(webRoot, "styles", "shell.css"), "utf8");
      const threadMenu = shell.slice(
        shell.indexOf(".thread-row-context-menu {"),
        shell.indexOf(".thread-row-context-menu__item-label {"),
      );
      expect(threadMenu).not.toMatch(/min-height|font-size|line-height|\[role=/);
      expect(threadMenu).toContain("width: var(--oct-icon-md);");
      const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
      const rule = (selector: string) =>
        styles.match(
          new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`),
        )?.[1] ?? "";
      const disclosure = rule(".workspace-disclosure__action");
      expect(disclosure).toContain("font-size: var(--oct-text-detail);");
      expect(disclosure).toContain("font-weight: var(--oct-weight-medium);");
      expect(disclosure).toContain("min-height: var(--oct-menu-row-h);");
      expect(disclosure).toContain("gap: var(--oct-menu-row-gap);");
      const model = rule(".composer-model-picker__model");
      expect(model).toContain("gap: var(--oct-menu-row-gap);");
      expect(model).toContain("min-height: var(--oct-menu-row-h);");
      expect(model).toContain("font-size: var(--oct-text-detail);");
      expect(rule(".composer-model-picker__models")).toContain("padding: var(--oct-menu-inset);");
    });

    it("declares the scrollbar once and lets no stylesheet draw a second one", () => {
      // A second colour stood in octant.css and lost on source order alone.
      // The treatment is the two standard properties in styles.css; a feature
      // may hide a scrollbar in a named place and may never recolour or widen one.
      const hidden = [
        ".artifact-table-row__tags",
        ".code-files-viewer__tabs",
        ".code-project-views__inline",
        ".dock-browser-pages",
        ".panel-tabs",
        ".pr-detail__tablist",
        ".setnav",
        ".sidebar-rail__scroll",
        '.thread-activity-pip-stack:has(> [data-activity-kind="browser"]):not([data-at-foot])',
        ".transcript-outline__marks",
        ".workspace-content-tabs",
      ];
      const strays: string[] = [];
      for (const path of cssFiles(webRoot)) {
        const name = relative(webRoot, path);
        const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          const selector = (match[1] ?? "").replace(/\s+/g, " ").trim();
          const body = match[2] ?? "";
          if (/scrollbar-color:/.test(body) && name !== "styles.css") {
            strays.push(`${name}: ${selector} sets scrollbar-color`);
          }
          const width = body.match(/scrollbar-width:\s*([a-z]+)/)?.[1];
          if (width === undefined || width === "thin") continue;
          if (width === "none" && hidden.some((allowed) => selector.endsWith(allowed))) continue;
          if (width === "auto" && name === "styles.css") continue;
          strays.push(`${name}: ${selector} sets scrollbar-width: ${width}`);
        }
      }

      expect(strays).toEqual([]);
      expect(base).toMatch(
        /:where\(\*\) \{\s*scrollbar-color: var\(--octant-border-strong\) transparent;\s*scrollbar-width: thin;\s*\}/,
      );
    });

    it("styles Settings' loading outline from a stylesheet that is there before Settings is", () => {
      // settings.css arrives in the same chunk as Settings. Styled from it,
      // the outline was a blank panel for exactly the moment it covers.
      const dock = readFileSync(join(webRoot, "styles", "dock.css"), "utf8");
      const settings = readFileSync(join(webRoot, "styles", "settings.css"), "utf8");
      const outline = readFileSync(join(webRoot, "shell", "SettingsLoading.tsx"), "utf8");
      expect(dock).toMatch(/\.settings-loading \{[^}]*container: settings-frame \/ inline-size;/);
      expect(dock).toMatch(/\.settings-loading__columns \{[^}]*display: grid;/);
      expect(settings).not.toContain(".settings-loading");
      expect(outline).not.toMatch(/className="[^"]*settings-view/);
    });

    it("stills a skeleton's sheen under both reduced-motion signals", () => {
      expect(system).toMatch(
        /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.skeleton::after \{\s*display: none;/,
      );
      expect(system).toMatch(
        /html\[data-octant-reduced-motion="true"\] \.skeleton::after \{\s*display: none;\s*\}/,
      );
    });

    it("draws a still bar with no sheen, for an outline that stands for a screen on its way", () => {
      expect(system).toMatch(/\.skeleton--still::after \{\s*content: none;\s*\}/);
    });
  });

  describe("dock tool tiles", () => {
    const dock = readFileSync(join(webRoot, "styles/dock.css"), "utf8");
    const body = (selector: string) => {
      const start = dock.indexOf(`${selector} {`);
      expect(start, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
      return dock.slice(start, dock.indexOf("}", start));
    };

    it("clips every tile to its box and gives its tool a definite height to scroll within", () => {
      expect(body(".dock-tile")).toMatch(/overflow:\s*hidden/);
      const tool = body(".dock-tile > .right-utility-dock__tool");
      expect(tool).toMatch(/overflow:\s*hidden/);
      expect(tool).toMatch(/min-height:\s*0/);
      expect(tool).toMatch(/flex:\s*1 1 0/);
      expect(
        body('.dock-tile > .right-utility-dock__tool:not([data-dock-inset="true"]) > *'),
      ).toMatch(/min-height:\s*0[\s\S]*flex:\s*1 1 0/);
    });

    it("stands the narrow dock sheet at a definite height, so the tool fills it and scrolls inside", () => {
      const sheet = body(".octant-dialog__popup:has(> .right-utility-dock__surface)");
      expect(sheet).toMatch(
        /height:\s*min\(var\(--octant-dialog-height, 640px\), calc\(100vh - 48px\)\)/,
      );
    });

    it("leaves the divider empty at rest, since the tile beside it draws the line, and never keeps an accent line after a click", () => {
      const rule = (selector: string) => body(selector);
      expect(rule(".dock-tiles__divider::before")).toMatch(/background:\s*transparent/);
      const held = body(".dock-tiles__divider:hover::before,\n.dock-tiles__divider:active::before");
      expect(held).toMatch(/--octant-border-strong/);
      const dividerRules = dock.slice(
        dock.indexOf(".dock-tiles__divider {"),
        dock.indexOf(".dock-tiles__resize-shield"),
      );
      // Keyboard focus is the app's own outline, not a line of this rule's.
      expect(dividerRules).not.toMatch(/focus-visible/);
      // From 681px up the grabbed line takes the meta ink and lies on the tile's
      // own line (the hit area is 8px, so the line sits 4px in).
      const wide = dock.slice(dock.indexOf("@media (min-width: 681px) {\n  .dock-tiles__divider"));
      expect(wide).toMatch(/\[data-orientation="vertical"\]::before \{\s*left: 4px/);
      expect(wide).toMatch(/\[data-orientation="horizontal"\]::before \{\s*top: 4px/);
      expect(wide).toMatch(/:active::before \{\s*background: var\(--oct-meta\)/);
    });

    it("gives every pane bar the stage's header height and no tint of its own, alone or tiled", () => {
      expect(body(".dock-tile__bar")).toMatch(/height:\s*var\(--oct-pane-header-h\)/);
      expect(body(".dock-tile__bar")).toMatch(/background:\s*transparent/);
      expect(dock).not.toContain("dock-tile__row");
      expect(dock).not.toContain("dock-tile__caption");
    });

    it("draws a pane square and flat on the pane fill at every width, with no gap to a neighbour", () => {
      const tile = body(".dock-tile");
      expect(tile).toMatch(/border-radius:\s*0/);
      expect(tile).toMatch(/background:\s*var\(--octant-pane-fill\)/);
      expect(tile).not.toMatch(/box-shadow|--oct-radius/);
      expect(tile).not.toMatch(/rgb\(|#[0-9a-f]{3,6}/i);
      const rim = body(".dock-tile::after");
      expect(rim).toMatch(/border-radius:\s*0/);
      expect(rim).not.toMatch(/box-shadow/);
      expect(body(".dock-tile > .right-utility-dock__tool")).not.toMatch(/background/);
      // No rule narrows the window to give a pane back a corner, a rim or a gap.
      expect(dock).not.toContain("--octant-tile-inset");
      expect(dock).not.toMatch(/panel-seat|panel-rim|octant-panel-fill/);
    });

    it("draws the one line on a tile's top and left from 681px up, where the window is a grid of panes", () => {
      const wide = dock.slice(dock.indexOf("@media (min-width: 681px) {\n  .dock-tile::after"));
      const line = wide.slice(wide.indexOf(".dock-tile::after {"), wide.indexOf("}"));
      expect(line).toMatch(/border-top:\s*1px solid var\(--octant-pane-line\)/);
      expect(line).toMatch(/border-left:\s*1px solid var\(--octant-pane-line\)/);
      expect(line).not.toMatch(/border-(right|bottom)/);
      // A tile right under the panel's bar leaves that line to the bar.
      const media = wide.slice(0, wide.indexOf("\n}\n"));
      expect(media).toMatch(/\.dock-tile\[data-top="true"\]::after \{\s*border-top: 0;\s*\}/);
    });
  });

  describe("the layer a notice sits on", () => {
    // A notice that said the app had stopped unexpectedly landed on an open
    // menu in the right dock's header and took the clicks meant for its
    // items. jsdom does not stack, so this pins the numbers that decide it;
    // the order was measured in a browser with `elementFromPoint`.
    const system = readFileSync(join(webRoot, "styles", "octant.css"), "utf8");
    const dock = readFileSync(join(webRoot, "styles", "dock.css"), "utf8");
    const base = readFileSync(join(webRoot, "styles.css"), "utf8");
    const layer = (name: string) =>
      Number(new RegExp(`--oct-z-${name}:\\s*(\\d+);`).exec(system)?.[1]);
    const ruleBody = (css: string, selector: string) =>
      new RegExp(
        `(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`,
        "m",
      ).exec(css)?.[1] ?? "";

    it("stands a notice above dialogs and sheets and below everything a person aims at", () => {
      // Under a dialog's backdrop a notice could be neither read nor dismissed;
      // under a menu's items it took their clicks.
      expect(layer("toast")).toBeGreaterThan(layer("overlay"));
      expect(layer("floating")).toBeGreaterThan(layer("overlay"));
      expect(layer("toast")).toBeGreaterThan(layer("floating"));
      expect(layer("toast")).toBeLessThan(layer("popup"));
    });

    it("keeps every popup recipe on the popup layer and never on a number of its own", () => {
      for (const recipe of ["dropdown-menu", "context-menu", "popover", "select", "combobox"]) {
        const source = readFileSync(join(webRoot, "ui", "shadcn", `${recipe}.tsx`), "utf8");
        expect(source).toContain('"z-[var(--oct-z-popup)] ');
        expect(source).not.toMatch(/\bz-\d+\b/);
      }
      for (const file of ["OctantPopover.tsx", "OctantSelect.tsx"]) {
        const source = readFileSync(join(webRoot, "ui", "base", file), "utf8");
        expect(source).toContain("z-[var(--oct-z-popup)]");
        expect(source).not.toMatch(/\bz-\d+\b/);
      }
      expect(ruleBody(base, ".octant-menu__positioner")).toContain("z-index: var(--oct-z-popup);");
    });

    it("draws dialogs and sheets on the floating layer", () => {
      for (const part of [
        ".octant-dialog__backdrop",
        ".octant-dialog__viewport",
        ".octant-sheet__backdrop",
        ".octant-sheet__viewport",
      ]) {
        expect(ruleBody(dock, part)).toContain("z-index: var(--oct-z-floating);");
      }
    });

    it("puts a tooltip and a hover card on the popup layer", () => {
      for (const part of [".octant-tooltip__positioner", ".octant-preview-card__positioner"]) {
        expect(ruleBody(system, part)).toContain("z-index: var(--oct-z-popup);");
      }
    });

    it("centres the window's one notice stack under the window row, on the window rather than a pane", () => {
      const stack = ruleBody(system, ".toast-stack");
      expect(stack).toContain("top: calc(var(--oct-titlebar-h) + var(--oct-space-3));");
      expect(stack).toContain("left: 50%;");
      expect(stack).toContain("translate: -50% 0;");
      expect(stack).not.toMatch(/\bright:/);
      expect(stack).toContain("max-height:");
      expect(stack).toContain("overflow-y: auto;");
      expect(stack).toContain("var(--oct-rail-w)");
      expect(ruleBody(system, "[data-octant-window-ask]")).toContain(
        "z-index: var(--oct-z-popup);",
      );
    });

    it("draws the passing quit hint at the window's centre, taking no press", () => {
      const hint = ruleBody(system, ".quit-hint");
      expect(hint).toContain("inset: 0;");
      expect(hint).toContain("place-items: center;");
      expect(hint).toContain("pointer-events: none;");
    });

    it("stacks every notice on the toast layer and lets only a notice take a press", () => {
      expect(ruleBody(system, ".toast-stack")).toContain("z-index: var(--oct-z-toast);");
      expect(ruleBody(system, ".toast-stack")).toContain("pointer-events: none;");
      expect(ruleBody(system, ".toast")).toContain("pointer-events: auto;");
      // The Computer use panel is a card inside that stack, not a fixed layer of its own.
      expect(ruleBody(base, ".computer-use-activity")).not.toMatch(/position: fixed/);
      expect(ruleBody(base, ".computer-use-activity")).toContain("pointer-events: auto;");
    });
  });

  it("places a draft's Environment button against its pane, so a start screen's ground does not move it a row lower", () => {
    // The stage lifts every child with `position: relative` and starts under
    // the stage's top row. Placed against it, the button stood at y 42 on a
    // ground and at y 10 without one; placed against the pane it has one place.
    const read = (file: string) =>
      readFileSync(join(webRoot, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\s+/g, " ");
    expect(read("styles/surface.css")).toMatch(
      /\.welcome-stage > :not\(\.app-backdrop\) \{[^}]*position: relative/,
    );
    expect(read("shell/DraftEnvironment.tsx")).toContain('closest(".workspace-pane")');
    const css = read("shell/draftEnvironment.css");
    expect(css).not.toContain(".welcome-stage");
    expect(css).toMatch(
      /\.draft-environment__button\[data-inline="true"\] \{[^}]*position: absolute;[^}]*top: var\(--oct-space-2\);[^}]*right: var\(--oct-space-2\);/,
    );
    // On the stage, in the clear top row of a pane with no header: the line
    // and edge a header's last control takes.
    expect(css).toMatch(
      /\.shell-frame \.workspace-pane:not\(:has\(> \.workspace-pane__header\)\) > \.draft-environment__button\[data-inline="true"\] \{ top: calc\(\(var\(--oct-pane-header-h\) - var\(--oct-rail-button-h\)\) \/ 2\); \}/,
    );
  });
});

describe("shared recipes against the global stylesheets", () => {
  /** Drops every `@layer` block, so what is left is the unlayered cascade. */
  function withoutLayers(css: string): string {
    let rest = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (;;) {
      const start = rest.search(/@layer\s+[\w-]+\s*\{/);
      if (start < 0) return rest;
      let depth = 0;
      let end = rest.indexOf("{", start);
      for (; end < rest.length; end += 1) {
        if (rest[end] === "{") depth += 1;
        if (rest[end] === "}") depth -= 1;
        if (depth === 0) break;
      }
      rest = rest.slice(0, start) + rest.slice(end + 1);
    }
  }

  it("keeps a selected content tab's own button unfilled, since the tab wrapper carries the selected look", () => {
    // The tab recipe now fills a selected tab (data-active). A content tab is a
    // wrapper holding the select button and a close button, so its button opts
    // out of that fill and ink or the selected tab would be filled twice.
    const source = readFileSync(join(webRoot, "shell/SplitWorkspace.tsx"), "utf8");
    const selects = source.match(/className="content-tab__select[^"]*"/g) ?? [];
    expect(selects).toHaveLength(2);
    for (const select of selects) {
      expect(select).toContain("data-active:bg-transparent");
      expect(select).toContain("data-active:text-inherit");
    }
  });

  it("lets a recipe's own type role size its heading, because no bare heading rule is unlayered", () => {
    // An unlayered `h2 { font-size }` beats every Tailwind utility, so a card's
    // title (text-base) was drawn at 44px. Bare heading defaults live in the base layer.
    const strays: string[] = [];
    for (const path of cssFiles(webRoot)) {
      const css = withoutLayers(readFileSync(path, "utf8"));
      for (const match of css.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
        const selectors = (match[1] ?? "").split(/,(?![^(]*\))/).map((part) => part.trim());
        if (selectors.some((part) => /^h[1-6]$/.test(part)))
          strays.push(`${relative(webRoot, path)}: ${selectors.join(", ")}`);
      }
    }
    expect(strays).toEqual([]);
    const card = readFileSync(join(webRoot, "ui/shadcn/card.tsx"), "utf8");
    expect(card).toMatch(/<h2[^>]*className=\{cn\("m-0 text-base /);
  });

  it("marks a combobox's frame with a stronger border under pointer focus, in the field's own rule", () => {
    // The ring the frame once drew was its only pointer mark, since the global
    // rule strips the outline there. A field and the combobox share one rule.
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(system).toMatch(
      /\[data-slot="input"\]:focus-visible,\s*html:not\(\[data-octant-input="keyboard"\]\) \[data-slot="textarea"\]:focus-visible,\s*html:not\(\[data-octant-input="keyboard"\]\) \[data-slot="combobox-input-group"\]:focus-within\s*\{\s*border-color: color-mix\(in srgb, var\(--octant-text-strong\) 30%, transparent\);/,
    );
  });

  it("gives every alert that announces as an alert a tone", () => {
    // Without a tone the mark is neutral ink, so a failure would not read as one.
    const toneless: string[] = [];
    for (const path of sourceFiles(webRoot, ".tsx")) {
      if (/\.test\.tsx$|[\\/](?:gallery|ui)[\\/]/.test(path)) continue;
      const source = readFileSync(path, "utf8");
      for (const match of source.matchAll(/<OctantAlert\b[^>]*?role="alert"[^>]*>/g))
        if (!match[0].includes("tone=")) toneless.push(relative(webRoot, path));
    }
    expect(toneless).toEqual([]);
  });

  it("draws the one focus edge on every shared recipe, with no ring, halo or second outline", () => {
    const strays: string[] = [];
    for (const path of sourceFiles(join(webRoot, "ui"), ".tsx")) {
      if (path.endsWith(".test.tsx")) continue;
      const source = readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      for (const match of source.matchAll(
        /(?:focus|focus-visible|focus-within|has-focus-visible):(?:ring|outline|shadow|border)[\w\-/[\]]*/g,
      ))
        strays.push(`${relative(webRoot, path)}: ${match[0]}`);
    }
    expect(strays).toEqual([]);
    // A picture's tile has no box to inset into; it takes the same edge, from
    // the keyboard only, outside the picture.
    const zen = readFileSync(join(webRoot, "styles/zen.css"), "utf8");
    expect(zen).toMatch(
      /\.zen-appearance__upload:has\(:focus-visible\) \.zen-appearance__thumb \{\s*outline: 2px solid var\(--oct-focus-edge\);/,
    );
    expect(zen).not.toMatch(/\.zen-appearance__upload:focus-within/);
  });
  it("never dismisses a dialog or sheet with a ghost button: the way out is outlined", () => {
    // About a dozen dialogs drew Cancel or Close as a ghost beside a filled
    // primary, so the way out read as plain text next to the one action.
    const dismissWords =
      /^(?:Cancel|Close|Hide|Not now|Keep it in the library|\{[^}]*(?:"Cancel"|"Close"|"Hide")[^}]*\})$/;
    const offenders: Array<string> = [];
    for (const file of sourceFiles(webRoot, ".tsx")) {
      if (file.endsWith(".test.tsx")) continue;
      const source = readFileSync(file, "utf8");
      if (!/<(?:OctantDialog|OctantSheet|OctantConfirmDialog)\b/.test(source)) continue;
      for (const button of source.matchAll(/<OctantButton\b([^>]*?)>([\s\S]*?)<\/OctantButton>/g)) {
        const words = (button[2] ?? "").replace(/\s+/g, " ").trim();
        if (/variant="ghost"/.test(button[1] ?? "") && dismissWords.test(words)) {
          offenders.push(`${relative(webRoot, file)}: ${words}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("draws flat until the person chooses a depth, and gives the choice to cards, floats and the open thread alone", () => {
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8").replace(/\s+/g, " ");
    // With no theme applied yet the root carries no depth, and that is flat.
    expect(runtime).toContain(
      ':root:not([data-octant-depth]), [data-octant-depth="flat"] { --octant-depth-sheen: none; --octant-depth-shadow: none; }',
    );
    expect(runtime).toMatch(/\[data-octant-depth="raised"\] \{ --octant-depth-rim:/);
    // A rule that wears the depth is a card's, a float's or the open thread's.
    // The window's frame, its panes and its controls are flat at every depth.
    const wearers = cssFiles(webRoot).flatMap((path) =>
      [
        ...readFileSync(path, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .matchAll(/([^{}]+)\{([^{}]*)\}/g),
      ]
        .filter((rule) => /var\(--octant-depth-(?:sheen|shadow)/.test(rule[2] ?? ""))
        .map((rule) => `${relative(webRoot, path)} ${(rule[1] ?? "").split(",")[0]?.trim()}`),
    );
    expect(wearers.toSorted()).toEqual([
      "styles/board.css .code-board .board-card",
      "styles/board.css .code-board .board-card:hover",
      "styles/components.css .octant-card",
      "styles/components.css .octant-dialog__popup",
      'styles/shell.css .sidebar-navigation__thread[aria-current="page"]',
      'styles/sidebar-row-layout.css .sidebar-row-layout-preview__row[data-active="true"]',
    ]);
  });

  it("draws the debugger's stop square as large as the step arrows beside it", () => {
    const css = readFileSync(join(webRoot, "styles/debug.css"), "utf8");
    expect(css).toMatch(/\.run-debug__stop svg \{\s*transform:\s*scale\(1\.5\);\s*\}/);
  });

  it("puts a changed file's folder right after its name, and cuts the folder first", () => {
    const css = readFileSync(join(webRoot, "checkout/code-git-pane.css"), "utf8");
    const rule = (name: string) =>
      new RegExp(`\\n\\.code-git-pane__${name} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(rule("name")).toMatch(/flex:\s*none;/);
    // Growing, it held to the row's end and lined up with nothing.
    expect(rule("folder")).toMatch(/flex:\s*0 1 auto;/);
    expect(rule("folder")).toMatch(/min-width:\s*0;/);
  });

  it("draws a recording's length on the solid card surface", () => {
    // The chip lies on a picture of a page. The card token is a thin wash under
    // Glass, so a white page showed through and the length could not be read.
    const css = readFileSync(join(webRoot, "browser/browser-captures.css"), "utf8");
    const chip = /\n\.browser-capture__badge \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(chip).toMatch(/background:\s*var\(--octant-card-surface\);/);
    expect(chip).toMatch(/border:\s*1px solid var\(--octant-border\);/);
    expect(chip).toMatch(/color:\s*var\(--oct-fg\);/);
  });

  it("gives a capture's small picture the edge its larger one has", () => {
    // A page in the card's own colour otherwise has no edge at all.
    const css = readFileSync(join(webRoot, "browser/browser-captures.css"), "utf8");
    const rule = (name: string) => new RegExp(`\\n\\.${name} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    const edge = /border:\s*1px solid var\(--octant-border\);/;
    expect(rule("browser-capture-view__image")).toMatch(edge);
    expect(rule("browser-capture__thumb")).toMatch(edge);
    // The edge stands inside the 72 x 48 the row keeps for it.
    expect(rule("browser-capture__thumb")).toMatch(/box-sizing:\s*border-box;/);
  });

  it("never cuts the name of a part a new comment will be on", () => {
    const css = readFileSync(join(webRoot, "styles/canvas.css"), "utf8").replace(/\s+/g, " ");
    // The line wraps before a name gives way, and a name longer than the line
    // wraps too: two parts may differ only in their last words.
    expect(css).toContain(
      ".canvas-comments__targets > span[aria-hidden] + span > button, .canvas-comments__part { flex: 0 1 auto; max-width: 100%;",
    );
    const name =
      /\.canvas-comments__targets > span\[aria-hidden\] \+ span > button > span:first-child, \.canvas-comments__part > span \{([^}]*)\}/.exec(
        css,
      )?.[1];
    expect(name).toContain("white-space: normal;");
    expect(name).toContain("overflow-wrap: anywhere;");
    expect(css).not.toMatch(/\.canvas-comments__part > span \{[^}]*ellipsis/);
    // So does the list: the line in its place, what each comment is on, and its words.
    expect(css).toContain(
      ".canvas-comments__note, .canvas-comments__body, .canvas-comments__meta > span:first-child { overflow-wrap: anywhere; }",
    );
    expect(css).toContain(".canvas-comments__add-part { flex: none; }");
    expect(/\.canvas-comments__targets \{([^}]*)\}/.exec(css)?.[1]).toContain("flex-wrap: wrap;");
  });

  it("draws every in-page card with shared depth, edge and corner settings", () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const components = strip(readFileSync(join(webRoot, "styles/components.css"), "utf8"));
    const recipe = /(?:^|\n)\.octant-card \{([^}]*)\}/.exec(components)?.[1] ?? "";
    expect(recipe).toMatch(/background:\s*var\(--octant-card-surface\);/);
    expect(recipe).toMatch(/outline:\s*1px solid var\(--oct-hairline\);/);
    expect(recipe).toMatch(/outline-offset:\s*-1px;/);
    expect(recipe).toMatch(/border:\s*0;/);
    expect(recipe).toMatch(/border-radius:\s*var\(--oct-radius-lg\);/);
    expect(recipe).toContain("box-shadow: var(--octant-depth-shadow);");
    expect(recipe).toContain("background-image: var(--octant-depth-sheen);");
    expect(components).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.octant-card \{\s*outline-color:\s*var\(--octant-border-strong\);/,
    );
    // Each card wears the recipe in its markup ...
    for (const [file, mark] of [
      ["ui/base/OctantAlert.tsx", '"callout--row" : "octant-card"'],
      ["checkout/ProjectPullRequestPage.tsx", "code-pr-review__merge-confirmation octant-card"],
      [
        "checkout/ProjectPullRequestReviewPane.tsx",
        "code-pr-review__merge-confirmation octant-card",
      ],
      ["ui/shadcn/card.tsx", 'default: "octant-card"'],
    ] as const) {
      expect(readFileSync(join(webRoot, file), "utf8"), file).toContain(mark);
    }
    // ... and its own rule lays it out without repainting it.
    for (const [file, selector] of [
      ["styles/octant.css", ".callout"],
      ["checkout/project-pull-request-review.css", ".code-pr-review__merge-confirmation"],
    ] as const) {
      const css = strip(readFileSync(join(webRoot, file), "utf8"));
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rule = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1];
      expect(rule, `${file} ${selector}`).toBeDefined();
      expect(rule, `${file} ${selector}`).not.toMatch(
        /background|box-shadow|border-radius|outline|border(?:-left|-inline-start)?:/,
      );
    }
  });
});
