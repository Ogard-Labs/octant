import {
  INDEFINITE_SNOOZE_UNTIL,
  snoozeClockOptions,
} from "@octant/domain/thread-completion-policy";
import { interfaceLocale } from "../theme/interfaceLocale";
import { timestampFormatHour12, type TimestampFormatPreference } from "../theme/timestampFormat";

/**
 * When a snoozed card comes back, in the words of the button that sent it away:
 * the clock alone for today, the day before it for any other, and no seconds.
 */
export function snoozedUntilWords(
  until: string,
  now: number,
  format: TimestampFormatPreference | undefined,
): string {
  if (until === INDEFINITE_SNOOZE_UNTIL) return "Snoozed indefinitely";
  const back = new Date(until);
  if (Number.isNaN(back.getTime())) return "Snoozed";
  const today = new Date(now);
  const clock = snoozeClockOptions(timestampFormatHour12(format));
  if (back.toDateString() === today.toDateString()) {
    return `Snoozed until ${back.toLocaleTimeString(interfaceLocale, clock)}`;
  }
  return `Snoozed until ${back.toLocaleString(interfaceLocale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(back.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
    ...clock,
  })}`;
}
