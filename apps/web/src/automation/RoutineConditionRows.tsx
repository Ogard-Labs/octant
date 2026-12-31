import { useEffect, useId, useRef, useState } from "react";
import {
  changeWebhookCondition,
  EMPTY_WEBHOOK_CONDITION,
  nextWebhookConditionId,
  removeWebhookCondition,
  webhookCommonFields,
  webhookConditionFromText,
  webhookConditionHint,
  webhookConditionProblem,
  webhookConditionRows,
  webhookConditionsFull,
  webhookConditionsNote,
  webhookConditionWrittenNote,
  webhookFieldHoldsSpace,
  WEBHOOK_COMPARISON_LABELS,
  WEBHOOK_COMPARISONS,
  WEBHOOK_CONDITION_MAX_CHARS,
  type WebhookComparison,
  type WebhookConditionEdit,
  type WebhookConditionProblem,
  type WebhookConditionRow,
  type WebhookFieldSuggestion,
} from "@octant/domain/webhook-condition-form";
import type { RoutineScheduleFormState } from "@octant/domain/routine-schedule-form";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { Plus, X } from "../ui/icons";

const COMPARISON_OPTIONS = WEBHOOK_COMPARISONS.map((id) => ({
  id,
  label: WEBHOOK_COMPARISON_LABELS[id],
}));

type Control = WebhookConditionProblem["control"];
/** The controls whose problem may show, by row: typed in and left, or there when Save was pressed. */
type Left = Readonly<Record<string, ReadonlyArray<Control>>>;

const BOTH: ReadonlyArray<Control> = ["field", "value"];

/**
 * Which deliveries start a webhook routine, a row each: a field, a comparison
 * and a value. What is stored stays the text the spoke reads, and only a row
 * the person changed is written again.
 */
export function RoutineConditionRows(props: {
  readonly trigger: RoutineScheduleFormState;
  /** The conditions the computer offers; their number is the most a routine can hold. */
  readonly offeredIds: ReadonlyArray<string>;
  /** Fields the routine's last deliveries held, suggested ahead of the common ones. */
  readonly fieldsSeen?: ReadonlyArray<WebhookFieldSuggestion>;
  /** Rises each time the person asks to save, so every unfinished row says what it lacks. */
  readonly saveAttempts?: number;
  readonly onChange: (
    update: (previous: RoutineScheduleFormState) => RoutineScheduleFormState,
  ) => void;
}) {
  const id = useId();
  const { onChange, trigger } = props;
  const attempts = props.saveAttempts ?? 0;
  const rows = webhookConditionRows(trigger);
  const next = nextWebhookConditionId(trigger, props.offeredIds);
  const [left, setLeft] = useState<Left>({});
  const [seenAttempts, setSeenAttempts] = useState(attempts);
  const typed = useRef(new Set<string>());
  const focusNext = useRef<string | undefined>(undefined);
  const afterPress = useAfterPress();
  const controlId = (row: string, control: Control) => `${id}-${row}-${control}`;

  if (seenAttempts !== attempts) {
    setSeenAttempts(attempts);
    setLeft(Object.fromEntries(rows.map((row) => [row.id, BOTH])));
  }

  /** What is wrong with a row; one the person did not change is the computer's to judge. */
  const problemOf = (row: WebhookConditionRow) =>
    Object.hasOwn(trigger.conditionEdits, row.id) ? webhookConditionProblem(row.edit) : undefined;
  const shownProblem = (row: WebhookConditionRow) => {
    const problem = problemOf(row);
    if (problem === undefined) return undefined;
    return left[row.id]?.includes(problem.control) === true ||
      (problem.control === "field" && webhookFieldHoldsSpace(row.edit))
      ? problem
      : undefined;
  };

  // Save leads to the first row it stopped at, once that row says why.
  const firstWrong = rows.flatMap((row) => {
    const problem = problemOf(row);
    return problem === undefined ? [] : [controlId(row.id, problem.control)];
  })[0];
  const wrong = useRef(firstWrong);
  wrong.current = firstWrong;
  const answeredAttempts = useRef(attempts);
  useEffect(() => {
    if (answeredAttempts.current === attempts) return;
    answeredAttempts.current = attempts;
    if (wrong.current !== undefined) document.getElementById(wrong.current)?.focus();
  }, [attempts]);

  // A row that was added, or stands where one was removed, takes the focus once it is drawn.
  useEffect(() => {
    if (focusNext.current === undefined) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = undefined;
  });

  const change = (row: WebhookConditionRow, edit: WebhookConditionEdit, control?: Control) => {
    if (control !== undefined) {
      typed.current.add(controlId(row.id, control));
      // A value that was right is judged again when the person leaves it.
      if (shownProblem(row)?.control !== control)
        setLeft((previous) => ({
          ...previous,
          [row.id]: (previous[row.id] ?? []).filter((each) => each !== control),
        }));
    }
    onChange((previous) => changeWebhookCondition(previous, row.id, edit));
  };
  const leave = (row: string, control: Control) => {
    if (!typed.current.has(controlId(row, control))) return;
    afterPress(() =>
      setLeft((previous) =>
        previous[row]?.includes(control) === true
          ? previous
          : { ...previous, [row]: [...(previous[row] ?? []), control] },
      ),
    );
  };
  const add = () => {
    if (next === undefined) return;
    focusNext.current = controlId(next, "field");
    onChange((previous) => changeWebhookCondition(previous, next, EMPTY_WEBHOOK_CONDITION));
  };
  const remove = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    const beside = rows[index + 1] ?? rows[index - 1];
    focusNext.current = beside === undefined ? `${id}-add` : controlId(beside.id, "field");
    // The key may come back as a new row, which starts quiet.
    for (const control of BOTH) typed.current.delete(controlId(row.id, control));
    setLeft(({ [row.id]: _gone, ...others }) => others);
    onChange((previous) => removeWebhookCondition(previous, row.id));
  };

  const suggestions = [...(props.fieldsSeen ?? []), ...webhookCommonFields()].filter(
    (suggestion, index, all) =>
      all.findIndex((other) => other.field === suggestion.field) === index,
  );

  return (
    <fieldset
      aria-describedby={`${id}-note`}
      className="automation-editor__field automation-conditions"
    >
      <legend>Conditions</legend>
      <p className="automation-editor__note" id={`${id}-note`}>
        {webhookConditionsNote(rows.length)}
      </p>
      {rows.length === 0 ? null : (
        <ul aria-label="Conditions" className="automation-conditions__rows">
          {rows.map((row, index) => (
            <li className="automation-condition" key={row.id}>
              {row.edit.kind === "written" ? (
                <WrittenCondition
                  edit={row.edit}
                  id={controlId(row.id, "field")}
                  name={`Condition ${String(index + 1)}`}
                  onChange={(edit) => change(row, edit)}
                />
              ) : (
                <ConditionParts
                  edit={row.edit}
                  fieldId={controlId(row.id, "field")}
                  listId={`${id}-fields`}
                  name={`Condition ${String(index + 1)}`}
                  onChange={(edit, control) => change(row, edit, control)}
                  onLeave={(control) => leave(row.id, control)}
                  problem={shownProblem(row)}
                  valueId={controlId(row.id, "value")}
                />
              )}
              <OctantIconButton
                className="automation-condition__remove"
                label={`Remove condition ${String(index + 1)}`}
                onClick={() => remove(index)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <X size={16} />
              </OctantIconButton>
            </li>
          ))}
        </ul>
      )}
      <datalist id={`${id}-fields`}>
        {suggestions.map((suggestion) => (
          <option
            key={suggestion.field}
            value={suggestion.field}
            {...(suggestion.label === undefined ? {} : { label: suggestion.label })}
          />
        ))}
      </datalist>
      <OctantButton
        {...(next === undefined ? { "aria-describedby": `${id}-full` } : {})}
        disabled={next === undefined}
        id={`${id}-add`}
        onClick={add}
        size="sm"
        type="button"
        variant="secondary"
      >
        <Plus aria-hidden="true" size={16} />
        Add condition
      </OctantButton>
      {next === undefined ? (
        <p className="automation-editor__note" id={`${id}-full`}>
          {webhookConditionsFull(props.offeredIds.length)}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * Runs something once the press under way is over, or at once without one. The
 * red line a row takes when the person leaves it moves what stands below, so a
 * press on Save or Add condition would let go beside the button it began on. A
 * tap ends its pointer first and sends the mouse events after, and the field is
 * left between those, so they belong to the press too.
 */
function useAfterPress(): (run: () => void) => void {
  const pressed = useRef(false);
  const waiting = useRef<Array<() => void>>([]);
  useEffect(() => {
    let timer: number | undefined;
    const press = () => {
      pressed.current = true;
      window.clearTimeout(timer);
    };
    const release = () => {
      pressed.current = false;
      // The click follows in the same task.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        for (const run of waiting.current.splice(0)) run();
      });
    };
    const begins = ["pointerdown", "mousedown"] as const;
    const ends = ["pointerup", "pointercancel", "mouseup"] as const;
    for (const name of begins) document.addEventListener(name, press, true);
    for (const name of ends) document.addEventListener(name, release, true);
    return () => {
      window.clearTimeout(timer);
      for (const name of begins) document.removeEventListener(name, press, true);
      for (const name of ends) document.removeEventListener(name, release, true);
    };
  }, []);
  return (run) => {
    if (pressed.current) waiting.current.push(run);
    else run();
  };
}

function ConditionParts(props: {
  readonly edit: Extract<WebhookConditionEdit, { kind: "parts" }>;
  /** "Condition 1", from where the row stands. */
  readonly name: string;
  readonly fieldId: string;
  readonly valueId: string;
  readonly listId: string;
  readonly problem: WebhookConditionProblem | undefined;
  readonly onChange: (edit: WebhookConditionEdit, control?: Control) => void;
  readonly onLeave: (control: Control) => void;
}) {
  const { edit, name, problem } = props;
  const lineId = `${props.fieldId}-line`;
  const hint = problem === undefined ? webhookConditionHint(edit) : undefined;
  const wrong = (control: Control) =>
    problem?.control === control ? { "aria-invalid": true, "aria-describedby": lineId } : {};
  return (
    <>
      <OctantInput
        aria-label={`${name} field`}
        autoComplete="off"
        className="automation-condition__field"
        id={props.fieldId}
        list={props.listId}
        maxLength={WEBHOOK_CONDITION_MAX_CHARS}
        onBlur={() => props.onLeave("field")}
        onChange={(event) => props.onChange({ ...edit, field: event.target.value }, "field")}
        placeholder="body.action"
        spellCheck={false}
        value={edit.field}
        {...wrong("field")}
      />
      <OctantSelectField
        aria-label={`${name} comparison`}
        onValueChange={(value) =>
          props.onChange({ ...edit, comparison: value as WebhookComparison })
        }
        options={COMPARISON_OPTIONS}
        value={edit.comparison}
      />
      {edit.comparison === "exists" ? (
        <span aria-hidden="true" />
      ) : (
        <OctantInput
          aria-label={`${name} value`}
          autoComplete="off"
          id={props.valueId}
          maxLength={WEBHOOK_CONDITION_MAX_CHARS}
          onBlur={() => props.onLeave("value")}
          onChange={(event) => props.onChange({ ...edit, value: event.target.value }, "value")}
          placeholder={edit.comparison === "starts-with" ? "refs/heads/" : "opened, reopened"}
          spellCheck={false}
          value={edit.value}
          {...(hint === undefined ? {} : { "aria-describedby": lineId })}
          {...wrong("value")}
        />
      )}
      {problem === undefined ? null : (
        <OctantFieldError
          className="automation-condition__line automation-condition__problem"
          id={lineId}
        >
          {problem.text}
        </OctantFieldError>
      )}
      {hint === undefined ? null : (
        <p className="automation-editor__note automation-condition__line" id={lineId}>
          {hint}
        </p>
      )}
    </>
  );
}

/** A stored condition this version cannot show in parts, whole; it becomes a row once it can be read. */
function WrittenCondition(props: {
  readonly edit: Extract<WebhookConditionEdit, { kind: "written" }>;
  readonly name: string;
  readonly id: string;
  readonly onChange: (edit: WebhookConditionEdit) => void;
}) {
  const { edit, id } = props;
  return (
    <>
      <OctantInput
        aria-describedby={`${id}-line`}
        aria-label={`${props.name}, as written`}
        autoComplete="off"
        className="automation-condition__written"
        id={id}
        maxLength={WEBHOOK_CONDITION_MAX_CHARS}
        onBlur={() => {
          const read = webhookConditionFromText(edit.text);
          if (read.kind === "parts") props.onChange(read);
        }}
        onChange={(event) => props.onChange({ kind: "written", text: event.target.value })}
        spellCheck={false}
        value={edit.text}
      />
      <p className="automation-editor__note automation-condition__line" id={`${id}-line`}>
        {webhookConditionWrittenNote()}
      </p>
    </>
  );
}
