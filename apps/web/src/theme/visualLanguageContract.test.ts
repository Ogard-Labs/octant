import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { SEARCH_HIT } from "@octant/theme/editor-colors";
import { REQUEST_INKS } from "@octant/theme/side-panels";
import { describe, expect, it } from "vitest";
import {
  CONTEXT_CATEGORY_ORDER,
  PROVIDER_PART_ORDER,
  contextCategoryTone,
} from "../context/contextInspectorModel";

const webRoot = join(process.cwd(), "src");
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

describe("the visual language", () => {
  it("rounds every corner from a radius token", () => {
    // One role, one number: a corner is a token, square, a circle, or the 1–4px
    // of a mark. Rem literals rounded seven panels at seven sizes, and a rem
    // corner also shrinks with the interface font size while a token does not.
    const corner = /^(?:0|50%|inherit|[1-4]px|var\(--(?:oct-)?radius-[a-z0-9-]+\))$/;
    // A part inside a control or a container is that radius less the gap
    // between them, written as one calc().
    const derived = /(?:max\(\dpx,\s*)?calc\(var\(--oct-radius-[a-z]+\) - \d+px\)\)?/g;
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

  it("shows the keyboard's focus edge on a pane split, whose focusable part is invisible", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // A pane split's focusable element is an invisible range input; the
    // visible handle takes the one shared focus edge when it has the keyboard.
    expect(system).toMatch(
      /\n\.workspace-split__resize:has\(:focus-visible\) \{\s*outline: [2-9]px solid var\(--oct-focus-edge\);/,
    );
  });

  it("keeps the last row of a transcript and its keyboard targets above the composer", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // The scrollport runs under the prompt, so what the reader follows and what
    // the keyboard reaches must stop above it, and above the room a one-line box
    // takes when it opens.
    expect(system).toContain("margin-bottom: calc(-1 * var(--oct-composer-overlap));");
    for (const edge of ["padding-bottom", "scroll-padding-bottom"]) {
      for (const room of ["--oct-composer-overlap", "--oct-composer-rest-room"]) {
        expect(system).toMatch(
          new RegExp(`\\.transcript-scroll \\{[^}]*[^-]${edge}: [^;]*var\\(${room}, 0px\\)[^;]*;`),
        );
      }
    }
  });

  it("keeps the rail's foot on screen in a short window, since only the destinations scroll", () => {
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const rail = readFileSync(join(webRoot, "shell/SidebarRail.tsx"), "utf8");
    expect(shell).toMatch(/\.sidebar-rail__scroll \{[^}]*overflow-y: auto;/);
    expect(shell).toMatch(/\.sidebar-rail__column \{[^}]*overflow: hidden;/);
    expect(shell).toMatch(/\.sidebar-rail__foot \{[^}]*flex: none;/);
    expect(rail).toContain('className="sidebar-rail__scroll"');
    expect(rail).toContain('className="sidebar-rail__foot"');
  });

  it("takes the recipes' corners from the one radius scale", () => {
    const tailwind = readFileSync(join(webRoot, "styles/tailwind.css"), "utf8");
    const theme = readFileSync(join(webRoot, "styles/shadcn-theme.css"), "utf8");
    expect(theme).toMatch(/--radius:\s*var\(--oct-radius-[a-z]+\);/);
    for (const step of ["md", "lg", "xl"]) {
      expect(tailwind).toMatch(
        new RegExp(`--radius-${step}:\\s*var\\(--(?:radius|oct-radius-[a-z]+)\\);`),
      );
    }
    // The radius scale has one definition; the second, unread set is gone.
    const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
    expect(styles).not.toMatch(/--octant-radius-[a-z]+:/);
  });

  it("draws buttons and selects through the adapters, with no second recipe beside them", () => {
    const stylesheets = cssFiles(webRoot).filter((path) =>
      leftoverButtonPaint.test(readFileSync(path, "utf8")),
    );
    const components = ["tsx", "ts"]
      .flatMap((suffix) => sourceFiles(webRoot, `.${suffix}`))
      .filter((path) => !path.includes(".test."))
      .filter((path) => {
        const source = readFileSync(path, "utf8");
        return leftoverButtonClass.test(source) || source.includes("OctantNativeSelect");
      });

    expect([...stylesheets, ...components].map((path) => relative(webRoot, path))).toEqual([]);
  });

  it("lands every spacing utility on a spacing token", () => {
    // Tailwind's own step is a quarter rem and the root is the interface size,
    // so `px-2.5` drew 8.125px and `p-1` 3.25px. The theme sets the step in
    // pixels, and a utility may only name a step that is one of the spacing
    // tokens or the icon button's size. A width that follows the type (a menu's
    // minimum, a terminal's height) is written in rem instead.
    const theme = readFileSync(join(webRoot, "styles/tailwind.css"), "utf8");
    const pixels = Number(theme.match(/--spacing:\s*(\d+)px;/)?.[1]);
    expect(pixels).toBeGreaterThan(0);

    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const scale = new Set([
      0,
      ...[...system.matchAll(/--oct-(?:space-\d+|rail-button-h):\s*(\d+)px;/g)].map((match) =>
        Number(match[1]),
      ),
    ]);
    expect(scale.size).toBeGreaterThan(1);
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
        .filter((match) => !scale.has(Number(match[1]) * pixels))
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

  it("grows a shared recipe's control with the interface size, so its label is never cut", () => {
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

  it("asks for no outlined button: the ordinary one is a fill", () => {
    // A badge keeps its outline; it is a label and nothing to press.
    const asked = /variant(?:=|:\s*)(?:\{[^{}]*)?["']outline["']/g;
    const framed = sourceFiles(webRoot, ".tsx")
      .filter((path) => !path.includes(".test."))
      .flatMap((path) => {
        const source = readFileSync(path, "utf8");
        return [...source.matchAll(asked)]
          .map((match) =>
            source
              .slice(0, match.index)
              .match(/<[A-Z][\w.]*/g)
              ?.at(-1),
          )
          .filter((tag) => tag === undefined || !tag.endsWith("Badge"))
          .map((tag) => `${relative(webRoot, path)}: ${tag ?? "an outline variant"}`);
      });

    expect(framed).toEqual([]);
    expect(readFileSync(join(webRoot, "ui/shadcn/button.tsx"), "utf8")).not.toMatch(
      /^\s+outline:/m,
    );
  });

  it("outlines a chosen tab, page, row or choice in forced colours, where its fill is dropped", () => {
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    const chosen =
      /\n {2}html:root\s*:is\(([^{}]+?)\) \{\s*outline: 2px solid Highlight;([\s\S]*?)\n {2}\}/.exec(
        components,
      );
    const selectors = (chosen?.[1] ?? "").replace(/\s+/g, " ");
    for (const state of [
      '[aria-current]:not([aria-current="false"])',
      '[role="tab"][aria-selected="true"]',
      '[data-slot="toggle-group-item"][data-pressed]',
      '[data-slot="radio-group-item"][data-checked]',
      '[data-slot="listbox-option"][data-active="true"]',
      '.composer-model-picker__row[data-selected="true"]',
      ".oct-menu-option[data-highlighted]",
    ]) {
      expect(selectors, `${state} is outlined in forced colours`).toContain(state);
    }
    // The root's weight is what holds the line on a row that has the focus: the
    // rule that hides a pointer's focus edge outweighs an attribute alone. And
    // the keyboard on what is chosen is still told from the choice.
    expect(chosen?.[2]).toMatch(/&:focus-visible[^{]*\{\s*outline: 5px double Highlight;/);
    // The rule stands inside the forced-colours block and nowhere else.
    const before = components.slice(0, chosen?.index ?? 0);
    expect(before.lastIndexOf("@media (forced-colors: active)")).toBeGreaterThan(
      before.lastIndexOf("\n}\n"),
    );
    for (const [file, slot] of [
      ["ui/shadcn/toggle-group.tsx", "toggle-group-item"],
      ["ui/shadcn/radio-group.tsx", "radio-group-item"],
    ] as const) {
      expect(readFileSync(join(webRoot, file), "utf8")).toContain(`data-slot="${slot}"`);
    }
  });

  it("keeps an icon, a hit and a dialog's one edge readable in forced colours", () => {
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    // A drawing keeps the ink it names in this mode, so an icon takes its words'.
    expect(components).toMatch(
      /@media \(forced-colors: active\) \{[\s\S]*svg\[class\*="octant-icon-"\] \{\s*color: inherit !important;/,
    );
    expect(components).toMatch(/ {2}mark \{\s*background-color: Mark;\s*color: MarkText;/);
    // The clear border of a dialog's title and of its answers' bar is drawn here.
    expect(readFileSync(join(webRoot, "styles/dock.css"), "utf8")).toMatch(
      /@media \(forced-colors: active\) \{[^@]*\.octant-dialog__header \{\s*border-color: Canvas;[^@]*\.octant-dialog__actions \{\s*border-inline-color: Canvas;\s*border-block-end-color: Canvas;/,
    );
  });

  it("gives a finger 44px of every button without moving it, and of every row that touches the next", () => {
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    // In the base layer, or it would take the place of a button its feature put
    // somewhere with `absolute`.
    const finger =
      /@layer base \{\s*@media \(pointer: coarse\) \{([\s\S]*?)\n {2}\}\n\}/.exec(
        components,
      )?.[1] ?? "";
    for (const part of ["button.octant-control-line", "button.shell-icon-button", ".octant-switch"])
      expect(finger).toContain(part);
    expect(finger).toMatch(
      /::after \{\s*position: absolute;\s*inset: min\(0px, \(100% - var\(--oct-touch-min\)\) \/ 2\) var\(--touch-side, 0px\);/,
    );
    // A run of tabs that scrolls would cut the area at its own edge.
    expect(components).toMatch(/\.side-panel-bar__tabs\s*\) \{\s*height: var\(--oct-touch-min\);/);
    // Rows in a list touch, so one's clear area would lie over the next.
    expect(finger).toContain('[data-slot="listbox-option"]');
    expect(readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8")).toMatch(
      /@media \(pointer: coarse\) \{\s*:root \{\s*--oct-row-h: 44px;\s*--oct-menu-row-h: 44px;/,
    );
  });

  it("keeps every edge a surface needs when forced colours drop the shadows, and the strong line under increased contrast", () => {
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
    // Increased contrast: floats, cards, the lines between the window's panes,
    // the activity overlay and Zen's panes all take the strong border.
    expect(components).toMatch(
      /html\[data-octant-increased-contrast="true"\]\s*:is\(\s*\.octant-dialog__popup,[^{]*\[data-slot="dropdown-menu-content"\][^{]*\{\s*border: 1px solid var\(--octant-border-strong\);\s*\}/,
    );
    expect(components).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.octant-card:where\(:not\(\.callout\)\) \{\s*outline-color:\s*var\(--octant-border-strong\);/,
    );
    expect(readFileSync(join(webRoot, "styles/shell.css"), "utf8")).toMatch(
      /html\[data-octant-increased-contrast="true"\] \.shell\.shell-frame \{[^}]*--octant-pane-line:\s*var\(--octant-border-strong\)/,
    );
    expect(components).toMatch(
      /html:is\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\)\s*:is\(\.thread-activity-pip__card, \.thread-activity-pip__collapsed-controls\) \{\s*outline-color: var\(--octant-border-strong\);/,
    );
    expect(components).toMatch(
      /html\[data-octant-increased-contrast="true"\]\s*:is\([^{]*\.octant-glass,[^{]*\{\s*border: 1px solid var\(--octant-border-strong\);\s*\}/,
    );
  });

  it("marks Full access in the danger ink, so a risky state never looks like a safe one", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(system).toMatch(
      /\.checkout-composer-choice__trigger\[data-mode="full-access"\] \{[^}]*color: var\(--oct-danger-/,
    );
  });

  it("lines a question's answers up with the question on the card in a thread", () => {
    const cards = readFileSync(join(webRoot, "styles/ask-cards.css"), "utf8");
    const stack = readFileSync(join(webRoot, "transcript/pending-requests.css"), "utf8");
    // A thread's card has no padded body round its list, so the list sets itself
    // in there. The card's own rule is lighter, or it would win and leave the
    // answers against the card's edge.
    expect(stack).toMatch(
      /\.ask-stack \.questionnaire \.questionnaire__body \{[^}]*calc\(var\(--oct-ask-indent\) - var\(--oct-space-2\)\);/,
    );
    expect(cards).toMatch(
      /\n\.questionnaire__body:where\(:not\(\.canvas-choice \*\)\) \{[^}]*margin-inline-start: calc\(-1 \* var\(--oct-space-2\)\);/,
    );
    expect(cards).not.toMatch(/\.questionnaire[^{,]* \.questionnaire__body[^{]*\{[^}]*margin/);
  });

  it("draws each request in the message box's own glass, edge and shadow, joined to it, with one mark and its answers on a bar", () => {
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
    // Every kind of request is one card, and the card is the message box's
    // material: one rule paints both, so neither can drift from the other.
    const together =
      system
        .replace(/\/\*[^]*?\*\//g, "")
        .match(
          /\n\.thread-composer__surface,\n(?:[^{}]*,\n)?\.ask-card:not\(\.canvas-choice \*\),\n[^{}]*\{([^}]*)\}/g,
        )
        ?.at(-1) ?? "";
    for (const declaration of [
      "border-radius: var(--oct-radius-xl);",
      "box-shadow: var(--octant-shadow-card-float);",
      "outline: 1px solid var(--octant-glass-edge);",
      "outline-offset: -1px;",
    ]) {
      expect(together, `the box and the card: ${declaration}`).toContain(declaration);
    }
    const panel = components.match(/\n\.ask-card:not\(\.canvas-choice \*\) \{([^}]*)\}/)?.[1] ?? "";
    expect(panel).toMatch(/animation:\s*composer-notice-in var\(--oct-motion-base\)/);
    expect(panel).not.toMatch(/background|border|outline|box-shadow|backdrop-filter/);
    expect(block(cards, ".ask-card[hidden]")).toContain("display: none");
    // No rail, no tint and no colour per kind: every kind is one card.
    expect(cards).not.toContain(".ask-card:not(.canvas-choice *)::before");
    expect(cards).not.toContain("--ask-card-");
    expect(cards).not.toMatch(/\.ask-card[^{]*\[data-ask-kind/);
    // The question stands on the head's own line beside the mark, with the
    // card's place at the trailing edge, and what explains it runs under both.
    const head = block(cards, ".ask-card__head");
    expect(head).toContain("grid-template-columns: auto minmax(0, 1fr) auto auto;");
    expect(head).not.toContain("border-bottom");
    expect(head).not.toMatch(/color:|background/);
    expect(block(cards, ".ask-card__title")).toContain("grid-area: 1 / 2;");
    expect(block(cards, ".ask-card__head > .ask-card__place")).toContain("grid-column: 4;");
    expect(cards).toMatch(/\.ask-card__reason,\s*\.ask-card__meta \{\s*grid-column: 2 \/ -1;\s*\}/);
    // The mark is the one colour, the ember of everything that waits for the
    // person. It has no fill or badge round it.
    expect(block(cards, ".ask-card__glyph")).toContain("color: var(--oct-held-mark)");
    expect(cards.match(/--oct-held-mark/g)).toHaveLength(1);
    expect(cards).not.toMatch(/\.ask-card__(?:badge|glyph)[^{]*\{[^}]*background/);
    expect(cards).not.toMatch(/--oct-warn|--octant-warning/);
    // Who asks is one line in the head, in its quiet ink, never above the card.
    expect(block(cards, ".ask-card__meta")).toContain("color: var(--oct-fg-2);");
    expect(block(cards, ".ask-card__meta")).not.toContain("background");
    expect(readFileSync(join(webRoot, "agents/ChildRunRequests.tsx"), "utf8")).not.toContain(
      '<p className="oct-meta">{connection}</p>',
    );
    // The question in the strong ink stacked cleanly above why it is asked.
    expect(block(cards, ".ask-card__title")).toContain("color: var(--oct-fg-strong)");
    expect(block(cards, ".ask-card__reason")).toContain("color: var(--oct-fg-2)");
    // The foot itself is part of the one surface. The answers in it are the
    // card's one bar, edge to edge, which its shade parts from the rest.
    expect(block(cards, ".ask-card__foot")).not.toMatch(/border-top|background/);
    const bar = block(cards, ".ask-card__answers");
    expect(bar).toContain("border-top: 1px solid var(--octant-panel-foot-line);");
    expect(bar).toContain("background: var(--octant-panel-foot);");
    // Everything under the question stands on the question's own edge: the
    // body, the answers and the composer's note, the shown card's last row. The
    // tail is the card's surface too, with no rule and no band.
    expect(cards).toMatch(/:root \{[^}]*--oct-ask-indent: clamp\(/);
    for (const part of [".ask-card__body", ".ask-card__answers", ".ask-card__tail"]) {
      expect(block(cards, part), part).toMatch(/padding: [^;]* var\(--oct-ask-indent\);/);
    }
    const tail = block(cards, ".ask-card__tail");
    expect(tail).not.toMatch(/border|background/);
    // A slot whose section has nothing to say takes no room either: it left an
    // empty strip under the answers.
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
    // Over a composer the card is a row of one drawer: the margin takes back the
    // composer's own 24px and a pixel more, so the joint is one line.
    const over = block(
      stack,
      ".ask-stack.thread-pending-requests:has(+ .composer.thread-composer)",
    );
    expect(over).toContain("margin-bottom: calc(-1 * var(--oct-space-6) - 1px);");
    expect(over).toContain("padding-bottom: 0;");
    // Only the topmost row turns a corner.
    expect(system.replace(/\s+/g, " ")).toContain(
      ".ask-stack .ask-card:not(.canvas-choice *), .ask-stack > .ask-fold { border-radius: var(--oct-radius-drawer) var(--oct-radius-drawer) 0 0; }",
    );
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
    // The way out stands at the question's edge on every card, and the answers
    // that proceed at the trailing one, the last at least 72px wide.
    expect(bar).toMatch(/justify-content:\s*flex-end/);
    expect(cards).toMatch(
      /\.ask-card__answers > \[data-ask-answer="way-out"\]:first-child \{\s*margin-inline-end: auto;/,
    );
    expect(block(system, '.ask-card__answer[data-ask-answer="proceed"]')).toContain(
      "min-width: 72px",
    );
    // One primary answer: only the answer that proceeds wears the ember of what
    // waits. A further choice and the way out are the ordinary quiet button.
    expect(readFileSync(join(webRoot, "ui/base/AskAnswer.tsx"), "utf8")).toContain(
      'variant={tone === "proceed" ? "ask" : "secondary"}',
    );
    // An answer that cannot be given yet is the ordinary quiet held button,
    // never the ink fill faded (maintainer decision, 2026-12-18).
    expect(system).not.toMatch(/\.ask-stack \.octant-button-ink:disabled/);
    // Keep the one-call and denial controls paired on a narrow card.
    expect(cards).toMatch(
      /@container decision [^{]+\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/,
    );
    expect(cards).toMatch(/\[data-ask-answer="quiet"\]\s*\{\s*grid-column: 1 \/ -1/);
    // The call sits in a recessed terminal well with one hairline, mono,
    // wrapped, and three lines before Show all.
    const well = block(cards, ".approval-row__well");
    expect(well).toContain("background: var(--octant-well)");
    expect(well).toContain("outline: 1px solid var(--oct-hairline)");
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
    // A card takes the floats' own roles, so its lines are the float's.
    const flat = components.replace(/\s+/g, " ");
    expect(flat).toMatch(
      /\.floating-environment, \.ask-card:not\(\.canvas-choice \*\),[^{]*\{ \/\*[^*]*\*\/ --oct-surface: var\(--octant-float\);/,
    );
    // Increased contrast and forced colours give it a strong edge and clear
    // its shadow.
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

  it("changes the message box's edge while the caret is in it", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // The prompt draws no focus edge of its own, so its box says it for it.
    expect(system).toMatch(
      /\.thread-composer__surface:where\(:has\(\.composer-input:focus\)\) \{\s*outline-color: /,
    );
  });

  it("wraps the model picker's catalog filters instead of hiding the later ones behind a sideways scroll", () => {
    const css = readFileSync(join(webRoot, "providers/composer-model-picker.css"), "utf8");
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
    // Never the composer's own width (maintainer decisions, 2026-12-23 and
    // 2026-12-27): 12px in at each side, so the box stays the widest thing.
    expect(system.match(/--oct-foot-width:[^;]*;/g)).toEqual([
      "--oct-foot-width: calc(100% - var(--oct-space-6));",
    ]);
    // One expression in one place: the card and the pill take it, and no sheet
    // sets a second width or a width per window for a card at a thread's foot.
    expect(cards).toMatch(
      /\.ask-stack > :not\(\.thread-pill, \.visually-hidden, \.scenery\) \{\s*width: var\(--oct-foot-width\);\s*margin-inline: auto;\s*\}/,
    );
    expect(system).toMatch(/\.thread-pill \{[^}]*\n\s*width: var\(--oct-foot-width\);/);
    expect(system).toMatch(/\.composer-pills \{[^}]*\n\s*width: var\(--oct-foot-width\);/);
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
  });

  it("folds a request to the one pill in the card's place, which keeps the card and gives no answer", () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const cards = strip(readFileSync(join(webRoot, "styles/ask-cards.css"), "utf8"));
    const card = readFileSync(join(webRoot, "ui/base/OctantApprovalCard.tsx"), "utf8");
    // Hidden, never unmounted: what the person half wrote is still in it
    // (maintainer decision, 2026-12-23).
    expect(cards).toMatch(
      /\.ask-stack\[data-folded\] > :not\(\.thread-pill, \.visually-hidden, \.scenery\) \{\s*display: none;\s*\}/,
    );
    // The line stands on the message box as the card does, and 24px under the
    // transcript.
    expect(cards).toMatch(
      /\.ask-stack\.thread-pending-requests\[data-folded\]:has\(\+ \.composer\.thread-composer\) \{\s*padding-block-start: var\(--oct-space-6\);\s*\}/,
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

  it("says what a composer has to say in one bar of the drawer on the box, in the box's glass, with the tone only in its glyph", () => {
    const css = readFileSync(join(webRoot, "styles/octant.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const rule = (selector: string) =>
      new RegExp(`\\n${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(
        css,
      )?.[1] ?? "";
    // The message box's glass, 34px high and as wide as every row of the drawer.
    expect(css).toMatch(
      /\n\.thread-composer__surface,\n[^{}]*\.thread-pill:not\(\.work-pill\),\n[^{}]*\{[^}]*background-color: var\(--oct-composer-tint\);/,
    );
    const pill = rule(".thread-pill");
    for (const declaration of [
      "width: var(--oct-foot-width);",
      "height: 34px;",
      "margin-inline: auto;",
    ]) {
      expect(pill, declaration).toContain(declaration);
    }
    expect(pill).not.toMatch(/box-shadow|background|backdrop-filter|--composer-notice-tone/);
    // One line, cut at its end.
    const words = rule(".thread-pill__words");
    expect(words).toContain("white-space: nowrap;");
    expect(words).toContain("text-overflow: ellipsis;");
    // It takes back the frame's 4px gap and a pixel more, so the joint with the
    // box over which it stands in a thread, and with the line under the box on a
    // start screen, is one line. It takes no room when there is nothing to say.
    expect(rule(".composer-notices")).toContain(
      "margin-bottom: calc(-1 * var(--oct-space-1) - 1px);",
    );
    expect(rule(".composer-row[data-start] + .composer-notices")).toContain(
      "margin-block: calc(-1 * var(--oct-space-1) - 1px) 0;",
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
      /html\[data-octant-increased-contrast="true"\]\s*:is\([^{}]*\.thread-pill:not\(\.work-pill\)[^{}]*\) \{\s*outline-color: var\(--octant-border-strong\);/,
    );
    expect(css).toMatch(
      /@media \(forced-colors: active\) \{\s*:is\([^{}]*\.thread-pill:not\(\.work-pill\)[^{}]*\) \{\s*outline-color: CanvasText;/,
    );
    // A finger has 44px of each control round the line.
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.composer-notice > button \{[^}]*min-width: 40px;[^}]*\}\s*\.composer-notice > button::after \{[^}]*inset: -11px -2px;/,
    );
    // No card for a notice survives, over the box or in it.
    expect(css).not.toMatch(/\.callout\.composer-notice|\.thread-column > \.callout/);
    expect(css).not.toMatch(/\.thread-composer__feedback/);
    expect(css).not.toMatch(/\.composer-status\b/);
    // An alert is a line wherever it stands: no ground, no edge and no inset.
    const card = rule(".callout");
    expect(card).not.toMatch(/background|outline|border-radius|box-shadow/);
    expect(card).toMatch(/padding-block:\s*var\(--oct-space-1\)/);
    expect(card).not.toMatch(/padding(?:-inline)?:/);
    expect(card).toMatch(/flex-wrap:\s*wrap/);
    const icon = rule(".callout > svg");
    expect(icon).toMatch(/color:\s*var\(--callout-tone\)/);
    expect(icon).not.toMatch(/background|border-radius/);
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

  it("draws one keyboard focus edge that no surface suppresses or repaints", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const bridge = readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8");
    const withoutComments = system.replace(/\/\*[\s\S]*?\*\//g, "");

    // Assert the rule was found before asserting about it, so the negative
    // checks below cannot pass on an empty string.
    const rule = withoutComments.match(/(?:^|\n)\s*:focus-visible\s*\{[^}]+\}/)?.[0] ?? "";
    expect(rule).not.toBe("");

    // A focus fill alone was the hover fill, so keyboard focus could not be
    // told from the pointer. One inset edge, declared once, is the indicator.
    // It stands inside the box, where a clipping container cannot cut it.
    expect(rule).toMatch(/outline:\s*[2-9]px solid var\(--oct-focus-edge\)/);
    expect(rule).toMatch(/outline-offset:\s*-\d/);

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
      expect(buttonRecipe).toMatch(new RegExp(`${variant}:\\s*"octant-button-ink `));
    }

    // A feature stylesheet may move the edge (an inline link, a drawn mark)
    // but may not suppress it, colour it, or draw a second ring of its own.
    for (const file of cssFiles(webRoot)) {
      if (file.endsWith(join("styles", "octant.css"))) continue;
      // A line that steps aside for the focus edge says so, and is not one.
      const source = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replaceAll(":not(:focus-visible)", "");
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
      ".octant-number-field__input",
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
      // for the card itself. A notice on a Settings page is a line of the list.
      ".turn-user .bubble",
      ".settings-view .callout.octant-card",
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

  it("paints a message and the message box once for Chat, Work and Code", () => {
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

    // No mode keeps a message, a status line or a control size of its own.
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
      expect(source).toMatch(/\bnotices=\{/);
    }
  });

  it("moves running text with the Transcript width the person chose", () => {
    const chat = readFileSync(join(webRoot, "styles/conversation.css"), "utf8");
    const octant = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(chat).toMatch(
      /\.thread-rich-text > :is\([^)]*\) \{\s*max-width: var\(--oct-thread-prose\);\s*\}/,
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

  it("keeps a switch's knob solid on glass, so off and on can be told apart", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const bridge = readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8");
    const thumb =
      system.match(
        /\.octant-switch\[data-slot="switch"\]\s*>\s*\[data-slot="switch-thumb"\]\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(thumb).toMatch(/background:\s*var\(--/);
    expect(bridge).not.toMatch(/\[data-slot="switch-thumb"\]\s*\{[^}]*transparent/);
  });

  it("never draws a saved but unavailable choice as an active switch", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const disabled =
      system.match(
        /\.octant-switch\[data-slot="switch"\]\[data-checked\]\[data-disabled\]\s*\{[^}]+\}/,
      )?.[0] ?? "";
    expect(disabled).toMatch(/--oct-accent: (?![^;]*accent)[^;]+;/);
  });

  it("keeps quiet controls and quiet words readable in the light theme", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const rule = (css: string, selector: string) =>
      css.match(new RegExp(`${selector}\\s*\\{[^}]+\\}`))?.[0] ?? "";

    // A wash's hue is named on the axes: the browser calls the hue of a
    // near-black ink powerless and drew every wash pink.
    const bridge = readFileSync(join(webRoot, "styles/octant-bridge.css"), "utf8");
    const light = rule(bridge, 'html\\[data-octant-theme-mode="light"\\]');
    expect(light).toMatch(/--oct-wash-ink:/);
    expect(light).not.toMatch(/--oct-wash-ink:\s*(?:oklch|lch|hsl)\(/);
    // Dimming a muted role with opacity fell under 4.5:1 on the page.
    for (const selector of ["\\.project-threads__more", "\\.folder-composer-adapter__hint"]) {
      expect(rule(shell, selector)).not.toBe("");
      expect(rule(shell, selector)).not.toMatch(/opacity/);
    }
    // An unchecked checkbox is an empty box, so its edge takes the divider that
    // is strong enough to be found; the softer borders fell under 3:1. An off
    // switch is found by its knob, in the meta ink, and its track stays quiet.
    expect(rule(system, '\\.octant-switch\\[data-slot="switch"\\]')).toMatch(
      /--oct-switch-knob:\s*var\(--oct-meta\)/,
    );
    expect(readFileSync(join(webRoot, "ui/shadcn/checkbox.tsx"), "utf8")).toContain(
      "border-(--octant-divider-strong)",
    );
    // A locked model is information, not a control that is off, so it is not dimmed.
    expect(system).toMatch(
      /\.composer-model-picker__trigger--locked:disabled\s*\{\s*opacity:\s*1;/,
    );
  });

  it("dims a disabled control by one shared opacity that keeps its label readable", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    // 0.75 keeps the muted ink at 3:1 or more on the light page and the dark card.
    expect(Number(/--oct-disabled-opacity:\s*([\d.]+);/.exec(system)?.[1])).toBeGreaterThanOrEqual(
      0.75,
    );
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

  it("says where the thread will run on every start screen", () => {
    for (const path of [
      "folderless/FolderlessWelcome.tsx",
      "folder/composer/FolderComposerAdapter.tsx",
      "checkout/composer/CheckoutComposerAdapter.tsx",
      "shell/DraftThreadWorkspace.tsx",
    ]) {
      expect(readFileSync(join(webRoot, path), "utf8"), path).toContain("startContext={");
    }
  });

  it("marks the selected tab by the attribute the tab primitive writes", () => {
    // Base UI writes `data-active` on the selected tab, never `data-selected`:
    // styled by the other name, no tab ever looked selected.
    const tabs = readFileSync(join(webRoot, "ui/shadcn/tabs.tsx"), "utf8");
    expect(tabs).toContain("data-active:");
    expect(tabs).not.toContain("data-selected");
  });

  it("gives the shared icon buttons and the composer's controls a target of at least 24px", () => {
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    const threads = readFileSync(join(webRoot, "styles/project-threads.css"), "utf8");
    for (const token of ["rail-button-h", "composer-cell", "composer-send"]) {
      const size = Number(new RegExp(`--oct-${token}:\\s*(\\d+)px;`).exec(system)?.[1]);
      expect(size, token).toBeGreaterThanOrEqual(24);
    }
    const rowAction = /\.project-row__action--icon\s*\{[^}]*?[^-]height:\s*(\d+)px;/.exec(threads);
    expect(Number(rowAction?.[1])).toBeGreaterThanOrEqual(24);
  });

  it("names each group of Settings pages to a screen reader", () => {
    expect(readFileSync(join(webRoot, "shell/SettingsNavigation.tsx"), "utf8")).toMatch(
      /<ul aria-label=\{label\}/,
    );
  });

  it("grows a Settings field with the interface size, so its letters are never cut", () => {
    const settings = readFileSync(join(webRoot, "styles/settings.css"), "utf8");
    const runtime = readFileSync(join(webRoot, "styles.css"), "utf8");
    const components = readFileSync(join(webRoot, "styles/components.css"), "utf8");
    const heights = [...settings.matchAll(/--oct-settings-control-height:\s*([^;]+);/g)].map(
      (match) => match[1],
    );
    // The page's own, and the lower one of the long lists of limits and keys.
    expect(heights.length).toBeGreaterThan(0);
    for (const height of heights)
      expect(height).toMatch(/var\(--oct-field-height\)|var\(--oct-text-step\)/);
    expect(readFileSync(join(webRoot, "styles/octant.css"), "utf8")).toMatch(
      /--oct-field-height:[^;]*var\(--oct-text-step\)/,
    );
    // A dialog stands outside the page that names the height, so a field in it
    // falls back to the same growing one: at a fixed 28px the letters of the
    // largest size were taller than their field.
    for (const sheet of [settings, runtime, components]) {
      expect(sheet).not.toMatch(/var\(--oct-settings-control-height, *[0-9]/);
    }
  });

  describe("the context window", () => {
    const css = readFileSync(join(webRoot, "context/context.css"), "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      selector: (match[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
      body: match[2] ?? "",
    }));

    it("keeps every tone legible on the popover and every pair of neighbours clearly apart, in both themes", () => {
      // The hues cannot all be far apart in lightness while each holds its
      // contrast against the panel, so neighbours are separated by a perceptual
      // distance in OKLab.
      const styles = readFileSync(join(webRoot, "styles.css"), "utf8");
      const lightAt = styles.indexOf('html[data-octant-theme-mode="light"] {');
      const sheets = { dark: styles.slice(0, lightAt), light: styles.slice(lightAt) };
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
        shade: number,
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
        for (const { selector, body } of rules) {
          const tone = /\[data-tone="(\d+)"\]$/.exec(selector)?.[1];
          const hue = /--octant-palette-([a-z]+)/.exec(body)?.[1];
          if (tone === undefined || hue === undefined) continue;
          const base = rgb(grab(`--octant-palette-${hue}`));
          const mixed = /\)\s*(\d+)%,/.exec(body)?.[1];
          tones.set(
            Number(tone),
            mixed === undefined ? base : shaded(base, ink, Number(mixed) / 100),
          );
        }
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

    it("changes the context ring's ink on a warning, and again when the window is nearly full", () => {
      const ink = (selector: string) =>
        /--composer-context-meter-ink:\s*([^;]+);/.exec(
          rules.find(
            (rule) => rule.selector.includes(selector) && rule.body.includes("-meter-ink:"),
          )?.body ?? "",
        )?.[1];
      const rest = /\.composer-context-meter \{\s*--composer-context-meter-ink: ([^;]+);/.exec(
        css,
      )?.[1];
      const inks = [
        rest,
        ink('[data-limit-alert="warning"]'),
        ink('[data-fill="high"]'),
        ink('[data-limit-alert="exhausted"]'),
      ];
      expect(inks).not.toContain(undefined);
      expect(inks[2]).toBe(inks[3]);
      expect(new Set(inks).size).toBe(3);
    });
  });

  it("never lets the list's head lose its rows to a long list", () => {
    const shell = readFileSync(join(webRoot, "styles/shell.css"), "utf8");
    const rule = (selector: string) =>
      shell.match(new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

    expect(rule("\\.sidebar__head-scope-slot")).toMatch(/min-width:\s*0/);
    // The head sits in a scrolling column: a long thread list must not shrink
    // it under its row.
    expect(rule("\\.sidebar__head")).toMatch(/flex:\s*0 0 auto/);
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

    it("moves every overlay by one shared rule, which never traps what is fixed inside it", () => {
      const rest = bodyOf(/^:is\([^)]*\)$/);
      expect(rest?.body).toContain("var(--oct-motion-");
      // No overlay rests on a scale or a translate of its own: `scale: 1`
      // makes a popup the containing block of what is position-fixed in it.
      expect(rest?.body).not.toMatch(/(?:^|; )(?:scale|translate|transform):/);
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

    it("draws every menu and pick-list from the one shared row, at least 24px high", () => {
      expect(Number(/--oct-menu-row-h:\s*(\d+)px;/.exec(system)?.[1])).toBeGreaterThanOrEqual(24);
      expect(readFileSync(join(webRoot, "ui/shadcn/menu-row.ts"), "utf8")).toContain(
        "min-h-(--oct-menu-row-h)",
      );
      for (const recipe of ["dropdown-menu", "context-menu", "select", "combobox"]) {
        const source = readFileSync(join(webRoot, "ui/shadcn", `${recipe}.tsx`), "utf8");
        expect(source, recipe).toContain("menuRow");
      }

      // No call site gives a menu row its own padding, height, gap or type.
      const itemTag =
        /<(?:Octant[A-Za-z]*Menu[A-Za-z]*(?:Item|SubTrigger)|(?:Dropdown|Context)Menu[A-Za-z]*(?:Item|SubTrigger))\b(?:(?!\/?>)[\s\S])*?className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
      const ownLayout =
        /(?:^|\s)(?:p|px|py|pt|pb|pl|pr|gap|gap-x|gap-y|h|min-h|leading-\S+|text-(?:xs|sm|base|lg)|font-\S+)(?:-\S+)?(?=\s|$)/;
      const overrides = sourceFiles(webRoot, ".tsx")
        .filter((path) => !path.includes(".test.") && !path.includes("/ui/"))
        .flatMap((path) =>
          [...readFileSync(path, "utf8").matchAll(itemTag)]
            .filter((match) => ownLayout.test(match[1] ?? match[2] ?? ""))
            .map((match) => `${relative(webRoot, path)}: ${match[1] ?? match[2] ?? ""}`),
        );
      expect(overrides).toEqual([]);
    });

    it("marks a search hit in the one pair of colours the editor also uses", () => {
      const system = readFileSync(join(webRoot, "styles", "octant.css"), "utf8");
      expect(system).toMatch(new RegExp(`--oct-hit: light-dark\\(\\s*${SEARCH_HIT.match},`));
      expect(system).toMatch(
        new RegExp(`--oct-hit-current: light-dark\\(\\s*${SEARCH_HIT.current},`),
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

    it("draws a pull request and a link in the colours that the side panels' glass lifts", () => {
      const system = readFileSync(join(webRoot, "styles", "octant.css"), "utf8");
      for (const [role, light] of Object.entries(REQUEST_INKS.light)) {
        const dark = REQUEST_INKS.dark[role as keyof typeof REQUEST_INKS.dark];
        expect(system, role).toContain(`--oct-${role}: light-dark(${light}, ${dark});`);
      }
    });

    it("declares the scrollbar once and lets no stylesheet draw a second one", () => {
      // A second colour stood in octant.css and lost on source order alone.
      // The treatment is the two standard properties in styles.css; a feature
      // may hide a scrollbar in a named place and may never recolour or widen one.
      const hidden = [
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
        /:where\(\*\) \{\s*scrollbar-color: var\(--[a-z-]+\) [^;]+;\s*scrollbar-width: thin;\s*\}/,
      );
    });

    it("styles Settings' loading outline from a stylesheet that is there before Settings is", () => {
      // settings.css arrives in the same chunk as Settings. Styled from it,
      // the outline was a blank panel for exactly the moment it covers.
      const dock = readFileSync(join(webRoot, "styles", "dock.css"), "utf8");
      const settings = readFileSync(join(webRoot, "styles", "settings.css"), "utf8");
      const outline = readFileSync(join(webRoot, "shell", "SettingsLoading.tsx"), "utf8");
      expect(dock).toContain(".settings-loading {");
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
      expect(sheet).toMatch(/[\s;{]height:\s*(?!auto|fit-content|max-content|min-content)\S/);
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

    it("scrolls the window's notice stack instead of cutting it, and keeps a window's question on the popup layer", () => {
      const stack = ruleBody(system, ".toast-stack");
      expect(stack).toContain("max-height:");
      expect(stack).toContain("overflow-y: auto;");
      expect(ruleBody(system, "[data-octant-window-ask]")).toContain(
        "z-index: var(--oct-z-popup);",
      );
    });

    it("lets the passing quit hint take no press", () => {
      expect(ruleBody(system, ".quit-hint")).toContain("pointer-events: none;");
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
  });

  it("marks a focused field and a combobox's frame under the pointer, where no outline is drawn", () => {
    // The global rule strips the outline there, so the border is the only mark.
    // A field and the combobox share one rule.
    const system = readFileSync(join(webRoot, "styles/octant.css"), "utf8");
    expect(system).toMatch(
      /\[data-slot="input"\]:focus-visible,\s*html:not\(\[data-octant-input="keyboard"\]\) \[data-slot="textarea"\]:focus-visible,\s*html:not\(\[data-octant-input="keyboard"\]\) \[data-slot="combobox-input-group"\]:focus-within\s*\{\s*border-color: /,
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
      /\.zen-appearance__upload:has\(:focus-visible\) \.zen-appearance__thumb \{\s*outline: [2-9]px solid var\(--oct-focus-edge\);/,
    );
    expect(zen).not.toMatch(/\.zen-appearance__upload:focus-within/);
  });

  it("cuts a changed file's folder before its name", () => {
    const css = readFileSync(join(webRoot, "checkout/code-git-pane.css"), "utf8");
    const rule = (name: string) =>
      new RegExp(`\\n\\.code-git-pane__${name} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(rule("name")).toMatch(/flex:\s*none;/);
    expect(rule("folder")).toMatch(/flex:\s*\d 1 /);
    expect(rule("folder")).toMatch(/min-width:\s*0;/);
  });

  it("draws a recording's length on a solid surface, since it lies on a picture of a page", () => {
    // The card token is a thin wash under Glass, so a white page showed through
    // and the length could not be read.
    const css = readFileSync(join(webRoot, "browser/browser-captures.css"), "utf8");
    const chip = /\n\.browser-capture__badge \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(chip).toMatch(/background:\s*var\(--octant-card-surface\);/);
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

  it("paints every in-page card with the one recipe and never repaints it", () => {
    const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
    const components = strip(readFileSync(join(webRoot, "styles/components.css"), "utf8"));
    expect(components).toMatch(/(?:^|\n)\.octant-card:where\(:not\(\.callout\)\) \{/);
    // Each card wears the recipe in its markup ...
    for (const [file, mark] of [
      ["ui/base/OctantAlert.tsx", '"callout--row" : "octant-card"'],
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
