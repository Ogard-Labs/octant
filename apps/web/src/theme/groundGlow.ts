import { cssColorToHex } from "./cssColorHex";

/** How far apart a colour's channels stand before it is more than a tinted grey. */
const COLOURED = 32;

/**
 * The one light a drawn ground carries, as a hex colour: the theme's accent,
 * and where that is ink the warm colour of what waits, which a ground in greys
 * alone would miss. Mono makes both grey, and its ground stays grey.
 */
export function groundGlow(style: CSSStyleDeclaration): string | undefined {
  const read = (role: string) => cssColorToHex(style.getPropertyValue(role).trim()) ?? undefined;
  const accent = read("--octant-accent");
  if (accent !== undefined && spread(accent) >= COLOURED) return accent;
  return read("--octant-warning-text") ?? accent;
}

function spread(hex: string): number {
  const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...channels) - Math.min(...channels);
}
