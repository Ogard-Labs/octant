import { readdirSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as icons from "./icons";
import { Check, GitPullRequest, House, Search, Terminal, type IconComponent } from "./icons";
import * as fittedDrawings from "./icons/fittedDrawings";

const sourceRoot = resolve(process.cwd(), "src");

/**
 * The sizes the icon family draws each glyph at: a 1px line at 12, 16 and 20,
 * a 1.5px line at 24. A drawing is never scaled: a 16px drawing shown at 14px
 * gets a 0.875px line and reads soft, and before this family the app asked
 * for icons at 14px in about 500 places.
 */
const ICON_SCALE = new Set([12, 16, 20, 24]);

/**
 * The files that may ask for an icon at 24, and why. The rail's controls
 * alone draw the family's 24px drawings, in their 36px faces; every other
 * control draws 16 (maintainer decision, 2026-12-09).
 */
const AT_24: ReadonlyMap<string, string> = new Map([
  ["shell/SidebarRail.tsx", "the rail's destinations, Navigator, and Settings at 24px"],
  ["shell/SidebarMore.tsx", "the rail's More destination at 24px"],
  ["shell/SidebarProfile.tsx", "the rail's Usage button at 24px"],
  ["gallery/foundations.tsx", "the gallery's specimen of the icon steps"],
]);

/**
 * The icons registered at 24, which are the rail's glyphs and nothing else, so
 * the first load carries the heavier drawings only for what the rail draws.
 */
const RAIL_GLYPHS = new Set([
  "Bot",
  "BotSparkle",
  "CalendarClock",
  "ChartNoAxesColumn",
  "CircleHelp",
  "Code",
  "Ellipsis",
  "Folders",
  "GitPullRequest",
  "House",
  "Images",
  "Inbox",
  "Issue",
  "Layers",
  "MessageSquare",
  "Puzzle",
  "Settings",
  "SquareCheck",
  "SquareKanban",
  "SquarePen",
  "Ticket",
]);

/**
 * The files that may ask for an icon at 20, and why. The rail draws 24 and
 * every other control 16, so no control draws 20: these are marks that are not
 * pressed. A Canvas's Open to the side was the last control drawing 20, the
 * open side panel's edge the family draws at no size under 20; it draws the
 * right panel at 16 as the side panel's toggle does (maintainer decision,
 * 2026-12-09).
 */
const AT_20: ReadonlyMap<string, string> = new Map([
  ["gallery/foundations.tsx", "the gallery's specimen of the icon steps"],
  [
    "ui/base/OctantEmpty.tsx",
    "the whole-window state's dotted mark: a mask cut from the 20px drawing, not an icon",
  ],
  ["activeWork/ActiveWorkView.tsx", "an empty state's mark"],
  ["agents/AgentsCenter.tsx", "an empty state's mark"],
  ["artifacts/ArtifactLibraryView.tsx", "an empty state's mark"],
  ["automation/workflows/WorkflowsView.tsx", "an empty state's mark"],
  ["code/CodeProjectPullRequests.tsx", "an empty state's mark"],
  ["composer/SavedDraftsDialog.tsx", "an empty state's mark"],
  ["extensions/LibraryView.tsx", "an empty state's mark, and an item's mark in its tile"],
  ["gallery/patterns.tsx", "the gallery's empty states"],
  ["github/GitHubIssueBrowser.tsx", "an empty state's mark"],
  ["image/ImageLibraryView.tsx", "an empty state's mark"],
  ["inbox/InboxView.tsx", "an empty state's mark"],
  ["linear/LinearIssueBrowser.tsx", "an empty state's mark"],
  ["projects/ProjectsDirectory.tsx", "an empty state's mark"],
  ["shell/ArchiveView.tsx", "an empty state's mark"],
  ["shell/DockProjectPullRequestReviewTool.tsx", "an empty state's mark"],
  ["threadActivity/ThreadActivityPictureInPicture.tsx", "an empty state's mark"],
  ["todos/TodosView.tsx", "an empty state's mark"],
  ["shell/DraftThreadWorkspace.tsx", "the new coordinator's page mark"],
  ["zen/ZenAppearancePanel.tsx", "the pictures in a background preset's thumbnail"],
]);

/**
 * Components whose `size` is not an icon's. An avatar's diameter answers to the
 * row it sits in, not to the icon scale, and a Project's mark has four sizes of
 * its own, which its type holds.
 */
const SIZED_BY_SOMETHING_ELSE = new Set([
  "UserAvatar",
  "ProviderMark",
  "ProviderGlyph",
  "ProjectMark",
]);

/**
 * The files that may give a drawing its own stroke or fill, and why. Each is a
 * drawing, not an interface icon taken from the icon module.
 */
const DRAWN_HERE: ReadonlyMap<string, string> = new Map([
  [
    "canvas/blocks/ComparisonMatrixBlock.tsx",
    "hand-drawn 14px cell marks on their own grid, not interface icons",
  ],
  ["agents/AgentRunDependencyGraph.tsx", "diagram edges, a hairline weight of their own"],
  ["agents/AgentsCenterGraph.tsx", "diagram edges, a hairline weight of their own"],
  ["code/PullRequestChecksDonut.tsx", "proportional segmented SVG donut ring for PR checks"],
  ["browser/BrowserMarkupStage.tsx", "marks a person draws on a page; the width is their choice"],
]);

/**
 * The family's drawings shown at a size it does not draw them at. Each one's
 * line is off its neighbours' weight, so adding one is a design decision: name
 * it here and in DESIGN.md Icons.
 */
const FITTED_DRAWINGS = [
  "Issue16Fitted",
  "Issue24Fitted",
  "Issue24FittedFilled",
  "Key12Fitted",
  "PanelBottom16Fitted",
  "Power16Fitted",
  "PullRequest24Fitted",
  "PullRequest24FittedFilled",
  "Terminal16Fitted",
];

describe("icon scale contract", () => {
  it("asks for every interface icon at a size the family draws", () => {
    const offenders: Array<string> = [];
    for (const file of collectSourceFiles(sourceRoot)) {
      const relative = file.slice(sourceRoot.length + 1);
      const source = readFileSync(file, "utf8");
      for (const { element, size } of sizedElements(source)) {
        if (SIZED_BY_SOMETHING_ELSE.has(element) || ICON_SCALE.has(size)) continue;
        offenders.push(`${relative}: <${element} size={${String(size)}}`);
      }
      for (const size of objectSizes(source)) {
        if (!ICON_SCALE.has(size)) offenders.push(`${relative}: { size: ${String(size)} }`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("keeps the 24px drawings to the rail", () => {
    const drawn = collectSourceFiles(sourceRoot)
      .filter((file) => {
        const source = readFileSync(file, "utf8");
        return (
          sizedElements(source).some(
            ({ element, size }) => size === 24 && !SIZED_BY_SOMETHING_ELSE.has(element),
          ) ||
          objectSizes(source).includes(24) ||
          /\biconSize=\{24\}/.test(source)
        );
      })
      .map((file) => file.slice(sourceRoot.length + 1));
    expect(new Set(drawn)).toEqual(new Set(AT_24.keys()));
  });

  it("keeps the 20px drawings to marks that are not pressed, so no control draws one", () => {
    const drawn = collectSourceFiles(sourceRoot)
      .filter((file) => {
        const source = readFileSync(file, "utf8");
        return (
          sizedElements(source).some(
            ({ element, size }) => size === 20 && !SIZED_BY_SOMETHING_ELSE.has(element),
          ) ||
          objectSizes(source).includes(20) ||
          /\biconSize=\{20\}/.test(source)
        );
      })
      .map((file) => file.slice(sourceRoot.length + 1));
    expect(new Set(drawn)).toEqual(new Set(AT_20.keys()));
  });

  it("registers a drawing at 24 for the rail's glyphs alone", () => {
    // The family's 24px drawings stand on a 1.5px line, heavier than the 16px
    // controls beside them, so only the rail asks for them (maintainer
    // decision, 2026-12-09).
    const at24: Array<string> = [];
    for (const [name, value] of Object.entries(icons)) {
      const registration = typeof value === "object" ? icons.iconRegistration(value) : undefined;
      if (registration === undefined) continue;
      const sizes = [...registration.regular.keys(), ...registration.filled.keys()];
      expect(sizes.filter((size) => !ICON_SCALE.has(size))).toEqual([]);
      if (sizes.includes(24)) at24.push(name);
    }
    expect(new Set(at24)).toEqual(RAIL_GLYPHS);
  });

  it("gives no icon a stroke or a fill of its own", () => {
    const offenders: Array<string> = [];
    for (const file of collectSourceFiles(sourceRoot)) {
      const relative = file.slice(sourceRoot.length + 1);
      if (DRAWN_HERE.has(relative)) continue;
      const source = readFileSync(file, "utf8");
      if (!importsIcons(source)) continue;
      for (const found of strokeOrFillOnComponents(source)) offenders.push(`${relative}: ${found}`);
    }

    // The family is drawn in filled shapes, so a stroke does nothing and a
    // fill of "none" hides the glyph. A solid shape is `weight="fill"`.
    expect(offenders).toEqual([]);
  });

  it("sees a stroke or a fill handed to a component, and not one on a plain shape", () => {
    expect(
      strokeOrFillOnComponents(
        [
          '<Star fill="currentColor" size={16} />',
          "<Check size={12} strokeWidth={2.5} />",
          "createElement(Slash, { 'aria-hidden': true, strokeWidth: 1.8 });",
          '<path d="M0 0" fill="currentColor" strokeWidth="1.5" />',
        ].join("\n"),
      ),
    ).toEqual(["<Star fill=", "<Check strokeWidth=", "{ strokeWidth: }"]);
  });

  it("loads the icon family only inside the icon module, through its unstyled per-glyph modules", () => {
    const offenders: Array<string> = [];
    for (const file of collectSourceFiles(sourceRoot, { tests: true })) {
      const relative = file.slice(sourceRoot.length + 1);
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/from\s+"(@fluentui\/react-icons[^"]*)"/g)) {
        const specifier = match[1] ?? "";
        const allowed =
          relative.startsWith("ui/icons/") &&
          /^@fluentui\/react-icons\/headless\/svg\/[a-z0-9-]+$/.test(specifier);
        if (!allowed) offenders.push(`${relative}: ${specifier}`);
      }
    }

    // The package root brings a styling runtime, and its headless stylesheet
    // is unlayered, so its `display: inline` would beat the app's layered
    // `svg { display: block }` on every icon.
    expect(offenders).toEqual([]);
  });

  it("draws each meaning once: no two icons register the same drawing", () => {
    const owners = new Map<unknown, string>();
    const shared: Array<string> = [];
    for (const [name, value] of Object.entries(icons)) {
      const registration = typeof value === "object" ? icons.iconRegistration(value) : undefined;
      if (registration === undefined) continue;
      for (const drawing of [...registration.regular.values(), ...registration.filled.values()]) {
        const owner = owners.get(drawing);
        if (owner !== undefined && owner !== name) shared.push(`${owner} and ${name}`);
        owners.set(drawing, name);
      }
    }
    expect(shared).toEqual([]);
    // A floor that proves the walk read the registrations: about 300 drawings
    // since the controls went to 16 and their 20px drawings left, the rail's
    // 24px ones among them (2026-12-09).
    expect(owners.size).toBeGreaterThan(250);
  });

  it("fits a family drawing to another size only for the sizes the family lacks", () => {
    expect(Object.keys(fittedDrawings).sort()).toEqual(FITTED_DRAWINGS);
  });

  it("sees the icons the composer menus build without JSX", () => {
    // The `/` menu's rows carry no icon: their group label names them.
    // The `@` menu draws a 16px category icon or a 16px provider mark.
    expect(
      objectSizes(readFileSync(resolve(sourceRoot, "composer/useComposerAtMenu.ts"), "utf8")),
    ).toEqual([16, 16]);
  });

  it("sees a size asked for through a namespaced component", () => {
    const found = sizedElements(
      "<Icons.ChevronDown size={13} />\n<Check size={14} />\n<Ui.Icons.Dot size={12} />",
    );

    expect(found).toEqual([
      { element: "Icons.ChevronDown", size: 13 },
      { element: "Check", size: 14 },
      { element: "Ui.Icons.Dot", size: 12 },
    ]);
    expect(found.filter((one) => !ICON_SCALE.has(one.size))).toEqual([
      { element: "Icons.ChevronDown", size: 13 },
      { element: "Check", size: 14 },
    ]);
  });

  it("sees a size given in a props object and not only in JSX", () => {
    const source = [
      'import { Slash } from "../ui/icons";',
      "createElement(Slash, { 'aria-hidden': true, size: 13 });",
      "const spread = <Slash {...{ size: 24 }} />;",
    ].join("\n");

    expect(objectSizes(source)).toEqual([13, 24]);
  });
});

describe("an icon", () => {
  const markup = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(element);
  const paths = (html: string) => [...html.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);

  it("draws at the size asked for, 16 when none is, with its class", () => {
    const asked = markup(createElement(Search, { size: 20 }));
    expect(asked).toContain('width="20"');
    expect(asked).toContain('height="20"');
    expect(asked).toContain('viewBox="0 0 20 20"');
    expect(asked).toContain("octant-icon-search");

    const plain = markup(createElement(Search));
    expect(plain).toContain('width="16"');
    expect(plain).toContain('aria-hidden="true"');
  });

  it("draws a different drawing at each size rather than scaling one", () => {
    expect(paths(markup(createElement(Search, { size: 16 })))).not.toEqual(
      paths(markup(createElement(Search, { size: 20 }))),
    );
  });

  it("draws its Filled drawing for weight fill, and Regular where it has no Filled one", () => {
    const regular = paths(markup(createElement(House, { size: 24 })));
    const filled = paths(markup(createElement(House, { size: 24, weight: "fill" })));
    expect(filled).not.toEqual(regular);

    expect(paths(markup(createElement(House, { size: 16, weight: "fill" })))).toEqual(
      paths(markup(createElement(House, { size: 16 }))),
    );
    expect(paths(markup(createElement(Check, { size: 12, weight: "fill" })))).not.toEqual(
      paths(markup(createElement(Check, { size: 12 }))),
    );
  });

  it("is named when it carries a label, and hidden otherwise", () => {
    const named = markup(createElement(Search, { "aria-label": "Search" }));
    expect(named).toContain('aria-label="Search"');
    expect(named).not.toContain("aria-hidden");
  });

  it("draws a fitted drawing in the box asked for, with the same props as any other", () => {
    const fittedTerminal = markup(createElement(Terminal, { size: 16, className: "x" }));
    // The family's 20px drawing keeps its own view box; the style sets the box.
    expect(fittedTerminal).toContain('viewBox="0 0 20 20"');
    expect(fittedTerminal).toContain('style="width:16px;height:16px"');
    expect(fittedTerminal).toContain("octant-icon-terminal x");
    expect(fittedTerminal).toContain('aria-hidden="true"');
    // The size the family does draw is shown as drawn.
    expect(markup(createElement(Terminal, { size: 20 }))).not.toContain("style=");
  });

  it("thickens the rail's fitted pull request to its neighbours' 1.5px line", () => {
    // The 20px drawing's 1-unit line is 1.2px at 24; a 0.25 stroke of the
    // current colour adds 0.125 on each side, so the line is 1.25 units, 1.5px.
    for (const weight of ["regular", "fill"] as const) {
      const fittedRequest = markup(createElement(GitPullRequest, { size: 24, weight }));
      expect(fittedRequest).toContain('viewBox="0 0 20 20"');
      expect(fittedRequest).toContain(
        'style="width:24px;height:24px;stroke:currentColor;stroke-width:0.25;stroke-linejoin:round"',
      );
    }
    // At the sizes the family draws, the drawing is its own, unthickened.
    expect(markup(createElement(GitPullRequest, { size: 20 }))).not.toContain("style=");
  });

  it("refuses, at compile time, a size the icon is not drawn at", () => {
    // Each line below must stay a type error; typecheck fails if one compiles.
    // @ts-expect-error Search is not drawn at 24: it is not a rail glyph.
    const railSearch: IconComponent<24> = Search;
    // @ts-expect-error Check is not drawn at 20.
    const markCheck: IconComponent<20> = Check;
    // @ts-expect-error 14 is not a size the family draws.
    createElement(Search, { size: 14 });
    // @ts-expect-error Check is not drawn at 20.
    createElement(Check, { size: 20 });
    // @ts-expect-error The family is not stroked.
    createElement(Search, { strokeWidth: 1.5 });
    // An icon drawn at more sizes fits wherever fewer are asked for.
    const row: IconComponent = House;
    const rail: IconComponent<20> = House;
    const mark: IconComponent<12> = Check;
    expect([railSearch, markCheck, row, rail, mark]).toHaveLength(5);
  });
});

function importsIcons(source: string): boolean {
  return /from\s+"(?:\.{1,2}\/)+(?:ui\/)?icons"/.test(source);
}

/**
 * Every stroke or fill handed to a component rather than drawn on a shape: a
 * `strokeWidth=`, `stroke=` or `fill=` attribute on a capitalised JSX element,
 * or a `strokeWidth:` / `fill:` key in an object handed to `createElement`.
 */
function strokeOrFillOnComponents(source: string): ReadonlyArray<string> {
  const found: Array<string> = [];
  for (const match of source.matchAll(/<([A-Z][\w.]*)\b([^<>]*?)\/?>/g)) {
    for (const attribute of (match[2] ?? "").matchAll(/\b(strokeWidth|stroke|fill)=/g)) {
      found.push(`<${match[1] ?? ""} ${attribute[1] ?? ""}=`);
    }
  }
  for (const match of source.matchAll(/createElement\([^,()]+,\s*\{([^{}]*)\}/g)) {
    for (const key of (match[1] ?? "").matchAll(/\b(strokeWidth|stroke|fill):/g)) {
      found.push(`{ ${key[1] ?? ""}: }`);
    }
  }
  return found;
}

/**
 * Sizes given in a props object rather than a JSX attribute: the object handed
 * to `createElement(Icon, { size: 13 })`, or spread into an element with
 * `{...{ size: 13 }}`. Only read in a file that imports from the icon module.
 */
function objectSizes(source: string): ReadonlyArray<number> {
  if (!importsIcons(source)) return [];
  const found: Array<number> = [];
  for (const match of source.matchAll(/(?:createElement\([^,()]+,\s*|\.\.\.)\{([^{}]*)\}/g)) {
    for (const size of (match[1] ?? "").matchAll(/\bsize:\s*(\d+)\b/g)) {
      found.push(Number(size[1]));
    }
  }
  return found;
}

/** Every `size={N}` in the source, paired with the JSX element carrying it. */
function sizedElements(source: string): ReadonlyArray<{ element: string; size: number }> {
  const found: Array<{ element: string; size: number }> = [];
  // A component can be reached through a namespace (`<Icons.ChevronDown />`),
  // and a matcher that stopped at the first dot would skip those silently —
  // the contract would keep passing while the drift it exists to catch walked
  // straight through it.
  for (const match of source.matchAll(
    /<([A-Z][A-Za-z0-9]*(?:\.[A-Z][A-Za-z0-9]*)*)\b[^<>]*?\bsize=\{([^{}]*)\}/g,
  )) {
    const [, element, expression] = match;
    if (element === undefined || expression === undefined) continue;
    // A literal, or a choice between literals (`wide ? 24 : 16`); a computed
    // size has no number to read, and a prop like `size={0 ? "a" : "b"}` on a
    // button is not an icon's.
    const choice = expression.includes("?");
    const numbers = expression.includes("*")
      ? []
      : (expression.match(/(?<![\w.])\d+(?![\w.])/g) ?? []);
    for (const number of numbers) {
      if (!choice && !/^\d+$/.test(expression.trim())) continue;
      if (choice && Number(number) < 10) continue;
      found.push({ element, size: Number(number) });
    }
  }
  return found;
}

function collectSourceFiles(
  root: string,
  options: { readonly tests?: boolean } = {},
): ReadonlyArray<string> {
  const files: Array<string> = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(path, options));
      continue;
    }
    if (options.tests !== true && entry.name.includes(".test.")) continue;
    if (extname(entry.name) !== ".tsx" && extname(entry.name) !== ".ts") continue;
    files.push(path);
  }
  return files;
}
