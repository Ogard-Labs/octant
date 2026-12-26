import { MOBILE_COPY } from "../copy";
import { spokenLocale, tSpan } from "../language/translate";

/** When a message was sent or a reply finished, as short as its line has room for. */
export function messageTime(at: string, now: Date): string {
  const time = new Date(at);
  if (Number.isNaN(time.getTime())) return "";
  const clock = time.toLocaleTimeString(spokenLocale(), { hour: "2-digit", minute: "2-digit" });
  if (time.toDateString() === now.toDateString()) return clock;
  const day = time.toLocaleDateString(spokenLocale(), {
    day: "numeric",
    month: "short",
    ...(time.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${day}, ${clock}`;
}

/**
 * How long a turn has run: seconds, then minutes, then hours and minutes, then
 * days and hours. A turn held at a usage limit can wait for weeks, and
 * "2671h 57m" asked the reader to do the division.
 */
export function turnElapsed(since: string, now: Date): string {
  const started = Date.parse(since);
  if (Number.isNaN(started)) return "";
  const seconds = Math.max(0, Math.floor((now.getTime() - started) / 1_000));
  if (seconds < 60) return tSpan(`${seconds}s`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return tSpan(`${minutes}m`);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return tSpan(minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`);
  const days = Math.floor(hours / 24);
  return tSpan(hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`);
}

/** What the working pill says of a turn its provider stopped at a usage limit. */
export interface UsageLimitWait {
  readonly label: string;
  /** What a screen reader hears, once, where the label is followed by a clock. */
  readonly spoken: string;
  /** Where the pill's clock counts from; absent, the label stands alone. */
  readonly since: string | undefined;
}

/**
 * The reset itself when the provider named one still ahead, since that is the
 * time the reader waits for; otherwise how long the turn has waited, counted
 * from when it stopped, so the clock beside it never reads as a countdown.
 */
export function usageLimitWait(
  resetsAt: string | undefined,
  stoppedAt: string | undefined,
  now: Date,
): UsageLimitWait {
  const reset = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
  if (resetsAt !== undefined && !Number.isNaN(reset) && reset > now.getTime()) {
    const label = MOBILE_COPY.turnUsageLimitResets(messageTime(resetsAt, now));
    return { label, spoken: label, since: undefined };
  }
  return {
    label:
      stoppedAt === undefined
        ? MOBILE_COPY.turnUsageLimitWaiting
        : MOBILE_COPY.turnUsageLimitWaitingFor,
    spoken: MOBILE_COPY.turnUsageLimitWaiting,
    since: stoppedAt,
  };
}
