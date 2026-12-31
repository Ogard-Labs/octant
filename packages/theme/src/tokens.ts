import type { ContrastLevel } from "./contrast";
import {
  CHART_DIVERGING_ROLE_IDS,
  CHART_SEQUENTIAL_ROLE_IDS,
  deriveChartScales,
  type ChartScaleSteps,
} from "./chartScales";

export type ThemeTokenCategory =
  | "foundation"
  | "surface"
  | "control"
  | "border"
  | "text"
  | "focus"
  | "accent"
  | "status"
  | "diff"
  | "palette"
  | "chart";

export interface ThemeTokenRoleDefinition {
  readonly id: string;
  readonly displayName: string;
  readonly category: ThemeTokenCategory;
  readonly contrastTarget?: string;
  readonly contrastLevel?: ContrastLevel;
  readonly defaultLight: string;
  readonly defaultDark: string;
}

const BASE_THEME_TOKEN_ROLES: ReadonlyArray<ThemeTokenRoleDefinition> = [
  // The default palette is one quiet ladder in each mode, near-black with warm
  // inks and warm paper with dark ones, in even steps: the sidebar, the page
  // beside it, a card, a float and a control. A window paints these colours as
  // written, opaque or under glass, so a menu or a card is always a step of the
  // page it stands on. The renderer fallback in apps/web/src/styles.css holds
  // the same values, so the first paint and the applied theme are the same
  // picture.
  {
    // The ground of the sidebar's family: a visible step below the workspace.
    // A window paints its standalone pages in the workspace colour instead.
    id: "app-background",
    displayName: "Application background",
    category: "foundation",
    defaultLight: "#f1efe9",
    defaultDark: "#0d0e11",
  },
  {
    id: "chrome",
    displayName: "Chrome",
    category: "foundation",
    contrastTarget: "app-background",
    contrastLevel: "ui",
    defaultLight: "#f1efe9",
    defaultDark: "#0d0e11",
  },
  {
    id: "sidebar",
    displayName: "Sidebar",
    category: "foundation",
    contrastTarget: "app-background",
    contrastLevel: "ui",
    defaultLight: "#f1efe9",
    defaultDark: "#0d0e11",
  },
  {
    id: "workspace",
    displayName: "Workspace surface",
    category: "surface",
    defaultLight: "#fdfcf9",
    defaultDark: "#131417",
  },
  {
    // The colour of what floats: a menu, a dialog, an editor's widget. In light
    // it is white on paper, and the edge and the shadow part them.
    id: "floating",
    displayName: "Floating surface",
    category: "surface",
    defaultLight: "#ffffff",
    defaultDark: "#1e1f24",
  },
  {
    id: "scrim",
    displayName: "Scrim",
    category: "foundation",
    defaultLight: "#000000",
    defaultDark: "#000000",
  },
  {
    id: "control",
    displayName: "Control",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#efede6",
    defaultDark: "#24252a",
  },
  {
    id: "control-hover",
    displayName: "Control hover",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#e6e3da",
    defaultDark: "#2d2e34",
  },
  {
    id: "control-pressed",
    displayName: "Control pressed",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#dad6cb",
    defaultDark: "#383940",
  },
  {
    // Hairlines have to register on the surface they separate: the light
    // value measures about 1.3:1 on the white workspace and the dark value
    // about 1.3:1 on the reading surface, which is the point where a
    // separator is visible without reading as a rule.
    id: "border",
    displayName: "Border",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#e3e0d8",
    defaultDark: "#292a2f",
  },
  {
    id: "border-strong",
    displayName: "Strong border",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#bdb8ac",
    defaultDark: "#45464d",
  },
  {
    id: "divider-strong",
    displayName: "Strong divider",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#75716a",
    defaultDark: "#8c8c92",
  },
  {
    // Five inks, one scale: strong for titles, headings and active rows, then
    // the primary reading ink, secondary, muted and faint.
    id: "text-strong",
    displayName: "Strong text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#1c1b18",
    defaultDark: "#f4f3f0",
  },
  {
    // Reading text: replies, the composer, row labels, menu options.
    id: "text-primary",
    displayName: "Primary text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#37352f",
    defaultDark: "#d8d7d3",
  },
  {
    // Secondary copy sits on the workspace, the sidebar, and the control
    // fill; it clears 4.5:1 on all three in both modes.
    id: "text-secondary",
    displayName: "Secondary text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#55524a",
    defaultDark: "#aaaaae",
  },
  {
    // Muted carries the meta layer (timestamps, counts, identifiers), so it is
    // held to normal-text contrast on both the workspace and the sidebar's
    // mixed ground in both modes.
    id: "text-muted",
    displayName: "Muted text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#6b685f",
    defaultDark: "#8f8f95",
  },
  {
    // Placeholders and disabled text. Disabled text is exempt from the text
    // contrast bar, and a placeholder is a hint the field's label also gives,
    // so this step carries no contrast contract.
    id: "text-faint",
    displayName: "Faint text",
    category: "text",
    defaultLight: "#a39f95",
    defaultDark: "#63646a",
  },
  {
    // Primary actions put this ink on the accent in each mode.
    id: "primary-foreground",
    displayName: "Primary foreground",
    category: "text",
    contrastTarget: "accent",
    contrastLevel: "normal-text",
    defaultLight: "#ffffff",
    defaultDark: "#17171a",
  },
  {
    id: "focus-ring",
    displayName: "Focus ring",
    category: "focus",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#1c1b18",
    defaultDark: "#f4f3f0",
  },
  {
    id: "selection",
    displayName: "Selection",
    category: "focus",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#ebe8e0",
    defaultDark: "#292a2f",
  },
  {
    // The fill of a control: the primary button, a switch that is on, a
    // checkbox, a slider, the ring round what is chosen. Ink is the default, so
    // the one colour on a page is what waits for the person, and that is the
    // warning role's. A preset or a swatch may give controls a colour.
    id: "accent",
    displayName: "Accent",
    category: "accent",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#1f1e1b",
    defaultDark: "#f1f0ec",
  },
  {
    id: "accent-foreground",
    displayName: "Accent foreground",
    category: "accent",
    contrastTarget: "accent",
    contrastLevel: "normal-text",
    defaultLight: "#ffffff",
    defaultDark: "#17171a",
  },
  {
    // The accent as words, at 4.5:1 or more on the workspace and the floats.
    id: "accent-text",
    displayName: "Accent text",
    category: "accent",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#1c1b18",
    defaultDark: "#f4f3f0",
  },
  {
    id: "success-surface",
    displayName: "Success surface",
    category: "status",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#dcefe2",
    defaultDark: "#16261d",
  },
  {
    id: "success-text",
    displayName: "Success text",
    category: "status",
    contrastTarget: "success-surface",
    contrastLevel: "normal-text",
    defaultLight: "#277247",
    defaultDark: "#8ad3a4",
  },
  // Warning is ember, and ember is what waits for the person: a request, a
  // question, a limit running out. It is the one colour of the default theme
  // beside done (green) and wrong (red), and no preset or swatch moves it. The
  // Mono style swaps in the neutral trio (the control fill, a border that still
  // reads at 3:1 on it, and the primary ink); a warning is still told apart by
  // its mark and its words, which the contract requires beside any status
  // colour.
  {
    id: "warning-surface",
    displayName: "Warning surface",
    category: "status",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#f9e9dc",
    defaultDark: "#35241b",
  },
  {
    id: "warning-border",
    displayName: "Warning border",
    category: "status",
    contrastTarget: "warning-surface",
    contrastLevel: "ui",
    defaultLight: "#a8602f",
    defaultDark: "#c07a4a",
  },
  {
    id: "warning-text",
    displayName: "Warning text",
    category: "status",
    contrastTarget: "warning-surface",
    contrastLevel: "normal-text",
    defaultLight: "#a34a18",
    defaultDark: "#f6b58a",
  },
  // Work under way: one calm blue, far from the ember of what waits for the
  // person, and dark or light enough to be read as a small word on the open row.
  {
    id: "progress-text",
    displayName: "In progress text",
    category: "status",
    contrastTarget: "floating",
    contrastLevel: "normal-text",
    defaultLight: "#1f5ba6",
    defaultDark: "#62a0e8",
  },
  {
    // Targeted at `floating`, not `workspace`: status text also sits on
    // menus and dialogs, which are the stricter ground in dark.
    id: "danger-text",
    displayName: "Danger text",
    category: "status",
    contrastTarget: "floating",
    contrastLevel: "normal-text",
    defaultLight: "#b5372f",
    defaultDark: "#f08c84",
  },
  {
    id: "addition-text",
    displayName: "Diff addition text",
    category: "diff",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#277247",
    defaultDark: "#8ad3a4",
  },
  {
    id: "deletion-text",
    displayName: "Diff deletion text",
    category: "diff",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#b5372f",
    defaultDark: "#f08c84",
  },
  // The picker palette shares its teal, green, blue and purple with the
  // chart series (chartSeries.ts), so project labels and terminal-adjacent
  // colour read as one family with the rest of the theme.
  {
    id: "palette-red",
    displayName: "Palette red",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#a8102f",
    defaultDark: "#d95778",
  },
  {
    id: "palette-orange",
    displayName: "Palette orange",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#9d5a12",
    defaultDark: "#e09b52",
  },
  {
    id: "palette-yellow",
    displayName: "Palette yellow",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#8a6218",
    defaultDark: "#d9a441",
  },
  {
    id: "palette-green",
    displayName: "Palette green",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#41761c",
    defaultDark: "#93cb58",
  },
  {
    id: "palette-teal",
    displayName: "Palette teal",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#0f6f68",
    defaultDark: "#45c8bc",
  },
  {
    id: "palette-blue",
    displayName: "Palette blue",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#1e5fae",
    defaultDark: "#74b0f3",
  },
  {
    id: "palette-purple",
    displayName: "Palette purple",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#5b4bb0",
    defaultDark: "#ab98f2",
  },
  {
    id: "palette-pink",
    displayName: "Palette pink",
    category: "palette",
    contrastTarget: "sidebar",
    contrastLevel: "ui",
    defaultLight: "#b3356e",
    defaultDark: "#f4809a",
  },
];

// The chart scales are derived from the palette roles above rather than
// restated, so a theme that overrides the palette family moves the scale with
// it. Derivation reads the palette through a plain record, so it happens once
// here from the base token maps.
const BASE_LIGHT_TOKENS: Readonly<Record<string, string>> = Object.fromEntries(
  BASE_THEME_TOKEN_ROLES.map((role) => [role.id, role.defaultLight]),
);
const BASE_DARK_TOKENS: Readonly<Record<string, string>> = Object.fromEntries(
  BASE_THEME_TOKEN_ROLES.map((role) => [role.id, role.defaultDark]),
);
const LIGHT_CHART_SCALES = deriveChartScales("light", BASE_LIGHT_TOKENS);
const DARK_CHART_SCALES = deriveChartScales("dark", BASE_DARK_TOKENS);

type ChartScaleKind = keyof ChartScaleSteps;

function chartScaleRoles(
  ids: ReadonlyArray<string>,
  kind: ChartScaleKind,
): ReadonlyArray<ThemeTokenRoleDefinition> {
  return ids.map((id, index) => {
    const light = LIGHT_CHART_SCALES[kind][index];
    const dark = DARK_CHART_SCALES[kind][index];
    if (light === undefined || dark === undefined) {
      throw new Error(`Chart scale is missing a step for ${id}`);
    }
    return {
      id,
      displayName: `Chart ${String(kind)} ${String(index + 1)}`,
      category: "chart" as const,
      // A scale step is a graphical mark, so it carries the 3:1 contract
      // rather than the text contract; every step is checked against the
      // surface it is drawn on, in both modes.
      contrastTarget: "workspace",
      contrastLevel: "non-text" as const,
      defaultLight: light,
      defaultDark: dark,
    };
  });
}

const CHART_TOKEN_ROLES: ReadonlyArray<ThemeTokenRoleDefinition> = [
  ...chartScaleRoles(CHART_SEQUENTIAL_ROLE_IDS, "sequential"),
  ...chartScaleRoles(CHART_DIVERGING_ROLE_IDS, "diverging"),
];

export const THEME_TOKEN_ROLES: ReadonlyArray<ThemeTokenRoleDefinition> = [
  ...BASE_THEME_TOKEN_ROLES,
  ...CHART_TOKEN_ROLES,
];

const ROLE_BY_ID: ReadonlyMap<string, ThemeTokenRoleDefinition> = new Map(
  THEME_TOKEN_ROLES.map((role) => [role.id, role]),
);

export const THEME_TOKEN_ROLE_IDS: ReadonlyArray<string> = THEME_TOKEN_ROLES.map((role) => role.id);

export const DEFAULT_LIGHT_TOKENS: Readonly<Record<string, string>> = Object.fromEntries(
  THEME_TOKEN_ROLES.map((role) => [role.id, role.defaultLight]),
);

export const DEFAULT_DARK_TOKENS: Readonly<Record<string, string>> = Object.fromEntries(
  THEME_TOKEN_ROLES.map((role) => [role.id, role.defaultDark]),
);

export function isKnownThemeTokenRole(id: string): boolean {
  return ROLE_BY_ID.has(id);
}

export function getRoleDefinition(id: string): ThemeTokenRoleDefinition {
  const definition = ROLE_BY_ID.get(id);
  if (definition === undefined) {
    throw new Error(`Unknown theme token role: ${id}`);
  }
  return definition;
}

export function getDefaultToken(id: string, mode: "light" | "dark"): string {
  const definition = getRoleDefinition(id);
  return mode === "light" ? definition.defaultLight : definition.defaultDark;
}

/**
 * What the Mono style draws in place of the colour defaults above: the ink
 * accent, which the default theme has too, and a neutral warning in place of
 * the ember. Increased contrast resolves through these too. A preset that sets
 * its own fill keeps it. Accent ink stays neutral on every preset unless
 * the person overrides it explicitly (see resolveEffectiveTokens).
 */
export const MONO_STYLE_TOKENS: Readonly<
  Record<"light" | "dark", Readonly<Record<string, string>>>
> = {
  light: {
    accent: "#1f1e1b",
    "accent-foreground": "#ffffff",
    "accent-text": "#1c1b18",
    "primary-foreground": "#ffffff",
    "warning-surface": "#efede6",
    "warning-border": "#75716a",
    "warning-text": "#1c1b18",
  },
  dark: {
    accent: "#f1f0ec",
    "accent-foreground": "#17171a",
    "accent-text": "#f4f3f0",
    "primary-foreground": "#17171a",
    "warning-surface": "#24252a",
    "warning-border": "#8c8c92",
    "warning-text": "#f4f3f0",
  },
};
