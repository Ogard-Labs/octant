/**
 * Projects narrowed by what the person typed, best first: a name that starts
 * with it, a name with a word that starts with it, a name that holds it, then a
 * folder that holds it. Equal matches keep the order they came in, and an empty
 * search keeps all of them.
 */
export function searchProjects<Item>(
  items: ReadonlyArray<Item>,
  query: string,
  read: (item: Item) => { readonly name: string; readonly folder: string },
): ReadonlyArray<Item> {
  const typed = query.trim().toLowerCase();
  if (typed === "") return items;
  const rank = (item: Item): number => {
    const { name, folder } = read(item);
    const lower = name.toLowerCase();
    if (lower.startsWith(typed)) return 0;
    if (startsWord(lower, typed)) return 1;
    if (lower.includes(typed)) return 2;
    return folder.toLowerCase().includes(typed) ? 3 : 4;
  };
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .filter((match) => match.rank < 4)
    .sort((left, right) => left.rank - right.rank)
    .map((match) => match.item);
}

function startsWord(name: string, typed: string): boolean {
  for (let at = name.indexOf(typed); at >= 0; at = name.indexOf(typed, at + 1)) {
    if (at > 0 && !/[\p{L}\p{N}]/u.test(name[at - 1] ?? "")) return true;
  }
  return false;
}
