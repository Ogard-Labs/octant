import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  MAX_AUTOMATION_INTERVAL_MINUTES,
  MIN_AUTOMATION_INTERVAL_MINUTES,
  type AutomationEventSourceChoice,
  type AutomationMissedRunPolicy,
} from "@octant/contracts";
import {
  ROUTINE_WEEKDAY_OPTIONS,
  routineMissedRunOptions,
  routineMissedRunsApply,
  routineScheduleKindOptions,
  supportedTimeZones,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import type {
  AutomationTriggerField,
  AutomationTriggerIssue,
} from "@octant/domain/automation-center-model";
import type { WebhookFieldSuggestion } from "@octant/domain/webhook-condition-form";
import { useId } from "react";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { RoutineFileArrivalFields } from "./RoutineFileArrivalFields";
import { RoutineEventFields } from "./RoutineEventFields";
import { viewerTimeZone } from "./viewerTimeZone";

/**
 * The schedule and missed-run fields of a routine, shared by the Automation
 * Center editor and the form a thread's Environment opens, so a schedule reads
 * and validates the same wherever a person sets one.
 */
export function RoutineScheduleFields(props: {
  readonly fileMode?: FolderBoundRoute;
  readonly workflow?: boolean;
  readonly allowIntegrationEvents?: boolean;
  readonly eventSources?: ReadonlyArray<AutomationEventSourceChoice>;
  /** Fields a webhook routine's last deliveries held, for its conditions to suggest. */
  readonly webhookFieldsSeen?: ReadonlyArray<WebhookFieldSuggestion>;
  /** Rises each time the person asks to save, so an unfinished condition says what it lacks. */
  readonly saveAttempts?: number;
  readonly allowFileArrivals?: boolean;
  /** Set to false when a one-time run is not allowed, with the reason it is not. */
  readonly onceUnavailableReason?: string;
  /** What a save found wrong, each shown at its own field. */
  readonly issues?: ReadonlyArray<AutomationTriggerIssue>;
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
    missedNote: useId(),
    problem: useId(),
  };
  const messageOf = (field: AutomationTriggerField) =>
    props.issues?.find((issue) => issue.field === field)?.message;
  const invalid = (field: AutomationTriggerField) =>
    messageOf(field) === undefined
      ? {}
      : { "aria-invalid": true as const, "aria-describedby": `${ids.problem}-${field}` };
  const problem = (field: AutomationTriggerField) => {
    const message = messageOf(field);
    return message === undefined ? null : (
      <OctantFieldError id={`${ids.problem}-${field}`}>{message}</OctantFieldError>
    );
  };
  const zoneNote = props.workflow ? null : (
    <p className="automation-editor__note">{`In this computer's time zone, ${viewerTimeZone()}.`}</p>
  );
  return (
    <>
      <div className="automation-editor__field">
        <label htmlFor={ids.schedule}>Starts</label>
        <OctantSelectField
          id={ids.schedule}
          onValueChange={(value) =>
            setTrigger((previous) => ({
              ...previous,
              kind: value as RoutineScheduleFormState["kind"],
            }))
          }
          options={routineScheduleKindOptions({
            fileArrivals: props.allowFileArrivals === true,
            integrationEvents: props.allowIntegrationEvents === true,
          }).map((option) =>
            option.id === "once" && props.onceUnavailableReason !== undefined
              ? { ...option, disabled: true, disabledReason: props.onceUnavailableReason }
              : option,
          )}
          value={trigger.kind}
        />
      </div>

      {trigger.kind === "integration-event" && props.allowIntegrationEvents ? (
        <RoutineEventFields
          trigger={trigger}
          sources={props.eventSources ?? []}
          onChange={setTrigger}
          {...(props.webhookFieldsSeen === undefined
            ? {}
            : { fieldsSeen: props.webhookFieldsSeen })}
          {...(props.saveAttempts === undefined ? {} : { saveAttempts: props.saveAttempts })}
        />
      ) : null}
      {trigger.kind === "integration-event" ? problem("events") : null}

      {trigger.kind === "file-arrival" && props.allowFileArrivals ? (
        <RoutineFileArrivalFields
          trigger={trigger}
          onChange={setTrigger}
          {...(props.workflow === undefined ? {} : { workflow: props.workflow })}
          {...(props.fileMode === undefined ? {} : { mode: props.fileMode })}
        />
      ) : null}
      {trigger.kind === "file-arrival" ? problem("files") : null}

      {trigger.kind === "once" ? (
        <div className="automation-editor__field">
          <label htmlFor={ids.onceAt}>Run at</label>
          <OctantInput
            id={ids.onceAt}
            onChange={(event) =>
              setTrigger((previous) => ({ ...previous, onceLocal: event.target.value }))
            }
            type="datetime-local"
            value={trigger.onceLocal}
            {...invalid("start")}
          />
          {problem("start")}
          {zoneNote}
        </div>
      ) : null}

      {trigger.kind === "interval" ? (
        <>
          {props.workflow ? null : (
            <div className="automation-editor__field">
              <label htmlFor={ids.anchorAt}>Starts at</label>
              <OctantInput
                id={ids.anchorAt}
                onChange={(event) =>
                  setTrigger((previous) => ({ ...previous, anchorLocal: event.target.value }))
                }
                type="datetime-local"
                value={trigger.anchorLocal}
                {...invalid("start")}
              />
              {problem("start")}
              {zoneNote}
            </div>
          )}
          <div className="automation-editor__field">
            <label htmlFor={ids.interval}>Repeat every (minutes)</label>
            <OctantInput
              id={ids.interval}
              min={MIN_AUTOMATION_INTERVAL_MINUTES}
              max={MAX_AUTOMATION_INTERVAL_MINUTES}
              onChange={(event) =>
                setTrigger((previous) => ({ ...previous, intervalMinutes: event.target.value }))
              }
              type="number"
              value={trigger.intervalMinutes}
              {...invalid("interval")}
            />
            {problem("interval")}
          </div>
        </>
      ) : null}

      {trigger.kind === "weekly-local" ? (
        <>
          <fieldset className="automation-editor__field automation-editor__weekdays">
            <legend>Weekdays</legend>
            <div className="automation-editor__weekday-row">
              {ROUTINE_WEEKDAY_OPTIONS.map((weekday) => (
                <label className="automation-editor__weekday" key={weekday.value}>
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
                    {...invalid("weekdays")}
                  />
                  <span>{weekday.label}</span>
                </label>
              ))}
            </div>
            {problem("weekdays")}
          </fieldset>
          <div className="automation-editor__pair">
            <div className="automation-editor__field">
              <label htmlFor={ids.time}>Time of day</label>
              <OctantInput
                id={ids.time}
                onChange={(event) =>
                  setTrigger((previous) => ({ ...previous, localTime: event.target.value }))
                }
                type="time"
                value={trigger.localTime}
                {...invalid("time")}
              />
              {problem("time")}
            </div>
            {props.workflow ? null : (
              <div className="automation-editor__field">
                <label htmlFor={ids.timeZone}>Timezone</label>
                <OctantInput
                  id={ids.timeZone}
                  list={ids.timeZoneList}
                  onChange={(event) =>
                    setTrigger((previous) => ({ ...previous, timeZone: event.target.value }))
                  }
                  placeholder="Europe/Oslo"
                  type="text"
                  value={trigger.timeZone}
                  {...invalid("zone")}
                />
                {problem("zone")}
                <datalist id={ids.timeZoneList}>
                  {supportedTimeZones().map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </div>
            )}
          </div>
        </>
      ) : null}

      {routineMissedRunsApply(trigger) ? (
        <div className="automation-editor__field">
          <label htmlFor={ids.missed}>Missed runs</label>
          <OctantSelectField
            id={ids.missed}
            onValueChange={(value) =>
              props.onMissedRunPolicyChange(value as AutomationMissedRunPolicy)
            }
            options={routineMissedRunOptions(trigger.kind)}
            value={props.missedRunPolicy}
            {...(trigger.kind === "integration-event"
              ? { "aria-describedby": ids.missedNote }
              : {})}
          />
          {trigger.kind === "integration-event" ? (
            <p className="automation-editor__note" id={ids.missedNote}>
              Decides what happens to events that came while Octant was closed.
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
