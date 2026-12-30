import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeAgentRunAuthority, type AgentRunAuthority } from "@octant/contracts/agent-run";
import {
  AUTOMATION_FOLLOW_UP_MISSED_WINDOW_MS,
  decodeAutomationId,
  decodeAutomationRunNowRequestId,
  decodeAutomationThreadDefinition,
  decodeAutomationDefinitionRevision,
  decodeAutomationTrigger,
  type AutomationAuthorPrincipal,
  type AutomationClientPrincipal,
  type AutomationThreadDefinition,
  type AutomationFileSourceReview,
  type AutomationId,
  type AutomationLocalDate,
  type AutomationLocalTime,
  type AutomationOccurrenceKeyText,
  type AutomationBlockReason,
  type AutomationOrigin,
  type AutomationRunLifecycle,
  type AutomationTrigger,
  type AutomationTriggerKind,
  type AutomationWeeklyResolution,
} from "@octant/contracts/automation";
import type { AutomationRunNowRequestId } from "@octant/contracts/automation";
import type { UtcTimestamp } from "@octant/contracts/events";
import {
  AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  type FolderThreadAccess,
} from "@octant/contracts";
import { accessLevelName } from "./accessLevelNames";
import { folderThreadAccessWithin } from "./guardrailPolicy";

export const AUTOMATION_MAX_RECONCILIATION_CAP = 10_000;
export const AUTOMATION_DEFAULT_RECONCILIATION_CAP = 128;

export type AutomationPolicyRejectionCode =
  | "invalid-trigger"
  | "invalid-date"
  | "invalid-time-zone"
  | "unsafe-reconciliation-cap"
  | "invalid-definition"
  | "unsupported-mode"
  | "binding-mismatch"
  | "profile-mismatch"
  | "delivery-target-invalid"
  | "authority-widening"
  | "full-access-ineligible"
  | "automation-recursion"
  | "invalid-revision";

export class AutomationPolicyRejected extends Error {
  override readonly name = "AutomationPolicyRejected";

  constructor(
    readonly code: AutomationPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: AutomationPolicyRejectionCode, message: string): never {
  throw new AutomationPolicyRejected(code, message);
}

const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LOCAL_SEARCH_DAYS = 14;
const LOCAL_OFFSET_SAMPLE_RADIUS_HOURS = 48;
const LOCAL_OFFSET_SAMPLE_STEP_HOURS = 6;
const LOCAL_TRANSITION_PROBE_HOURS = 36;
const LOCAL_TRANSITION_SEARCH_ITERATIONS = 40;

function parseUtc(value: string): number {
  if (!UTC_TIMESTAMP_PATTERN.test(value)) {
    return reject(
      "invalid-date",
      "Automation timestamps must be canonical millisecond UTC values.",
    );
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    return reject("invalid-date", "Automation timestamp is not a valid UTC instant.");
  }
  return parsed.getTime();
}

function toUtcTimestamp(epochMs: number): UtcTimestamp {
  if (!Number.isFinite(epochMs)) {
    return reject("invalid-date", "Automation occurrence resolved to a non-finite instant.");
  }
  try {
    return new Date(epochMs).toISOString() as UtcTimestamp;
  } catch {
    return reject("invalid-date", "Automation occurrence resolved outside the UTC date range.");
  }
}

function decodeTrigger(input: AutomationTrigger): AutomationTrigger {
  try {
    return decodeAutomationTrigger(input);
  } catch {
    return reject("invalid-trigger", "Automation trigger failed strict validation.");
  }
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

interface LocalDateTimeParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function localDateTimeParts(epochMs: number, timeZone: string): LocalDateTimeParts {
  if (!isValidTimeZone(timeZone)) {
    return reject("invalid-time-zone", `Unknown IANA timezone: ${timeZone}`);
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "iso8601",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(epochMs));
  const values = new Map(
    parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]),
  );
  const year = values.get("year");
  const month = values.get("month");
  const day = values.get("day");
  const hour = values.get("hour");
  const minute = values.get("minute");
  const second = values.get("second");
  if ([year, month, day, hour, minute, second].some((value) => value === undefined)) {
    return reject("invalid-time-zone", "Timezone formatter returned incomplete local time parts.");
  }
  return {
    year: year as number,
    month: month as number,
    day: day as number,
    hour: hour as number,
    minute: minute as number,
    second: second as number,
  };
}

function localDateAsUtc(parts: Pick<LocalDateTimeParts, "year" | "month" | "day">): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

function localWallAsUtc(parts: LocalDateTimeParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

function offsetMinutesAt(epochMs: number, timeZone: string): number {
  const local = localDateTimeParts(epochMs, timeZone);
  return (localWallAsUtc(local) - epochMs) / MINUTE_MS;
}

function sameLocalMinute(epochMs: number, timeZone: string, desired: LocalDateTimeParts): boolean {
  const actual = localDateTimeParts(epochMs, timeZone);
  return (
    actual.year === desired.year &&
    actual.month === desired.month &&
    actual.day === desired.day &&
    actual.hour === desired.hour &&
    actual.minute === desired.minute &&
    actual.second === desired.second
  );
}

function sampledOffsetsAroundLocalWall(nominal: number, timeZone: string): ReadonlySet<number> {
  const offsets = new Set<number>();
  for (
    let hours = -LOCAL_OFFSET_SAMPLE_RADIUS_HOURS;
    hours <= LOCAL_OFFSET_SAMPLE_RADIUS_HOURS;
    hours += LOCAL_OFFSET_SAMPLE_STEP_HOURS
  ) {
    offsets.add(offsetMinutesAt(nominal + hours * 60 * MINUTE_MS, timeZone));
  }
  return offsets;
}

function possibleInstantsForLocalMinute(
  desired: LocalDateTimeParts,
  timeZone: string,
): ReadonlyArray<number> {
  const nominal = localWallAsUtc(desired);
  const offsets = sampledOffsetsAroundLocalWall(nominal, timeZone);
  const candidates = new Set<number>();
  for (const offset of offsets) {
    const candidate = nominal - offset * MINUTE_MS;
    if (sameLocalMinute(candidate, timeZone, desired)) candidates.add(candidate);
  }
  return [...candidates].sort((left, right) => left - right);
}

function firstInstantAfterForwardTransition(
  lowerBound: number,
  upperBound: number,
  beforeOffset: number,
  timeZone: string,
): number {
  let left = lowerBound;
  let right = upperBound;
  for (let iteration = 0; iteration < LOCAL_TRANSITION_SEARCH_ITERATIONS; iteration += 1) {
    if (left >= right) break;
    const midpoint = left + Math.floor((right - left) / 2);
    if (offsetMinutesAt(midpoint, timeZone) <= beforeOffset) {
      left = midpoint + 1;
    } else {
      right = midpoint;
    }
  }
  return right;
}

function resolveForwardGap(desired: LocalDateTimeParts, timeZone: string): number | undefined {
  const nominal = localWallAsUtc(desired);
  const offsets = sampledOffsetsAroundLocalWall(nominal, timeZone);

  const resolutions: Array<{ readonly instant: number; readonly probe: number }> = [];
  for (const offset of offsets) {
    // A local wall time maps to this nominal instant under the sampled offset.
    // Probe around that candidate, rather than around the unadjusted wall-clock
    // timestamp, so positive-offset zones are sampled on both sides of UTC DST
    // transitions as well.
    const transitionProbe = nominal - offset * MINUTE_MS;
    const beforeOffset = offsetMinutesAt(
      transitionProbe - LOCAL_TRANSITION_PROBE_HOURS * 60 * MINUTE_MS,
      timeZone,
    );
    const afterOffset = offsetMinutesAt(
      transitionProbe + LOCAL_TRANSITION_PROBE_HOURS * 60 * MINUTE_MS,
      timeZone,
    );
    if (afterOffset <= beforeOffset) continue;

    const instant = firstInstantAfterForwardTransition(
      transitionProbe - LOCAL_TRANSITION_PROBE_HOURS * 60 * MINUTE_MS,
      transitionProbe + LOCAL_TRANSITION_PROBE_HOURS * 60 * MINUTE_MS,
      beforeOffset,
      timeZone,
    );
    const resolved = localDateTimeParts(instant, timeZone);
    if (
      resolved.year < desired.year ||
      (resolved.year === desired.year && resolved.month < desired.month) ||
      (resolved.year === desired.year &&
        resolved.month === desired.month &&
        (resolved.day < desired.day ||
          (resolved.day === desired.day &&
            (resolved.hour < desired.hour ||
              (resolved.hour === desired.hour && resolved.minute < desired.minute)))))
    ) {
      continue;
    }
    resolutions.push({ instant, probe: transitionProbe });
  }
  resolutions.sort((left, right) => left.instant - right.instant || left.probe - right.probe);
  return resolutions[0]?.instant;
}

/**
 * Resolve one local wall-clock minute using the approved deterministic policy:
 * an ambiguous fold chooses the earlier instant; a gap shifts the wall time
 * forward by the transition gap (the first valid representation of that
 * scheduled local minute).
 */
function resolveLocalMinute(desired: LocalDateTimeParts, timeZone: string): number | undefined {
  const candidates = possibleInstantsForLocalMinute(desired, timeZone);
  if (candidates.length > 0) return candidates[0];

  const nominal = localWallAsUtc(desired);
  const transitionResolved = resolveForwardGap(desired, timeZone);
  if (transitionResolved !== undefined) return transitionResolved;

  // Historical timezone transitions can be more unusual than a one-hour gap.
  // The bounded scan remains deterministic and prevents an unsafe unbounded
  // search when timezone data is malformed.
  for (let minute = 1; minute <= 48 * 60; minute += 1) {
    const candidate = nominal + minute * MINUTE_MS;
    const actual = localDateTimeParts(candidate, timeZone);
    if (
      actual.year > desired.year ||
      (actual.year === desired.year && actual.month > desired.month) ||
      (actual.year === desired.year &&
        actual.month === desired.month &&
        (actual.day > desired.day ||
          (actual.day === desired.day &&
            (actual.hour > desired.hour ||
              (actual.hour === desired.hour && actual.minute >= desired.minute)))))
    ) {
      return candidate;
    }
  }
  return undefined;
}

function isoWeekday(nominalDateMs: number): number {
  const day = new Date(nominalDateMs).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Resolve a host-local date and minute with the same gap and fold rules as a weekly routine. */
export function resolveAutomationLocalMinute(
  value: string,
  timeZone: string,
): UtcTimestamp | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (match === null) return undefined;
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: 0,
  };
  const calendar = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute),
  );
  if (calendar.toISOString().slice(0, 16) !== value) return undefined;
  const resolved = resolveLocalMinute(parts, timeZone);
  return resolved === undefined ? undefined : (new Date(resolved).toISOString() as UtcTimestamp);
}

function nextLocalDate(
  localAfter: LocalDateTimeParts,
  dayOffset: number,
): {
  readonly dateMs: number;
  readonly year: number;
  readonly month: number;
  readonly day: number;
} {
  const dateMs = localDateAsUtc(localAfter) + dayOffset * DAY_MS;
  const date = new Date(dateMs);
  return {
    dateMs,
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export interface ResolveNextAutomationOccurrenceInput {
  readonly trigger: AutomationTrigger;
  readonly after: UtcTimestamp;
  /** Defaults to false: schedulers ask for the next strictly future instant. */
  readonly inclusive?: boolean;
}

export function resolveWeeklyLocalOccurrence(
  trigger: Extract<AutomationTrigger, { readonly kind: "weekly-local" }>,
  after: UtcTimestamp,
  inclusive = false,
): UtcTimestamp | undefined {
  const validated = decodeTrigger(trigger);
  if (validated.kind !== "weekly-local") {
    return reject("invalid-trigger", "Weekly resolver requires a weekly-local trigger.");
  }
  const afterMs = parseUtc(after);
  const localAfter = localDateTimeParts(afterMs, validated.timeZone);
  for (let dayOffset = 0; dayOffset <= LOCAL_SEARCH_DAYS; dayOffset += 1) {
    const date = nextLocalDate(localAfter, dayOffset);
    if (!validated.weekdays.some((weekday) => weekday === isoWeekday(date.dateMs))) continue;
    const [hourText, minuteText] = validated.localTime.split(":") as [string, string];
    const desired: LocalDateTimeParts = {
      year: date.year,
      month: date.month,
      day: date.day,
      hour: Number(hourText),
      minute: Number(minuteText),
      second: 0,
    };
    const resolved = resolveLocalMinute(desired, validated.timeZone);
    if (resolved === undefined) continue;
    if (resolved > afterMs || (inclusive && resolved === afterMs)) {
      return toUtcTimestamp(resolved);
    }
  }
  return undefined;
}

export function resolveNextAutomationOccurrence(
  input: ResolveNextAutomationOccurrenceInput,
): UtcTimestamp | undefined {
  const trigger = decodeTrigger(input.trigger);
  const afterMs = parseUtc(input.after);
  const inclusive = input.inclusive ?? false;
  switch (trigger.kind) {
    case "once": {
      const scheduledMs = parseUtc(trigger.scheduledAt);
      return scheduledMs > afterMs || (inclusive && scheduledMs === afterMs)
        ? trigger.scheduledAt
        : undefined;
    }
    case "interval": {
      const anchorMs = parseUtc(trigger.anchorAt);
      const intervalMs = trigger.intervalMinutes * MINUTE_MS;
      let occurrenceIndex = Math.ceil((afterMs - anchorMs) / intervalMs);
      if (!inclusive && anchorMs + occurrenceIndex * intervalMs <= afterMs) occurrenceIndex += 1;
      if (occurrenceIndex < 0) occurrenceIndex = 0;
      return toUtcTimestamp(anchorMs + occurrenceIndex * intervalMs);
    }
    case "weekly-local":
      return resolveWeeklyLocalOccurrence(trigger, input.after, inclusive);
    case "file-arrival":
    case "integration-event":
    case "thread-finished":
      return undefined;
  }
}

export interface BuildAutomationWeeklyResolutionInput {
  readonly trigger: Extract<AutomationTrigger, { readonly kind: "weekly-local" }>;
  readonly scheduledAt: UtcTimestamp;
  /** Bounded label for the timezone database that produced the resolution. */
  readonly timeZoneDatabase?: string;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Build the durable resolution evidence for one weekly-local occurrence. The
 * evidence makes replay deterministic even if timezone data later changes, so
 * the builder fails closed when the given instant is not the canonical
 * resolution of the trigger's local wall time under the approved DST policy
 * (fold chooses the earlier instant; a gap moves to the first valid instant).
 */
export function buildAutomationWeeklyResolution(
  input: BuildAutomationWeeklyResolutionInput,
): AutomationWeeklyResolution {
  const trigger = decodeTrigger(input.trigger);
  if (trigger.kind !== "weekly-local") {
    return reject("invalid-trigger", "Weekly resolution evidence requires a weekly-local trigger.");
  }
  const scheduledMs = parseUtc(input.scheduledAt);
  const local = localDateTimeParts(scheduledMs, trigger.timeZone);
  if (local.second !== 0) {
    return reject("invalid-date", "Weekly occurrences resolve on whole local minutes.");
  }
  if (!trigger.weekdays.some((weekday) => weekday === isoWeekday(localDateAsUtc(local)))) {
    return reject("invalid-date", "Weekly occurrence does not land on a configured weekday.");
  }

  const [hourText, minuteText] = trigger.localTime.split(":") as [string, string];
  const desired: LocalDateTimeParts = {
    year: local.year,
    month: local.month,
    day: local.day,
    hour: Number(hourText),
    minute: Number(minuteText),
    second: 0,
  };
  const candidates = possibleInstantsForLocalMinute(desired, trigger.timeZone);
  let resolution: AutomationWeeklyResolution["resolution"];
  if (candidates.length > 0) {
    if (scheduledMs !== candidates[0]) {
      return reject(
        "invalid-date",
        "Weekly occurrence is not the canonical earlier instant of its local minute.",
      );
    }
    resolution = candidates.length > 1 ? "fold-earlier" : "exact";
  } else {
    if (resolveLocalMinute(desired, trigger.timeZone) !== scheduledMs) {
      return reject(
        "invalid-date",
        "Weekly occurrence is not the first valid instant after the DST gap.",
      );
    }
    resolution = "gap-forward";
  }

  const resolvedLocalTime = `${twoDigits(local.hour)}:${twoDigits(local.minute)}`;
  if (resolution !== "gap-forward" && resolvedLocalTime !== trigger.localTime) {
    return reject("invalid-date", "Weekly occurrence does not match the trigger's local time.");
  }
  return {
    resolutionVersion: 1,
    timeZone: trigger.timeZone,
    timeZoneDatabase: input.timeZoneDatabase ?? "host-intl",
    resolvedAt: toUtcTimestamp(scheduledMs),
    resolvedLocalDate:
      `${local.year}-${twoDigits(local.month)}-${twoDigits(local.day)}` as AutomationLocalDate,
    resolvedLocalTime: resolvedLocalTime as AutomationLocalTime,
    utcOffsetMinutes: offsetMinutesAt(scheduledMs, trigger.timeZone),
    resolution,
  };
}

export function automationScheduledAtMatchesTrigger(
  trigger: AutomationTrigger,
  scheduledAt: UtcTimestamp,
): boolean {
  try {
    const dueMs = parseUtc(scheduledAt);
    return (
      resolveNextAutomationOccurrence({
        trigger,
        after: toUtcTimestamp(dueMs - 1),
        inclusive: true,
      }) === scheduledAt
    );
  } catch {
    return false;
  }
}

export function automationWeeklyResolutionMatchesTrigger(
  trigger: Extract<AutomationTrigger, { readonly kind: "weekly-local" }>,
  scheduledAt: UtcTimestamp,
  evidence: AutomationWeeklyResolution | undefined,
): boolean {
  if (
    evidence === undefined ||
    evidence.timeZone !== trigger.timeZone ||
    evidence.resolvedAt !== scheduledAt
  ) {
    return false;
  }
  try {
    const resolvedLocal = new Date(parseUtc(scheduledAt) + evidence.utcOffsetMinutes * MINUTE_MS);
    if (
      resolvedLocal.toISOString().slice(0, 10) !== evidence.resolvedLocalDate ||
      resolvedLocal.toISOString().slice(11, 16) !== evidence.resolvedLocalTime
    ) {
      return false;
    }
    const weekday = resolvedLocal.getUTCDay() || 7;
    if (!trigger.weekdays.some((value) => value === weekday)) return false;
    const [hourText, minuteText] = trigger.localTime.split(":");
    if (hourText === undefined || minuteText === undefined) return false;
    const triggerMinutes = Number(hourText) * 60 + Number(minuteText);
    const resolvedMinutes =
      Number(evidence.resolvedLocalTime.slice(0, 2)) * 60 +
      Number(evidence.resolvedLocalTime.slice(3, 5));
    return evidence.resolution === "gap-forward"
      ? resolvedMinutes >= triggerMinutes
      : evidence.resolvedLocalTime === trigger.localTime;
  } catch {
    return false;
  }
}

function recurringDueMatchesTrigger(
  trigger: Extract<AutomationTrigger, { readonly kind: "interval" | "weekly-local" }>,
  nextDueAt: UtcTimestamp,
  resolution: AutomationWeeklyResolution | undefined,
): boolean {
  if (trigger.kind === "weekly-local" && resolution !== undefined) {
    return automationWeeklyResolutionMatchesTrigger(trigger, nextDueAt, resolution);
  }
  return automationScheduledAtMatchesTrigger(trigger, nextDueAt);
}

export interface ReconcileMissedAutomationOccurrencesInput {
  readonly trigger: AutomationTrigger;
  readonly nextDueAt: UtcTimestamp | null;
  readonly now: UtcTimestamp;
  readonly policy: "skip" | "run-once";
  readonly cap?: number;
}

export type ReconcileMissedAutomationOccurrencesResult =
  | {
      readonly kind: "reconciled";
      readonly skipped: ReadonlyArray<UtcTimestamp>;
      readonly claimed: UtcTimestamp | undefined;
      readonly nextDueAt: UtcTimestamp | null;
    }
  | {
      readonly kind: "cap-exceeded";
      readonly reason: "missed-run-cap-exceeded";
      readonly examinedFrom: UtcTimestamp;
      readonly examinedThrough: UtcTimestamp;
      readonly nextDueAt: UtcTimestamp | null;
    };

function validateReconciliationCap(cap: number): number {
  if (!Number.isInteger(cap) || cap < 1 || cap > AUTOMATION_MAX_RECONCILIATION_CAP) {
    return reject(
      "unsafe-reconciliation-cap",
      `Automation missed-run cap must be an integer from 1 through ${AUTOMATION_MAX_RECONCILIATION_CAP}.`,
    );
  }
  return cap;
}

function enumerateMissedOccurrences(input: {
  readonly trigger: AutomationTrigger;
  readonly nextDueAt: UtcTimestamp;
  readonly now: UtcTimestamp;
  readonly limit: number;
}): ReadonlyArray<UtcTimestamp> {
  const nowMs = parseUtc(input.now);
  const occurrences: UtcTimestamp[] = [];
  let cursor = input.nextDueAt;
  for (let count = 0; count <= input.limit; count += 1) {
    const occurrence = resolveNextAutomationOccurrence({
      trigger: input.trigger,
      after: cursor,
      inclusive: true,
    });
    if (occurrence === undefined || parseUtc(occurrence) > nowMs) break;
    occurrences.push(occurrence);
    cursor = toUtcTimestamp(parseUtc(occurrence) + 1);
  }
  return occurrences;
}

export function reconcileMissedAutomationOccurrences(
  input: ReconcileMissedAutomationOccurrencesInput,
): ReconcileMissedAutomationOccurrencesResult {
  const cap = validateReconciliationCap(input.cap ?? AUTOMATION_DEFAULT_RECONCILIATION_CAP);
  const trigger = decodeTrigger(input.trigger);
  const nowMs = parseUtc(input.now);
  if (input.nextDueAt === null) {
    return { kind: "reconciled", skipped: [], claimed: undefined, nextDueAt: null };
  }
  const nextDueMs = parseUtc(input.nextDueAt);
  if (nextDueMs > nowMs) {
    return { kind: "reconciled", skipped: [], claimed: undefined, nextDueAt: input.nextDueAt };
  }
  const examined = enumerateMissedOccurrences({
    trigger,
    nextDueAt: input.nextDueAt,
    now: input.now,
    limit: cap,
  });
  if (examined.length > cap) {
    const bounded = examined.slice(0, cap);
    const nextDueAt = resolveNextAutomationOccurrence({ trigger, after: input.now });
    return {
      kind: "cap-exceeded",
      reason: "missed-run-cap-exceeded",
      examinedFrom: bounded[0]!,
      examinedThrough: bounded.at(-1)!,
      nextDueAt: nextDueAt ?? null,
    };
  }
  const latest = examined.at(-1);
  const claimed = input.policy === "run-once" ? latest : undefined;
  const skipped =
    input.policy === "run-once" && latest !== undefined ? examined.slice(0, -1) : examined;
  const nextDueAt = resolveNextAutomationOccurrence({ trigger, after: input.now });
  return { kind: "reconciled", skipped, claimed, nextDueAt: nextDueAt ?? null };
}

export interface ScheduledAutomationOccurrenceKeyInput {
  readonly automationId: AutomationId;
  readonly definitionRevision: number;
  readonly triggerKind: AutomationTriggerKind;
  readonly scheduledAt: UtcTimestamp;
}

export function buildScheduledAutomationOccurrenceKey(
  input: ScheduledAutomationOccurrenceKeyInput,
): AutomationOccurrenceKeyText {
  try {
    const automationId = decodeAutomationId(input.automationId);
    const definitionRevision = decodeAutomationDefinitionRevision(input.definitionRevision);
    const scheduledAt = toUtcTimestamp(parseUtc(input.scheduledAt));
    if (!["once", "interval", "weekly-local"].includes(input.triggerKind)) {
      return reject("invalid-trigger", "Scheduled occurrence trigger kind is unsupported.");
    }
    return `scheduled:${String(automationId)}:${definitionRevision}:${input.triggerKind}:${scheduledAt}` as AutomationOccurrenceKeyText;
  } catch (error) {
    if (error instanceof AutomationPolicyRejected) throw error;
    return reject("invalid-revision", "Scheduled occurrence identity is malformed.");
  }
}

export interface ManualAutomationOccurrenceKeyInput {
  readonly automationId: AutomationId;
  readonly definitionRevision: number;
  readonly runNowRequestId: AutomationRunNowRequestId;
}

export function buildManualAutomationOccurrenceKey(
  input: ManualAutomationOccurrenceKeyInput,
): AutomationOccurrenceKeyText {
  try {
    const automationId = decodeAutomationId(input.automationId);
    const definitionRevision = decodeAutomationDefinitionRevision(input.definitionRevision);
    const runNowRequestId = decodeAutomationRunNowRequestId(input.runNowRequestId);
    return `manual:${String(automationId)}:${definitionRevision}:${String(runNowRequestId)}` as AutomationOccurrenceKeyText;
  } catch (error) {
    if (error instanceof AutomationPolicyRejected) throw error;
    return reject("invalid-revision", "Manual occurrence identity is malformed.");
  }
}

const authorityRank: Record<AgentRunAuthority["executionPolicy"], number> = {
  plan: 0,
  "approval-gated": 1,
  "auto-accept-edits": 2,
  "full-access": 3,
};

function decodeAuthority(input: AgentRunAuthority, label: string): AgentRunAuthority {
  try {
    return decodeAgentRunAuthority(input);
  } catch {
    return reject("authority-widening", `${label} automation authority is malformed.`);
  }
}

function automationAuthorityProfileFitsExecutionProfile(
  authorityProfile: AutomationThreadDefinition["authorityProfile"],
  executionProfile: AutomationThreadDefinition["executionProfile"],
): boolean {
  const executionPolicyCeiling = authorityRank[executionProfile.executionPolicy];
  return (
    authorityRank[authorityProfile.requested.executionPolicy] <= executionPolicyCeiling &&
    authorityRank[authorityProfile.effective.executionPolicy] <= executionPolicyCeiling &&
    (executionProfile.permissionPersistence === "project-default" ||
      (authorityProfile.requested.permissionPersistence === "current-session" &&
        authorityProfile.effective.permissionPersistence === "current-session"))
  );
}

export interface IntersectAutomationAuthorityInput {
  readonly requested: AgentRunAuthority;
  readonly hostCapability: AgentRunAuthority;
  readonly modeProjectCeiling: AgentRunAuthority;
  readonly savedProfile: AgentRunAuthority;
  readonly providerCapability: AgentRunAuthority;
  readonly mode: FolderBoundRoute;
}

/**
 * Intersect all authority ceilings. The operation never grants a capability
 * and never replaces a rejected profile with a hidden fallback. A Full access
 * profile is kept: a routine runs at the level it was given.
 */
export function intersectAutomationAuthority(
  input: IntersectAutomationAuthorityInput,
): AgentRunAuthority {
  const requested = decodeAuthority(input.requested, "Requested");
  const host = decodeAuthority(input.hostCapability, "Host");
  const modeProject = decodeAuthority(input.modeProjectCeiling, "Mode/Project");
  const saved = decodeAuthority(input.savedProfile, "Saved profile");
  const provider = decodeAuthority(input.providerCapability, "Provider");
  if (input.mode !== THREAD_ROUTE.folder && input.mode !== THREAD_ROUTE.checkout) {
    return reject("unsupported-mode", "This automation requires access to a folder.");
  }
  const ceilings = [host, modeProject, saved, provider];
  const capabilityKeys = ["filesystem", "shell", "git", "network", "tools", "subagents"] as const;
  const effective: AgentRunAuthority = {
    filesystem: requested.filesystem && ceilings.every((ceiling) => ceiling.filesystem),
    // Work and Code share the shell and Git at the routine's level.
    shell: requested.shell && ceilings.every((ceiling) => ceiling.shell),
    git: requested.git && ceilings.every((ceiling) => ceiling.git),
    network: requested.network && ceilings.every((ceiling) => ceiling.network),
    tools: requested.tools && ceilings.every((ceiling) => ceiling.tools),
    subagents: requested.subagents && ceilings.every((ceiling) => ceiling.subagents),
    executionPolicy: ceilings.reduce<AgentRunAuthority["executionPolicy"]>(
      (current, ceiling) =>
        authorityRank[ceiling.executionPolicy] < authorityRank[current]
          ? ceiling.executionPolicy
          : current,
      requested.executionPolicy,
    ),
    permissionPersistence:
      requested.permissionPersistence === "project-default" &&
      ceilings.every((ceiling) => ceiling.permissionPersistence === "project-default")
        ? "project-default"
        : "current-session",
  };

  for (const key of capabilityKeys) {
    if (effective[key] && !requested[key]) {
      return reject("authority-widening", `Automation authority widened ${key}.`);
    }
  }
  return effective;
}

export const intersectAuthority = intersectAutomationAuthority;

export function isAutomationMutationAllowed(origin: AutomationOrigin): boolean {
  return origin.kind === "interactive";
}

/** A folder or checkout thread's turn that reads or asks about routines, as the host knows it. */
export interface RoutineAgentTurn {
  readonly threadId: string;
  readonly mode: FolderBoundRoute;
  readonly projectId: string;
  /**
   * The host runs this turn with nobody present: a routine's run, a
   * usage-limit resume, a child result delivered back.
   */
  readonly hostStarted: boolean;
  /** A checkout turn in Plan, which is read-only. */
  readonly plan: boolean;
}

/** The facts of one routine the routine policies read. */
export interface RoutineAgentRoutine {
  readonly id: string;
  readonly mode: string;
  readonly projectId: string;
  readonly lifecycle: AutomationThreadDefinition["lifecycle"];
  readonly originThreadId?: string | undefined;
}

/**
 * A thread's agent sees only the routines a thread like its own could have
 * made: the same Project in the same mode. Anything else reads as absent.
 */
export function isRoutineVisibleToTurn(
  routine: RoutineAgentRoutine,
  turn: RoutineAgentTurn,
): boolean {
  return routine.mode === turn.mode && routine.projectId === turn.projectId;
}

export type RoutineChangeRequestDecision =
  | { readonly kind: "allowed" }
  | {
      readonly kind: "refused";
      readonly reason:
        | "host-started-turn"
        | "plan-read-only"
        | "routine-unavailable"
        | "not-this-threads-routine"
        | "already-paused"
        | "already-archived"
        | "routine-finished";
      readonly message: string;
    };

/**
 * Whether a thread's agent may pause or archive a routine. Under Strict it
 * only asks: asking changes nothing, and the person's confirmation is their
 * own pause or archive. Outside Strict the host pauses or archives at once for
 * the turn's window. Either way it takes only a routine that is this thread's
 * own: one proposed or created from this thread, or the routine whose run
 * started this thread. A turn the host runs on its own is refused: nobody is
 * there to confirm, and it would be automation-origin execution pausing or
 * archiving a routine.
 */
export function decideRoutineChangeRequest(input: {
  readonly turn: RoutineAgentTurn;
  readonly routine: RoutineAgentRoutine | undefined;
  /** The routine whose run started this thread, read from the run journal. */
  readonly threadStartedByRoutineId?: string | undefined;
  readonly change: "pause" | "archive";
}): RoutineChangeRequestDecision {
  const { turn, routine, change } = input;
  if (turn.hostStarted) {
    return {
      kind: "refused",
      reason: "host-started-turn",
      message:
        "Nobody is here to confirm in a turn the host runs on its own, such as a routine's run. Report the run's result as needs-attention and say what should change instead.",
    };
  }
  if (turn.plan) {
    return {
      kind: "refused",
      reason: "plan-read-only",
      message: `Plan access is read-only and cannot ask to ${change} a routine. Describe it in the plan instead.`,
    };
  }
  if (routine === undefined || !isRoutineVisibleToTurn(routine, turn)) {
    return {
      kind: "refused",
      reason: "routine-unavailable",
      message: "No routine with that id is in this Project.",
    };
  }
  const own =
    routine.originThreadId === turn.threadId || routine.id === input.threadStartedByRoutineId;
  if (!own) {
    return {
      kind: "refused",
      reason: "not-this-threads-routine",
      message:
        "You can only ask about a routine proposed from this thread or one whose run started it. The person can change any other routine in Automations.",
    };
  }
  if (routine.lifecycle === "archived") {
    return {
      kind: "refused",
      reason: "already-archived",
      message: "That routine is already archived.",
    };
  }
  if (change === "pause" && routine.lifecycle === "paused") {
    return {
      kind: "refused",
      reason: "already-paused",
      message: "That routine is already paused.",
    };
  }
  if (change === "pause" && routine.lifecycle === "exhausted") {
    return {
      kind: "refused",
      reason: "routine-finished",
      message: "That one-time routine has already run; there is nothing left to pause.",
    };
  }
  return { kind: "allowed" };
}

export type RoutineRunResultDecision =
  | { readonly kind: "allowed" }
  | {
      readonly kind: "refused";
      readonly reason: "not-a-routine-run" | "run-unavailable" | "already-reported";
      readonly message: string;
    };

/**
 * Whether a turn may report its run's result. Only the turn the dispatcher
 * started for that run may, identified by the run the host handed it rather
 * than by anything the turn or its thread could claim, and only once per run.
 */
export function decideRoutineRunResultReport(input: {
  readonly threadId: string;
  /** The run the dispatcher started this turn for; absent for every other turn. */
  readonly dispatchedRun: { readonly automationId: string; readonly runId: string } | undefined;
  readonly run:
    | {
        readonly id: string;
        readonly automationId: string;
        readonly threadId?: string | undefined;
        readonly reported: boolean;
      }
    | undefined;
}): RoutineRunResultDecision {
  const { dispatchedRun, run } = input;
  if (dispatchedRun === undefined) {
    return {
      kind: "refused",
      reason: "not-a-routine-run",
      message: "Only the turn a routine's run started can report that run's result.",
    };
  }
  if (
    run === undefined ||
    run.id !== dispatchedRun.runId ||
    run.automationId !== dispatchedRun.automationId ||
    run.threadId !== input.threadId
  ) {
    return {
      kind: "refused",
      reason: "run-unavailable",
      message: "This run is no longer in the routine's history.",
    };
  }
  if (run.reported) {
    return {
      kind: "refused",
      reason: "already-reported",
      message: "This run's result is already reported; a run reports once.",
    };
  }
  return { kind: "allowed" };
}

export function canExhaustOnceAutomation(input: {
  readonly trigger: AutomationTrigger;
  readonly currentDefinitionRevision: number;
  readonly occurrenceDefinitionRevision: number;
  readonly currentOnceAt: UtcTimestamp;
  readonly occurrenceScheduledAt: UtcTimestamp;
  readonly terminal: boolean;
}): boolean {
  if (!input.terminal || input.trigger.kind !== "once") return false;
  if (input.currentDefinitionRevision !== input.occurrenceDefinitionRevision) return false;
  try {
    return (
      parseUtc(input.currentOnceAt) === parseUtc(input.occurrenceScheduledAt) &&
      parseUtc(input.trigger.scheduledAt) === parseUtc(input.occurrenceScheduledAt)
    );
  } catch {
    return false;
  }
}

export type AutomationRunNowDecision =
  | { readonly kind: "allowed" }
  | { readonly kind: "duplicate"; readonly runId: string }
  | {
      readonly kind: "active-conflict";
      readonly runId: string;
      readonly lifecycle: AutomationRunLifecycle;
    };

const ACTIVE_AUTOMATION_RUN_LIFECYCLES = new Set<AutomationRunLifecycle>([
  "queued",
  "awaiting-confirmation",
  "dispatching",
  "recovering-dispatch",
  "running",
  "waiting",
]);

/** True when the run still occupies its Automation's single active slot. */
export function isAutomationRunLifecycleActive(lifecycle: AutomationRunLifecycle): boolean {
  return ACTIVE_AUTOMATION_RUN_LIFECYCLES.has(lifecycle);
}

export function classifyAutomationRunNow(input: {
  readonly requestedRunNowRequestId: AutomationRunNowRequestId;
  readonly existing?: {
    readonly runId: string;
    readonly requestId: AutomationRunNowRequestId;
    readonly lifecycle: AutomationRunLifecycle;
  };
}): AutomationRunNowDecision {
  if (input.existing === undefined) return { kind: "allowed" };
  if (input.existing.requestId === input.requestedRunNowRequestId) {
    return { kind: "duplicate", runId: input.existing.runId };
  }
  if (ACTIVE_AUTOMATION_RUN_LIFECYCLES.has(input.existing.lifecycle)) {
    return {
      kind: "active-conflict",
      runId: input.existing.runId,
      lifecycle: input.existing.lifecycle,
    };
  }
  return { kind: "allowed" };
}

/** A quiet result parks the thread between runs. A person's Settle or Done still stops the schedule. */
export function automationThreadIsDone(thread: {
  readonly completedAt?: string | undefined;
  readonly settledBy?: string | undefined;
  readonly markedDoneAt?: string | undefined;
  readonly completionConfirmed?: boolean | undefined;
}): boolean {
  return (
    thread.completionConfirmed === true ||
    thread.markedDoneAt !== undefined ||
    (thread.completedAt !== undefined && thread.settledBy !== "quiet-automation")
  );
}

/** What the host knows, at fire time, of the thread a follow-up goes back to. */
export type AutomationFollowUpThreadFacts =
  | { readonly kind: "missing" }
  | {
      readonly kind: "present";
      readonly projectId: string;
      readonly archived: boolean;
      /** Work: a person marked it Done. Either mode: a person marked it Complete. */
      readonly done: boolean;
      /** A turn is running or being started in it. */
      readonly busy: boolean;
      readonly providerInstanceId: string;
      readonly modelId: string;
      /** Code only: the thread's own posture. */
      readonly executionPolicy?: string;
      /**
       * Code only: the thread's checkout was last seen unavailable: its folder
       * removed, its worktree cleaned up, or its Project rebound to another
       * folder, which leaves the thread's checkout unavailable for good. A
       * checkout not yet looked at again after a restart is not unavailable.
       */
      readonly checkoutUnavailable?: boolean;
    };

export type AutomationFollowUpDecision =
  | { readonly kind: "ready" }
  /** The thread is running a turn; the follow-up runs after it. */
  | { readonly kind: "waiting" }
  | {
      readonly kind: "blocked";
      readonly reason: AutomationBlockReason;
      readonly message: string;
    };

/**
 * Why a checkout thread whose checkout was last seen unavailable takes no
 * routine: the pause of one that runs there and the refusal to move one
 * there both say it.
 */
export const AUTOMATION_THREAD_FOLDER_UNREACHABLE =
  "The thread cannot reach its folder now: it was removed or cleaned up, or its Project now uses another folder";

/**
 * Whether a follow-up may send its turn into its thread now. Each check
 * refuses rather than adapts: the follow-up was confirmed for that thread as
 * it was, so a thread that has moved on is told nothing. A thread already
 * running a turn is waited on, not skipped: the person asked for the check,
 * and a skipped one is silently lost. Every refusal is decided before the
 * wait, so a thread that moved on while it was busy is still told nothing,
 * and the missed window bounds the wait at a day past the scheduled time.
 *
 * An in-thread routine (`inThread`) is the person's standing arrangement with
 * a thread they keep working in, so it follows the thread as it is now: the
 * person changed the thread's provider, model, or level themselves, and a
 * run goes on with them. Only a thread that is gone, archived, or done, or
 * whose folder is gone from this computer, stops it. Its `scheduledAt` is when the run was claimed, so the limit bounds how
 * long a run waits for a busy thread, not how late the host claimed it.
 */
export function decideAutomationFollowUp(input: {
  readonly projectId: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly scheduledAt: UtcTimestamp;
  readonly now: UtcTimestamp;
  readonly thread: AutomationFollowUpThreadFacts;
  /** Settings' `followUpLatenessLimitHours`; absent is the former fixed day. */
  readonly latenessLimitHours?: number;
  /** An in-thread routine rather than a follow-up. */
  readonly inThread?: boolean;
}): AutomationFollowUpDecision {
  const blocked = (reason: AutomationBlockReason, message: string): AutomationFollowUpDecision => ({
    kind: "blocked",
    reason,
    message,
  });
  const inThread = input.inThread === true;
  const subject = inThread ? "the run did not start" : "the follow-up did not run";
  const latenessHours = input.latenessLimitHours;
  const latenessText = latenessHours === undefined ? "a day" : `${String(latenessHours)} hours`;
  if (
    Date.parse(input.now) - Date.parse(input.scheduledAt) >
    (latenessHours === undefined
      ? AUTOMATION_FOLLOW_UP_MISSED_WINDOW_MS
      : latenessHours * 3_600_000)
  ) {
    return blocked(
      "follow-up-missed",
      inThread
        ? `The run waited more than ${latenessText} for its thread, so it was recorded as missed.`
        : `The follow-up was more than ${latenessText} late, so it was recorded as missed and did not run.`,
    );
  }
  const thread = input.thread;
  if (thread.kind === "missing" || thread.archived || thread.projectId !== input.projectId) {
    return blocked(
      "thread-unavailable",
      `The thread is gone, archived, or in another Project, so ${subject}.`,
    );
  }
  if (thread.done) {
    return blocked("thread-done", `The thread was settled, so ${subject}.`);
  }
  // Without it, every run would fail at launch while the routine stayed on;
  // paused, the person sees why and resumes it once the folder is back.
  if (thread.checkoutUnavailable === true) {
    return blocked("thread-unavailable", `${AUTOMATION_THREAD_FOLDER_UNREACHABLE}, so ${subject}.`);
  }
  if (inThread) return thread.busy ? { kind: "waiting" } : { kind: "ready" };
  if (thread.providerInstanceId !== input.providerInstanceId || thread.modelId !== input.modelId) {
    return blocked(
      "execution-profile-mismatch",
      "The thread's provider or model changed since the follow-up was set, so it did not run.",
    );
  }
  if (thread.busy) return { kind: "waiting" };
  return { kind: "ready" };
}

export function validateAutomationDefinition(
  input: AutomationThreadDefinition,
): AutomationThreadDefinition {
  let definition: AutomationThreadDefinition;
  try {
    definition = decodeAutomationThreadDefinition(input);
  } catch {
    return reject("invalid-definition", "Automation definition failed strict validation.");
  }
  if (definition.mode !== definition.binding.kind) {
    return reject("binding-mismatch", "Automation mode and binding mode must match exactly.");
  }
  if (
    definition.binding.hostId !== definition.hostId ||
    definition.binding.projectId !== definition.projectId ||
    definition.binding.projectVersion !== definition.projectVersion
  ) {
    return reject(
      "binding-mismatch",
      "Automation binding must name the exact host and Project revision.",
    );
  }
  if (
    definition.executionProfile.hostId !== definition.hostId ||
    definition.executionProfile.mode !== definition.mode ||
    definition.executionProfile.projectId !== definition.projectId
  ) {
    return reject(
      "profile-mismatch",
      "Automation execution profile is bound to a different scope.",
    );
  }
  if (
    definition.deliveryTarget.mode !== definition.mode ||
    definition.deliveryTarget.confirmed !== true
  ) {
    return reject("delivery-target-invalid", "Confirm the automation settings for this mode.");
  }
  if (
    definition.lifecycle === "enabled" &&
    (definition.blockedReason !== undefined || definition.blockedRunId !== undefined)
  ) {
    return reject(
      "invalid-definition",
      "Enabled automations cannot retain a validation block reason.",
    );
  }
  if (
    definition.lifecycle === "enabled" &&
    (definition.trigger.kind === "file-arrival" ||
    definition.trigger.kind === "integration-event" ||
    definition.trigger.kind === "thread-finished"
      ? definition.nextDueAt !== null
      : definition.trigger.kind === "once"
        ? definition.nextDueAt !== definition.trigger.scheduledAt
        : definition.nextDueAt === null ||
          !recurringDueMatchesTrigger(
            definition.trigger,
            definition.nextDueAt,
            definition.nextDueResolution,
          ))
  ) {
    return reject(
      "invalid-definition",
      definition.trigger.kind === "once"
        ? "Enabled once automations must retain their configured due instant."
        : "Enabled recurring automations must retain a due occurrence.",
    );
  }
  if (
    !automationAuthorityProfileFitsExecutionProfile(
      definition.authorityProfile,
      definition.executionProfile,
    )
  ) {
    return reject(
      "authority-widening",
      "Automation authority cannot exceed the selected execution profile.",
    );
  }
  const authorityKeys = ["filesystem", "shell", "git", "network", "tools", "subagents"] as const;
  for (const key of authorityKeys) {
    if (definition.authorityProfile.effective[key] && !definition.authorityProfile.requested[key]) {
      return reject("authority-widening", `Automation authority widened ${key}.`);
    }
  }
  if (
    definition.authorityProfile.requested.permissionPersistence === "current-session" &&
    definition.authorityProfile.effective.permissionPersistence === "project-default"
  ) {
    return reject(
      "authority-widening",
      "Automation authority cannot widen permission persistence beyond the requested profile.",
    );
  }
  if (
    authorityRank[definition.authorityProfile.effective.executionPolicy] >
    authorityRank[definition.authorityProfile.requested.executionPolicy]
  ) {
    return reject("authority-widening", "Automation authority cannot widen execution policy.");
  }
  if (
    (definition.lifecycle === "archived" || definition.lifecycle === "exhausted") &&
    definition.nextDueAt !== null
  ) {
    return reject(
      "invalid-definition",
      "Archived and exhausted automations cannot retain a due occurrence.",
    );
  }
  return definition;
}

/**
 * How a routine a thread's agent sets up comes to exist. `create-active`
 * creates it at once, enabled, with no card; `create-paused` creates it
 * paused in its first journaled event, to run only after the person enables
 * it; `ask-on-card` waits for the person's confirmation in the thread.
 *
 * A routine the person's own message asked for is created active at every
 * level outside Plan (maintainer decision, 2026-11-25): created paused, it
 * never ran until the person found it in Automations and enabled what
 * they had already asked for. Octant's own tools show no card outside Strict
 * (maintainer decision, 2026-12-07), so outside Strict the agent's own
 * suggestion skips the card at every level and starts paused, unless the turn
 * runs at Full access and the person's Settings start agent-created routines
 * active there (the switch is named for Full access), and a follow-up or
 * a finish wait is created as a confirmed card would create it. A turn in
 * Plan changes nothing, so it asks. Under Strict below Full access the
 * agent's own suggestion waits for the card, and a follow-up and a finish
 * wait ask at every level.
 *
 * That the person asked is the agent's own word, which the host cannot check.
 * On a thread that read outside content it is not believed, since a page the
 * agent read can tell it to claim so: the routine is then decided as the
 * agent's own suggestion is. Under Strict the word starts nothing either: a
 * routine the person asked for is created paused, and one at Full access
 * starts enabled only on the Settings choice, as before that decision.
 *
 * A routine the agent repeats in its own thread is created at once with no
 * card at every level (maintainer decision, 2026-12-07), whoever asked for it
 * and whatever the thread read: each run is a turn in that thread at the
 * level of the turn that set it up, so it can do nothing that turn could not.
 * Plan changes nothing, so it refuses; Strict, the person's Settings
 * choice to confirm such routines, and a turn whose level cannot be read,
 * wait for the card. At Full access it
 * starts paused when the person's Settings keep agent routines paused there.
 */
export function decideRoutineFromAgent(input: {
  readonly requestedByPerson: boolean;
  readonly followUp: boolean;
  /** A recurring routine whose every run is a turn in the agent's own thread. */
  readonly inThread?: boolean;
  /** Settings' "Confirm automations an agent repeats in its own thread"; absent is off. */
  readonly inThreadWaitsForCard?: boolean;
  /** A wait-on-thread proposal; under Strict it waits on the person's card at every level. */
  readonly finishWait?: boolean;
  /** A Chat routine: its runs take no level, so none is there to read. */
  readonly runsWithoutLevel?: boolean;
  /** The posture the turn runs at when the call is made, not the thread's stored level. */
  readonly posture: "full-access" | "auto-accept-edits" | "approval-gated" | "plan" | undefined;
  /**
   * Settings' "Start agent-created automations active at Full access". On, a
   * routine the agent suggested while its turn runs at Full access starts
   * enabled; off or absent, or below Full access, it starts paused.
   */
  readonly startActiveAtFullAccess?: boolean;
  /** Strict as the host resolves it for the thread; a caller that cannot tell passes true. */
  readonly strict: boolean;
  /** The thread is marked as having read outside content; a caller that cannot tell passes true. */
  readonly readOutsideContent: boolean;
}): "create-active" | "create-paused" | "ask-on-card" | "refused-in-plan" {
  if (input.inThread === true && !input.followUp && input.finishWait !== true) {
    if (input.posture === "plan") return "refused-in-plan";
    // A level that cannot be read is not stored, so the routine would follow
    // whatever level its thread is raised to: the person decides on the card.
    if (
      input.strict ||
      input.inThreadWaitsForCard === true ||
      (input.posture === undefined && input.runsWithoutLevel !== true)
    )
      return "ask-on-card";
    return input.posture === "full-access" && input.startActiveAtFullAccess !== true
      ? "create-paused"
      : "create-active";
  }
  if (input.posture === "plan") return "ask-on-card";
  const startsActive = input.posture === "full-access" && input.startActiveAtFullAccess === true;
  if (input.strict) {
    if (input.followUp || input.finishWait === true) return "ask-on-card";
    if (startsActive) return "create-active";
    return input.requestedByPerson || input.posture === "full-access"
      ? "create-paused"
      : "ask-on-card";
  }
  // A level that cannot be read asks, as it did before this rule.
  // Chat has no guardrail level, so its follow-up chip stays.
  if (input.followUp || input.finishWait === true) {
    return input.posture === undefined || input.runsWithoutLevel === true
      ? "ask-on-card"
      : "create-active";
  }
  if (input.requestedByPerson && !input.readOutsideContent) return "create-active";
  if (input.posture === undefined) return "ask-on-card";
  return startsActive ? "create-active" : "create-paused";
}

/**
 * How an agent's call creates or edits an event trigger (maintainer decision,
 * 2026-12-07: no card at any level but Plan, which is refused, and Strict,
 * which asks). Whether the person asked, and whether the thread read outside
 * content, change nothing here. A turn whose level cannot be read asks, as
 * the routine tools do, because Plan cannot then be ruled out. A new routine
 * is created active, except at Full access when the person's Settings keep a
 * routine an agent creates there paused. A new one waits for the person's card
 * whatever this says, since only they may set up what starts an automation from
 * outside; for it, this says only whether it starts active.
 */
export function decideEventTriggerFromAgent(input: {
  /** The posture the turn runs at when the call is made. */
  readonly posture: "full-access" | "auto-accept-edits" | "approval-gated" | "plan" | undefined;
  /** Strict as the host resolves it for the thread; a caller that cannot tell passes true. */
  readonly strict: boolean;
  /** Settings' "Start agent-created automations active at Full access"; absent is off. */
  readonly startActiveAtFullAccess?: boolean;
}): "create-active" | "create-paused" | "ask-on-card" | "refused-in-plan" {
  if (input.posture === "plan") return "refused-in-plan";
  if (input.strict || input.posture === undefined) return "ask-on-card";
  return input.posture === "full-access" && input.startActiveAtFullAccess !== true
    ? "create-paused"
    : "create-active";
}

/** Whether this principal is the one that reviewed the held batch. */
export function automationFileSourceReviewedBy(
  review: AutomationFileSourceReview,
  principal: AutomationClientPrincipal | AutomationAuthorPrincipal,
): boolean {
  if ("reviewedDevice" in review)
    return (
      principal.kind === "remote-device" &&
      String(principal.hostId) === String(review.reviewedDevice.hostId) &&
      String(principal.deviceId) === String(review.reviewedDevice.deviceId) &&
      principal.credentialGeneration === review.reviewedDevice.credentialGeneration &&
      String(principal.sessionId) === String(review.reviewedDevice.sessionId)
    );
  return (
    principal.kind === "local-window" &&
    String(principal.windowId) === review.reviewedWindowId &&
    principal.capabilityGeneration === review.reviewedCapabilityGeneration
  );
}

/** A level a routine's runs take, or `unknown` where it cannot be read now. */
export type RoutineRunLevel = FolderThreadAccess | "unknown";

/**
 * The level a routine's runs execute at, read now: its stored level when it
 * has one, in new threads or in a thread. With none, a routine in a thread
 * takes the thread's level (its Project's level does not reach a run there),
 * one opted into its Project's level takes that Project's new-thread level,
 * and one in new threads asks first (a Work routine accepts edits when its
 * captured authority does). A Plan thread narrows any run to Plan, which is
 * never above anything, so it is left out. A level the host cannot read is
 * `unknown`, never assumed narrow.
 */
export function routineRunLevels(input: {
  readonly routine: {
    readonly mode: AutomationThreadDefinition["mode"];
    readonly targetPolicy: AutomationThreadDefinition["targetPolicy"];
    readonly runLevel?: AutomationThreadDefinition["runLevel"];
    readonly projectLevel?: AutomationThreadDefinition["projectLevel"];
    /** The routine's captured authority, `authorityProfile.effective.executionPolicy`. */
    readonly capturedExecutionPolicy: AgentRunAuthority["executionPolicy"];
  };
  /** The level of the thread an in-thread routine runs in. */
  readonly threadLevel?: FolderThreadAccess | undefined;
  /** The level the routine's Project's new threads start at. */
  readonly projectLevel?: FolderThreadAccess | undefined;
}): ReadonlyArray<RoutineRunLevel> {
  const { routine } = input;
  if (routine.targetPolicy === "same-thread") {
    return routine.runLevel !== undefined && routine.projectLevel !== "opted-in"
      ? [routine.runLevel]
      : [input.threadLevel ?? "unknown"];
  }
  if (routine.projectLevel === "opted-in") return [input.projectLevel ?? "unknown"];
  if (routine.runLevel !== undefined) return [routine.runLevel];
  return [
    routine.mode === THREAD_ROUTE.folder && routine.capturedExecutionPolicy === "auto-accept-edits"
      ? "auto-accept-edits"
      : "ask-first",
  ];
}

/**
 * Whether any level a routine's runs take is above the caller's own, so an
 * agent at that level changing what a run does or where it runs would set
 * work going above it: such a change asks the person (maintainer decision,
 * 2026-12-08). A level that cannot be read counts as above. Auto and Accept
 * edits are not within each other.
 */
export function routineRunsAboveCaller(input: {
  readonly levels: ReadonlyArray<RoutineRunLevel>;
  readonly caller: FolderThreadAccess;
}): boolean {
  return input.levels.some(
    (level) => level === "unknown" || !folderThreadAccessWithin(level, input.caller),
  );
}

/** A run level as the person reads it on a card or refusal. */
export function routineRunLevelName(level: RoutineRunLevel): string {
  return level === "unknown" ? "a level this computer cannot read now" : accessLevelName(level);
}

/**
 * A trigger with a webhook routine's endpoint left out. The endpoint names
 * the routine's public URL, which a caller below the level the routine's
 * runs take is not shown (maintainer decision, 2026-12-08). Every other
 * trigger comes back unchanged.
 */
export function triggerWithoutWebhookEndpoint(trigger: AutomationTrigger): AutomationTrigger {
  if (
    trigger.kind !== "integration-event" ||
    trigger.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID
  )
    return trigger;
  const { [AUTOMATION_WEBHOOK_ENDPOINT_FILTER]: _endpoint, ...filters } = trigger.filters;
  return { ...trigger, filters };
}
