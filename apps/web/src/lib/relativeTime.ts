import { interfaceLocale } from "../theme/interfaceLocale";
import {
  formatClockTime,
  formatDateTime,
  type TimestampFormatPreference,
} from "../theme/timestampFormat";

/**
 * "just now", "4m ago", "3h ago", "2d ago": the compact age a board card or
 * an issue row shows beside an item, with the absolute time left to a title.
 */
export function relativeTimeLabel(at: string, now: number = Date.now()): string {
  const elapsedMs = Math.max(0, now - Date.parse(at));
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** "5m", "2h", "5d": the compact age on a list row's meta line. */
export function compactRelativeTimeLabel(at: string, now: number = Date.now()): string {
  const label = relativeTimeLabel(at, now);
  return label === "just now" ? "now" : label.replace(/ ago$/, "");
}

/**
 * How long something has been running: "<1m", "4m", "1h 5m", "2d". The same
 * minute resolution as {@link relativeTimeLabel}, since the screens that show
 * it re-render once a minute.
 */
export function elapsedLabel(since: string, now: number = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(since)) / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d`;
}

/** The app's one full date and time, on the person's own 12 or 24-hour clock. */
export const absoluteTimeFormatter = {
  format: (at: Date | number | string, preference?: TimestampFormatPreference): string =>
    formatDateTime(at, { dateStyle: "medium", timeStyle: "short" }, preference),
} as const;

/** The same to the second, for when something a person allows ends. */
export function exactTime(at: Date | number | string): string {
  return formatDateTime(at, { dateStyle: "medium", timeStyle: "medium" });
}

/** The hour alone, on the same clock, for what happens today. */
export function clockTime(at: Date | number | string): string {
  return formatClockTime(at, { timeStyle: "short" });
}

/** The day alone, where the hour says nothing. */
export function absoluteDay(at: Date | number | string): string {
  const day = new Date(at);
  return Number.isNaN(day.getTime())
    ? String(at)
    : day.toLocaleDateString(interfaceLocale, { dateStyle: "medium" });
}
