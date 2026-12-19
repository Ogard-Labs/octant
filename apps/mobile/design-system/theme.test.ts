import { DEFAULT_THEME_SETTINGS, decodeThemeSettings } from "@octant/contracts/theme";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { describe, expect, it } from "vitest";
import { labelSurfaces, workspaceSurfaces } from "@octant/theme/contrast";
import { contrastRatio } from "@octant/theme/color";
import { getDefaultToken } from "@octant/theme/tokens";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { canvasLookThemeSettings } from "./lookTheme";
import { resolveThemeScheme } from "./resolveThemeScheme";
import { colorsForScheme, darkColors, lightColors } from "./tokens";

describe("mobile theme resolution", () => {
  it("uses the paired preset and readable custom accent for the phone's own scheme", () => {
    const settings = decodeThemeSettings({
      ...DEFAULT_THEME_SETTINGS,
      mode: "light",
      darkPresetId: "moss",
      semanticOverrides: [{ role: "accent", color: "#fac781", mode: "dark" }],
    });
    const expected = resolveEffectiveTokens({ ...settings, mode: "dark" }, true);
    const colors = colorsForScheme("dark", "colour", settings);
    expect(colors.canvas).toBe(expected.surfaces.base);
    expect(colors.composer).toBe(expected.surfaces.composer);
    expect(colors.primary).toBe("#fac781");
    expect(colors.accent).toBe(colors.link);
    expect(colors.proceedFill).toBe(colors.textStrong);
    for (const surface of labelSurfaces(expected.surfaces)) {
      for (const ink of [colors.textPrimary, colors.textTertiary, colors.accent]) {
        expect(contrastRatio(ink, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(colorsForScheme("light", "colour", settings).primary).toBe(lightColors.primary);
  });

  it("paints a Canvas's own blocks in its look, whatever the phone's scheme", () => {
    const look = canvasLookThemeSettings(canvasLookDesignSystem("editorial", "dark")?.brand);
    expect(look?.scheme).toBe("dark");
    if (look === undefined) return;
    const colors = colorsForScheme(look.scheme, "colour", look.settings);
    expect(colors.canvas).toBe("#17130f");
    expect(colors.primary).toBe("#f0a36b");
    for (const ink of [colors.textPrimary, colors.textSecondary, colors.accent]) {
      expect(contrastRatio(ink, colors.canvas)).toBeGreaterThanOrEqual(4.5);
    }
    const light = canvasLookThemeSettings(canvasLookDesignSystem("quiet", "light")?.brand);
    expect(light?.scheme).toBe("light");
    expect(canvasLookThemeSettings({ "color-primary": "#0f766e" })).toBeUndefined();
    expect(canvasLookThemeSettings(undefined)).toBeUndefined();
  });

  it("resolves system preference from device scheme", () => {
    expect(resolveThemeScheme("system", "dark")).toBe("dark");
    expect(resolveThemeScheme("system", "light")).toBe("light");
    expect(resolveThemeScheme("system", null)).toBe("light");
    expect(resolveThemeScheme("light", "dark")).toBe("light");
    expect(resolveThemeScheme("dark", "light")).toBe("dark");
  });

  it("keeps the desktop-aligned neutral palette across schemes", () => {
    expect(lightColors.primary).toBe(getDefaultToken("accent", "light"));
    expect(darkColors.primary).toBe(getDefaultToken("accent", "dark"));
    expect(colorsForScheme("dark").canvas).toBe(darkColors.canvas);
    expect(colorsForScheme("light").canvas).toBe(lightColors.canvas);
    for (const scheme of ["light", "dark"] as const) {
      const paint = workspaceSurfaces({}, scheme);
      for (const style of ["colour", "mono"] as const) {
        const colors = colorsForScheme(scheme, style);
        expect(colors.canvas).toBe(paint.base);
        expect(colors.sidebar).toBe(paint.base);
        expect(colors.selection).toBe(paint.selected);
        expect(colors.surfaceSolid).toBe(paint.card);
        expect(colors.surfaceElevatedSolid).toBe(paint.popup);
        expect(colors.decision).toBe(paint.decision);
        expect(colors.composer).toBe(paint.composer);
        expect(colors.send).toBe(colors.textStrong);
        expect(colors.accent).toBe(colors.textStrong);
        for (const ground of labelSurfaces(paint)) {
          for (const ink of [colors.link, colors.textTertiary, colors.textSecondary]) {
            expect(contrastRatio(ink, ground), ink + " on " + ground).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
    // The phone's text steps are the desktop's: strong titles, then the reading
    // and secondary inks.
    expect(darkColors.textStrong).toBe(getDefaultToken("text-strong", "dark"));
    expect(darkColors.textPrimary).toBe(getDefaultToken("text-primary", "dark"));
    expect(lightColors.textSecondary).toBe(getDefaultToken("text-secondary", "light"));
  });

  it("keeps tertiary text at 4.5:1 on the page, a card and a control, a step below secondary text", () => {
    for (const colors of [lightColors, darkColors]) {
      for (const fill of [
        colors.canvas,
        colors.surfaceSolid,
        colors.surfaceElevatedSolid,
        colors.control,
      ])
        expect(
          contrastRatio(colors.textTertiary, fill),
          `${colors.textTertiary} on ${fill}`,
        ).toBeGreaterThanOrEqual(4.5);
      expect(colors.textTertiary).not.toBe(colors.textSecondary);
      // A selected row draws its meta in the secondary ink, which holds there.
      expect(contrastRatio(colors.textSecondary, colors.selection)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("projects shared semantic status colors from the product theme", () => {
    expect(lightColors.warning).toBe(getDefaultToken("warning-text", "light"));
    expect(darkColors.warning).toBe(getDefaultToken("warning-text", "dark"));
    expect(lightColors.danger).toBe(getDefaultToken("danger-text", "light"));
    expect(darkColors.success).toBe(getDefaultToken("success-text", "dark"));
  });

  it("keeps accent ink readable on every ground and send labels readable on solid fills", () => {
    for (const colors of [lightColors, darkColors]) {
      for (const fill of [
        colors.canvas,
        colors.background,
        colors.surfaceSolid,
        colors.surfaceElevatedSolid,
        colors.control,
      ]) {
        expect(
          contrastRatio(colors.accent, fill),
          `accent ${colors.accent} on ${fill}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(colors.sendLabel, colors.send),
        `sendLabel ${colors.sendLabel} on send ${colors.send}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors.accentForeground, colors.accent),
        `accentForeground ${colors.accentForeground} on accent ${colors.accent}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors.proceedLabel, colors.proceedFill),
        `proceedLabel ${colors.proceedLabel} on proceedFill ${colors.proceedFill}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(colors.textPrimary, colors.instrumentWell),
        `textPrimary ${colors.textPrimary} on instrumentWell ${colors.instrumentWell}`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const fill of [
        colors.danger,
        colors.success,
        colors.warning,
        colors.merged,
        colors.paletteBlue,
        colors.paletteOrange,
        colors.palettePurple,
        colors.paletteGreen,
        colors.paletteTeal,
        colors.textTertiary,
      ]) {
        expect(
          contrastRatio(colors.statusForeground, fill),
          `statusForeground ${colors.statusForeground} on ${fill}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps Mono accent style readable on every ground and solid fill in both schemes", () => {
    for (const scheme of ["light", "dark"] as const) {
      const mono = colorsForScheme(scheme, "mono");
      const colour = colorsForScheme(scheme, "colour");
      expect(mono.primary).not.toBe(colour.primary);
      expect(mono.link).not.toBe(colour.link);
      expect(mono.paletteBlue).toBe(mono.textSecondary);
      for (const fill of [
        mono.canvas,
        mono.background,
        mono.surfaceSolid,
        mono.surfaceElevatedSolid,
        mono.control,
      ]) {
        expect(contrastRatio(mono.accent, fill)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(mono.sendLabel, mono.send)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(mono.accentForeground, mono.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(mono.statusForeground, mono.warning)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
