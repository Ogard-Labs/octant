/** A count as a badge shows it, or nothing when there is nothing to count. */
export function badgeText(count: number | undefined): string | undefined {
  if (count === undefined || count <= 0) return undefined;
  return count > 99 ? "99+" : String(count);
}
