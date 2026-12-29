import { useId } from "react";
import type { AutomationEventSourceChoice } from "@octant/contracts";
import {
  routineEventFieldNote,
  routineEventOwnItem,
  routineEventSourceKey as key,
  routineWaitingEventsPlaceholder,
  withRoutineEventSource,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import {
  isWebhookConditionField,
  type WebhookFieldSuggestion,
} from "@octant/domain/webhook-condition-form";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { RoutineConditionRows } from "./RoutineConditionRows";

/** What a run opens at the source it watches is found there like anybody else's. */
const OWN_ITEM_NOTES = {
  issue: "An issue the automation opens itself can start its next run.",
  "pull-request":
    "A pull request the automation opens itself can start its next run, unless you hold its own pull requests above.",
  "merge-request":
    "A merge request the automation opens itself can start its next run, unless you hold its own merge requests above.",
} as const;

export function RoutineEventFields(props: {
  readonly trigger: RoutineScheduleFormState;
  readonly sources: ReadonlyArray<AutomationEventSourceChoice>;
  /** Fields the routine's last deliveries held, for its conditions to suggest. */
  readonly fieldsSeen?: ReadonlyArray<WebhookFieldSuggestion>;
  /** Rises each time the person asks to save. */
  readonly saveAttempts?: number;
  readonly onChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
}) {
  const id = useId();
  const selected = props.sources.find((source) => key(source) === key(props.trigger));
  const waitingPlaceholder = routineWaitingEventsPlaceholder(selected);
  const ownItem = routineEventOwnItem(selected, props.trigger.eventFilters);
  const conditionIds = (selected?.fields ?? [])
    .map((field) => field.id)
    .filter((fieldId) => isWebhookConditionField(props.trigger.integrationId, fieldId));
  return (
    <>
      <div className="automation-editor__field">
        <label htmlFor={`${id}-source`}>Event source</label>
        <OctantSelectField
          {...(props.sources.length === 0 ? {} : { "aria-describedby": `${id}-source-hint` })}
          id={`${id}-source`}
          value={selected === undefined ? "" : key(selected)}
          placeholder="Choose a connected source"
          options={props.sources.map((source) => ({ id: key(source), label: source.label }))}
          onValueChange={(value) => {
            const source = props.sources.find((choice) => key(choice) === value);
            if (source !== undefined)
              props.onChange((previous) => withRoutineEventSource(previous, source));
          }}
        />
        {props.sources.length === 0 ? (
          <p role="status" className="automation-editor__note">
            No event sources yet. Connect and turn on an integration in Settings, then reopen this
            editor.
          </p>
        ) : (
          <p className="automation-editor__note" id={`${id}-source-hint`}>
            An event can start this automation. Nothing written in the event can change the
            automation or what it may do.
          </p>
        )}
      </div>
      {selected?.fields.map((field) => {
        if (conditionIds.includes(field.id))
          return field.id === conditionIds[0] ? (
            <RoutineConditionRows
              key={`${key(selected)}-conditions`}
              offeredIds={conditionIds}
              onChange={props.onChange}
              trigger={props.trigger}
              {...(props.fieldsSeen === undefined ? {} : { fieldsSeen: props.fieldsSeen })}
              {...(props.saveAttempts === undefined ? {} : { saveAttempts: props.saveAttempts })}
            />
          ) : null;
        const listId =
          field.options !== undefined && field.options.length > 0
            ? `${id}-${field.id}-options`
            : undefined;
        const note = routineEventFieldNote(field, props.trigger.eventFilters);
        const noteId = note === undefined ? undefined : `${id}-${field.id}-note`;
        return (
          <div className="automation-editor__field" key={field.id}>
            <label htmlFor={`${id}-${field.id}`}>{field.label}</label>
            <OctantInput
              id={`${id}-${field.id}`}
              {...(listId === undefined ? {} : { list: listId })}
              {...(noteId === undefined ? {} : { "aria-describedby": noteId })}
              value={props.trigger.eventFilters[field.id] ?? ""}
              required={field.required}
              maxLength={256}
              placeholder={field.placeholder}
              onChange={(event) => {
                const value = event.target.value;
                props.onChange((previous) => ({
                  ...previous,
                  eventFilters: { ...previous.eventFilters, [field.id]: value },
                }));
              }}
            />
            {listId === undefined || field.options === undefined ? null : (
              <datalist id={listId}>
                {field.options.map((option) => (
                  <option key={option.value} label={option.label} value={option.value} />
                ))}
              </datalist>
            )}
            {note === undefined ? null : (
              <p id={noteId} className="automation-editor__note">
                {note}
              </p>
            )}
          </div>
        );
      })}
      <div className="automation-editor__field">
        <label htmlFor={`${id}-poll`}>Check every (minutes)</label>
        <OctantInput
          id={`${id}-poll`}
          type="number"
          min={1}
          max={60}
          step={1}
          aria-describedby={`${id}-poll-hint`}
          value={props.trigger.pollMinutes}
          onChange={(event) => {
            const value = event.target.value;
            props.onChange((previous) => ({ ...previous, pollMinutes: value }));
          }}
        />
        <p className="automation-editor__note" id={`${id}-poll-hint`}>
          Octant checks only while it runs on this computer. The first check starts nothing: it only
          notes what is already there. If Octant was closed, Missed runs decides what happens to the
          events that came meanwhile.
        </p>
      </div>
      <div className="automation-editor__field">
        <label htmlFor={`${id}-limit`}>Stop after this many runs</label>
        <OctantInput
          id={`${id}-limit`}
          type="number"
          min={1}
          step={1}
          placeholder="No limit"
          aria-describedby={`${id}-limit-hint`}
          value={props.trigger.automaticStartLimit}
          onChange={(event) => {
            const value = event.target.value;
            props.onChange((previous) => ({ ...previous, automaticStartLimit: value }));
          }}
        />
        <p className="automation-editor__note" id={`${id}-limit-hint`}>
          Leave it empty for no limit. Once the automation has stopped, turning it on again starts a
          new count.
        </p>
      </div>
      <div className="automation-editor__field">
        <label htmlFor={`${id}-waiting`}>Hold for review after this many events</label>
        <OctantInput
          id={`${id}-waiting`}
          type="number"
          min={1}
          step={1}
          placeholder={waitingPlaceholder}
          aria-describedby={`${id}-waiting-hint`}
          value={props.trigger.pendingLimit}
          onChange={(event) => {
            const value = event.target.value;
            props.onChange((previous) => ({ ...previous, pendingLimit: value }));
          }}
        />
        <p className="automation-editor__note" id={`${id}-waiting-hint`}>
          Events that Octant finds while a run is active wait until you have looked at them. Turning
          the automation on again skips the ones that wait.
          {ownItem === undefined ? null : ` ${OWN_ITEM_NOTES[ownItem]}`}
        </p>
      </div>
    </>
  );
}
