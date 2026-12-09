import { readdirSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as icons from "./icons";
import { Check, House, Search, Terminal, type IconComponent } from "./icons";
import * as fittedDrawings from "./icons/fittedDrawings";

const sourceRoot = resolve(process.cwd(), "src");

/**
 * The sizes the icon family draws each glyph at, all on one 1px line. A
 * drawing is never scaled: a 16px drawing shown at 14px gets a 0.875px line
 * and reads soft, and before this family the app asked for icons at 14px in
 * about 500 places. The family's 24px drawings, on a 1.5px line, are not used
 * (maintainer decision, 2026-12-09).
 */
const ICON_SCALE = new Set([12, 16, 20]);

/**
 * The files that may ask for an icon at 20, and why. Every control draws 16,
 * header and toolbar controls on their 28px faces too, so among controls the
 * rail's destinations alone draw 20; the rest are marks that are not pressed,
 * and three panel glyphs the family draws at no size under 20.
 */
const AT_20: ReadonlyMap<string, string> = new Map([
  ["shell/SidebarRail.tsx", "the rail's destinations"],
  ["shell/SidebarMore.tsx", "the rail's More destination"],
  ["shell/SidebarProfile.tsx", "the rail's Usage button, at its foot"],
  ["gallery/foundations.tsx", "the gallery's specimen of the icon steps, which shows the rail's"],
  [
    "ui/base/OctantEmpty.tsx",
    "the whole-window state's dotted mark: a mask cut from the 20px drawing, not an icon",
  ],
  ["agents/AgentsCenter.tsx", "an empty state's mark"],
  ["artifacts/ArtifactLibraryView.tsx", "an empty state's mark"],
  ["automation/AutomationCenter.tsx", "an empty state's mark"],
  ["browser/BrowserWorkspace.tsx", "an empty state's mark"],
  ["code/CodeProjectPullRequests.tsx", "an empty state's mark"],
  ["extensions/LibraryView.tsx", "an empty state's mark, and an item's mark in its tile"],
  ["gallery/patterns.tsx", "the gallery's empty states"],
  ["github/GitHubIssueBrowser.tsx", "an empty state's mark"],
  ["image/ImageLibraryView.tsx", "an empty state's mark"],
  ["projects/ProjectsDirectory.tsx", "an empty state's mark"],
  ["shell/ArchiveView.tsx", "an empty state's mark"],
  ["threadActivity/ThreadActivityPictureInPicture.tsx", "an empty state's mark"],
  ["todos/TodosView.tsx", "an empty state's mark"],
  ["shell/DraftThreadWorkspace.tsx", "the new coordinator's page mark"],
  ["navigator/NavigatorPanel.tsx", "the setup card's mark"],
  ["environment/threadMove/PrepareToShutDownDialog.tsx", "a dialog header's mark"],
  ["settings/harness/ModelEndpointDetail.tsx", "a page header's endpoint mark"],
  ["zen/ZenAppearancePanel.tsx", "the pictures in a background preset's thumbnail"],
  [
    "canvas/InlineThreadCanvas.tsx",
    "Open to the side: the family draws the open side panel's edge at 20 alone",
  ],
  [
    "shell/PaneDockTools.tsx",
    "the panel toggles: the family draws the bottom panel's edge and the open side panel's at 20 alone",
  ],
]);

/**
 * Components whose `size` is not an icon's. An avatar's diameter answers to the
 * row it sits in, not to the icon scale.
 */
const SIZED_BY_SOMETHING_ELSE = new Set(["UserAvatar", "ProviderMark", "ProviderGlyph"]);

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
  ["browser/BrowserMarkupStage.tsx", "marks a person draws on a page; the width is their choice"],
]);

/**
 * The family's drawings shown at a size it does not draw them at. Each one's
 * line is off its neighbours' weight, so adding one is a design decision: name
 * it here and in DESIGN.md Icons.
 */
const FITTED_DRAWINGS = ["Key12Fitted", "Power16Fitted", "Terminal16Fitted"];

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

  it("keeps the 20px drawings to the rail among controls, and to marks that are not pressed", () => {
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

  it("registers no drawing at 24", () => {
    // The family's 24px drawings stand on a 1.5px line, heavier than every
    // glyph beside them; the rail draws 20 (maintainer decision, 2026-12-09).
    const module = ["ui/icons/index.ts", "ui/icons/fittedDrawings.tsx"]
      .map((file) => readFileSync(resolve(sourceRoot, file), "utf8"))
      .join("\n");
    expect(module.match(/\b\w+24(?:Regular|Filled|Fitted\w*)\b/g) ?? []).toEqual([]);
    for (const value of Object.values(icons)) {
      const registration = typeof value === "object" ? icons.iconRegistration(value) : undefined;
      if (registration === undefined) continue;
      const sizes = [...registration.regular.keys(), ...registration.filled.keys()];
      expect(sizes.filter((size) => !ICON_SCALE.has(size))).toEqual([]);
    }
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
    // since the controls went to 16 and their 20px drawings left (2026-12-09).
    expect(owners.size).toBeGreaterThan(250);
  });

  it("fits a family drawing to another size only for the sizes the family lacks", () => {
    expect(Object.keys(fittedDrawings).sort()).toEqual(FITTED_DRAWINGS);
  });

  it("sees the icons the composer menus build without JSX", () => {
    // The `/` menu's rows carry no icon: their group label names them.
    expect(
      objectSizes(readFileSync(resolve(sourceRoot, "composer/useComposerAtMenu.ts"), "utf8")),
    ).toEqual([16]);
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
    const regular = paths(markup(createElement(House, { size: 20 })));
    const filled = paths(markup(createElement(House, { size: 20, weight: "fill" })));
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

  it("refuses, at compile time, a size the icon is not drawn at", () => {
    // Each line below must stay a type error; typecheck fails if one compiles.
    // @ts-expect-error Check is not drawn at 20.
    const railCheck: IconComponent<20> = Check;
    // @ts-expect-error 14 is not a size the family draws.
    createElement(Search, { size: 14 });
    // @ts-expect-error No icon is drawn at 24.
    createElement(House, { size: 24 });
    // @ts-expect-error The family is not stroked.
    createElement(Search, { strokeWidth: 1.5 });
    // An icon drawn at more sizes fits wherever fewer are asked for.
    const row: IconComponent = House;
    const rail: IconComponent<20> = House;
    const mark: IconComponent<12> = Check;
    expect([railCheck, row, rail, mark]).toHaveLength(4);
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
