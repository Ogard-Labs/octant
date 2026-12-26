import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { describe, expect, it } from "vitest";
import { approvalSurfacePalette } from "./approvalSurfacePalette";

describe("approvalSurfacePalette", () => {
  it("reports the roles an approval view draws, in the resolved mode", () => {
    const resolved = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "dark" }, false);
    expect(approvalSurfacePalette(resolved)).toEqual({
      mode: "dark",
      surface: "#212228",
      text: "#e3e5ea",
      muted: "#b9bcc5",
      border: "#2a2b32",
      control: "#26272e",
      controlHover: "#2f3038",
      accent: "#5666ee",
      accentForeground: "#ffffff",
    });
  });

  it("reports the theme's own colours in both modes", () => {
    for (const mode of ["dark", "light"] as const) {
      const resolved = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode }, false);
      const palette = approvalSurfacePalette(resolved);
      expect(palette?.surface).toBe(resolved.tokens.floating);
      expect(palette?.control).toBe(resolved.tokens.control);
      expect(palette?.border).toBe(resolved.tokens.border);
    }
  });

  it("reports nothing when the theme does not resolve every role it needs", () => {
    expect(
      approvalSurfacePalette({
        mode: "dark",
        tokens: { "text-primary": "#f0f0f0" },
      }),
    ).toBeUndefined();
  });
});
