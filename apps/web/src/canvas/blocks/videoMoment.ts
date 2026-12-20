/**
 * The clip's address opened at a moment, as a media fragment: the player
 * loads that frame as its first picture. A ticketed address keeps its query.
 */
export function videoAtMoment(url: string, seconds: number): string {
  const base = url.split("#")[0] ?? url;
  return `${base}#t=${String(Math.max(0, Math.round(seconds * 10) / 10))}`;
}
