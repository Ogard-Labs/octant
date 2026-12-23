import { describe, expect, it } from "vitest";
import {
  decodeThemeSettings,
  type ThemeSemanticOverrideEntry,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { meetsContrast, mixHex } from "./contrast";
import { THEME_PRESETS } from "./presets";
import { DEFAULT_DARK_TOKENS, DEFAULT_LIGHT_TOKENS, MONO_STYLE_TOKENS } from "./tokens";
import {
  applySemanticOverrides,
  resolveEffectiveTokens,
  safeFallbackTheme,
  validateOverride,
} from "./fallback";

const plainBase = {
  mode: "system",
  density: "comfortable",
  translucency: "translucent",
  fontSmoothing: "auto",
  timestampFormat: "24h",
  typography: {
    ui: { family: "Inter", size: 13 },
    editor: { family: "JetBrains Mono", size: 13, lineHeight: 1.5, ligatures: true },
    terminal: { family: "JetBrains Mono", size: 12, lineHeight: 1.4, ligatures: false },
  },
  semanticOverrides: [],
  increasedContrast: false,
  reducedMotion: false,
  reducedTransparency: false,
} as const;

function makeSettings(overrides: Record<string, unknown>): ThemeSettings {
  return decodeThemeSettings({ ...plainBase, ...overrides });
}

function overridesOf(
  entries: ReadonlyArray<Record<string, string>>,
): ReadonlyArray<ThemeSemanticOverrideEntry> {
  return makeSettings({ semanticOverrides: entries }).semanticOverrides;
}

describe("theme fallback policy", () => {
  it("resolves system mode to dark defaults when the system prefers dark", () => {
    const resolved = resolveEffectiveTokens(makeSettings({}), true);
    expect(resolved.mode).toBe("dark");
    expect(resolved.tokens).toEqual(DEFAULT_DARK_TOKENS);
    expect(resolved.droppedOverrides).toEqual([]);
  });

  it("resolves system mode to light defaults when the system prefers light", () => {
    const resolved = resolveEffectiveTokens(makeSettings({}), false);
    expect(resolved.mode).toBe("light");
    expect(resolved.tokens).toEqual(DEFAULT_LIGHT_TOKENS);
  });

  it("resolves explicit dark and light modes regardless of system preference", () => {
    expect(resolveEffectiveTokens(makeSettings({ mode: "dark" }), false).mode).toBe("dark");
    expect(resolveEffectiveTokens(makeSettings({ mode: "light" }), true).mode).toBe("light");
  });

  it("uses the selected compatible preset after resolving System mode", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({
        lightPresetId: "octant",
        darkPresetId: "dark",
      }),
      false,
    );
    expect(resolved.mode).toBe("light");
    expect(resolved.tokens["accent"]).toBe("#d9a441");

    const darkResolved = resolveEffectiveTokens(
      makeSettings({
        lightPresetId: "octant",
        darkPresetId: "dark",
      }),
      true,
    );
    expect(darkResolved.mode).toBe("dark");
    expect(darkResolved.tokens).toEqual(DEFAULT_DARK_TOKENS);
  });

  it("falls back to the mode default when a selected preset is incompatible", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({ mode: "dark", darkPresetId: "light" }),
      false,
    );
    expect(resolved.tokens).toEqual(DEFAULT_DARK_TOKENS);
  });

  it("applies a valid accent override onto the base token map", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({ mode: "dark", semanticOverrides: [{ role: "accent", color: "#7c3aed" }] }),
      false,
    );
    expect(resolved.tokens["accent"]).toBe("#7c3aed");
    expect(resolved.droppedOverrides).toEqual([]);
  });

  it("uses a saved accent for readable details unless the mode has its own ink or uses Mono", () => {
    const semanticOverrides = [
      { role: "accent", color: "#e3a33a" },
      { role: "accent-text", color: "#542100", mode: "light" },
    ];
    const settings = makeSettings({ semanticOverrides, darkPresetId: "iris" });
    expect(resolveEffectiveTokens(settings, true).tokens["accent-text"]).toBe("#e3a33a");
    expect(resolveEffectiveTokens(settings, false).tokens["accent-text"]).toBe("#542100");
    for (const extra of [{ style: "mono" }, { increasedContrast: true }] as const) {
      expect(resolveEffectiveTokens({ ...settings, ...extra }, true).tokens["accent-text"]).toBe(
        MONO_STYLE_TOKENS.dark["accent-text"],
      );
    }
  });

  it("drops an override with an invalid hex color and falls back to the default", () => {
    const invalidColorEntry = {
      role: "accent",
      color: "purple",
    } as unknown as ThemeSemanticOverrideEntry;
    const result = applySemanticOverrides(DEFAULT_DARK_TOKENS, [invalidColorEntry], "dark");
    expect(result.tokens["accent"]).toBe(DEFAULT_DARK_TOKENS["accent"]);
    expect(result.droppedOverrides).toHaveLength(1);
    expect(result.droppedOverrides[0]?.reason).toBe("invalid-color");
  });

  it("a stored reading-ink override from before the strong ink draws titles in it too", () => {
    const result = applySemanticOverrides(
      DEFAULT_DARK_TOKENS,
      overridesOf([{ role: "text-primary", color: "#ffffff" }]),
      "dark",
    );
    expect(result.tokens["text-primary"]).toBe("#ffffff");
    expect(result.tokens["text-strong"]).toBe("#ffffff");
  });

  it("an explicit strong-ink override still wins over a reading-ink override", () => {
    const result = applySemanticOverrides(
      DEFAULT_DARK_TOKENS,
      overridesOf([
        { role: "text-primary", color: "#ffffff" },
        { role: "text-strong", color: "#f0f0f0" },
      ]),
      "dark",
    );
    expect(result.tokens["text-primary"]).toBe("#ffffff");
    expect(result.tokens["text-strong"]).toBe("#f0f0f0");
  });

  it("a reading-ink override for the other mode leaves titles alone", () => {
    const result = applySemanticOverrides(
      DEFAULT_DARK_TOKENS,
      overridesOf([{ role: "text-primary", color: "#ffffff", mode: "light" }]),
      "dark",
    );
    expect(result.tokens["text-strong"]).toBe(DEFAULT_DARK_TOKENS["text-strong"]);
  });

  it("drops an override for an unknown token role", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({
        mode: "dark",
        semanticOverrides: [{ role: "unknown-role", color: "#000000" }],
      }),
      false,
    );
    expect(resolved.droppedOverrides[0]?.reason).toBe("unknown-role");
  });

  it("drops a text override that fails contrast against its surface", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({
        mode: "dark",
        semanticOverrides: [{ role: "text-primary", color: "#1a1a1c" }],
      }),
      false,
    );
    expect(resolved.tokens["text-primary"]).toBe(DEFAULT_DARK_TOKENS["text-primary"]);
    expect(resolved.droppedOverrides[0]?.reason).toBe("insufficient-contrast");
  });

  it("applies an override scoped to one mode only in that mode", () => {
    const semanticOverrides = [
      { role: "accent", color: "#2b2b2e", mode: "light" },
      { role: "accent", color: "#ffffff", mode: "dark" },
    ] as const;
    const light = resolveEffectiveTokens(makeSettings({ mode: "light", semanticOverrides }), false);
    const dark = resolveEffectiveTokens(makeSettings({ mode: "dark", semanticOverrides }), false);
    expect(light.tokens["accent"]).toBe("#2b2b2e");
    expect(dark.tokens["accent"]).toBe("#ffffff");
  });

  it("checks a shared ink against an accent scoped to this mode, wherever the accent is listed", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({
        mode: "dark",
        semanticOverrides: [
          { role: "accent-foreground", color: "#141414" },
          { role: "accent", color: "#2b2b2e", mode: "dark" },
        ],
      }),
      false,
    );
    expect(resolved.tokens["accent"]).toBe("#2b2b2e");
    expect(resolved.droppedOverrides).toEqual([
      { role: "accent-foreground", reason: "insufficient-contrast" },
    ]);
  });

  it("never checks a shared override that a mode-scoped one replaces", () => {
    const semanticOverrides = [
      { role: "accent-foreground", color: "#ffffff" },
      { role: "accent", color: "#ffffff", mode: "dark" },
      { role: "accent-foreground", color: "#141414", mode: "dark" },
    ] as const;
    for (const mode of ["light", "dark"] as const) {
      const resolved = resolveEffectiveTokens(makeSettings({ mode, semanticOverrides }), false);
      expect(resolved.droppedOverrides).toEqual([]);
    }
  });

  it("keeps a non-text accent override even when its contrast against the workspace is low", () => {
    const resolved = resolveEffectiveTokens(
      makeSettings({ mode: "dark", semanticOverrides: [{ role: "accent", color: "#222225" }] }),
      false,
    );
    expect(resolved.tokens["accent"]).toBe("#222225");
    expect(resolved.droppedOverrides).toEqual([]);
  });

  it("validateOverride rejects unknown roles and invalid colors directly", () => {
    expect(validateOverride("unknown-role", "#000000", DEFAULT_DARK_TOKENS).ok).toBe(false);
    expect(validateOverride("accent", "purple", DEFAULT_DARK_TOKENS).ok).toBe(false);
    expect(validateOverride("accent", "#7c3aed", DEFAULT_DARK_TOKENS).ok).toBe(true);
  });

  it("applySemanticOverrides returns the base map unchanged when overrides are empty", () => {
    const result = applySemanticOverrides(DEFAULT_DARK_TOKENS, [], "dark");
    expect(result.tokens).toEqual(DEFAULT_DARK_TOKENS);
    expect(result.droppedOverrides).toEqual([]);
  });

  it("safeFallbackTheme returns the default dark theme", () => {
    const resolved = safeFallbackTheme(true);
    expect(resolved.mode).toBe("dark");
    expect(resolved.tokens).toEqual(DEFAULT_DARK_TOKENS);
  });

  describe("style", () => {
    for (const [mode, dark] of [
      ["light", false],
      ["dark", true],
    ] as const) {
      it(`resolves the default style to the colour roles in ${mode}`, () => {
        for (const style of [undefined, "default", "vivid"]) {
          const settings = makeSettings(style === undefined ? {} : { style });
          const { tokens } = resolveEffectiveTokens(settings, dark);
          expect(tokens["accent"]).toBe(
            (dark ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS)["accent"],
          );
          expect(tokens["accent"]).not.toBe(MONO_STYLE_TOKENS[mode]["accent"]);
          expect(tokens["warning-text"]).not.toBe(MONO_STYLE_TOKENS[mode]["warning-text"]);
        }
      });

      it(`resolves Mono and increased contrast to the grey roles in ${mode}`, () => {
        for (const extra of [{ style: "mono" }, { increasedContrast: true }]) {
          const { tokens } = resolveEffectiveTokens(makeSettings(extra), dark);
          for (const [role, value] of Object.entries(MONO_STYLE_TOKENS[mode])) {
            expect(tokens[role]).toBe(value);
          }
        }
      });

      it(`holds contrast on the colour accent and warning roles in ${mode}`, () => {
        const { tokens } = resolveEffectiveTokens(makeSettings({}), dark);
        const t = (role: string) => tokens[role]!;
        expect(meetsContrast(t("accent"), t("workspace"), "ui")).toBe(true);
        expect(meetsContrast(t("accent-text"), t("workspace"), "normal-text")).toBe(true);
        expect(meetsContrast(t("accent-foreground"), t("accent"), "normal-text")).toBe(true);
        expect(meetsContrast(t("primary-foreground"), t("accent"), "normal-text")).toBe(true);
        expect(meetsContrast(t("warning-text"), t("warning-surface"), "normal-text")).toBe(true);
        expect(meetsContrast(t("warning-border"), t("warning-surface"), "ui")).toBe(true);
      });
    }

    it("keeps a tinted preset's own accent under Mono", () => {
      const colour = resolveEffectiveTokens(
        makeSettings({ lightPresetId: "harbor", mode: "light" }),
        false,
      );
      const mono = resolveEffectiveTokens(
        makeSettings({ lightPresetId: "harbor", mode: "light", style: "mono" }),
        false,
      );
      expect(mono.tokens["accent"]).toBe(colour.tokens["accent"]);
      expect(mono.tokens["warning-text"]).toBe(MONO_STYLE_TOKENS.light["warning-text"]);
    });

    it("lets a saved accent override win in both styles", () => {
      const overrides = [{ role: "accent", color: "#a37cf0" }];
      for (const style of ["default", "mono"]) {
        const { tokens } = resolveEffectiveTokens(
          makeSettings({ style, semanticOverrides: overrides }),
          true,
        );
        expect(tokens["accent"]).toBe("#a37cf0");
      }
    });
  });

  describe("presetContrast", () => {
    it("keeps popups in the workspace palette and labels readable across desktop backgrounds", () => {
      for (const { id, supportedModes } of THEME_PRESETS) {
        for (const mode of supportedModes) {
          for (const presetContrast of [0, 50, 100]) {
            const { tokens, surfaces } = resolveEffectiveTokens(
              makeSettings({ mode, [mode + "PresetId"]: id, presetContrast }),
              false,
            );
            const label = `${id} ${mode} ${presetContrast}`;
            const popup = mixHex(surfaces.base, "#ffffff", mode === "light" ? 0.75 : 0.04);
            expect(surfaces.popup, label).toBe(popup);
            const limit = mixHex(popup, mode === "light" ? "#000000" : "#ffffff", 0.04);
            expect(surfaces.popupLimit, label).toBe(limit);
            const control = mixHex(popup, tokens["text-strong"] ?? "", 0.04);
            for (const fill of [popup, limit, control]) {
              expect(
                meetsContrast(tokens["text-secondary"] ?? "", fill, "normal-text"),
                label,
              ).toBe(true);
            }
            const pressed = mixHex(popup, tokens["text-strong"] ?? "", 0.1);
            expect(meetsContrast(tokens["text-primary"] ?? "", pressed, "normal-text"), label).toBe(
              true,
            );
          }
        }
      }
    });

    it("honours an explicit floating colour in its own mode only", () => {
      const settings = makeSettings({
        semanticOverrides: [{ role: "floating", mode: "dark", color: "#312728" }],
      });
      expect(resolveEffectiveTokens(settings, true).surfaces.popup).toBe("#312728");
      expect(resolveEffectiveTokens(settings, false).surfaces.popup).toBe("#fefefe");
    });

    it("keeps enabled text readable on the painted workspace, card, composer, selected tab and popup at Soft", () => {
      // The popup column includes the brightest or darkest background
      // showing through the 96% desktop material.
      for (const [mode, id, base, card, composer, selected, popup] of [
        ["dark", "system", "#232322", "#2b2b2a", "#313130", "#383838", "#343433"],
        ["dark", "moss", "#202420", "#282c28", "#2e322e", "#313431", "#323532"],
        ["dark", "norway", "#1c232b", "#242b32", "#2a3138", "#2d343b", "#2e343b"],
        ["dark", "ink", "#020405", "#0b0d0e", "#121415", "#161819", "#161819"],
        ["light", "system", "#fcfcfb", "#f4f4f3", "#ffffff", "#e5e5e4", "#f4f4f4"],
        ["light", "octant", "#f2f1ed", "#ebeae6", "#fefefd", "#e0dfda", "#f2f2f1"],
      ] as const) {
        const settings = makeSettings({ mode, [mode + "PresetId"]: id, presetContrast: 0 });
        const { tokens, surfaces } = resolveEffectiveTokens(settings, false);
        expect(surfaces, id).toMatchObject({ base, card, composer, selected, popupLimit: popup });
        expect(meetsContrast(tokens["text-muted"] ?? "", base, "normal-text"), id).toBe(true);
        for (const surface of [card, composer, selected, popup]) {
          expect(meetsContrast(tokens["text-secondary"] ?? "", surface, "normal-text"), id).toBe(
            true,
          );
        }
      }
    });

    it("leaves built-in preset tokens unchanged at 50 and sharpens or softens cleanly across 0–100 while preserving WCAG floors", () => {
      for (const dark of [false, true]) {
        const baseline = resolveEffectiveTokens(makeSettings({ presetContrast: 50 }), dark).tokens;
        const untouched = resolveEffectiveTokens(makeSettings({}), dark).tokens;
        expect(baseline).toEqual(untouched);

        const sharp = resolveEffectiveTokens(makeSettings({ presetContrast: 100 }), dark).tokens;
        const soft = resolveEffectiveTokens(makeSettings({ presetContrast: 0 }), dark).tokens;
        expect(sharp["border"]).not.toBe(baseline["border"]);
        expect(soft["border"]).not.toBe(baseline["border"]);
        expect(sharp["control"]).not.toBe(baseline["control"]);
        expect(sharp["text-muted"]).not.toBe(baseline["text-muted"]);
        expect(
          meetsContrast(soft["text-secondary"] ?? "", soft["workspace"] ?? "", "normal-text"),
        ).toBe(true);
        expect(
          meetsContrast(soft["text-muted"] ?? "", soft["workspace"] ?? "", "normal-text"),
        ).toBe(true);
        expect(meetsContrast(soft["text-muted"] ?? "", soft["sidebar"] ?? "", "normal-text")).toBe(
          true,
        );
        expect(
          meetsContrast(soft["text-secondary"] ?? "", soft["sidebar"] ?? "", "normal-text"),
        ).toBe(true);
      }
    });

    it("ignores presetContrast when Increased contrast is enabled", () => {
      const baseline = resolveEffectiveTokens(makeSettings({ increasedContrast: true }), true);
      const tuned = resolveEffectiveTokens(
        makeSettings({ increasedContrast: true, presetContrast: 100 }),
        true,
      );
      expect(tuned.tokens).toEqual(baseline.tokens);
    });
  });
});
