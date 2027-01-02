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
  if (Array.isArray(before) && Array.isArray(wanted) && Array.isArray(newest)) {
    return mergeLists(before, wanted, newest);
  }
  if (!isRecord(before) || !isRecord(wanted) || !isRecord(newest)) return wanted;
  // Another kind has other fields, so its parts do not fit together.
  if (before.kind !== wanted.kind || newest.kind !== wanted.kind) return wanted;
  if (isOneChoice(wanted)) return wanted;
  const merged: Record<string, unknown> = { ...newest };
  for (const key of new Set([...Object.keys(before), ...Object.keys(wanted)])) {
    const value = mergeValue(before[key], wanted[key], newest[key]);
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  for (const group of CHOSEN_TOGETHER) {
    if (group.every((key) => sameValue(before[key], wanted[key]))) continue;
    for (const key of group) {
      if (wanted[key] === undefined) delete merged[key];
      else merged[key] = wanted[key];
    }
  }
  return merged;
}

/** Fields one control sets together, so a change to either takes both. */
const CHOSEN_TOGETHER = [
  ["transcriptionEngine", "transcription"],
  ["language", "languages"],
] as const;

/**
 * Whether a record's fields make one choice: a model on its account, a program
 * with its arguments, or the lines of a row, where each fact stands once. Parts
 * of two such choices make a third nobody made.
 */
function isOneChoice(value: Readonly<Record<string, unknown>>): boolean {
  return "providerInstanceId" in value || "executable" in value || "middle" in value;
}

/**
 * Names and entries with an `id` merge one by one. Any other list is one
 * setting, except that taking entries out takes the same ones out of what is
 * saved now.
 */
function mergeLists(
  before: ReadonlyArray<unknown>,
  wanted: ReadonlyArray<unknown>,
  newest: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> {
  const from = byKey(before);
  const chosen = byKey(wanted);
  const onto = byKey(newest);
  if (from === undefined || chosen === undefined || onto === undefined) {
    const holds = (list: ReadonlyArray<unknown>, entry: unknown) =>
      list.some((other) => sameValue(other, entry));
    const onlyRemoves =
      wanted.length < before.length && wanted.every((entry) => holds(before, entry));
    return onlyRemoves
      ? newest.filter((entry) => !holds(before, entry) || holds(wanted, entry))
      : wanted;
  }
  // The person's order, without what the other window took out and with what it added.
  return [
    ...[...chosen].flatMap(([key, entry]) => {
      if (!from.has(key)) return [entry];
      if (!onto.has(key)) return [];
      return [sameValue(from.get(key), entry) ? onto.get(key) : entry];
    }),
    ...[...onto].flatMap(([key, entry]) => (from.has(key) || chosen.has(key) ? [] : [entry])),
  ];
}

/** A list's entries by name or `id`; undefined when one has neither or two share one. */
function byKey(list: ReadonlyArray<unknown>): ReadonlyMap<string, unknown> | undefined {
  const entries = new Map<string, unknown>();
  for (const entry of list) {
    const key = isRecord(entry) ? entry.id : entry;
    if (typeof key !== "string" || entries.has(key)) return undefined;
    entries.set(key, entry);
  }
  return entries;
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

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
