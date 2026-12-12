import { describe, expect, it } from "vitest";
import {
  providerGlyphColorForKind,
  providerHasUsageColor,
  providerUsageColorForKind,
} from "./provider-glyph-colors";

describe("provider usage colours", () => {
  it("keeps a hue for the usage of a provider whose logo is an ink mark", () => {
    expect(providerUsageColorForKind("codex")).toBe("var(--octant-glyph-codex, #10a37f)");
    expect(providerUsageColorForKind("openai-image")).toBe(
      "var(--octant-glyph-openai-image, #10a37f)",
    );
    expect(providerHasUsageColor("codex")).toBe(true);
  });

  it("draws usage in the logo's colour where the logo has one", () => {
    expect(providerUsageColorForKind("claude")).toBe(providerGlyphColorForKind("claude"));
    expect(providerHasUsageColor("gemini")).toBe(true);
  });

  it("falls back to the given ink for a provider with no hue", () => {
    expect(providerHasUsageColor("custom-endpoint")).toBe(false);
    expect(providerUsageColorForKind("custom-endpoint")).toBe(
      "var(--octant-glyph-custom-endpoint, var(--octant-text-secondary))",
    );
    expect(providerUsageColorForKind("custom-endpoint", "currentColor")).toBe(
      "var(--octant-glyph-custom-endpoint, currentColor)",
    );
  });
});
