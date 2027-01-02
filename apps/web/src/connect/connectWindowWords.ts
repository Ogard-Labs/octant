// What the window says of Octant Connect in more than one place, so a question
// reads the same in a notice, in Settings and in first run.

import { formatWhen } from "../host/hubEntranceAction";
import type { ConnectOutcome } from "./useConnectHost";
import { interfaceLocale } from "../theme/interfaceLocale";
import { clockTime } from "../lib/relativeTime";

const DAY_MS = 24 * 60 * 60 * 1000;

/** "22 December", with the year once it is another one than now. */
export function connectDay(at: string, now: number): string {
  const day = new Date(at);
  const sameYear = day.getFullYear() === new Date(now).getFullYear();
  return day.toLocaleDateString(interfaceLocale, {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** A day of the calendar, such as `2027-02-01`, which is the same one in every time zone. */
export const connectCalendarDay = (day: string, now: number): string =>
  connectDay(`${day}T12:00:00`, now);

/** "today at 14:05", or "on 22 December at 14:05". */
export function connectMoment(at: string, now: number): string {
  const moment = new Date(at);
  const time = clockTime(moment);
  return moment.toDateString() === new Date(now).toDateString()
    ? `today at ${time}`
    : `on ${connectDay(at, now)} at ${time}`;
}

/** "3 hours ago", then "4 days ago" rather than a date. */
export function connectUsedAgo(at: string, now: number): string {
  const days = Math.floor((now - Date.parse(at)) / DAY_MS);
  if (days < 1) return formatWhen(Date.parse(at), now);
  return days === 1 ? "1 day ago" : `${String(days)} days ago`;
}

/** Asked on a computer another one accepted: only its person knows whether they typed its code. */
export const connectConfirmWords = (code: string) => ({
  title: "Did you just accept this computer?",
  detail: `Say yes only if you typed the code ${code} on one of your other computers.`,
});

/**
 * Asked on a computer that kept its own list when another one took its place.
 * Without a time the other is no newer than its own, so nobody started over.
 */
export const connectReplacedWords = (at: string | undefined, now: number) =>
  at === undefined
    ? {
        title: "An earlier list of your computers was put back",
        detail: "Another computer did it. Was it you?",
      }
    : {
        title: "Your list of computers was started over",
        detail: `Another computer did it ${connectMoment(at, now)}. Was it you?`,
      };

/** What is left to do elsewhere once this computer signed itself out, or nothing. */
export function connectSignedOutWords({ kind, refused }: ConnectOutcome): string | undefined {
  if (refused === undefined) return undefined;
  return kind === "still-accepted"
    ? "Your other computers may still accept this one. Take it off on one of them."
    : "Octant Connect did not confirm it, so this computer may still be on your list. Take it off on another of your computers.";
}
