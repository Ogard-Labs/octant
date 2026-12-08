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
    if (pageInFront()) return;
    const notification = new Notification(ATTENTION_BANNER_TITLES[item.reason], {
      body: attentionBannerBody(item),
      tag: `octant-thread:${item.threadId}`,
      silent: silent || !AUDIBLE_BY_DEFAULT.has(item.reason),
    });
    notification.onclick = () => {
      globalThis.focus?.();
      notification.close();
    };
  } catch {
    // A browser that refuses the banner breaks nothing in the workspace.
  }
}
