/**
 * Gallery pictures as the host draws them: a document that wears a light look,
 * a chart with no look, a chart that wears a dark one, and a phone screen. Kept
 * as text because the renderer imports no host code.
 */
interface PreviewInks {
  readonly ground: string;
  readonly heading: string;
  readonly mark: string;
}

const LIGHT_LOOK: PreviewInks = { ground: "linen", heading: "black", mark: "dimgray" };
const NO_LOOK: PreviewInks = { ground: "whitesmoke", heading: "darkslategray", mark: "slategray" };
const DARK_LOOK: PreviewInks = { ground: "black", heading: "linen", mark: "coral" };

function preview(inks: PreviewInks, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200" role="img" font-family="system-ui, sans-serif"><rect width="320" height="200" fill="${inks.ground}"/>${body}</svg>`;
}

/** A drawing the host grew to fill the card, from the card's left margin. */
function grown(top: number, scale: number, body: string): string {
  return `<g transform="translate(${String(12 - 12 * scale)} ${String(top)}) scale(${String(scale)})">${body}</g>`;
}

function heading(inks: PreviewInks, y: number, text: string): string {
  return `<text x="12" y="${String(y)}" font-size="11" font-weight="600" fill="${inks.heading}">${text}</text>`;
}

/** A paragraph as the host draws one: two full lines and a short last one. */
function lines(inks: PreviewInks): string {
  return [197, 197, 122]
    .map(
      (width, index) =>
        `<rect x="12" y="${String(index * 7)}" width="${String(width)}" height="3" rx="1.5" fill="${inks.mark}" opacity="0.55"/>`,
    )
    .join("");
}

function columns(inks: PreviewInks): string {
  return [11, 19, 16, 24, 32, 40]
    .map(
      (height, index) =>
        `<rect x="${String(13 + index * 20.5)}" y="${String(44 - height)}" width="18" height="${String(height)}" rx="2" fill="${inks.mark}" opacity="0.75"/>`,
    )
    .join("");
}

export const ARTIFACT_PREVIEWS = {
  document: preview(
    LIGHT_LOOK,
    [
      grown(12, 1.5, heading(LIGHT_LOOK, 9, "Q3 report")),
      grown(38, 1.5, lines(LIGHT_LOOK)),
      grown(76, 1.5, heading(LIGHT_LOOK, 9, "What changed")),
      grown(102, 1.5, lines(LIGHT_LOOK)),
    ].join(""),
  ),
  chart: preview(
    NO_LOOK,
    heading(NO_LOOK, 21, "Signups by week") + grown(32, 2.4, columns(NO_LOOK)),
  ),
  dark: preview(
    DARK_LOOK,
    heading(DARK_LOOK, 21, "Minutes per build") + grown(32, 2.4, columns(DARK_LOOK)),
  ),
  phone: preview(
    NO_LOOK,
    grown(
      18,
      3.4,
      [
        `<rect x="45" y="0" width="22" height="48" rx="3" fill="none" stroke="${NO_LOOK.mark}" stroke-width="0.8"/>`,
        `<rect x="49" y="6" width="10" height="5" rx="1.5" fill="${NO_LOOK.mark}" opacity="0.35"/>`,
        `<rect x="49" y="14" width="14" height="3" rx="1.5" fill="${NO_LOOK.mark}" opacity="0.35"/>`,
        `<rect x="49" y="22" width="8" height="3" rx="1.5" fill="${NO_LOOK.mark}" opacity="0.35"/>`,
      ].join(""),
    ),
  ),
} as const;
