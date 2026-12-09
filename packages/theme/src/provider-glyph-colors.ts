/**
 * Brand-adjacent fallback colors for provider glyphs.
 *
 * These are owned by the theme package so components do not hardcode
 * per-provider colors. Callers can still override a kind with
 * `--octant-glyph-<kind>`.
 *
 * A provider whose own mark is black or white (an ink mark with no colour of
 * its own) is left out on purpose: it draws in the text ink, which is its
 * colour. OpenAI's is one: Codex and its image model had a green here, and the
 * mark drew green in the model picker beside its white original (maintainer
 * request, 2026-12-09). The renderer drops every colour under the Mono style,
 * where a logo is an ink mark like any other glyph.
 */

export const PROVIDER_GLYPH_COLOR_FALLBACKS: Readonly<Record<string, string>> = {
  claude: "#d9885a",
  "anthropic-compatible": "#d9885a",
  copilot: "#8957e5",
  gemini: "#5b8def",
  antigravity: "#4285f4",
  glm: "#3859ff",
  qwen: "#615ced",
  opencode: "#7fa7c9",
  kilo: "#8b7cf6",
  pi: "#4f8ef7",
  "oh-my-pi": "#e879b8",
  devin: "#2dbfa8",
  "mistral-vibe": "#f6862b",
  "kimi-code": "#5b6cff",
  "azure-foundry": "#2f88d8",
  "gemini-native-image": "#5b8def",
};

export function providerGlyphColorForKind(
  driverKind: string,
  fallback = "var(--octant-text-secondary)",
): string {
  const color = PROVIDER_GLYPH_COLOR_FALLBACKS[driverKind];
  return `var(--octant-glyph-${driverKind}, ${color ?? fallback})`;
}

/**
 * Hues for a provider's usage marks (a rail ring, a limit bar, a history
 * series) where its logo is an ink mark by its owner's design. Such a logo has
 * no glyph colour, so without this table its usage would draw in the same grey
 * as every other ink-mark provider and two accounts could not be told apart at
 * a glance.
 */
export const PROVIDER_USAGE_COLOR_FALLBACKS: Readonly<Record<string, string>> = {
  codex: "#10a37f",
  "openai-image": "#10a37f",
};

/** Whether a provider's usage marks have a hue of their own. */
export function providerHasUsageColor(driverKind: string): boolean {
  return (
    PROVIDER_USAGE_COLOR_FALLBACKS[driverKind] !== undefined ||
    PROVIDER_GLYPH_COLOR_FALLBACKS[driverKind] !== undefined
  );
}

export function providerUsageColorForKind(
  driverKind: string,
  fallback = "var(--octant-text-secondary)",
): string {
  const color =
    PROVIDER_USAGE_COLOR_FALLBACKS[driverKind] ?? PROVIDER_GLYPH_COLOR_FALLBACKS[driverKind];
  return `var(--octant-glyph-${driverKind}, ${color ?? fallback})`;
}
