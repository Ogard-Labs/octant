import { readFileSync } from "node:fs";
import { contrastRatio } from "@octant/theme/color";
import { describe, expect, it } from "vitest";
import {
  GROUND_VEIL,
  groundLuminance,
  groundRegions,
  hexToRgb,
  pictureOpacity,
  settleGround,
  topTone,
  veiledLuminance,
  type GroundRegions,
  type Rgb,
} from "./groundLegibility";
import type { GroundPicture } from "./groundPrint";
import {
  colorsForScheme,
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  MOBILE_THEME_PRESETS,
  type ThemeColors,
  type ThemeScheme,
  picturePeak,
} from "./tokens";
import type { MobileThemePresetId } from "./themeTypes";

const SCHEMES: ReadonlyArray<ThemeScheme> = ["dark", "light"];

function inks(colors: ThemeColors): ReadonlyArray<string> {
  return [
    colors.textStrong,
    colors.textPrimary,
    colors.textSecondary,
    colors.textTertiary,
    colors.link,
    colors.accent,
    colors.danger,
    colors.success,
    colors.warning,
  ];
}

/** Every built-in theme, and a spread of made ones, with a background showing. */
function themesOverPicture(scheme: ThemeScheme) {
  const over = { overPicture: true } as const;
  return [
    ...MOBILE_THEME_PRESETS.flatMap((preset) =>
      (["colour", "mono"] as const).map((accentStyle) => ({
        name: `${preset.id} ${accentStyle}`,
        colors: colorsForScheme(scheme, accentStyle, undefined, {
          ...over,
          presetId: preset.id as MobileThemePresetId,
        }),
      })),
    ),
    ...CUSTOM_SURFACE_TONES.flatMap((tone) =>
      CUSTOM_ACCENT_OPTIONS.map((accent) => ({
        name: `${tone.id} ${accent.id}`,
        colors: colorsForScheme(scheme, accent.mono === true ? "mono" : "colour", undefined, {
          ...over,
          customTheme: {
            id: "x",
            name: "x",
            surfaceTone: tone.id,
            accent: accent.id,
            tintStrength: "rich",
            surfaceStyle: "glass",
            picture: "pattern-mesh",
            effect: { kind: "none", cell: 4, levels: 4 },
          },
        }),
      })),
    ),
  ];
}

const LEVELS = [0, 0.25, 0.5, 0.75, 1];
const CUBE: ReadonlyArray<Rgb> = LEVELS.flatMap((r) =>
  LEVELS.flatMap((g) => LEVELS.map((b): Rgb => [r, g, b])),
);

/** Whether both regions stay on the readable side of their limit. */
function readable(colour: Rgb, regions: GroundRegions): boolean {
  return [regions.stage, regions.sidebar].every((region) => {
    const shown = veiledLuminance(colour, region);
    const limit = groundLuminance(hexToRgb(region.lit));
    return regions.dark ? shown <= limit + 1e-4 : shown >= limit - 1e-4;
  });
}

/** The spot as the screen blends it over the page, unrounded: a hex first moves it by half a step. */
function over(page: Rgb, spot: Rgb, amount: number): Rgb {
  const part = (index: 0 | 1 | 2) => page[index] + (spot[index] - page[index]) * amount;
  return [part(0), part(1), part(2)];
}

describe("text over a background", () => {
  it("keeps long replies as quiet as sidebar rows and preserves a denser accessible option", () => {
    for (const { stage, sidebar, stageDense } of Object.values(GROUND_VEIL)) {
      expect(stage).toBeGreaterThanOrEqual(sidebar);
      expect(stageDense).toBeGreaterThan(stage);
    }
  });
  it.each(SCHEMES)("reads on the brightest a background may get, in every %s theme", (scheme) => {
    for (const { name, colors } of themesOverPicture(scheme)) {
      for (const ground of [colors.canvas, colors.sidebar, colors.stageLit, colors.sidebarLit]) {
        for (const ink of inks(colors)) {
          expect(contrastRatio(ink, ground), `${name}: ${ink} on ${ground}`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    }
  });

  it.each(SCHEMES)("holds any colour a pattern can draw inside that limit in %s", (scheme) => {
    for (const { name, colors } of themesOverPicture(scheme)) {
      const regions = groundRegions(colors, scheme);
      for (const colour of [...CUBE, hexToRgb(colors.accent)]) {
        expect(readable(settleGround(colour, regions), regions), `${name}: ${colour}`).toBe(true);
      }
    }
  });

  it("leaves a quiet ground as it is and keeps brighter spots brighter", () => {
    const regions = groundRegions(colorsForScheme("dark"), "dark");
    const page = hexToRgb(regions.stage.paint);
    expect(settleGround(page, regions)).toEqual(page);
    const shown = [0.2, 0.4, 0.6, 0.8, 1].map((value) =>
      veiledLuminance(settleGround([value, value, value], regions), regions.stage),
    );
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("draws a picture only as strongly as its brightest spot allows", () => {
    for (const scheme of SCHEMES) {
      const colors = colorsForScheme(scheme, "colour", undefined, { overPicture: true });
      const regions = groundRegions(colors, scheme);
      const photo = pictureOpacity(picturePeak("custom", scheme), regions);
      expect(photo).toBeGreaterThan(0.25);
      expect(photo).toBeLessThan(0.6);
      for (const picture of [
        "soft-glow",
        "soft-graphite",
        "soft-sunset",
        "signal",
        "atmosphere",
      ] as const) {
        const peak = picturePeak(picture, scheme);
        const opacity = pictureOpacity(peak, regions);
        expect(opacity).toBeGreaterThanOrEqual(photo);
        const shown = over(hexToRgb(colors.canvas), hexToRgb(peak), opacity);
        expect(readable(shown, regions), `${scheme} ${picture}`).toBe(true);
      }
    }
  });

  it("covers rows at the top in a tone the inks read on, plain on a plain page", () => {
    for (const scheme of SCHEMES) {
      const colors = colorsForScheme(scheme, "colour", undefined, { overPicture: true });
      const regions = groundRegions(colors, scheme);
      const lift = (picture: GroundPicture) =>
        Math.abs(
          groundLuminance(hexToRgb(topTone(picture, colors, scheme))) -
            groundLuminance(hexToRgb(colors.canvas)),
        );
      const most = Math.abs(
        groundLuminance(hexToRgb(regions.stage.lit)) - groundLuminance(hexToRgb(colors.canvas)),
      );
      expect(lift("plain")).toBe(0);
      expect(lift("pattern-mesh")).toBeGreaterThan(lift("pattern-waves"));
      expect(lift("pattern-mesh")).toBeLessThanOrEqual(most);
    }
  });

  it("calms every pixel the shader writes", () => {
    const shader = readFileSync(new URL("./PrintedGround.tsx", import.meta.url), "utf8");
    expect(shader.match(/gl_FragColor = .*;/g)).toEqual(["gl_FragColor = vec4(settle(c), 1.0);"]);
  });
});
