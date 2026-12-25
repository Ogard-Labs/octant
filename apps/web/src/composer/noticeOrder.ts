import type { ComposerNoticeItem } from "./ComposerNotice";

// Apart from the messages themselves, which the window hands over before any
// composer has loaded.

/**
 * What the message is announced as: a refusal or failure is an alert, a plain
 * fact a status.
 */
export function noticeRole(notice: ComposerNoticeItem): "alert" | "status" {
  // An offer the person must act on is announced when it appears, like a refusal.
  const asks = notice.action !== undefined || notice.more !== undefined;
  return notice.role ?? (notice.tone === "neutral" && !asks ? "status" : "alert");
}

/** A message's element id: its own, or one derived from the composer and its key. */
export function noticeItemId(prefix: string, notice: ComposerNoticeItem): string {
  return notice.id ?? `${prefix}-${notice.key}`;
}

/**
 * Whether a message is one quiet line instead of the pill: a state its surface
 * marks as passing by itself, with words that fit on a line and nothing to press.
 */
export function isQuietLine(
  notice: ComposerNoticeItem,
): notice is ComposerNoticeItem & { readonly text: string } {
  return (
    notice.transient === true && notice.action === undefined && typeof notice.text === "string"
  );
}

const SEVERITY: Record<ComposerNoticeItem["tone"], number> = { danger: 0, warning: 1, neutral: 2 };

/** True when `a` means more trouble than `b`. */
export function moreSevere(a: ComposerNoticeItem["tone"], b: ComposerNoticeItem["tone"]): boolean {
  return SEVERITY[a] < SEVERITY[b];
}

/**
 * The order the messages are read in: why Send is held first, then the most
 * severe. Messages of one tone keep the order the surface gave.
 */
export function noticesInOrder(
  notices: ReadonlyArray<ComposerNoticeItem>,
): ReadonlyArray<ComposerNoticeItem> {
  const rank = (notice: ComposerNoticeItem) =>
    notice.holdsSend === true ? -1 : SEVERITY[notice.tone];
  return notices
    .map((notice, index) => ({ notice, index }))
    .sort((a, b) => rank(a.notice) - rank(b.notice) || a.index - b.index)
    .map(({ notice }) => notice);
}
