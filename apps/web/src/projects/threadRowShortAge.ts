import type { CodeCheckTarget, CodeCheckWait } from "@octant/contracts/checkout-threads";
import {
  INDEFINITE_SNOOZE_UNTIL,
  snoozeClockOptions,
} from "@octant/domain/thread-completion-policy";
import { shortAge } from "@octant/domain/short-age";
import { createContext, useContext } from "react";
import { timestampFormatHour12, type TimestampFormatPreference } from "../theme/timestampFormat";
import { interfaceLocale } from "../theme/interfaceLocale";

export function checkRequestReference(target: CodeCheckTarget): string {
  return `${target.forge === "gitlab" ? "GitLab !" : "GitHub #"}${String(target.number)}`;
}

export function threadWakeTitle(
  until: string,
  format: TimestampFormatPreference | undefined,
  wait?: CodeCheckWait,
): string {
  if (until === INDEFINITE_SNOOZE_UNTIL) {
    return wait?.outcome === "waiting"
      ? `Snoozed until checks finish on ${checkRequestReference(wait.target)}`
      : "Snoozed indefinitely";
  }
  const wake = new Date(until);
  if (Number.isNaN(wake.getTime())) return "Snoozed";
  return `Wakes ${wake.toLocaleString(interfaceLocale, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    ...snoozeClockOptions(timestampFormatHour12(format)),
  })}`;
}

/**
 * The row's own age: the shortest true reading, because the row has one word
 * of room at its edge and the card beside it spells the rest out. The age sits
 * in a slot of fixed width and a date would not fit; the tooltip carries the
 * full moment.
 */
export function threadRowShortAge(
  updatedAt: string | undefined,
  now: number = Date.now(),
): string | undefined {
  return shortAge(updatedAt, now);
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
