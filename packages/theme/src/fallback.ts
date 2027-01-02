import {
  CUSTOM_THEME_PRESET_ID,
  DEFAULT_PRESET_CONTRAST,
  type ThemeSemanticOverrideEntry,
  type ThemeSettings,
} from "@octant/contracts/theme";
import {
  applyPresetContrast,
  labelSurfaces,
  meetsContrast,
  paintedRoles,
  readableAccent,
  workspaceSurfaces,
  type WorkspaceSurfaces,
} from "./contrast";
import { parseHexColor } from "./color";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  getRoleDefinition,
  isKnownThemeTokenRole,
  MONO_STYLE_TOKENS,
} from "./tokens";
import { customThemeTokens } from "./customPreset";
import { resolveThemePresetTokens } from "./presets";

export interface DroppedOverride {
  readonly role: string;
  readonly reason: "unknown-role" | "invalid-color" | "insufficient-contrast";
}

export interface ResolvedTheme {
  readonly mode: "light" | "dark";
  readonly surfaces: WorkspaceSurfaces;
  /** The theme's own roles: what an export writes and a token editor shows. */
  readonly tokens: Readonly<Record<string, string>>;
  /** The same roles as the window paints them (`paintedRoles`). */
  readonly painted: Readonly<Record<string, string>>;
  readonly droppedOverrides: ReadonlyArray<DroppedOverride>;
}

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function resolveMode(settings: ThemeSettings, systemPrefersDark: boolean): "light" | "dark" {
  if (settings.mode === "system") return systemPrefersDark ? "dark" : "light";
  return settings.mode;
}

export function validateOverride(
  role: string,
  color: string,
  baseTokens: Readonly<Record<string, string>>,
): { ok: boolean; reason?: DroppedOverride["reason"] } {
  if (!isKnownThemeTokenRole(role)) return { ok: false, reason: "unknown-role" };
  if (typeof color !== "string" || !HEX_PATTERN.test(color)) {
    return { ok: false, reason: "invalid-color" };
  }
  try {
    parseHexColor(color);
  } catch {
    return { ok: false, reason: "invalid-color" };
  }
  const definition = getRoleDefinition(role);
  const level = definition.contrastLevel;
  if (level === "normal-text" || level === "large-text") {
    const target = definition.contrastTarget;
    if (target !== undefined) {
      const targetColor = baseTokens[target];
      if (targetColor !== undefined && !meetsContrast(color, targetColor, level)) {
        return { ok: false, reason: "insufficient-contrast" };
      }
    }
  }
  return { ok: true };
}

export function applySemanticOverrides(
  base: Readonly<Record<string, string>>,
  overrides: ReadonlyArray<ThemeSemanticOverrideEntry>,
  mode: "light" | "dark",
): {
  tokens: Readonly<Record<string, string>>;
  droppedOverrides: ReadonlyArray<DroppedOverride>;
  applied: ReadonlySet<string>;
} {
  const tokens: Record<string, string> = { ...base };
  const dropped: DroppedOverride[] = [];
  const applied = new Set<string>();
  for (const entry of inApplyOrder(overrides, mode)) {
    const result = validateOverride(entry.role, entry.color, tokens);
    if (result.ok) {
      tokens[entry.role] = entry.color;
      applied.add(entry.role);
    } else {
      dropped.push({ role: entry.role, reason: result.reason ?? "invalid-color" });
    }
  }
  // An override of text-primary stored before text-strong existed meant the one
  // main ink for titles and body. It now moves only the reading ink, which left
  // titles and every wash mixed from text-strong on the old colour and the body
  // brighter than the headings; strong follows it unless it was set itself.
  if (applied.has("text-primary") && !applied.has("text-strong")) {
    const reading = tokens["text-primary"];
    if (reading !== undefined) tokens["text-strong"] = reading;
  }
  return { tokens, droppedOverrides: dropped, applied };
}

// Only the override that wins a role in this mode is applied: one scoped to
// the mode replaces a shared one, which is never checked, or a shared ink
// meant for the other mode was refused here. Text roles are checked against
// the surface they sit on, so every surface lands first; array order alone
// checked a shared accent-foreground against the preset accent when a
// dark-only accent came after it.
function inApplyOrder(
  overrides: ReadonlyArray<ThemeSemanticOverrideEntry>,
  mode: "light" | "dark",
): ReadonlyArray<ThemeSemanticOverrideEntry> {
  const rank = (entry: ThemeSemanticOverrideEntry): number => {
    const level = isKnownThemeTokenRole(entry.role)
      ? getRoleDefinition(entry.role).contrastLevel
      : undefined;
    const text = level === "normal-text" || level === "large-text";
    return text ? 1 : 0;
  };
  const scopedRoles = new Set(
    overrides.filter((entry) => entry.mode === mode).map((entry) => entry.role),
  );
  return (
    overrides
      .filter((entry) =>
        entry.mode === undefined ? !scopedRoles.has(entry.role) : entry.mode === mode,
      )
      // The filtered array is ours. The phone's JS engine lacks toSorted.
      .sort((a, b) => rank(a) - rank(b))
  );
}

export function resolveEffectiveTokens(
  settings: ThemeSettings,
  systemPrefersDark: boolean,
): ResolvedTheme {
  const mode = resolveMode(settings, systemPrefersDark);
  const selectedPresetId = mode === "light" ? settings.lightPresetId : settings.darkPresetId;
  const customSeeds = mode === "light" ? settings.customThemeLight : settings.customThemeDark;
  const custom =
    selectedPresetId === CUSTOM_THEME_PRESET_ID && customSeeds !== undefined
      ? customThemeTokens(customSeeds, mode)
      : undefined;
  const preset =
    custom?.status === "built" ? custom.tokens : resolveThemePresetTokens(selectedPresetId, mode);
  const mono = settings.style === "mono" || settings.increasedContrast;
  const {
    tokens: base,
    applied,
    droppedOverrides,
  } = applySemanticOverrides(
    mono ? withMonoRoles(preset, mode) : preset,
    settings.semanticOverrides,
    mode,
  );
  const surfaces = workspaceSurfaces(base, mode, {
    increasedContrast: settings.increasedContrast,
    overrides: applied,
  });
  const tokens =
    selectedPresetId !== CUSTOM_THEME_PRESET_ID &&
    !settings.increasedContrast &&
    settings.presetContrast !== undefined &&
    settings.presetContrast !== DEFAULT_PRESET_CONTRAST
      ? applyPresetContrast(base, settings.presetContrast, surfaces, applied)
      : { ...base };
  // A swatch stores its fill and the ink *on* the fill. The ink on the page
  // follows that hue at paint time, including for swatches already saved.
  if (
    !mono &&
    applied.has("accent") &&
    !applied.has("accent-text") &&
    tokens.accent !== undefined
  ) {
    tokens["accent-text"] = readableAccent(tokens.accent, mode, [
      tokens.workspace ?? surfaces.base,
      ...labelSurfaces(surfaces),
    ]);
  }
  const painted = paintedRoles(tokens, surfaces, mode, applied);
  return { mode, surfaces, tokens, painted, droppedOverrides };
}

/**
 * Whether a saved colour would be dropped, which is why a host refuses the theme.
 * Checked in the mode the theme resolves to, and also in every mode a scoped
 * override names. Resolving one mode alone skipped a dark-only override while
 * the theme followed the system, so the host accepted a colour the renderer
 * then dropped in dark mode.
 */
export function overridesDroppedInAnyShownMode(settings: ThemeSettings): boolean {
  const modes = new Set<"light" | "dark" | undefined>([undefined]);
  for (const entry of settings.semanticOverrides) {
    if (entry.mode !== undefined) modes.add(entry.mode);
  }
  return [...modes].some(
    (mode) =>
      resolveEffectiveTokens(mode === undefined ? settings : { ...settings, mode }, false)
        .droppedOverrides.length > 0,
  );
}

// Mono keeps a tinted preset's own fill while active glyphs use neutral ink.
// A validated explicit override still wins when applied above.
function withMonoRoles(
  preset: Readonly<Record<string, string>>,
  mode: "light" | "dark",
): Record<string, string> {
  const defaults = mode === "light" ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
  const tokens: Record<string, string> = { ...preset };
  for (const [role, mono] of Object.entries(MONO_STYLE_TOKENS[mode])) {
    if (role === "accent-text" || tokens[role] === defaults[role]) tokens[role] = mono;
  }
  return tokens;
}

export function safeFallbackTheme(systemPrefersDark: boolean): ResolvedTheme {
  const mode = systemPrefersDark ? "dark" : "light";
  const base = mode === "light" ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
  const surfaces = workspaceSurfaces(base, mode);
  return {
    mode,
    surfaces,
    tokens: base,
    painted: paintedRoles(base, surfaces, mode),
    droppedOverrides: [],
  };
}
