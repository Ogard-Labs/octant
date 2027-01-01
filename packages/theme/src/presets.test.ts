import { describe, expect, it } from "vitest";
import { contrastRatio, hexToOklch, parseHexColor } from "./color";
import { paintedRoles, workspaceSurfaces } from "./contrast";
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
  it("publishes defaults, grouped black and neutral presets, and hue-sorted colour presets", () => {
    expect(BUILT_IN_THEME_PRESET_IDS).toEqual([
      "system",
      "light",
      "dark",
      "monolith",
      "ink",
      "obsidian",
      "onyx",
      "carbon",
      "slate",
      "ash",
      "crimson",
      "coral",
      "clay",
      "ember",
      "octant",
      "sand",
      "olive",
      "moss",
      "mint",
      "lagoon",
      "sky",
      "harbor",
      "cobalt",
      "iris",
      "plum",
      "rose",
    ]);
    expect(THEME_PRESETS.map((preset) => preset.id)).toEqual(BUILT_IN_THEME_PRESET_IDS);
    expect(THEME_PRESETS.map((preset) => preset.displayName)).toEqual([
      "Standard",
      "Light",
      "Dark",
      "Monolith",
      "Ink",
      "Obsidian",
      "Onyx",
      "Carbon",
      "Slate",
      "Ash",
      "Crimson",
      "Coral",
      "Clay",
      "Ember",
      "Brass",
      "Sand",
      "Olive",
      "Moss",
      "Mint",
      "Lagoon",
      "Sky",
      "Harbor",
      "Cobalt",
      "Iris",
      "Plum",
      "Rose",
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
        // Mirror the shared workspace base and the dark caption ink in shell.css.
        const ground =
          mode === "light"
            ? mixed(tokens.workspace ?? "", 0.975, tokens["text-strong"] ?? "")
            : mixed(tokens.workspace ?? "", 0.94, "#cec9ae");
        const muted = tokens["text-muted"] ?? "";
        const caption =
          mode === "light" ? muted : mixed(muted, 0.72, tokens["text-secondary"] ?? "");
        for (const [surface, ink, colour] of [
          ["theme workspace", muted, tokens.workspace ?? ""],
          ["ground", caption, ground],
        ] as const) {
          expect(
            contrastRatio(ink, colour),
            `${preset.id} ${mode} meta on the ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        // The hovered and selected rows use secondary ink on their respective washes.
        for (const share of [0.955, 0.905]) {
          expect(
            contrastRatio(
              mixed(tokens["text-secondary"] ?? "", 0.9, tokens["text-primary"] ?? ""),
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

  it("groups OLED black presets together, keeps neutral accents monochrome, and preserves vivid chromatic contrast", () => {
    const monochrome = new Set(["monolith", "carbon"]);
    const oled = ["monolith", "ink", "obsidian", "onyx"] as const;
    const tinted = THEME_PRESETS.filter(
      (preset) => !["system", "light", "dark", "octant"].includes(preset.id),
    );
    expect(tinted).toHaveLength(22);
    for (const preset of tinted) {
      for (const mode of ["light", "dark"] as const) {
        const tokens = preset.tokens[mode]!;
        const accent = parseHexColor(tokens.accent!);
        const spread =
          Math.max(accent.r, accent.g, accent.b) - Math.min(accent.r, accent.g, accent.b);
        if (monochrome.has(preset.id)) {
          expect(spread, `${preset.id} ${mode}`).toBeLessThanOrEqual(8);
        } else {
          // A tinted accent has hue; Ash and Slate are the quiet stones and carry less.
          expect(spread, `${preset.id} ${mode}`).toBeGreaterThan(
            ["ash", "slate"].includes(preset.id) ? 8 : 40,
          );
        }
        expect(validateThemePreset(preset).valid).toBe(true);
      }
    }
    // The system preset draws controls in ink; its one colour is the ember of what waits.
    const system = getThemePreset("system")!;
    const spread = (hex: string) => {
      const { r, g, b } = parseHexColor(hex);
      return Math.max(r, g, b) - Math.min(r, g, b);
    };
    expect(spread(system.tokens.dark!.accent!)).toBeLessThanOrEqual(8);
    expect(spread(system.tokens.dark!["warning-text"]!)).toBeGreaterThan(40);
    // The OLED presets sit together and switch off sidebar/chrome pixels in dark mode.
    for (const id of oled) {
      const dark = getThemePreset(id)!.tokens.dark!;
      expect(dark["app-background"]).toBe("#000000");
      expect(dark.chrome).toBe("#000000");
      expect(dark.sidebar).toBe("#000000");
    }
    expect(getThemePreset("moss")!.tokens.dark!["app-background"]).not.toBe("#000000");
  });

  it("clears UI accent contrast and avoids silent painted-role rewrites across every preset", () => {
    const nonOledTinted = new Set([
      "slate",
      "ash",
      "crimson",
      "coral",
      "clay",
      "ember",
      "octant",
      "sand",
      "olive",
      "moss",
      "mint",
      "lagoon",
      "sky",
      "harbor",
      "cobalt",
      "iris",
      "plum",
      "rose",
    ]);
    for (const preset of THEME_PRESETS) {
      for (const mode of preset.supportedModes) {
        const tokens = preset.tokens[mode]!;
        expect(
          contrastRatio(tokens.accent!, tokens.workspace!),
          `${preset.id} ${mode} accent on workspace`,
        ).toBeGreaterThanOrEqual(3);
        const surfaces = workspaceSurfaces(tokens, mode);
        const painted = paintedRoles(tokens, surfaces, mode);
        for (const role of [
          "sidebar",
          "text-secondary",
          "text-muted",
          "accent-text",
          "success-text",
          "danger-text",
          "warning-text",
          "progress-text",
        ]) {
          expect(painted[role], `${preset.id} ${mode} ${role}`).toBe(tokens[role]);
        }
        if (mode === "light" && nonOledTinted.has(preset.id)) {
          expect(
            hexToOklch(tokens.workspace!).c,
            `${preset.id} light workspace should retain tint`,
          ).toBeGreaterThan(0.0005);
        }
      }
    }
  });

  it("omits retired presets and falls back to the default tokens when their ids are stored", () => {
    for (const retiredId of ["pride", "norway"] as const) {
      expect(getThemePreset(retiredId)).toBeUndefined();
      expect(resolveThemePresetTokens(retiredId, "light")).toEqual(DEFAULT_LIGHT_TOKENS);
      expect(resolveThemePresetTokens(retiredId, "dark")).toEqual(DEFAULT_DARK_TOKENS);
    }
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
