import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { contrastRatio } from "@octant/theme/color";
import { describe, expect, it } from "vitest";
import { diffColors } from "./diffColors";
import { pageGrounds } from "./pageGrounds";
import type { MobileThemePresetId } from "./themeTypes";
import {
  colorsForScheme,
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  MOBILE_THEME_PRESETS,
  type ThemeColorOptions,
  type ThemeColors,
} from "./tokens";

const SCHEMES = ["light", "dark"] as const;
type Scheme = (typeof SCHEMES)[number];
const CODE = ["codeKeyword", "codeString", "codeName", "codeValue", "codeComment"] as const;

/** Every theme a page can be in, on its own, with more contrast and over each landscape. */
function* everyTheme(scheme: Scheme): Generator<{ name: string; colors: ThemeColors }> {
  const made: ReadonlyArray<ThemeColorOptions> = CUSTOM_SURFACE_TONES.flatMap((tone) =>
    CUSTOM_ACCENT_OPTIONS.map((accent) => ({
      customTheme: {
        id: `${tone.id} ${accent.id}`,
        name: "Made",
        surfaceTone: tone.id,
        accent: accent.id,
        tintStrength: "rich" as const,
        surfaceStyle: "glass" as const,
        picture: "plain" as const,
        effect: { kind: "none" as const, cell: 4, levels: 4 },
      },
    })),
  );
  const presets = MOBILE_THEME_PRESETS.map(({ id }) => ({
    presetId: String(id) as MobileThemePresetId,
  }));
  for (const options of [...presets, ...made])
    for (const style of ["colour", "mono"] as const)
      for (const increasedContrast of [false, true])
        yield {
          name: `${scheme} ${style} ${increasedContrast} ${JSON.stringify(options)}`,
          colors: colorsForScheme(scheme, style, undefined, { ...options, increasedContrast }),
        };
  for (const options of presets)
    for (const kind of AppBackgroundLandscape.literals)
      yield {
        name: `${scheme} ${options.presetId} ${kind}`,
        colors: pageGrounds({
          chosen: { kind, cell: 4 },
          background: `landscape-${kind}`,
          accentStyle: "colour",
          reduceTransparency: false,
          scheme,
          paint: (lit) => colorsForScheme(scheme, "colour", undefined, { ...options, lit }),
        }).colors,
      };
}

describe("code and diffs on the phone", () => {
  it.each(SCHEMES)("keeps all of a changed line readable in every theme in %s", (scheme) => {
    const faint: Array<string> = [];
    const read = (ink: string, ground: string, what: string) => {
      const ratio = contrastRatio(ink, ground);
      if (ratio < 4.5) faint.push(`${what}: ${ink} on ${ground} ${ratio.toFixed(2)}`);
    };
    for (const { colors, name } of everyTheme(scheme)) {
      for (const role of CODE) {
        read(colors[role], colors.surfaceSolid, `${name} ${role} on a card`);
        read(colors[role], colors.instrumentWell, `${name} ${role} in a well`);
      }
      for (const request of [false, true]) {
        const sides = diffColors(colors, scheme, request);
        for (const [side, { fill, number, sign }] of Object.entries(sides)) {
          read(sign, fill, `${name} ${side} sign`);
          read(number, fill, `${name} ${side} number`);
          read(colors.textPrimary, fill, `${name} ${side} text`);
          for (const role of CODE) read(colors[role], fill, `${name} ${side} ${role}`);
        }
      }
    }
    expect(faint).toEqual([]);
  });

  it("tells a pull request's changes in its host's green and red, and the rest in the theme's", () => {
    const colors = colorsForScheme("light", "colour", undefined, { presetId: "moss" });
    const own = diffColors(colors, "light");
    const host = diffColors(colors, "light", true);
    expect(host.added.fill).not.toBe(own.added.fill);
    expect(host.removed.fill).not.toBe(own.removed.fill);
    for (const { added, removed } of [own, host]) expect(added.fill).not.toBe(removed.fill);
  });
});
