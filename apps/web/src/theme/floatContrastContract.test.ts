import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { DEFAULT_THEME_SETTINGS, decodeThemeSettings } from "@octant/contracts/theme";
import {
  contrastRatio,
  MINIMUM_CONTRAST,
  resolveEffectiveTokens,
  THEME_PRESETS,
  type ResolvedTheme,
} from "@octant/theme";
import { describe, expect, it } from "vitest";
import { throughGlass } from "./glassFilter.test-support";

/**
 * Text and marks on a desktop float, scored from the shipped tokens and rules.
 *
 * The pairs are the ones a rendered measurement of the desktop float
 * found under the line (2026-11-28): meta ink on a pointed-at row read 4.04
 * on a dark float and 4.43 on light control hover, and the chosen reasoning
 * segment's accent ink read 3.21 on its wash in dark. The page's own colours
 * are the painted ones the theme engine resolves (what ThemeSettingsProvider
 * writes on the root), the derived float steps come from the stylesheets, and every colour is
 * mixed the way the renderer mixes it, so a change to a fill, an ink or a
 * row's rule moves the score here.
 */

const src = join(process.cwd(), "src");
const read = (name: string): string =>
  readFileSync(join(src, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Splits on commas that are not inside parentheses. */
function topLevel(value: string): ReadonlyArray<string> {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

const normalize = (selector: string): string => selector.replace(/\s+/g, " ").trim();

/** Every declaration of the flat rules whose selector list names `selector`, in source order. */
function declarations(
  css: string,
  selector: string,
  options: { readonly first?: boolean; readonly optional?: boolean } = {},
): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  let matched = false;
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // A statement before the first rule (an `@import`) ends in a semicolon.
    const selectors = topLevel((rule[1] ?? "").split(";").at(-1) ?? "").map(normalize);
    if (!selectors.includes(normalize(selector))) continue;
    matched = true;
    for (const declaration of (rule[2] ?? "").split(/;(?![^(]*\))/)) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      found.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
    if (options.first === true) break;
  }
  if (!matched && options.optional !== true) throw new Error(`No rule names ${selector}.`);
  return found;
}

interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function toOklab({ r, g, b }: Rgba): readonly [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map(toLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]: readonly [number, number, number]): readonly [
  number,
  number,
  number,
] {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => toGamma(Math.min(1, Math.max(0, v)))) as [number, number, number];
}

function percent(value: string): number {
  const scaled = /^calc\(\s*([\d.]+)%\s*\*\s*([\d.]+)\s*\)$/.exec(value);
  if (scaled !== null) return (Number(scaled[1]) * Number(scaled[2])) / 100;
  const plain = /^([\d.]+)%$/.exec(value);
  if (plain === null) throw new Error(`Not a percentage: ${value}`);
  return Number(plain[1]) / 100;
}

/** A colour as the renderer computes it: hex, rgb() or color-mix() (premultiplied, CSS Color 5). */
function parseColor(value: string): Rgba {
  const text = value.trim();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex !== null) {
    const n = Number.parseInt(hex[1] ?? "", 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: 1 };
  }
  const rgb = /^rgb\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)%)?\s*\)$/.exec(text);
  if (rgb !== null) {
    return {
      r: Number(rgb[1]) / 255,
      g: Number(rgb[2]) / 255,
      b: Number(rgb[3]) / 255,
      a: rgb[4] === undefined ? 1 : Number(rgb[4]) / 100,
    };
  }
  // `in oklch` mixes as oklab: the default theme's inks and fills are neutral
  // greys, where the two spaces give the same colour.
  const mix = /^color-mix\(\s*in\s+(oklab|oklch|srgb)\s*,([\s\S]*)\)$/.exec(text);
  if (mix === null) throw new Error(`Cannot read the colour ${text}`);
  const [first, second] = topLevel(mix[2] ?? "").map((stop) => {
    const share = /\s((?:calc\([^)]*\))|[\d.]+%)$/.exec(stop);
    return {
      color: parseColor(share === null ? stop : stop.slice(0, share.index)),
      share: share === null ? undefined : percent(share[1] ?? ""),
    };
  });
  if (first === undefined || second === undefined) throw new Error(`Bad color-mix: ${text}`);
  const p = first.share ?? 1 - (second.share ?? 0.5);
  const perceptual = mix[1] !== "srgb";
  const space = perceptual ? toOklab : (c: Rgba) => [c.r, c.g, c.b] as const;
  const alpha = first.color.a * p + second.color.a * (1 - p);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const [x, y] = [space(first.color), space(second.color)];
  const mixed = [0, 1, 2].map(
    (i) => ((x[i] ?? 0) * first.color.a * p + (y[i] ?? 0) * second.color.a * (1 - p)) / alpha,
  ) as [number, number, number];
  const [r, g, b] = perceptual ? fromOklab(mixed) : mixed;
  return { r, g, b, a: alpha };
}

const over = (top: Rgba, bottom: Rgba): Rgba => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
  a: 1,
});

const toHex = ({ r, g, b }: Rgba): string =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/**
 * One element: its own declarations over what it inherits. A `var()` in a
 * declaration reads this element's values, which is how CSS resolves a custom
 * property: a role a row restates reaches every run inside the row.
 */
class Box {
  readonly #own: ReadonlyMap<string, string>;
  readonly #parent: Box | undefined;
  constructor(own: ReadonlyMap<string, string>, parent?: Box) {
    this.#own = own;
    this.#parent = parent;
  }

  child(...rules: ReadonlyArray<ReadonlyMap<string, string>>): Box {
    const own = new Map<string, string>();
    for (const rule of rules) for (const [name, value] of rule) own.set(name, value);
    return new Box(own, this);
  }

  get(name: string, seen: ReadonlySet<string> = new Set()): string {
    const value = this.#own.get(name);
    if (value === undefined) {
      if (this.#parent === undefined) throw new Error(`Nothing declares ${name}.`);
      return this.#parent.get(name);
    }
    if (seen.has(name)) throw new Error(`${name} refers to itself.`);
    return this.#substitute(value, new Set([...seen, name]));
  }

  #substitute(value: string, seen: ReadonlySet<string>): string {
    // Innermost first, until none is left, so a fallback may itself be a var().
    let current = value;
    for (;;) {
      const next = current.replace(
        /var\((--[\w-]+)(?:\s*,\s*((?:[^()]|\((?:[^()]|\([^()]*\))*\))*))?\)/g,
        (_, name: string, fallback) => {
          try {
            return this.get(name, seen);
          } catch (error) {
            if (typeof fallback === "string") return fallback.trim();
            throw error;
          }
        },
      );
      if (next === current) return next;
      current = next;
    }
  }

  /** The element's own `color`, or the one it inherits. */
  ink(): Rgba {
    const value = this.#own.get("color");
    if (value === undefined) {
      if (this.#parent === undefined) throw new Error("No colour is set.");
      return this.#parent.ink();
    }
    return parseColor(this.#substitute(value, new Set()));
  }

  /** The element's own fill, or transparent. */
  fill(): Rgba {
    const value = this.#own.get("background") ?? this.#own.get("background-color");
    return value === undefined
      ? parseColor("transparent")
      : parseColor(this.#substitute(value, new Set()));
  }
}

/** The ink of `text` over every fill from `layers` (top first) down to the page. */
function score(text: Box, layers: ReadonlyArray<Box>, page: Rgba): number {
  const ground = layers.reduceRight((below, layer) => over(layer.fill(), below), page);
  return contrastRatio(toHex(over(text.ink(), ground)), toHex(ground));
}

const styles = read("styles.css");
const picker = read("providers/composer-model-picker.css");
const bridge = read("styles/octant-bridge.css");
const shadcn = read("styles/shadcn-theme.css");
const components = read("styles/components.css");
const octant = read("styles/octant.css");
const askCards = read("styles/ask-cards.css");
const surface = read("styles/surface.css");
const code = read("styles/code.css");
const shell = read("styles/shell.css");
const settings = read("styles/settings.css");
const github = read("checkout/github-repository-picker.css");
const menuRow = read("ui/shadcn/menu-row.ts");
const fieldPaint = read("ui/shadcn/field-paint.ts");
const button = read("ui/shadcn/button.tsx");
const workList = read("styles/work-list.css");
const pullRequests = read("checkout/pull-request-page.css");
const environment = read("styles/environment.css");
const bootstrap = read("styles/repository-bootstrap-dialog.css");
const chat = read("styles/conversation.css");
const mention = read("folderless/thread-mention-option.css");
const LISTBOX_LIT = '[data-slot="listbox-option"]:is(:hover, [data-active="true"])';

const META = /var\(--(octant-text-muted|oct-meta|muted-foreground)\)/;

/** A run drawn in the meta ink: a rule that stops naming a meta role would otherwise pass as primary. */
function metaRun(css: string, selector: string): ReadonlyMap<string, string> {
  const rule = declarations(css, selector);
  expect(rule.get("color") ?? "", `${selector} is drawn in a meta role`).toMatch(META);
  return rule;
}

/** A Tailwind class's arbitrary value, as the stylesheet it compiles to reads it. */
function utility(recipe: string, prefix: string): string | undefined {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`(?:^|[\\s"])${escaped}(?:\\[([^\\s"]+)\\]|\\(([^\\s"]+)\\))`).exec(
    recipe,
  );
  if (found === null) return undefined;
  return found[1] === undefined ? `var(${found[2] ?? ""})` : found[1].replace(/_/g, " ");
}

const LIGHT = 'html[data-octant-theme-mode="light"]';
const FLOAT = '[data-slot="popover-content"]';

type Scheme = "dark" | "light";

function theme(scheme: Scheme, presetId = "system"): ResolvedTheme {
  return resolveEffectiveTokens(
    decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: scheme,
      [`${scheme}PresetId`]: presetId,
    }),
    false,
  );
}

/** What ThemeSettingsProvider writes on the root for a theme, as the window paints it. */
function painted(resolved: ResolvedTheme): ReadonlyMap<string, string> {
  return new Map([
    ...Object.entries(resolved.painted).map(
      ([role, color]) => [`--octant-${role}`, color] as const,
    ),
    ["--octant-workspace-base", resolved.surfaces.base],
    ["--octant-float", resolved.surfaces.popup],
    ["--octant-card-surface", resolved.surfaces.card],
    ["--oct-composer-tint", resolved.surfaces.composer],
  ]);
}

/** The root before any theme is applied: the stylesheets' own declarations alone. */
function firstFrame(scheme: Scheme): Map<string, string> {
  const own = new Map<string, string>();
  const layers = [
    declarations(styles, ":root", { first: true }),
    declarations(bridge, ":root", { first: true }),
    declarations(shadcn, ":root"),
    declarations(components, ":root"),
    ...(scheme === "light"
      ? [
          declarations(styles, LIGHT),
          declarations(shadcn, LIGHT),
          declarations(components, LIGHT, { optional: true }),
        ]
      : []),
  ];
  for (const layer of layers) for (const [name, value] of layer) own.set(name, value);
  own.set("color", "var(--octant-text-primary)");
  return own;
}

function root(scheme: Scheme, presetId?: string): Box {
  // The provider writes every painted role on the root's own style, over the
  // stylesheet's first-paint copy of it.
  return new Box(new Map([...firstFrame(scheme), ...painted(theme(scheme, presetId))]));
}

/** A float in the desktop app: the shared float roles and its fill. */
function float(scheme: Scheme, presetId?: string): Box {
  return root(scheme, presetId).child(declarations(components, FLOAT));
}

/** What a float's glass leaves of a page that is one grey: 0 for black, 255 for white. */
function behindFloat(scheme: Scheme, grey: number): Rgba {
  const level = throughGlass(root(scheme).get("--octant-float-blur"), grey) / 255;
  return { r: level, g: level, b: level, a: 1 };
}

/** The page that is hardest on a float's words: a white one in dark, a black one in light. */
const hardest = (scheme: Scheme): Rgba => behindFloat(scheme, scheme === "dark" ? 255 : 0);

const presets = (scheme: Scheme) =>
  THEME_PRESETS.filter((preset) => preset.supportedModes.includes(scheme));

const TEXT = MINIMUM_CONTRAST["normal-text"];
const MARK = MINIMUM_CONTRAST["non-text"];

describe.each(["dark", "light"] as const)("the first frame in %s", (scheme) => {
  it("paints every surface, line and ink in the colour the theme then writes there", () => {
    const resolved = theme(scheme);
    const written = painted(resolved);
    const before = new Box(firstFrame(scheme));
    const after = new Box(new Map([...firstFrame(scheme), ...written]));
    // Every role the provider paints, its aliases, and the surfaces the
    // stylesheet mixes: a value that moved would flash when the theme lands.
    const names = [
      ...Object.keys(resolved.painted).map((role) => `--octant-${role}`),
      "--octant-workspace-base",
      "--octant-float",
      "--octant-card",
    ];
    const declared = firstFrame(scheme);
    // Nothing is drawn with a chart's ramps before a theme is there.
    expect(
      names.filter((name) => !declared.has(name) && !name.startsWith("--octant-chart-")),
    ).toEqual([]);
    for (const name of names.filter((each) => declared.has(each))) {
      expect(toHex(parseColor(before.get(name))), name).toBe(toHex(parseColor(after.get(name))));
    }
    for (const [alias, role] of [
      ["sidebar-opaque", "sidebar"],
      ["surface", "workspace"],
      ["surface-canvas", "workspace"],
      ["surface-raised", "floating"],
      ["surface-muted", "control"],
      ["surface-hover", "control-hover"],
      ["surface-selected", "selection"],
      ["border-subtle", "border"],
    ] as const) {
      expect(before.get(`--octant-${alias}`), alias).toBe(resolved.painted[role]);
    }
    expect(toHex(parseColor(before.get("--octant-card-surface")))).toBe(resolved.surfaces.card);
  });
});

describe("an opaque desktop window", () => {
  it("shows the dark page's colour before its page has painted", () => {
    const presentation = readFileSync(
      join(process.cwd(), "../desktop/src/windowPresentation.ts"),
      "utf8",
    );
    const shown = /OPAQUE_WINDOW_COLOR = "(#[0-9a-f]{6})"/.exec(presentation)?.[1];
    expect(shown).toBe(theme("dark").painted["workspace"]);
  });
});

describe.each(["dark", "light"] as const)("text on a desktop float in %s", (scheme) => {
  const page = () => hardest(scheme);
  const workspace = () => parseColor(root(scheme).get("--octant-workspace"));

  it("keeps every ink readable over any page, at rest, on a lit row and on a pressed one, in every preset", () => {
    for (const preset of presets(scheme)) {
      const menu = float(scheme, preset.id);
      for (const grey of [0, 255]) {
        const behind = behindFloat(scheme, grey);
        const row = (step: string) =>
          menu.child(new Map([["background", `var(--octant-float-${step})`]]));
        for (const role of [
          "--octant-text-strong",
          "--octant-text-primary",
          "--octant-text-secondary",
          "--octant-text-muted",
          "--octant-float-meta",
        ]) {
          const ink = new Map([["color", `var(${role})`]]);
          const at = `${role} in ${preset.id} over ${String(grey)}`;
          expect(score(menu.child(ink), [menu], behind), at).toBeGreaterThanOrEqual(TEXT);
          for (const step of ["control", "hover", "pressed"]) {
            const lit = row(step);
            expect(
              score(lit.child(ink), [lit, menu], behind),
              `${at}, ${step}`,
            ).toBeGreaterThanOrEqual(TEXT);
          }
        }
        for (const role of [
          "--octant-danger-text",
          "--octant-warning-text",
          "--octant-success-text",
        ]) {
          expect(
            score(menu.child(new Map([["color", `var(${role})`]])), [menu], behind),
            `${role} in ${preset.id} over ${String(grey)}`,
          ).toBeGreaterThanOrEqual(TEXT);
        }
      }
    }
  });

  it("draws the picker's sticky headings solid in the opaque float's colour while the models scroll, so no row shows through one", () => {
    const menu = float(scheme);
    const heading = menu.child(
      declarations(picker, ".composer-model-picker__catalog-heading", { first: true }),
    );
    expect(toHex(heading.fill())).toBe(toHex(parseColor(menu.get("--octant-float"))));
    expect(heading.fill().a).toBe(1);
    // At rest nothing is under it, and a ground of its own would be a patch on the glass.
    expect(picker.replace(/\s+/g, " ")).toContain(
      "@container not scroll-state(scrollable: top) { .composer-model-picker__catalog-heading { background: transparent; } }",
    );
  });

  it("keeps destructive choices readable over a bright desktop and on the pressed row", () => {
    expect(menuRow).toContain("data-destructive:text-destructive");
    const menu = float(scheme);
    const choice = menu.child(
      declarations(surface, ".oct-menu-option[data-destructive]"),
      new Map([["color", "var(--destructive)"]]),
    );
    const pressed = choice.child(
      declarations(surface, ".oct-menu-option[data-destructive][data-highlighted]"),
      new Map([
        ["color", "var(--destructive)"],
        ["background", "var(--octant-float-pressed)"],
      ]),
    );
    expect(score(choice, [menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(pressed, [pressed, menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps a destructive button's label readable at rest, pointed at and pressed", () => {
    const destructive = /destructive:\s*"([^"]*)"/.exec(button)?.[1] ?? "";
    expect(destructive).toContain("text-destructive");
    for (const [ground, onFloat] of [
      [float(scheme), true],
      [root(scheme), false],
    ] as const) {
      for (const state of ["bg-", "hover:bg-", "active:bg-"]) {
        const fill = utility(destructive, state);
        expect(fill, state).toBeDefined();
        const ink = utility(destructive, state.replace("bg-", "text-")) ?? "var(--destructive)";
        const face = ground.child(
          new Map([
            ["background", fill ?? ""],
            ["color", ink],
          ]),
        );
        const layers = onFloat ? [face, ground] : [face];
        expect(score(face, layers, onFloat ? page() : workspace()), state).toBeGreaterThanOrEqual(
          TEXT,
        );
      }
    }
  });

  it("keeps a pointed-at model row's meta line readable", () => {
    const menu = float(scheme);
    for (const state of [":hover", ":focus-within", '[data-selected="true"]']) {
      const row = menu.child(declarations(picker, `.composer-model-picker__row${state}`));
      const detail = row.child(metaRun(picker, ".composer-model-picker__model-detail"));
      const hint = row.child(declarations(octant, ".octant-kbd"));
      expect(score(detail, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
      expect(score(hint, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps a model setting's value readable on its row at rest and lit", () => {
    const menu = float(scheme);
    const rest = menu.child(declarations(picker, ".composer-model-picker__setting-row"));
    const value = metaRun(picker, ".composer-model-picker__setting-value");
    expect(score(rest.child(value), [menu], page())).toBeGreaterThanOrEqual(TEXT);
    for (const state of [":hover:not(:disabled)", '[aria-expanded="true"]']) {
      const lit = rest.child(declarations(picker, `.composer-model-picker__setting-row${state}`));
      expect(score(lit.child(value), [lit, menu], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps a highlighted menu row's shortcut and detail readable and its check mark visible", () => {
    // Every pick-list's row is the one recipe: it takes the hover fill when
    // highlighted and carries the option class the shared rule keys on.
    expect(menuRow).toContain("data-highlighted:bg-accent");
    expect(menuRow).toContain("oct-menu-option");
    const menu = float(scheme);
    const row = menu.child(
      new Map([["background", "var(--accent)"]]),
      declarations(surface, ".oct-menu-option[data-highlighted]", { optional: true }),
    );
    const shortcut = row.child(declarations(octant, ".octant-kbd"));
    const description = row.child(declarations(surface, ".oct-menu-detail"));
    const check = row.child(declarations(styles, ".octant-menu__indicator"));
    expect(score(shortcut, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(description, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(check, [row, menu], page())).toBeGreaterThanOrEqual(MARK);
  });

  it("keeps the folder, branch or repository detail on a lit popover row readable", () => {
    const menu = float(scheme);
    const cases = [
      [
        [declarations(components, ".octant-popover-option:hover")],
        shell,
        ".composer-folder-selector__option-path",
      ],
      [
        [declarations(shell, '.composer-folder-selector__option[data-active="true"]')],
        shell,
        ".composer-folder-selector__option-path",
      ],
      [
        [declarations(github, ".github-picker__option--active")],
        github,
        ".github-picker__option-meta",
      ],
    ] as const;
    for (const [rules, css, meta] of cases) {
      const row = menu.child(declarations(components, ".octant-popover-option"), ...rules);
      const detail = row.child(metaRun(css, meta));
      expect(score(detail, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps a resting search placeholder, a group label and a shortcut readable", () => {
    const menu = float(scheme);
    const field = menu.child(declarations(components, ".octant-popover-search"));
    const input = field.child(declarations(components, ".octant-popover-search input"));
    const placeholder = input.child(
      declarations(components, ".octant-popover-search input::placeholder"),
    );
    expect(score(placeholder, [input, field, menu], page())).toBeGreaterThanOrEqual(TEXT);
    const group = menu.child(metaRun(components, ".octant-popover-group"));
    expect(score(group, [menu], page())).toBeGreaterThanOrEqual(TEXT);
    const shortcut = menu.child(declarations(octant, ".octant-kbd"));
    expect(score(shortcut, [menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps the search field's placeholder readable while the field has focus", () => {
    const menu = float(scheme);
    const field = menu.child(
      declarations(components, ".octant-popover-search"),
      declarations(components, ".octant-popover-search:focus-within"),
    );
    const input = field.child(declarations(components, ".octant-popover-search input"));
    const placeholder = input.child(
      declarations(components, ".octant-popover-search input::placeholder"),
    );
    expect(score(placeholder, [input, field, menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps a pointed-at typeahead row's meta and its state readable", () => {
    // The `#` and path typeaheads draw the keyboard's row as a secondary
    // button, and pointing at a row makes it that row, so it also takes the
    // button's hover step.
    const secondary = /secondary:\s*"([^"]*)"/.exec(button)?.[1] ?? "";
    const hover = utility(secondary, "hover:bg-");
    expect(hover).toContain("var(--secondary)");
    const menu = float(scheme);
    const row = menu.child(
      new Map([["background", hover ?? ""]]),
      declarations(surface, LISTBOX_LIT, { optional: true }),
    );
    const meta = row.child(metaRun(chat, ".thread-mention__meta"));
    const state = meta.child(declarations(mention, ".thread-mention__state", { optional: true }));
    const attention = meta.child(
      declarations(mention, '.thread-mention__state[data-status="attention"]'),
    );
    expect(score(meta, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(state, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    // The keyboard's row with the pointer elsewhere: the button's own fill and
    // the lift a lit row takes.
    const keyboard = menu.child(
      new Map([["background", "var(--secondary)"]]),
      declarations(chat, '.thread-mention__option > button[data-variant="secondary"]'),
    );
    const keyboardMeta = keyboard.child(metaRun(chat, ".thread-mention__meta"));
    expect(score(keyboardMeta, [keyboard, menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(attention, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps a text field's placeholder readable on its wash, focused or not, and apart from typed text", () => {
    // Focus keeps the resting wash and the resting placeholder ink, so one
    // measurement on the wash covers both, in a float and on the page.
    expect(fieldPaint).not.toMatch(/focus-visible:bg-|focus-visible:placeholder:/);
    const ink = utility(fieldPaint, "placeholder:text-") ?? "var(--oct-fg-faint)";
    const menu = float(scheme);
    for (const ground of [menu, root(scheme)]) {
      const field = ground.child(declarations(components, ".oct-field"));
      const placeholder = field.child(new Map([["color", ink]]));
      const typed = field.child(new Map([["color", "var(--oct-fg)"]]));
      const layers = ground === menu ? [field, menu] : [field];
      const under = ground === menu ? page() : workspace();
      const placeholderScore = score(placeholder, layers, under);
      expect(placeholderScore).toBeGreaterThanOrEqual(TEXT);
      // Any closer, a placeholder read as a value already typed.
      expect(score(typed, layers, under)).toBeGreaterThan(placeholderScore * 1.5);
    }
  });

  it("keeps the value on a pointed-at or open Where row readable", () => {
    const menu = float(scheme);
    for (const state of [":not(:disabled):hover", '[aria-expanded="true"]']) {
      const row = menu.child(
        declarations(code, ".code-where__row"),
        declarations(code, `.code-where__row:is(button)${state}`),
      );
      const value = row.child(metaRun(code, ".code-where__row-value"));
      expect(score(value, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });
});

describe.each(["dark", "light"] as const)("meta on a lit row on the page in %s", (scheme) => {
  const page = () => parseColor(root(scheme).get("--octant-workspace"));

  it("keeps a Settings search result's section readable under the pointer or the keyboard", () => {
    // The pointer and the keyboard light the same one row: the pointer moves
    // the selection, so there is no second, hover-only fill to measure.
    const row = root(scheme).child(
      declarations(settings, '.settings-search-results__option[aria-selected="true"]'),
    );
    const section = row.child(metaRun(settings, ".settings-search-results__section"));
    expect(score(section, [row], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps run times and other table metadata legible on hovered and selected rows in every preset", () => {
    const table = read("styles/surface-table.css");
    const meta = metaRun(surface, ".oct-meta");
    for (const preset of THEME_PRESETS) {
      if (!preset.supportedModes.includes(scheme)) continue;
      const view = root(scheme, preset.id);
      const ground = parseColor(view.get("--octant-workspace"));
      for (const state of [":hover", '[data-selected="true"]']) {
        const row = view.child(declarations(table, `.surface-table__row${state}`));
        expect(
          score(row.child(meta), [row], ground),
          `${preset.id} ${state}`,
        ).toBeGreaterThanOrEqual(TEXT);
      }
    }
  });

  it("keeps the word of a sidebar row's action readable on every lit row in every preset", () => {
    const action = declarations(shell, ".sidebar-navigation__thread-action--inline");
    for (const preset of THEME_PRESETS) {
      if (!preset.supportedModes.includes(scheme)) continue;
      const view = root(scheme, preset.id);
      const ground = parseColor(view.get("--octant-sidebar"));
      for (const state of [
        ':is(:hover, [aria-expanded="true"])',
        '[data-selected="true"]',
        '[aria-current="page"]',
      ]) {
        const row = view.child(declarations(shell, `.sidebar-navigation__thread${state}`));
        expect(
          score(row.child(action), [row], ground),
          `${preset.id} ${state}`,
        ).toBeGreaterThanOrEqual(TEXT);
      }
    }
  });

  it("keeps the selected issue and pull request author and age readable in every preset", () => {
    const meta = metaRun(workList, ".work-list__meta");
    for (const preset of THEME_PRESETS) {
      if (!preset.supportedModes.includes(scheme)) continue;
      const reader = root(scheme, preset.id).child(declarations(pullRequests, ".pr-page"));
      const issue = reader.child(declarations(workList, '.work-list__row[aria-current="true"]'));
      const selection = reader.child(
        declarations(pullRequests, '.pr-page__watch-row[data-selected="true"]'),
      );
      const request = selection.child(
        declarations(workList, '.work-list__row[aria-pressed="true"]'),
        declarations(pullRequests, ".pr-page__watch-row > .work-list__row[aria-pressed]"),
      );
      expect(score(issue.child(meta), [issue], reader.fill()), preset.id).toBeGreaterThanOrEqual(
        TEXT,
      );
      expect(
        score(request.child(meta), [request, selection], reader.fill()),
        preset.id,
      ).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps the meta on a pointed-at list row readable", () => {
    for (const [css, lit, metaCss, meta] of [
      [workList, ".work-list__row:hover", workList, ".work-list__meta"],
      [
        environment,
        "button.environment-group__header:hover",
        environment,
        ".environment-group__summary",
      ],
      [environment, "button.environment-link:hover", environment, ".environment-row__detail"],
      [
        bootstrap,
        ".repo-bootstrap-dialog__file-row:hover",
        bootstrap,
        ".repo-bootstrap-dialog__file-size",
      ],
    ] as const) {
      const row = root(scheme).child(declarations(css, lit));
      const run = row.child(metaRun(metaCss, meta));
      expect(score(run, [row], page()), `${meta} under ${lit}`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps a focused number field's unit readable", () => {
    for (const [css, field, suffix] of [
      [components, ".octant-number-field:focus-within", ".octant-number-field__suffix"],
      [components, ".octant-number-stepper:focus-within", ".octant-number-stepper__suffix"],
    ] as const) {
      const lit = root(scheme).child(declarations(css, field));
      const unit = lit.child(metaRun(css, suffix));
      expect(score(unit, [lit], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });
});

/**
 * One glass at a thread's foot: the message box, the pills over it and the
 * cards that ask let through what is drawn or scrolls behind them. Their text
 * is scored over the brightest and the darkest page there is, as the glass's
 * own filter leaves it, in every preset.
 */
describe.each(["dark", "light"] as const)(
  "text on the glass at a thread's foot in %s",
  (scheme) => {
    /** A card that asks with its own tokens, and what is under its words. */
    function foot(presetId: string, grey: number): { readonly card: Box; readonly ground: Rgba } {
      const card = root(scheme, presetId)
        .child(declarations(askCards, ":root"))
        .child(
          declarations(octant, ".ask-card:not(.canvas-choice *)"),
          declarations(askCards, ".ask-card"),
          declarations(components, ":where(.ask-card:not(.canvas-choice *))"),
          declarations(components, ".ask-card:not(.canvas-choice *)"),
        );
      const behind = throughGlass(card.get("--octant-foot-blur"), grey) / 255;
      return {
        card,
        ground: over(parseColor(card.get("--octant-foot-glass")), {
          r: behind,
          g: behind,
          b: behind,
          a: 1,
        }),
      };
    }

    /** The lowest score of each named part, over every preset and both pages. */
    function lowest(
      parts: (
        card: Box,
        on: (text: Box, layers?: ReadonlyArray<Box>) => number,
      ) => Record<string, number>,
    ): ReadonlyMap<string, number> {
      const low = new Map<string, number>();
      for (const preset of THEME_PRESETS) {
        if (!preset.supportedModes.includes(scheme)) continue;
        for (const grey of [0, 255]) {
          const { card, ground } = foot(preset.id, grey);
          const scores = parts(card, (text, layers = []) => score(text, layers, ground));
          for (const [part, ratio] of Object.entries(scores))
            low.set(part, Math.min(ratio, low.get(part) ?? Number.POSITIVE_INFINITY));
        }
      }
      return low;
    }

    it("keeps every ink that stands there readable, whatever is behind it, a control that stays on included", () => {
      const row = '.composer-row button[aria-pressed="true"]';
      const soft = new Map([
        ["--oct-accent-soft", declarations(octant, ":root").get("--oct-accent-soft") ?? ""],
      ]);
      const pressed = lowest((card, on) => {
        const control = card.child(soft, declarations(octant, row));
        const pointed = card.child(
          soft,
          declarations(octant, row),
          declarations(octant, `${row}:hover:not(:disabled)`),
        );
        return { rest: on(control, [control]), pointed: on(pointed, [pointed]) };
      });
      for (const [state, ratio] of pressed) expect(ratio, state).toBeGreaterThanOrEqual(TEXT);
      const low = lowest((card, on) =>
        Object.fromEntries(
          [
            "--oct-meta",
            "--octant-text-secondary",
            "--octant-text-primary",
            "--octant-text-strong",
            "--octant-warning-text",
            "--octant-danger-text",
            "--octant-success-text",
          ].map((ink) => [ink, on(card.child(new Map([["color", `var(${ink})`]])))]),
        ),
      );
      for (const [ink, ratio] of low) expect(ratio, ink).toBeGreaterThanOrEqual(TEXT);
    });

    it("keeps who asks, the question, the reason, the place, where and the call readable", () => {
      const low = lowest((card, on) => {
        const head = card.child(declarations(askCards, ".ask-card__head"));
        const well = card.child(declarations(askCards, ".approval-row__well"));
        return {
          who: on(head.child(declarations(askCards, ".ask-card__meta"))),
          place: on(head.child(declarations(askCards, ".ask-card__place"))),
          question: on(card.child(declarations(askCards, ".ask-card__title"))),
          reason: on(card.child(declarations(askCards, ".ask-card__reason"))),
          where: on(card.child(declarations(askCards, ".ask-card__where"))),
          call: on(well, [well]),
        };
      });
      for (const [part, ratio] of low) expect(ratio, part).toBeGreaterThanOrEqual(TEXT);
    });

    it("keeps a field's hint readable on its fill, and lighter than typed text", () => {
      const ink = utility(fieldPaint, "placeholder:text-") ?? "var(--oct-fg-faint)";
      for (const grey of [0, 255]) {
        const { card, ground } = foot("system", grey);
        const field = card.child(declarations(components, ".oct-field"));
        const hint = score(field.child(new Map([["color", ink]])), [field], ground);
        const typed = score(
          field.child(new Map([["color", "var(--oct-fg-strong)"]])),
          [field],
          ground,
        );
        expect(hint).toBeGreaterThanOrEqual(TEXT);
        expect(typed).toBeGreaterThan(hint * 1.5);
      }
    });

    it("keeps a question's option descriptions, its Other… row, headers and limits readable, lit or not", () => {
      const option = declarations(askCards, ".questionnaire__option");
      const description = declarations(askCards, ".questionnaire__option-description");
      const other = declarations(askCards, ".questionnaire__opener .questionnaire__option-text");
      const pointed = ":not(.questionnaire__field):hover";
      const low = lowest((card, on) => {
        const resting = card.child(option);
        // A row under the pointer or chosen is a wash, and the quiet words on it
        // take the row's own ink.
        const lit = (state: string, text: ReadonlyMap<string, string>, quiet: string) => {
          const row = card.child(option, declarations(askCards, `.questionnaire__option${state}`));
          return on(row.child(text, declarations(askCards, quiet)), [row]);
        };
        return {
          "description at rest": on(resting.child(description), [resting]),
          "description under the pointer": lit(
            pointed,
            description,
            ".questionnaire__option:not(.questionnaire__field, [data-disabled]):hover .questionnaire__option-description",
          ),
          "description chosen": lit(
            "[data-checked]",
            description,
            ".questionnaire__option[data-checked] .questionnaire__option-description",
          ),
          "Other… at rest": on(resting.child(other), [resting]),
          "Other… under the pointer": lit(
            pointed,
            other,
            ".questionnaire__opener:hover .questionnaire__option-text",
          ),
          // A question's short header, and the limit on its choices: drawn as the
          // progress line, in the header's ink.
          header: on(card.child(declarations(octant, ".questionnaire__header"))),
          limit: on(
            card.child(
              metaRun(octant, ".provider-question-card__progress"),
              declarations(askCards, ".questionnaire__hint"),
            ),
          ),
        };
      });
      for (const [part, ratio] of low) expect(ratio, part).toBeGreaterThanOrEqual(TEXT);
    });
  },
);

function collectStylesheets(dir: string): ReadonlyArray<string> {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectStylesheets(full));
    } else if (entry.isFile() && entry.name.endsWith(".css")) {
      files.push(full);
    }
  }
  return files;
}

describe("web accent text contrast", () => {
  it("routes all CSS color declarations through the readable accent-fg role instead of the fill token", () => {
    const offenders: string[] = [];
    for (const file of collectStylesheets(src)) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      if (/(?:^|[;{\s])color:\s*[^;]*var\(--oct(?:ant)?-accent(?:\)|,)/m.test(css)) {
        offenders.push(relative(src, file));
      }
    }
    expect(offenders).toEqual([]);

    for (const scheme of ["dark", "light"] as const) {
      const accentText = theme(scheme).painted["accent-text"];
      const workspace = theme(scheme).painted.workspace;
      const floating = toHex(over(float(scheme).fill(), hardest(scheme)));
      expect(accentText, `${scheme} accent-text`).toBeDefined();
      expect(workspace, `${scheme} workspace`).toBeDefined();
      if (accentText === undefined || workspace === undefined) continue;
      expect(
        contrastRatio(accentText, workspace),
        `${scheme} accent-text on workspace`,
      ).toBeGreaterThanOrEqual(TEXT);
      expect(
        contrastRatio(accentText, floating),
        `${scheme} accent-text on floating`,
      ).toBeGreaterThanOrEqual(TEXT);
    }
  });
});
