const KEY = "octant.mobile.prs.savedViews.v1";

/** Phone-only saved pull-request views (web/test stand-in). */
export function loadSavedPullRequestViewsText(): string | null {
  try {
    return globalThis.localStorage?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveSavedPullRequestViewsText(text: string): void {
  try {
    globalThis.localStorage?.setItem(KEY, text);
  } catch {
    // Saved views start over next time when local storage is unavailable.
  }
}
