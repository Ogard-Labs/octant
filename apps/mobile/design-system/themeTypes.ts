import type { BuiltInThemePresetId } from "@octant/theme";

export type ColorSchemePreference = "system" | "light" | "dark";

/** Panel chrome: frosted glass or solid flat surfaces. */
export type SurfaceStylePreference = "glass" | "flat";

/** Brand accent style: Cobalt colour or pure monochrome ink, matching desktop Settings. */
export type AccentStylePreference = "colour" | "mono";

/**
 * Dual-mode built-in theme presets available locally on the phone.
 * `"system"` is Octant's default Obsidian / Paper palette.
 */
export type MobileThemePresetId = Exclude<BuiltInThemePresetId, "light" | "dark">;
