/**
 * Names side by side in one list, each one its own: the second and later that
 * would read the same carry a count in the order they stand, as in "Table",
 * "Table (2)". A count that is already another's own name is passed over. The
 * count follows the place in the list, so it is for reading and never stored.
 */
export function numberSameNames(names: ReadonlyArray<string>): ReadonlyArray<string> {
  const own = new Set(names);
  const last = new Map<string, number>();
  return names.map((name) => {
    const before = last.get(name);
    if (before === undefined) {
      last.set(name, 1);
      return name;
    }
    let count = before + 1;
    while (own.has(`${name} (${String(count)})`)) count += 1;
    last.set(name, count);
    return `${name} (${String(count)})`;
  });
}
