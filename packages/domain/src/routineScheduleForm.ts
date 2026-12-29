import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  DEFAULT_AUTOMATION_FILE_START_LIMIT,
  type AutomationEventSourceChoice,
  type AutomationMissedRunPolicy,
  type AutomationThreadFinishedTrigger,
  type AutomationTrigger,
} from "@octant/contracts";
import type { AutomationTriggerFormValue } from "./automationCenterModel";
import { localInputFromUtcInstant, utcInstantFromLocalInput } from "./localDateTime";
import { withWebhookConditionEdits, type WebhookConditionEdits } from "./webhookConditionForm";

/**
 * The schedule and missed-run choices of an automation as a person enters
 * them. The Automation Center editor, the form a thread's Environment opens and
 * the phone's editor share them, so a schedule reads and validates the same
 * wherever a person sets one.
 */
export interface RoutineScheduleFormState {
  readonly integrationId: string;
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly sourceIdentity: string;
  readonly eventFilters: Readonly<Record<string, string>>;
  /** The Webhook conditions the person changed as rows; `eventFilters` keeps the stored text beside them. */
  readonly conditionEdits: WebhookConditionEdits;
  readonly pollMinutes: string;
  readonly kind: AutomationTriggerFormValue["kind"];
  readonly onceLocal: string;
  readonly anchorLocal: string;
  readonly intervalMinutes: string;
  readonly weekdays: ReadonlySet<number>;
  readonly localTime: string;
  readonly timeZone: string;
  readonly fileDirectory: string;
  readonly fileExtensions: string;
  readonly fileExclusions: string;
  readonly settleSeconds: string;
  readonly automaticStartLimit: string;
  /** Events that may wait before the routine needs Review; empty means no limit. */
  readonly pendingLimit: string;
}

/** The days a weekly schedule offers, Monday first as ISO numbers them. */
export const ROUTINE_WEEKDAY_OPTIONS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
] as const;

/** The zones this runtime can name; empty where it cannot list them. */
export function supportedTimeZones(): readonly string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
}

export function initialRoutineScheduleState(
  initial: AutomationTrigger | undefined,
  defaults: Partial<RoutineScheduleFormState> = {},
): RoutineScheduleFormState {
  const base: RoutineScheduleFormState = {
    integrationId: "",
    sourceId: "",
    sourceLabel: "",
    sourceIdentity: "",
    eventFilters: {},
    conditionEdits: {},
    pollMinutes: "1",
    kind: "once",
    fileDirectory: "",
    fileExtensions: "",
    fileExclusions: "",
    settleSeconds: "5",
    automaticStartLimit: String(DEFAULT_AUTOMATION_FILE_START_LIMIT),
    pendingLimit: "",
    onceLocal: "",
    anchorLocal: "",
    intervalMinutes: "60",
    weekdays: new Set<number>(),
    localTime: "09:00",
    timeZone: "",
    ...defaults,
  };
  if (initial === undefined) return base;
  switch (initial.kind) {
    case "integration-event":
      return {
        ...base,
        kind: initial.kind,
        integrationId: initial.integrationId,
        sourceId: initial.sourceId,
        sourceLabel: initial.sourceLabel ?? "",
        sourceIdentity: initial.sourceIdentity ?? "",
        eventFilters: initial.filters,
        pollMinutes: String(initial.pollMinutes),
        automaticStartLimit:
          initial.automaticStartLimit === undefined ? "" : String(initial.automaticStartLimit),
        pendingLimit: initial.pendingLimit === undefined ? "" : String(initial.pendingLimit),
      };
    case "file-arrival":
      return {
        ...base,
        kind: "file-arrival",
        fileDirectory: initial.directory,
        fileExtensions: initial.includeExtensions.join(", "),
        fileExclusions: initial.excludeDirectories.join(", "),
        settleSeconds: String(initial.settleSeconds),
        automaticStartLimit: String(initial.automaticStartLimit),
      };
    case "once":
      return {
        ...base,
        kind: "once",
        onceLocal: localInputFromUtcInstant(initial.scheduledAt),
      };
    case "interval":
      return {
        ...base,
        kind: "interval",
        anchorLocal: localInputFromUtcInstant(initial.anchorAt),
        intervalMinutes: String(initial.intervalMinutes),
      };
    case "weekly-local":
      return {
        ...base,
        kind: "weekly-local",
        weekdays: new Set(initial.weekdays),
        localTime: initial.localTime,
        timeZone: initial.timeZone,
      };
    case "thread-finished":
      return base;
  }
}

export function routineScheduleFormValue(
  trigger: RoutineScheduleFormState,
): AutomationTriggerFormValue {
  switch (trigger.kind) {
    case "integration-event":
      return {
        kind: "integration-event",
        integrationId: trigger.integrationId,
        sourceId: trigger.sourceId,
        filters: withWebhookConditionEdits(trigger.eventFilters, trigger.conditionEdits),
        pollMinutes: Number(trigger.pollMinutes),
        // An empty field is no limit.
        ...(trigger.automaticStartLimit.trim() === ""
          ? {}
          : { automaticStartLimit: Number(trigger.automaticStartLimit) }),
        ...(trigger.pendingLimit.trim() === ""
          ? {}
          : { pendingLimit: Number(trigger.pendingLimit) }),
        ...(trigger.sourceIdentity === "" ? {} : { sourceIdentity: trigger.sourceIdentity }),
        ...(trigger.sourceLabel === "" ? {} : { sourceLabel: trigger.sourceLabel }),
      };
    case "file-arrival":
      return {
        kind: "file-arrival",
        directory: trigger.fileDirectory.trim(),
        includeExtensions: trigger.fileExtensions
          .split(",")
          .map((value) => value.trim().toLowerCase().replace(/^\./, ""))
          .filter((value) => value !== ""),
        excludeDirectories: trigger.fileExclusions
          .split(",")
          .map((value) => value.trim())
          .filter((value) => value !== ""),
        settleSeconds: Number(trigger.settleSeconds),
        automaticStartLimit: Number(trigger.automaticStartLimit),
      };
    case "once":
      return { kind: "once", scheduledAt: utcInstantFromLocalInput(trigger.onceLocal) ?? "" };
    case "interval":
      return {
        kind: "interval",
        anchorAt: utcInstantFromLocalInput(trigger.anchorLocal) ?? "",
        intervalMinutes: Number(trigger.intervalMinutes),
      };
    case "weekly-local":
      return {
        kind: "weekly-local",
        weekdays: [...trigger.weekdays],
        localTime: trigger.localTime,
        timeZone: trigger.timeZone.trim(),
      };
  }
}

/**
 * The trigger a saved form stands for. A wait on another thread is fixed when
 * it is set up and no form offers it, so an edit hands back the one it had.
 */
export function routineTriggerToSave(
  initial: AutomationTrigger | undefined,
  form: RoutineScheduleFormState,
): AutomationTriggerFormValue | AutomationThreadFinishedTrigger {
  return initial?.kind === "thread-finished" ? initial : routineScheduleFormValue(form);
}

export interface RoutineScheduleKindOption {
  readonly id: RoutineScheduleFormState["kind"];
  readonly label: string;
}

const SCHEDULE_KIND_LABELS: Readonly<Record<RoutineScheduleFormState["kind"], string>> = {
  once: "Run once",
  interval: "Repeat on an interval",
  "weekly-local": "Weekly on chosen days",
  "file-arrival": "When files arrive or change",
  "integration-event": "When an integration event arrives",
};

/** The ways to start a run that a form offers, in the order it lists them. */
export function routineScheduleKindOptions(offers: {
  readonly fileArrivals: boolean;
  readonly integrationEvents: boolean;
}): ReadonlyArray<RoutineScheduleKindOption> {
  const kinds: ReadonlyArray<RoutineScheduleFormState["kind"]> = [
    "once",
    "interval",
    "weekly-local",
    ...(offers.fileArrivals ? (["file-arrival"] as const) : []),
    ...(offers.integrationEvents ? (["integration-event"] as const) : []),
  ];
  return kinds.map((id) => ({ id, label: SCHEDULE_KIND_LABELS[id] }));
}

/** What a form offers for runs missed while the host was away. */
export function routineMissedRunOptions(kind: RoutineScheduleFormState["kind"]): ReadonlyArray<{
  readonly id: AutomationMissedRunPolicy;
  readonly label: string;
}> {
  const files = kind === "file-arrival";
  return [
    { id: "skip", label: files ? "Skip net changes after a coverage gap" : "Skip missed runs" },
    {
      id: "run-once",
      label: files
        ? "Run one surviving final-state batch after a gap"
        : "Run the newest missed occurrence once",
    },
  ];
}

/**
 * Whether Missed runs decides anything for this trigger. The Webhook source's
 * deliveries wait for the host while it is away, so no look of it finds a gap
 * and the choice is never read.
 */
export function routineMissedRunsApply(trigger: {
  readonly kind: string;
  readonly integrationId?: string;
}): boolean {
  return !(
    trigger.kind === "integration-event" &&
    trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID
  );
}

/** One event source among the host's own, as a form's option id. */
export function routineEventSourceKey(
  source: Pick<AutomationEventSourceChoice, "integrationId" | "sourceId">,
): string {
  return JSON.stringify([source.integrationId, source.sourceId]);
}

/** The form after a person picks an event source: that source's defaults, and no filter of the last one. */
export function withRoutineEventSource(
  state: RoutineScheduleFormState,
  source: AutomationEventSourceChoice,
): RoutineScheduleFormState {
  return {
    ...state,
    integrationId: source.integrationId,
    sourceId: source.sourceId,
    sourceLabel: source.label,
    sourceIdentity: "",
    eventFilters: {},
    conditionEdits: {},
    // A source that reads back starts every new event; others keep the
    // allowance of eight.
    automaticStartLimit: source.readsBack === true ? "" : "8",
    pendingLimit: "",
  };
}

/**
 * A Webhook condition (`when-2`) shows once the one before it is filled, so
 * the conditions open as one empty field. Every other field, of this
 * source or any other, shows as it always has.
 */
export function routineEventFieldShown(
  source: Pick<AutomationEventSourceChoice, "integrationId">,
  id: string,
  values: Readonly<Record<string, string>>,
): boolean {
  if (source.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID) return true;
  if (!id.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX)) return true;
  const index = Number(id.slice(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX.length));
  if (!Number.isInteger(index) || index <= 1 || (values[id] ?? "") !== "") return true;
  return (values[`${AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX}${index - 1}`] ?? "").trim() !== "";
}

/** The note of the option a field holds, while it still has something to say. */
export function routineEventFieldNote(
  field: AutomationEventSourceChoice["fields"][number],
  values: Readonly<Record<string, string>>,
): string | undefined {
  const note = field.options?.find((option) => option.value === (values[field.id] ?? ""))?.note;
  if (note === undefined) return undefined;
  return note.untilFilled === undefined || (values[note.untilFilled] ?? "").trim() === ""
    ? note.text
    : undefined;
}

/**
 * What a run can open at the source it watches, so that it starts the next run
 * itself. Only pull and merge requests have a switch that holds them.
 */
export function routineEventOwnItem(
  source: AutomationEventSourceChoice | undefined,
  values: Readonly<Record<string, string>>,
): "issue" | "pull-request" | "merge-request" | undefined {
  const has = (id: string) => source?.fields.some((field) => field.id === id) === true;
  if (has("hold-own-merge-requests")) return "merge-request";
  if (!has("hold-own-pull-requests")) return undefined;
  const kind = values.kind?.trim();
  return kind === "pull-requests" ? "pull-request" : kind === "issues" ? "issue" : undefined;
}

/** The field each kind of own item is about, which its note stands under. */
export const ROUTINE_OWN_ITEM_FIELDS = {
  issue: "kind",
  "pull-request": "hold-own-pull-requests",
  "merge-request": "hold-own-merge-requests",
} as const;

/** How many events may wait before review when the person sets no number: unknown until the choices load. */
export function routineWaitingEventsPlaceholder(
  source: AutomationEventSourceChoice | undefined,
): string {
  if (source === undefined) return "";
  return source.readsBack === true ? "No limit" : "32";
}
