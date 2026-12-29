/** When a public link ends, as its receipt and the list of links say it. */
export function publicLinkEnds(expiresAt: string | null): string {
  if (expiresAt === null) return "Never expires";
  const at = new Date(expiresAt);
  return `Expires ${Number.isFinite(at.getTime()) ? at.toLocaleString() : expiresAt}`;
}
