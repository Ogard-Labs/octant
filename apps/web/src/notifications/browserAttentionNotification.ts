import type { ThreadAnnouncement } from "./threadAttention";

/**
 * The banner titles, in the same fixed words as the desktop app's banners
 * (`apps/desktop/src/attentionNotifications.ts`), which this package cannot
 * import. A banner can show on a locked screen, so it carries only these
 * words, the thread title and, for a limit, the reset: never a provider's
 * error text.
 */
export const ATTENTION_BANNER_TITLES: Readonly<Record<ThreadAnnouncement["reason"], string>> = {
  "approval-required": "Approval needed",
  "question-asked": "Question for you",
  "follow-up-due": "Follow-up due",
  "turn-finished": "Turn finished",
  "turn-failed": "Turn failed",
  "usage-limited": "Usage limit reached",
};

/** Only the interactions that block the agent carry the system sound by default, as on the desktop. */
const AUDIBLE_BY_DEFAULT: ReadonlySet<ThreadAnnouncement["reason"]> = new Set([
  "approval-required",
  "question-asked",
]);

const BODY_LIMIT = 240;

function clamp(value: string, limit: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= limit) return collapsed;
  return `${collapsed.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

export function attentionBannerBody(item: ThreadAnnouncement): string {
  const detail = item.detail === undefined ? "" : ` — ${item.detail}`;
  return clamp(`${item.title}${detail}`, BODY_LIMIT);
}

/**
 * Some browsers have the Notification interface but refuse its constructor:
 * Chrome on Android throws "Illegal constructor" and shows banners only from
 * a service worker, which Octant does not register. Once seen, the refusal is
 * kept on this device so Settings can say banners show nothing here.
 */
const REFUSED_KEY = "octant.notifications.browser-banners-refused.v1";

function rememberRefused(): void {
  try {
    globalThis.localStorage?.setItem(REFUSED_KEY, "yes");
  } catch {
    // Without storage the next banner finds the refusal again.
  }
}

function constructorRefuses(): boolean {
  // Only while permission is not granted: a browser that accepts the
  // constructor then shows nothing, so this probe never flashes a banner.
  if (typeof Notification === "undefined" || Notification.permission === "granted") return false;
  try {
    new Notification("", { silent: true }).close();
    return false;
  } catch (error) {
    return error instanceof TypeError;
  }
}

/**
 * Whether this browser refuses to construct a banner, as Chrome on Android
 * does. With `probe`, a browser not yet remembered is tried once, which shows
 * nothing while permission is not granted.
 */
export function browserRefusesBanners(options: { readonly probe?: boolean } = {}): boolean {
  try {
    if (globalThis.localStorage?.getItem(REFUSED_KEY) === "yes") return true;
  } catch {
    // A browser that blocks site data still answers from the probe.
  }
  if (options.probe !== true || !constructorRefuses()) return false;
  rememberRefused();
  return true;
}

function pageInFront(): boolean {
  return typeof document !== "undefined" && !document.hidden && document.hasFocus();
}

/**
 * Shows the browser's own banner for an announced item, once the person has
 * granted the browser's permission and only while the page is not in front.
 * One banner per thread: a newer one replaces an older one. A click brings
 * the window forward. `silent` is asked when Octant plays its own sound.
 */
export function showBrowserAttentionNotification(item: ThreadAnnouncement, silent: boolean): void {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    if (pageInFront() || browserRefusesBanners()) return;
    // A banner that replaces the thread's older one by tag would otherwise not
    // alert again: an approval replacing a finished turn still in the
    // notification centre would neither pop up nor sound. The DOM typings in
    // use omit `renotify`, so it is added beside them.
    const options: NotificationOptions & { readonly renotify: boolean } = {
      body: attentionBannerBody(item),
      tag: `octant-thread:${item.threadId}`,
      silent: silent || !AUDIBLE_BY_DEFAULT.has(item.reason),
      renotify: true,
    };
    let notification: Notification;
    try {
      notification = new Notification(ATTENTION_BANNER_TITLES[item.reason], options);
    } catch (error) {
      // Only the constructor's own refusal says this browser cannot show banners.
      if (error instanceof TypeError) rememberRefused();
      return;
    }
    notification.onclick = () => {
      globalThis.focus?.();
      notification.close();
    };
  } catch {
    // A browser that refuses the banner breaks nothing in the workspace.
  }
}
