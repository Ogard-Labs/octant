import { describe, expect, it } from "vitest";
import { contrastRatio } from "@octant/theme/color";
import { getDefaultToken } from "@octant/theme/tokens";
import { resolveThemeScheme } from "./resolveThemeScheme";
import { colorsForScheme, darkColors, lightColors } from "./tokens";

describe("mobile theme resolution", () => {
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
    expect(lightColors.selection).toBe(getDefaultToken("selection", "light"));
    expect(darkColors.selection).toBe(getDefaultToken("selection", "dark"));
    expect(lightColors.sidebar).not.toBe(lightColors.canvas);
    expect(darkColors.sidebar).not.toBe(darkColors.canvas);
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
});
