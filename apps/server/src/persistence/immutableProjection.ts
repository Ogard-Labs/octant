// Only decoded JSON records enter here. Freezing the full tree makes a
// retained projection safe to share even when a nested field is a list.
const immutable = new WeakSet<object>();

export function immutableProjection<T extends object>(value: T): T {
  for (const entry of Object.values(value)) {
    if (entry !== null && typeof entry === "object") immutableProjection(entry);
  }
  immutable.add(value);
  return Object.freeze(value);
}

export function isImmutableProjection(value: object): boolean {
  return immutable.has(value);
}
