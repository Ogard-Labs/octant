const STORAGE_KEY = "octant.browser.recent-pages.v1";
/** Enough to find the page from yesterday without the list becoming history. */
const MAX_RECENT_PAGES = 8;

export interface RecentBrowserPage {
  readonly url: string;
  readonly openedAt: string;
  readonly title?: string;
}

/**
 * The renderer's local storage, or undefined where it is refused. Merely
 * reading `localStorage` throws when a client blocks site data, and a default
 * argument is evaluated before the function body's guard could catch it.
 */
function rendererStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The pages the Browser tool showed, newest first, kept in the renderer's
 * local storage so a new Browser can offer them. The renderer's windows share
 * that storage, so the list is the person's on this computer, like a
 * browser's history, rather than one window's. Best-effort by design: losing
 * the list only empties the start page's Recent section, so no failure here
 * may block opening a page.
 */
export function readRecentBrowserPages(
  storage: Pick<Storage, "getItem"> | undefined = rendererStorage(),
): ReadonlyArray<RecentBrowserPage> {
  if (storage === undefined) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const pages: RecentBrowserPage[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "object" || entry === null) continue;
      const candidate = entry as { url?: unknown; openedAt?: unknown; title?: unknown };
      if (typeof candidate.url !== "string" || typeof candidate.openedAt !== "string") continue;
      const cleanTitle =
        typeof candidate.title === "string" && candidate.title.trim() !== ""
          ? candidate.title.trim()
          : undefined;
      pages.push({
        url: candidate.url,
        openedAt: candidate.openedAt,
        ...(cleanTitle === undefined ? {} : { title: cleanTitle }),
      });
    }
    return pages;
  } catch {
    return [];
  }
}

/** Puts a shown address first; the same address shown again moves up rather than repeating. */
export function recordRecentBrowserPage(
  url: string,
  storage: Storage | undefined = rendererStorage(),
  now: Date = new Date(),
  title?: string,
): ReadonlyArray<RecentBrowserPage> {
  const previous = readRecentBrowserPages(storage);
  const prior = previous.find((entry) => entry.url === url);
  const existing = previous.filter((entry) => entry.url !== url);
  const cleanTitle = title !== undefined && title.trim() !== "" ? title.trim() : prior?.title;
  const entry: RecentBrowserPage = {
    url,
    openedAt: now.toISOString(),
    ...(cleanTitle === undefined ? {} : { title: cleanTitle }),
  };
  const next = [entry, ...existing].slice(0, MAX_RECENT_PAGES);
  if (storage === undefined) return next;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Persistence is a convenience; the page that got us here still opened.
  }
  return next;
}
