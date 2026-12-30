/**
 * Who holds back a move into a new worktree, by name, so the person knows
 * which thread to wait for. A host that names none gets the general words.
 */
export function checkoutInUseSentence(titles: ReadonlyArray<string> | undefined): string {
  const named = (titles ?? []).map((title) => `“${title}”`);
  const shown = named.length > 3 ? named.slice(0, 2) : named;
  const more = named.length - shown.length;
  const parts = more === 0 ? shown : [...shown, `${more} more threads`];
  const last = parts.at(-1);
  if (last === undefined) return "Another thread is working in this checkout right now.";
  if (parts.length === 1) return `${last} is working in this checkout right now.`;
  return `${parts.slice(0, -1).join(", ")} and ${last} are working in this checkout right now.`;
}
