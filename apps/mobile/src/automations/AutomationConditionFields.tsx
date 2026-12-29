import type { RoutineScheduleFormState } from "@octant/domain/routine-schedule-form";
import {
  changeWebhookCondition,
  EMPTY_WEBHOOK_CONDITION,
  nextWebhookConditionId,
  removeWebhookCondition,
  webhookCommonFields,
  webhookConditionFromText,
  webhookConditionHint,
  webhookConditionRows,
  webhookConditionsFull,
  webhookConditionsNote,
  webhookConditionWrittenNote,
  WEBHOOK_COMPARISONS,
  WEBHOOK_CONDITION_MAX_CHARS,
  type WebhookConditionEdit,
} from "@octant/domain/webhook-condition-form";
import { Fragment } from "react";
import { spokenLabels } from "../language/translate";
import { ChoiceRow } from "../ui/ChoiceRow";
import { ListNote, ListRow } from "../ui/NativeChrome";
import { TextField } from "./AutomationFields";
import { AUTOMATIONS_COPY } from "./automationsCopy";

/** Which deliveries start a webhook automation: the same rows as the computer's editor, one under the other. */
export function AutomationConditionFields(props: {
  readonly trigger: RoutineScheduleFormState;
  /** The conditions the computer offers; their number is the most an automation can hold. */
  readonly offeredIds: ReadonlyArray<string>;
  readonly onChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
}) {
  const { say } = spokenLabels();
  const rows = webhookConditionRows(props.trigger);
  const next = nextWebhookConditionId(props.trigger, props.offeredIds);
  const change = (id: string, edit: WebhookConditionEdit) =>
    props.onChange((previous) => changeWebhookCondition(previous, id, edit));
  return (
    <>
      <ListNote
        testID="mobile-automation-conditions-note"
        text={webhookConditionsNote(rows.length, say)}
      />
      {rows.map(({ edit, id }, index) => {
        const position = index + 1;
        return (
          <Fragment key={id}>
            {edit.kind === "written" ? (
              <TextField
                autoCapitalize="none"
                autoCorrect={false}
                label={AUTOMATIONS_COPY.conditionWritten(position)}
                maxLength={WEBHOOK_CONDITION_MAX_CHARS}
                note={webhookConditionWrittenNote(say)}
                onBlur={() => {
                  const read = webhookConditionFromText(edit.text);
                  if (read.kind === "parts") change(id, read);
                }}
                onChangeText={(text) => change(id, { kind: "written", text })}
                testID={`mobile-automation-condition-${id}`}
                value={edit.text}
              />
            ) : (
              <ConditionParts edit={edit} id={id} onChange={change} position={position} />
            )}
            <ListRow
              accessory="none"
              icon="close-circle-outline"
              label={AUTOMATIONS_COPY.removeCondition(position)}
              onPress={() => props.onChange((previous) => removeWebhookCondition(previous, id))}
              testID={`mobile-automation-condition-${id}-remove`}
            />
          </Fragment>
        );
      })}
      {next === undefined ? (
        <ListNote text={webhookConditionsFull(props.offeredIds.length, say)} />
      ) : (
        <ListRow
          accessory="none"
          icon="add-circle-outline"
          label={AUTOMATIONS_COPY.addCondition}
          onPress={() => change(next, EMPTY_WEBHOOK_CONDITION)}
          testID="mobile-automation-condition-add"
        />
      )}
    </>
  );
}

function ConditionParts(props: {
  readonly id: string;
  readonly position: number;
  readonly edit: Extract<WebhookConditionEdit, { kind: "parts" }>;
  readonly onChange: (id: string, edit: WebhookConditionEdit) => void;
}) {
  const { say } = spokenLabels();
  const { edit, id, position } = props;
  const change = (patch: Partial<typeof edit>) => props.onChange(id, { ...edit, ...patch });
  return (
    <>
      <TextField
        autoCapitalize="none"
        autoCorrect={false}
        label={AUTOMATIONS_COPY.conditionField(position)}
        maxLength={WEBHOOK_CONDITION_MAX_CHARS}
        onChangeText={(field) => change({ field })}
        placeholder="body.action"
        testID={`mobile-automation-condition-${id}-field`}
        value={edit.field}
      />
      {edit.field === "" ? (
        // What the computer's field suggests as one types, offered to be picked.
        <ChoiceRow
          divider
          label={AUTOMATIONS_COPY.commonFields}
          onSelect={(field) => change({ field })}
          options={webhookCommonFields(say).map(({ field, label }) => ({
            id: field,
            label: label ?? field,
            detail: field,
          }))}
          selected=""
          testID={`mobile-automation-condition-${id}-common`}
          title={AUTOMATIONS_COPY.choose}
        />
      ) : null}
      <ChoiceRow
        divider
        label={AUTOMATIONS_COPY.conditionComparison(position)}
        onSelect={(comparison) => change({ comparison })}
        options={WEBHOOK_COMPARISONS.map((comparison) => ({
          id: comparison,
          label: AUTOMATIONS_COPY.comparisons[comparison],
        }))}
        selected={edit.comparison}
        testID={`mobile-automation-condition-${id}-comparison`}
        title={AUTOMATIONS_COPY.conditionComparison(position)}
      />
      {edit.comparison === "exists" ? null : (
        <TextField
          autoCapitalize="none"
          autoCorrect={false}
          label={AUTOMATIONS_COPY.conditionValue(position)}
          maxLength={WEBHOOK_CONDITION_MAX_CHARS}
          note={webhookConditionHint(edit, say)}
          onChangeText={(value) => change({ value })}
          placeholder={edit.comparison === "starts-with" ? "refs/heads/" : "opened, reopened"}
          testID={`mobile-automation-condition-${id}-value`}
          value={edit.value}
        />
      )}
    </>
  );
}
