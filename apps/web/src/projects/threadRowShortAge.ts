import {
  INDEFINITE_SNOOZE_UNTIL,
  snoozeClockOptions,
} from "@octant/domain/thread-completion-policy";
import { createContext, useContext } from "react";
import { timestampFormatHour12, type TimestampFormatPreference } from "../theme/timestampFormat";

export function threadWakeTitle(
  until: string,
  format: TimestampFormatPreference | undefined,
): string {
  if (until === INDEFINITE_SNOOZE_UNTIL) return "Snoozed indefinitely";
  const wake = new Date(until);
  if (Number.isNaN(wake.getTime())) return "Snoozed";
  return `Wakes ${wake.toLocaleString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    ...snoozeClockOptions(timestampFormatHour12(format)),
  })}`;
}

/**
 * The row's own age: the shortest true reading, because the row has one word
 * of room at its edge and the card beside it spells the rest out. Minutes,
 * hours, days, weeks and years floor, so "59m" never rounds up to a false
 * "60m". It never runs past three characters ("52w", "2y"), because the age
 * sits in a slot of fixed width and a date would not fit; the tooltip carries
 * the full moment.
 */
export function threadRowShortAge(
  updatedAt: string | undefined,
  now: number = Date.now(),
): string | undefined {
  if (updatedAt === undefined) return undefined;
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return undefined;
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 365)}y`;
}

/** The same age in a card's longer words: "just now", "3d ago". */
export function threadAgeAgo(updatedAt: string | undefined, now?: number): string | undefined {
  const age = threadRowShortAge(updatedAt, now);
  return age === undefined ? undefined : age === "now" ? "just now" : `${age} ago`;
}

/**
 * When each thread the window lists last moved, by thread id: the activity
 * time its sidebar row ages by. A page that shows a thread's age reads it here
 * first, so the page and the sidebar never give one thread two ages; the
 * page's own time (a board card's, a host's) stands in only for a thread the
 * window does not list.
 */
export const ListedThreadActivityContext = createContext<ReadonlyMap<string, string>>(new Map());

/** The time a thread's age counts from on any page: the listed time, else the page's own. */
export function useThreadAgeAt(
  threadId: string,
  pageTime: string | null | undefined,
): string | undefined {
  return useContext(ListedThreadActivityContext).get(threadId) ?? pageTime ?? undefined;
}
