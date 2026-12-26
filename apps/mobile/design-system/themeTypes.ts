import type { BuiltInThemePresetId } from "@octant/theme";
import type { GroundEffect, GroundPicture } from "./groundPrint";

export type ColorSchemePreference = "system" | "light" | "dark";

/** Panel chrome: frosted glass or solid flat surfaces. */
export type SurfaceStylePreference = "glass" | "flat";

/** Brand accent style: Cobalt colour or pure monochrome ink, matching desktop Settings. */
export type AccentStylePreference = "colour" | "mono";

/** Rich colorful and monochrome carbon dual-mode presets extending the desktop built-ins locally on mobile. */
export type MobileExtendedPresetId =
  | "horizon"
  | "carbon"
  | "graphite"
  | "titanium"
  | "tungsten"
  | "basalt"
  | "monolith"
  | "cinder"
  | "jade"
  | "glacier"
  | "aurora"
  | "cobalt"
  | "crimson"
  | "amber"
  | "violet"
  | "forest"
  | "marigold"
  | "sakura"
  | "turquoise"
  | "copper"
  | "nordic"
  | "matcha";

/**
 * Dual-mode built-in theme presets available locally on the phone.
 * `"system"` is Octant's default Obsidian / Paper palette.
 */
export type MobileThemePresetId =
  | Exclude<BuiltInThemePresetId, "light" | "dark">
  | MobileExtendedPresetId;

/** Base surface tint family for user-created custom mobile themes. */
export type CustomSurfaceToneId =
  | "neutral"
  | "carbon"
  | "charcoal"
  | "titanium"
  | "oled"
  | "midnight"
  | "ocean"
  | "pine"
  | "plum"
  | "crimson"
  | "espresso"
  | "slate"
  | "indigo"
  | "teal"
  | "sage";

/** Accent hue choice for user-created custom mobile themes. */
export type CustomAccentId =
  | "cobalt"
  | "sky"
  | "turquoise"
  | "mint"
  | "emerald"
  | "lime"
  | "amber"
  | "marigold"
  | "orange"
  | "coral"
  | "crimson"
  | "rose"
  | "pink"
  | "violet"
  | "indigo"
  | "copper"
  | "steel"
  | "stone"
  | "mono";

/** How strongly a custom theme's base hue tints its canvas, sidebar, and cards. */
export type CustomTintStrength = "subtle" | "balanced" | "rich";

/** A user-created mobile theme combining palette, material, pattern, and effect. */
export interface MobileCustomTheme {
  readonly id: string;
  readonly name: string;
  readonly surfaceTone: CustomSurfaceToneId;
  readonly accent: CustomAccentId;
  readonly tintStrength: CustomTintStrength;
  readonly surfaceStyle: SurfaceStylePreference;
  readonly picture: Exclude<GroundPicture, "custom">;
  readonly effect: GroundEffect;
}
