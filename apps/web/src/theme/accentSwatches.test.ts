import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME_SETTINGS,
  decodeThemeSemanticOverrides,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { contrastRatio, hexToOklch, resolveEffectiveTokens } from "@octant/theme";
import {
  ACCENT_SWATCHES,
  currentAccentSwatch,
  overridesForAccent,
  upgradeLegacyAccent,
  type AccentSwatch,
} from "./accentSwatches";

describe("accent swatches", () => {
  it("keeps the chosen hue readable on active tools without recolouring status or data", () => {
    for (const swatch of ACCENT_SWATCHES) {
      if (swatch.id === "mono" || swatch.id === "theme") continue;
      for (const mode of ["dark", "light"] as const) {
        const settings = { ...DEFAULT_THEME_SETTINGS, mode };
        const preset = resolveEffectiveTokens(settings, false).tokens;
        const { tokens, painted, surfaces } = resolveEffectiveTokens(
          {
            ...settings,
            semanticOverrides: overridesForAccent([], swatch.id),
          },
          false,
        );
        // The window draws the painted ink, on the theme's own selected fill.
        const ink = painted["accent-text"] ?? "";
        const fill = hexToOklch(swatch[mode].fill);
        const detail = hexToOklch(ink);
        expect(contrastRatio(ink, surfaces.selected), swatch.label).toBeGreaterThanOrEqual(4.5);
        if (fill.c < 0.01) expect(detail.c).toBeLessThan(0.01);
        else
          expect(Math.abs(((detail.h - fill.h + 540) % 360) - 180), swatch.label).toBeLessThan(3);
        for (const role of ["success-text", "warning-text", "danger-text", "palette-green"]) {
          expect(tokens[role]).toBe(preset[role]);
        }
      }
    }
  });

  it("keeps explicit detail ink when changing or resetting the fill", () => {
    const overrides = decodeThemeSemanticOverrides([
      { role: "accent-text", mode: "dark", color: "#f6d59c" },
    ]);
    const selected = overridesForAccent(overrides, "amber");
    expect(selected).toContainEqual(overrides[0]);
    expect(overridesForAccent(selected, "theme")).toEqual(overrides);
  });

  it("paints every swatch in both modes without the theme dropping its ink", () => {
    for (const swatch of ACCENT_SWATCHES) {
      const settings = {
        ...DEFAULT_THEME_SETTINGS,
        semanticOverrides: overridesForAccent([], swatch.id),
      };
      for (const mode of ["light", "dark"] as const) {
        const resolved = resolveEffectiveTokens({ ...settings, mode }, false);
        expect({ swatch: swatch.id, mode, dropped: resolved.droppedOverrides }).toEqual({
          swatch: swatch.id,
          mode,
          dropped: [],
        });
      }
      if (swatch.id !== "mono") expect(currentAccentSwatch(settings)).toBe(swatch.id);
    }
  });

  it("keeps every swatch fill at least 3:1 against the light card, dark-card Graphite at 3:1, and ink at 4.5:1", () => {
    const luminance = (hex: string) => {
      const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
        const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const card = { light: "#f0f0ef", dark: "#1e1e1e" } as const;
    for (const swatch of ACCENT_SWATCHES as ReadonlyArray<AccentSwatch>) {
      for (const mode of ["light", "dark"] as const) {
        const paint = swatch[mode];
        if (paint === undefined) continue;
        expect({
          swatch: swatch.id,
          mode,
          fill: ratio(paint.fill, card[mode]) >= 3,
          ink: ratio(paint.fill, paint.ink) >= 4.5,
        }).toEqual({ swatch: swatch.id, mode, fill: true, ink: true });
      }
    }
    expect(ACCENT_SWATCHES.map((swatch) => swatch.id)).toEqual(
      expect.arrayContaining(["crimson", "cobalt"]),
    );
  });

  it("gives White a silver on the light page, where white would vanish", () => {
    const settings = {
      ...DEFAULT_THEME_SETTINGS,
      semanticOverrides: overridesForAccent([], "white"),
    };
    expect(resolveEffectiveTokens({ ...settings, mode: "dark" }, false).tokens["accent"]).toBe(
      "#ffffff",
    );
    expect(resolveEffectiveTokens({ ...settings, mode: "light" }, false).tokens["accent"]).toBe(
      "#8a8a8f",
    );
  });

  describe("an accent saved before the light fills were deepened", () => {
    // What the old Purple swatch wrote: one mode-less set.
    const oldPurple = decodeThemeSemanticOverrides([
      { role: "accent", color: "#a37cf0" },
      { role: "accent-foreground", color: "#141414" },
      { role: "primary-foreground", color: "#141414" },
    ]);
    const withOverrides = (semanticOverrides: ThemeSettings["semanticOverrides"]) => ({
      ...DEFAULT_THEME_SETTINGS,
      semanticOverrides,
    });

    it("is the same named swatch, painted with the deeper light fill and the unchanged dark fill", () => {
      const settings = withOverrides(oldPurple);
      expect(currentAccentSwatch(settings)).toBe("purple");
      const upgraded = withOverrides(upgradeLegacyAccent(settings.semanticOverrides));
      expect(resolveEffectiveTokens({ ...upgraded, mode: "light" }, false).tokens["accent"]).toBe(
        "#9b74e7",
      );
      expect(resolveEffectiveTokens({ ...upgraded, mode: "dark" }, false).tokens["accent"]).toBe(
        "#a37cf0",
      );
    });

    it("leaves a custom colour and the default exactly as stored", () => {
      const custom = decodeThemeSemanticOverrides([
        { role: "accent", color: "#123456" },
        { role: "accent-foreground", color: "#141414" },
        { role: "primary-foreground", color: "#141414" },
      ]);
      expect(upgradeLegacyAccent(custom)).toBe(custom);
      expect(currentAccentSwatch(withOverrides(custom))).toBe("custom");
      expect(upgradeLegacyAccent([])).toEqual([]);
      expect(currentAccentSwatch(withOverrides([]))).toBe("theme");
    });

    it("leaves an old swatch alone when one of its roles is also set for a single mode", () => {
      const mixed = decodeThemeSemanticOverrides([
        { role: "accent", color: "#a37cf0" },
        { role: "accent-foreground", color: "#141414" },
        { role: "primary-foreground", color: "#141414" },
        { role: "accent", color: "#335577", mode: "light" },
      ]);
      expect(upgradeLegacyAccent(mixed)).toBe(mixed);
      expect(currentAccentSwatch(withOverrides(mixed))).toBe("custom");
      expect(
        resolveEffectiveTokens({ ...withOverrides(mixed), mode: "light" }, false).tokens["accent"],
      ).toBe("#335577");
    });

    it("leaves a swatch whose fills never changed alone", () => {
      const slate = decodeThemeSemanticOverrides([
        { role: "accent", color: "#64748b" },
        { role: "accent-foreground", color: "#ffffff" },
        { role: "primary-foreground", color: "#ffffff" },
      ]);
      expect(upgradeLegacyAccent(slate)).toBe(slate);
      expect(currentAccentSwatch(withOverrides(slate))).toBe("slate");
    });

    it("upgrades legacy mode-less Graphite to the lifted dark fill while keeping the light fill", () => {
      const oldGraphite = decodeThemeSemanticOverrides([
        { role: "accent", color: "#636366" },
        { role: "accent-foreground", color: "#ffffff" },
        { role: "primary-foreground", color: "#ffffff" },
      ]);
      const settings = withOverrides(oldGraphite);
      expect(currentAccentSwatch(settings)).toBe("graphite");
      const upgraded = withOverrides(upgradeLegacyAccent(settings.semanticOverrides));
      expect(resolveEffectiveTokens({ ...upgraded, mode: "light" }, false).tokens["accent"]).toBe(
        "#636366",
      );
      expect(resolveEffectiveTokens({ ...upgraded, mode: "dark" }, false).tokens["accent"]).toBe(
        "#6f6f75",
      );
    });
  });
});
