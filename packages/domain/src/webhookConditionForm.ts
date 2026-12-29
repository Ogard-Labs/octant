// A webhook routine's conditions as a person fills them in: a field, a
// comparison and a value on each row. What is stored stays the text the grammar
// in `webhookRoutineRules` reads, so a form that changes no row stores what it
// was opened with. The computer's editor and the phone's share this.

import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  webhookNameMarksCredential,
} from "@octant/contracts";
import { inEnglish, type Say } from "./say";
import {
  readWebhookCondition,
  readWebhookExpression,
  splitWebhookCondition,
  webhookBodyData,
  webhookExpressionNeverPresent,
  webhookScalarText,
  type WebhookConditionTest,
  type WebhookRequest,
} from "./webhookRoutineRules";

export type WebhookComparison = WebhookConditionTest["kind"];

/** A condition as its row holds it, or whole as it was written when this version cannot read it. */
export type WebhookConditionEdit =
  | {
      readonly kind: "parts";
      readonly field: string;
      readonly comparison: WebhookComparison;
      /** Kept while the comparison takes no value, so another one gives it back. */
      readonly value: string;
    }
  | { readonly kind: "written"; readonly text: string };

/** The conditions the person changed, by their key (`when-2`). */
export type WebhookConditionEdits = Readonly<Record<string, WebhookConditionEdit>>;

/** The part of a schedule form the conditions live in. */
export interface WebhookConditionForm {
  readonly kind: string;
  readonly integrationId: string;
  readonly eventFilters: Readonly<Record<string, string>>;
  readonly conditionEdits: WebhookConditionEdits;
}

export interface WebhookConditionRow {
  readonly id: string;
  readonly edit: WebhookConditionEdit;
}

export interface WebhookConditionProblem {
  /** The part of the row that is wrong. */
  readonly control: "field" | "value";
  readonly text: string;
}

export interface WebhookFieldSuggestion {
  readonly field: string;
  readonly label?: string;
}

export const WEBHOOK_COMPARISON_LABELS: Readonly<Record<WebhookComparison, string>> = {
  is: "is",
  "is-not": "is not",
  "starts-with": "starts with",
  exists: "is present",
};

/** The comparisons in the order a row offers them. */
export const WEBHOOK_COMPARISONS: ReadonlyArray<WebhookComparison> = [
  "is",
  "is-not",
  "starts-with",
  "exists",
];

/** The longest condition a trigger stores. */
export const WEBHOOK_CONDITION_MAX_CHARS = 256;

/** The row Add condition makes. */
export const EMPTY_WEBHOOK_CONDITION: WebhookConditionEdit = {
  kind: "parts",
  field: "",
  comparison: "is",
  value: "",
};

/** Whether a source's field, or a stored key, is a condition of the Webhook source. */
export function isWebhookConditionField(integrationId: string, id: string): boolean {
  return integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID && conditionNumber(id) !== undefined;
}

function conditionNumber(id: string): number | undefined {
  if (!id.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX)) return undefined;
  const number = id.slice(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX.length);
  return /^[1-9][0-9]*$/.test(number) ? Number(number) : undefined;
}

/** A stored condition as its row shows it: in parts when this version reads it, whole otherwise. */
export function webhookConditionFromText(text: string): WebhookConditionEdit {
  const parts = readWebhookCondition(text) === undefined ? undefined : splitWebhookCondition(text);
  return parts === undefined
    ? { kind: "written", text }
    : { kind: "parts", field: parts.field, comparison: parts.test, value: parts.argument };
}

/** The rows a form draws, in the order the conditions are numbered. */
export function webhookConditionRows(
  form: Pick<WebhookConditionForm, "eventFilters" | "conditionEdits">,
): ReadonlyArray<WebhookConditionRow> {
  const stored = Object.keys(form.eventFilters).filter(
    (id) => (form.eventFilters[id] ?? "").trim() !== "",
  );
  return [...new Set([...stored, ...Object.keys(form.conditionEdits)])]
    .flatMap((id) => {
      const number = conditionNumber(id);
      return number === undefined ? [] : [{ id, number }];
    })
    .sort((left, right) => left.number - right.number)
    .map(({ id }) => ({
      id,
      edit: form.conditionEdits[id] ?? webhookConditionFromText(form.eventFilters[id] ?? ""),
    }));
}

/** The text a row stores; empty when the person has put nothing in it. */
export function webhookConditionText(edit: WebhookConditionEdit): string {
  if (edit.kind === "written") return edit.text.trim();
  const field = edit.field.trim();
  if (edit.comparison === "exists") return field === "" ? "" : `${field} exists`;
  const value = edit.value.trim();
  return field === "" && value === "" ? "" : `${field} ${edit.comparison} ${value}`.trim();
}

/**
 * The keys to store. Only a condition the person changed is written again: one
 * that still says the same keeps its text byte for byte, and one they emptied
 * leaves.
 */
export function withWebhookConditionEdits(
  filters: Readonly<Record<string, string>>,
  edits: WebhookConditionEdits,
): Readonly<Record<string, string>> {
  const changed = Object.entries(edits);
  if (changed.length === 0) return filters;
  const next = { ...filters };
  for (const [id, edit] of changed) {
    const text = webhookConditionText(edit);
    const stored = filters[id];
    if (text === "") delete next[id];
    else if (
      stored === undefined ||
      webhookConditionText(webhookConditionFromText(stored)) !== text
    )
      next[id] = text;
  }
  return next;
}

/** The key a new condition takes, after the last one in use where the computer offers one. */
export function nextWebhookConditionId(
  form: Pick<WebhookConditionForm, "eventFilters" | "conditionEdits">,
  offeredIds: ReadonlyArray<string>,
): string | undefined {
  const used = webhookConditionRows(form).map((row) => row.id);
  const last = conditionNumber(used.at(-1) ?? "") ?? 0;
  const free = offeredIds
    .filter((id) => conditionNumber(id) !== undefined && !used.includes(id))
    .sort((left, right) => (conditionNumber(left) ?? 0) - (conditionNumber(right) ?? 0));
  return free.find((id) => (conditionNumber(id) ?? 0) > last) ?? free[0];
}

export function changeWebhookCondition<Form extends WebhookConditionForm>(
  form: Form,
  id: string,
  edit: WebhookConditionEdit,
): Form {
  return { ...form, conditionEdits: { ...form.conditionEdits, [id]: edit } };
}

/** The form without that condition. The others keep their keys, so nothing else is written again. */
export function removeWebhookCondition<Form extends WebhookConditionForm>(
  form: Form,
  id: string,
): Form {
  const { [id]: _stored, ...eventFilters } = form.eventFilters;
  const { [id]: _edited, ...conditionEdits } = form.conditionEdits;
  return { ...form, eventFilters, conditionEdits };
}

/** What a changed row still lacks. A row nobody has filled in lacks nothing: Save leaves it out. */
export function webhookConditionProblem(
  edit: WebhookConditionEdit,
  say: Say = inEnglish,
): WebhookConditionProblem | undefined {
  if (edit.kind === "written") return undefined;
  const field = edit.field.trim();
  const takesValue = edit.comparison !== "exists";
  if (field === "") {
    // “is present” is a choice the person made, so a row with it is not an empty one.
    return takesValue && edit.value.trim() === ""
      ? undefined
      : { control: "field", text: say`Enter a field, like body.action.` };
  }
  const expression = readWebhookExpression(field);
  if (expression === undefined || /\s/.test(field)) {
    return {
      control: "field",
      text: field.includes("[")
        ? say`Write [] after a list's name, like body.labels[].name.`
        : say`Write a field as body., headers. or query. and a name without spaces, like body.action.`,
    };
  }
  if (webhookExpressionNeverPresent(expression) !== undefined) {
    return {
      control: "field",
      text: say`Octant never keeps this value, so a condition cannot use it. Choose another field.`,
    };
  }
  const text = webhookConditionText(edit);
  if (takesValue && readWebhookCondition(text) === undefined)
    return { control: "value", text: say`Enter a value, or choose “is present”.` };
  return text.length > WEBHOOK_CONDITION_MAX_CHARS
    ? {
        control: takesValue ? "value" : "field",
        text: say`This condition is too long. Keep it to 256 characters.`,
      }
    : undefined;
}

/** Whether the field already holds a character no field can, so its problem shows as it is typed. */
export function webhookFieldHoldsSpace(edit: WebhookConditionEdit): boolean {
  return edit.kind === "parts" && /\s/.test(edit.field.trim());
}

/** What a value will be read as, where that may surprise the person. Nothing here is wrong. */
export function webhookConditionHint(
  edit: WebhookConditionEdit,
  say: Say = inEnglish,
): string | undefined {
  if (edit.kind === "written" || edit.comparison === "exists") return undefined;
  const one = edit.comparison === "starts-with";
  // Quotes round the whole list land in its first and last value.
  const values = [edit.value, ...(one ? [] : edit.value.split(","))];
  if (values.some((value) => /^(["'“”‘’]).+["'“”‘’]$/s.test(value.trim())))
    return say`Quotes are part of the value. Leave them out unless the sender writes them.`;
  return one && edit.value.includes(",")
    ? say`“starts with” takes one value, so the comma is part of it.`
    : undefined;
}

/** The conditions the person changed and has not finished, by where their rows stand. */
function unfinishedConditions(
  form: WebhookConditionForm,
  say: Say,
): ReadonlyArray<{ readonly id: string; readonly position: number; readonly text: string }> {
  if (form.kind !== "integration-event" || form.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID)
    return [];
  return webhookConditionRows(form).flatMap(({ id, edit }, index) => {
    if (!Object.hasOwn(form.conditionEdits, id)) return [];
    const problem = webhookConditionProblem(edit, say);
    return problem === undefined ? [] : [{ id, position: index + 1, text: problem.text }];
  });
}

/** What stops a form from being saved, each condition named by where its row stands. */
export function webhookConditionIssues(
  form: WebhookConditionForm,
  say: Say = inEnglish,
): ReadonlyArray<string> {
  return unfinishedConditions(form, say).map(
    ({ position, text }) => say`Condition ${position}: ${text}`,
  );
}

/**
 * The form to judge the rest of a save by. An unfinished condition says itself
 * what it lacks, and one that is too long would have the whole source called wrong.
 */
export function withoutUnfinishedWebhookConditions<Form extends WebhookConditionForm>(
  form: Form,
): Form {
  return unfinishedConditions(form, inEnglish).reduce(
    (rest, { id }) => removeWebhookCondition(rest, id),
    form,
  );
}

/** The line under the list's name: what the conditions decide, and how a row is filled in. */
export function webhookConditionsNote(rows: number, say: Say = inEnglish): string {
  return rows === 0
    ? say`Any delivery can start a run.`
    : say`Only a delivery that meets every condition can start a run. Put commas between several values; upper and lower case matter.`;
}

export function webhookConditionsFull(limit: number, say: Say = inEnglish): string {
  return say`${limit} conditions is the most one automation can hold.`;
}

/** Under a condition that stands as it was written. */
export function webhookConditionWrittenNote(say: Say = inEnglish): string {
  return say`Kept as it was written, because this version of Octant cannot show it in parts.`;
}

/** Fields that senders people often connect put in every delivery. */
export function webhookCommonFields(say: Say = inEnglish): ReadonlyArray<WebhookFieldSuggestion> {
  return [
    { field: "headers.x-github-event", label: say`GitHub: kind of event` },
    { field: "body.action", label: say`GitHub: what happened` },
    { field: "body.repository.full_name", label: say`GitHub: repository` },
    { field: "body.sender.login", label: say`GitHub: who did it` },
    { field: "body.ref", label: say`GitHub, GitLab: branch or tag pushed` },
    { field: "body.pull_request.base.ref", label: say`GitHub: branch a pull request goes into` },
    { field: "body.pull_request.draft", label: say`GitHub: whether it is a draft` },
    { field: "body.object_kind", label: say`GitLab: kind of event` },
    { field: "body.object_attributes.action", label: say`GitLab: what happened` },
    { field: "body.type", label: say`Stripe: kind of event` },
  ];
}

const SEEN_FIELDS_MAX = 100;
const SEEN_VALUE_MAX_CHARS = 40;

/**
 * The fields some deliveries held, each with the value it had there: headers
 * and query first, then the body from its outermost names in. A name the
 * grammar cannot write, or one Octant never keeps, is left out, and a name that
 * marks a credential shows no value.
 */
export function webhookFieldsSeen(
  requests: ReadonlyArray<WebhookRequest>,
): ReadonlyArray<WebhookFieldSuggestion> {
  const seen = new Map<string, WebhookFieldSuggestion>();
  const add = (field: string, value: unknown) => {
    if (seen.size >= SEEN_FIELDS_MAX || seen.has(field)) return;
    const text = webhookScalarText(value);
    const expression = readWebhookExpression(field);
    if (
      text === undefined ||
      expression === undefined ||
      field.length > WEBHOOK_CONDITION_MAX_CHARS ||
      webhookExpressionNeverPresent(expression) !== undefined
    )
      return;
    const label = webhookNameMarksCredential(field) ? "" : shownValue(text);
    seen.set(field, label === "" ? { field } : { field, label });
  };
  for (const request of requests) {
    for (const [name, value] of Object.entries(request.headers)) add(`headers.${name}`, value);
    for (const [name, value] of Object.entries(request.query)) add(`query.${name}`, value);
  }
  for (const request of requests) {
    let level: ReadonlyArray<readonly [string, unknown]> = namesIn(
      "body",
      webhookBodyData(request),
    );
    while (level.length > 0 && seen.size < SEEN_FIELDS_MAX) {
      const deeper: Array<readonly [string, unknown]> = [];
      for (const [field, value] of level) {
        if (webhookScalarText(value) !== undefined) add(field, value);
        else if (!Array.isArray(value)) deeper.push(...namesIn(field, value));
        // A list inside a list has no name in the grammar.
        else if (!field.endsWith("[]"))
          deeper.push(...value.map((element: unknown) => [`${field}[]`, element] as const));
      }
      level = deeper;
    }
  }
  return [...seen.values()];
}

/** An object's own names under a path, without those a path would read as something else. */
function namesIn(path: string, value: unknown): ReadonlyArray<readonly [string, unknown]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([name, held]: [string, unknown]) =>
    /^[^\s.[\]{}]+$/.test(name) ? [[`${path}.${name}`, held] as const] : [],
  );
}

function shownValue(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > SEEN_VALUE_MAX_CHARS ? `${line.slice(0, SEEN_VALUE_MAX_CHARS - 1)}…` : line;
}
