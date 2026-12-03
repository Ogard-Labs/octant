import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WindowChrome } from "./WindowChrome";
import type { OctantHostBridge } from "./hostBridge";

function hostBridge(): OctantHostBridge {
  return {
    clearProviderCredential: vi.fn(),
    close: vi.fn(),
    maximizeOrRestore: vi.fn(),
    minimize: vi.fn(),
    projectWindowCapability: "C".repeat(43),
    providerCredentialStatus: vi.fn(async () => "missing" as const),
    resetBounds: vi.fn(),
    selectProjectRoot: vi.fn(),
    setProviderCredential: vi.fn(),
    addProviderApiKey: vi.fn(),
    listProviderApiKeys: vi.fn(async () => []),
    renameProviderApiKey: vi.fn(),
    replaceProviderApiKey: vi.fn(),
    removeProviderApiKey: vi.fn(),
    setActiveProviderApiKey: vi.fn(),
    moveProviderApiKey: vi.fn(),
    setSidebarMaterialPreference: vi.fn(),
    subscribeResolvedMaterial: vi.fn(() => () => undefined),
  };
}

it("moves the Nightly identity into the collapsed window's measured leading controls", () => {
  const { container, rerender, props } = renderChrome({
    hostBridge: {
      ...hostBridge(),
      applicationIdentity: { flavor: "nightly", productName: "Octant Nightly" },
    },
    onExpandSidebar: vi.fn(),
  });
  const identity = screen.getByLabelText("Octant Nightly");
  expect(container.querySelector(".window-chrome__leading")).toContainElement(identity);
  expect(identity.querySelector("button, a, [tabindex]")).toBeNull();
  const { onExpandSidebar: _expand, ...expanded } = props;
  rerender(<WindowChrome {...expanded} />);
  expect(screen.queryByLabelText("Octant Nightly")).not.toBeInTheDocument();
});

it("offers a slot for the focused pane's tool buttons at its end in a wide window, and none in a narrow one", () => {
  const wide = renderChrome();
  const slot = wide.container.querySelector(".window-chrome__pane-tools");
  expect(slot).not.toBeNull();
  // Last in the trailing cluster: nothing that comes and goes beside the row
  // stands between it and the bar's end, so nothing moves it.
  expect(wide.container.querySelector(".window-chrome__trailing")?.lastElementChild).toBe(slot);
  wide.unmount();

  const narrow = renderChrome({ isNarrow: true });
  expect(narrow.container.querySelector(".window-chrome__pane-tools")).toBeNull();
});

function renderChrome(overrides: Partial<React.ComponentProps<typeof WindowChrome>> = {}) {
  const props: React.ComponentProps<typeof WindowChrome> = {
    activeSurface: "Welcome to Code",
    dockAvailable: false,
    dockExpanded: false,
    dockLabel: "Right sidebar",
    hostBridge: hostBridge(),
    isNarrow: false,
    material: "opaque",
    onToggleDock: vi.fn(),
    ...overrides,
  };
  return { ...render(<WindowChrome {...props} />), props };
}

it("keeps every control of the trailing cluster no-drag on its own box", () => {
  const { container } = renderChrome({ dockAvailable: true, isNarrow: true });
  const cluster = container.querySelector(".window-chrome__trailing");
  const buttons = [...(cluster?.querySelectorAll("button") ?? [])];
  expect(buttons.length).toBeGreaterThan(0);
  // The dock header's drag rectangles come later in the document and would
  // outrank a no-drag rectangle that only an ancestor supplied.
  for (const button of buttons) expect(button.closest(".window-no-drag")).not.toBeNull();
});

const rootStyles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8")
  .replace('@import "./styles/shell.css";', "")
  .replace('@import "./styles/chat.css";', "")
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
  it("offers Back and Forward beside Show sidebar while the sidebar is hidden, off at either end", async () => {
    const user = userEvent.setup();
    const history = {
      canGoBack: true,
      canGoForward: false,
      goBack: vi.fn(),
      goForward: vi.fn(),
    };
    renderChrome({ history, onExpandSidebar: vi.fn() });

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(history.goBack).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
  });

  it("keeps creating a thread reachable beside the sidebar recovery control", async () => {
    const user = userEvent.setup();
    const onNewThread = vi.fn();
    renderChrome({
      onExpandSidebar: vi.fn(),
      onNewThread,
    });

    const button = screen.getByRole("button", { name: "New thread" });
    expect(button).toHaveClass("window-chrome__new-thread");
    await user.click(button);
    expect(onNewThread).toHaveBeenCalledOnce();
  });

  it("keeps development authentication out of the working chrome", () => {
    render(
      <WindowChrome
        activeSurface="Chat"
        dockAvailable={false}
        dockExpanded={false}
        dockLabel="Utility dock"
        isNarrow={false}
        material="opaque"
        onToggleDock={() => undefined}
      />,
    );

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
    // The clusters stand on the sheet's top row: 4px down and one 36px header
    // tall, so their 28px controls share the headers' centreline (y 22), which
    // is the Mac window buttons' own.
    expect(cssRule(".shell-frame > .window-chrome")).toContain("height: var(--oct-pane-header-h);");
    expect(cssRule(".shell-frame > .window-chrome")).toContain(
      "top: var(--octant-panel-gap, 0px);",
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
    // "On" is a control pressed into the band, not the pointed-at wash: a
    // toggle that was on looked like one being hovered.
    // A tool button that is pressed and the dock toggle that is on share the
    // one rule, so the two cannot drift into two looks.
    const pressed = cssRule('.window-chrome__button[data-dock-tools-shown="true"]');
    expect(pressed).toContain("background: var(--octant-control);");
    expect(pressed).not.toContain("box-shadow");
    expect(shellStyles).toMatch(
      /\.window-chrome__button\[aria-expanded="true"\],\s*\.window-chrome__button\[aria-pressed="true"\],\s*\.window-chrome__button\[data-dock-tools-shown="true"\] \{/,
    );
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

  it("keeps shell separators and authority notices visually quiet", () => {
    expect(cssRule(".workspace-split")).toContain("background: transparent;");
    expect(cssRule(".workspace-split__resize")).toContain("background: transparent;");
    expect(cssRule(".workspace-split__resize::before")).toContain(
      "background: var(--octant-border);",
    );
    expect(cssRule(".workspace-cross-context-banner")).toContain("box-shadow: none;");
    expect(cssRule(".workspace-cross-context-banner")).toContain(
      "background: var(--octant-floating);",
    );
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
    // The Project header is a quiet section label, so its active state is
    // carried by ink alone rather than a filled chip.
    expect(cssRule('.project-row[data-active="true"]')).toContain("color: var(--oct-fg);");
    expect(cssRule('.project-row[data-active="true"]')).not.toMatch(/accent|purple|background/i);
    expect(styles).not.toMatch(/\.project-row__mark\[data-type=/);
  });

  it("keeps sidebar recovery and pane-tab controls aligned to compact hit targets", () => {
    expect(cssRule(".sidebar__traffic-light-space")).toContain(
      "flex: 0 0 var(--octant-native-traffic-light-leading-width, 74px);",
    );
    expect(cssRule(".sidebar__native-collapse")).toContain("top: 0;");
    // This used to pin `background: var(--oct-surface-muted)`, a token nothing
    // defined, so the control has always drawn clear. It stays outlined.
    expect(cssRule(".window-chrome__new-thread")).toContain("border-color: var(--oct-border);");
    expect(cssRule(".window-chrome__new-thread")).not.toContain("--oct-surface-muted");
    expect(cssRule(".workspace-pane__provider")).toContain("width: 14px;");
  });

  it("names a Project in the primary ink and reserves status ink for active work", () => {
    const projectName = cssRule(".project-row__copy > span");
    expect(projectName).toContain("font-family: var(--oct-font-display);");
    // A Project's name is the text size at medium weight in the primary ink,
    // the same weight as the thread titles filed under it.
    expect(projectName).toContain("color: var(--oct-fg);");
    expect(projectName).toContain("font-weight: var(--oct-weight-medium);");
    expect(projectName).not.toMatch(/text-transform|letter-spacing|mono/);
    // A thread row spends colour on its state mark and the Project's mark only:
    // a running turn's spinner and age take the accent, a wait on the person
    // the warning tone, and the title is the strongest ink in the row.
    expect(cssRule('.sidebar-navigation__thread-state[data-activity="working"]')).toContain(
      "var(--octant-accent-text)",
    );
    expect(cssRule('.sidebar-navigation__thread-state[data-activity="attention"]')).toContain(
      "var(--oct-warn-fg)",
    );
    expect(cssRule(".sidebar-navigation__thread-title")).toContain("color: var(--oct-fg);");
    expect(cssRule(".sidebar-navigation__thread-title")).toContain(
      "font-weight: var(--oct-weight-medium);",
    );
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

  it("shows an empty Project section's add control without waiting for a hover", () => {
    const revealed = cssRule(
      '.project-section[data-empty="true"] .project-section__header-actions',
    );
    expect(revealed).toContain("opacity: 1;");
    // With Projects present the controls stay hover-only, but keep their
    // width while hidden, so the list tools beside them never slide.
    const resting = cssRule(".project-section__header-actions");
    expect(resting).toContain("opacity: 0;");
    expect(resting).not.toContain("width: 0;");
    // The host is a select when there is more than one, and a select sets its
    // own size, so the tray's size has to name it too.
    expect(styles).toMatch(
      /\.composer-tray \.host-selector__select,\s*\.draft-thread__context-strip \.host-selector__select \{\s*font-size: var\(--oct-text-xs\);/,
    );
  });

  it("keeps collapsed Projects in a compact folder list", () => {
    // Three levels, ordered: rows inside a Project, then Projects, then the
    // sections a hairline divides. A folder row already has the navigation
    // row height, so another block margin leaves collapsed folders floating
    // apart and makes the sidebar feel like a sparse stack of cards.
    const rows = cssRule(".project-threads");
    const projects = cssRule(".project-block + .project-block");
    const sections = cssRule(".project-section + .project-section");

    // Rows and collapsed folder rows sit flush; the section boundary is what
    // the eye finds when a larger separation is needed.
    expect(rows).toContain("gap: 0;");
    expect(projects).toContain("margin-top: 0;");
    expect(sections).toContain("border-top: 1px solid var(--oct-hairline);");

    // A closed folder has no child rows to separate from its neighbours, so
    // it uses a 28px header rhythm instead of spending the full thread-row
    // height on an empty branch of the tree.
    const closedProject = cssRule('.project-row[data-folder-state="closed"]');
    expect(closedProject).toContain("min-height: calc(var(--oct-nav-row-h) - var(--oct-space-1));");
    const closedProjectSelect = cssRule(
      '.project-row[data-folder-state="closed"] .project-row__select',
    );
    expect(closedProjectSelect).toContain(
      "min-height: calc(var(--oct-nav-row-h) - var(--oct-space-1));",
    );
    const touchFolderRules = atRuleBlock(
      "@media (pointer: coarse), (max-width: 560px)",
      projectStyles,
    );
    expect(touchFolderRules).toContain('.project-row[data-folder-state="closed"]');
    expect(touchFolderRules).toContain("min-height: 44px;");

    // The nested list is a folder child: a small inset and rail make that
    // relationship visible without giving every thread its own card.
    const nestedRows = cssRule(".project-block > .project-threads");
    expect(nestedRows).toContain("padding-inline-start: var(--oct-space-2);");
    expect(nestedRows).toContain("margin-inline-start: var(--oct-space-2);");
    expect(nestedRows).toContain("border-inline-start: 1px solid var(--oct-hairline);");

    // Folding is a navigation aid, so its control should recede below a
    // normal thread row while remaining keyboard reachable.
    const more = cssRule(".project-threads__more");
    expect(more).toContain("min-height: var(--oct-space-6);");
    expect(more).toContain("font-size: var(--oct-text-xs);");
    // It recedes by its role colour alone: a dimmed meta ink fell under 4.5:1.
    expect(more).toContain("color: var(--oct-meta);");
    expect(more).not.toContain("opacity");

    // Project actions are available on hover/focus, not as permanent noise
    // beside every folder.
    const projectActions = cssRule(".project-row__action--icon");
    expect(projectActions).toContain("width: 0;");
    expect(projectActions).toContain("opacity: 0;");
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
    expect(cssRule(":root")).toContain("--octant-border: #303030;");
    expect(cssRule(":root")).toContain("--octant-border-strong: #4d4d4d;");
    expect(cssRule(".sidebar__native-leading")).not.toMatch(/background|border|box-shadow/);
    // The controls beside the window buttons stand in the window row, over the
    // ground: 40px tall with the inset above them, so they centre where the
    // sheet's headers do.
    expect(cssRule(".sidebar__native-leading")).toContain("height: var(--oct-window-row-h);");
    expect(cssRule(".sidebar__native-leading")).toContain("flex: 0 0 var(--oct-window-row-h);");
    expect(cssRule(".sidebar__native-leading")).toContain(
      "padding: var(--octant-panel-gap, 0px) var(--oct-space-3) 0;",
    );
    expect(
      cssRule(".shell--rail-beside.shell-frame > .sidebar .sidebar__native-leading"),
    ).toContain("padding-left: max(");

    expect(cssRule(".new-project", 1)).toContain("color: var(--octant-text-primary);");
    expect(cssRule(".new-project", 1)).toContain("background: transparent;");
    expect(cssRule(".new-project:hover")).toContain("background: var(--octant-control-hover);");
    expect(cssRule(".new-project--subtle")).toContain("color: var(--octant-text-muted);");
    expect(cssRule(".new-project--subtle")).toContain("font-weight: 400;");
    expect(cssRule(".new-project--subtle:hover")).toContain("color: var(--octant-text-secondary);");
  });

  it("keeps the pane's title band free of a parked actions button", () => {
    // A pane's actions moved to right-click over its header. The band is also
    // the window's drag handle, and a button parked in every pane at all times
    // spent that scarce width on actions taken rarely.
    expect(styles).not.toMatch(/\.workspace-pane-actions/);
  });

  it("keeps reduced transparency independent from increased contrast", () => {
    const reducedTransparency = atRuleBlock("@media (prefers-reduced-transparency: reduce)");
    const increasedContrast = increasedContrastRules();

    expect(styles).not.toContain("prefers-contrast");
    // The frame and the sheet are painted from three surfaces on the shell
    // root, so reduced transparency makes those opaque rather than
    // repainting each column.
    expect(reducedTransparency).toContain(
      ":is(.shell, .shell.shell--material-translucent[data-octant-sidebar-vibrancy])",
    );
    expect(reducedTransparency).toContain("--octant-window-surface: var(--octant-ground-opaque);");
    expect(reducedTransparency).toContain("--octant-sheet-surface: var(--octant-workspace);");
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
    expect(increasedContrast).toContain("background: var(--octant-control-hover);");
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
      "width: min(var(--octant-dialog-width, 420px), calc(100vw - 48px))",
    );
    // The shared dialog recipe caps every popup at max-w-lg, so a width alone
    // is a request the recipe overrules. Both properties, or a dialog that asks
    // to be wide silently is not.
    expect(cssRule(".octant-dialog__popup")).toContain(
      "max-width: min(var(--octant-dialog-width, 420px), calc(100vw - 48px))",
    );
    // The dialog's paint (fill, corner, shadow) is the shared float rule in
    // components.css; sizing is all this rule keeps.
    expect(cssRule(".octant-dialog__popup")).not.toContain("border-radius");
    expect(cssRule(".octant-dialog__popup")).not.toContain("height: 100%");
    expect(cssRule(".octant-dialog__popup")).not.toContain("border-left: 1px solid");
    // The wash behind a modal is the system scrim token rather than a literal.
    expect(cssRule(".octant-dialog__backdrop")).toContain("var(--oct-scrim)");
    expect(cssRule(".project-dialog")).toContain("width: min(100%, 380px)");
    expect(cssRule(".project-dialog")).toContain("padding: var(--oct-space-4)");
    expect(cssRule(".project-dialog h1")).toContain("font-size: var(--oct-text-base)");
  });

  it("gives every popup one lit edge and the floating fill", () => {
    // The overlay shadow carries the popup's whole edge in both themes: one
    // hairline outside it and one soft drop. A popup that also set a border
    // showed two edges, and the strong border made a menu's heavier than a
    // dialog's.
    const overlays = [...styles.matchAll(/--octant-shadow-overlay:\s*([^;]+);/g)].map(
      (match) => match[1] ?? "",
    );
    expect(overlays.length).toBeGreaterThanOrEqual(2);
    for (const overlay of overlays) {
      expect(overlay).not.toContain("inset");
      expect(overlay).toMatch(/^0 0 0 1px rgb\(/);
      expect(overlay).not.toContain("--octant-border-strong");
    }
    // A sheet's loading state is on the sheet's own fill and in its own box:
    // the page colour at the window's height was a black panel in Settings'
    // sheet while it loaded.
    const sheetBoundary = cssRule(".octant-sheet__popup .shell-boundary");
    expect(sheetBoundary).toContain("background: transparent;");
    expect(sheetBoundary).toContain("min-height: 0;");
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
    // The Environment is a flat list: its head has no card fill and no ring, and
    // the muted path after the project's name is the only thing in the line that
    // is not the name.
    expect(cssRule(".thread-environment-dock__header")).not.toMatch(/background|border/);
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
    expect(increasedContrastRules()).toContain(".environment-checkout");
    const environmentContrast = increasedContrastRules(environmentStyles);
    expect(environmentContrast).toMatch(/\.environment-card\s+\+\s+\.environment-card/);
    expect(
      cssRule('html[data-octant-increased-contrast="true"] .project-row[data-active="true"]'),
    ).toContain("background: var(--octant-control-hover);");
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
    expect(cssRule(".shell--sidebar-collapsed .workspace-pane__header")).toContain(
      "--pane-header-start: var(--octant-window-chrome-leading-width",
    );
    // The mark is the pane's header row, and only in a split: as a fill of the
    // whole pane it covered the sheet under a page that paints none of its own.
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
    expect(cssRule(".environment-git-group__error")).toContain("color: var(--oct-muted);");
    expect(cssRule(".environment-git-group__error")).not.toMatch(/warn|yellow/i);
    expect(styles).not.toContain(".thread-environment-disclosure");
    expect(styles).not.toContain(".thread-environment-summary");
  });

  it("keeps a thread row's trailing slots fixed while its actions show, and bounds the context menu", () => {
    // DESIGN.md principle 7: hovering a row moved the provider mark left and
    // narrowed the title. The end of the row is [title] [age or actions, 50px]
    // [provider mark] at rest and on hover, so no hover rule may add padding.
    const row = ".sidebar-navigation__thread-row:has(.sidebar-navigation__thread-actions)";
    for (const shown of [
      ":hover",
      ":focus-within",
      ':has([aria-expanded="true"])',
      ":has([data-popup-open])",
    ]) {
      expect(styles).not.toContain(`${row}${shown}\n  > .sidebar-navigation__thread {`);
    }
    expect(
      cssRule(`${row} :is(.sidebar-navigation__thread-when, .sidebar-navigation__thread-state)`),
    ).toContain("inline-size: 50px;");
    expect(cssRule(".sidebar-navigation__thread-actions")).toContain("right: 40px;");
    // At rest the only room kept is for the one always-visible overflow action
    // on a coarse pointer.
    // At rest the only room kept is for the one always-visible overflow action
    // on a coarse pointer.
    expect(cssRule(`${row} > .sidebar-navigation__thread`)).not.toContain("56px");
    expect(cssRule(".sidebar-navigation__thread")).toContain(
      "padding-inline: var(--oct-nav-inset);",
    );
    expect(cssRule(".project-threads")).toContain("padding-left: 0;");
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
    // One action shows there, always. The hover and focus rules above are more
    // specific than the plain row rule, so they are restated at 32px; left at
    // 56px a tapped row lost a column of its title.
    expect(coarse).toMatch(
      /:focus-within\s*>\s*\.sidebar-navigation__thread,[\s\S]*?padding-inline-end: 32px;/,
    );
    // The fork mark stands left of the status, which stands left of that action.
    expect(coarse).toMatch(/\.sidebar-navigation__thread-lineage \{\s*right: 50px;/);
  });

  it("lets the native window glass through one window surface under an integrated titlebar", () => {
    // The page is transparent in the desktop window in every state, macOS full
    // screen included, where the titlebar inset's mark drops.
    expect(cssRule('html[data-octant-desktop-window="true"]')).toContain(
      "background: transparent;",
    );
    expect(cssRule(".shell.shell-frame")).toContain("background: var(--octant-window-surface);");
    expect(cssRule(".shell.shell--material-translucent")).toContain(
      "--octant-window-surface: var(--octant-workspace-translucent);",
    );
    expect(cssRule(".shell.shell--material-translucent")).toContain(
      "--octant-panel-surface: var(--octant-sheet-veil);",
    );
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
    // The dock's own surface would cover its sheet piece.
    expect(cssRule(".shell-frame .right-utility-dock__surface")).toContain(
      "background: transparent;",
    );
    // The stage piece sits below the ground, so the shell holds its own level.
    expect(cssRule(".shell.shell-frame", 1)).toContain("isolation: isolate;");
  });

  it("lays a veil over the application ground behind a thread or a page, its header row included", () => {
    const flattened = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    // The header is the sheet's own top row now, so the veil runs from the
    // sheet's top edge: started under the row it drew the row as a band.
    const veil =
      /\{ --octant-thread-veil: var\(--octant-veil-surface, var\(--octant-sheet-page\)\); ([^}]*)\}/.exec(
        flattened,
      )?.[1] ?? "";
    expect(veil).toContain("background: var(--octant-thread-veil);");
    // A destination page clips what scrolls under the top row, so its column
    // lays the veil: on the page itself the clip would take the row out of it.
    expect(flattened).toMatch(
      /\.shell--app-backdrop\.shell-frame :is\( \.workspace-pane:not\([^)]*\), \.primary-workspace-layer:has\( > :is\(/,
    );
    // Opaque unless transparency is allowed; then the ground shows faintly.
    // It takes the sheet's own colour, so the veil is not a darker slab on it.
    // Under Glass the sheet is clear, so the veil is the window's one coat.
    expect(flattened).toContain(
      "--octant-thread-veil: color-mix( in srgb, var(--octant-veil-surface, var(--octant-sheet-page)) var(--octant-reading-surface-keep, 94%), transparent );",
    );
    // The thread's own container stays clear under the veil and under Glass,
    // or it paints a solid slab over both.
    expect(flattened).toContain(
      ".shell--material-translucent.shell-frame .workspace-pane :is(.chat-workspace, .work-thread-workspace, .code-thread-workspace) { background: transparent; }",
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
      /\.shell--app-backdrop\.shell-frame :is\( (\.workspace-pane:not\([^)]*\), \.primary-workspace-layer:has\( > :is\([^)]*\) \)) \) \{ --octant-thread-veil: var\(--octant-veil-surface, var\(--octant-sheet-page\)\);/.exec(
        flattened,
      )?.[1] ?? "";
    expect(veiled).toContain(
      '.workspace-pane:not([data-surface-kind="welcome"], [data-surface-kind="draft-thread"])',
    );
    for (const layer of [...layers, "projects-page-layer"]) {
      expect(veiled, `${layer ?? ""} draws its text on the ground`).toContain(`.${layer ?? ""}`);
    }
  });

  it("keeps glass on input surfaces over a ground and washes under window glass, without enclosing agent replies", () => {
    const systemStyles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    const ground =
      systemStyles.match(
        /\.shell--app-backdrop:not\(\.shell--material-translucent\) :is\(\.turn-user \.bubble, \.composer:not\(\.composer--carded\)\) \{([^}]*)\}/,
      )?.[1] ?? "";
    // The floor goes under the tint, as on Zen's cards: without it body text
    // over a white photo falls under 3:1.
    expect(ground).toContain("background-color: var(--oct-glass-floor);");
    expect(ground).toContain("background-image: linear-gradient(var(--oct-glass-thick)");
    expect(ground).toContain("backdrop-filter: blur(var(--oct-glass-blur-thick))");
    expect(systemStyles).not.toMatch(/\.composer-frame[^{]*\{[^}]*(background|box-shadow)/);
    // Under window glass the box is the control wash and the message and notice
    // are the card wash, none with a blur.
    expect(systemStyles).toMatch(
      /\.shell--material-translucent :is\(\.thread-composer__surface, \.composer:not\(\.composer--carded\)\) \{ background: var\(--octant-control\); backdrop-filter: none;/,
    );
    expect(systemStyles).toMatch(
      /\.shell--material-translucent \.turn-user \.bubble \{ background: var\(--octant-card\); backdrop-filter: none;/,
    );
  });

  it("draws every thread, start screen, page and tool on the sheet's own colour, with no fill that starts under the top row", () => {
    // Each painted a page colour of its own below the header row: a thread at
    // #1a1a1a and a start screen at #151515 under a #1e1e1e row drew the row as
    // a band, and a page darker than the ground turned the sheet inside out.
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
      "chat-workspace",
      "work-thread-workspace",
      "code-thread-workspace",
      "draft-thread",
      "chat-welcome",
      "work-composer-adapter",
      "code-composer-adapter",
      "browser-workspace",
      "code-delivery-pane",
      "code-diff-pane",
    ]) {
      expect(cleared.trim().split(", "), `${fill ?? ""} paints its own page`).toContain(
        `.${fill ?? ""}`,
      );
    }
    // A page header that fills once something scrolls under it takes the same
    // colour, opaque in every material.
    expect(flattened).toContain("background-color: var(--oct-surface-header-fill);");
    expect(flattened).toMatch(
      /\.shell-frame \.primary-workspace-layer \{ --oct-surface-header-fill: var\(--octant-sheet-page\); \}/,
    );
    expect(flattened).toMatch(
      /\.shell-frame \.primary-workspace-layer \.pr-detail__bar \{ background: var\(--octant-sheet-page\); \}/,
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
      ".chat-welcome",
      ".work-composer-adapter",
      ".code-composer-adapter",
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

  it("draws no panel toggle in the wide title bar, because every tool opens from the thread header", () => {
    renderChrome({ dockAvailable: true });
    expect(screen.queryByRole("button", { name: /bottom panel/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Right sidebar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("toolbar", { name: "Tools" })).not.toBeInTheDocument();
  });

  it("moves the single utility dock action into narrow disclosure", async () => {
    const user = userEvent.setup();
    const { props } = renderChrome({
      dockAvailable: true,
      isNarrow: true,
    });
    const overflow = screen.getByRole("button", { name: "More window actions" });
    expect(overflow).toHaveAttribute("data-dock-opener", "true");

    await user.click(overflow);
    const dock = screen.getByRole("button", { name: "Open Right sidebar" });
    expect(dock).toHaveAttribute("aria-expanded", "false");
    expect(dock).toHaveAttribute("aria-controls", "right-utility-dock");
    dock.focus();
    await user.keyboard("{Enter}");

    expect(props.onToggleDock).toHaveBeenCalledWith(overflow);
    expect(overflow).toHaveAttribute("aria-expanded", "false");
    expect(overflow).toHaveFocus();
  });

  it("keeps workspace actions quiet without duplicating sidebar identity or the page title", () => {
    const bridge = hostBridge();
    const { container } = renderChrome({ hostBridge: bridge });

    expect(container.querySelector("[data-traffic-light-safe-space]")).not.toBeInTheDocument();
    expect(container.querySelector(".window-chrome__leading")).not.toBeInTheDocument();
    expect(container.querySelector(".window-chrome__brand")).not.toBeInTheDocument();
    expect(container.querySelector(".window-chrome__identity")).not.toBeInTheDocument();
    expect(screen.queryByText("Welcome to Code")).not.toBeInTheDocument();
    expect(screen.getByRole("banner")).toHaveAccessibleName(
      "Workspace actions for Welcome to Code",
    );
    expect(container.querySelector(".window-chrome__trailing")).toHaveClass("window-no-drag");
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
    expect(bridge.resetBounds).not.toHaveBeenCalled();
  });

  it("uses disclosure keyboard behavior for narrow overflow actions", async () => {
    const user = userEvent.setup();
    const { container, props } = renderChrome({ isNarrow: true, dockAvailable: true });

    expect(screen.queryByRole("button", { name: "Open Zen" })).not.toBeInTheDocument();

    const overflow = screen.getByRole("button", { name: "More window actions" });
    expect(overflow).toHaveAttribute("aria-expanded", "false");
    expect(overflow).not.toHaveAttribute("aria-haspopup");
    expect(overflow).toHaveClass("window-no-drag");
    await user.click(overflow);

    expect(overflow).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(container.querySelector(".window-chrome__disclosure")).toBeInTheDocument();
    const openDock = screen.getByRole("button", { name: "Open Right sidebar" });
    expect(openDock).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(overflow).toHaveAttribute("aria-expanded", "false");
    expect(overflow).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Open Right sidebar" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(props.onToggleDock).toHaveBeenCalledOnce();
    expect(overflow).toHaveAttribute("aria-expanded", "false");
    expect(overflow).toHaveFocus();
  });

  it("resets disclosure state and focus across narrow-wide-narrow transitions", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderChrome({ isNarrow: true, dockAvailable: true });

    await user.click(screen.getByRole("button", { name: "More window actions" }));
    expect(screen.getByRole("button", { name: "Open Right sidebar" })).toHaveFocus();

    rerender(<WindowChrome {...props} isNarrow={false} />);
    expect(screen.queryByRole("button", { name: "More window actions" })).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();

    rerender(<WindowChrome {...props} isNarrow />);
    const overflow = screen.getByRole("button", { name: "More window actions" });
    expect(overflow).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Open Right sidebar" })).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();

    overflow.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Open Right sidebar" })).toHaveFocus();
  });

  it("keeps the browser sidebar opener clear of native titlebar spacing", async () => {
    const user = userEvent.setup();
    const onExpandSidebar = vi.fn();
    const { container } = renderChrome({ onExpandSidebar });

    const leading = container.querySelector(".window-chrome__leading");
    const opener = screen.getByRole("button", { name: "Show sidebar" });

    expect(leading).toHaveClass("window-no-drag", "window-chrome__leading--browser");
    expect(leading).toContainElement(opener);
    // Native and browser openers are the same 28px rail control now that the
    // chrome is the full title rail; the browser no longer needs its own size.
    expect(cssRule(".window-chrome__leading .window-chrome__button")).toContain(
      "width: var(--oct-rail-button-h);",
    );
    expect(leading?.querySelector(".window-chrome__traffic-light-space")).not.toBeInTheDocument();
    await user.click(opener);
    expect(onExpandSidebar).toHaveBeenCalledOnce();
  });

  it("reserves traffic-light space for the native sidebar opener", () => {
    const { container } = renderChrome({ nativeTitlebarInset: true, onExpandSidebar: vi.fn() });

    const leading = container.querySelector(".window-chrome__leading");
    expect(leading).not.toHaveClass("window-chrome__leading--browser");
    expect(leading?.querySelector(".window-chrome__traffic-light-space")).toBeInTheDocument();
    expect(cssRule(".window-chrome__traffic-light-space")).toContain(
      "flex: 0 0 var(--octant-native-traffic-light-leading-width, 74px);",
    );
  });

  it("reserves the leading band for the controls that replace a collapsed sidebar", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const width = this.classList.contains("window-chrome__leading") ? 148 : 0;
        return {
          width,
          height: 0,
          top: 0,
          left: 0,
          right: width,
          bottom: 0,
          x: 0,
          y: 0,
        } as DOMRect;
      },
    );

    const surface = document.createElement("div");
    surface.className = "shell-frame";
    document.body.appendChild(surface);
    const { unmount } = render(
      <WindowChrome
        activeSurface="Welcome to Code"
        dockAvailable={false}
        dockExpanded={false}
        dockLabel="Right sidebar"
        isNarrow={false}
        material="opaque"
        onExpandSidebar={vi.fn()}
        onToggleDock={vi.fn()}
      />,
      { container: surface.appendChild(document.createElement("div")) },
    );

    // Measured, not assumed: a constant narrower than the traffic lights plus
    // Show sidebar plus New thread drew the pane tab over them.
    expect(surface.style.getPropertyValue("--octant-window-chrome-leading-width")).toBe("148px");

    unmount();
    surface.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("measures the leading band when a collapsing sidebar first renders it", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const width = this.classList.contains("window-chrome__leading") ? 148 : 0;
        return {
          width,
          height: 0,
          top: 0,
          left: 0,
          right: width,
          bottom: 0,
          x: 0,
          y: 0,
        } as DOMRect;
      },
    );

    const surface = document.createElement("div");
    surface.className = "shell-frame";
    document.body.appendChild(surface);
    const container = surface.appendChild(document.createElement("div"));
    const chrome = (onExpandSidebar?: () => void) => (
      <WindowChrome
        activeSurface="Welcome to Code"
        dockAvailable={false}
        dockExpanded={false}
        dockLabel="Right sidebar"
        isNarrow={false}
        material="opaque"
        {...(onExpandSidebar === undefined ? {} : { onExpandSidebar })}
        onToggleDock={vi.fn()}
      />
    );

    // The cluster does not exist until the sidebar collapses, so the measurement
    // has to start when it mounts rather than when the chrome first renders.
    const { rerender, unmount } = render(chrome(), { container });
    expect(surface.style.getPropertyValue("--octant-window-chrome-leading-width")).toBe("");

    rerender(chrome(vi.fn()));
    expect(surface.style.getPropertyValue("--octant-window-chrome-leading-width")).toBe("148px");

    // Expanding the sidebar takes the cluster away; the reserve goes with it.
    rerender(chrome());
    expect(surface.style.getPropertyValue("--octant-window-chrome-leading-width")).toBe("");

    unmount();
    surface.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("drops the reserve on unmount even where ResizeObserver is unavailable", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const width = this.classList.contains("window-chrome__trailing") ? 96 : 0;
        return {
          width,
          height: 0,
          top: 0,
          left: 0,
          right: width,
          bottom: 0,
          x: 0,
          y: 0,
        } as DOMRect;
      },
    );

    const surface = document.createElement("div");
    surface.className = "shell-frame";
    document.body.appendChild(surface);
    const { unmount } = render(
      <WindowChrome
        activeSurface="Welcome to Code"
        dockAvailable
        dockExpanded={false}
        dockLabel="Right sidebar"
        isNarrow={false}
        material="opaque"
        onToggleDock={vi.fn()}
      />,
      { container: surface.appendChild(document.createElement("div")) },
    );
    expect(surface.style.getPropertyValue("--octant-window-chrome-reserved-width")).toBe("96px");

    // Without an observer there is nothing to disconnect, but the reserve still
    // describes a cluster that is gone.
    unmount();
    expect(surface.style.getPropertyValue("--octant-window-chrome-reserved-width")).toBe("");

    surface.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("ends the pane header's box before the window controls instead of padding it", () => {
    const header = cssRule(".workspace-pane__header");
    // Padding stays inside the header's border box, so a padded reserve still
    // won the hit test over every control in this row and swallowed the click.
    expect(header).toContain("margin-right: var(--octant-window-chrome-reserved-width");
    expect(header).not.toMatch(/padding:[^;]*--octant-window-chrome-reserved-width/);
  });

  it("lets split close controls reach their pane edge wherever window controls are absent", () => {
    expect(cssRule(".workspace-pane__close")).toContain("margin-inline-start: auto");
    expect(
      cssRule(
        '.workspace-split[data-orientation="horizontal"] > :first-child .workspace-pane__header',
      ),
    ).toContain("margin-right: 0");
    expect(
      cssRule(
        '.workspace-split[data-orientation="vertical"] > :last-child .workspace-pane__header',
      ),
    ).toContain("margin-right: 0");
    expect(cssRule(".shell--wide-context-open .workspace-pane__header")).toContain(
      "margin-right: 0",
    );
  });

  it("keeps the leading split title clear of native controls when navigation is collapsed", () => {
    const nativeCollapsed = cssRule(
      'html[data-octant-native-host="true"] .shell--sidebar-collapsed .workspace-pane__header',
    );
    expect(nativeCollapsed).toContain(
      "--pane-header-start: var(--octant-window-chrome-leading-width",
    );
    expect(
      cssRule(
        '.shell--sidebar-collapsed .workspace-split[data-orientation="horizontal"] > :last-child .workspace-pane__header',
      ),
    ).toContain("--pane-header-start: var(--oct-space-3)");
  });

  it("keeps the window controls above the pane header rather than tied with it", () => {
    const chrome = cssRule(".shell-frame > .window-chrome");
    const nativeHeader = atRuleBlock(
      'html[data-octant-native-host="true"] .workspace-pane__header',
    );
    const chromeLayer = Number(/z-index:\s*(\d+)/.exec(chrome)?.[1] ?? "0");
    const headerLayer = Number(/z-index:\s*(\d+)/.exec(nativeHeader)?.[1] ?? "0");
    // Equal layers left the winner to document order, and the header — rendered
    // after the chrome — covered every control in the title band. The native
    // header takes the higher of the two ranks, so the chrome's single rank has
    // to clear that one.
    expect(chromeLayer).toBeGreaterThan(headerLayer);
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

  it("leaves native dragging to the shell's band layer so pointer controls have no nested drag region", () => {
    const { container } = render(
      <WindowChrome
        activeSurface="Welcome to Code"
        dockAvailable={false}
        dockExpanded={false}
        dockLabel="Right sidebar"
        isNarrow={false}
        material="opaque"
        onToggleDock={vi.fn()}
      />,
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
    expect(container.querySelector(".window-chrome__trailing")).toHaveClass("window-no-drag");
    expect(screen.queryByRole("button", { name: "Minimize window" })).not.toBeInTheDocument();
  });
});
