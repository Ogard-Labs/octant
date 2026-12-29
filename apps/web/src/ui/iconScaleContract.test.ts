import { readdirSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as octicons from "@primer/octicons-react";
import * as icons from "./icons";
import { Bot, Check, House, Inbox, PanelRight, Search, Star, type IconComponent } from "./icons";
import type { IconDrawing } from "./icons";
import * as editorOcticons from "./icons/editorOcticons";
import * as octiconDrawings from "./icons/octicons";
import * as ownDrawings from "./icons/ownDrawings";

const sourceRoot = resolve(process.cwd(), "src");

/**
 * The sizes an icon is shown at. The family draws at 16 and 24, so a line's
 * edges fall on whole pixels there; 12 is a mark beside small text. A drawing
 * shown at 14 or 20 gets a line between pixels and reads soft on a screen at
 * normal density.
 */
const ICON_SCALE = new Set([12, 16, 24]);

/** The files that may ask for an icon at 24, and why. No control draws it. */
const AT_24: ReadonlyMap<string, string> = new Map([
  ["activeWork/ActiveWorkDigest.tsx", "an empty state's mark"],
  ["activeWork/ActiveWorkView.tsx", "an empty state's mark"],
  ["agents/AgentsCenter.tsx", "an empty state's mark"],
  ["artifacts/ArtifactLibraryView.tsx", "an empty state's mark"],
  ["automation/workflows/WorkflowsView.tsx", "an empty state's mark"],
  ["checkout/CodeProjectPullRequests.tsx", "an empty state's mark"],
  ["composer/SavedDraftsDialog.tsx", "an empty state's mark"],
  ["gallery/foundations.tsx", "the gallery's specimen of the icon steps"],
  ["gallery/patterns.tsx", "the gallery's empty states"],
  ["github/GitHubIssueBrowser.tsx", "an empty state's mark"],
  ["home/sections/HomeSectionsView.tsx", "an empty state's mark"],
  ["image/ImageLibraryView.tsx", "an empty state's mark"],
  ["inbox/InboxView.tsx", "an empty state's mark"],
  ["linear/LinearIssueBrowser.tsx", "an empty state's mark"],
  ["projects/ProjectsDirectory.tsx", "an empty state's mark"],
  ["shell/ArchiveView.tsx", "an empty state's mark"],
  ["shell/DockProjectPullRequestReviewTool.tsx", "an empty state's mark"],
  ["threadActivity/ThreadActivityPictureInPicture.tsx", "an empty state's mark"],
  ["threadBoard/ThreadBoardView.tsx", "an empty state's mark"],
  ["todos/TodosView.tsx", "an empty state's mark"],
]);

/**
 * Two meanings that share one drawing on purpose: what came from outside
 * Octant is told by the web's own globe.
 */
const SHARED_DRAWINGS = ["Globe and OutsideContent"];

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
  ["checkout/PullRequestChecksDonut.tsx", "proportional segmented SVG donut ring for PR checks"],
  ["browser/BrowserMarkupStage.tsx", "marks a person draws on a page; the width is their choice"],
]);

/**
 * The drawings the family lacks, made for Octant. Adding one is a design
 * decision: name it here and in DESIGN.md Icons.
 */
const OWN_DRAWINGS = [
  "bot16",
  "bot24",
  "braces16",
  "chevronsUpDown16",
  "circlePause12",
  "circlePause16",
  "columnsTwo16",
  "compass16",
  "fileText16",
  "folderOpen16",
  "folderPlus16",
  "folderPlus24",
  "forward16",
  "frame16",
  "images16",
  "images24",
  "keyboard16",
  "listTree16",
  "loader16",
  "mic16",
  "move16",
  "navigatorBot16",
  "panelBottom16",
  "panelLeft16",
  "panelLeftOpen16",
  "panelRight16",
  "pictureInPicture16",
  "power16",
  "rotateCcw16",
  "rotateCw16",
  "save16",
  "slash16",
  "squareDashed16",
  "tablet16",
  "truck16",
  "volumeLow16",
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

  it("keeps the 24px drawings to marks that are not pressed", () => {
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

  it("registers a drawing on the box of the size it is shown at, and at 12 on 12 or 16", () => {
    const offenders: Array<string> = [];
    for (const [name, value] of Object.entries(icons)) {
      const registration = typeof value === "object" ? icons.iconRegistration(value) : undefined;
      if (registration === undefined) continue;
      for (const [size, drawing] of [...registration.regular, ...registration.filled]) {
        const fits = drawing.box === size || (size === 12 && drawing.box === 16);
        if (!fits) offenders.push(`${name} at ${String(size)} from ${String(drawing.box)}`);
      }
    }
    expect(offenders).toEqual([]);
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

    // A drawing sets its own fill and stroke, so one from outside draws a
    // second line or hides the glyph. A solid shape is `weight="fill"`.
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

  it("draws the family from the path data in the icon module, and never loads its package", () => {
    const offenders: Array<string> = [];
    for (const file of collectSourceFiles(sourceRoot, { tests: true })) {
      const relative = file.slice(sourceRoot.length + 1);
      if (relative === "ui/iconScaleContract.test.ts") continue;
      if (/from\s+"@primer\/octicons-react/.test(readFileSync(file, "utf8")))
        offenders.push(relative);
    }
    // The package's modules carry every size of an icon, twice what the first
    // load needs.
    expect(offenders).toEqual([]);
  });

  it("keeps the family's drawings as the family draws them", () => {
    const family = familyPaths();
    const edited: Array<string> = [];
    for (const [name, drawing] of [
      ...Object.entries(octiconDrawings),
      ...Object.entries(editorOcticons),
    ]) {
      if (family.get(name) !== absoluteStarts(drawing.fill ?? "")) edited.push(name);
    }
    expect(edited).toEqual([]);
    expect(Object.keys(octiconDrawings).length).toBeGreaterThan(150);
  });

  it("draws each meaning once: no two icons register the same drawing", () => {
    const owners = new Map<IconDrawing, string>();
    const shared = new Set<string>();
    for (const [name, value] of Object.entries(icons)) {
      const registration = typeof value === "object" ? icons.iconRegistration(value) : undefined;
      if (registration === undefined) continue;
      for (const drawing of [...registration.regular.values(), ...registration.filled.values()]) {
        const owner = owners.get(drawing);
        if (owner !== undefined && owner !== name) shared.add([owner, name].sort().join(" and "));
        else owners.set(drawing, name);
      }
    }
    expect([...shared]).toEqual(SHARED_DRAWINGS);
    // A floor that proves the walk read the registrations.
    expect(owners.size).toBeGreaterThan(200);
  });

  it("draws by hand only what the family lacks", () => {
    expect(Object.keys(ownDrawings).sort()).toEqual(OWN_DRAWINGS);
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
    const asked = markup(createElement(Inbox, { size: 24 }));
    expect(asked).toContain('width="24"');
    expect(asked).toContain('height="24"');
    expect(asked).toContain('viewBox="0 0 24 24"');
    expect(asked).toContain("octant-icon-inbox");

    const plain = markup(createElement(Search, { className: "x" }));
    expect(plain).toContain('width="16"');
    expect(plain).toContain('aria-hidden="true"');
    expect(plain).toContain("octant-icon-search x");
  });

  it("draws a different drawing at 24 than at 16", () => {
    expect(paths(markup(createElement(Inbox, { size: 16 })))).not.toEqual(
      paths(markup(createElement(Inbox, { size: 24 }))),
    );
  });

  it("fits the 16px drawing to 12 where the family draws none", () => {
    const small = markup(createElement(Check, { size: 12 }));
    expect(small).toContain('width="12"');
    expect(small).toContain('viewBox="0 0 16 16"');
    expect(markup(createElement(icons.X, { size: 12 }))).toContain('viewBox="0 0 12 12"');
  });

  it("draws its solid drawing for weight fill, and the regular one where it has none", () => {
    expect(paths(markup(createElement(Star, { weight: "fill" })))).not.toEqual(
      paths(markup(createElement(Star))),
    );
    expect(paths(markup(createElement(House, { weight: "fill" })))).toEqual(
      paths(markup(createElement(House))),
    );
  });

  it("is named when it carries a label, and hidden otherwise", () => {
    const named = markup(createElement(Search, { "aria-label": "Search" }));
    expect(named).toContain('aria-label="Search"');
    expect(named).not.toContain("aria-hidden");
  });

  it("draws one of our own in the family's line, 1.5 units wide with round ends", () => {
    const head = markup(createElement(Bot));
    expect(head).toContain('stroke="currentColor"');
    expect(head).toContain('stroke-width="1.5"');
    expect(head).toContain('stroke-linecap="round"');
    // A solid panel cut out of its window needs the even-odd rule.
    expect(markup(createElement(PanelRight))).toContain('fill-rule="evenodd"');
  });

  it("refuses, at compile time, a size the icon is not drawn at", () => {
    // Each line below must stay a type error; typecheck fails if one compiles.
    // @ts-expect-error Search is not drawn at 24: it is no page's mark.
    const pageSearch: IconComponent<24> = Search;
    // @ts-expect-error Search is not drawn at 12.
    const markSearch: IconComponent<12> = Search;
    // @ts-expect-error 14 is not a size an icon is shown at.
    createElement(Search, { size: 14 });
    // @ts-expect-error 20 is not a size an icon is shown at.
    createElement(Inbox, { size: 20 });
    // @ts-expect-error A drawing sets its own stroke.
    createElement(Search, { strokeWidth: 1.5 });
    // An icon drawn at more sizes fits wherever fewer are asked for.
    const row: IconComponent = Inbox;
    const page: IconComponent<24> = Inbox;
    const mark: IconComponent<12> = Check;
    expect([pageSearch, markSearch, row, page, mark]).toHaveLength(5);
  });
});

/** Every drawing in the family's package, as one path per icon and size, by the module's names. */
function familyPaths(): ReadonlyMap<string, string> {
  const paths = new Map<string, string>();
  for (const [name, Icon] of Object.entries(octicons)) {
    if (!name.endsWith("Icon")) continue;
    for (const size of [12, 16, 24]) {
      const drawn = renderToStaticMarkup(
        createElement(Icon as ComponentType<{ size: number }>, { size }),
      );
      if (!drawn.includes(`viewBox="0 0 ${String(size)} ${String(size)}"`)) continue;
      const data = [...drawn.matchAll(/ d="([^"]+)"/g)].map((match) => match[1] ?? "");
      const base = name.slice(0, -"Icon".length);
      paths.set(
        `${base.charAt(0).toLowerCase()}${base.slice(1)}${String(size)}`,
        absoluteStarts(data.map((path) => path.replace(/^m/, "M")).join("")),
      );
    }
  }
  return paths;
}

/**
 * A glyph of several paths is held as one. A path that opens with a relative
 * move starts where the one before it closed once they are joined, so the
 * module writes that move absolute, and the line that may follow it by its
 * letter. This drops both differences.
 */
function absoluteStarts(path: string): string {
  return path
    .replace(/^m/, "M")
    .replace(/(?<=[zZ])m/g, "M")
    .replace(/(M-?[\d.]+[ ,]?-?[\d.]+)l/g, "$1")
    .replace(/[\s,]+/g, " ");
}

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
