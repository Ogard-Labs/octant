import { describe, expect, it } from "vitest";
import { contrastRatio, hexToOklch, oklabDistance, parseHexColor } from "./color";
import { workspaceSurfaces } from "./contrast";
import { THEME_PRESETS } from "./presets";
import {
  PROVIDER_GLYPH_COLOR_FALLBACKS,
  PROVIDER_HISTORY_COLOR_FALLBACKS,
  PROVIDER_USAGE_COLOR_FALLBACKS,
  providerGlyphColorForKind,
  providerHasUsageColor,
  providerHistoryColorForKind,
  providerUsageColorForKind,
} from "./provider-glyph-colors";
import { getDefaultToken } from "./tokens";

describe("provider usage colours", () => {
  it("keeps a hue for the usage of a provider whose logo is an ink mark", () => {
    expect(providerUsageColorForKind("codex")).toBe("var(--octant-glyph-codex, #10a37f)");
    expect(providerUsageColorForKind("openai-image")).toBe(
      "var(--octant-glyph-openai-image, #10a37f)",
    );
    expect(providerHasUsageColor("codex")).toBe(true);
  });

  it("draws usage in the logo's colour where the logo has one", () => {
    expect(providerUsageColorForKind("claude")).toBe(providerGlyphColorForKind("claude"));
    expect(providerHasUsageColor("gemini")).toBe(true);
  });

  it("falls back to the given ink for a provider with no hue", () => {
    expect(providerHasUsageColor("custom-endpoint")).toBe(false);
    expect(providerUsageColorForKind("custom-endpoint")).toBe(
      "var(--octant-glyph-custom-endpoint, var(--octant-text-secondary))",
    );
    expect(providerUsageColorForKind("custom-endpoint", "currentColor")).toBe(
      "var(--octant-glyph-custom-endpoint, currentColor)",
    );
  });
});

type Channels = readonly [number, number, number];

/** What a person who lacks one kind of cone sees, in linear RGB (Machado et al. 2009, severity 1). */
const COLOUR_BLIND: Readonly<Record<"protan" | "deutan", readonly [Channels, Channels, Channels]>> =
  {
    protan: [
      [0.152286, 1.052583, -0.204868],
      [0.114503, 0.786281, 0.099216],
      [-0.003882, -0.048116, 1.051998],
    ],
    deutan: [
      [0.367322, 0.860646, -0.227968],
      [0.280085, 0.672501, 0.047413],
      [-0.01182, 0.04294, 0.968881],
    ],
  };

function linearRgb(hex: string): Channels {
  const { r, g, b } = parseHexColor(hex);
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return [linear(r), linear(g), linear(b)];
}

function oklab([r, g, b]: Channels): Channels {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The distance between two colours in OKLab, times 100, as a given eye sees them. */
function distance(
  first: string,
  second: string,
  vision: "normal" | keyof typeof COLOUR_BLIND,
): number {
  const seen = (hex: string): Channels => {
    const rgb = linearRgb(hex);
    if (vision === "normal") return oklab(rgb);
    const [red, green, blue] = COLOUR_BLIND[vision];
    const channel = (row: Channels) =>
      Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]));
    return oklab([channel(red), channel(green), channel(blue)]);
  };
  const one = seen(first);
  const two = seen(second);
  return 100 * Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]);
}

describe("a provider's colour in the history chart", () => {
  const providers = Object.keys(PROVIDER_HISTORY_COLOR_FALLBACKS);
  const shadeOf = (driverKind: string, mode: "light" | "dark") => {
    const shade = PROVIDER_HISTORY_COLOR_FALLBACKS[driverKind];
    if (shade === undefined) throw new Error(`${driverKind} has no shade`);
    return shade[mode];
  };

  it("lets a caller's colour for a provider win, as its other usage marks do", () => {
    expect(providerHistoryColorForKind("claude")).toBe(
      "var(--octant-glyph-claude, light-dark(#ca6d2f, #d87b44))",
    );
    expect(providerHistoryColorForKind("custom-endpoint")).toBeUndefined();
  });

  it.each(["light", "dark"] as const)(
    "tells every two apart in %s, with red-green colour blindness too",
    (mode) => {
      // Any provider can be missing from a day, so any two can stand together.
      const pairs = providers.flatMap((first, index) =>
        providers.slice(index + 1).map((second) => [first, second] as const),
      );
      expect(pairs).toHaveLength(10);
      for (const [first, second] of pairs) {
        const one = shadeOf(first, mode);
        const two = shadeOf(second, mode);
        const pair = `${first} and ${second}`;
        expect(distance(one, two, "normal"), pair).toBeCloseTo(oklabDistance(one, two), 6);
        expect(distance(one, two, "normal"), pair).toBeGreaterThanOrEqual(15);
        expect(distance(one, two, "protan"), `${pair}, protan`).toBeGreaterThanOrEqual(8);
        expect(distance(one, two, "deutan"), `${pair}, deutan`).toBeGreaterThanOrEqual(8);
      }
    },
  );

  it.each(["light", "dark"] as const)(
    "draws each %s shade at 3:1 or more on every bundled page and card",
    (mode) => {
      const themes = THEME_PRESETS.flatMap(({ id, tokens }) => {
        const own = tokens[mode];
        return own === undefined ? [] : [{ id, ...workspaceSurfaces(own, mode) }];
      });
      expect(themes.map(({ base }) => base)).toContain(getDefaultToken("workspace", mode));
      for (const { id, base, card } of themes) {
        for (const provider of providers) {
          const shade = shadeOf(provider, mode);
          expect(contrastRatio(shade, base), `${provider}, ${id} page`).toBeGreaterThanOrEqual(3);
          expect(contrastRatio(shade, card), `${provider}, ${id} card`).toBeGreaterThanOrEqual(3);
        }
      }
    },
  );

  it.each(["light", "dark"] as const)("keeps the hue of the provider's own mark in %s", (mode) => {
    for (const provider of providers) {
      const mark =
        PROVIDER_USAGE_COLOR_FALLBACKS[provider] ?? PROVIDER_GLYPH_COLOR_FALLBACKS[provider];
      if (mark === undefined) throw new Error(`${provider} has no mark colour`);
      const turned = Math.abs(hexToOklch(shadeOf(provider, mode)).h - hexToOklch(mark).h);
      expect(turned, provider).toBeLessThanOrEqual(2);
    }
  });
});
