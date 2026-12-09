import { useId } from "react";
import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  type AutomationEventSourceChoice,
} from "@octant/contracts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import type { RoutineScheduleFormState } from "./RoutineScheduleFields";

const key = (source: Pick<AutomationEventSourceChoice, "integrationId" | "sourceId">) =>
  JSON.stringify([source.integrationId, source.sourceId]);

/**
 * A Webhook condition (`when-2`) shows once the one before it is filled, so
 * the conditions open as one empty field. Every other field, of this
 * source or any other, shows as it always has.
 */
function shown(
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

export function RoutineEventFields(props: {
  readonly trigger: RoutineScheduleFormState;
  readonly sources: ReadonlyArray<AutomationEventSourceChoice>;
  readonly onChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
}) {
  const id = useId();
  const selected = props.sources.find((source) => key(source) === key(props.trigger));
  // Unknown until the choices load: no default is shown rather than a bound
  // that may not apply to the routine's source.
  const waitingPlaceholder =
    selected === undefined ? "" : selected.readsBack === true ? "No limit" : "32";
  return (
    <>
      <div className="automation-editor__field">
        <label htmlFor={`${id}-source`}>Event source</label>
        <OctantSelectField
          id={`${id}-source`}
          value={selected === undefined ? "" : key(selected)}
          placeholder="Choose a connected source"
          options={props.sources.map((source) => ({ id: key(source), label: source.label }))}
          onValueChange={(value) => {
            const source = props.sources.find((choice) => key(choice) === value);
            if (source !== undefined)
              props.onChange((previous) => ({
                ...previous,
                integrationId: source.integrationId,
                sourceId: source.sourceId,
                sourceLabel: source.label,
                sourceIdentity: "",
                eventFilters: {},
                // A source that reads back starts every new event; others
                // keep the allowance of eight.
                automaticStartLimit: source.readsBack === true ? "" : "8",
                pendingLimit: "",
              }));
          }}
        />
        {props.sources.length === 0 ? (
          <p role="status" className="automation-editor__note">
            No event sources yet. Connect and turn on an integration in Settings, then reopen this
            editor.
          </p>
        ) : null}
      </div>
      {selected?.fields
        .filter((field) => shown(selected, field.id, props.trigger.eventFilters))
        .map((field) => {
          const listId =
            field.options !== undefined && field.options.length > 0
              ? `${id}-${field.id}-options`
              : undefined;
          const current = props.trigger.eventFilters[field.id] ?? "";
          const note = field.options?.find((option) => option.value === current)?.note;
          const noteId =
            note !== undefined &&
            (note.untilFilled === undefined ||
              (props.trigger.eventFilters[note.untilFilled] ?? "").trim() === "")
              ? `${id}-${field.id}-note`
              : undefined;
          return (
            <div className="automation-editor__field" key={field.id}>
              <label htmlFor={`${id}-${field.id}`}>{field.label}</label>
              <OctantInput
                id={`${id}-${field.id}`}
                {...(listId === undefined ? {} : { list: listId })}
                {...(noteId === undefined ? {} : { "aria-describedby": noteId })}
                value={current}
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
              {noteId === undefined || note === undefined ? null : (
                <p id={noteId} className="automation-editor__note">
                  {note.text}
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
          value={props.trigger.pollMinutes}
          onChange={(event) => {
            const value = event.target.value;
            props.onChange((previous) => ({ ...previous, pollMinutes: value }));
          }}
        />
      </div>
      <div className="automation-editor__field">
        <label htmlFor={`${id}-limit`}>Automatic runs per arm</label>
        <OctantInput
          id={`${id}-limit`}
          type="number"
          min={1}
          step={1}
          placeholder="No limit"
          value={props.trigger.automaticStartLimit}
          onChange={(event) => {
            const value = event.target.value;
            props.onChange((previous) => ({ ...previous, automaticStartLimit: value }));
          }}
        />
      </div>
      <div className="automation-editor__field">
        <label htmlFor={`${id}-waiting`}>Waiting events before review</label>
        <OctantInput
          id={`${id}-waiting`}
          type="number"
          min={1}
          step={1}
          placeholder={waitingPlaceholder}
          value={props.trigger.pendingLimit}
          onChange={(event) => {
            const value = event.target.value;
            props.onChange((previous) => ({ ...previous, pendingLimit: value }));
          }}
        />
      </div>
      <p className="automation-editor__note">
        The first complete check is a baseline and starts no thread. Octant must stay running on
        this computer. After a gap, the missed-run choice covers only surviving observed events. New
        events during a run, or events attributed to automation output, wait for review. Re-arm
        explicitly skips held events and restores the allowance. An empty limit means none. Event
        text is external data; it cannot change this automation or its authority.
      </p>
    </>
  );
}
