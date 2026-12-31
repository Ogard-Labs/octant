import type { ThemeCustomContrast, ThemeCustomSeeds } from "@octant/contracts/theme";
import { contrastRatio } from "./color";
import {
  labelSurfaces,
  mixHex as mix,
  readableAccent,
  readableText,
  workspaceSurfaces,
} from "./contrast";
import { validateThemePreset } from "./presets";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  getDefaultToken,
  getRoleDefinition,
  isKnownThemeTokenRole,
} from "./tokens";

/**
 * The factor each contrast step puts on every derived mix: the card, control,
 * hover, border and selection washes all move one step each way from standard.
 */
export const CUSTOM_CONTRAST_SCALE: Readonly<Record<ThemeCustomContrast, number>> = {
  soft: 0.75,
  standard: 1,
  firm: 1.5,
};

export type CustomPresetResult =
  | { readonly status: "built"; readonly tokens: Readonly<Record<string, string>> }
  | {
      readonly status: "refused";
      readonly role: string;
      readonly reason: string;
      readonly sample?: { readonly foreground: string; readonly background: string };
    };

/**
 * Builds the full role map for one mode from three seeds and a contrast step.
 * Every role the seeds do not name keeps the mode's default, so status hues and
 * diff colours stay recognisable. A seed set that cannot keep a text role at
 * its contrast bar is refused and names the failing role; the caller keeps the
 * preset it had.
 */
export function customThemeTokens(
  seeds: ThemeCustomSeeds,
  mode: "light" | "dark",
): CustomPresetResult {
  const defaults = mode === "light" ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
  const scale = CUSTOM_CONTRAST_SCALE[seeds.contrast];
  const ground = String(seeds.ground);
  const ink = String(seeds.ink);
  const accent = String(seeds.accent);
  const wash = (amount: number) => mix(ground, ink, amount * scale);
  // The surfaces text sits on keep one fixed step off the ground: the status
  // hues are chosen against them, so the contrast step moves the controls,
  // edges and selection and leaves the reading surfaces where they are.
  const surface = (amount: number) => mix(ground, ink, amount);
  const onAccent =
    contrastRatio("#ffffff", accent) >= contrastRatio("#000000", accent) ? "#ffffff" : "#000000";
  const workspace = surface(0.035);
  const floating = surface(0.09);
  const tokens: Record<string, string> = {
    ...defaults,
    "app-background": surface(0.015),
    chrome: surface(0.02),
    sidebar: ground,
    workspace,
    floating,
    control: wash(0.1),
    "control-hover": wash(0.15),
    "control-pressed": wash(0.2),
    border: wash(0.14),
    "border-strong": wash(0.28),
    "divider-strong": mix(ground, ink, 0.55),
    selection: wash(0.14),
    "text-strong": mix(ink, ground, 0.1),
    "text-primary": mix(ink, ground, 0.24),
    "text-faint": mix(ink, ground, 0.64),
    accent,
    "accent-text": accent,
    "focus-ring": accent,
    "accent-foreground": onAccent,
    "primary-foreground": onAccent,
  };
  const paint = workspaceSurfaces(tokens, mode);
  tokens["text-muted"] = readableText(mix(ink, ground, 0.46), ink, [
    workspace,
    floating,
    paint.base,
  ]);
  tokens["text-secondary"] = readableText(mix(ink, ground, 0.38), ink, [
    workspace,
    ...labelSurfaces(paint),
  ]);
  // Work under way has one blue in every theme; on the person's own grounds it is
  // lifted until it reads, so a theme that was built stays built.
  tokens["progress-text"] = readableAccent(
    tokens["progress-text"] ?? getDefaultToken("progress-text", mode),
    mode,
    [workspace, floating],
  );
  const validation = validateThemePreset({
    id: "custom",
    displayName: "Custom",
    description: "Built from three seeds.",
    supportedModes: [mode],
    tokens: { [mode]: tokens },
  });
  if (!validation.valid) {
    const first = validation.errors[0] ?? "";
    const role = /tokens\.(?:light|dark)\.([a-z-]+)/.exec(first)?.[1] ?? "unknown";
    const target = isKnownThemeTokenRole(role) ? getRoleDefinition(role).contrastTarget : undefined;
    const foreground = tokens[role];
    const background = target === undefined ? undefined : tokens[target];
    return {
      status: "refused",
      role,
      reason: first,
      ...(foreground && background ? { sample: { foreground, background } } : {}),
    };
  }
  return { status: "built", tokens };
}
