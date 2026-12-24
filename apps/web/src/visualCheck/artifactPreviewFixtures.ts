/**
 * Gallery pictures as the host draws them: a document that wears a light look,
 * a chart with no look, and a chart that wears a dark one. Kept as text
 * because the renderer imports no host code.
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

function words(inks: PreviewInks, y: number, size: number, text: string): string {
  return `<text x="12" y="${String(y)}" font-size="${String(size)}" font-weight="600" fill="${inks.heading}">${text}</text>`;
}

/** A paragraph as the host draws one: two full lines and a short last one. */
function lines(inks: PreviewInks, top: number): string {
  return [296, 296, 184]
    .map(
      (width, index) =>
        `<rect x="12" y="${String(top + index * 7)}" width="${String(width)}" height="3" rx="1.5" fill="${inks.mark}" opacity="0.55"/>`,
    )
    .join("");
}

function columns(inks: PreviewInks): string {
  return [11, 19, 16, 24, 32, 40]
    .map(
      (height, index) =>
        `<rect x="${String(13 + index * 49)}" y="${String(102 - height)}" width="46" height="${String(height)}" rx="2" fill="${inks.mark}" opacity="0.75"/>`,
    )
    .join("");
}

export const ARTIFACT_PREVIEWS = {
  document: preview(
    LIGHT_LOOK,
    [
      words(LIGHT_LOOK, 23, 13, "Q3 report"),
      words(LIGHT_LOOK, 47, 11, "Q3 report"),
      lines(LIGHT_LOOK, 58),
      words(LIGHT_LOOK, 105, 11, "What changed"),
      lines(LIGHT_LOOK, 116),
    ].join(""),
  ),
  chart: preview(
    NO_LOOK,
    words(NO_LOOK, 23, 13, "Launch plan") +
      words(NO_LOOK, 47, 11, "Launch plan") +
      columns(NO_LOOK),
  ),
  dark: preview(
    DARK_LOOK,
    words(DARK_LOOK, 23, 13, "Build times") +
      words(DARK_LOOK, 47, 11, "Launch plan") +
      columns(DARK_LOOK),
  ),
} as const;
