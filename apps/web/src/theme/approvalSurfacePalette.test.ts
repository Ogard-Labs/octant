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

  it("reports nothing when the theme does not resolve every role it needs", () => {
    expect(
      approvalSurfacePalette({
        mode: "dark",
        tokens: { "text-primary": "#f0f0f0" },
        droppedOverrides: [],
      }),
    ).toBeUndefined();
  });
});
