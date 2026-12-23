import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import { GuidString } from "./schemaPrimitives";

/**
 * Browser grants identify a routine and thread receipts carry its schedule.
 * Both load with the window, so keep these fields independent of the full
 * automation command, run and event schemas.
 */
export const MAX_AUTOMATION_DISPLAY_NAME_LENGTH = 255;

export const AutomationId = GuidString.pipe(Schema.brand("AutomationId"));
export type AutomationId = typeof AutomationId.Type;

export const AutomationWeekday = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(7)),
  Schema.brand("AutomationWeekday"),
);
export type AutomationWeekday = typeof AutomationWeekday.Type;

const AutomationWeekdays = Schema.NonEmptyArray(AutomationWeekday).check(
  Schema.isMaxLength(7),
  Schema.makeFilter((weekdays) => new Set(weekdays).size === weekdays.length),
);
export { AutomationWeekdays };
export type AutomationWeekdays = typeof AutomationWeekdays.Type;

export const AutomationLocalTime = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/)),
  Schema.brand("AutomationLocalTime"),
);
export type AutomationLocalTime = typeof AutomationLocalTime.Type;

/** An IANA identifier validated against the host runtime's timezone database. */
export const AutomationTimeZone = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(128),
    Schema.makeFilter((timeZone) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone }).format();
        return true;
      } catch {
        return false;
      }
    }),
  ),
  Schema.brand("AutomationTimeZone"),
);
export type AutomationTimeZone = typeof AutomationTimeZone.Type;

// The scheduler polls once a minute, so one minute is the shortest interval it can keep.
export const MIN_AUTOMATION_INTERVAL_MINUTES = 1;
export const MAX_AUTOMATION_INTERVAL_MINUTES = 43_200;

export const AutomationIntervalMinutes = Schema.Int.pipe(
  Schema.check(
    Schema.isGreaterThanOrEqualTo(MIN_AUTOMATION_INTERVAL_MINUTES),
    Schema.isLessThanOrEqualTo(MAX_AUTOMATION_INTERVAL_MINUTES),
  ),
  Schema.brand("AutomationIntervalMinutes"),
);
export type AutomationIntervalMinutes = typeof AutomationIntervalMinutes.Type;

export const AutomationOnceTrigger = Schema.Struct({
  kind: Schema.Literal("once"),
  scheduledAt: UtcTimestamp,
});
export type AutomationOnceTrigger = typeof AutomationOnceTrigger.Type;

export const AutomationIntervalTrigger = Schema.Struct({
  kind: Schema.Literal("interval"),
  anchorAt: UtcTimestamp,
  intervalMinutes: AutomationIntervalMinutes,
});
export type AutomationIntervalTrigger = typeof AutomationIntervalTrigger.Type;

export const AutomationWeeklyLocalTrigger = Schema.Struct({
  kind: Schema.Literal("weekly-local"),
  weekdays: AutomationWeekdays,
  localTime: AutomationLocalTime,
  timeZone: AutomationTimeZone,
});
export type AutomationWeeklyLocalTrigger = typeof AutomationWeeklyLocalTrigger.Type;

export const AutomationScheduledTrigger = Schema.Union([
  AutomationOnceTrigger,
  AutomationIntervalTrigger,
  AutomationWeeklyLocalTrigger,
]);
export type AutomationScheduledTrigger = typeof AutomationScheduledTrigger.Type;
