/** The browser's languages in the person's order (web/test stand-in). */
export function phoneLanguages(): ReadonlyArray<string> {
  return globalThis.navigator?.languages ?? [];
}
