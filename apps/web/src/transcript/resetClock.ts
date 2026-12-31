import { formatDateTime } from "../theme/timestampFormat";

/**
 * When a usage limit resets, as the transcript and the strip both name it: a
 * clock time, with the weekday when the reset is a day or more away, on the
 * clock the person chose. "3:40 PM", or "Tue 3:40 PM".
 */
export function resetClock(resetsAt: string, now: number): string {
  const at = new Date(resetsAt).getTime();
  return formatDateTime(at, {
    ...(at - now >= 24 * 60 * 60_000 ? { weekday: "short" } : {}),
    hour: "numeric",
    minute: "2-digit",
  });
}
