import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  contrastRatio,
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  MINIMUM_CONTRAST,
} from "@octant/theme";
import { describe, expect, it } from "vitest";
import { FLOAT_FROST_FILTERS } from "./floatFrost";

/**
 * Text and marks on a desktop float, scored from the shipped tokens and rules.
 *
 * The pairs are the ones a rendered measurement of the 96% desktop float
 * found under the line (2026-11-28): meta ink on a pointed-at row read 4.04
 * on a dark float and 4.43 on light control hover, and the chosen reasoning
 * segment's accent ink read 3.21 on its wash in dark. The page's own colours
 * come from the theme engine's defaults (what ThemeSettingsProvider writes on
 * the root), the derived float steps from the stylesheets, and every colour is
 * mixed the way the renderer mixes it, so a change to a fill, an ink or a
 * row's rule moves the score here.
 *
 * Under window Glass, with no ground showing, the float is see-through glass
 * over its frost (maintainer decision, 2026-11-29). The frost counts the way
 * the browser's frosted float is reasoned about: whatever is behind the float
 * is first flattened onto the window colour, so each channel lies between
 * black and white, and then dimmed (dark) or lifted toward pale grey (light)
 * by the filter's own transfer. Every pair is scored over both ends of that
 * range, a white page and a black one behind the float, and the worse counts.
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
    return value.replace(/var\((--[\w-]+)(?:\s*,\s*([^()]*))?\)/g, (_, name: string, fallback) => {
      try {
        return this.get(name, seen);
      } catch (error) {
        if (typeof fallback === "string") return fallback.trim();
        throw error;
      }
    });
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

/**
 * The ink of `text` over every fill from `layers` (top first) down to the
 * page, at the worst of the pages that can be behind it.
 */
function score(text: Box, layers: ReadonlyArray<Box>, pages: ReadonlyArray<Rgba>): number {
  return Math.min(
    ...pages.map((page) => {
      const ground = layers.reduceRight((below, layer) => over(layer.fill(), below), page);
      return contrastRatio(toHex(over(text.ink(), ground)), toHex(ground));
    }),
  );
}

const styles = read("styles.css");
const bridge = read("styles/octant-bridge.css");
const shadcn = read("styles/shadcn-theme.css");
const components = read("styles/components.css");
const octant = read("styles/octant.css");
const surface = read("styles/surface.css");
const code = read("styles/code.css");
const shell = read("styles/shell.css");
const settings = read("styles/settings.css");
const github = read("code/github-repository-picker.css");
const menuRow = read("ui/shadcn/menu-row.ts");
const fieldPaint = read("ui/shadcn/field-paint.ts");
const button = read("ui/shadcn/button.tsx");
const workList = read("styles/work-list.css");
const dock = read("styles/dock.css");
const environment = read("styles/environment.css");
const bootstrap = read("styles/repository-bootstrap-dialog.css");
const chat = read("styles/chat.css");
const mention = read("chat/thread-mention-option.css");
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
/** The desktop app's float with Glass off: dense, as wherever the frost is not drawn. */
const DESKTOP = 'html[data-octant-native-host="true"]:not([data-octant-host-vibrancy="active"])';
const NOT_FROSTED =
  ':not( [data-octant-reduced-transparency="true"], [data-octant-increased-contrast="true"], :has(.app-backdrop) )';
/** The Mac window under Glass with no ground showing: the frosted float. */
const FROSTED = `html[data-octant-native-host="true"][data-octant-host-vibrancy="active"]${NOT_FROSTED}`;
const FLOAT = '[data-slot="popover-content"]';

type Scheme = "dark" | "light";
type Surface = "dense" | "frosted";

function root(scheme: Scheme, surface: Surface = "dense"): Box {
  const own = new Map<string, string>();
  const layers = [
    declarations(styles, ":root", { first: true }),
    declarations(bridge, ":root", { first: true }),
    declarations(shadcn, ":root"),
    ...(scheme === "light" ? [declarations(styles, LIGHT), declarations(shadcn, LIGHT)] : []),
    ...(surface === "dense" ? [declarations(styles, DESKTOP)] : [declarations(styles, FROSTED)]),
  ];
  for (const layer of layers) for (const [name, value] of layer) own.set(name, value);
  // The theme engine writes every role on the root's own style, over the
  // stylesheet's first-paint copy of it.
  const engine = scheme === "light" ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
  for (const [role, value] of Object.entries(engine)) own.set(`--octant-${role}`, value);
  own.set("color", "var(--octant-text-primary)");
  return new Box(own);
}

/**
 * The rule that lifts a float's meta ink under the frost: the one whose
 * selector is the frost's own condition followed by the floats it covers.
 */
function frostedMeta(): ReadonlyMap<string, string> {
  const selector = [...components.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((rule) => normalize(rule[1] ?? ""))
    .find((candidate) => candidate.startsWith(normalize(FROSTED)) && candidate.includes(FLOAT));
  if (selector === undefined) throw new Error("No rule lifts a frosted float's meta ink.");
  return declarations(components, selector);
}

/** A float in the desktop app: the shared float roles and its fill. */
function floatOf(scheme: Scheme, surface: Surface): Box {
  const own = declarations(components, FLOAT);
  return surface === "dense"
    ? root(scheme, surface).child(own)
    : root(scheme, surface).child(own, frostedMeta());
}

/** The frost filter a scheme's float names, read from the shipped rule. */
function frostFilter(scheme: Scheme) {
  const blur = root(scheme, "frosted").get("--octant-float-blur");
  const id = /^url\(#([\w-]+)\)$/.exec(blur)?.[1];
  const filter = FLOAT_FROST_FILTERS.find((candidate) => candidate.id === id);
  if (filter === undefined) throw new Error(`No frost filter for ${blur}.`);
  return filter;
}

/** What can be behind a float: the window's page, or the frost's range of it. */
function backdrops(scheme: Scheme, surface: Surface): ReadonlyArray<Rgba> {
  if (surface === "dense") return [parseColor(root(scheme).get("--octant-workspace"))];
  const { slope, intercept } = frostFilter(scheme);
  return [0, 1].map((channel) => {
    const v = Math.min(1, Math.max(0, channel * slope + intercept));
    return { r: v, g: v, b: v, a: 1 };
  });
}

const TEXT = MINIMUM_CONTRAST["normal-text"];
const MARK = MINIMUM_CONTRAST["non-text"];

describe("the frosted desktop float", () => {
  it("dims and lifts what is behind it exactly as the browser's frost does", () => {
    // The browser's frost, from the dark and light blocks.
    const browserDark = declarations(styles, ":root", { first: true }).get("--octant-float-blur");
    const browserLight = declarations(styles, LIGHT).get("--octant-float-blur");
    expect(browserDark).toBe("blur(40px) saturate(180%) brightness(0.45)");
    expect(browserLight).toBe("blur(40px) saturate(180%) contrast(0.5) brightness(1.5)");
    // contrast(c) is c·x + (1 − c)/2, then brightness(b) scales it.
    expect(frostFilter("dark")).toMatchObject({ slope: 0.45, intercept: 0 });
    expect(frostFilter("light")).toMatchObject({ slope: 0.5 * 1.5, intercept: 0.25 * 1.5 });
  });

  it.each(["dark", "light"] as const)(
    "keeps the browser's fill and lifts meta to the secondary ink, which that fill needs, in %s",
    (scheme) => {
      const browser =
        scheme === "light"
          ? declarations(styles, LIGHT)
          : declarations(styles, ":root", { first: true });
      expect(browser.get("--octant-float-frosted")).toBe(browser.get("--octant-float-glass"));
      const share = Number(
        /var\(--octant-float\) (\d+)%, transparent/.exec(
          browser.get("--octant-float-frosted") ?? "",
        )?.[1],
      );
      const ink = (percent: number, color: string) => {
        const menu = floatOf(scheme, "frosted").child(
          new Map([
            ["background", `color-mix(in srgb, var(--octant-float) ${percent}%, transparent)`],
          ]),
        );
        return score(menu.child(new Map([["color", color]])), [menu], backdrops(scheme, "frosted"));
      };
      // The lifted meta holds at the shipped fill; the theme's own muted ink
      // would not, so the lift is what lets the float stay this clear.
      expect(ink(share, "var(--octant-text-muted)")).toBeGreaterThanOrEqual(TEXT);
      expect(ink(share, root(scheme).get("--octant-text-muted"))).toBeLessThan(TEXT);
    },
  );

  it.each(["dark", "light"] as const)(
    "holds the float's primary, secondary and muted ink over any page in %s",
    (scheme) => {
      const menu = floatOf(scheme, "frosted");
      for (const role of ["primary", "secondary", "muted"]) {
        const ink = menu.child(new Map([["color", `var(--octant-text-${role})`]]));
        expect(score(ink, [menu], backdrops(scheme, "frosted")), role).toBeGreaterThanOrEqual(TEXT);
      }
    },
  );
});

describe.each([
  ["dark", "dense"],
  ["light", "dense"],
  ["dark", "frosted"],
  ["light", "frosted"],
] as const)("text on a %s desktop float, %s", (scheme, fill) => {
  const page = () => backdrops(scheme, fill);
  const float = () => floatOf(scheme, fill);

  it("keeps a pointed-at model row's meta line readable", () => {
    const menu = float();
    for (const state of [":hover", ":focus-within"]) {
      const row = menu.child(declarations(styles, `.composer-model-picker__row${state}`));
      const detail = row.child(metaRun(styles, ".composer-model-picker__model-detail"));
      const hint = row.child(declarations(octant, ".octant-kbd"));
      expect(score(detail, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
      expect(score(hint, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("draws the chosen reasoning segment in an ink that reads on its wash", () => {
    const menu = float();
    const tray = menu.child(declarations(octant, ".segmented"));
    const chosen = tray.child(
      declarations(octant, ".segment"),
      declarations(octant, '.segment[aria-pressed="true"]'),
      declarations(styles, '.composer-model-picker__segments > .segment[aria-pressed="true"]'),
    );
    expect(score(chosen, [chosen, tray, menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps a highlighted menu row's shortcut readable and its check mark visible", () => {
    // Every pick-list's row is the one recipe: it takes the hover fill when
    // highlighted and carries the option class the shared rule keys on.
    expect(menuRow).toContain("data-highlighted:bg-accent");
    expect(menuRow).toContain("oct-menu-option");
    const menu = float();
    const row = menu.child(
      new Map([["background", "var(--accent)"]]),
      declarations(surface, ".oct-menu-option[data-highlighted]", { optional: true }),
    );
    const shortcut = row.child(declarations(octant, ".octant-kbd"));
    const check = row.child(declarations(styles, ".octant-menu__indicator"));
    expect(score(shortcut, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(check, [row, menu], page())).toBeGreaterThanOrEqual(MARK);
  });

  it("keeps the folder, branch or repository detail on a lit popover row readable", () => {
    const menu = float();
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
    const menu = float();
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
    const menu = float();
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
    const menu = float();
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
    // no lift, which the meta ink clears on its own.
    const keyboard = menu.child(new Map([["background", "var(--secondary)"]]));
    const keyboardMeta = keyboard.child(metaRun(chat, ".thread-mention__meta"));
    expect(score(keyboardMeta, [keyboard, menu], page())).toBeGreaterThanOrEqual(TEXT);
    expect(score(attention, [row, menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps a focused text field's placeholder readable", () => {
    expect(fieldPaint).toContain("focus-visible:bg-accent");
    const menu = float();
    const field = menu.child(
      new Map([
        ["background", "var(--accent)"],
        [
          "color",
          utility(fieldPaint, "focus-visible:placeholder:text-") ?? "var(--muted-foreground)",
        ],
      ]),
    );
    expect(score(field, [field, menu], page())).toBeGreaterThanOrEqual(TEXT);
  });

  it("keeps the value on a pointed-at or open Where row readable", () => {
    const menu = float();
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
  const page = () => [parseColor(root(scheme).get("--octant-workspace"))];

  it("keeps a Settings search result's section readable under the pointer or the keyboard", () => {
    for (const state of [":hover", '[aria-selected="true"]']) {
      const row = root(scheme).child(
        declarations(settings, `.settings-search-results__option${state}`),
      );
      const section = row.child(metaRun(settings, ".settings-search-results__section"));
      expect(score(section, [row], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps the meta on a pointed-at list row readable", () => {
    for (const [css, lit, metaCss, meta] of [
      [workList, ".work-list__row:hover", workList, ".work-list__meta"],
      [dock, ".dock-card__action:hover", dock, ".dock-card__meta"],
      [
        environment,
        "button.environment-group__header:hover",
        environment,
        ".environment-group__summary",
      ],
      [environment, "button.environment-link:hover", environment, ".environment-row__detail"],
      [
        environment,
        "button.environment-card__toggle:hover",
        environment,
        ".environment-card__summary",
      ],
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
      [settings, ".octant-number-field:focus-within", ".octant-number-field__suffix"],
      [components, ".octant-number-stepper:focus-within", ".octant-number-stepper__suffix"],
    ] as const) {
      const lit = root(scheme).child(declarations(css, field));
      const unit = lit.child(metaRun(css, suffix));
      expect(score(unit, [lit], page())).toBeGreaterThanOrEqual(TEXT);
    }
  });
});
