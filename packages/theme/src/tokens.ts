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
  // The default palette is a neutral graphite workspace: a near-black page
  // with a slightly lighter reading surface in dark, a white reading surface
  // on a near-white ground in light, and one scarce accent. In light the
  // sidebar shares the page's ground and a hairline separates it from the
  // workspace; a grey sidebar beside a white pane read as a heavy panel, and
  // the native host paints the sidebar at partial alpha over window
  // vibrancy, so the token has to sit a hair below white to render white. Every step of the
  // ladder is a deliberate, visible move: the earlier defaults sat two or
  // three hex points apart and the sidebar, page, cards, and hairlines read
  // as one flat plate in both modes. The renderer fallback in
  // apps/web/src/styles.css mirrors these values exactly so the first paint
  // and the applied theme are the same picture.
  {
    // The application background is the well every other surface sits in. It
    // has to be a visible step below the workspace, or panels, cards, and the
    // page all read as one flat plate.
    id: "app-background",
    displayName: "Application background",
    category: "foundation",
    defaultLight: "#fafaf9",
    defaultDark: "#151515",
  },
  {
    id: "chrome",
    displayName: "Chrome",
    category: "foundation",
    contrastTarget: "app-background",
    contrastLevel: "ui",
    defaultLight: "#fafaf9",
    defaultDark: "#151515",
  },
  {
    id: "sidebar",
    displayName: "Sidebar",
    category: "foundation",
    contrastTarget: "app-background",
    contrastLevel: "ui",
    defaultLight: "#fafaf9",
    defaultDark: "#101010",
  },
  {
    id: "workspace",
    displayName: "Workspace surface",
    category: "surface",
    defaultLight: "#ffffff",
    defaultDark: "#1a1a1a",
  },
  {
    // Raised surfaces move one neutral step away from the workspace. Static
    // content remains flat; this role is for overlays and discrete objects.
    id: "floating",
    displayName: "Floating surface",
    category: "surface",
    defaultLight: "#fdfdfc",
    defaultDark: "#232323",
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
    defaultLight: "#f0f0ef",
    defaultDark: "#2b2b2b",
  },
  {
    id: "control-hover",
    displayName: "Control hover",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#e2e2e1",
    defaultDark: "#333333",
  },
  {
    id: "control-pressed",
    displayName: "Control pressed",
    category: "control",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#d3d3d2",
    defaultDark: "#3b3b3b",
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
    defaultLight: "#e0e0de",
    defaultDark: "#303030",
  },
  {
    id: "border-strong",
    displayName: "Strong border",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#bdbdbb",
    defaultDark: "#4d4d4d",
  },
  {
    id: "divider-strong",
    displayName: "Strong divider",
    category: "border",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#6f6f6d",
    defaultDark: "#8a8a8a",
  },
  {
    // Five inks, one scale (quiet ink): the measured screen put 96% white on
    // two thirds of its characters and left secondary and muted nine points
    // apart, so every step drops and the top one is kept for what the page is
    // about. Weight 500 belongs to this step alone.
    id: "text-strong",
    displayName: "Strong text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#1f1f21",
    defaultDark: "#dcdcde",
  },
  {
    // Reading text: replies, the composer, row labels, menu options.
    id: "text-primary",
    displayName: "Primary text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#4a4a4e",
    defaultDark: "#b8b8ba",
  },
  {
    // Secondary copy sits on the workspace, the sidebar, and the control
    // fill; it clears 4.5:1 on all three in both modes.
    id: "text-secondary",
    displayName: "Secondary text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#646468",
    defaultDark: "#9c9c9f",
  },
  {
    // Muted carries the 12px meta layer (timestamps, counts, identifiers), so
    // it is held to normal-text contrast on the sheet and on the sidebar's
    // ground, the two surfaces a meta line is read on. The ground is the one
    // the shell mixes (3% of the strong ink over the sidebar colour in light),
    // where #737377 read 4.26:1 although it cleared the sidebar colour alone.
    id: "text-muted",
    displayName: "Muted text",
    category: "text",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#6e6e72",
    defaultDark: "#858587",
  },
  {
    // Placeholders and disabled text. Disabled text is exempt from the text
    // contrast bar, and a placeholder is a hint the field's label also gives,
    // so this step carries no contrast contract.
    id: "text-faint",
    displayName: "Faint text",
    category: "text",
    defaultLight: "#a0a0a4",
    defaultDark: "#666668",
  },
  {
    // Primary actions put this ink on the accent in each mode.
    id: "primary-foreground",
    displayName: "Primary foreground",
    category: "text",
    contrastTarget: "accent",
    contrastLevel: "normal-text",
    defaultLight: "#ffffff",
    defaultDark: "#141414",
  },
  {
    id: "focus-ring",
    displayName: "Focus ring",
    category: "focus",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#1f6f96",
    defaultDark: "#4d9ec8",
  },
  {
    id: "selection",
    displayName: "Selection",
    category: "focus",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#ebebea",
    defaultDark: "#2c2c2c",
  },
  {
    // Primary action fill: the primary button, the send control, and an active
    // mark. Blue is the default accent; the Mono style swaps in the ink colour
    // inverted (MONO_STYLE_TOKENS). Links keep their underline, which is what
    // separates them from body text.
    id: "accent",
    displayName: "Accent",
    category: "accent",
    contrastTarget: "workspace",
    contrastLevel: "ui",
    defaultLight: "#1f5fc7",
    defaultDark: "#5b9cf5",
  },
  {
    id: "accent-foreground",
    displayName: "Accent foreground",
    category: "accent",
    contrastTarget: "accent",
    contrastLevel: "normal-text",
    defaultLight: "#ffffff",
    defaultDark: "#141414",
  },
  {
    // Accent as text carries the same hue as the fill and is still policed at
    // the normal-text contrast bar.
    id: "accent-text",
    displayName: "Accent text",
    category: "accent",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#1f5fc7",
    defaultDark: "#5b9cf5",
  },
  {
    id: "success-surface",
    displayName: "Success surface",
    category: "status",
    contrastTarget: "workspace",
    contrastLevel: "non-text",
    defaultLight: "#bfd8cc",
    defaultDark: "#16281f",
  },
  {
    id: "success-text",
    displayName: "Success text",
    category: "status",
    contrastTarget: "success-surface",
    contrastLevel: "normal-text",
    defaultLight: "#0f6144",
    defaultDark: "#6bb299",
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
    defaultLight: "#fbe9bd",
    defaultDark: "#33270b",
  },
  {
    id: "warning-border",
    displayName: "Warning border",
    category: "status",
    contrastTarget: "warning-surface",
    contrastLevel: "ui",
    defaultLight: "#8a6218",
    defaultDark: "#c99a2e",
  },
  {
    id: "warning-text",
    displayName: "Warning text",
    category: "status",
    contrastTarget: "warning-surface",
    contrastLevel: "normal-text",
    defaultLight: "#5c3d00",
    defaultDark: "#f2c75c",
  },
  {
    // Targeted at `floating`, not `workspace`: status text sits inside
    // cards, and the card is the stricter ground in both modes — lighter
    // than the workspace in dark, darker than it in light. #a8102f
    // measures 6.7:1 on the light workspace but 6.0:1 on the card it is
    // actually read on.
    id: "danger-text",
    displayName: "Danger text",
    category: "status",
    contrastTarget: "floating",
    contrastLevel: "normal-text",
    defaultLight: "#a8102f",
    defaultDark: "#e17d96",
  },
  {
    id: "addition-text",
    displayName: "Diff addition text",
    category: "diff",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#0f6144",
    defaultDark: "#6bb299",
  },
  {
    id: "deletion-text",
    displayName: "Diff deletion text",
    category: "diff",
    contrastTarget: "workspace",
    contrastLevel: "normal-text",
    defaultLight: "#a8102f",
    defaultDark: "#e17d96",
  },
  // The picker palette follows the design system's chart-series hues
  // (yellow IS the brass, teal/green/blue/purple/pink are series 2-6) so
  // project labels and terminal-adjacent colour read as one family with
  // the rest of the theme. Red and orange, which the series set lacks,
  // are derived from the danger and warning hues.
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
 * its own value for a role keeps it; only a role still at the colour default
 * is swapped (see resolveEffectiveTokens).
 */
export const MONO_STYLE_TOKENS: Readonly<
  Record<"light" | "dark", Readonly<Record<string, string>>>
> = {
  light: {
    accent: "#141414",
    "accent-foreground": "#ffffff",
    "accent-text": "#141414",
    "primary-foreground": "#ffffff",
    "warning-surface": "#f0f0ef",
    "warning-border": "#6e6e6e",
    "warning-text": "#141414",
  },
  dark: {
    accent: "#f5f5f7",
    "accent-foreground": "#171717",
    "accent-text": "#f5f5f7",
    "primary-foreground": "#171717",
    "warning-surface": "#2b2b2b",
    "warning-border": "#8a8a8a",
    "warning-text": "#f5f5f7",
  },
};
