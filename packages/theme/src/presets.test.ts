import { describe, expect, it } from "vitest";
import { contrastRatio, parseHexColor } from "./color";
import { CHART_SCALE_ROLE_IDS } from "./chartScales";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  THEME_TOKEN_ROLE_IDS,
  getDefaultToken,
} from "./tokens";
import {
  BUILT_IN_THEME_PRESET_IDS,
  THEME_PRESETS,
  getThemePreset,
  resolveThemePresetTokens,
  serializeThemePresetCatalog,
  validateThemePreset,
} from "./presets";

/** `color-mix(in srgb, a share, b)`, as the stylesheet mixes a ground. */
function mixed(a: string, share: number, b: string): string {
  const one = parseHexColor(a);
  const other = parseHexColor(b);
  const channel = (x: number, y: number) =>
    Math.round(x * share + y * (1 - share))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(one.r, other.r)}${channel(one.g, other.g)}${channel(one.b, other.b)}`;
}

describe("built-in theme preset catalog", () => {
  it("publishes System, Light, Dark, Octant, and the tinted presets", () => {
    expect(BUILT_IN_THEME_PRESET_IDS).toEqual([
      "system",
      "light",
      "dark",
      "octant",
      "moss",
      "lagoon",
      "harbor",
      "iris",
      "rose",
      "ember",
      "ink",
      "coral",
      "clay",
      "sand",
      "olive",
      "mint",
      "sky",
      "slate",
      "plum",
      "ash",
      "obsidian",
      "onyx",
      "pride",
      "norway",
    ]);
    expect(THEME_PRESETS.map((preset) => preset.id)).toEqual(BUILT_IN_THEME_PRESET_IDS);
    expect(THEME_PRESETS.map((preset) => preset.displayName)).toEqual([
      "System",
      "Light",
      "Dark",
      "Brass",
      "Moss",
      "Lagoon",
      "Harbor",
      "Iris",
      "Rose",
      "Ember",
      "Ink",
      "Coral",
      "Clay",
      "Sand",
      "Olive",
      "Mint",
      "Sky",
      "Slate",
      "Plum",
      "Ash",
      "Obsidian",
      "Onyx",
      "Pride",
      "Norway",
    ]);
  });

  it("has unique stable ids and complete semantic roles in every compatible mode", () => {
    expect(new Set(THEME_PRESETS.map((preset) => preset.id)).size).toBe(THEME_PRESETS.length);

    for (const preset of THEME_PRESETS) {
      expect(validateThemePreset(preset)).toEqual({ valid: true, errors: [] });
      for (const mode of preset.supportedModes) {
        expect(Object.keys(preset.tokens[mode] ?? {}).sort()).toEqual(
          [...THEME_TOKEN_ROLE_IDS].sort(),
        );
      }
    }
  });

  it("validates every preset's semantic contrast pairs", () => {
    for (const preset of THEME_PRESETS) {
      expect(validateThemePreset(preset).valid).toBe(true);
    }
  });

  it("gives every preset five ink steps that quiet down in order and keep meta readable on the sheet, the sidebar's ground and its lit rows", () => {
    const steps = ["text-strong", "text-primary", "text-secondary", "text-muted", "text-faint"];
    for (const preset of THEME_PRESETS) {
      for (const mode of preset.supportedModes) {
        const tokens = preset.tokens[mode] ?? {};
        const ratios = steps.map((step) =>
          contrastRatio(tokens[step] ?? "", tokens.workspace ?? ""),
        );
        for (let index = 1; index < ratios.length; index += 1) {
          expect(ratios[index], `${preset.id} ${mode} ${steps[index]}`).toBeLessThan(
            ratios[index - 1] ?? 0,
          );
        }
        // The sidebar's rows are read on the window's ground, which the shell
        // mixes from the theme (shell.css): in light the sidebar colour with
        // 3% of the strong ink, in dark the sheet's colour with a fifth of the
        // sidebar's. Measured on the raw sidebar colour, light meta passed at
        // 4.52:1 while the rows drew it at 4.26:1.
        const ground =
          mode === "light"
            ? mixed(tokens.sidebar ?? "", 0.97, tokens["text-strong"] ?? "")
            : mixed(tokens.workspace ?? "", 0.8, tokens.sidebar ?? "");
        for (const [surface, colour] of [
          ["sheet", tokens.workspace ?? ""],
          ["ground", ground],
        ] as const) {
          expect(
            contrastRatio(tokens["text-muted"] ?? "", colour),
            `${preset.id} ${mode} meta on the ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        // A pointed-at or open row lays 3.5% or 7% of the strong ink over the
        // ground and reads meta in the secondary ink there (shell.css).
        for (const share of [0.965, 0.93]) {
          expect(
            contrastRatio(
              tokens["text-secondary"] ?? "",
              mixed(ground, share, tokens["text-strong"] ?? ""),
            ),
            `${preset.id} ${mode} lit meta at ${String(share)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("gives every preset the chart scale roles, inherited unless the preset overrides them", () => {
    // A custom preset that overrides nothing still needs a usable scale, so a
    // preset carries the default steps. A preset that overrides one keeps the
    // others, which is what makes the override a real choice.
    for (const preset of THEME_PRESETS) {
      for (const mode of preset.supportedModes) {
        const tokens = preset.tokens[mode] ?? {};
        for (const role of CHART_SCALE_ROLE_IDS) {
          expect(typeof tokens[role]).toBe("string");
        }
      }
    }
    const system = THEME_PRESETS.find((preset) => preset.id === "system");
    expect(system?.tokens.light).toMatchObject(
      Object.fromEntries(
        CHART_SCALE_ROLE_IDS.map((role) => [role, getDefaultToken(role, "light")]),
      ),
    );
  });

  it("resolves System and preserves light/dark compatibility", () => {
    expect(resolveThemePresetTokens("system", "light")).toEqual(DEFAULT_LIGHT_TOKENS);
    expect(resolveThemePresetTokens("system", "dark")).toEqual(DEFAULT_DARK_TOKENS);
    expect(resolveThemePresetTokens("light", "dark")).toEqual(DEFAULT_DARK_TOKENS);
    expect(resolveThemePresetTokens("dark", "light")).toEqual(DEFAULT_LIGHT_TOKENS);
  });

  it("keeps the original warm Octant palette available as an optional preset", () => {
    expect(resolveThemePresetTokens("octant", "dark")).toMatchObject({
      workspace: "#14130f",
      accent: "#d9a441",
    });
    expect(resolveThemePresetTokens("octant", "dark")).not.toEqual(DEFAULT_DARK_TOKENS);
  });

  it("fails closed to the approved defaults for unknown or invalid preset data", () => {
    expect(resolveThemePresetTokens("missing", "dark")).toEqual(DEFAULT_DARK_TOKENS);
    expect(
      validateThemePreset({ id: "broken", displayName: "Broken", supportedModes: ["dark"] }),
    ).toEqual({ valid: false, errors: ["preset.tokens is required"] });

    expect(
      validateThemePreset({
        ...THEME_PRESETS[2],
        tokens: { dark: { ...DEFAULT_DARK_TOKENS, accent: "purple" } },
      }).valid,
    ).toBe(false);
  });

  it("serializes the catalog deterministically", () => {
    expect(serializeThemePresetCatalog()).toBe(serializeThemePresetCatalog());
    expect(
      JSON.parse(serializeThemePresetCatalog()).map((preset: { id: string }) => preset.id),
    ).toEqual(BUILT_IN_THEME_PRESET_IDS);
  });

  it("colours every tinted preset's accent and the default carries the blue accent", () => {
    const tinted = THEME_PRESETS.filter(
      (preset) => !["system", "light", "dark", "octant"].includes(preset.id),
    );
    expect(tinted).toHaveLength(20);
    for (const preset of tinted) {
      for (const mode of ["light", "dark"] as const) {
        const tokens = preset.tokens[mode]!;
        const accent = parseHexColor(tokens.accent!);
        const spread =
          Math.max(accent.r, accent.g, accent.b) - Math.min(accent.r, accent.g, accent.b);
        // A tinted accent has hue; a grey has none. Ash and Slate are the
        // quiet ones and carry only a little.
        expect(spread).toBeGreaterThan(["ash", "slate"].includes(preset.id) ? 8 : 40);
        expect(validateThemePreset(preset).valid).toBe(true);
      }
    }
    // The system preset carries the colour default accent (blue) now.
    const system = getThemePreset("system")!;
    const blue = parseHexColor(system.tokens.dark!.accent!);
    expect(Math.max(blue.r, blue.g, blue.b) - Math.min(blue.r, blue.g, blue.b)).toBeGreaterThan(40);
    // The OLED presets' page is exactly black: those pixels switch off.
    for (const id of ["ink", "obsidian", "onyx"]) {
      const dark = getThemePreset(id)!.tokens.dark!;
      expect(dark["app-background"]).toBe("#000000");
      expect(dark.chrome).toBe("#000000");
      expect(dark.sidebar).toBe("#000000");
    }
    expect(getThemePreset("moss")!.tokens.dark!["app-background"]).not.toBe("#000000");
  });

  it("gives Pride and Norway their own bounded application-ground art palettes", () => {
    expect(getThemePreset("pride")?.patternPalette).toEqual([
      "#e40303",
      "#ff8c00",
      "#ffed00",
      "#008026",
      "#24408e",
      "#732982",
    ]);
    expect(getThemePreset("norway")?.patternPalette).toEqual(["#ba0c2f", "#ffffff", "#00205b"]);
  });

  it("draws every dark preset's off-control edge at 3:1 on the page, the sheet and a lifted card", () => {
    // 3d3d3d is the lifted card measured under the dark graphite preset.
    for (const preset of THEME_PRESETS) {
      const dark = preset.tokens.dark;
      if (dark === undefined) continue;
      const edge = dark["divider-strong"]!;
      for (const ground of [
        dark["app-background"]!,
        dark["workspace"]!,
        dark["floating"]!,
        dark["control"]!,
        "#3d3d3d",
      ]) {
        expect(contrastRatio(edge, ground), `${preset.id} on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("returns undefined for an unknown id without throwing", () => {
    expect(getThemePreset("missing")).toBeUndefined();
  });
});
