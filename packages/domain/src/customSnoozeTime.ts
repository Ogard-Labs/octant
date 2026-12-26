import { localInputFromUtcInstant, utcInstantFromLocalInput } from "./localDateTime";

/** A wake time a person is putting together: a local calendar day and a clock time. */
export interface CustomSnoozeDraft {
  readonly date: string;
  readonly time: string;
}

/** Where a custom wake time starts: 09:00 tomorrow, in the person's own calendar. */
export function defaultCustomSnooze(now: Date): CustomSnoozeDraft {
  const date = new Date(now);
  date.setDate(date.getDate() + 1);
  return { date: localInputFromUtcInstant(date.toISOString()).slice(0, 10), time: "09:00" };
}

export type CustomSnoozeTime =
  | { readonly status: "ok"; readonly until: string }
  | { readonly status: "refused"; readonly reason: "not-a-time" | "not-in-future" };

/**
 * The instant a custom wake time names, or why it cannot be one. A local time
 * in the spring clock gap parses as a different hour: that adjusted time, or an
 * extended year the host rejects, is never sent silently.
 */
export function customSnoozeTime(draft: CustomSnoozeDraft, now: number): CustomSnoozeTime {
  const local = `${draft.date}T${draft.time}`;
  const until = utcInstantFromLocalInput(local);
  if (until === undefined || until.length !== 24 || localInputFromUtcInstant(until) !== local) {
    return { status: "refused", reason: "not-a-time" };
  }
  if (Date.parse(until) <= now) return { status: "refused", reason: "not-in-future" };
  return { status: "ok", until };
}
