import type { MobileUsageWindowRow } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { spokenLocale, t } from "../language/translate";

/** Past this, a weekday alone could be read as one already gone this week. */
const WEEKDAY_ONLY_MS = 6 * 24 * 60 * 60 * 1_000;

/**
 * When a window resets, as the phone writes times: the time alone for a reset
 * later today, the weekday with it within the week, and the date beyond that,
 * so a weekly or monthly reset is not read as one this week. None for a time
 * that cannot be read.
 */
export function usageResetLabel(
  resetsAt: string,
  now: Date,
  locale: string | undefined = spokenLocale(),
): string | undefined {
  const at = new Date(resetsAt);
  if (Number.isNaN(at.getTime())) return undefined;
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return t`Resets at ${time}`;
  if (at.getTime() - now.getTime() >= WEEKDAY_ONLY_MS) {
    const date = at.toLocaleDateString(locale, { month: "short", day: "numeric" });
    return t`Resets ${date}, ${time}`;
  }
  const weekday = at.toLocaleDateString(locale, { weekday: "short" });
  return t`Resets ${weekday} ${time}`;
}

/** The share used, spelled so the bar's colour is never the only signal. */
export function usageShareLabel(row: Pick<MobileUsageWindowRow, "usedPercent" | "level">): string {
  return row.level === "spent" ? MOBILE_COPY.usageLimitReached : t`${row.usedPercent}% used`;
}
