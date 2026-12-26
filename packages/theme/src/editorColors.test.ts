import { DEFAULT_THEME_SETTINGS, decodeThemeSemanticOverrideEntry } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { INCREASED_CONTRAST_TEXT, resolveEditorColorProjection } from "./editorColors";
import { resolveEffectiveTokens } from "./fallback";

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
      background: "#ffffff",
      foreground: "#2a2d35",
      widgetBackground: "#ffffff",
    });
    expect(dark).toMatchObject({
      mode: "dark",
      background: "#141519",
      foreground: "#e3e5ea",
      widgetBackground: "#212228",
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
      background: "#141519",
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
      scrollbarThumb: "#44464f",
      scrollbarThumbHover: "#8b8e99",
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

  it("falls back to the mode's default for a role a theme does not carry", () => {
    const projection = resolveEditorColorProjection({ mode: "dark", tokens: {} });

    expect(projection.background).toBe("#141519");
    expect(projection.selection).toBe("#2a2b32");
  });
});
