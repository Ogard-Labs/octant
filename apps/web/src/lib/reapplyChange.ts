/** How often a save that met another window's save is tried before it is given up. */
export const SAVE_ATTEMPTS = 4;

/**
 * Puts a change onto settings that were saved elsewhere since the change was
 * made. Settings are saved as whole records, so sending the old record again
 * would undo what the other window saved, and dropping it would lose what the
 * person just chose. Only what differs between `before` and `wanted` is taken
 * from `wanted`; everything else is what `newest` holds. The answer carries
 * the fields `wanted` names.
 */
export function reapplyChange<Wanted extends object>(
  before: object,
  wanted: Wanted,
  newest: object,
): Wanted {
  const from = before as Readonly<Record<string, unknown>>;
  const onto = newest as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    Object.entries(wanted).flatMap(([key, value]) => {
      const merged = mergeValue(from[key], value, onto[key]);
      // A field the person cleared is named, so it is not left as it was saved.
      return merged === undefined && value !== undefined ? [] : [[key, merged]];
    }),
  ) as Wanted;
}

function mergeValue(before: unknown, wanted: unknown, newest: unknown): unknown {
  if (sameValue(before, wanted)) return newest;
  if (isNameList(before) && isNameList(wanted) && isNameList(newest)) {
    return mergeNames(before, wanted, newest);
  }
  if (!isRecord(before) || !isRecord(wanted) || !isRecord(newest)) return wanted;
  // Another kind has other fields, so its parts do not fit together.
  if (before.kind !== wanted.kind || newest.kind !== wanted.kind) return wanted;
  const merged: Record<string, unknown> = { ...newest };
  for (const key of new Set([...Object.keys(before), ...Object.keys(wanted)])) {
    const value = mergeValue(before[key], wanted[key], newest[key]);
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

/** Keeps the person's order, without a name the other window took out and with one it added. */
function mergeNames(
  before: ReadonlyArray<string>,
  wanted: ReadonlyArray<string>,
  newest: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return [
    ...wanted.filter((name) => newest.includes(name) || !before.includes(name)),
    ...newest.filter((name) => !before.includes(name) && !wanted.includes(name)),
  ];
}

export function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, at) => sameValue(item, right[at]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) =>
    sameValue(left[key], right[key]),
  );
}

function isNameList(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
