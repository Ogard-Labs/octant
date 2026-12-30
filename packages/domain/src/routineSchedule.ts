import type {
  AutomationThreadFinishCondition,
  AutomationTrigger,
} from "@octant/contracts/automation";
import { inEnglish, type LabelLanguage, type Say } from "./say";

export function threadWaitPhrase(
  condition: AutomationThreadFinishCondition,
  say: Say = inEnglish,
): string {
  return condition === "done" ? say`is settled` : say`finishes its turn`;
}

/** The input folder in words: the Project's own folder is stored as ".". */
export function routineFolderWords(directory: string, say: Say = inEnglish): string {
  return directory === "." ? say`the Project folder` : directory;
}

/** The zone a time reads in; the viewer's own when absent. */
export interface RoutineScheduleFormatOptions extends LabelLanguage {
  readonly timeZone?: string;
}

const WEEKDAY_SET = { weekdays: [1, 2, 3, 4, 5], weekend: [6, 7] } as const;

/**
 * What this routine does, in the shortest true phrase.
 *
 * An interval's time of day comes from its anchor, because that is what the
 * host will actually fire at — saying "every day" without saying when is the
 * half-answer that sends people into the detail pane.
 */
export function routineScheduleLabel(
  trigger: AutomationTrigger,
  options: RoutineScheduleFormatOptions = {},
): string {
  const say = options.say ?? inEnglish;
  switch (trigger.kind) {
    case "integration-event":
      return trigger.sourceLabel ?? say`Integration events`;
    case "file-arrival":
      return say`File arrivals in ${routineFolderWords(trigger.directory, say)}`;
    case "thread-finished": {
      const finished = threadWaitPhrase(trigger.condition, say);
      if (trigger.targetMemberId === undefined) return say`When the thread ${finished}`;
      const computer = trigger.targetMemberName ?? String(trigger.targetMemberId).slice(0, 8);
      return say`When the thread on ${computer} ${finished}`;
    }
    case "once":
      return say`Once on ${routineDayLabel(trigger.scheduledAt, options)} at ${routineClockTime(trigger.scheduledAt, options)}`;
    case "interval": {
      const cadence = intervalCadence(trigger.intervalMinutes, say);
      // Below a day, a time of day would be a lie: it fires many times a day.
      return trigger.intervalMinutes % 1_440 === 0
        ? say`${cadence} at ${routineClockTime(trigger.anchorAt, options)}`
        : cadence;
    }
    case "weekly-local": {
      const days = [...trigger.weekdays].sort((left, right) => left - right);
      // The stored local time is a padded "HH:MM"; reading it back through the
      // same clock format is what keeps one row from saying 09:00 where the
      // next says 9:00.
      return say`${weekdayPhrase(days, say)} at ${normalizeClock(trigger.localTime)}`;
    }
  }
}

export function intervalCadence(intervalMinutes: number, say: Say = inEnglish): string {
  if (intervalMinutes % 1_440 === 0) {
    const days = intervalMinutes / 1_440;
    return days === 1 ? say`Every day` : say`Every ${days} days`;
  }
  if (intervalMinutes % 60 === 0) {
    const hours = intervalMinutes / 60;
    return hours === 1 ? say`Every hour` : say`Every ${hours} hours`;
  }
  return intervalMinutes === 1 ? say`Every minute` : say`Every ${intervalMinutes} minutes`;
}

/** Monday first, as schedules count: "Mon, Wed". */
export function weekdayList(days: ReadonlyArray<number>, say: Say = inEnglish): string {
  const labels = [say`Mon`, say`Tue`, say`Wed`, say`Thu`, say`Fri`, say`Sat`, say`Sun`];
  return days.map((day) => labels[day - 1] ?? "").join(", ");
}

/**
 * The named sets people actually mean.
 *
 * "Mon, Tue, Wed, Thu, Fri" is five words for one idea, and a row has no room
 * to spend them.
 */
function weekdayPhrase(days: ReadonlyArray<number>, say: Say): string {
  if (days.length === 7) return say`Every day`;
  if (sameDays(days, WEEKDAY_SET.weekdays)) return say`Weekdays`;
  if (sameDays(days, WEEKDAY_SET.weekend)) return say`Weekends`;
  return say`Weekly on ${weekdayList(days, say)}`;
}

function sameDays(left: ReadonlyArray<number>, right: ReadonlyArray<number>): boolean {
  return left.length === right.length && left.every((day, index) => day === right[index]);
}

/**
 * A 24-hour clock with no leading zero on the hour.
 *
 * `Intl` with `hourCycle: "h23"` pads the hour, so "9:00" comes back as
 * "09:00". The parts are assembled by hand rather than fought with, because
 * the padding differs between runtimes and a row that reads differently on two
 * machines is worse than a small formatter.
 */
export function routineClockTime(instant: string, options: RoutineScheduleFormatOptions): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const hour = parts.find((part) => part.type === "hour")?.value ?? "0";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${String(Number(hour))}:${minute}`;
}

function normalizeClock(localTime: string): string {
  const [hour, minute] = localTime.split(":");
  if (hour === undefined || minute === undefined) return localTime;
  return `${String(Number(hour))}:${minute}`;
}

export function routineDayLabel(instant: string, options: RoutineScheduleFormatOptions): string {
  return new Intl.DateTimeFormat(options.locale ?? "en-US", {
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
    month: "short",
    day: "numeric",
  }).format(new Date(instant));
}
