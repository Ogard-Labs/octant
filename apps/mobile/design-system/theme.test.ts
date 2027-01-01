import { readFileSync } from "node:fs";
import { DEFAULT_THEME_SETTINGS, decodeThemeSettings } from "@octant/contracts/theme";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { describe, expect, it } from "vitest";
import { contrastRatio, hexToOklch } from "@octant/theme/color";
import { resolveEditorColorProjection } from "@octant/theme/editor-colors";
import { THEME_PRESETS } from "@octant/theme";
import { getDefaultToken } from "@octant/theme/tokens";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { canvasLookThemeSettings } from "./lookTheme";
import { resolveThemeScheme } from "./resolveThemeScheme";
import {
  colorsForScheme,
  CUSTOM_ACCENT_OPTIONS,
  CUSTOM_SURFACE_TONES,
  darkColors,
  hasActiveGroundPicture,
  lightColors,
  MOBILE_THEME_PRESETS,
  openRowColors,
  type ThemeColorOptions,
  type ThemeColors,
} from "./tokens";
import type { MobileCustomTheme, MobileThemePresetId } from "./themeTypes";

function mobileSurfaces(colors: ThemeColors): ReadonlyArray<string> {
  return [
    colors.canvas,
    colors.sidebar,
    colors.surfaceSolid,
    colors.surfaceElevatedSolid,
    colors.decision,
    colors.composer,
    colors.control,
    colors.selection,
  ];
}

/**
 * Whether the phone draws in the desktop's own ink. A touch screen has fills the
 * window does not, and an ink too faint for one of them is taken further from the
 * page in the same hue: a shade, and never another colour.
 */
function sameInk(phone: string, desktop: string, page: string): boolean {
  if (phone === desktop) return true;
  const [own, theirs] = [hexToOklch(phone), hexToOklch(desktop)];
  const turn = Math.abs(own.h - theirs.h) % 360;
  return (
    contrastRatio(phone, page) >= contrastRatio(desktop, page) &&
    Math.abs(own.l - theirs.l) < 0.05 &&
    Math.abs(own.c - theirs.c) < 0.02 &&
    (Math.min(own.c, theirs.c) < 0.02 || Math.min(turn, 360 - turn) < 2)
  );
}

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
    expect(colors.sidebar).toBe(expected.painted.sidebar);
    expect(colors.primary).toBe("#fac781");
    expect(colors.accent).toBe(colors.link);
    expect(colors.proceedFill).toBe(colors.textStrong);
    for (const surface of mobileSurfaces(colors)) {
      for (const ink of [
        colors.textPrimary,
        colors.textSecondary,
        colors.textTertiary,
        colors.accent,
      ]) {
        expect(contrastRatio(ink, surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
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

  it("uses deep obsidian dark and crisp paper light surfaces with distinct sidebar separation", () => {
    expect(lightColors.primary).toBe(getDefaultToken("accent", "light"));
    expect(darkColors.primary).toBe(getDefaultToken("accent", "dark"));
    expect(darkColors.canvas).toBe(getDefaultToken("workspace", "dark"));
    expect(darkColors.sidebar).toBe(getDefaultToken("sidebar", "dark"));
    expect(darkColors.sidebar).not.toBe(darkColors.canvas);
    expect(lightColors.canvas).toBe(getDefaultToken("workspace", "light"));
    expect(lightColors.sidebar).not.toBe(lightColors.canvas);
    expect(colorsForScheme("dark").canvas).toBe(darkColors.canvas);
    expect(colorsForScheme("light").canvas).toBe(lightColors.canvas);
    for (const scheme of ["light", "dark"] as const) {
      for (const style of ["colour", "mono"] as const) {
        const colors = colorsForScheme(scheme, style);
        expect(colors.send).toBe(colors.textStrong);
        expect(colors.proceedFill).toBe(colors.textStrong);
        // Octant's own accent is ink; colour is kept for what waits.
        expect(colors.accent).toBe(colors.link);
        expect(colors.accent).toBe(colors.textStrong);
        for (const ground of mobileSurfaces(colors)) {
          for (const ink of [
            colors.textStrong,
            colors.textPrimary,
            colors.textSecondary,
            colors.textTertiary,
            colors.link,
            colors.accent,
          ]) {
            expect(contrastRatio(ink, ground), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
    expect(darkColors.textStrong).toBe(getDefaultToken("text-strong", "dark"));
    expect(darkColors.textPrimary).toBe(getDefaultToken("text-primary", "dark"));
    expect(lightColors.textSecondary).toBe(getDefaultToken("text-secondary", "light"));
  });

  it("paints the desktop's own colours: its page, cards, sidebar, inks and states", () => {
    type Token = {
      readonly $value: { readonly hex: string };
      readonly $extensions: {
        readonly "com.octant": { readonly light?: { readonly hex: string } };
      };
    };
    // The values the desktop's own stylesheet paints, as it exports them.
    const exported: Readonly<Record<string, Readonly<Record<string, Token>>>> = JSON.parse(
      readFileSync(new URL("../../../packages/theme/tokens/tokens.json", import.meta.url), "utf8"),
    );
    const desktop = (group: string, name: string, scheme: "light" | "dark") => {
      const token = exported[group]?.[`octant-${name}`];
      if (token === undefined) throw new Error(`The desktop exports no ${group}.${name}.`);
      const light = token.$extensions["com.octant"].light?.hex;
      return scheme === "light" && light !== undefined ? light : token.$value.hex;
    };
    for (const scheme of ["light", "dark"] as const) {
      const colors = colorsForScheme(scheme);
      for (const [role, group, name] of [
        ["canvas", "color-surface", "workspace"],
        ["sidebar", "color-surface", "sidebar"],
        ["surfaceSolid", "color-surface", "card"],
        ["textStrong", "color-ink", "text-strong"],
        ["textPrimary", "color-ink", "text-primary"],
        ["textSecondary", "color-ink", "text-secondary"],
        ["danger", "color-status", "danger-text"],
        ["success", "color-status", "success-text"],
        ["warning", "color-status", "warning-text"],
      ] as const)
        expect(colors[role], `${scheme} ${role}`).toBe(desktop(group, name, scheme));
    }
    // The same holds for every palette both of them have, in either style.
    const otherColours: Array<string> = [];
    for (const { id, supportedModes } of THEME_PRESETS) {
      for (const scheme of supportedModes) {
        for (const style of ["default", "mono"] as const) {
          const settings = decodeThemeSettings({
            ...DEFAULT_THEME_SETTINGS,
            mode: scheme,
            style,
            lightPresetId: id,
            darkPresetId: id,
          });
          const resolved = resolveEffectiveTokens(settings, scheme === "dark");
          const { painted, surfaces } = resolved;
          const mono = style === "mono";
          const colors = colorsForScheme(scheme, mono ? "mono" : "colour", settings);
          const name = `${id} ${scheme} ${style}`;
          expect(
            {
              page: colors.canvas,
              card: colors.surfaceSolid,
              messageBox: colors.composer,
              asks: colors.decision,
              floats: colors.surfaceElevatedSolid,
              sidebar: colors.sidebar,
              strong: colors.textStrong,
              fill: colors.primary,
              onFill: colors.primaryForeground,
              line: colors.hairline,
              strongLine: colors.hairlineStrong,
            },
            name,
          ).toEqual({
            page: surfaces.base,
            card: surfaces.card,
            messageBox: surfaces.composer,
            asks: surfaces.composer,
            floats: surfaces.popup,
            sidebar: painted.sidebar,
            strong: painted["text-strong"],
            fill: painted.accent,
            onFill: painted["primary-foreground"],
            line: painted.border,
            strongLine: painted["border-strong"],
          });
          const code = resolveEditorColorProjection(resolved);
          for (const [role, ink] of Object.entries({
            textPrimary: painted["text-primary"],
            textSecondary: painted["text-secondary"],
            textTertiary: painted["text-muted"],
            danger: painted["danger-text"],
            success: painted["success-text"],
            warning: painted["warning-text"],
            // Mono has what is under way in the quiet ink, and what a link says in the strong one.
            progress: painted[mono ? "text-secondary" : "progress-text"],
            link: painted[mono ? "text-strong" : "accent-text"],
            paletteGreen: painted["palette-green"],
            paletteOrange: painted["palette-orange"],
            palettePurple: painted["palette-purple"],
            paletteTeal: painted["palette-teal"],
            paletteRed: painted["palette-red"],
            paletteYellow: painted["palette-yellow"],
            palettePink: painted["palette-pink"],
            codeKeyword: code.codeKeyword,
            codeString: code.codeString,
            codeName: code.codeName,
            codeValue: code.codeValue,
            codeComment: code.codeComment,
          } satisfies Partial<Record<keyof ThemeColors, string | undefined>>)) {
            const own = colors[role as keyof ThemeColors];
            if (ink === undefined || !sameInk(own, ink, surfaces.base))
              otherColours.push(`${name} ${role}: ${own}, and ${ink} on the desktop`);
          }
        }
      }
    }
    expect(otherColours).toEqual([]);
  });

  it("supports every local dual-mode theme preset in both schemes while clearing WCAG AA", () => {
    expect(MOBILE_THEME_PRESETS.length).toBe(29);
    const ids = MOBILE_THEME_PRESETS.map((preset) => String(preset.id));
    expect(ids).toEqual(expect.arrayContaining(["monolith", "carbon", "crimson", "cobalt"]));
    expect(ids).not.toContain("pride");
    expect(ids).not.toContain("norway");
    const inkDark = colorsForScheme("dark", "colour", undefined, { presetId: "ink" });
    expect(inkDark.sidebar).toBe("#000000");
    expect(inkDark.canvas).not.toBe(darkColors.canvas);
    const auroraDark = colorsForScheme("dark", "colour", undefined, { presetId: "aurora" });
    expect(auroraDark.canvas).not.toBe(darkColors.canvas);
    expect(auroraDark.accent).not.toBe(darkColors.accent);
    const carbonDark = colorsForScheme("dark", "colour", undefined, { presetId: "carbon" });
    const graphiteDark = colorsForScheme("dark", "colour", undefined, { presetId: "graphite" });
    const horizonDark = colorsForScheme("dark", "colour", undefined, { presetId: "horizon" });
    const monolithDark = colorsForScheme("dark", "colour", undefined, { presetId: "monolith" });
    expect(carbonDark.canvas).not.toBe(graphiteDark.canvas);
    expect(horizonDark.canvas).not.toBe(carbonDark.canvas);
    expect(monolithDark.sidebar).toBe("#000000");

    for (const preset of MOBILE_THEME_PRESETS) {
      const presetId = preset.id as MobileThemePresetId;
      for (const scheme of ["light", "dark"] as const) {
        for (const style of ["colour", "mono"] as const) {
          const resolved = colorsForScheme(scheme, style, undefined, { presetId });
          expect(resolved.sidebar).not.toBe(resolved.canvas);
          for (const surface of mobileSurfaces(resolved)) {
            for (const ink of [
              resolved.textStrong,
              resolved.textPrimary,
              resolved.textSecondary,
              resolved.textTertiary,
              resolved.accent,
            ]) {
              expect(
                contrastRatio(ink, surface),
                `${presetId}/${scheme}/${style}: ${ink} on ${surface}`,
              ).toBeGreaterThanOrEqual(4.5);
            }
          }
          expect(contrastRatio(resolved.accentForeground, resolved.accent)).toBeGreaterThanOrEqual(
            4.5,
          );
          expect(contrastRatio(resolved.switchThumbOn, resolved.primary)).toBeGreaterThanOrEqual(
            4.5,
          );
          expect(
            contrastRatio("#ffffff", resolved.primaryUnderWhite),
            `${presetId}/${scheme}/${style}: white on ${resolved.primaryUnderWhite}`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRatio(resolved.switchThumbOff, resolved.switchTrackOff),
          ).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(resolved.sendLabel, resolved.send)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("guarantees WCAG AA contrast across every Theme Studio surface, accent, and tint combination", () => {
    for (const tone of CUSTOM_SURFACE_TONES) {
      for (const accent of CUSTOM_ACCENT_OPTIONS) {
        for (const tintStrength of ["subtle", "balanced", "rich"] as const) {
          const customTheme: MobileCustomTheme = {
            id: `test-${tone.id}-${accent.id}-${tintStrength}`,
            name: `${tone.label} ${accent.label}`,
            surfaceTone: tone.id,
            accent: accent.id,
            tintStrength,
            surfaceStyle: "glass",
            picture: "pattern-mesh",
            effect: { kind: "none", cell: 4, levels: 4 },
          };
          for (const scheme of ["light", "dark"] as const) {
            const resolved = colorsForScheme(scheme, accent.mono ? "mono" : "colour", undefined, {
              customTheme,
            });
            for (const surface of mobileSurfaces(resolved)) {
              for (const ink of [
                resolved.textStrong,
                resolved.textPrimary,
                resolved.textSecondary,
                resolved.textTertiary,
                resolved.accent,
              ]) {
                expect(
                  contrastRatio(ink, surface),
                  `${tone.id}/${accent.id}/${tintStrength}/${scheme}: ${ink} on ${surface}`,
                ).toBeGreaterThanOrEqual(4.5);
              }
            }
            expect(
              contrastRatio(resolved.accentForeground, resolved.accent),
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
    expect(hasActiveGroundPicture({ picture: "pattern-mesh", increasedContrast: false })).toBe(
      true,
    );
    expect(hasActiveGroundPicture({ picture: "pattern-mesh", increasedContrast: true })).toBe(
      false,
    );
  });

  it("resolves solid opaque surface tokens in flat mode and under Increased Contrast", () => {
    for (const scheme of ["light", "dark"] as const) {
      const glass = colorsForScheme(scheme, "colour", undefined, { surfaceStyle: "glass" });
      expect(glass.surface).toContain("rgba(");
      expect(glass.surfaceElevated).toContain("rgba(");
      expect(glass.assistantBubble).toContain("rgba(");

      const flat = colorsForScheme(scheme, "colour", undefined, { surfaceStyle: "flat" });
      expect(flat.surface).toBe(flat.surfaceSolid);
      expect(flat.surfaceElevated).toBe(flat.composer);
      expect(flat.assistantBubble).toBe(flat.surfaceSolid);
      expect(flat.surface).not.toContain("rgba(");

      const hc = colorsForScheme(scheme, "colour", undefined, {
        surfaceStyle: "glass",
        increasedContrast: true,
      });
      expect(hc.surface).toBe(hc.surfaceSolid);
      expect(hc.surfaceElevated).toBe(hc.composer);
      expect(hc.assistantBubble).toBe(hc.surfaceSolid);
      expect(contrastRatio(hc.switchThumbOn, hc.primary)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("enforces high-contrast Mono inks, strong borders, and suppresses ground pictures under Increased Contrast", () => {
    expect(hasActiveGroundPicture({ picture: "soft-glow", increasedContrast: false })).toBe(true);
    expect(hasActiveGroundPicture({ picture: "soft-glow", increasedContrast: true })).toBe(false);
    expect(
      hasActiveGroundPicture({
        picture: "custom",
        customImageUri: "file:///a.jpg",
        increasedContrast: true,
      }),
    ).toBe(false);
    expect(hasActiveGroundPicture({ picture: "plain", increasedContrast: false })).toBe(false);

    for (const scheme of ["light", "dark"] as const) {
      const normal = colorsForScheme(scheme, "colour");
      const hc = colorsForScheme(scheme, "colour", undefined, { increasedContrast: true });
      expect(hc.accent).toBe(hc.textStrong);
      expect(hc.hairline).toBe(normal.hairlineStrong);
      expect(hc.glassStroke).toBe(hc.hairlineStrong);
      for (const surface of mobileSurfaces(hc)) {
        expect(contrastRatio(hc.textStrong, surface)).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(hc.textPrimary, surface)).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(hc.textTertiary, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps tertiary text at 4.5:1 on the page, sidebar, cards and controls, a step below secondary text", () => {
    for (const colors of [lightColors, darkColors]) {
      for (const fill of [
        colors.canvas,
        colors.sidebar,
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

  it("tells the open row from its list in every theme and keeps what it says readable there", () => {
    const themes: ReadonlyArray<ThemeColorOptions> = [
      { increasedContrast: true },
      ...MOBILE_THEME_PRESETS.flatMap((preset) =>
        [false, true].map((overPicture) => ({
          presetId: preset.id as MobileThemePresetId,
          overPicture,
        })),
      ),
      ...CUSTOM_SURFACE_TONES.flatMap((tone) =>
        CUSTOM_ACCENT_OPTIONS.map((accent) => ({
          customTheme: {
            id: "made",
            name: "Made",
            surfaceTone: tone.id,
            accent: accent.id,
            tintStrength: "rich" as const,
            surfaceStyle: "glass" as const,
            picture: "plain" as const,
            effect: { kind: "none" as const, cell: 4, levels: 4 },
          },
        })),
      ),
    ];
    for (const scheme of ["light", "dark"] as const) {
      for (const style of ["colour", "mono"] as const) {
        for (const options of themes) {
          const colors = colorsForScheme(scheme, style, undefined, options);
          const row = openRowColors(colors, scheme);
          const name = `${scheme} ${style} ${options.presetId ?? options.customTheme?.surfaceTone}`;
          expect(contrastRatio(row.selection, colors.sidebar), name).toBeGreaterThanOrEqual(1.17);
          for (const ink of [
            row.textStrong,
            row.textPrimary,
            row.textSecondary,
            row.textTertiary,
            row.accent,
            row.danger,
            row.success,
            row.warning,
            row.paletteBlue,
            row.forgeOpen,
            row.forgeClosed,
            row.forgeMerged,
            row.forgeMuted,
          ]) {
            expect(
              contrastRatio(ink, row.selection),
              `${name}: ${ink} on ${row.selection}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
    // The dark theme's own fill stood off its list already.
    expect(openRowColors(darkColors, "dark")).toEqual({
      ...darkColors,
      textTertiary: darkColors.textSecondary,
    });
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
        colors.sidebar,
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
      // Octant's own accent is ink already, so what waits is what turns neutral.
      expect(mono.warning).not.toBe(colour.warning);
      expect(mono.paletteBlue).toBe(mono.textSecondary);
      const preset = { presetId: "aurora" } as const;
      const tinted = colorsForScheme(scheme, "colour", undefined, preset);
      const neutral = colorsForScheme(scheme, "mono", undefined, preset);
      expect(neutral.link).not.toBe(tinted.link);
      expect(neutral.accent).not.toBe(tinted.accent);
      for (const fill of [
        mono.canvas,
        mono.sidebar,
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
