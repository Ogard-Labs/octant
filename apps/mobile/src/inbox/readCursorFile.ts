const key = (source: "reads" | "recap") =>
  source === "recap" ? "octant.mobile.threads.recap.v1" : "octant.mobile.threads.readCursors.v1";

/** The browser stand-in's copy; a browser that keeps nothing starts over. */
export function loadReadCursors(source: "reads" | "recap" = "reads"): string | null {
  try {
    return globalThis.localStorage?.getItem(key(source)) ?? null;
  } catch {
    return null;
  }
}

export function keepReadCursors(text: string, source: "reads" | "recap" = "reads"): void {
  try {
    globalThis.localStorage?.setItem(key(source), text);
  } catch {
    // The count starts over next time.
  }
}
