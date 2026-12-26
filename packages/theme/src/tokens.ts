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
  // The default palette is one cool grey, in even steps: the sidebar, the page
  // beside it, a card, a float and a control. A window paints these colours as
  // written, opaque or under glass, so a menu or a card is always a step of the
  // page it stands on. (An earlier palette painted a lighter, warmer page in an
  // opaque window than under glass, and what was mixed from it never matched
  // the glass.) The renderer fallback in apps/web/src/styles.css holds the same
  // values, so the first paint and the applied theme are the same picture.
  {
    // The ground of the sidebar's family: a visible step below the workspace.
    // A window paints its standalone pages in the workspace colour instead.
    id: "app-background",
    displayName: "Application background",
    category: "foundation",
    defaultLight: "#f0f1f4",
    defaultDark: "#0e0f12",
  },
  {
    id: "chrome",
    displayName: "Chrome",
    category: "foundation",
    contrastTarget: "app-background",
    contrastLevel: "ui",
    defaultLight: "#f0f1f4",
    defaultDark: "#0e0f12",
  },
  {
    id: "sidebar",
    displayName: "Sidebar",
    category: "foundation",
    contrastTarget: "app-background",
    contrastLevel: "ui",
    defaultLight: "#f0f1f4",
    defaultDark: "#0e0f12",
  },
  {
    id: "workspace",
    displayName: "Workspace surface",
    category: "surface",
    defaultLight: "#ffffff",
    defaultDark: "#141519",
  },
  {
    // The colour of what floats: a menu, a dialog, an editor's widget. In light
    // it is the page's own white, and the edge and the shadow part them.
    id: "floating",
    displayName: "Floating surface",
    category: "surface",
    defaultLight: "#ffffff",
    defaultDark: "#212228",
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
    defaultLight: "#eceef2",
    defaultDark: "#26272e",
  },
  {
    id: "control-hover",
    displayName: "Control hover",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#e2e4ea",
    defaultDark: "#2f3038",
  },
  {
    id: "control-pressed",
    displayName: "Control pressed",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#d5d8e0",
    defaultDark: "#393b44",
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
    defaultLight: "#dfe1e7",
    defaultDark: "#2a2b32",
  },
  {
    id: "border-strong",
    displayName: "Strong border",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#b9bdc7",
    defaultDark: "#44464f",
  },
  {
    id: "divider-strong",
    displayName: "Strong divider",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#6c717d",
    defaultDark: "#8b8e99",
  },
  {
    // Five inks, one scale: strong for titles, headings and active rows, then
    // the primary reading ink, secondary, muted and faint.
    id: "text-strong",
    displayName: "Strong text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#16181d",
    defaultDark: "#f3f4f6",
  },
  {
    // Reading text: replies, the composer, row labels, menu options.
    id: "text-primary",
    displayName: "Primary text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#2a2d35",
    defaultDark: "#e3e5ea",
  },
  {
    // Secondary copy sits on the workspace, the sidebar, and the control
    // fill; it clears 4.5:1 on all three in both modes.
    id: "text-secondary",
    displayName: "Secondary text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#4a4f5a",
    defaultDark: "#b9bcc5",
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
    defaultLight: "#646a76",
    defaultDark: "#8d919c",
  },
  {
    // Placeholders and disabled text. Disabled text is exempt from the text
    // contrast bar, and a placeholder is a hint the field's label also gives,
    // so this step carries no contrast contract.
    id: "text-faint",
    displayName: "Faint text",
    category: "text",
    defaultLight: "#9a9faa",
    defaultDark: "#5f636e",
  },
  {
    // Primary actions put this ink on the accent in each mode.
    id: "primary-foreground",
    displayName: "Primary foreground",
    category: "text",
    contrastTarget: "accent",
    contrastLevel: "normal-text",
    defaultLight: "#ffffff",
    defaultDark: "#ffffff",
  },
  {
    id: "focus-ring",
    displayName: "Focus ring",
    category: "focus",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#4656e0",
    defaultDark: "#7d8aff",
  },
  {
    id: "selection",
    displayName: "Selection",
    category: "focus",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#e9ebf0",
    defaultDark: "#2a2b32",
  },
  {
    // Interactive accent fill: checked toggles, checkboxes, active scheme rings,
    // sliders, and unread marks. Indigo is the default; Mono and Silver/White
    // swatches provide pure monochrome alternatives. Primary solid buttons take
    // `text-strong` (near white on dark, near black on light).
    id: "accent",
    displayName: "Accent",
    category: "accent",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#4656e0",
    defaultDark: "#5666ee",
  },
  {
    id: "accent-foreground",
    displayName: "Accent foreground",
    category: "accent",
    contrastTarget: "accent",
    contrastLevel: "normal-text",
    defaultLight: "#ffffff",
    defaultDark: "#ffffff",
  },
  {
    // Accent as text carries the same hue family lifted for crisp 4.5:1+
    // normal-text legibility on the dark workspace and floats.
    id: "accent-text",
    displayName: "Accent text",
    category: "accent",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#3a49cc",
    defaultDark: "#a9b2ff",
  },
  {
    id: "success-surface",
    displayName: "Success surface",
    category: "status",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#d3ecdf",
    defaultDark: "#14291f",
  },
  {
    id: "success-text",
    displayName: "Success text",
    category: "status",
    contrastTarget: "success-surface",
    contrastLevel: "normal-text",
    defaultLight: "#16744a",
    defaultDark: "#46c08a",
  },
  // Warning is amber. The Mono style swaps in the neutral trio (the control
  // fill, a border that still reads at 3:1 on it, and the primary ink); a
  // warning is still told apart by its mark and its words, which the contract
  // requires beside any status colour.
  {
    id: "warning-surface",
    displayName: "Warning surface",
    category: "status",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#fcefd6",
    defaultDark: "#2f2413",
  },
  {
    id: "warning-border",
    displayName: "Warning border",
    category: "status",
    contrastTarget: "warning-surface",
    contrastLevel: "ui",
    defaultLight: "#96681c",
    defaultDark: "#c08a3a",
  },
  {
    id: "warning-text",
    displayName: "Warning text",
    category: "status",
    contrastTarget: "warning-surface",
    contrastLevel: "normal-text",
    defaultLight: "#7a4700",
    defaultDark: "#f2b45a",
  },
  {
    // Targeted at `floating`, not `workspace`: status text also sits on
    // menus and dialogs, which are the stricter ground in dark.
    id: "danger-text",
    displayName: "Danger text",
    category: "status",
    contrastTarget: "floating",
    contrastLevel: "normal-text",
    defaultLight: "#b72a2a",
    defaultDark: "#ff7a7a",
  },
  {
    id: "addition-text",
    displayName: "Diff addition text",
    category: "diff",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#16744a",
    defaultDark: "#46c08a",
  },
  {
    id: "deletion-text",
    displayName: "Diff deletion text",
    category: "diff",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#b72a2a",
    defaultDark: "#ff7a7a",
  },
  // The picker palette shares its teal, green, blue and purple with the
  // chart series (chartSeries.ts), so project labels and terminal-adjacent
  // colour read as one family with the rest of the theme. Red and orange
  // are derived from the danger and warning hues; yellow is the warning
  // family's brass, which the chart series leave out.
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
 * accent and the neutral warning the app shipped with before colour became the
 * default. Increased contrast resolves through these too. A preset that sets
 * its own fill keeps it. Accent ink stays neutral on every preset unless
 * the person overrides it explicitly (see resolveEffectiveTokens).
 */
export const MONO_STYLE_TOKENS: Readonly<
  Record<"light" | "dark", Readonly<Record<string, string>>>
> = {
  light: {
    accent: "#16181d",
    "accent-foreground": "#ffffff",
    "accent-text": "#16181d",
    "primary-foreground": "#ffffff",
    "warning-surface": "#eceef2",
    "warning-border": "#6c717d",
    "warning-text": "#16181d",
  },
  dark: {
    accent: "#f3f4f6",
    "accent-foreground": "#141519",
    "accent-text": "#f3f4f6",
    "primary-foreground": "#141519",
    "warning-surface": "#26272e",
    "warning-border": "#8b8e99",
    "warning-text": "#f3f4f6",
  },
};
