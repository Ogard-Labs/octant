import {
  DEFAULT_AUTOMATION_FILE_START_LIMIT,
  MAX_AUTOMATION_INTERVAL_MINUTES,
  MIN_AUTOMATION_INTERVAL_MINUTES,
  type AutomationEventSourceChoice,
  type AutomationMissedRunPolicy,
  type AutomationTrigger,
} from "@octant/contracts";
import { useId } from "react";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { RoutineFileArrivalFields } from "./RoutineFileArrivalFields";
import { RoutineEventFields } from "./RoutineEventFields";
import type { AutomationTriggerFormValue } from "./automationCenterModel";

/**
 * The schedule and missed-run fields of a routine, shared by the Automation
 * Center editor and the form a thread's Environment opens, so a schedule reads
 * and validates the same wherever a person sets one.
 */
export interface RoutineScheduleFormState {
  readonly integrationId: string;
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly sourceIdentity: string;
  readonly eventFilters: Readonly<Record<string, string>>;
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

export function utcInstantFromLocalInput(value: string): string | undefined {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

export function localInputFromUtcInstant(instant: string): string {
  const date = new Date(instant);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

const weekdayOptions = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
] as const;

function supportedTimeZones(): readonly string[] {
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
        filters: trigger.eventFilters,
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

export function RoutineScheduleFields(props: {
  readonly fileMode?: "work" | "code";
  readonly allowIntegrationEvents?: boolean;
  readonly eventSources?: ReadonlyArray<AutomationEventSourceChoice>;
  readonly allowFileArrivals?: boolean;
  /** Set to false when a one-time run is not allowed, with the reason it is not. */
  readonly onceUnavailableReason?: string;
  readonly trigger: RoutineScheduleFormState;
  readonly onTriggerChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly onMissedRunPolicyChange: (policy: AutomationMissedRunPolicy) => void;
}) {
  const { trigger, onTriggerChange: setTrigger } = props;
  const ids = {
    schedule: useId(),
    onceAt: useId(),
    anchorAt: useId(),
    interval: useId(),
    time: useId(),
    timeZone: useId(),
    timeZoneList: useId(),
    missed: useId(),
  };
  return (
    <>
      <div className="automation-editor__field">
        <label htmlFor={ids.schedule}>Schedule</label>
        <OctantSelectField
          className="select"
          id={ids.schedule}
          onValueChange={(value) =>
            setTrigger((previous) => ({
              ...previous,
              kind: value as RoutineScheduleFormState["kind"],
            }))
          }
          options={[
            props.onceUnavailableReason === undefined
              ? { id: "once", label: "Run once" }
              : {
                  id: "once",
                  label: "Run once",
                  disabled: true,
                  disabledReason: props.onceUnavailableReason,
                },
            { id: "interval", label: "Repeat on an interval" },
            { id: "weekly-local", label: "Weekly on chosen days" },
            ...(props.allowFileArrivals
              ? [{ id: "file-arrival", label: "When files arrive or change" }]
              : []),
            ...(props.allowIntegrationEvents
              ? [{ id: "integration-event", label: "When an integration event arrives" }]
              : []),
          ]}
          value={trigger.kind}
        />
      </div>

      {trigger.kind === "integration-event" && props.allowIntegrationEvents ? (
        <RoutineEventFields
          trigger={trigger}
          sources={props.eventSources ?? []}
          onChange={setTrigger}
        />
      ) : null}

      {trigger.kind === "file-arrival" && props.allowFileArrivals ? (
        <RoutineFileArrivalFields
          trigger={trigger}
          onChange={setTrigger}
          {...(props.fileMode === undefined ? {} : { mode: props.fileMode })}
        />
      ) : null}

      {trigger.kind === "once" ? (
        <div className="automation-editor__field">
          <label htmlFor={ids.onceAt}>Run at</label>
          <OctantInput
            className="input"
            id={ids.onceAt}
            onChange={(event) =>
              setTrigger((previous) => ({ ...previous, onceLocal: event.target.value }))
            }
            type="datetime-local"
            value={trigger.onceLocal}
          />
        </div>
      ) : null}

      {trigger.kind === "interval" ? (
        <>
          <div className="automation-editor__field">
            <label htmlFor={ids.anchorAt}>Starts at</label>
            <OctantInput
              className="input"
              id={ids.anchorAt}
              onChange={(event) =>
                setTrigger((previous) => ({ ...previous, anchorLocal: event.target.value }))
              }
              type="datetime-local"
              value={trigger.anchorLocal}
            />
          </div>
          <div className="automation-editor__field">
            <label htmlFor={ids.interval}>Repeat every (minutes)</label>
            <OctantInput
              className="input"
              id={ids.interval}
              min={MIN_AUTOMATION_INTERVAL_MINUTES}
              max={MAX_AUTOMATION_INTERVAL_MINUTES}
              onChange={(event) =>
                setTrigger((previous) => ({ ...previous, intervalMinutes: event.target.value }))
              }
              type="number"
              value={trigger.intervalMinutes}
            />
          </div>
        </>
      ) : null}

      {trigger.kind === "weekly-local" ? (
        <>
          <fieldset className="automation-editor__field automation-editor__weekdays">
            <legend>Weekdays</legend>
            {weekdayOptions.map((weekday) => (
              <label className="automation-editor__weekday check" key={weekday.value}>
                <OctantCheckbox
                  checked={trigger.weekdays.has(weekday.value)}
                  onChange={(event) =>
                    setTrigger((previous) => {
                      const weekdays = new Set(previous.weekdays);
                      if (event.target.checked) weekdays.add(weekday.value);
                      else weekdays.delete(weekday.value);
                      return { ...previous, weekdays };
                    })
                  }
                />
                <span>{weekday.label}</span>
              </label>
            ))}
          </fieldset>
          <div className="automation-editor__field">
            <label htmlFor={ids.time}>Time of day</label>
            <OctantInput
              className="input"
              id={ids.time}
              onChange={(event) =>
                setTrigger((previous) => ({ ...previous, localTime: event.target.value }))
              }
              type="time"
              value={trigger.localTime}
            />
          </div>
          <div className="automation-editor__field">
            <label htmlFor={ids.timeZone}>Timezone</label>
            <OctantInput
              className="input"
              id={ids.timeZone}
              list={ids.timeZoneList}
              onChange={(event) =>
                setTrigger((previous) => ({ ...previous, timeZone: event.target.value }))
              }
              placeholder="Europe/Oslo"
              type="text"
              value={trigger.timeZone}
            />
            <datalist id={ids.timeZoneList}>
              {supportedTimeZones().map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </div>
        </>
      ) : null}

      <div className="automation-editor__field">
        <label htmlFor={ids.missed}>Missed runs</label>
        <OctantSelectField
          className="select"
          id={ids.missed}
          onValueChange={(value) =>
            props.onMissedRunPolicyChange(value as AutomationMissedRunPolicy)
          }
          options={[
            {
              id: "skip",
              label:
                trigger.kind === "file-arrival"
                  ? "Skip net changes after a coverage gap"
                  : "Skip missed runs",
            },
            {
              id: "run-once",
              label:
                trigger.kind === "file-arrival"
                  ? "Run one surviving final-state batch after a gap"
                  : "Run the newest missed occurrence once",
            },
          ]}
          value={props.missedRunPolicy}
        />
      </div>
    </>
  );
}
