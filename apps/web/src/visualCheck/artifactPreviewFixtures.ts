import {
  DEFAULT_ARTIFACT_PALETTE,
  type ArtifactThumbnailPalette,
} from "@octant/domain/artifact-picture-palette";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";

/**
 * Gallery pictures as the host draws them: a document that wears a light look,
 * a chart with no look, a chart that wears a dark one, and a phone screen. Kept
 * as text because the renderer imports no host code, in the host's own colours,
 * so the window redraws the ones with no look in its own inks as it does there.
 */
function look(id: string, scheme: "light" | "dark"): ArtifactThumbnailPalette {
  const brand = canvasLookDesignSystem(id, scheme)?.brand ?? {};
  return {
    background: brand["color-background"] ?? DEFAULT_ARTIFACT_PALETTE.background,
    ink: brand["color-text"] ?? DEFAULT_ARTIFACT_PALETTE.ink,
    muted: brand["color-muted"] ?? DEFAULT_ARTIFACT_PALETTE.muted,
    accent: brand["color-primary"] ?? DEFAULT_ARTIFACT_PALETTE.accent,
  };
}

const LIGHT_LOOK = look("editorial", "light");
const NO_LOOK = DEFAULT_ARTIFACT_PALETTE;
const DARK_LOOK = look("technical", "dark");

function preview(inks: ArtifactThumbnailPalette, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200" role="img" font-family="system-ui, sans-serif"><rect width="320" height="200" fill="${inks.background}"/>${body}</svg>`;
}

/** A drawing at the size the card gives it, from the card's margin. */
function grown(top: number, scale: number, body: string): string {
  return `<g transform="translate(${String(Math.round(18 - 12 * scale))} ${String(top)}) scale(${String(scale)})">${body}</g>`;
}

function heading(inks: ArtifactThumbnailPalette, top: number, text: string): string {
  return grown(
    top,
    1.25,
    `<text x="12" y="9" font-size="11" font-weight="600" fill="${inks.ink}">${text}</text>`,
  );
}

/** A paragraph as the host draws one: two full lines and a short last one. */
function lines(inks: ArtifactThumbnailPalette, top: number): string {
  const rows = [227, 227, 141].map(
    (width, index) =>
      `<rect x="12" y="${String(index * 7)}" width="${String(width)}" height="3" rx="1.5" fill="${inks.muted}" opacity="0.55"/>`,
  );
  return grown(top, 1.25, rows.join(""));
}

function columns(inks: ArtifactThumbnailPalette, top: number): string {
  const bars = [11, 19, 16, 24, 32, 40].map(
    (height, index) =>
      `<rect x="${String(Math.round(15.5 + index * 19.7))}" y="${String(44 - height)}" width="13" height="${String(height)}" rx="2" fill="${inks.accent}" opacity="0.75"/>`,
  );
  return grown(top, 2.4, bars.join(""));
}

export const ARTIFACT_PREVIEWS = {
  document: preview(
    LIGHT_LOOK,
    [
      heading(LIGHT_LOOK, 18, "Q3 report"),
      lines(LIGHT_LOOK, 41),
      heading(LIGHT_LOOK, 74, "What changed"),
      lines(LIGHT_LOOK, 97),
    ].join(""),
  ),
  chart: preview(NO_LOOK, heading(NO_LOOK, 36, "Signups by week") + columns(NO_LOOK, 59)),
  dark: preview(DARK_LOOK, heading(DARK_LOOK, 36, "Minutes per build") + columns(DARK_LOOK, 59)),
  phone: preview(
    NO_LOOK,
    grown(
      18,
      3.4,
      [
        `<rect x="43" y="0" width="22" height="48" rx="3" fill="none" stroke="${NO_LOOK.accent}" stroke-width="0.24"/>`,
        `<rect x="47" y="5" width="14" height="4" rx="1.5" fill="${NO_LOOK.ink}" opacity="0.8"/>`,
        ...[14, 10, 14].map(
          (width, index) =>
            `<rect x="47" y="${String(14 + index * 6)}" width="${String(width)}" height="2.5" rx="1.5" fill="${NO_LOOK.muted}" opacity="0.5"/>`,
        ),
      ].join(""),
    ),
  ),
} as const;
