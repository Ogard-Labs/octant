import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WindowChrome } from "./WindowChrome";

it("holds no controls at the window's corner and lets every press through to the header", () => {
  const { container } = renderChrome();
  // The thread's own header ends with Environment and the panels' toggles, and
  // the tools open from the side panel's +.
  expect(container.querySelector("button")).toBeNull();
  expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  expect(cssRule(".shell-frame > .window-chrome")).toContain("pointer-events: none;");
  expect(container.querySelector("[data-octant-open-in-action]")).toBeNull();
  expect(container.querySelector("[data-octant-project-actions]")).toBeNull();
});

function renderChrome(overrides: Partial<React.ComponentProps<typeof WindowChrome>> = {}) {
  const props: React.ComponentProps<typeof WindowChrome> = {
    activeSurface: "Welcome to Code",
    material: "opaque",
    ...overrides,
  };
  return { ...render(<WindowChrome {...props} />), props };
}

const rootStyles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8")
  .replace('@import "./styles/shell.css";', "")
  .replace('@import "./styles/conversation.css";', "")
  .replace('@import "./styles/code.css";', "");
const shellStyles = readFileSync(resolve(process.cwd(), "src/styles/shell.css"), "utf8");
const surfaceStyles = readFileSync(resolve(process.cwd(), "src/styles/surface.css"), "utf8");
const dockStyles = readFileSync(resolve(process.cwd(), "src/styles/dock.css"), "utf8");
const environmentStyles = readFileSync(
  resolve(process.cwd(), "src/styles/environment.css"),
  "utf8",
);
const projectStyles = readFileSync(
  resolve(process.cwd(), "src/styles/project-threads.css"),
  "utf8",
);
const projectMemoryStyles = readFileSync(
  resolve(process.cwd(), "src/styles/project-memory.css"),
  "utf8",
);
const threadRowInfoCardStyles = readFileSync(
  resolve(process.cwd(), "src/styles/thread-row-info-card.css"),
  "utf8",
);
const modelPickerStyles = readFileSync(
  resolve(process.cwd(), "src/providers/composer-model-picker.css"),
  "utf8",
);
/*
 * Comments are stripped before matching. `cssRule` reads a rule's prelude as
 * "everything since the last brace", so a comment written above a rule became
 * part of the selector it was documenting and the rule stopped being found —
 * the assertion then silently moved on to the next rule sharing that selector,
 * usually one inside a media query.
 */
const styles = [
  rootStyles,
  shellStyles,
  dockStyles,
  environmentStyles,
  surfaceStyles,
  projectStyles,
  projectMemoryStyles,
  threadRowInfoCardStyles,
  modelPickerStyles,
]
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");

/*
 * A rule's selectors, split only at commas outside parentheses. Split at every
 * comma, a list inside `:is()` handed back its members as selectors of their
 * own, so a rule that merely named `.review-layer` among others stood in for
 * the layer's own rule.
 */
function selectorList(prelude: string | undefined): ReadonlyArray<string> {
  const selectors: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of prelude ?? "") {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      selectors.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  selectors.push(current);
  return selectors.map((candidate) => candidate.trim().replace(/\s+/g, " "));
}

function cssRule(selector: string, occurrence = 0): string {
  if (selector === ":root" && occurrence === 0) {
    const start = styles.indexOf(":root {");
    expect(start, "missing base CSS rule for :root").toBeGreaterThanOrEqual(0);
    const openingBrace = styles.indexOf("{", start);
    const closingBrace = styles.indexOf("}", openingBrace);
    return styles.slice(openingBrace + 1, closingBrace);
  }
  const matches = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].filter((match) =>
    selectorList(match[1]).includes(selector),
  );
  expect(matches, `missing CSS rule for ${selector}`).not.toHaveLength(0);
  return matches[occurrence]?.[2] ?? "";
}

/** Every rule the Increased contrast setting or system preference turns on. */
function increasedContrastRules(source = styles): string {
  const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) => match[1]?.includes('[data-octant-increased-contrast="true"]'))
    .map((match) => `${match[1]?.trim() ?? ""} {${match[2] ?? ""}}`);
  expect(rules, "missing increased contrast rules").not.toHaveLength(0);
  return rules.join("\n");
}

function atRuleBlock(atRule: string, source = styles): string {
  const start = source.indexOf(atRule);
  expect(start, `missing CSS at-rule ${atRule}`).toBeGreaterThanOrEqual(0);
  const openingBrace = source.indexOf("{", start);
  expect(openingBrace, `missing opening brace for ${atRule}`).toBeGreaterThan(start);

  let depth = 1;
  for (let index = openingBrace + 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openingBrace + 1, index);
  }

  throw new Error(`missing closing brace for ${atRule}`);
}

describe("WindowChrome", () => {
  it("draws a Failed row's word and mark in the danger ink, in the sidebar and in search results", () => {
    expect(cssRule('.sidebar-navigation__thread-state-word[data-activity="failed"]')).toContain(
      "var(--oct-danger-fg)",
    );
    expect(cssRule('.sidebar-navigation__thread-word[data-activity="failed"]')).toContain(
      "var(--oct-danger-fg)",
    );
    const searchStyles = readFileSync(
      resolve(process.cwd(), "src/styles/sidebar-search-results.css"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const failedSearchState = [...searchStyles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((match) =>
      selectorList(match[1]).includes('.sidebar-search-result__state[data-status="failed"]'),
    );
    expect(failedSearchState?.[2]).toContain("var(--oct-danger-fg)");
  });

  it("lifts a Failed word on the open row and under a press, where the danger ink alone fell under 4.5:1 in dark", () => {
    expect(
      cssRule(
        '.sidebar-navigation__thread:is(:active, [aria-current="page"]) .sidebar-navigation__thread-state-word[data-activity="failed"]',
      ),
    ).toContain("var(--octant-text-primary)");
    const searchStyles = readFileSync(
      resolve(process.cwd(), "src/styles/sidebar-search-results.css"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const openFailedSearchState = [...searchStyles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
      (match) =>
        selectorList(match[1]).includes(
          '.sidebar-search-result[data-open="true"] .sidebar-search-result__state[data-status="failed"]',
        ),
    );
    expect(openFailedSearchState?.[2]).toContain("var(--octant-text-primary)");
  });

  it("keeps the open row's fill and a press visible on a row picked into a selection", () => {
    // Equal specificity, so the later rule wins: the picked wash must come
    // before the pressed step and the open row's fill, or a picked open row
    // reads like any other picked row and a picked row gives no press.
    const ruleAt = (selector: string) =>
      [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].findIndex((match) =>
        selectorList(match[1]).includes(selector),
      );
    const picked = ruleAt('.sidebar-navigation__thread[data-selected="true"]');
    expect(picked).toBeGreaterThanOrEqual(0);
    expect(picked).toBeLessThan(ruleAt(".sidebar-navigation__thread:active"));
    expect(picked).toBeLessThan(ruleAt('.sidebar-navigation__thread[aria-current="page"]'));
  });

  it("keeps development authentication out of the working chrome", () => {
    render(<WindowChrome activeSurface="Chat" material="opaque" />);

    expect(screen.queryByText("Development authentication")).not.toBeInTheDocument();
  });
  it("uses neutral semantic roles for the shell palette", () => {
    const root = cssRule(":root");

    expect(root).toContain("--octant-focus-ring:");
    expect(root).toContain("--octant-workspace:");
    expect(root).toContain("--octant-chrome:");
    expect(root).toContain("--octant-sidebar-opaque:");
    expect(root).toContain("--octant-floating:");
    expect(root).toContain("--octant-control-hover:");
    expect(root).toContain("--octant-control-pressed:");
    expect(root).toContain("--octant-border:");
    expect(root).toContain("--octant-border-strong:");
    expect(root).toContain("--octant-text-primary:");
    expect(root).toContain("--octant-text-secondary:");
    expect(root).toContain("--octant-text-muted:");
    expect(root).toContain("--octant-text-primary-high-contrast:");
    expect(root).toContain("--octant-text-secondary-high-contrast:");
    expect(root).toContain("--octant-text-muted-high-contrast:");
    expect(root).toContain("--octant-success-text:");
    expect(root).toContain("--octant-warning-text:");
    expect(root).toContain("--octant-danger-text:");
    expect(root).toContain("--octant-addition-text:");
    expect(root).toContain("--octant-deletion-text:");
    // accent-text is a policed theme role (accent held to normal-text
    // contrast), unlike the retired derived-accent palette guarded below.
    expect(root).toContain("--octant-accent-text:");
    expect(root).not.toMatch(/#9a8cff|#d5ceff|154 140 255/i);
    expect(root).not.toMatch(/--octant-accent-(focus|border|surface)/);
  });

  it("keeps ordinary palette literals behind neutral semantic roles", () => {
    const declarationsOutsideRoot = shellStyles;

    expect(styles).not.toMatch(/#1a1a1f|#34343a|#414148|#16161a|#121216|#55525e/i);
    expect(declarationsOutsideRoot).not.toMatch(/#(?:[0-9a-f]{3}|[0-9a-f]{6})\b/i);
    expect(declarationsOutsideRoot).not.toMatch(/rgb\((?:255 255 255|7 7 9)\s*\//i);
  });

  it("uses only the approved native hierarchy weights", () => {
    const weights = [...styles.matchAll(/font-weight:\s*(\d+);/g)].map((match) => Number(match[1]));

    expect(weights.length).toBeGreaterThan(0);
    expect(weights.every((weight) => [400, 500, 600].includes(weight))).toBe(true);
  });

  it("normalizes rendered semantic headings and strong text below browser bold", () => {
    const stylesheet = document.createElement("style");
    // jsdom does not apply `@layer` rules, and the heading defaults sit in the
    // base layer; an unconditional `@media` block stands in for the layer so
    // the weights they declare are still read from the real stylesheet.
    stylesheet.textContent = styles.replace(/@layer base \{/g, "@media all {");
    document.head.append(stylesheet);

    const fixture = document.createElement("section");
    fixture.innerHTML = `
      <div class="workspace__message"><h1>Workspace</h1></div>
      <section class="provider-settings">
        <div class="provider-settings__intro"><h2>Providers</h2></div>
        <article class="provider-card"><header class="provider-card__header"><h3>Codex</h3></header></article>
        <div class="provider-card__discovery"><h4>Capabilities</h4></div>
      </section>
      <p class="project-overview__warning"><strong>Unavailable</strong></p>
    `;
    document.body.append(fixture);

    try {
      const weights = [...fixture.querySelectorAll("h1, h2, h3, h4, strong")].map(
        (element) => getComputedStyle(element).fontWeight,
      );

      // jsdom reports a custom property unresolved; `--oct-weight-medium` is 500,
      // so only the page title and content emphasis stay at 600.
      expect(weights).toEqual([
        "600",
        "var(--oct-weight-medium)",
        "var(--oct-weight-medium)",
        "var(--oct-weight-medium)",
        "600",
      ]);
    } finally {
      fixture.remove();
      stylesheet.remove();
    }
  });

  it("keeps compact native chrome geometry and neutral tool controls", () => {
    // Keep the stage's controls on the same centreline as the tool tabs.
    expect(cssRule(".shell-frame > .window-chrome")).toContain("height: var(--oct-pane-header-h);");
    expect(cssRule(".shell-frame > .window-chrome")).toContain(
      "top: var(--octant-stage-top, 0px);",
    );
    expect(cssRule(".shell-frame > .window-chrome")).not.toContain(
      "top: calc(var(--oct-space-2) + 4px);",
    );
    expect(cssRule(".shell-frame > .window-chrome")).toContain("z-index: 7;");
    expect(cssRule(".shell-frame > .window-chrome")).toContain("background: transparent;");
    expect(cssRule(".shell-frame > .window-chrome")).toContain("border-bottom: 0;");
    expect(cssRule(".window-chrome__button")).toContain("width: var(--oct-rail-button-h);");
    expect(cssRule(".window-chrome__button")).toContain("height: var(--oct-rail-button-h);");
    expect(cssRule(".window-chrome__button")).toContain("background: transparent;");
    // The hover fill is the design system's neutral soft ink (--oct-fg-soft),
    // the same feedback .shell-icon-button gives, still no accent.
    expect(cssRule(".window-chrome__button:hover")).toContain("background: var(--oct-fg-soft);");
    // "On" is the wash every selected thing wears, stronger than the pointed-at
    // one, so a toggle that is on is told from one that is off in light too.
    // A pressed toggle and an open menu trigger share the one rule, so the two
    // cannot drift into two looks, and a pointer over one that is on leaves it.
    // The tool row's pressed segment is lifted inside its tray instead (see the
    // alignment contract).
    const pressed =
      /\.window-chrome__button\[aria-expanded="true"\],\s*\.window-chrome__button\[aria-pressed="true"\],\s*\.window-chrome__button\[aria-expanded="true"\]:hover,\s*\.window-chrome__button\[aria-pressed="true"\]:hover \{([^}]*)\}/.exec(
        shellStyles,
      )?.[1];
    expect(pressed).toContain("background: var(--oct-wash-selected);");
    expect(pressed).not.toContain("box-shadow");
  });

  it("keeps the window chrome's toggles above every rail reader layer", () => {
    // Board, Inbox, pull requests, issues, and Archive render as absolutely
    // positioned overlays inside .primary-workspace-layer, which is positioned
    // but not a stacking context, so each layer's z-index is weighed against
    // the chrome's rather than against its own column. While a layer outranked
    // the chrome, the reader covered the dock and bottom-panel toggles and
    // swallowed their clicks on every reader route — the documented way back
    // out of a reader was reachable only from the keyboard.
    const railSource = readFileSync(
      resolve(process.cwd(), "src/shell/WorkspaceRailLayers.tsx"),
      "utf8",
    );
    const railClasses = [
      ...new Set(
        [...railSource.matchAll(/className="(rail-placeholder|[a-z-]+-layer)"/g)].map(
          (match) => match[1] ?? "",
        ),
      ),
    ];
    // A rail layer that stopped being discoverable here would make the rest of
    // this test pass by proving nothing.
    expect(railClasses).toEqual(
      expect.arrayContaining([
        "rail-placeholder",
        "inbox-layer",
        "code-board-layer",
        "archive-layer",
      ]),
    );

    const railStyles = ["inbox", "review", "artifacts", "automation", "agents-center"]
      .map((sheet) => readFileSync(resolve(process.cwd(), `src/styles/${sheet}.css`), "utf8"))
      .join("\n")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const layerStyles = `${styles}\n${railStyles}`;
    const stackingRank = (selector: string): number => {
      const rule = [...layerStyles.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].find((candidate) =>
        selectorList(candidate[1]).includes(selector),
      );
      expect(rule, `missing CSS rule for ${selector}`).toBeDefined();
      const zIndex = /z-index:\s*(-?\d+);/.exec(rule?.[2] ?? "");
      expect(zIndex, `${selector} declares no numeric z-index`).not.toBeNull();
      return Number(zIndex?.[1]);
    };

    const chrome = stackingRank(".shell-frame > .window-chrome");
    for (const railClass of railClasses) {
      expect(stackingRank(`.${railClass}`), `${railClass} outranks the window chrome`).toBeLessThan(
        chrome,
      );
    }
  });

  it("keeps shell separators visually quiet", () => {
    expect(cssRule(".workspace-split")).toContain("background: transparent;");
    expect(cssRule(".workspace-split__resize")).toContain("background: transparent;");
    expect(cssRule(".workspace-split__resize::before")).toContain(
      "background: var(--octant-border);",
    );
  });

  it("lays the handle between two panes over their edges, so both reach the line", () => {
    for (const [orientation, margin] of [
      ["horizontal", "margin-inline: -3px;"],
      ["vertical", "margin-block: -3px;"],
    ]) {
      expect(
        cssRule(
          `.workspace-split[data-orientation="${String(orientation)}"] > .workspace-split__resize`,
        ),
      ).toContain(margin);
    }
  });

  it("keeps ordinary navigation selection neutral", () => {
    // The mode switcher's active state moved to the design system sheet,
    // where .mode[aria-current="page"] uses the shadcn-projected neutral fill.
    const systemStyles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8");
    const activeMode = systemStyles.match(/\.mode\[aria-current="page"\]\s*{[^}]*}/)?.[0] ?? "";
    // The current mode wears the selection fill alone, flat; the hover state
    // is the softer ink wash, so pointing never looks like being there.
    expect(activeMode).toContain("var(--oct-selection)");
    expect(activeMode).not.toContain("box-shadow");
    expect(activeMode).not.toMatch(/--octant-accent|purple/i);
    // A selected Project row takes the sidebar's one selected look, the same
    // neutral wash and hairline as a selected thread (2026-12-07), and never
    // the theme's accent.
    const activeProject = cssRule('.project-row[data-active="true"]');
    expect(activeProject).toContain("color: var(--oct-fg-strong);");
    expect(activeProject).toContain("background: var(--oct-wash-selected);");
    expect(activeProject).not.toContain("box-shadow: inset 0 0 0 1px");
    expect(activeProject).not.toMatch(/accent|purple/i);
    expect(styles).not.toMatch(/\.project-row__mark\[data-type=/);
  });

  it("draws one borderless selected look on a thread row, a destination row, a Project row, a foot row, a rail face and Navigator", () => {
    const systemStyles = readFileSync(
      resolve(process.cwd(), "src/styles/octant.css"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const selectedRule = (source: string, selector: string): string => {
      const match = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].find((each) =>
        selectorList(each[1]).includes(selector),
      );
      expect(match, `missing CSS rule for ${selector}`).toBeDefined();
      return match?.[2] ?? "";
    };
    const looks = [
      selectedRule(styles, '.sidebar-navigation__thread[aria-current="page"]'),
      selectedRule(systemStyles, '.sidebar-item[aria-current="page"]'),
      selectedRule(styles, '.project-row[data-active="true"]'),
      selectedRule(styles, '.sidebar-rail__button[aria-current="page"] .sidebar-rail__face'),
    ];
    for (const look of looks) {
      expect(look).toMatch(/(?:background|--sidebar-rail-fill): var\(--oct-wash-selected\);/);
      expect(look).not.toMatch(/\bborder:/);
    }
    // Only the selected thread picks up the configurable surface depth.
    expect(looks[0]).toContain("background-image: var(--octant-depth-sheen);");
    expect(looks[0]).toContain("box-shadow: var(--octant-depth-shadow);");
    for (const look of looks.slice(1)) expect(look).not.toContain("box-shadow");
    // A foot row (Active, Snoozed, Settled) is a list row: no fill or rim of
    // its own at rest, which read as selected, and no second selected rule.
    expect(styles).not.toMatch(/\.sidebar-live-dock \.sidebar-navigation__thread[^{,]*\{/);
    // Under Increased contrast the Project row keeps the same look as a
    // thread row; it once dropped the rim for the hover fill.
    expect(styles).not.toMatch(/increased-contrast="true"\] \.project-row\[data-active/);
    // Navigator shares the tool shape. Only the account keeps a round face.
    expect(cssRule(".sidebar-rail__face")).toContain("border-radius: var(--oct-radius-sm);");
    expect(selectedRule(styles, ".rail-account__face")).toContain(
      "border-radius: var(--oct-radius-pill);",
    );
    expect(styles).not.toMatch(/\[data-rail-item="navigator"\][^{]*\.sidebar-rail__face\s*\{/);
    expect(cssRule(".sidebar-rail__face > .bot-status-mark")).toContain("top: 4px;");
  });

  it("draws every control in the window row as one ghost button, New thread among them", () => {
    // New thread stood outlined beside two ghosts while it was the one control
    // left to a hidden sidebar; it is one of five now, and an outline on one of
    // them read as a button that was on.
    expect(styles).not.toContain("window-chrome__new-thread");
    expect(cssRule(".window-chrome__button")).toContain("border: 1px solid transparent;");
    expect(cssRule(".window-controls .window-chrome__button")).toContain("color: var(--oct-fg-2);");
    expect(cssRule(".window-controls .window-chrome__button")).not.toMatch(/background|border/);
    expect(cssRule(".workspace-pane__provider")).toContain("width: 16px;");
  });

  it("names a Project in the strong ink and reserves status ink for active work", () => {
    const projectName = cssRule(".project-row__copy > span");
    expect(projectName).toContain("font-family: var(--oct-font-display);");
    // A Project's name heads the threads filed under it: the text size,
    // semibold in the strong ink.
    expect(projectName).toContain("color: var(--oct-fg-strong);");
    expect(projectName).toContain("font-weight: var(--oct-weight-strong);");
    expect(projectName).not.toMatch(/text-transform|letter-spacing|mono/);
    // A thread row spends colour on its state and the Project's mark only: a
    // running turn's word takes its mark's blue at the line's own weight, a wait
    // on the person takes the warning tone, and the title is the one name in the row: regular in
    // the reading ink, one step down when the thread is idle, and the strong
    // ink at medium weight on the selected row alone.
    expect(shellStyles).toMatch(
      /\.sidebar-navigation__thread-state-word\[data-activity="working"\],[^{]*\{\s*color: var\(--oct-in-progress\);\s*\}/,
    );
    expect(cssRule('.sidebar-navigation__thread-state-word[data-activity="attention"]')).toContain(
      "var(--octant-warning-text)",
    );
    // The time beside the word is a time: muted ink.
    expect(cssRule(".sidebar-navigation__thread-state-time")).toContain("color: var(--oct-meta);");
    expect(cssRule(".sidebar-navigation__thread-title")).toContain("color: var(--oct-fg);");
    expect(cssRule(".sidebar-navigation__thread-title")).not.toContain("font-weight");
    expect(
      cssRule('.sidebar-navigation__thread[data-idle="true"] .sidebar-navigation__thread-title'),
    ).toContain("color: var(--oct-muted);");
    // A thread that is running, waiting or unread stands out
    // by weight, so an idle title stays regular.
    expect(
      cssRule(
        '.sidebar-navigation__thread:not([data-idle="true"]) .sidebar-navigation__thread-title',
      ),
    ).toContain("font-weight: var(--oct-weight-medium);");
    const selectedTitle = cssRule(
      '.sidebar-navigation__thread[aria-current="page"] .sidebar-navigation__thread-title',
    );
    expect(selectedTitle).toContain("color: var(--oct-fg-strong);");
    expect(selectedTitle).toContain("font-weight: var(--oct-weight-medium);");
    // The shared caption step clears 4.5:1 on both lit backgrounds.
    expect(
      cssRule(
        '.sidebar-navigation__thread:is(:hover, [aria-expanded="true"], [aria-current="page"])',
      ),
    ).toContain("color-mix(in srgb, var(--octant-text-secondary) 90%, var(--octant-text-primary))");
    // The provider's mark sits small at the end of the row's quiet line.
    expect(cssRule(".sidebar-navigation__thread-provider")).toContain("opacity: 0.78;");
    expect(cssRule(".sidebar-navigation__thread-provider")).toContain("margin-inline-start: auto;");
    expect(cssRule('.sidebar-navigation__thread[aria-current="page"]')).not.toContain(
      "var(--oct-accent)",
    );
    const sectionLabel = cssRule(".project-section > .sidebar-section");
    expect(sectionLabel).toContain("font-family: var(--oct-font-display);");
    // Sentence case: the section label reads "Projects", not a spaced-out
    // "PROJECTS" kicker (DESIGN.md "Voice").
    expect(sectionLabel).toContain("letter-spacing: 0;");
    expect(sectionLabel).toContain("text-transform: none;");
    expect(sectionLabel).not.toContain("mono");
    // A resting row's state is a fact about it, in the muted ink.
    expect(cssRule(".sidebar-navigation__thread-state")).toContain("color: var(--oct-meta);");
  });

  it("keeps Project controls readable at rest in empty and populated lists", () => {
    const resting = cssRule(".project-section__header-actions");
    expect(resting).toContain("color: var(--oct-fg-2);");
    expect(resting).not.toContain("opacity:");
    expect(styles).not.toMatch(/\.project-section__header-actions\s*\{[^}]*opacity:/);
    expect(resting).not.toContain("width: 0;");
    // The host is a select when there is more than one, and a select sets its
    // own size, so the strip's size has to name it too.
    expect(styles).toMatch(
      /\.composer-row \.host-selector__select,\s*\.draft-thread__context-strip \.host-selector__select \{\s*font-size: var\(--oct-text-xs\);/,
    );
  });

  it("keeps collapsed Projects in a compact folder list", () => {
    // Three levels, ordered: rows inside a Project, then Projects, then the
    // sections room divides. A folder row already has the navigation row
    // height, so a small step is all that parts one folder from the next.
    const rows = cssRule(".project-threads");
    const projects = cssRule(".project-block + .project-block");
    const sections = cssRule(".project-section + .project-section:has(> .project-section__header)");

    // Rows sit flush, folders a step apart, and a section stands clear.
    expect(rows).toContain("gap: 0;");
    expect(projects).toContain("margin-top: var(--oct-space-3);");
    expect(sections).toContain("margin-top: var(--oct-space-4);");
    // Folded ones that stand together have no rows to part and make one list.
    expect(
      cssRule('.project-block[data-folded="true"] + .project-block[data-folded="true"]'),
    ).toContain("margin-top: 0;");

    // Every folder row keeps a crisp 32px rhythm on desktop and expands to a
    // 44px touch target on coarse pointers and narrow viewports.
    const projectRow = cssRule(".project-row");
    expect(projectRow).toContain("min-height: 32px;");
    const projectSelect = cssRule(".project-row > .project-row__select");
    expect(projectSelect).toContain("min-height: 32px;");
    const touchFolderRules = atRuleBlock(
      "@media (pointer: coarse), (max-width: 560px)",
      projectStyles,
    );
    expect(touchFolderRules).toContain(".project-row");
    expect(touchFolderRules).toContain("min-height: 44px;");

    // A thread's words start under its Project's name, and no rule is drawn
    // beside them: the empty column under the mark says whose thread it is.
    expect(cssRule(".project-nav")).toContain(
      "--project-row-words: calc(var(--oct-nav-inset) + var(--oct-icon-md) + var(--oct-space-2));",
    );
    expect(cssRule(".project-block > .project-threads .sidebar-navigation__thread")).toContain(
      "padding-inline: var(--project-row-words) var(--oct-nav-inset);",
    );
    // A checkout's threads start there too, and its heading has no fill.
    expect(
      cssRule(
        ".project-checkout__threads :is(.sidebar-navigation__thread, .project-threads__more)",
      ),
    ).toContain(
      "padding-inline-start: calc(var(--oct-nav-inset) + var(--oct-icon-md) + var(--oct-space-2));",
    );
    expect(cssRule(".project-checkout__branch")).not.toContain("background");
    expect(projectStyles).not.toMatch(
      /\.project-block > \.project-threads[^{]*\{[^}]*border-inline/,
    );
    // An owner row's words start there too. Its fold control stands over the
    // row's own inset, in the marks' column, and takes no room of its own:
    // beside the row it pushed the title 28px right of every other thread's.
    expect(cssRule(".project-coordinator__thread .sidebar-navigation__thread")).toContain(
      "padding-inline-start: var(--project-row-words);",
    );
    const fold = cssRule(".project-coordinator__fold");
    expect(fold).toContain("position: absolute;");
    expect(fold).toContain("width: var(--oct-space-6);");
    // Its workers step in from it, never back out to the left of it.
    expect(
      cssRule(".project-coordinator .project-coordinator__workers .sidebar-navigation__thread"),
    ).toContain("padding-inline-start: calc(var(--project-row-words) + var(--oct-space-4));");

    // Only a folded heading ends in an arrow at rest. An open one's waits for
    // the pointer or the keyboard, over its own count, so nothing moves. The
    // foot's headings and a group's row always draw theirs.
    const fine = atRuleBlock("@media (pointer: fine) and (width > 560px)", rootStyles);
    expect(fine).toMatch(
      /\.sidebar-fold\[aria-expanded="true"\]:not\(:is\(\.sidebar-live-dock, \.thread-folder\) \*\) \{\s*> \.sidebar-fold__chevron \{[^}]*position: absolute;[^}]*opacity: 0;/,
    );
    expect(fine).toMatch(/\.project-row:hover > & > \.sidebar-fold__chevron \{\s*opacity: 1;/);

    // Folding is a navigation aid, so its control should recede below a
    // normal thread row while remaining keyboard reachable.
    const more = cssRule(".project-threads__more");
    expect(more).toContain("min-height: var(--oct-space-6);");
    // Its words start where the thread titles above it start.
    expect(more).toContain("padding: 0 var(--oct-nav-inset);");
    expect(cssRule(".project-block > .project-threads .project-threads__more")).toContain(
      "padding-inline-start: var(--project-row-words);",
    );
    // Its size is the sidebar's meta role (13px at the default size).
    expect(more).toContain("font-size: var(--oct-type-meta);");
    // It recedes by its role colour alone: a dimmed meta ink fell under 4.5:1.
    expect(more).toContain("color: var(--oct-meta);");
    expect(more).not.toContain("opacity");

    // Project actions are available on hover/focus, not as permanent noise
    // beside every folder.
    const projectActions = cssRule(".project-row__action--icon");
    expect(projectActions).toContain("width: 0;");
    expect(projectActions).toContain("opacity: 0;");
  });

  it("says Relink required on its Project's own line, so it never runs into the row under it", () => {
    // A row is one 32px line. The words stood on a second one under the name and
    // were drawn 11px into the first thread below the Project.
    const copy = cssRule(".project-row__copy:has(> small)");
    expect(copy).toContain("grid-template-columns: minmax(0, max-content) auto;");
    expect(copy).toContain("align-items: baseline;");
    // The name is what gives way, not the state.
    expect(cssRule(".project-row__copy small")).toContain("white-space: nowrap;");
  });

  it("keeps the ground behind the start screen rather than over its cards", () => {
    const surface = readFileSync(resolve(process.cwd(), "src/styles/surface.css"), "utf8");
    const ground =
      surface.match(/\.app-backdrop\[data-placement="welcome"\]\s*\{[^}]+\}/)?.[0] ?? "";
    const lifted = surface.match(/\.welcome-stage > :not\(\.app-backdrop\)\s*\{[^}]+\}/)?.[0] ?? "";

    // The ground is one layer in the frame under the panes, and the start
    // screen's own content takes a level above the stage's. Sharing a level
    // with the content painted the dither's dots over the greeting and over
    // the suggestion cards, which reads as the cards being see-through.
    expect(ground).toContain("z-index: -1;");
    expect(lifted).toContain("position: relative;");
    expect(lifted).toContain("z-index: 1;");
  });

  it("keeps semantic shell borders and controls restrained", () => {
    expect(cssRule(":root")).toContain("--octant-border: #292a2f;");
    expect(cssRule(":root")).toContain("--octant-border-strong: #45464d;");
    // The window's controls stand on the sidebar's ground over the rail and the
    // list: the top row's inset down and one header tall, so they centre where
    // the stage's headers do, with nothing drawn round them.
    const controls = cssRule(".shell-frame > .window-controls");
    expect(controls).not.toMatch(/background|border|box-shadow/);
    expect(controls).toContain("top: var(--octant-stage-top, 0px);");
    expect(controls).toContain("height: var(--oct-pane-header-h);");
    // The rail and the list start under that row.
    expect(cssRule(".shell-frame > .sidebar")).toContain("padding: var(--oct-window-row-h) 0 0;");

    expect(cssRule(".new-project", 1)).toContain("color: var(--octant-text-primary);");
    expect(cssRule(".new-project", 1)).toContain("background: transparent;");
    expect(cssRule(".new-project:hover")).toContain("background: var(--octant-control-hover);");
    expect(cssRule(".new-project--subtle")).toContain("color: var(--octant-text-muted);");
    expect(cssRule(".new-project--subtle")).toContain("font-weight: 400;");
    expect(cssRule(".new-project--subtle:hover")).toContain("color: var(--octant-text-secondary);");
  });

  it("keeps the pane's header free of a parked actions button", () => {
    // A pane's actions moved to right-click over its header. A top one is
    // also the window's drag handle, and a button parked in every pane at all times
    // spent that scarce width on actions taken rarely.
    expect(styles).not.toMatch(/\.workspace-pane-actions/);
  });

  it("keeps reduced transparency independent from increased contrast", () => {
    const reducedTransparency = atRuleBlock("@media (prefers-reduced-transparency: reduce)");
    const increasedContrast = increasedContrastRules();

    expect(styles).not.toContain("prefers-contrast");
    // The window's two grounds and every pane are painted from three surfaces
    // on the shell root, so reduced transparency makes those opaque rather
    // than repainting each column.
    expect(reducedTransparency.replace(/\s+/g, " ")).toContain(
      ":is( .shell, .shell.shell--sidebar-translucent, .shell.shell--material-translucent[data-octant-sidebar-vibrancy] )",
    );
    expect(reducedTransparency).toContain("--octant-window-surface: var(--octant-ground-opaque);");
    expect(reducedTransparency).toContain("--octant-stage-ground: var(--octant-panel-opaque);");
    expect(reducedTransparency).toContain("--octant-panel-surface: var(--octant-panel-opaque);");
    expect(reducedTransparency).not.toContain("--octant-border-strong");
    expect(reducedTransparency).not.toContain("--octant-text-");
    expect(reducedTransparency).not.toContain("box-shadow:");
    expect(increasedContrast).toContain(
      "--octant-text-primary: var(--octant-text-primary-high-contrast);",
    );
    expect(increasedContrast).toContain(
      "--octant-text-secondary: var(--octant-text-secondary-high-contrast);",
    );
    expect(increasedContrast).toContain(
      "--octant-text-muted: var(--octant-text-muted-high-contrast);",
    );
    expect(increasedContrast).toContain("border-color: var(--octant-border-strong);");
    expect(increasedContrast).not.toContain("box-shadow: inset 0 0 0 1px");
  });

  it("maps the text roles to their high-contrast values under Increased contrast", () => {
    const tokens = cssRule(':root[data-octant-increased-contrast="true"]');
    expect(tokens).toContain("--octant-text-primary: var(--octant-text-primary-high-contrast);");
    expect(tokens).toContain(
      "--octant-text-secondary: var(--octant-text-secondary-high-contrast);",
    );
    expect(tokens).toContain("--octant-text-muted: var(--octant-text-muted-high-contrast);");
  });

  it("keeps transient project dialogs as compact centered overlays", () => {
    expect(cssRule(".octant-dialog__viewport")).toContain("align-items: center");
    expect(cssRule(".octant-dialog__viewport")).toContain("justify-content: center");
    expect(cssRule(".octant-dialog__popup")).toContain("height: auto");
    // A dialog may ask for more room, but the default stays confirm-sized and
    // the viewport clamp applies whatever it asks for.
    expect(cssRule(".octant-dialog__popup")).toContain(
      "width: min(var(--octant-dialog-width, var(--oct-dialog-sm)), calc(100vw - 48px))",
    );
    // The shared dialog recipe caps every popup at max-w-lg, so a width alone
    // is a request the recipe overrules. Both properties, or a dialog that asks
    // to be wide silently is not.
    expect(cssRule(".octant-dialog__popup")).toContain(
      "max-width: min(var(--octant-dialog-width, var(--oct-dialog-sm)), calc(100vw - 48px))",
    );
    // The dialog's paint (fill, corner, shadow) is the shared float rule in
    // components.css; sizing is all this rule keeps.
    expect(cssRule(".octant-dialog__popup")).not.toContain("border-radius");
    expect(cssRule(".octant-dialog__popup")).not.toContain("height: 100%");
    expect(cssRule(".octant-dialog__popup")).not.toContain("border-left: 1px solid");
    // The wash behind a modal is the system scrim token rather than a literal.
    expect(cssRule(".octant-dialog__backdrop")).toContain("var(--oct-scrim)");
    // As tall as what it holds, until the window ends.
    expect(cssRule(".octant-dialog__popup")).toContain(
      "max-height: min(var(--octant-dialog-height, 100vh), calc(100vh - 48px))",
    );
    // A family adds no frame of its own: Project dialogs take the shared width,
    // inset and height.
    expect(styles).not.toMatch(/\n\.project-dialog \{/);
    expect(cssRule(".octant-dialog__title")).toContain("font-size: var(--oct-text-sm)");
  });

  it("gives every popup one lit edge and the floating fill", () => {
    // The overlay shadow carries the popup's whole edge in both themes: one
    // breath of light and one soft drop, each a value of its own per theme. A
    // popup that also set a border showed two edges, and the strong border made
    // a menu's heavier than a dialog's.
    const overlays = [...styles.matchAll(/--octant-shadow-overlay:\s*([^;]+);/g)].map(
      (match) => match[1] ?? "",
    );
    expect(overlays).toEqual(["0 0 0 1px var(--octant-glass-edge), var(--octant-shadow-pop)"]);
    for (const token of ["glass-edge", "shadow-pop"]) {
      const values = [...styles.matchAll(new RegExp(`--octant-${token}:\\s*([^;]+);`, "g"))].map(
        (match) => match[1] ?? "",
      );
      expect(values.filter((value) => value.includes("rgb(")).length, token).toBe(2);
      for (const value of values) expect(value, token).not.toContain("inset");
    }
    // What Settings says when it cannot load is on its own ground and in its
    // own box: the page colour at the window's height ran past the stage.
    const settingsBoundary = cssRule(".settings-layer .shell-boundary");
    expect(settingsBoundary).toContain("background: transparent;");
    expect(settingsBoundary).toContain("min-height: 0;");
    expect(cssRule(".settings-layer")).toContain("background: var(--octant-panel-opaque,");
    // The window's own loading state, before any shell exists, sits on the
    // document's ground: the theme's opaque page colour on top of it was the
    // black panel between launch and the first interface.
    expect(cssRule("#root > .shell-boundary")).toContain("background: transparent;");
    // A feature stylesheet sizes and places a popup; it does not repaint it.
    const branchMenu = cssRule(".code-branch-selector__menu");
    expect(branchMenu).not.toMatch(/(^|\s)border:/);
    expect(branchMenu).not.toContain("background:");
    const modelMenu = cssRule(".composer-model-picker__menu");
    expect(modelMenu).not.toMatch(/(^|\s)border:/);
    expect(modelMenu).not.toContain("background:");
    expect(modelMenu).not.toContain("box-shadow:");
  });

  it("keeps the opaque utility dock and accessibility fallbacks", () => {
    // --oct-bg is the bridge's alias for the opaque --octant-workspace ground,
    // so the dock stays workspace-opaque under every theme.
    expect(cssRule(".right-utility-dock")).toContain("background: var(--oct-bg);");
    expect(cssRule(".octant-dialog__popup")).not.toContain("background");
    // Environment is a flat list on its card: neither the list nor a part of it
    // has a fill or a frame, and a path after a name is muted.
    for (const list of [".thread-environment-dock", ".environment-list", ".environment-part"]) {
      expect(cssRule(list)).not.toMatch(/background|border/);
    }
    expect(cssRule(".environment-row__path")).toContain("color: var(--oct-meta);");

    expect(styles).toContain("@media (min-width: 681px) and (max-width: 960px)");
    expect(cssRule(".workspace")).toContain("min-width: 0;");
    expect(cssRule(".primary-workspace-layer")).toContain("position: relative;");
    expect(cssRule(".right-utility-dock")).not.toContain("position: fixed;");
    expect(styles).toContain("@media (max-width: 680px)");
    expect(styles).not.toContain(".project-memory-inspector--narrow");
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    // The divider's line answers the pointer at once, so reduced motion has
    // nothing of its to switch off.
    expect(cssRule(".workspace-split__resize::before")).not.toContain("transition");
    expect(styles).toContain(".project-memory-inspector *");
    expect(styles).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(styles).toContain(".shell--material-translucent.shell-frame > .sidebar");
    // The hairlines between Environment's parts take the strong edge.
    const environmentContrast = increasedContrastRules(environmentStyles).replace(/\s+/g, " ");
    expect(environmentContrast).toMatch(
      /\.environment-part:not\(:empty\) ~ \.environment-part:not\(:empty\)::before \{ border-top-color: var\(--octant-border-strong\);/,
    );
    expect(cssRule('.workspace-pane[data-active="true"] .workspace-pane__header')).toContain(
      "box-shadow: none;",
    );
    expect(cssRule('.workspace-pane[data-active="true"] .workspace-pane__grip')).toContain(
      "color: var(--oct-fg);",
    );
    expect(cssRule('.workspace-pane[data-active="true"] .workspace-pane__grip')).not.toContain(
      "border-color: var(--octant-border-strong);",
    );
    expect(cssRule('.workspace-pane[data-active="true"] .workspace-pane__grip')).toContain(
      "background: transparent;",
    );
    // The mark is the pane's header row, and only in a split: as a fill of the
    // whole pane it covered the stage under a page that paints none of its own.
    const activePane = cssRule(
      'html[data-octant-increased-contrast="true"] .workspace-split .workspace-pane[data-active="true"]',
    ).replace(/\s+/g, " ");
    expect(activePane).toContain(
      "background: linear-gradient(var(--octant-control-hover), var(--octant-control-hover)) 0 0 / 100% var(--oct-pane-header-h) no-repeat;",
    );
    expect(activePane).not.toMatch(/accent|purple/i);
    expect(increasedContrastRules()).toContain(".workspace-pane__header");
    expect(increasedContrastRules()).toContain('.workspace-pane[data-active="true"]');
  });

  it("keeps every Environment row on one unfilled grammar", () => {
    // An open row painted grey read as selected; rows lift their ink instead.
    for (const selector of [".environment-group__header,", ".environment-link,"]) {
      expect(styles).toContain(selector);
    }
    const row = cssRule(".environment-row");
    expect(row).not.toMatch(/background:\s+(?!transparent)/);
    // The detail is plain muted text: no chip fill, no border, whole value kept.
    expect(cssRule(".environment-row__detail")).not.toMatch(/background|border/);
    expect(cssRule(".environment-row__detail")).toContain("white-space: nowrap;");
    // A row is filled only by the pointer, never at rest and never on click.
    expect(cssRule("button.environment-group__header:hover")).toContain(
      "background: var(--octant-control-hover);",
    );
    // An open row's body starts under the row's label, past its icon.
    expect(cssRule(".environment-group__body")).toContain("var(--environment-icon-size)");
    // A refused Git action is a quiet line under its row, not a warning.
    expect(cssRule(".environment-row__note")).toContain("color: var(--oct-meta);");
    expect(cssRule(".environment-row__note")).not.toMatch(/warn|yellow/i);
    expect(styles).not.toContain(".thread-environment-disclosure");
    expect(styles).not.toContain(".thread-environment-summary");
  });

  it("keeps a thread row's trailing slots fixed while its actions show, and bounds the context menu", () => {
    // DESIGN.md principle 7: hovering a row moved the provider mark left and
    // narrowed the title. The time or the state ends the title's line at its own
    // width, and the actions fade in over it, so no hover rule may add padding.
    const row = ".sidebar-navigation__thread-row:has(.sidebar-navigation__thread-actions)";
    for (const shown of [
      ":hover",
      ":focus-within",
      ':has([aria-expanded="true"])',
      ":has([data-popup-open])",
    ]) {
      expect(styles).not.toContain(`${row}${shown}\n  > .sidebar-navigation__thread {`);
    }
    expect(cssRule(".sidebar-navigation__thread-age")).toContain("inline-size: max(28px, 3.5ch);");
    expect(cssRule(".sidebar-navigation__thread-actions")).toContain(
      "right: var(--oct-nav-inset);",
    );
    // They stand over the title's line in every layout, so what the second line
    // ends on never moves or leaves for them.
    expect(shellStyles).not.toMatch(
      /\.sidebar-navigation__thread-provider:last-child \{\s*(?:inline-size: 50px|opacity: 0);/,
    );
    // At rest the only room kept is for the one always-visible overflow action
    // on a coarse pointer.
    expect(cssRule(`${row} > .sidebar-navigation__thread`)).not.toContain("56px");
    expect(cssRule(".sidebar-navigation__thread")).toContain(
      "padding-inline: var(--oct-nav-inset);",
    );
    expect(cssRule(".project-threads")).toContain("padding-left: 0;");
    expect(cssRule(".thread-row-info-card__title")).toContain("overflow-wrap: anywhere;");
    expect(cssRule(".thread-row-info-card__title")).not.toContain("white-space: nowrap;");
    expect(cssRule(".thread-row-info-card__header")).toContain("justify-content: space-between;");
    expect(cssRule(".thread-row-context-menu")).toContain("width: max-content;");
    expect(cssRule(".thread-row-context-menu")).toContain(
      "max-width: min(320px, var(--available-width, 100vw), calc(100vw - 24px));",
    );
  });

  it("keeps a thread row's room and fork mark right on touch and in a narrow window", () => {
    const coarse = shellStyles.slice(
      shellStyles.lastIndexOf("@media (pointer: coarse), (max-width: 560px)"),
    );
    // The 24px overflow target sits inside the reserved 32px. At the
    // desktop inset it covered both the wake time and the provider.
    expect(coarse).toMatch(
      /\.sidebar-navigation__thread-actions \{\s*right: var\(--oct-space-1\);/,
    );
    expect(coarse).toMatch(
      /:focus-within\s*>\s*\.sidebar-navigation__thread\s*\{\s*padding-inline-end: 32px;/,
    );
    // The fork mark stands left of that action, in the room the row keeps for
    // both. Nowhere else does a forked row keep room of its own.
    expect(coarse).toMatch(
      /\[data-has-lineage="true"\]:has\(\.sidebar-navigation__thread-actions\)\s*>\s*\.sidebar-navigation__thread\s*\{\s*padding-inline-end: 56px;/,
    );
    expect(shellStyles.match(/data-has-lineage/g)).toHaveLength(2);
    expect(shellStyles.match(/data-has-lineage[^{]*\{[^}]*padding/g)).toHaveLength(1);
    expect(shellStyles).not.toContain("thread-lineage)");
    // With a pointer it comes with the actions, and what it covers fades.
    expect(shellStyles).toMatch(
      /\[data-has-lineage="true"\]:is\([^{]*\)\s*:is\(\.sidebar-navigation__thread-main, \.sidebar-navigation__thread-line\[data-line="top"\]\)\s*\{\s*mask-image: linear-gradient\(\s*to left,\s*transparent calc\(var\(--thread-actions-room, 52px\) \+ 26px\)/,
    );
  });

  it("lets the native window glass through the window's two grounds under an integrated titlebar", () => {
    // The page is transparent in the desktop window in every state, macOS full
    // screen included, where the titlebar inset's mark drops.
    expect(cssRule('html[data-octant-desktop-window="true"]')).toContain(
      "background: transparent;",
    );
    // Both grounds are the window's one background: the sidebar's up to the
    // stage's left edge, and the page's from there.
    expect(cssRule(".shell.shell-frame").replace(/\s+/g, " ")).toContain(
      "background: linear-gradient( to right, var(--octant-window-surface) var(--octant-stage-left, 0px), var(--octant-stage-ground) 0 );",
    );
    // The provider's tints stand in both, and no pane lays a third over them.
    const glass = cssRule(".shell.shell--material-translucent").replace(/\s+/g, " ");
    expect(glass).toContain("--octant-window-surface: var( --octant-sidebar-ground-subtle,");
    expect(glass).toContain("--octant-stage-ground: var( --octant-workspace-ground-subtle,");
    expect(glass).toContain("--octant-panel-surface: transparent;");
    expect(cssRule('html[data-octant-desktop-window="true"]')).toContain("overflow: clip;");
    expect(cssRule(".shell.shell-frame--standalone")).toContain("position: fixed;");
    expect(cssRule(".workspace")).toContain("background: var(--octant-workspace);");
    expect(cssRule(".shell-frame > .window-chrome")).toContain("background: transparent;");
  });

  it("paints no column of its own over the window surface", () => {
    // A column with its own fill hides the glass and the ground behind it,
    // which is how the glass came to show in a sidebar strip alone.
    expect(cssRule(".shell-frame > .sidebar")).toContain("background: transparent;");
    expect(cssRule(".shell-frame > .sidebar-rail")).toContain("background: transparent;");
    expect(styles).not.toContain("--octant-card-gutter");
    // The dock's own surface would cover the panes' fill under it.
    expect(cssRule(".shell-frame .right-utility-dock__surface")).toContain(
      "background: transparent;",
    );
    // The stage's fill sits below a picture, so the shell holds its own level.
    expect(cssRule(".shell.shell-frame", 2)).toContain("isolation: isolate;");
  });

  it("lays a veil over the application ground behind a thread or a page, its header row included", () => {
    const flattened = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    // The header is the stage's own top row, so the veil runs from the stage's
    // top edge: started under the row it drew the row as a band.
    const veil =
      /\{ --octant-thread-veil: var\(--octant-veil-surface, var\(--octant-stage-page\)\); ([^}]*)\}/.exec(
        flattened,
      )?.[1] ?? "";
    expect(veil).toContain("background: var(--octant-thread-veil);");
    // A destination page clips what scrolls under the top row, so its column
    // lays the veil: on the page itself the clip would take the row out of it.
    expect(flattened).toMatch(
      /\.shell--app-backdrop\.shell-frame :is\( \.workspace-pane:not\([^)]*\), \.primary-workspace-layer:has\( > :is\(/,
    );
    // Opaque unless transparency is allowed; then the ground shows faintly.
    // It takes the page's own colour, so the veil is not a darker slab on it.
    // Under Glass the panes are clear, so the veil is the window's own tint.
    expect(flattened).toContain(
      "--octant-thread-veil: color-mix( in srgb, var(--octant-veil-surface, var(--octant-stage-page)) var(--octant-reading-surface-keep, 82%), transparent );",
    );
    // The thread's own container stays clear under the veil and under Glass,
    // or it paints a solid slab over both.
    expect(flattened).toContain(
      ".shell--material-translucent.shell-frame .workspace-pane :is(.conversation-workspace, .folder-workspace, .checkout-workspace) { background: transparent; }",
    );
  });

  it("puts every page and pane that shows text on the veil, leaving only start screens open", () => {
    // The Image generator and the Projects list drew their text straight on
    // the ground while a thread read on the veil.
    const railSource = readFileSync(
      resolve(process.cwd(), "src/shell/WorkspaceRailLayers.tsx"),
      "utf8",
    );
    const layers = [
      ...new Set([...railSource.matchAll(/className="([a-z-]+-layer)"/g)].map((match) => match[1])),
    ];
    const flattened = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    const veiled =
      /\.shell--app-backdrop\.shell-frame :is\( (\.workspace-pane:not\([^)]*\), \.primary-workspace-layer:has\( > :is\([^)]*\) \), \.settings-layer) \) \{ --octant-thread-veil: var\(--octant-veil-surface, var\(--octant-stage-page\)\);/.exec(
        flattened,
      )?.[1] ?? "";
    expect(veiled).toContain(
      '.workspace-pane:not([data-surface-kind="welcome"], [data-surface-kind="draft-thread"])',
    );
    for (const layer of [...layers, "projects-page-layer"]) {
      expect(veiled, `${layer ?? ""} draws its text on the ground`).toContain(`.${layer ?? ""}`);
    }
  });

  it("washes a start screen over a ground from the stage's top edge, so no line crosses it under the top row", () => {
    // The start screen's own box starts one header row down, under the row the
    // window's clusters stand in. A wash painted on it began there: in light
    // over a dark photo the lightness jumped from 196 to 224 at that line.
    const flattened = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    const washes = [...flattened.matchAll(/([^{}]*)\{[^{}]*var\(--octant-start-wash\)[^{}]*\}/g)];
    expect(washes.map((match) => match[1]?.trim())).toEqual([
      '.shell--app-backdrop.shell-frame .workspace-pane:is([data-surface-kind="welcome"], [data-surface-kind="draft-thread"])::before',
      // A landscape's is the question's own, and ends before it reaches that row.
      ".welcome__heading::before",
    ]);
    expect(washes[1]?.[0]).toMatch(/radial-gradient\( closest-side, .* transparent \);/);
    // The stage starts a step under the window's top, so the wash comes in
    // over that row; at full strength there it left the step as a line.
    expect(washes[0]?.[0]).toContain(
      "mask-image: linear-gradient(transparent, currentColor var(--oct-pane-header-h));",
    );
    // It keeps its place behind the question, which stands under that row.
    expect(washes[0]?.[0]).toContain(
      "440px at 50% calc(var(--octant-start-wash-head, 0px) + 260px)",
    );
    expect(flattened).toMatch(
      /@media \(min-width: 681px\) \{ \.shell--app-backdrop\.shell-frame \{ --octant-start-wash-head: var\(--oct-pane-header-h\); \} \}/,
    );
  });

  it("keeps translucent surfaces over a ground and washes under window glass, without enclosing agent replies", () => {
    const systemStyles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    // Dense over a picture, so nothing shows through the text on it, and an ink
    // wash on bare glass. Neither blurs: a blurred slab stood beside replies
    // that lie flat on the page. Both keep
    // the guards, so an opaque window draws the bubble's own colour.
    const opaque =
      /(?<=\} )\.turn-user \.bubble \{([^}]*)\}/.exec(
        readFileSync(resolve(process.cwd(), "src/styles/components.css"), "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\s+/g, " "),
      )?.[1] ?? "";
    expect(opaque).toContain(
      "--turn-bubble: color-mix(in srgb, var(--octant-surface-muted) 75%, var(--octant-workspace));",
    );
    expect(opaque).toContain("background: var(--turn-bubble);");
    const asked =
      'html:not([data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"])';
    expect(systemStyles).toContain(
      `@media (prefers-reduced-transparency: no-preference) { ${asked} .shell--app-backdrop .turn-user .bubble { background: color-mix(in srgb, var(--turn-bubble) 84%, transparent); } ` +
        `${asked} .shell--material-translucent:not(.shell--app-backdrop) .turn-user .bubble { background: var(--octant-card); } }`,
    );
    for (const [rule = ""] of systemStyles.matchAll(/[^{}]*\.turn-user \.bubble[^{}]*\{[^}]*\}/g)) {
      expect(rule).not.toMatch(/backdrop-filter|box-shadow/);
    }
    // The box is one glass over a page and over a picture alike.
    expect(systemStyles).not.toMatch(
      /\.shell--(?:app-backdrop|material-translucent)[^{]*\.thread-composer__surface[^{]*\{[^}]*background/,
    );
    expect(systemStyles).not.toMatch(/\.composer-frame[^{]*\{[^}]*(background|box-shadow)/);
  });

  it("draws every thread, start screen, page and tool on the stage's own colour, with no fill that starts under the top row", () => {
    // Each painted a page colour of its own below the header row: a thread at
    // #1a1a1a and a start screen at #151515 under a #1e1e1e row drew the row as
    // a band, and a page darker than the ground stood out as a hole in it.
    const railSource = readFileSync(
      resolve(process.cwd(), "src/shell/WorkspaceRailLayers.tsx"),
      "utf8",
    );
    const layers = [
      ...new Set([...railSource.matchAll(/className="([a-z-]+-layer)"/g)].map((match) => match[1])),
    ];
    const flattened = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    const cleared =
      /\.shell-frame > \.workspace-layer :is\(([^)]*)\) \{ background: transparent; \}/.exec(
        flattened,
      )?.[1] ?? "";
    for (const fill of [
      ...layers,
      "projects-page-layer",
      "pr-page",
      "conversation-workspace",
      "folder-workspace",
      "checkout-workspace",
      "draft-thread",
      "folderless-welcome",
      "folder-composer-adapter",
      "checkout-composer-adapter",
      "browser-workspace",
      "code-delivery-pane",
      "code-diff-pane",
    ]) {
      expect(cleared.trim().split(", "), `${fill ?? ""} paints its own page`).toContain(
        `.${fill ?? ""}`,
      );
    }
  });

  it("paints nothing over a scrolled page: its header stands over the scroller, in the stage's top row", () => {
    // A header pinned inside the scroller hid the rows under it with an opaque
    // fill, a dark bar across a see-through page, 80px tall once it covered
    // the stage's top row as well.
    const flattened = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    const rule = (selector: string) =>
      new RegExp(`(?<=\\} )${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(
        flattened,
      )?.[1] ?? "";
    // The page holds still and its body scrolls, so the scroller's own edge
    // cuts the rows where the header ends.
    expect(rule(".surface--headed")).toContain("height: 100%;");
    expect(rule(".surface__body")).toContain("overflow: auto;");
    expect(rule(".surface__head .surface-header")).toMatch(
      /position: static;.*animation: none; background-color: transparent;/,
    );
    // The header stands in the stage's top row, on the line a thread's title
    // stands on, with one line under it from edge to edge. With the sidebar
    // hidden the window's clusters stand there too, and the title starts after
    // them, as the first pane's header does.
    expect(flattened).toContain(
      ".shell-frame .primary-workspace-layer { --oct-surface-head-pad: 0px; --oct-surface-header-h: var(--oct-pane-header-h); }",
    );
    expect(flattened).toMatch(
      /\.shell-frame\.shell--sidebar-collapsed \.primary-workspace-layer \.surface__head, [^{}]*\.shell-frame\.shell--sidebar-collapsed \.primary-workspace-layer \.workspace-pane\[data-top-left-pane="true"\] > \.workspace-pane__header:not\(\[data-header-kind="tools"\]\) \{ --pane-header-inset: /,
    );
    expect(rule(".surface__head .surface-header")).toContain(
      "max(var(--oct-surface-gutter), var(--pane-header-inset, 0px));",
    );
    expect(rule(".surface__head")).toContain("padding-top: var(--oct-surface-head-pad);");
    expect(rule(".surface__head")).toContain("border-bottom: 1px solid var(--oct-hairline);");
    // Nothing in the window fills a header from the stage's top edge any more.
    expect(flattened).not.toContain("--oct-surface-header-top");
    expect(flattened).not.toContain(".surface-header::before");
    expect(flattened).not.toMatch(
      /> :is\( \.inbox-layer,[^{]*\{ clip-path: inset\(var\(--oct-pane-header-h\) 0 0 0\); \}/,
    );
  });

  it("clears the workspace, pane, and reader page fills inside the window so the glass shows", () => {
    // Each surface paints the opaque workspace colour on its own, so any one
    // of them left filled hides the glass behind the whole workspace.
    for (const surface of [".workspace-layer", " .workspace", " .workspace-pane", " .surface"]) {
      const selector = surface.startsWith(" ")
        ? `.shell-frame${surface}`
        : `.shell-frame > ${surface}`;
      expect(cssRule(selector)).toContain("background: transparent;");
    }
  });

  it("clears every destination page under Glass as well as under a ground", () => {
    // Inbox, Board, and Archive were cleared under a ground alone, so the
    // other pages painted the opaque page colour over the glass beside them.
    const railSource = readFileSync(
      resolve(process.cwd(), "src/shell/WorkspaceRailLayers.tsx"),
      "utf8",
    );
    const layers = [
      ...new Set([...railSource.matchAll(/className="([a-z-]+-layer)"/g)].map((match) => match[1])),
    ];
    expect(layers).toEqual(expect.arrayContaining(["inbox-layer", "automation-center-layer"]));
    const flattened = styles.replace(/\s+/g, " ");
    const cleared =
      /:is\(\.shell--app-backdrop, \.shell--material-translucent\)\.shell-frame :is\(([^)]*)\)/.exec(
        flattened,
      )?.[1] ?? "";
    for (const layer of [...layers, "projects-page-layer", "review-layer"]) {
      expect(cleared, `${layer ?? ""} stays opaque under Glass`).toContain(`.${layer ?? ""}`);
    }
  });

  it("clears the start screens and the Pull requests and Issues pages under Glass with no ground, but not under reduced transparency or increased contrast", () => {
    // Each paints the opaque page colour on its own: under Glass alone Code
    // Home stood as a dark stage beside the clear sidebar. Reduced
    // transparency and increased contrast keep that colour. The guard sits in
    // :where() so it adds no weight: counted, it outranked the start screen's
    // wash over a ground and the question lost its backing under Glass.
    const flattened = styles.replace(/\s+/g, " ");
    const rule =
      /:where\( html:not\(\[data-octant-reduced-transparency="true"\], \[data-octant-increased-contrast="true"\]\) \) \.shell--material-translucent\.shell-frame :is\(([^)]*)\) \{ background: transparent; \}/.exec(
        flattened,
      );
    const cleared = rule?.[1] ?? "";
    for (const page of [
      ".draft-thread",
      ".folderless-welcome",
      ".folder-composer-adapter",
      ".checkout-composer-adapter",
      ".pr-page",
    ]) {
      expect(cleared, `${page} stays opaque under Glass`).toContain(page);
    }
  });

  it("uses the host-resolved material without an extra renderer delay", () => {
    // Material is already resolved by the native presentation controller,
    // including its platform, performance, contrast, and transparency gates.
    // The renderer must not keep a second near-opaque wash while waiting for a
    // duplicate vibrancy event, because standalone Settings shares this state.
    const flattened = styles.replace(/\s+/g, " ");
    expect(flattened).not.toContain(
      "color-mix(in srgb, var(--octant-sidebar-opaque) 97%, transparent)",
    );
    expect(atRuleBlock("@media (prefers-reduced-transparency: reduce)")).toContain(
      "--octant-window-surface: var(--octant-ground-opaque);",
    );
  });

  it("keeps workspace actions quiet without duplicating sidebar identity or the page title", () => {
    const { container } = renderChrome();

    expect(container.querySelector(".window-chrome__brand")).not.toBeInTheDocument();
    expect(container.querySelector(".window-chrome__identity")).not.toBeInTheDocument();
    expect(screen.queryByText("Welcome to Code")).not.toBeInTheDocument();
    expect(cssRule(".shell-frame > .window-chrome")).toContain("pointer-events: none;");
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Open Zen" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Window controls" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Minimize window" })).not.toBeInTheDocument();

    // The rail offers nothing that discards a layout or a window's size: both
    // resets live in Settings, where a destructive action is deliberate.
    expect(screen.queryByRole("button", { name: "Reset layout" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset window bounds" })).not.toBeInTheDocument();
  });

  it("runs the pane header to the stage's edge, with nothing at the corner to end before", () => {
    expect(styles).not.toContain("--octant-window-chrome-reserved-width");
    expect(cssRule(".workspace-pane__header")).not.toMatch(/margin-right/);
  });

  it("lets a split's close control reach its pane's edge", () => {
    expect(cssRule(".workspace-pane__close")).toContain("margin-inline-start: auto");
  });

  it("clears the floating window controls on the leading pane header when the sidebar is hidden", () => {
    expect(cssRule(".workspace-pane__header")).toContain(
      "padding: 2px 0 2px var(--pane-header-inset);",
    );
    expect(styles).not.toMatch(/window-controls-reach|pane-header-start/);
    expect(styles).toMatch(
      /shell--sidebar-collapsed[\s\S]*?\.workspace-pane\[data-top-left-pane="true"\][\s\S]*?\.workspace-pane__header/,
    );
  });

  it("keeps the window controls above the pane header rather than tied with it", () => {
    const chrome = cssRule(".shell-frame > .window-chrome");
    const nativeHeader = atRuleBlock(
      'html[data-octant-native-host="true"] .workspace-pane__header',
    );
    const controls = cssRule(".shell-frame > .window-controls");
    const layer = (rule: string) => Number(/z-index:\s*(\d+)/.exec(rule)?.[1] ?? "0");
    const chromeLayer = layer(chrome);
    const headerLayer = layer(nativeHeader);
    // Equal layers left the winner to document order, and the header — rendered
    // after the chrome — covered every control in the stage's top row. The native
    // header takes the higher of the two ranks, so the chrome's single rank has
    // to clear that one.
    expect(chromeLayer).toBeGreaterThan(headerLayer);
    // The controls at the window's corner come first in the document, so they
    // also have to clear the chrome, which paints a row of its own at phone width.
    expect(layer(controls)).toBeGreaterThan(chromeLayer);
  });

  it("hides native pane tabs while a reader rail replaces the workspace", () => {
    const readerHeader =
      /html\[data-octant-native-host="true"\]\s+\.primary-workspace-layer:has\(([\s\S]*?)\)\s+\.workspace-pane__header\s*\{([^}]*)\}/.exec(
        styles,
      );
    expect(readerHeader, "missing native reader header rule").not.toBeNull();

    expect(readerHeader?.[2]).toContain("visibility: hidden;");
    expect(readerHeader?.[2]).toContain("pointer-events: none;");

    // Every rail layer the renderer can mount must be inside :has(...). A rail
    // class the rule does not list lets the pane tab bleed through its top edge
    // on native windows, which is the defect this rule exists to prevent.
    const railSource = readFileSync(
      resolve(process.cwd(), "src/shell/WorkspaceRailLayers.tsx"),
      "utf8",
    );
    const railClasses = [
      ...new Set(
        [...railSource.matchAll(/className="(rail-placeholder|[a-z-]+-layer)"/g)].map(
          (match) => match[1] ?? "",
        ),
      ),
    ];
    expect(railClasses).toEqual(
      expect.arrayContaining([
        "rail-placeholder",
        "inbox-layer",
        "code-board-layer",
        "archive-layer",
        "artifact-library-layer",
        "automation-center-layer",
        "agents-center-layer",
      ]),
    );
    const covered = (readerHeader?.[1] ?? "")
      .split(",")
      .map((selector) => selector.trim().replace(/^>\s*\./u, ""));
    expect(covered).toEqual(expect.arrayContaining(railClasses));
  });

  it("leaves native dragging to the shell's window-row layer so pointer controls have no nested drag region", () => {
    const { container } = render(
      <WindowChrome activeSurface="Welcome to Code" material="opaque" />,
    );

    expect(container.firstChild).toHaveClass("window-chrome--material-opaque");
    expect(container.firstChild).not.toHaveClass("window-drag-region");
    expect(cssRule(".shell-frame > .window-chrome")).not.toContain(
      "top: calc(var(--oct-space-2) + 4px);",
    );
    expect(container.querySelector(".window-chrome__drag-space")).not.toHaveClass(
      "window-drag-region",
    );
    expect(cssRule(".window-chrome__drag-space")).toContain("pointer-events: none;");
    expect(container.querySelectorAll(".window-drag-region")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Minimize window" })).not.toBeInTheDocument();
  });
});
