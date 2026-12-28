import { Fragment, useId } from "react";
import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  type AutomationEventSourceChoice,
} from "@octant/contracts";
import {
  routineEventFieldNote,
  routineEventFieldShown,
  routineEventOwnItem,
  routineEventSourceKey as key,
  routineWaitingEventsPlaceholder,
  withRoutineEventSource,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";

/** How a condition is written, once, above the first: it stands for them all. */
const CONDITION_NOTE =
  "The automation runs when every condition holds. Write each like “body.action is opened, reopened”: a part of the body, headers or query, then is, is-not or starts-with and a value, or exists with nothing after it.";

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
  readonly onChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
}) {
  const id = useId();
  const selected = props.sources.find((source) => key(source) === key(props.trigger));
  const waitingPlaceholder = routineWaitingEventsPlaceholder(selected);
  const ownItem = routineEventOwnItem(selected, props.trigger.eventFilters);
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
      {selected?.fields
        .filter((field) => routineEventFieldShown(selected, field.id, props.trigger.eventFilters))
        .map((field) => {
          const listId =
            field.options !== undefined && field.options.length > 0
              ? `${id}-${field.id}-options`
              : undefined;
          const current = props.trigger.eventFilters[field.id] ?? "";
          const note = routineEventFieldNote(field, props.trigger.eventFilters);
          const condition =
            selected.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID &&
            field.id.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX);
          const firstCondition =
            condition && field.id === `${AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX}1`;
          const noteId =
            note !== undefined
              ? `${id}-${field.id}-note`
              : condition
                ? `${id}-condition-note`
                : undefined;
          return (
            <Fragment key={field.id}>
              {firstCondition ? (
                <p id={`${id}-condition-note`} className="automation-editor__note">
                  {CONDITION_NOTE}
                </p>
              ) : null}
              <div className="automation-editor__field">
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
                {note === undefined ? null : (
                  <p id={noteId} className="automation-editor__note">
                    {note}
                  </p>
                )}
              </div>
            </Fragment>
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
