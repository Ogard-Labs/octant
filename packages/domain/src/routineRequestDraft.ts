import type { AutomationScheduledTrigger } from "@octant/contracts/automation";

/**
 * Reading a plain-English request into a routine draft.
 *
 * This is deliberately a *draft*. It never creates anything: it turns "every
 * weekday at 9am, summarize open pull requests" into a filled-in form the
 * person confirms, and says plainly which parts it could not read. A parser
 * that quietly guessed a schedule would be scheduling work nobody agreed to.
 *
 * It is small on purpose. It recognises the handful of shapes people actually
 * type and declines everything else rather than growing into a language: a
 * request it cannot read still becomes a draft, just one with the schedule
 * left for the person to fill in.
 */

export interface RoutineRequestDraft {
  /** The routine's name, taken from the request's own words. */
  readonly name: string;
  /** What the routine should do, which is the request minus its schedule. */
  readonly prompt: string;
  /** Absent when the request named no schedule this could read. */
  readonly trigger?: AutomationScheduledTrigger;
  /** What was read, in words, so the person can check it before confirming. */
  readonly scheduleSummary: string;
  /** True when the schedule still needs a person. */
  readonly needsSchedule: boolean;
}

export interface RoutineRequestSuggestion {
  readonly label: string;
  readonly request: string;
}

/**
 * The starting points offered beside the composer.
 *
 * They are examples of the shapes the reader understands, so a person who uses
 * one gets a complete draft and learns the vocabulary by seeing it work.
 */
export const ROUTINE_REQUEST_SUGGESTIONS: ReadonlyArray<RoutineRequestSuggestion> = [
  {
    label: "Every weekday morning",
    request: "Every weekday at 9:00, summarize what changed in this Project overnight",
  },
  { label: "Every hour", request: "Every hour, check whether the test suite still passes" },
  { label: "Daily digest", request: "Every day at 17:00, write a digest of today's threads" },
  { label: "Once tomorrow", request: "Tomorrow at 10:00, review the open pull requests" },
  { label: "Weekly review", request: "Every Monday at 9:00, plan the week from the thread board" },
];

const WEEKDAY_WORDS: ReadonlyArray<readonly [RegExp, number]> = [
  [/\bmondays?\b/i, 1],
  [/\btuesdays?\b/i, 2],
  [/\bwednesdays?\b/i, 3],
  [/\bthursdays?\b/i, 4],
  [/\bfridays?\b/i, 5],
  [/\bsaturdays?\b/i, 6],
  [/\bsundays?\b/i, 7],
];

export interface RoutineRequestContext {
  /** Now, so "tomorrow" means something. Passed in rather than read. */
  readonly now: string;
  readonly timeZone: string;
}

export function draftRoutineFromRequest(
  request: string,
  context: RoutineRequestContext,
): RoutineRequestDraft {
  const text = request.trim();
  if (text.length === 0) {
    return { name: "", prompt: "", scheduleSummary: "No schedule yet", needsSchedule: true };
  }

  const clock = readClock(text) ?? readPartOfDay(text);
  const trigger = readTrigger(text, clock, context);
  const prompt = withoutSchedulePhrase(text);
  return {
    name: nameFrom(prompt),
    prompt,
    ...(trigger === undefined ? {} : { trigger }),
    scheduleSummary:
      trigger === undefined
        ? "Could not read a schedule. You choose one in the next step."
        : describe(trigger),
    needsSchedule: trigger === undefined,
  };
}

function readTrigger(
  text: string,
  clock: { readonly hour: number; readonly minute: number } | undefined,
  context: RoutineRequestContext,
): AutomationScheduledTrigger | undefined {
  const weekdays = readWeekdays(text);
  if (weekdays !== undefined && clock !== undefined) {
    return {
      kind: "weekly-local",
      weekdays,
      localTime: `${pad(clock.hour)}:${pad(clock.minute)}`,
      timeZone: context.timeZone,
    } as AutomationScheduledTrigger;
  }

  // Every day at a clock time is every weekday at that time, held in the
  // person's zone. As an interval it was a count of hours, so it moved by one
  // when summer time began or ended.
  const everyMinutes = readIntervalMinutes(text);
  if (everyMinutes === 1_440 && clock !== undefined) {
    const weekdays: ReadonlyArray<number> = [1, 2, 3, 4, 5, 6, 7];
    return {
      kind: "weekly-local",
      weekdays,
      localTime: `${pad(clock.hour)}:${pad(clock.minute)}`,
      timeZone: context.timeZone,
    } as AutomationScheduledTrigger;
  }
  if (everyMinutes !== undefined) {
    // A daily interval is anchored at the requested time of day; a sub-daily
    // one is anchored now, because "every hour at 9:00" is not a thing.
    const anchorAt =
      everyMinutes % 1_440 === 0 && clock !== undefined
        ? nextLocalOccurrence(clock, context)
        : context.now;
    return {
      kind: "interval",
      anchorAt,
      intervalMinutes: everyMinutes,
    } as AutomationScheduledTrigger;
  }

  if (/\btomorrow\b/i.test(text) && clock !== undefined) {
    return {
      kind: "once",
      scheduledAt: nextLocalOccurrence(clock, context, 1),
    } as AutomationScheduledTrigger;
  }
  if (/\btoday\b/i.test(text) && clock !== undefined) {
    return {
      kind: "once",
      scheduledAt: nextLocalOccurrence(clock, context),
    } as AutomationScheduledTrigger;
  }
  return undefined;
}

/** "Every morning" and "every evening" repeat daily, as "every day" does. */
const DAILY = /\bevery ?day\b|\bdaily\b|\bevery (?:morning|evening)\b/i;

function readWeekdays(text: string): ReadonlyArray<number> | undefined {
  if (DAILY.test(text)) return undefined;
  if (/\bweekdays?\b/i.test(text)) return [1, 2, 3, 4, 5];
  if (/\bweekends?\b/i.test(text)) return [6, 7];
  const named = WEEKDAY_WORDS.filter(([pattern]) => pattern.test(text)).map(([, day]) => day);
  return named.length === 0 ? undefined : named.sort((left, right) => left - right);
}

function readIntervalMinutes(text: string): number | undefined {
  if (DAILY.test(text)) return 1_440;
  const every = /\bevery\s+(?:(\d+)\s*)?(minute|minutes|hour|hours|day|days)\b/i.exec(text);
  if (every === null) return undefined;
  const count = every[1] === undefined ? 1 : Number(every[1]);
  const unit = (every[2] ?? "").toLowerCase();
  if (!Number.isFinite(count) || count <= 0) return undefined;
  if (unit.startsWith("minute")) return count;
  if (unit.startsWith("hour")) return count * 60;
  return count * 1_440;
}

/**
 * `9am`, `9:30`, `17:00`, `5pm` — the forms people type, and nothing else.
 *
 * Every candidate is considered, not just the first. A bare number with no
 * colon and no am/pm is a count rather than a time ("every 3 days"), and
 * stopping at the first such number would throw away the clock that follows
 * it: "every 3 days at 9am" means 9am, and reading it as no time at all is the
 * same silent guess this module exists to avoid.
 */
function readClock(text: string): { readonly hour: number; readonly minute: number } | undefined {
  for (const match of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/gi)) {
    const rawHour = Number(match[1]);
    const minute = match[2] === undefined ? 0 : Number(match[2]);
    const meridiem = match[3]?.toLowerCase();
    if (!Number.isFinite(rawHour) || minute > 59) continue;
    if (match[2] === undefined && meridiem === undefined) continue;
    let hour = rawHour;
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour <= 23) return { hour, minute };
  }
  return undefined;
}

/**
 * A part of the day where the request names no time: "every morning" is 9:00
 * and "every evening" 18:00. Only right after a word that says when (every,
 * tomorrow, a weekday), so a morning in the work itself ("summarize the
 * morning standup") stays the work's. The draft shows the time it read, so
 * the person sees it and changes it before anything is scheduled.
 */
function readPartOfDay(
  text: string,
): { readonly hour: number; readonly minute: number } | undefined {
  const match =
    /\b(?:every|tomorrow|today|weekdays?|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\s+(morning|evening)\b/i.exec(
      text,
    );
  if (match === null) return undefined;
  return { hour: match[1]?.toLowerCase() === "evening" ? 18 : 9, minute: 0 };
}

/**
 * The next time that clock comes round, in the reader's own zone.
 *
 * Built by walking candidate days and comparing the formatted local time,
 * rather than by arithmetic on an offset: the offset changes across a daylight
 * saving boundary, and a routine that drifts by an hour twice a year is the
 * bug this avoids.
 */
function nextLocalOccurrence(
  clock: { readonly hour: number; readonly minute: number },
  context: RoutineRequestContext,
  minimumDays = 0,
): string {
  const nowMs = Date.parse(context.now);
  for (let day = minimumDays; day <= minimumDays + 8; day += 1) {
    const candidate = localInstant(nowMs + day * 86_400_000, clock, context.timeZone);
    if (candidate !== undefined && (day > minimumDays || candidate > nowMs)) {
      return new Date(candidate).toISOString();
    }
  }
  return new Date(nowMs).toISOString();
}

function localInstant(
  dayMs: number,
  clock: { readonly hour: number; readonly minute: number },
  timeZone: string,
): number | undefined {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(dayMs));
  // Two passes: guess at UTC, measure the zone's offset there, then correct.
  const guess = Date.parse(`${date}T${pad(clock.hour)}:${pad(clock.minute)}:00Z`);
  if (!Number.isFinite(guess)) return undefined;
  const offsetMs = zoneOffsetMs(guess, timeZone);
  return guess - offsetMs;
}

function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  const asUtc = Date.parse(
    `${read("year")}-${read("month")}-${read("day")}T${read("hour")}:${read("minute")}:${read("second")}Z`,
  );
  return Number.isFinite(asUtc) ? asUtc - instantMs : 0;
}

/**
 * The request minus the words that described its schedule.
 *
 * What is left is what the routine should *do*, which is what the thread will
 * be asked. Leaving the schedule in would have every run re-reading an
 * instruction the host has already carried out.
 */
function withoutSchedulePhrase(text: string): string {
  const afterWhen = text.replace(
    /^\s*(every\s+(?:\d+\s*)?(minute|minutes|hour|hours|day|days|weekday|weekdays|weekend|weekends|monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|evening)s?|daily|tomorrow|today)\b/i,
    "",
  );
  // A part of the day is the schedule's only after a word that says when
  // ("tomorrow morning", "every Monday evening"). At the request's own start
  // it is the work's: "Morning standup notes every day at 9:00".
  const afterPartOfDay =
    afterWhen === text ? afterWhen : afterWhen.replace(/^\s*(morning|evening)\b/i, "");
  const stripped = afterPartOfDay
    .replace(/^\s*(at\s+\d{1,2}(?::\d{2})?\s*(am|pm)?)\b/i, "")
    .replace(/^[\s,;:-]+/, "");
  return stripped.length === 0 ? text.trim() : stripped.trim();
}

/** A short name from the request's own first clause. */
function nameFrom(prompt: string): string {
  const firstClause = prompt.split(/[.;\n]/)[0] ?? prompt;
  const trimmed = firstClause.trim().slice(0, 80);
  return trimmed.length === 0 ? "New automation" : trimmed[0]?.toUpperCase() + trimmed.slice(1);
}

function describe(trigger: AutomationScheduledTrigger): string {
  switch (trigger.kind) {
    case "once":
      return `Once, at ${trigger.scheduledAt}`;
    case "interval":
      return trigger.intervalMinutes === 1
        ? `Every minute from ${trigger.anchorAt}`
        : `Every ${String(trigger.intervalMinutes)} minutes from ${trigger.anchorAt}`;
    case "weekly-local":
      return `Weekly on ${trigger.weekdays.join(", ")} at ${trigger.localTime}`;
  }
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
