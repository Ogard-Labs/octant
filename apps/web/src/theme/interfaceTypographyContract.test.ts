import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const cssRoot = resolve(process.cwd(), "src/styles");
const shippedCssRoot = resolve(process.cwd(), "src");
const ordinarySurfaceFiles = [
  "shell.css",
  "browser-workspace.css",
  "settings.css",
  "dock.css",
] as const;
const technicalMonoSelectors = new Set([
  // Data & storage's folder and file paths are identifiers, not prose.
  ".host-data-map__path",
  // A thread row's branch is a code value, set in mono like the dock's checkout chip.
  ".sidebar-navigation__thread-checkout",
  ".code-worktree-source__disclosure-label",
  ".settings-view__textarea",
  ".github-settings__device-code",
  // A path the host observed changing is an identifier, not prose: mono is
  // what keeps `research/notes.txt` legible and its segments distinguishable.
  ".work-thread-workspace__file",
  // The dock overview's checkout chip carries a branch name, and its diffstat
  // the added and removed line counts a diff reports: both are code values.
  ".dock-overview__chip",
  ".dock-overview__diffstat",
  // A suggested server is named by its host and port, which the Browser opens
  // verbatim: an address, set in mono like the paths and branches above.
  ".browser-workspace__server-address",
  // An archived thread's worktree row names its branch and its folder on
  // disk: the same code values, set in mono so a person can tell them apart.
  ".archived-worktrees__mono",
  // Custom theme seed inputs display and edit six-digit hex colour values.
  ".settings-color-seed__input",
]);

describe("interface typography contract", () => {
  it("keeps every shipped CSS surface on canonical typography projections", () => {
    for (const file of collectCssFiles(shippedCssRoot)) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} must not use legacy mono token aliases`).not.toMatch(
        /--octant-(?:mono|font-mono)\b/,
      );
      for (const block of cssBlocks(source)) {
        if (block.selector.trim().startsWith("@font-face")) continue;
        const family = block.declarations
          .match(/(?:^|[;\n])\s*font-family\s*:\s*([^;]+)/)?.[1]
          ?.trim();
        if (family === undefined || family === "inherit") continue;
        expect(
          family,
          `${file} ${block.selector.trim()} must use an app-controlled typography projection`,
        ).toMatch(
          /var\(--oct-font-(?:display|body|transcript|mono)\)|var\(--octant-(?:ui|editor|terminal)-font-family\)/,
        );
      }
    }
  });

  it("puts every step of the interface scale on a whole pixel, moving with the size the person chose", () => {
    // Appearance's interface font size used to reach only the handful of
    // rules that named `--octant-ui-font-size` directly. The `--oct-text-*`
    // ladder carried the great majority of the app's text, so the setting
    // looked ignored. Every step must derive from the setting, and round to a
    // whole pixel: at the 14px default the unrounded steps were 12.92 and
    // 15.08px, which put stems and baselines between pixels.
    const octant = readFileSync(resolve(cssRoot, "octant.css"), "utf8");
    const surface = readFileSync(resolve(cssRoot, "surface.css"), "utf8");
    const ladder: ReadonlyArray<readonly [source: string, step: string]> = [
      [octant, "2xs"],
      [octant, "xs"],
      [surface, "detail"],
      [octant, "sm"],
      [octant, "base"],
      [octant, "lg"],
      [octant, "xl"],
      [octant, "2xl"],
      [surface, "title"],
      [octant, "3xl"],
      [octant, "4xl"],
    ];
    const ratios = new Map<string, number>();
    for (const [source, step] of ladder) {
      const declaration = source.match(new RegExp(`--oct-text-${step}:\\s*([^;]+)`))?.[1]?.trim();
      expect(declaration, `--oct-text-${step} must be declared`).toBeDefined();
      const ratio = declaration?.match(
        /^round\(calc\((\d+) \* var\(--oct-text-step\)\), 1px\)$/,
      )?.[1];
      expect(
        ratio,
        `--oct-text-${step} must be a whole pixel derived from the interface size, not a fraction or a literal`,
      ).toBeDefined();
      ratios.set(step, Number(ratio));
    }
    expect(octant.match(/--oct-text-step:\s*([^;]+)/)?.[1]).toContain("--octant-ui-font-size");
    // What the ladder draws at each interface size, as DESIGN.md "Size tokens"
    // states it: the step's ratio to the 13px reference, to the nearest pixel.
    const drawn = (size: number) =>
      ladder.map(([, step]) => Math.round(((ratios.get(step) ?? Number.NaN) * size) / 13));
    expect(drawn(12)).toEqual([10, 11, 12, 13, 14, 16, 18, 24, 26, 33, 66]);
    expect(drawn(13)).toEqual([11, 12, 13, 14, 15, 17, 20, 26, 28, 36, 72]);
    expect(drawn(14)).toEqual([12, 13, 14, 15, 16, 18, 22, 28, 30, 39, 78]);
    expect(drawn(15)).toEqual([13, 14, 15, 16, 17, 20, 23, 30, 32, 42, 83]);
    expect(drawn(16)).toEqual([14, 15, 16, 17, 18, 21, 25, 32, 34, 44, 89]);
  });

  it("puts Tailwind's type and family utilities on the same projection", () => {
    // A component reaching for `text-sm` must land on the same size a
    // stylesheet does; Tailwind's own ramp is frozen and cannot hear the
    // setting.
    const tailwind = readFileSync(resolve(cssRoot, "tailwind.css"), "utf8");
    for (const step of ["xs", "sm", "base", "lg", "xl", "2xl"]) {
      expect(tailwind, `Tailwind --text-${step} must point at the Octant token`).toMatch(
        new RegExp(`--text-${step}:\\s*var\\(--oct-text-${step}\\)`),
      );
    }
    expect(tailwind).toMatch(/--font-sans:\s*var\(--oct-font-body\)/);
    expect(tailwind).toMatch(/--font-mono:\s*var\(--oct-font-mono\)/);
  });

  it("keeps ordinary shell, settings, and dock rules on the interface projection", () => {
    for (const file of ordinarySurfaceFiles) {
      const source = readFileSync(resolve(cssRoot, file), "utf8");
      expect(source, `${file} must not reintroduce obsolete interface aliases`).not.toMatch(
        /--oct-font-(ui|sans)\b/,
      );
      for (const block of cssBlocks(source)) {
        const family = block.declarations.match(/font-family:\s*([^;]+)/)?.[1]?.trim();
        if (family === undefined) continue;

        const selector = block.selector.trim();
        const isMono = family.includes("--oct-font-mono") || family.includes("ui-monospace");
        if (isMono) {
          expect(
            technicalMonoSelectors.has(selector),
            `${file} ${selector} must keep code/path values scoped to a mono face`,
          ).toBe(true);
        } else {
          expect(family, `${file} ${selector} must use a runtime interface projection`).toMatch(
            /--oct-font-(display|body|transcript)|--octant-ui-font-family/,
          );
        }
      }
    }
  });

  it("leaves no interface text frozen at a pixel size the setting cannot reach", () => {
    // The `--oct-text-*` ladder moving with the setting only helps the rules
    // that use it. Hundreds of rules named a pixel size directly, which is
    // most of what a user actually reads, so Appearance's interface font size
    // still looked ignored. Each remaining literal below is a size that must
    // NOT follow that setting, and says why.
    const allowed = new Map<string, ReadonlyArray<string>>([
      // These declare the settings themselves.
      [
        "styles.css",
        ["--octant-ui-font-size", "--octant-editor-font-size", "--octant-terminal-font-size"],
      ],
      [
        "styles/octant.css",
        [
          // The transcript carries its own size setting.
          "--oct-transcript-font-size",
          // A decorative glyph, sized to the panel it sits in.
          ".quote-mark",
          // Monospace surfaces follow the code and terminal typography settings.
          ".codeblock",
          ".runpanel-body",
          ".runline .k",
          ".diff",
          ".term",
        ],
      ],
    ]);

    for (const file of collectCssFiles(shippedCssRoot)) {
      const relative = file.slice(shippedCssRoot.length + 1);
      const source = readFileSync(file, "utf8");
      for (const block of cssBlocks(source)) {
        if (!/font-size:\s*\d+px/.test(block.declarations)) continue;
        const selector = block.selector.trim();
        const reasons = allowed.get(relative) ?? [];
        expect(
          reasons.some(
            (reason) => selector.startsWith(reason) || block.declarations.includes(reason),
          ),
          `${relative} ${selector} freezes a font size the interface setting cannot reach`,
        ).toBe(true);
      }
    }
  });

  it("draws a sidebar thread row from the type roles: the title as a row label, every other line as meta, the branch one step under", () => {
    const source = readFileSync(resolve(cssRoot, "shell.css"), "utf8");
    const sizes = new Map<string, Array<string>>();
    for (const block of cssBlocks(source)) {
      if (!block.selector.includes(".sidebar-navigation__thread")) continue;
      for (const match of block.declarations.matchAll(/font-size:\s*([^;]+);/g)) {
        const size = match[1]?.trim() ?? "";
        sizes.set(size, [...(sizes.get(size) ?? []), block.selector.trim()]);
      }
    }
    expect([...sizes.keys()].sort()).toEqual([
      "var(--oct-text-2xs)",
      "var(--oct-type-meta)",
      "var(--oct-type-row-label)",
    ]);
    expect(sizes.get("var(--oct-text-2xs)")).toEqual([".sidebar-navigation__thread-checkout"]);
    expect(sizes.get("var(--oct-type-row-label)")).toEqual([".sidebar-navigation__thread"]);
  });

  it("sets a mono run one step under its line at the plain weight", () => {
    // A mono face draws larger and darker than the interface face at one
    // size, so a branch, a path or an address at its line's own size, or at
    // a weight of its own, stood out of the line it is a detail of.
    const runs: ReadonlyArray<readonly [file: string, selector: string, size: string]> = [
      ["shell.css", ".sidebar-navigation__thread-checkout", "var(--oct-text-2xs)"],
      ["environment.css", ".environment-row__path", "var(--oct-text-2xs)"],
      ["browser-workspace.css", ".browser-workspace__server-address", "var(--oct-text-2xs)"],
      ["surface.css", ".oct-meta.oct-meta--mono", "var(--oct-text-2xs)"],
      ["surface.css", ".oct-meta .oct-meta--mono", "var(--oct-text-2xs)"],
      ["environment.css", ".environment-git-group__mono", "var(--oct-text-2xs)"],
      ["chat.css", ".chat-rich-text code", "var(--oct-text-transcript-code)"],
    ];
    for (const [file, selector, size] of runs) {
      const blocks = cssBlocks(readFileSync(resolve(cssRoot, file), "utf8")).filter(
        (candidate) => candidate.selector.trim() === selector,
      );
      expect(blocks.length, `${file} ${selector} has a rule`).toBeGreaterThan(0);
      const declarations = blocks.map((block) => block.declarations).join("\n");
      expect(declarations, `${file} ${selector} is one step under its line`).toContain(
        `font-size: ${size};`,
      );
      expect(declarations, `${file} ${selector} keeps the plain weight`).not.toMatch(/font-weight/);
    }
    // Outside a meta line an identifier keeps its line's size: a pairing code
    // or a key's fingerprint in a row label drew three steps under its line
    // while the modifier carried a size of its own.
    const modifier = cssBlocks(readFileSync(resolve(cssRoot, "surface.css"), "utf8")).filter(
      (candidate) => candidate.selector.trim() === ".oct-meta--mono",
    );
    expect(modifier.length, "the identifier modifier has a rule").toBeGreaterThan(0);
    expect(modifier.map((block) => block.declarations).join("\n")).not.toMatch(/font-size/);
    // Inline code sets no line of its own height: the mono face's taller box
    // grew a reply line that held code by a pixel.
    const inlineCode = cssBlocks(readFileSync(resolve(cssRoot, "chat.css"), "utf8")).filter(
      (candidate) => candidate.selector.trim() === ".chat-rich-text :not(pre) > code",
    );
    expect(inlineCode.map((block) => block.declarations).join("\n")).toContain("line-height: 1;");
    // A caption's line is a whole pixel, so a section label does not push the
    // rows under it off the grid.
    const caption = cssBlocks(readFileSync(resolve(cssRoot, "environment.css"), "utf8")).filter(
      (candidate) => candidate.selector.trim() === ".environment-card__caption",
    );
    expect(caption.map((block) => block.declarations).join("\n")).toContain(
      "line-height: var(--oct-line-meta);",
    );
    const branch = cssBlocks(readFileSync(resolve(cssRoot, "shell.css"), "utf8")).find(
      (candidate) => candidate.selector.trim() === ".sidebar-navigation__thread-checkout",
    );
    expect(branch?.declarations).toContain("letter-spacing: normal;");
  });

  it("keeps the popup status line on the interface type scale", () => {
    const source = readFileSync(resolve(cssRoot, "components.css"), "utf8");
    const block = cssBlocks(source).find(
      (candidate) => candidate.selector.trim() === ".octant-popover-empty",
    );
    expect(block, ".octant-popover-empty must have a typography rule").toBeDefined();
    expect(block?.declarations).toMatch(/font-size:\s*var\(--oct-text-(?:xs|detail|sm)\)/);
    expect(block?.declarations).not.toMatch(/font-size:\s*\d+px/);
    expect(block?.declarations).not.toMatch(/font-size:\s*[\d.]+rem/);
  });

  it("keeps the board's visible labels and cards on interface typography", () => {
    const source = readFileSync(resolve(cssRoot, "octant.css"), "utf8");
    expect(source).not.toMatch(/--oct-font-(ui|sans)\b/);
    for (const selector of [".board-col-head", ".board-card-title", ".board-card-facts"]) {
      const block = cssBlocks(source).find((candidate) => candidate.selector.trim() === selector);
      expect(block, `${selector} must have an explicit typography rule`).toBeDefined();
      expect(block?.declarations).toMatch(/font-family:\s*var\(--oct-font-display\);/);
      expect(block?.declarations).not.toMatch(/font-family:\s*var\(--oct-font-mono\);/);
    }
  });
  it("sizes Environment's, the sidebar's and Settings' section heads, row labels and meta lines from the three type roles", () => {
    // Section heads were 12, 13 and 14px and row labels 14 or 15px depending
    // on the surface; each kind now reads one role token.
    const octant = readFileSync(resolve(cssRoot, "octant.css"), "utf8");
    expect(octant).toContain("--oct-type-section-head: var(--oct-text-2xs);");
    expect(octant).toContain("--oct-type-row-label: var(--oct-text-detail);");
    expect(octant).toContain("--oct-type-meta: var(--oct-text-xs);");
    const roles: ReadonlyArray<
      readonly [
        file: string,
        role: "section-head" | "row-label" | "meta",
        selectors: ReadonlyArray<string>,
      ]
    > = [
      ["surface.css", "section-head", [".oct-nav-group"]],
      ["surface.css", "row-label", [".oct-nav-name", ".oct-row-label"]],
      ["surface.css", "meta", [".oct-meta"]],
      ["octant.css", "section-head", [".sidebar-section"]],
      ["project-threads.css", "section-head", [".project-section > .sidebar-section"]],
      ["shell.css", "row-label", [".sidebar-navigation__thread"]],
      [
        "shell.css",
        "meta",
        [
          ".sidebar-navigation__thread-detail",
          ".sidebar-navigation__thread-state",
          ".sidebar-navigation__thread-age",
          ".project-threads__more",
        ],
      ],
      ["environment.css", "row-label", [".environment-row", ".environment-row__title"]],
      // The inspector pairs the caption and the live reading on one line.
      [
        "environment.css",
        "meta",
        [
          ".environment-card__caption",
          ".environment-card__header-meta",
          ".environment-row__detail",
        ],
      ],
      ["environment-details.css", "section-head", [".environment-subagents__subheading"]],
      ["environment-details.css", "row-label", [".environment-thread-pr__title"]],
      ["environment-details.css", "meta", [".environment-thread-pr__meta"]],
      ["settings.css", "section-head", [".setgroup-head", ".settings-search-results__section"]],
      ["settings.css", "row-label", [".setrow-label", ".settings-view__setting-copy"]],
      [
        "settings.css",
        "meta",
        [".setrow-hint", ".setrow-more", ".setrow-default", ".settings-view__description"],
      ],
    ];
    for (const [file, role, selectors] of roles) {
      const blocks = cssBlocks(readFileSync(resolve(cssRoot, file), "utf8"));
      for (const selector of selectors) {
        const declarations = blocks
          .filter((block) =>
            block.selector
              .split(",")
              .map((part) => part.trim())
              .includes(selector),
          )
          .map((block) => block.declarations)
          .join("\n");
        expect(declarations, `${file} ${selector} has a rule`).not.toBe("");
        expect(declarations, `${file} ${selector} is a ${role}`).toContain(
          `font-size: var(--oct-type-${role});`,
        );
      }
    }
    // A section head is medium in the meta ink wherever it stands.
    for (const [file, selector] of [
      ["surface.css", ".oct-nav-group"],
      ["octant.css", ".sidebar-section"],
      ["environment.css", ".environment-card__caption"],
      ["settings.css", ".setgroup-head"],
    ] as const) {
      const declarations = cssBlocks(readFileSync(resolve(cssRoot, file), "utf8"))
        .filter((block) => block.selector === selector)
        .map((block) => block.declarations)
        .join("\n");
      expect(declarations, `${file} ${selector}`).toContain(
        "font-weight: var(--oct-weight-medium);",
      );
      expect(declarations, `${file} ${selector}`).toContain("color: var(--oct-meta);");
    }
  });
  it("draws the glyph in a sidebar thread row's meta line in the meta ink, the ink of the words beside it", () => {
    // DESIGN.md: icons at rest take the muted ink. The bridge maps `--oct-muted`
    // to the secondary ink, so a glyph set in it drew a step brighter than the
    // meta text it stands next to.
    const blocks = cssBlocks(readFileSync(resolve(cssRoot, "shell.css"), "utf8"));
    for (const selector of [
      ".sidebar-navigation__thread-project > svg",
      ".sidebar-navigation__thread-checkout > svg",
      ".sidebar-navigation__thread-environment > svg",
      ".sidebar-navigation__thread-host > svg",
      ".sidebar-navigation__thread-count > svg",
    ]) {
      const declarations = blocks
        .filter((block) => block.selector.split(",").some((part) => part.trim() === selector))
        .map((block) => block.declarations)
        .join("\n");
      expect(declarations, selector).toContain("color: var(--oct-meta);");
      expect(declarations, selector).not.toContain("--oct-muted");
    }
  });
});

function cssBlocks(
  source: string,
): ReadonlyArray<{ readonly selector: string; readonly declarations: string }> {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].map((match) => ({
    selector: (match[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
    declarations: match[2] ?? "",
  }));
}

function collectCssFiles(root: string): ReadonlyArray<string> {
  const files: Array<string> = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) files.push(...collectCssFiles(path));
    else if (entry.isFile() && entry.name.endsWith(".css")) files.push(path);
  }
  return files;
}
