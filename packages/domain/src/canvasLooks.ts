import {
  CANVAS_LOOK_IDS,
  CANVAS_MAX_DESIGN_BRAND_TOKENS,
  canvasBrandScheme,
  type CanvasBrandScheme,
  type CanvasLookChoice,
  type CanvasLookId,
} from "@octant/contracts/canvas";
import type { CanvasDesignSystem } from "@octant/contracts/canvas";
import { designBrandTokenRefusal } from "./canvasDesignFrameKit";

/**
 * Octant's six looks. A look is a brand that names its scheme, so a Canvas
 * that wears one draws every typed block and every brand design in it, the
 * same in every window, share, and export. Each look has a light and a dark
 * scheme, and each is built only from the faces Octant bundles.
 */
export { CANVAS_LOOK_IDS, type CanvasLookId };

export interface CanvasLook {
  readonly id: CanvasLookId;
  readonly name: string;
  /** What the look feels like, as the Look menu describes it. */
  readonly character: string;
  /** What it suits, as `describe` tells an agent. */
  readonly madeFor: string;
  /** The text contrast the look keeps on its background and surface. */
  readonly textContrast: number;
  readonly schemes: Readonly<Record<CanvasBrandScheme, Readonly<Record<string, string>>>>;
}

const GEIST = "Geist, system-ui, sans-serif";
const GEIST_MONO = "Geist Mono, ui-monospace, monospace";
const FRAUNCES = "Fraunces, Georgia, serif";
const JAKARTA = "Plus Jakarta Sans, system-ui, sans-serif";

interface Palette {
  readonly background: string;
  readonly surface: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly secondary: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
  readonly chart: readonly [string, string, string, string, string, string];
}

interface Type {
  readonly heading: string;
  readonly body: string;
  readonly mono: string;
  readonly radiusSm: string;
  readonly radiusMd: string;
}

function brand(
  scheme: CanvasBrandScheme,
  palette: Palette,
  type: Type,
): Readonly<Record<string, string>> {
  return {
    "color-scheme": scheme,
    "color-background": palette.background,
    "color-surface": palette.surface,
    "color-text": palette.text,
    "color-muted": palette.muted,
    "color-border": palette.border,
    "color-primary": palette.primary,
    "color-on-primary": palette.onPrimary,
    "color-secondary": palette.secondary,
    "color-success": palette.success,
    "color-warning": palette.warning,
    "color-danger": palette.danger,
    ...Object.fromEntries(
      palette.chart.map((value, index) => [`color-chart-${String(index + 1)}`, value]),
    ),
    "font-heading": type.heading,
    "font-body": type.body,
    "font-mono": type.mono,
    "radius-sm": type.radiusSm,
    "radius-md": type.radiusMd,
  };
}

function look(
  id: CanvasLookId,
  name: string,
  character: string,
  madeFor: string,
  type: Type,
  light: Palette,
  dark: Palette,
  textContrast = 4.5,
): CanvasLook {
  return {
    id,
    name,
    character,
    madeFor,
    textContrast,
    schemes: { light: brand("light", light, type), dark: brand("dark", dark, type) },
  };
}

export const CANVAS_LOOKS: ReadonlyArray<CanvasLook> = [
  look(
    "quiet",
    "Quiet",
    "Neutral greys and one blue accent, close to the app.",
    "Specs, reviews, plans, and everyday documents.",
    { heading: GEIST, body: GEIST, mono: GEIST_MONO, radiusSm: "6px", radiusMd: "10px" },
    {
      background: "#ffffff",
      surface: "#f5f5f7",
      text: "#18181b",
      muted: "#52525b",
      border: "#d9d9de",
      primary: "#2563eb",
      onPrimary: "#ffffff",
      secondary: "#0f766e",
      success: "#15803d",
      warning: "#a16207",
      danger: "#b91c1c",
      chart: ["#2563eb", "#0f766e", "#c2410c", "#7c3aed", "#be185d", "#4d7c0f"],
    },
    {
      background: "#111113",
      surface: "#1b1b1f",
      text: "#f4f4f5",
      muted: "#a1a1aa",
      border: "#34343a",
      primary: "#60a5fa",
      onPrimary: "#0b1220",
      secondary: "#2dd4bf",
      success: "#4ade80",
      warning: "#facc15",
      danger: "#f87171",
      chart: ["#60a5fa", "#2dd4bf", "#fb923c", "#a78bfa", "#f472b6", "#a3e635"],
    },
  ),
  look(
    "editorial",
    "Editorial",
    "Warm paper and ink, serif headings, a generous measure.",
    "Articles, briefs, reports, and proposals.",
    { heading: FRAUNCES, body: JAKARTA, mono: GEIST_MONO, radiusSm: "4px", radiusMd: "6px" },
    {
      background: "#fbf8f3",
      surface: "#f3ede3",
      text: "#1f1a14",
      muted: "#5c5247",
      border: "#ddd3c4",
      primary: "#9a3412",
      onPrimary: "#ffffff",
      secondary: "#1e40af",
      success: "#3f6212",
      warning: "#92400e",
      danger: "#9f1239",
      chart: ["#9a3412", "#1e40af", "#3f6212", "#6b21a8", "#a16207", "#0f766e"],
    },
    {
      background: "#17130f",
      surface: "#211b15",
      text: "#f3ece2",
      muted: "#b8ab9a",
      border: "#3a3128",
      primary: "#f0a36b",
      onPrimary: "#1f1208",
      secondary: "#93b4dd",
      success: "#a3c46c",
      warning: "#f2c46d",
      danger: "#f29aa8",
      chart: ["#f0a36b", "#93b4dd", "#a3c46c", "#c4a5e8", "#f2c46d", "#6fcfc2"],
    },
  ),
  look(
    "keynote",
    "Keynote",
    "A deep stage, one vivid accent, and large, heavy type.",
    "Presentations, launches, and all-hands.",
    { heading: JAKARTA, body: JAKARTA, mono: GEIST_MONO, radiusSm: "8px", radiusMd: "14px" },
    {
      background: "#ffffff",
      surface: "#f4f3fb",
      text: "#14122b",
      muted: "#4b4868",
      border: "#dcd9ee",
      primary: "#5b21b6",
      onPrimary: "#ffffff",
      secondary: "#be185d",
      success: "#047857",
      warning: "#b45309",
      danger: "#be123c",
      chart: ["#6d28d9", "#db2777", "#0e7490", "#b45309", "#047857", "#4f46e5"],
    },
    {
      background: "#0d0b1f",
      surface: "#17142e",
      text: "#f5f3ff",
      muted: "#b4aed6",
      border: "#2e2950",
      primary: "#a78bfa",
      onPrimary: "#160b33",
      secondary: "#f472b6",
      success: "#34d399",
      warning: "#fbbf24",
      danger: "#fb7185",
      chart: ["#a78bfa", "#f472b6", "#22d3ee", "#fbbf24", "#34d399", "#818cf8"],
    },
  ),
  look(
    "technical",
    "Technical",
    "Cool slate and a teal accent, dense and exact.",
    "Architecture, engineering reviews, and dashboards.",
    { heading: GEIST, body: GEIST, mono: GEIST_MONO, radiusSm: "4px", radiusMd: "6px" },
    {
      background: "#f8fafc",
      surface: "#eef2f6",
      text: "#0f172a",
      muted: "#475569",
      border: "#cbd5e1",
      primary: "#0f766e",
      onPrimary: "#ffffff",
      secondary: "#1d4ed8",
      success: "#166534",
      warning: "#854d0e",
      danger: "#b91c1c",
      chart: ["#0f766e", "#1d4ed8", "#7c3aed", "#c2410c", "#be185d", "#4d7c0f"],
    },
    {
      background: "#0b1120",
      surface: "#131c2e",
      text: "#e2e8f0",
      muted: "#94a3b8",
      border: "#273349",
      primary: "#2dd4bf",
      onPrimary: "#042f2e",
      secondary: "#60a5fa",
      success: "#4ade80",
      warning: "#facc15",
      danger: "#f87171",
      chart: ["#2dd4bf", "#60a5fa", "#a78bfa", "#fb923c", "#f472b6", "#a3e635"],
    },
  ),
  look(
    "studio",
    "Studio",
    "Soft sand and terracotta, serif display, rounded.",
    "Product pitches, design briefs, and landing pages.",
    { heading: FRAUNCES, body: GEIST, mono: GEIST_MONO, radiusSm: "10px", radiusMd: "18px" },
    {
      background: "#faf6f0",
      surface: "#f1e9dd",
      text: "#2a211a",
      muted: "#6b5d50",
      border: "#e0d4c3",
      primary: "#a84a22",
      onPrimary: "#ffffff",
      secondary: "#3d6b5a",
      success: "#356b30",
      warning: "#8a5d06",
      danger: "#a8322d",
      chart: ["#a84a22", "#3d6b5a", "#a8741a", "#6b4fa0", "#2f6f8f", "#8a5a3c"],
    },
    {
      background: "#1a1512",
      surface: "#241d18",
      text: "#f5ede4",
      muted: "#bcae9f",
      border: "#3b312a",
      primary: "#e9875c",
      onPrimary: "#2a1208",
      secondary: "#8cc2ad",
      success: "#93c98b",
      warning: "#e8c06a",
      danger: "#f0928a",
      chart: ["#e9875c", "#8cc2ad", "#e8c06a", "#b9a2e0", "#7fb8d6", "#d9a684"],
    },
  ),
  look(
    "high-contrast",
    "High contrast",
    "Black and white, 7:1 text, and heavy marks.",
    "Projectors, print, and accessibility.",
    { heading: GEIST, body: GEIST, mono: GEIST_MONO, radiusSm: "4px", radiusMd: "6px" },
    {
      background: "#ffffff",
      surface: "#f2f2f2",
      text: "#000000",
      muted: "#262626",
      border: "#3a3a3a",
      primary: "#0033cc",
      onPrimary: "#ffffff",
      secondary: "#a30000",
      success: "#005c00",
      warning: "#6b4000",
      danger: "#a30000",
      chart: ["#0033cc", "#b30000", "#006600", "#7a00a3", "#8a4b00", "#000000"],
    },
    {
      background: "#000000",
      surface: "#121212",
      text: "#ffffff",
      muted: "#e0e0e0",
      border: "#bdbdbd",
      primary: "#8ab4ff",
      onPrimary: "#000000",
      secondary: "#ffd166",
      success: "#6ee787",
      warning: "#ffd166",
      danger: "#ff8a8a",
      chart: ["#8ab4ff", "#ffd166", "#6ee787", "#ff8a8a", "#d7a6ff", "#ffffff"],
    },
    7,
  ),
];

/**
 * The look a request names, read from a loose value: `{ look, scheme }` with
 * a known look and scheme, or undefined for anything else (a design system
 * file's location, or `null`).
 */
export function canvasLookChoiceOf(value: unknown): CanvasLookChoice | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as { readonly look?: unknown; readonly scheme?: unknown };
  const chosen = typeof candidate.look === "string" ? canvasLook(candidate.look) : undefined;
  if (chosen === undefined) return undefined;
  if (candidate.scheme !== "light" && candidate.scheme !== "dark") return undefined;
  return { look: chosen.id, scheme: candidate.scheme };
}

/** The look with this id, or undefined. */
export function canvasLook(id: string): CanvasLook | undefined {
  return CANVAS_LOOKS.find((candidate) => candidate.id === id);
}

/**
 * The design system a Canvas takes when a person or an agent applies a look:
 * the look's brand for the chosen scheme, named after the look. Its source
 * names the preset, so the Look menu can tell which one a Canvas wears.
 */
export function canvasLookDesignSystem(
  id: string,
  scheme: CanvasBrandScheme,
): CanvasDesignSystem | undefined {
  const chosen = canvasLook(id);
  if (chosen === undefined) return undefined;
  return {
    name: chosen.name,
    source: canvasLookSource(chosen.id),
    brand: { ...chosen.schemes[scheme] },
  };
}

const LOOK_SOURCE_PREFIX = "octant-look:";

/** The `source` a design system made from a look carries. */
export function canvasLookSource(id: CanvasLookId): string {
  return `${LOOK_SOURCE_PREFIX}${id}`;
}

/** The look a design system was made from, read from its source, or undefined. */
export function canvasLookOf(
  designSystem: Pick<CanvasDesignSystem, "source"> | undefined,
): CanvasLookId | undefined {
  const source = designSystem?.source;
  if (source === undefined || !source.startsWith(LOOK_SOURCE_PREFIX)) return undefined;
  const id = source.slice(LOOK_SOURCE_PREFIX.length);
  return canvasLook(id)?.id;
}

/** One file of a face Octant bundles, as its `@fontsource-variable` package publishes it. */
export interface CanvasLookFaceFile {
  readonly family: string;
  readonly package: string;
  readonly file: string;
  readonly weight: string;
  readonly style: "normal" | "italic";
}

/** The files of the faces a look may name, which every surface that draws a look serves itself. */
export const CANVAS_LOOK_FACE_FILES: ReadonlyArray<CanvasLookFaceFile> = [
  {
    family: "Geist",
    package: "@fontsource-variable/geist",
    file: "geist-latin-wght-normal.woff2",
    weight: "100 900",
    style: "normal",
  },
  {
    family: "Geist Mono",
    package: "@fontsource-variable/geist-mono",
    file: "geist-mono-latin-wght-normal.woff2",
    weight: "100 900",
    style: "normal",
  },
  {
    family: "Fraunces",
    package: "@fontsource-variable/fraunces",
    file: "fraunces-latin-wght-normal.woff2",
    weight: "100 900",
    style: "normal",
  },
  {
    family: "Fraunces",
    package: "@fontsource-variable/fraunces",
    file: "fraunces-latin-wght-italic.woff2",
    weight: "100 900",
    style: "italic",
  },
  {
    family: "Plus Jakarta Sans",
    package: "@fontsource-variable/plus-jakarta-sans",
    file: "plus-jakarta-sans-latin-wght-normal.woff2",
    weight: "200 800",
    style: "normal",
  },
  {
    family: "Plus Jakarta Sans",
    package: "@fontsource-variable/plus-jakarta-sans",
    file: "plus-jakarta-sans-latin-wght-italic.woff2",
    weight: "200 800",
    style: "italic",
  },
];

/**
 * The `@font-face` rules for the bundled faces a brand's font tokens name,
 * each file drawn from `address(file)`. A face the brand does not name gets no
 * rule, so a page loads only the files it draws with.
 */
export function canvasLookFaceRules(
  brand: Readonly<Record<string, string>>,
  address: (file: string) => string,
): string {
  const named = new Set(
    Object.entries(brand)
      .filter(([name]) => name.startsWith("font-"))
      .flatMap(([, stack]) =>
        stack.split(",").map((family) =>
          family
            .trim()
            .replace(/^(["'])(.*)\1$/, "$2")
            .toLowerCase(),
        ),
      ),
  );
  return CANVAS_LOOK_FACE_FILES.filter((face) => named.has(face.family.toLowerCase()))
    .map(
      (face) =>
        `@font-face { font-family: "${face.family}"; src: url("${address(face.file)}") format("woff2"); font-weight: ${face.weight}; font-style: ${face.style}; font-display: swap; }`,
    )
    .join("\n");
}

const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "cursive",
]);

/** The face a document names for a font token: the first family that is not generic. */
function documentFace(stack: string | undefined): string | undefined {
  return stack
    ?.split(",")
    .map((family) => family.trim())
    .find((family) => family.length > 0 && !GENERIC_FAMILIES.has(family.toLowerCase()));
}

/** A hex colour as an Office file writes it (`RRGGBB`), or undefined for anything else. */
function documentColor(value: string | undefined): string | undefined {
  const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value?.trim() ?? "")?.[1];
  if (digits === undefined) return undefined;
  return (
    digits.length === 3 ? digits.replace(/./g, (digit) => digit + digit) : digits
  ).toUpperCase();
}

/**
 * The faces and colours (`RRGGBB`) a look lends a Word document or an Excel
 * workbook: heading and text inks, the link colour, the rule under a header
 * row and between rows, and the band a header row is filled with.
 */
export interface CanvasPaperLook {
  readonly headingFont?: string;
  readonly bodyFont?: string;
  readonly monoFont?: string;
  readonly heading?: string;
  readonly text?: string;
  readonly link?: string;
  readonly rule?: string;
  readonly band?: string;
}

/**
 * What a look lends an Office export. Word and Excel pages are paper, so a
 * look worn dark lends the colours of its light scheme when it is one of
 * Octant's looks, and only its faces otherwise. A design system that is not a
 * look lends nothing, and the file is written as it always was.
 */
export function canvasPaperLook(
  designSystem: Pick<CanvasDesignSystem, "brand" | "source"> | undefined,
): CanvasPaperLook {
  const worn = designSystem?.brand;
  const scheme = canvasBrandScheme(worn);
  if (worn === undefined || scheme === undefined) return {};
  const preset = canvasLookOf(designSystem);
  const paper =
    scheme === "light"
      ? worn
      : preset === undefined
        ? undefined
        : canvasLook(preset)?.schemes.light;
  const color = (name: string) => documentColor(paper?.[name]);
  const entries: ReadonlyArray<readonly [keyof CanvasPaperLook, string | undefined]> = [
    ["headingFont", documentFace(worn["font-heading"] ?? worn["font-body"])],
    ["bodyFont", documentFace(worn["font-body"])],
    ["monoFont", documentFace(worn["font-mono"])],
    ["heading", color("color-text")],
    ["text", color("color-text")],
    ["link", color("color-primary")],
    ["rule", color("color-border")],
    ["band", color("color-surface")],
  ];
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined));
}

/** One way a look falls short, as the quality check reports it. */
export interface CanvasLookFinding {
  readonly check: "token" | "budget" | "scheme" | "contrast" | "distinct";
  readonly message: string;
}

/**
 * Checks a look's brand: every token passes the brand rule, the brand fits
 * the token budget and names its scheme, text and status tones meet
 * `textContrast` on the background and the surface, the primary colour holds
 * its own text, every chart colour stands 3:1 off both grounds, and the
 * status tones and chart colours are each distinct. A colour that is not a hex
 * value cannot be measured here and is skipped; the presets use hex only.
 */
export function checkCanvasLook(
  brand: Readonly<Record<string, string>>,
  textContrast = 4.5,
  /** The families the look declares faces for, which its stacks may name. */
  declared?: ReadonlySet<string>,
): ReadonlyArray<CanvasLookFinding> {
  const findings: CanvasLookFinding[] = [];
  for (const [name, value] of Object.entries(brand)) {
    const refusal = designBrandTokenRefusal(name, value, declared);
    if (refusal !== undefined) findings.push({ check: "token", message: refusal });
  }
  if (Object.keys(brand).length > CANVAS_MAX_DESIGN_BRAND_TOKENS) {
    findings.push({
      check: "budget",
      message: `holds ${String(Object.keys(brand).length)} tokens; a brand holds at most ${String(CANVAS_MAX_DESIGN_BRAND_TOKENS)}`,
    });
  }
  if (canvasBrandScheme(brand) === undefined) {
    findings.push({ check: "scheme", message: "names no color-scheme of light or dark" });
  }
  const grounds = ["color-background", "color-surface"] as const;
  const need = (name: string, against: string, minimum: number) => {
    const ratio = canvasContrastRatio(brand[name], brand[against]);
    if (ratio !== undefined && ratio < minimum) {
      findings.push({
        check: "contrast",
        message: `${name} on ${against} is ${ratio.toFixed(2)}:1, below ${String(minimum)}:1`,
      });
    }
  };
  for (const ground of grounds) {
    for (const text of ["color-text", "color-muted"]) need(text, ground, textContrast);
    for (const tone of ["color-success", "color-warning", "color-danger"]) {
      need(tone, ground, textContrast);
    }
    for (let index = 1; index <= 6; index += 1) need(`color-chart-${String(index)}`, ground, 3);
  }
  need("color-on-primary", "color-primary", 4.5);
  need("color-primary", "color-background", 4.5);
  const distinct = (names: ReadonlyArray<string>, what: string) => {
    const values = names.map((name) => brand[name]?.trim().toLowerCase()).filter(Boolean);
    if (new Set(values).size < values.length) {
      findings.push({ check: "distinct", message: `${what} repeat a colour` });
    }
  };
  distinct(["color-success", "color-warning", "color-danger"], "the status tones");
  distinct(
    Array.from({ length: 6 }, (_, index) => `color-chart-${String(index + 1)}`),
    "the chart colours",
  );
  return findings;
}

/** The WCAG contrast ratio of two hex colours, or undefined when either is not one. */
export function canvasContrastRatio(
  first: string | undefined,
  second: string | undefined,
): number | undefined {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  if (a === undefined || b === undefined) return undefined;
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function relativeLuminance(value: string | undefined): number | undefined {
  const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value?.trim() ?? "")?.[1];
  if (digits === undefined) return undefined;
  const hex = digits.length === 3 ? digits.replace(/./g, (digit) => digit + digit) : digits;
  const linear = (start: number): number => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(2) + 0.0722 * linear(4);
}
