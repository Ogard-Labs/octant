import { STATUS_GLYPHS, STATUS_TONES } from "@octant/theme/status-presentation";
import { describe, expect, it } from "vitest";
import { darkColors, lightColors } from "../../design-system/tokens";
import { pullRequestStateInk, STATUS_GLYPH_ICONS, statusInk } from "./statusPresentation";
import { SYSTEM_SYMBOLS } from "./symbols";

describe("a state's ink on the phone", () => {
  it("draws each tone in the ink the desktop gives it, and amber only for a wait on the person", () => {
    for (const colors of [lightColors, darkColors]) {
      expect(statusInk("held", colors)).toBe(colors.warning);
      expect(statusInk("progress", colors)).toBe(colors.paletteBlue);
      expect(statusInk("positive", colors)).toBe(colors.success);
      expect(statusInk("negative", colors)).toBe(colors.danger);
      expect(statusInk("neutral", colors)).toBe(colors.textTertiary);
      for (const tone of STATUS_TONES)
        if (tone !== "held") expect(statusInk(tone, colors)).not.toBe(colors.warning);
    }
  });

  it("colours a pull request by its state in the host's colours, never in amber", () => {
    for (const colors of [lightColors, darkColors]) {
      expect(pullRequestStateInk("open", colors)).toBe(colors.success);
      expect(pullRequestStateInk("draft", colors)).toBe(colors.textTertiary);
      expect(pullRequestStateInk("merged", colors)).toBe(colors.merged);
      expect(pullRequestStateInk("closed", colors)).toBe(colors.danger);
    }
  });
});

describe("a state's glyph on the phone", () => {
  it("draws every still status glyph as a system symbol on iOS, or as a fallback chosen in the symbol table", () => {
    for (const glyph of STATUS_GLYPHS) {
      // The spinner is the system's own activity indicator, not an icon.
      if (glyph === "spinner") continue;
      expect(Object.hasOwn(SYSTEM_SYMBOLS, STATUS_GLYPH_ICONS[glyph])).toBe(true);
    }
  });
});
