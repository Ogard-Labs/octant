import { DEFAULT_THEME_SETTINGS, decodeThemeSemanticOverrideEntry } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./color";
import { mixHex } from "./contrast";
import {
  CHANGED_LINE_FILL,
  INCREASED_CONTRAST_TEXT,
  resolveEditorColorProjection,
} from "./editorColors";
import { resolveEffectiveTokens } from "./fallback";
import { THEME_PRESETS } from "./presets";

describe("editor color projection", () => {
  it("paints the editor on the page itself, with the window's ink and floats", () => {
    const light = resolveEditorColorProjection(
      resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "light" }, false),
    );
    const dark = resolveEditorColorProjection(
      resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "dark" }, false),
    );

    expect(light).toMatchObject({
      mode: "light",
      background: "#fdfcf9",
      foreground: "#37352f",
      widgetBackground: "#ffffff",
    });
    expect(dark).toMatchObject({
      mode: "dark",
      background: "#131417",
      foreground: "#d8d7d3",
      widgetBackground: "#1e1f24",
    });
  });

  it("carries a person's accepted override into the editor", () => {
    const projection = resolveEditorColorProjection(
      resolveEffectiveTokens(
        {
          ...DEFAULT_THEME_SETTINGS,
          mode: "light",
          semanticOverrides: [
            decodeThemeSemanticOverrideEntry({ role: "workspace", color: "#fff8ee" }),
          ],
        },
        false,
      ),
    );

    expect(projection.background).toBe("#fff8ee");
  });

  it("draws the increased-contrast ink in place of the theme's text under increased contrast", () => {
    const resolved = resolveEffectiveTokens(
      {
        ...DEFAULT_THEME_SETTINGS,
        mode: "dark",
        semanticOverrides: [
          decodeThemeSemanticOverrideEntry({ role: "text-primary", color: "#dddddd" }),
        ],
      },
      false,
    );

    expect(resolveEditorColorProjection(resolved).foreground).toBe("#dddddd");
    expect(resolveEditorColorProjection(resolved, { increasedContrast: true })).toMatchObject({
      background: "#131417",
      ...INCREASED_CONTRAST_TEXT.dark,
    });
  });

  it("gives the editor's scrollbar thumb the roles the app's scrollbar takes, in both modes and under an override", () => {
    const light = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "light" }, false);
    const dark = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "dark" }, false);

    expect(resolveEditorColorProjection(light)).toMatchObject({
      scrollbarThumb: light.painted["border-strong"],
      scrollbarThumbHover: light.painted["divider-strong"],
    });
    expect(resolveEditorColorProjection(dark)).toMatchObject({
      scrollbarThumb: "#45464d",
      scrollbarThumbHover: "#8c8c92",
    });
    expect(
      resolveEditorColorProjection(
        resolveEffectiveTokens(
          {
            ...DEFAULT_THEME_SETTINGS,
            mode: "dark",
            semanticOverrides: [
              decodeThemeSemanticOverrideEntry({ role: "border-strong", color: "#6a6a6a" }),
            ],
          },
          false,
        ),
      ).scrollbarThumb,
    ).toBe("#6a6a6a");
  });

  it("keeps code readable on the page, on a tool's tone and on its glass, on the caret's line and on a changed one, in every theme", () => {
    // A side panel over the deep sea, by day and by night.
    const beside = { light: "#c2d6d6", dark: "#102a3a" };
    const quietest = THEME_PRESETS.flatMap((preset) =>
      (["light", "dark"] as const).flatMap((mode) =>
        [false, true].flatMap((increasedContrast) => {
          const resolved = resolveEffectiveTokens(
            {
              ...DEFAULT_THEME_SETTINGS,
              mode,
              lightPresetId: preset.id,
              darkPresetId: preset.id,
            },
            false,
          );
          const colors = resolveEditorColorProjection(resolved, {
            increasedContrast,
            beside: beside[mode],
          });
          const grounds = Object.fromEntries(
            [
              ["page", colors.background] as const,
              ["tool", resolved.painted["sidebar"] ?? colors.background] as const,
              ["glass", beside[mode]] as const,
            ].flatMap(([name, ground]) => [
              [name, ground],
              // The caret's line is the control's colour at half strength.
              [`${name}, caret`, mixHex(ground, colors.lineHighlight.slice(0, 7), 0.5)],
              [`${name}, added`, mixHex(ground, colors.inserted, CHANGED_LINE_FILL)],
              [`${name}, removed`, mixHex(ground, colors.removed, CHANGED_LINE_FILL)],
            ]),
          );
          return (
            ["codeKeyword", "codeString", "codeName", "codeValue", "codeComment"] as const
          ).flatMap((role) =>
            Object.entries(grounds).map(([ground, colour]) => ({
              where: `${preset.id} ${mode} ${role} on ${ground}`,
              ratio: contrastRatio(colors[role], colour),
            })),
          );
        }),
      ),
    ).filter(({ ratio }) => ratio < 4.5);
    expect(quietest).toEqual([]);
  });

  it("keeps the quiet inks and a change's two inks readable on the page and on a tool's tone, in every theme", () => {
    const quietest = THEME_PRESETS.flatMap((preset) =>
      preset.supportedModes.flatMap((mode) => {
        const { painted } = resolveEffectiveTokens(
          { ...DEFAULT_THEME_SETTINGS, mode, [`${mode}PresetId`]: preset.id },
          false,
        );
        return ["workspace", "sidebar"].flatMap((ground) =>
          ["text-muted", "text-secondary", "addition-text", "deletion-text"].map((ink) => ({
            where: `${preset.id} ${mode} ${ink} on ${ground}`,
            ratio: contrastRatio(painted[ink] ?? "", painted[ground] ?? ""),
          })),
        );
      }),
    ).filter(({ ratio }) => ratio < 4.5);
    expect(quietest).toEqual([]);
  });

  it("tells code's four hues apart, and strengthens them under increased contrast", () => {
    for (const mode of ["light", "dark"] as const) {
      const resolved = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode }, false);
      const colors = resolveEditorColorProjection(resolved);
      const strong = resolveEditorColorProjection(resolved, { increasedContrast: true });
      const hues = ["codeKeyword", "codeString", "codeName", "codeValue"] as const;
      expect(new Set([...hues.map((hue) => colors[hue]), colors.foreground]).size).toBe(5);
      for (const hue of hues) {
        expect(contrastRatio(strong[hue], strong.background), hue).toBeGreaterThan(
          contrastRatio(colors[hue], colors.background),
        );
      }
    }
  });

  it("falls back to the mode's default for a role a theme does not carry", () => {
    const projection = resolveEditorColorProjection({ mode: "dark", tokens: {} });

    expect(projection.background).toBe("#131417");
    expect(projection.selection).toBe("#292a2f");
  });
});
