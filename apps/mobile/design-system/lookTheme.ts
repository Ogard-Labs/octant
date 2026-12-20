import { canvasBrandScheme } from "@octant/contracts/canvas";
import {
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { canvasLookProperties } from "@octant/domain/canvas-design-system-policy";
import type { ThemeScheme } from "./tokens";

const APP_ROLE = "--octant-";

/**
 * The theme a Canvas's look paints the phone's own blocks in: the look's
 * scheme, and its app roles (ground, card, inks, border, accent, and status
 * inks) as overrides of the default theme, so the phone derives every other
 * colour from them as it does from the computer's palette. A brand that names
 * no scheme is not a look, and gives undefined. Only `#rrggbb` roles carry;
 * the phone derives the rest.
 */
export function canvasLookThemeSettings(
  brand: Readonly<Record<string, string>> | undefined,
): { readonly scheme: ThemeScheme; readonly settings: ThemeSettings } | undefined {
  const scheme = canvasBrandScheme(brand);
  if (brand === undefined || scheme === undefined) return undefined;
  const semanticOverrides = canvasLookProperties(brand).flatMap(([name, value]) =>
    name.startsWith(APP_ROLE) && /^#[0-9a-f]{6}$/i.test(value)
      ? [{ role: name.slice(APP_ROLE.length), color: value.toLowerCase(), mode: scheme }]
      : [],
  );
  return {
    scheme,
    settings: decodeThemeSettings({ ...DEFAULT_THEME_SETTINGS, mode: scheme, semanticOverrides }),
  };
}
