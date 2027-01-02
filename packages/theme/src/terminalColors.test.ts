import { DEFAULT_THEME_SETTINGS, decodeThemeSemanticOverrideEntry } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { INCREASED_CONTRAST_TEXT } from "./editorColors";
import { resolveEffectiveTokens } from "./fallback";
import { contrastRatio } from "./color";
import { THEME_PRESETS } from "./presets";
import { dimTerminalInk, resolveTerminalColorProjection } from "./terminalColors";

describe("terminal color projection", () => {
  it("paints the terminal in the page's own ground and ink, with the mode's palette", () => {
    const dark = resolveTerminalColorProjection(
      resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "dark" }, false),
    );

    expect(dark.palette).toMatchObject({
      background: "#131417",
      foreground: "#d8d7d3",
      cursor: "#d8d7d3",
      cursorAccent: "#131417",
      selectionBackground: "#292a2f",
      red: "#d95778",
      green: "#93cb58",
      yellow: "#d9a441",
      blue: "#74b0f3",
      magenta: "#ab98f2",
      cyan: "#45c8bc",
      // Dark: black is the ground family, white the ink.
      black: "#0d0e11",
      white: "#d8d7d3",
      // No bright set is published, so the bright variants reuse the hues and
      // bright black is the muted ink.
      brightRed: "#d95778",
      brightBlack: "#8f8f95",
      brightWhite: "#d8d7d3",
    });
  });

  it("keeps ANSI black dark and white light when the resolved mode is light", () => {
    const light = resolveTerminalColorProjection(
      resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "light" }, false),
    );

    expect(light.palette).toMatchObject({
      background: "#fdfcf9",
      foreground: "#37352f",
      black: "#37352f",
      white: "#f1efe9",
    });
  });

  it("holds every cell to normal-text contrast, because palette roles are only checked as interface marks", () => {
    // A palette override is accepted at 3:1 against the sidebar; as terminal
    // output it is body text on the terminal's own ground.
    const resolved = resolveEffectiveTokens(
      {
        ...DEFAULT_THEME_SETTINGS,
        mode: "dark",
        semanticOverrides: [
          decodeThemeSemanticOverrideEntry({ role: "palette-red", color: "#b04060" }),
        ],
      },
      false,
    );
    const projection = resolveTerminalColorProjection(resolved);

    expect(projection.palette.red).toBe("#b04060");
    expect(projection.minimumContrastRatio).toBe(4.5);
  });

  it("draws the window's increased-contrast ink and raises the floor under increased contrast", () => {
    for (const mode of ["light", "dark"] as const) {
      const resolved = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode }, false);
      const ink = INCREASED_CONTRAST_TEXT[mode];
      const projection = resolveTerminalColorProjection(resolved, { increasedContrast: true });

      expect(projection.palette).toMatchObject({
        foreground: ink.foreground,
        cursor: ink.foreground,
        brightBlack: ink.mutedForeground,
        [mode === "dark" ? "white" : "black"]: ink.foreground,
      });
      expect(projection.minimumContrastRatio).toBe(7);
    }
  });

  it("gives the terminal's scrollbar thumb the roles the app's scrollbar takes, in both modes and under an override", () => {
    const light = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "light" }, false);
    const dark = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "dark" }, false);

    expect(resolveTerminalColorProjection(light)).toMatchObject({
      scrollbarThumb: light.painted["border-strong"],
      scrollbarThumbHover: light.painted["divider-strong"],
    });
    expect(resolveTerminalColorProjection(dark)).toMatchObject({
      scrollbarThumb: "#45464d",
      scrollbarThumbHover: "#8c8c92",
    });
    expect(
      resolveTerminalColorProjection(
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

  it("matches a tinted terminal gutter while retaining its ANSI colours", () => {
    const { palette } = resolveTerminalColorProjection({
      mode: "dark",
      tokens: { workspace: "#192129", "palette-green": "#85da91" },
    });
    expect(palette).toMatchObject({
      background: "#192129",
      cursorAccent: "#192129",
      green: "#85da91",
    });
  });

  it("falls back to the mode's default for a role a theme does not carry", () => {
    const projection = resolveTerminalColorProjection({ mode: "dark", tokens: {} });

    expect(projection.palette.background).toBe("#131417");
    expect(projection.palette.red).toBe("#d95778");
  });

  it.each(["workspace", "sidebar"])(
    "keeps dim text readable and quieter than normal text on the %s tone in every preset",
    (tone) => {
      for (const preset of THEME_PRESETS) {
        for (const mode of preset.supportedModes) {
          const resolved = resolveEffectiveTokens(
            { ...DEFAULT_THEME_SETTINGS, mode, [`${mode}PresetId`]: preset.id },
            false,
          );
          const { palette } = resolveTerminalColorProjection(resolved);
          const { foreground } = palette;
          const background = resolved.painted[tone] ?? palette.background;
          const dim = contrastRatio(dimTerminalInk(foreground, background), background);
          expect(dim, `${preset.id} ${mode}`).toBeGreaterThanOrEqual(4.5);
          expect(dim, `${preset.id} ${mode}`).toBeLessThan(
            contrastRatio(foreground, background) / 1.5,
          );
          for (const hue of [palette.red, palette.green, palette.yellow, palette.brightBlack]) {
            expect(
              contrastRatio(dimTerminalInk(hue, background), background),
              `${hue} in ${preset.id} ${mode}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    },
  );
});
