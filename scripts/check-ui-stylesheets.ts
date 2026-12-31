import { readdir, readFile, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

/**
 * Enforces the stylesheet half of the component contract:
 * feature stylesheets may place a surface but must not repaint it. The
 * component boundary check covers .tsx; this one covers every .css file the
 * renderer ships.
 *
 * Colour literals and undefined tokens fail closed. The other rules ratchet against
 * `scripts/ui-stylesheet-baseline.json`: a file may not add a finding, and a
 * fix must lower the recorded count so the baseline never overstates.
 */

const WEB_SOURCE = "apps/web/src";
const STYLESHEET_EXTENSION = /\.css$/;
const COMPONENT_EXTENSION = /(?<!\.test)\.tsx$/;
/** Scripts that may set a custom property at runtime: the renderer and the theme packages. */
const SCRIPT_EXTENSION = /(?<!\.test)\.tsx?$/;
const TOKEN_SCRIPT_SOURCES = ["apps/web/src", "packages/theme/src", "packages/contracts/src"];
export const BASELINE_PATH = "scripts/ui-stylesheet-baseline.json";

export type StylesheetRule =
  | "color-literal"
  | "font-size-scale"
  | "motion-literal"
  | "important"
  | "heavy-weight"
  | "control-repaint"
  | "spacing-scale"
  | "radius-token"
  | "control-height-scale"
  | "undefined-token"
  | "spring-scope"
  | "float-blur"
  | "backdrop-prefix"
  | "dialog-width";

export interface StylesheetFinding {
  readonly rule: StylesheetRule;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

export type StylesheetBaseline = Readonly<
  Partial<Record<StylesheetRule, Readonly<Record<string, number>>>>
>;

/** The one accepted exception: a block that depicts one fixed scheme on purpose,
 * such as a light/dark preview swatch, and so must not follow the active theme. */
const EXCEPTION_MARKER = /ui-style-exception:\s*fixed-scheme/;

// `color-mix()` is how a theme token is tinted, so the call itself is not a raw
// colour; a literal written inside one is still caught by the alternatives here.
const COLOR_LITERAL =
  /(?:#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|\b(?:(?:rgb|hsl)a?|hwb|lab|lch|oklab|oklch|color)\([^)]*\))/;

// The multipliers a raw `calc(N * var(--oct-text-step))` may use: steps of the
// type scale in DESIGN.md that octant.css and surface.css name (11 2xs, 12 xs,
// 13 detail, 14 sm, 17 lg, 20 xl, 26 2xl, 28 title, 36 3xl). A token is its
// step rounded to a whole pixel and a raw calc is not, so feature CSS reads
// the token (maintainer decision, 2026-12-02). A chrome type role
// (`--oct-type-*`: section head, row label, meta) names one of those tokens,
// so reading the role is reading the scale.
const SCALE_STEPS = new Set([11, 12, 13, 14, 17, 20, 26, 28, 36]);
const SCALE_TOKEN =
  /^var\(--(?:oct-text-[a-z0-9-]+|oct-type-[a-z0-9-]+|oct-fs-[a-z0-9-]+|oct-transcript-font-size|octant-(?:ui|editor|terminal)-font-size)\)$/;
const SCALE_CALC = /^calc\((\d+) \* var\(--oct-text-step\)\)$/;

const MOTION_PROPERTY =
  /^(?:transition|transition-duration|transition-delay|animation|animation-duration|animation-delay)$/;
// `0s`, `0ms`, and `0.01ms` are the reduced-motion idiom, not a chosen duration.
const MOTION_LITERAL = /(?<![\w.-])(?!0(?:\.01)?m?s\b)\d*\.?\d+m?s\b/;
const MOTION_TOKEN = /var\(--oct-motion-[a-z-]+\)/;

// The spring is for three large surfaces only (DESIGN.md, "Motion"): Settings'
// sheet, a dialog, and the sidebar sliding open or shut. Anything smaller
// stays on the standard curves, and every reading sits behind both Reduce
// motion switches by construction, so neither one depends on a later rule
// winning the cascade.
const SPRING_TOKEN = /var\(\s*--oct-(?:ease|motion)-spring-surface\s*\)/;
const SPRING_DEFINITION = /^--oct-(?:ease|motion)-spring-surface$/;
const SPRING_SUBJECT =
  /^(?:\.octant-dialog__popup|\.octant-sheet__popup|(?:\.[\w-]+)*\.shell-frame(?![\w-])(?:\.[\w-]+)*\[data-octant-sidebar-sliding\])$/;
// One media query that wants motion, joined only by `and`: a `not`, or a
// comma that adds another query, would let the rule apply under Reduce motion.
const MOTION_WANTED_MEDIA =
  /^@media\s+(?:\([^()]*\)\s+and\s+)*\(\s*prefers-reduced-motion:\s*no-preference\s*\)(?:\s+and\s+\([^()]*\))*$/;
const MOTION_WANTED_SETTING = ':not([data-octant-reduced-motion="true"])';
// The setting lives on the root, so only a guard on the root stops the spring.
const MOTION_WANTED_ROOT = /(?:^|[\s(])(?:html|:root):not\(\[data-octant-reduced-motion="true"\]\)/;

const SPACING_PROPERTY =
  /^(?:gap|row-gap|column-gap|padding(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?|margin(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?)$/;
const SPACING_LITERAL = /(?<![\w.-])(\d*\.?\d+)px\b/g;

// A corner is a radius token, `0`, `50%`, or the 1-4px of a chart bar, mark or
// status dot (DESIGN.md, "Radii"). Every component of the
// value must be one of those on its own: a token with a fallback, a token next
// to a literal, or a token plus a length is a literal corner in disguise. The
// one derived form is a part inside a control, the control radius less the
// padding between them, never below 2px: `calc(token - Npx)`, optionally
// floored with `max(1-4px, …)`. Existing code spells it that way.
const RADIUS_PROPERTY =
  /^border(?:-(?:top|bottom)-(?:left|right)|-(?:start|end)-(?:start|end))?-radius$/;
const RADIUS_TOKEN_VAR = String.raw`var\(\s*--(?:oct-)?radius(?:-[a-z0-9]+)*\s*\)`;
const RADIUS_TOKEN = new RegExp(`^${RADIUS_TOKEN_VAR}$`);
const RADIUS_INSET = new RegExp(String.raw`^calc\(\s*${RADIUS_TOKEN_VAR}\s+-\s+\d*\.?\d+px\s*\)$`);
const RADIUS_FLOORED_INSET = new RegExp(String.raw`^max\(\s*[1-4]px\s*,\s*(calc\(.*\))\s*\)$`);
const RADIUS_KEYWORD = /^(?:0|0px|50%|inherit|initial|unset|revert|revert-layer)$/;
const RADIUS_MARK_PX = /^[1-4]px$/;

/** Split on whitespace and `/` that sit outside any parentheses. */
function topLevelParts(value: string): ReadonlyArray<string> {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0 && (char === "/" || /\s/.test(char))) {
      if (current !== "") parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current !== "") parts.push(current);
  return parts;
}

function radiusPartOnScale(part: string): boolean {
  if (RADIUS_KEYWORD.test(part) || RADIUS_MARK_PX.test(part) || RADIUS_TOKEN.test(part)) {
    return true;
  }
  if (RADIUS_INSET.test(part)) return true;
  const floored = RADIUS_FLOORED_INSET.exec(part);
  return floored !== null && RADIUS_INSET.test(floored[1] ?? "");
}

function radiusOnScale(value: string): boolean {
  const bare = value.replace(IMPORTANT_ANNOTATION, "").trim().toLowerCase();
  const parts = topLevelParts(bare);
  return parts.length > 0 && parts.every(radiusPartOnScale);
}

// Recipe controls take their height in rem so they grow with the interface
// size, rounded to a whole 2px. At the default root (14px, the default
// interface size) DESIGN.md allows 20, 24, 28 and 32px; a recipe asking for
// another height is off the control scale. Measured at the former 13px root,
// the check passed recipes that drew 26 and 30px controls at the default.
const CONTROL_HEIGHT_PX = [20, 24, 28, 32];
const ROOT_PX = 14;
const RECIPE_SOURCE = /(?:^|\/)ui\/(?:base|shadcn)\/(?:.+\/)?[^/]+\.tsx$/;
const FIXED_SIZE_UTILITY = /(?<![\w-])(?:h|size)-\[([^\]\s]+)\]/g;
// `rounded-[…]` and `rounded-(--token)`; Tailwind writes a space as `_`, and a
// bare `--token` inside brackets is a variable read, so `rounded-[--oct-radius-sm]`
// and `rounded-(--oct-radius-sm)` are the same corner.
const ARBITRARY_RADIUS_UTILITY =
  /(?<![\w-])rounded(?:-(?:[a-z]{1,2}))?-(?:\[([^\]\s]+)\]|\((--[^)\s]+)\))/g;
// Every inline spelling of a corner: camelCase or quoted kebab keys, and an
// `el.style.x =` or `style.setProperty("x", …)` assignment.
const RADIUS_CAMEL = String.raw`border(?:(?:Top|Bottom)(?:Left|Right)|(?:Start|End)(?:Start|End))?Radius`;
const RADIUS_KEBAB = String.raw`border(?:-(?:top|bottom)-(?:left|right)|-(?:start|end)-(?:start|end))?-radius`;
const INLINE_RADIUS_SITE = new RegExp(
  [
    String.raw`(?<![\w$.])["']?${RADIUS_CAMEL}["']?\s*:`,
    String.raw`(?<![\w$.])["']${RADIUS_KEBAB}["']\s*:`,
    String.raw`\.style\s*(?:\.${RADIUS_CAMEL}|\[\s*["'](?:${RADIUS_CAMEL}|${RADIUS_KEBAB})["']\s*\])\s*=(?!=)`,
    String.raw`\.setProperty\(\s*["']${RADIUS_KEBAB}["']\s*,`,
  ].join("|"),
  "g",
);

/** The source text of the expression that starts at `from`, up to the `,`, `;`,
 * `}` or `)` that ends it at the same nesting level. */
function expressionAt(source: string, from: number): string {
  let depth = 0;
  let quote = "";
  for (let index = from; index < source.length; index += 1) {
    const char = source.charAt(index);
    if (quote !== "") {
      if (char === "\\") index += 1;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return source.slice(from, index);
      depth -= 1;
    } else if (depth === 0 && (char === "," || char === ";")) return source.slice(from, index);
  }
  return source.slice(from);
}

const WHOLE_STRING = /^\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1\s*$/;
const WHOLE_NUMBER = /^\s*(\d*\.?\d+)\s*$/;
const QUOTED_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
// A number that is a result of the expression, not an operand of a comparison.
const RESULT_NUMBER = /(?:^|[?:]|\?\?|\|\||&&)\s*(\d*\.?\d+)(?![\w.%])/g;

const OPERATOR_BEFORE = /(?:[!=]==?\s*|(?<!=)[<>]=?\s*|\.\w+\(\s*)$/;
const OPERATOR_AFTER = /^\s*(?:[!=]==?|(?<!=)[<>]=?|\.)/;

/** A string that is only compared or searched for (`kind === "pill"`,
 * `list.includes("x")`) is never the corner. A form this does not recognise is
 * read as a result, so the check errs towards a finding. */
function isComparisonOperand(expression: string, index: number, length: number): boolean {
  const before = expression.slice(0, index);
  const openBrackets = before.split("[").length - before.split("]").length;
  return (
    openBrackets > 0 ||
    OPERATOR_BEFORE.test(before) ||
    OPERATOR_AFTER.test(expression.slice(index + length))
  );
}

/** Judge an inline corner expression. A plain literal is judged in full. A
 * conditional or a template can only be judged by the literals it spells out:
 * an off-scale px string or a numeric result. A value read from a variable
 * has no literal to judge and passes. */
function inlineRadiusOffScale(expression: string): string | null {
  const whole = WHOLE_STRING.exec(expression);
  if (whole !== null && !(whole[1] === "`" && (whole[2] ?? "").includes("${"))) {
    const text = whole[2] ?? "";
    return radiusOnScale(text) ? null : text;
  }
  const bareNumber = WHOLE_NUMBER.exec(expression);
  if (bareNumber !== null) {
    const text = `${bareNumber[1]}px`;
    return radiusOnScale(text) ? null : text;
  }
  for (const literal of expression.matchAll(QUOTED_LITERAL)) {
    if (isComparisonOperand(expression, literal.index, literal[0].length)) continue;
    const text = (literal[2] ?? "").replace(/\$\{[^}]*\}/g, "x");
    const hasPlaceholder = text !== (literal[2] ?? "");
    if (!hasPlaceholder) {
      if (!radiusOnScale(text)) return text;
      continue;
    }
    for (const length of text.matchAll(/(?<![\w.-])(\d*\.?\d+)px\b/g)) {
      if (!radiusOnScale(length[0])) return length[0];
    }
  }
  for (const result of expression.replace(QUOTED_LITERAL, '""').matchAll(RESULT_NUMBER)) {
    const text = `${result[1]}px`;
    if (!radiusOnScale(text)) return text;
  }
  return null;
}

const MEASURE = /^(\d*\.?\d+)(rem|px)$/;

function measurePx(text: string): number | null {
  const measure = MEASURE.exec(text.trim());
  if (measure === null) return null;
  return Number(measure[1]) * (measure[2] === "rem" ? ROOT_PX : 1);
}

/** CSS `round(strategy?, value, interval)` at the default root. Null when the
 * expression cannot be evaluated here (a `var()`, a `calc()`, no interval). */
function roundedPx(expression: string): number | null {
  const call = /^round\(([^()]*)\)$/.exec(expression);
  if (call === null) return null;
  const args = (call[1] ?? "").split(",");
  const first = args[0]?.trim() ?? "";
  const strategy = /^(?:up|down|nearest|to-zero)$/.test(first) ? first : "nearest";
  const operands = strategy === first ? args.slice(1) : args;
  if (operands.length !== 2) return null;
  const value = measurePx(operands[0] ?? "");
  const interval = measurePx(operands[1] ?? "");
  if (value === null || interval === null || interval <= 0) return null;
  const steps = value / interval;
  const whole =
    strategy === "up"
      ? Math.ceil(steps)
      : strategy === "down"
        ? Math.floor(steps)
        : strategy === "to-zero"
          ? Math.trunc(steps)
          : Math.round(steps);
  return whole * interval;
}

/** A rounded height is judged by its rounded result. An expression this check
 * cannot evaluate keeps the old reading: the first measure it spells out. */
function controlHeightOnScale(value: string): boolean {
  const px =
    roundedPx(value) ??
    measurePx(
      /^round\((?:(?:up|down|nearest|to-zero),)?([^,]+),[^)]*\)$/.exec(value)?.[1] ?? value,
    );
  if (px === null) return true;
  return CONTROL_HEIGHT_PX.some((step) => Math.abs(px - step) < 0.2);
}

const ACCESSIBILITY_MEDIA =
  /prefers-reduced-motion|prefers-reduced-transparency|prefers-contrast|forced-colors/;

// DESIGN.md's weight ladder: 400 body, 500 labels, 600 emphasis (section and
// card titles, counts), 700 the page title alone. Anything past 600 is a
// title's weight and is refused outside the title roles below.
const HEAVY_WEIGHT = /^(?:bold|bolder|var\(--oct-weight-title\))$/;

// The title weight is the page title's and the welcome greeting's alone: the
// type roles in surface.css may use it, and anywhere else it is as heavy as
// any other bold. Allowing it by token rather than by number keeps a feature
// from writing 700 and calling it a title.
const TITLE_WEIGHT = "var(--oct-weight-title)";
const TITLE_ROLE_FILE = "styles/surface.css";

// CSS allows whitespace between `!` and the keyword and matches the keyword
// case-insensitively, so `! IMPORTANT` is the same annotation as `!important`.
// Anchoring to the end of the value keeps quoted text such as
// `content: "Use !important"` and a suffixed `!important-foo` out of the rule.
const IMPORTANT_ANNOTATION = /!\s*important\s*$/i;

/** `!important` and casing must not let a weight slip past the 600 limit. */
function isHeavyWeight(value: string): boolean {
  const weight = value.replace(IMPORTANT_ANNOTATION, "").trim().toLowerCase();
  const numeric = Number(weight);
  return Number.isFinite(numeric) && weight !== "" ? numeric > 600 : HEAVY_WEIGHT.test(weight);
}

/** Only an `@media` rule that names an accessibility feature earns the
 * `!important` exemption; a selector that merely spells one out does not. */
function isAccessibilityFallback(headers: ReadonlyArray<string>): boolean {
  return headers.some((header) => /^@media\b/.test(header) && ACCESSIBILITY_MEDIA.test(header));
}

// A feature stylesheet may place or size a shared control, never repaint
// it. These are the properties that recipe owns.
const PAINT_PROPERTY =
  /^(?:background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?(?:-(?:color|width|style))?|border-(?:top|bottom)-(?:left|right)-radius|border-(?:start-start|start-end|end-start|end-end)-radius|border-radius|box-shadow|color|outline(?:-color|-width|-style)?)$/;
const PRIMITIVE_OPENING =
  /<(Octant(?:Button|IconButton|Card|Badge|Input|Select|Textarea|Checkbox|Switch))\b/g;
// `unstyled` hands the paint to the feature, but only when it is statically on:
// `unstyled={false}` leaves the recipe in charge.
const UNSTYLED_ON = /\bunstyled(?![\w-])(?!\s*=\s*\{\s*false\s*\})/;
// The bare variant is the button recipe's own way of handing the paint over:
// it draws nothing, so the feature stylesheet styling it repaints nothing.
const BARE_VARIANT = /\bvariant\s*=\s*(?:"bare"|'bare'|\{\s*(?:"bare"|'bare')\s*\})/;
const CLASS_ATTRIBUTE = /\bclassName\s*=\s*/;
const STRING_LITERAL = /"([^"]*)"|'([^']*)'|`([^`$]*)`/g;

/**
 * Classes that feature code hands to an Octant primitive, so a stylesheet
 * rule ending in that class is styling the primitive itself.
 */
export function collectPrimitiveClasses(
  sources: Readonly<Record<string, string>>,
): ReadonlyMap<string, string> {
  const classes = new Map<string, string>();
  for (const source of Object.values(sources)) {
    for (const match of source.matchAll(PRIMITIVE_OPENING)) {
      const primitive = match[1] ?? "";
      const attributes = readAttributes(source, match.index + match[0].length);
      // `unstyled` hands the paint to the feature on purpose; OctantTextarea
      // does the same for `composer-input`, the system prompt.
      if (
        UNSTYLED_ON.test(attributes) ||
        BARE_VARIANT.test(attributes) ||
        /\bcomposer-input\b/.test(attributes)
      ) {
        continue;
      }
      for (const className of classNamesIn(attributes)) {
        if (/^[a-z][\w-]*$/.test(className) && className !== "window-no-drag") {
          classes.set(className, primitive);
        }
      }
    }
  }
  return classes;
}

/**
 * The attribute text of one JSX element. A regex cannot stop at the right `>`
 * — an arrow function, a generic, or a nested element inside a prop all carry
 * one — so braces, brackets, quotes, and nested elements are counted instead.
 */
function readAttributes(source: string, start: number): string {
  // The open delimiters, innermost last. Only a `>` that closes an open `<`
  // ends a nested element; any other `>` is an operator inside a braced prop
  // (`hits.length > 0`), and one at the bottom ends the tag itself.
  const open: string[] = [];
  let quote: string | undefined;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (quote !== undefined) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    // `=>` and `>=` are operators inside a prop, not a tag boundary; a nested
    // element opens with `<` followed by a name, never `<=` or `< `.
    if (char === ">" && (source[index - 1] === "=" || source[index + 1] === "=")) continue;
    if (char === "<" && source[index + 1] !== ">" && !/[A-Za-z_$/]/.test(source[index + 1] ?? "")) {
      continue;
    }
    if (char === "{" || char === "(" || char === "[" || char === "<") open.push(char);
    else if (char === "}" || char === ")" || char === "]") open.pop();
    else if (char === ">") {
      if (open.length === 0) return source.slice(start, index);
      if (open[open.length - 1] === "<") open.pop();
    }
  }
  return source.slice(start);
}

/** Every static class literal a `className` expression can contribute. */
function classNamesIn(attributes: string): ReadonlyArray<string> {
  const at = CLASS_ATTRIBUTE.exec(attributes);
  if (at === null) return [];
  const expression = readClassExpression(attributes, at.index + at[0].length);
  const names: string[] = [];
  for (const literal of expression.matchAll(STRING_LITERAL)) {
    const text = literal[1] ?? literal[2] ?? literal[3] ?? "";
    names.push(...text.trim().split(/\s+/).filter(Boolean));
  }
  return names;
}

/** The value of one `className=`, whether it is a string or a braced call. */
function readClassExpression(attributes: string, start: number): string {
  const first = attributes[start];
  if (first === '"' || first === "'") {
    const end = attributes.indexOf(first, start + 1);
    return end === -1 ? attributes.slice(start) : attributes.slice(start, end + 1);
  }
  if (first !== "{") return "";
  let depth = 0;
  for (let index = start; index < attributes.length; index += 1) {
    const char = attributes[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return attributes.slice(start, index + 1);
    }
  }
  return attributes.slice(start);
}

/**
 * The selector a declaration really carries. A nested block resolves its `&`
 * against the selector that encloses it, and an at-rule contributes none of
 * its own. A comma-separated parent resolves against its whole text, which
 * errs toward reporting rather than missing a repaint.
 */
function resolvedSelector(headers: ReadonlyArray<string>): string {
  let resolved = "";
  for (const header of headers) {
    if (header.startsWith("@")) continue;
    if (resolved === "") resolved = header;
    else if (header.includes("&")) resolved = header.split("&").join(resolved);
    else resolved = `${resolved} ${header}`;
  }
  return resolved;
}

// A menu, popover, select, combobox or disclosure is the one float,
// and its corner is the large radius. Only the rule whose subject is the popup
// counts: a descendant of one keeps its own corner.
const FLOAT_SUBJECT =
  /\[data-slot=["'](?:dropdown-menu|context-menu|popover|select|combobox)-content["']\]|\.workspace-disclosure(?![\w-])/;
const FLOAT_RADIUS = /^var\(\s*--oct-radius-lg\s*\)$/;
// A float takes its backdrop filter only through the token, or none. The
// token is what each window gets right: the browser's blur over its opaque
// page, and none in the desktop window, whose renderer draws no backdrop
// filter. A plain blur written on a float left the thread's sharp text showing
// through it in the transparent desktop window.
const BACKDROP_PROPERTY = "backdrop-filter";
// The build writes the prefix itself. Written by hand beside the standard name
// it made the build drop the standard one, and Chromium and Firefox read only
// that: menus stood see-through over sharp text wherever the app was built.
const BACKDROP_PREFIXED = "-webkit-backdrop-filter";
// Every surface that takes the float fill, the list the float recipe in
// components.css names, not only the menus that share the large corner.
const FLOAT_BLUR_SUBJECT =
  /\[data-slot=["'](?:dropdown-menu|context-menu|popover|select|combobox)-content["']\]|\.(?:workspace-disclosure|octant-dialog__popup|octant-sheet__popup|project-dialog|folder-picker|octant-preview-card|guided-tour__card|thread-info__panel|palette|toast)(?![\w-])/;
const FLOAT_BLUR = /^(?:var\(\s*--octant-float-blur\s*\)|none)$/;

// A dialog is as wide as one of three tokens (DESIGN.md, "OctantDialog"). Twenty
// widths a few pixels apart made each dialog look like it came from another
// app, so a new width is a new reason, and it is written down here.
const DIALOG_WIDTH_TOKEN = /^var\(\s*--oct-dialog-(?:sm|md|lg)\s*\)$/;
/** The dialogs with a width of their own, by the class that sets it, and why. */
export const DIALOG_WIDTH_EXCEPTIONS: ReadonlyMap<string, string> = new Map([
  [".thread-snooze", "a short list of times beside the row it belongs to"],
  [".sidebar-row-layout-dialog", "its rows wrap at the same chip as on the Sidebar settings page"],
  [".attachment-file-dialog--pdf", "a PDF page at its reading size"],
  [".pr-lightbox", "a picture as large as the window allows"],
  [".canvas-deck-player", "a deck presented over the whole window"],
  [".canvas-design-player", "a design played over the whole window"],
  [".image-preview-dialog", "a picture as large as the window allows"],
  [".design-studio-dialog", "a workspace of its own over the window"],
  [".first-run", "the welcome: its landscape stands beside a step of the usual width"],
]);
/** A dialog's own class: the popup's, or one a dialog family names itself by. */
const DIALOG_CLASS = /\.octant-dialog__popup(?![\w-])|\.[a-z][\w-]*-dialog(?![\w-])/;

function selectorCompounds(selector: string): ReadonlyArray<string> {
  return selector.split(",").map(
    (part) =>
      part
        .trim()
        .split(/[\s>+~]+/)
        .pop() ?? "",
  );
}

function hasOwnDialogWidth(compound: string): boolean {
  return [...compound.matchAll(/\.[a-z][\w-]*/g)].some(([name]) =>
    DIALOG_WIDTH_EXCEPTIONS.has(name),
  );
}

function dialogWidthProblem(value: string, selector: string): string | undefined {
  if (DIALOG_WIDTH_TOKEN.test(value.trim())) return undefined;
  return selectorCompounds(selector).every(hasOwnDialogWidth)
    ? undefined
    : `--octant-dialog-width ${value} on ${selector} is not --oct-dialog-sm, --oct-dialog-md or --oct-dialog-lg`;
}

/** A width set past the variable: the shared popup's cap beats it, or it beats the three widths. */
function dialogFrameProblem(property: string, value: string, selector: string): string | undefined {
  if (!/\d(?:px|rem|em|vw)\b/.test(value) || value.includes("--octant-dialog-width")) {
    return undefined;
  }
  const subjects = selectorCompounds(selector).filter((compound) => DIALOG_CLASS.test(compound));
  return subjects.every(hasOwnDialogWidth)
    ? undefined
    : `${property} ${value} on ${selector} sets a dialog's width past --octant-dialog-width`;
}

/** Every selector of the rule ends on one of the spring's three surfaces. */
function isSpringSubject(header: string): boolean {
  return header.split(",").every((selector) => {
    const compound =
      selector
        .trim()
        .split(/[\s>+~]+/)
        .pop() ?? "";
    return SPRING_SUBJECT.test(compound);
  });
}

function springScopeProblem(
  property: string,
  isToken: boolean,
  headers: ReadonlyArray<string>,
): string | undefined {
  if (isToken) return `${property} passes the spring on under another name`;
  const selector = resolvedSelector(headers);
  if (!isSpringSubject(selector)) {
    const subject =
      selector
        .split(",")
        .pop()
        ?.trim()
        .split(/[\s>+~]+/)
        .pop() ?? selector;
    return `${property} moves ${subject} on the spring, which only a sheet, a dialog and the sidebar's slide may use`;
  }
  if (!headers.some((header) => MOTION_WANTED_MEDIA.test(header.trim()))) {
    return `${property} reads the spring outside @media (prefers-reduced-motion: no-preference), so the system's Reduce motion would not stop it`;
  }
  if (!selector.split(",").every((part) => MOTION_WANTED_ROOT.test(part.trim()))) {
    return `${property} reads the spring without html${MOTION_WANTED_SETTING}, so Octant's Reduce motion setting would not stop it`;
  }
  return undefined;
}

function isFloatSubject(header: string, subject: RegExp = FLOAT_SUBJECT): boolean {
  return header.split(",").some((selector) => {
    const compound =
      selector
        .trim()
        .split(/[\s>+~]+/)
        .pop() ?? "";
    return subject.test(compound);
  });
}

function repaintedPrimitive(
  header: string,
  primitiveClasses: ReadonlyMap<string, string>,
): { readonly className: string; readonly primitive: string } | undefined {
  for (const selector of header.split(",")) {
    const compound =
      selector
        .trim()
        .split(/[\s>+~]+/)
        .pop() ?? "";
    for (const match of compound.matchAll(/\.([a-z][\w-]*)/g)) {
      const className = match[1] ?? "";
      const primitive = primitiveClasses.get(className);
      if (primitive !== undefined) return { className, primitive };
    }
  }
  return undefined;
}

interface Declaration {
  readonly property: string;
  readonly value: string;
  readonly line: number;
  readonly exempt: boolean;
  readonly headers: ReadonlyArray<string>;
}

/** Blank out comments while keeping every newline so line numbers survive. */
function stripComments(source: string): { readonly text: string; readonly markers: number[] } {
  const markers: number[] = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (comment, offset: number) => {
    if (EXCEPTION_MARKER.test(comment)) markers.push(offset + comment.length);
    return comment.replace(/[^\n]/g, " ");
  });
  return { text, markers };
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * A deliberately small reader: oxfmt keeps these files regular, so blocks and
 * `property: value;` pairs are enough. An exception marker exempts the next
 * block that opens after it.
 */
function readDeclarations(source: string): ReadonlyArray<Declaration> {
  const { text, markers } = stripComments(source);
  const declarations: Declaration[] = [];
  const headers: string[] = [];
  const exemptDepths: number[] = [];
  let pendingMarker = markers.shift();
  let segmentStart = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      headers.push(text.slice(segmentStart, index).trim());
      if (pendingMarker !== undefined && pendingMarker <= index) {
        exemptDepths.push(headers.length);
        pendingMarker = markers.shift();
      }
      segmentStart = index + 1;
    } else if (char === "}") {
      if (exemptDepths[exemptDepths.length - 1] === headers.length) exemptDepths.pop();
      headers.pop();
      segmentStart = index + 1;
    } else if (char === ";") {
      const segment = text.slice(segmentStart, index);
      const colon = segment.indexOf(":");
      if (colon > 0 && headers.length > 0) {
        const property = segment.slice(0, colon).trim();
        if (/^(?:--|-)?[a-zA-Z][\w-]*$/.test(property)) {
          declarations.push({
            property,
            value: segment
              .slice(colon + 1)
              .replace(/\s+/g, " ")
              .trim(),
            line: lineAt(text, segmentStart + segment.search(/\S/)),
            exempt: exemptDepths.length > 0,
            headers: [...headers],
          });
        }
      }
      segmentStart = index + 1;
    }
  }
  return declarations;
}

function fontSizeOnScale(value: string): boolean {
  if (value === "inherit" || SCALE_TOKEN.test(value)) return true;
  const calc = SCALE_CALC.exec(value);
  return calc !== null && SCALE_STEPS.has(Number(calc[1]));
}

function spacingOnScale(value: string): boolean {
  const withoutVarFallbacks = value.replace(/var\([^)]*\)/g, "");
  for (const match of withoutVarFallbacks.matchAll(SPACING_LITERAL)) {
    const number = Number(match[1]);
    if (number > 2 && (!Number.isInteger(number) || number % 4 !== 0)) return false;
  }
  return true;
}

/** A `var()` with no fallback: the only kind that fails silently when its name is wrong. */
const BARE_VAR = /var\(\s*(--[\w-]+)\s*\)/g;
const TOKEN_DEFINITION = /(--[\w-]+)\s*:/g;
const PROPERTY_RULE = /@property\s+(--[\w-]+)/g;
/** Set on a popup by the positioning library at runtime, never by a stylesheet. */
const LIBRARY_TOKENS = new Set([
  "--available-width",
  "--available-height",
  "--anchor-width",
  "--anchor-height",
  "--transform-origin",
]);

/**
 * The custom properties a script sets at runtime: a quoted `"--name"`, or a
 * `--name-${...}` template whose prefix stands for a family of names.
 */
export function collectScriptedTokens(sources: Readonly<Record<string, string>>): {
  readonly names: ReadonlySet<string>;
  readonly prefixes: ReadonlyArray<string>;
} {
  const names = new Set<string>();
  const prefixes = new Set<string>();
  for (const source of Object.values(sources)) {
    for (const match of source.matchAll(/["'`](--[\w-]+)["'`]/g)) names.add(match[1] ?? "");
    for (const match of source.matchAll(/(--[\w-]+)\s*:/g)) names.add(match[1] ?? "");
    for (const match of source.matchAll(/["'`](--[\w-]+-)\$\{/g)) {
      const prefix = match[1] ?? "";
      // `--octant-${role}` names a whole namespace, not a family. Accepting it
      // would wave through every `--octant-*` typo, which is most of the tokens
      // this check exists to guard; those roles are declared in the stylesheets.
      if (!/^--[a-z]+-$/.test(prefix)) prefixes.add(prefix);
    }
  }
  return { names, prefixes: [...prefixes] };
}

export function findStylesheetFindings(
  files: Readonly<Record<string, string>>,
  primitiveClasses: ReadonlyMap<string, string> = new Map(),
): ReadonlyArray<StylesheetFinding> {
  const findings: StylesheetFinding[] = [];
  for (const [file, source] of Object.entries(files).sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const normalized = file.split(sep).join("/");
    for (const declaration of readDeclarations(source)) {
      const { property, value, line, exempt, headers } = declaration;
      const isToken = property.startsWith("--");
      // A standard property name is ASCII case-insensitive; a custom property
      // name is not, so only the standard names are folded.
      const name = isToken ? property : property.toLowerCase();
      const push = (rule: StylesheetRule, detail: string): void => {
        findings.push({ rule, file: normalized, line, detail });
      };

      if (!isToken && !exempt) {
        const color = COLOR_LITERAL.exec(value);
        if (color) push("color-literal", `${property} uses a raw colour: ${color[0]}`);
      }
      if (name === "font-size" && !fontSizeOnScale(value)) {
        push("font-size-scale", `font-size ${value} is not a type-scale token`);
      }
      if (!isToken && RADIUS_PROPERTY.test(name) && !radiusOnScale(value)) {
        push("radius-token", `${property} ${value} is not a radius token`);
      }
      if (
        !isToken &&
        name === "border-radius" &&
        !FLOAT_RADIUS.test(value.trim()) &&
        isFloatSubject(resolvedSelector(headers))
      ) {
        push("radius-token", `${property} ${value} on a floating surface is not --oct-radius-lg`);
      }
      if (name === BACKDROP_PREFIXED) {
        push("backdrop-prefix", `write backdrop-filter alone: the build adds ${property}`);
      }
      if (
        !isToken &&
        name === BACKDROP_PROPERTY &&
        !FLOAT_BLUR.test(value.trim()) &&
        isFloatSubject(resolvedSelector(headers), FLOAT_BLUR_SUBJECT)
      ) {
        push("float-blur", `${property} ${value} on a floating surface is not --octant-float-blur`);
      }
      if (name === "--octant-dialog-width") {
        const problem = dialogWidthProblem(value, resolvedSelector(headers));
        if (problem !== undefined) push("dialog-width", problem);
      }
      if (name === "width" || name === "max-width") {
        const problem = dialogFrameProblem(property, value, resolvedSelector(headers));
        if (problem !== undefined) push("dialog-width", problem);
      }
      if (!isToken && !exempt && SPACING_PROPERTY.test(name) && !spacingOnScale(value)) {
        push("spacing-scale", `${property} ${value} is off the 4px spacing scale`);
      }
      if (!isToken && MOTION_PROPERTY.test(name) && !MOTION_TOKEN.test(value)) {
        const literal = MOTION_LITERAL.exec(value);
        if (literal) push("motion-literal", `${property} uses a raw duration: ${literal[0]}`);
      }
      if (SPRING_TOKEN.test(value) && !SPRING_DEFINITION.test(name)) {
        const problem = springScopeProblem(property, isToken, headers);
        if (problem !== undefined) push("spring-scope", problem);
      }
      if (IMPORTANT_ANNOTATION.test(value) && !isAccessibilityFallback(headers)) {
        push("important", `${property} uses !important outside an accessibility fallback`);
      }
      const titleRole = value.trim() === TITLE_WEIGHT && normalized.endsWith(TITLE_ROLE_FILE);
      if (!isToken && name === "font-weight" && isHeavyWeight(value) && !titleRole) {
        push("heavy-weight", `font-weight ${value} is a title's weight outside the title roles`);
      }
      if (!isToken && PAINT_PROPERTY.test(name)) {
        const repainted = repaintedPrimitive(resolvedSelector(headers), primitiveClasses);
        if (repainted) {
          push(
            "control-repaint",
            `${property} repaints ${repainted.primitive} through .${repainted.className}`,
          );
        }
      }
    }
  }
  return findings;
}

/**
 * The shape rules that live in component source rather than a stylesheet: a
 * recipe's fixed control height, and a corner written as a literal in a class
 * or an inline style. Tailwind's named corners (`rounded-md`) resolve to the
 * radius tokens in tailwind.css, so only an arbitrary value can go off them.
 */
export function findComponentScaleFindings(
  files: Readonly<Record<string, string>>,
): ReadonlyArray<StylesheetFinding> {
  const findings: StylesheetFinding[] = [];
  for (const [file, source] of Object.entries(files).sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const normalized = file.split(sep).join("/");
    const push = (rule: StylesheetRule, index: number, detail: string): void => {
      findings.push({ rule, file: normalized, line: lineAt(source, index), detail });
    };
    if (RECIPE_SOURCE.test(normalized)) {
      for (const match of source.matchAll(FIXED_SIZE_UTILITY)) {
        const value = match[1] ?? "";
        if (!controlHeightOnScale(value)) {
          push("control-height-scale", match.index, `${match[0]} is off the 20/24/28/32 scale`);
        }
      }
    }
    for (const match of source.matchAll(ARBITRARY_RADIUS_UTILITY)) {
      const value =
        match[2] !== undefined
          ? `var(${match[2]})`
          : (match[1] ?? "").replace(/^(--[a-z0-9-]+)$/, "var($1)").replace(/_/g, " ");
      if (!radiusOnScale(value)) {
        push("radius-token", match.index, `${match[0]} is not a radius token`);
      }
    }
    for (const match of source.matchAll(INLINE_RADIUS_SITE)) {
      const offScale = inlineRadiusOffScale(expressionAt(source, match.index + match[0].length));
      if (offScale !== null) {
        push("radius-token", match.index, `corner ${offScale} is not a radius token`);
      }
    }
  }
  return findings;
}

/**
 * References to a custom property that nothing defines.
 *
 * A misspelt token with no fallback is not an error to the browser: the
 * declaration is dropped at computed-value time, so a background goes
 * transparent and a border takes the text colour. Fifteen of these had shipped,
 * every one a slip between the two token vocabularies. A token may be defined
 * in any stylesheet, so the names are gathered before any file is judged.
 */
export function findUndefinedTokenFindings(
  files: Readonly<Record<string, string>>,
  scripted: ReturnType<typeof collectScriptedTokens> = { names: new Set(), prefixes: [] },
): ReadonlyArray<StylesheetFinding> {
  const definedTokens = new Set<string>(LIBRARY_TOKENS);
  for (const source of Object.values(files)) {
    const { text } = stripComments(source);
    for (const match of text.matchAll(TOKEN_DEFINITION)) definedTokens.add(match[1] ?? "");
    for (const match of text.matchAll(PROPERTY_RULE)) definedTokens.add(match[1] ?? "");
  }
  const isDefined = (name: string): boolean =>
    definedTokens.has(name) ||
    scripted.names.has(name) ||
    scripted.prefixes.some((prefix) => name.startsWith(prefix));
  const findings: StylesheetFinding[] = [];
  for (const [file, source] of Object.entries(files).sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    for (const { property, value, line } of readDeclarations(source)) {
      for (const reference of value.matchAll(BARE_VAR)) {
        const token = reference[1] ?? "";
        if (isDefined(token)) continue;
        findings.push({
          rule: "undefined-token",
          file: file.split(sep).join("/"),
          line,
          detail: `${property} reads ${token}, which nothing defines`,
        });
      }
    }
  }
  return findings;
}

export function countFindings(
  findings: ReadonlyArray<StylesheetFinding>,
): Record<StylesheetRule, Record<string, number>> {
  const counts: Record<StylesheetRule, Record<string, number>> = {
    "color-literal": {},
    "font-size-scale": {},
    "motion-literal": {},
    important: {},
    "heavy-weight": {},
    "control-repaint": {},
    "spacing-scale": {},
    "radius-token": {},
    "control-height-scale": {},
    "undefined-token": {},
    "spring-scope": {},
    "float-blur": {},
    "backdrop-prefix": {},
    "dialog-width": {},
  };
  for (const finding of findings) {
    const byFile = counts[finding.rule];
    byFile[finding.file] = (byFile[finding.file] ?? 0) + 1;
  }
  return counts;
}

export interface BaselineProblem {
  readonly kind: "exceeded" | "stale";
  readonly rule: StylesheetRule;
  readonly file: string;
  readonly recorded: number;
  readonly current: number;
}

/** Colour literals never ratchet: a raw colour is a defect the day it lands. */
const RATCHETED_RULES: ReadonlyArray<StylesheetRule> = [
  "font-size-scale",
  "motion-literal",
  "important",
  "heavy-weight",
  "control-repaint",
  "spacing-scale",
  "radius-token",
  "control-height-scale",
];

export function compareWithBaseline(
  findings: ReadonlyArray<StylesheetFinding>,
  baseline: StylesheetBaseline,
): ReadonlyArray<BaselineProblem> {
  const counts = countFindings(findings);
  const problems: BaselineProblem[] = [];
  // Never baselined: the renderer holds none of these, so one is always new.
  for (const rule of [
    "color-literal",
    "undefined-token",
    "spring-scope",
    "float-blur",
    "backdrop-prefix",
    "dialog-width",
  ] as const) {
    for (const file of Object.keys(counts[rule]).sort()) {
      const current = counts[rule][file] ?? 0;
      problems.push({ kind: "exceeded", rule, file, recorded: 0, current });
    }
  }
  for (const rule of RATCHETED_RULES) {
    const recorded = baseline[rule] ?? {};
    const files = new Set([...Object.keys(recorded), ...Object.keys(counts[rule])]);
    for (const file of [...files].sort()) {
      const before = recorded[file] ?? 0;
      const current = counts[rule][file] ?? 0;
      if (current > before)
        problems.push({ kind: "exceeded", rule, file, recorded: before, current });
      else if (current < before)
        problems.push({ kind: "stale", rule, file, recorded: before, current });
    }
  }
  return problems;
}

export function serializeBaseline(findings: ReadonlyArray<StylesheetFinding>): string {
  const counts = countFindings(findings);
  const baseline: Record<string, Record<string, number>> = {};
  for (const rule of RATCHETED_RULES) {
    const byFile = counts[rule];
    const files = Object.keys(byFile).sort();
    if (files.length === 0) continue;
    baseline[rule] = Object.fromEntries(files.map((file) => [file, byFile[file] ?? 0]));
  }
  return `${JSON.stringify(baseline, null, 2)}\n`;
}

async function rendererFiles(root: string): Promise<{
  readonly stylesheets: Readonly<Record<string, string>>;
  readonly components: Readonly<Record<string, string>>;
}> {
  const stylesheets: Record<string, string> = {};
  const components: Record<string, string> = {};
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = resolve(directory, entry.name);
      const key = relative(root, absolute).split(sep).join("/");
      if (entry.isDirectory()) {
        await visit(absolute);
      } else if (entry.isFile() && STYLESHEET_EXTENSION.test(entry.name)) {
        stylesheets[key] = await readFile(absolute, "utf8");
      } else if (entry.isFile() && COMPONENT_EXTENSION.test(entry.name)) {
        components[key] = await readFile(absolute, "utf8");
      }
    }
  };
  await visit(resolve(root, WEB_SOURCE));
  return { stylesheets, components };
}

async function scriptSources(root: string): Promise<Readonly<Record<string, string>>> {
  const sources: Record<string, string> = {};
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.isFile() && SCRIPT_EXTENSION.test(entry.name)) {
        sources[relative(root, absolute).split(sep).join("/")] = await readFile(absolute, "utf8");
      }
    }
  };
  for (const directory of TOKEN_SCRIPT_SOURCES) await visit(resolve(root, directory));
  return sources;
}

async function main(): Promise<void> {
  const root = resolve(import.meta.dir, "..");
  const { stylesheets, components } = await rendererFiles(root);
  const findings = [
    ...findStylesheetFindings(stylesheets, collectPrimitiveClasses(components)),
    ...findComponentScaleFindings(components),
    ...findUndefinedTokenFindings(stylesheets, collectScriptedTokens(await scriptSources(root))),
  ];
  const baselineFile = resolve(root, BASELINE_PATH);

  if (process.argv.includes("--write-baseline")) {
    await writeFile(baselineFile, serializeBaseline(findings));
    console.log(`Wrote ${BASELINE_PATH}.`);
    return;
  }

  const baseline = JSON.parse(await readFile(baselineFile, "utf8")) as StylesheetBaseline;
  const problems = compareWithBaseline(findings, baseline);
  if (problems.length === 0) {
    console.log(
      "Stylesheets match the type, motion, spacing, radius, control-height, and colour contract.",
    );
    return;
  }

  for (const problem of problems) {
    if (problem.kind === "stale") {
      console.error(
        `${problem.file}: ${problem.rule} fell from ${String(problem.recorded)} to ${String(problem.current)}; run \`bun scripts/check-ui-stylesheets.ts --write-baseline\` to record the improvement.`,
      );
      continue;
    }
    console.error(
      `${problem.file}: ${problem.rule} rose from ${String(problem.recorded)} to ${String(problem.current)}:`,
    );
    for (const finding of findings) {
      if (finding.rule === problem.rule && finding.file === problem.file) {
        console.error(`  ${finding.file}:${String(finding.line)} ${finding.detail}`);
      }
    }
  }
  process.exitCode = 1;
}

if (import.meta.main) await main();
