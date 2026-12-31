/** The colours the host draws an artifact's picture in. */
export interface ArtifactThumbnailPalette {
  readonly background: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
}

/**
 * A palette that reads on either theme.
 *
 * A preview is drawn once on the host and shown on whatever theme the viewer
 * has, so it cannot pick colours from one. These are chosen to sit legibly on
 * both a light and a dark card, which is why the background is drawn rather
 * than left transparent. The window knows an artifact that wears no look by
 * these four, and draws it in the window's own inks instead.
 */
export const DEFAULT_ARTIFACT_PALETTE: ArtifactThumbnailPalette = {
  background: "#f4f4f5",
  ink: "#3f3f46",
  muted: "#a1a1aa",
  accent: "#6b7280",
};
