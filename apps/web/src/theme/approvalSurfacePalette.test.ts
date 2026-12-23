import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { resolveEffectiveTokens } from "@octant/theme/fallback";
import { describe, expect, it } from "vitest";
import { approvalSurfacePalette } from "./approvalSurfacePalette";

describe("approvalSurfacePalette", () => {
  it("reports the roles an approval view draws, in the resolved mode", () => {
    const resolved = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode: "dark" }, false);
    expect(approvalSurfacePalette(resolved)).toEqual({
      mode: "dark",
      surface: "#1b1b1e",
      text: "#e2e2e6",
      muted: "#a6a6ae",
      border: "#28282d",
      control: "#222226",
      controlHover: "#2b2b30",
      accent: "#1f6feb",
      accentForeground: "#ffffff",
    });
  });

  it("reports the theme's own colours, which the step the page is painted at does not move", () => {
    for (const mode of ["dark", "light"] as const) {
      const resolved = resolveEffectiveTokens({ ...DEFAULT_THEME_SETTINGS, mode }, false);
      const palette = approvalSurfacePalette(resolved);
      expect(palette?.surface).toBe(resolved.tokens.floating);
      expect(palette?.control).toBe(resolved.tokens.control);
      expect(palette?.border).toBe(resolved.tokens.border);
      expect(palette?.control).not.toBe(resolved.painted.control);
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
