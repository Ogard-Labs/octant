// What an agent may set on a webhook routine besides its endpoint: the
// conditions, folding, maximum age and replay key a person sets in the
// editor. They become the Webhook source's trigger keys, so the trigger reads
// them exactly as it reads a person's.

import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_CONDITIONS_MAX,
  AUTOMATION_WEBHOOK_FOLD_SECONDS_MAX,
  AUTOMATION_WEBHOOK_MAX_AGE_MINUTES_MAX,
  AUTOMATION_WEBHOOK_FOLD_BY_FILTER,
  AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER,
  AUTOMATION_WEBHOOK_MAX_AGE_FILTER,
  AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER,
} from "@octant/contracts";
import {
  readWebhookCondition,
  readWebhookRoutineRules,
  splitWebhookCondition,
} from "@octant/domain";
import { WEBHOOK_COMPARISON_LABELS } from "@octant/domain/webhook-condition-form";
import { cardLine } from "./agentEventTriggers";

const FILTER_VALUE_MAX = 256;

/** What the automation form and an approval card call each key that is no condition. */
export const WEBHOOK_KEY_LABELS = {
  [AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER]: "Wait and start one run for all that come within",
  [AUTOMATION_WEBHOOK_FOLD_BY_FILTER]: "Wait only for deliveries with the same",
  [AUTOMATION_WEBHOOK_MAX_AGE_FILTER]: "Skip deliveries older than",
  [AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER]: "Skip repeats within seven days, told apart by",
} as const;

const SCALAR_INPUTS = [
  { input: "webhookFoldSeconds", key: AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER, type: "integer" },
  { input: "webhookFoldBy", key: AUTOMATION_WEBHOOK_FOLD_BY_FILTER, type: "string" },
  { input: "webhookMaxAgeMinutes", key: AUTOMATION_WEBHOOK_MAX_AGE_FILTER, type: "integer" },
  { input: "webhookReplayKey", key: AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER, type: "string" },
] as const;

export const WEBHOOK_ROUTINE_INPUT_NAMES: ReadonlyArray<string> = [
  "webhookConditions",
  ...SCALAR_INPUTS.map((entry) => entry.input),
];

/**
 * The tool schema's properties for the five inputs. The proposal tool
 * describes them once; an update takes the same names, where `null` clears a
 * value and an empty `webhookConditions` clears every condition, and its help
 * says so, so the update schema carries only their types.
 */
export function webhookRoutineInputProperties(clearable: boolean): Record<string, unknown> {
  if (clearable) {
    return {
      webhookConditions: { type: "array", items: { type: "string" } },
      webhookFoldSeconds: { type: ["integer", "null"] },
      webhookFoldBy: { type: ["string", "null"] },
      webhookMaxAgeMinutes: { type: ["integer", "null"] },
      webhookReplayKey: { type: ["string", "null"] },
    };
  }
  return {
    webhookConditions: {
      type: "array",
      items: { type: "string" },
      maxItems: AUTOMATION_WEBHOOK_CONDITIONS_MAX,
      description:
        '"<expr> is a, b|is-not a, b|starts-with x|exists"; expr body.a.b (b[] each), headers.x or query.x; all must hold',
    },
    webhookFoldSeconds: {
      type: "integer",
      minimum: 1,
      maximum: AUTOMATION_WEBHOOK_FOLD_SECONDS_MAX,
    },
    webhookFoldBy: { type: "string" },
    webhookMaxAgeMinutes: {
      type: "integer",
      minimum: 1,
      maximum: AUTOMATION_WEBHOOK_MAX_AGE_MINUTES_MAX,
    },
    webhookReplayKey: { type: "string", description: "{{body.id}}; seen in 7d: no run" },
  };
}

export type WebhookRoutineInputs =
  | { readonly status: "none" }
  | {
      readonly status: "read";
      /** The routine's trigger keys with these inputs applied. */
      readonly apply: (
        filters: Readonly<Record<string, string>>,
      ) => Readonly<Record<string, string>>;
    }
  | { readonly status: "invalid"; readonly message: string };

/** Reads the five inputs from a tool call's fields; it does not judge their grammar. */
export function readWebhookRoutineInputs(
  fields: ReadonlyMap<string, unknown>,
): WebhookRoutineInputs {
  if (!WEBHOOK_ROUTINE_INPUT_NAMES.some((name) => fields.has(name))) return { status: "none" };
  const changes = new Map<string, string | undefined>();
  let conditions: ReadonlyArray<string> | undefined;
  const rawConditions = fields.get("webhookConditions");
  if (rawConditions !== undefined && rawConditions !== null) {
    if (
      !Array.isArray(rawConditions) ||
      rawConditions.length > AUTOMATION_WEBHOOK_CONDITIONS_MAX ||
      !rawConditions.every(
        (entry): entry is string =>
          typeof entry === "string" &&
          entry.trim() !== "" &&
          entry.trim().length <= FILTER_VALUE_MAX,
      )
    ) {
      return {
        status: "invalid",
        message: `webhookConditions is a list of at most ${AUTOMATION_WEBHOOK_CONDITIONS_MAX} conditions, each "<expression> <test>".`,
      };
    }
    conditions = rawConditions.map((entry) => entry.trim());
  } else if (rawConditions === null) {
    conditions = [];
  }
  for (const { input, key, type } of SCALAR_INPUTS) {
    const raw = fields.get(input);
    if (raw === undefined) continue;
    if (raw === null) {
      changes.set(key, undefined);
      continue;
    }
    if (type === "integer" ? !Number.isInteger(raw) : typeof raw !== "string") {
      return {
        status: "invalid",
        message: `${input} is ${type === "integer" ? "a whole number" : "text"}, or null to clear it.`,
      };
    }
    const value = String(raw).trim();
    if (value.length > FILTER_VALUE_MAX) {
      return { status: "invalid", message: `${input} is at most ${FILTER_VALUE_MAX} characters.` };
    }
    changes.set(key, value === "" ? undefined : value);
  }
  return {
    status: "read",
    apply: (filters) => {
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(filters)) {
        if (conditions !== undefined && key.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX))
          continue;
        if (changes.has(key)) continue;
        next[key] = value;
      }
      conditions?.forEach((condition, index) => {
        next[`${AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX}${index + 1}`] = condition;
      });
      for (const [key, value] of changes) if (value !== undefined) next[key] = value;
      return next;
    },
  };
}

/** Why the Webhook source would not bind these keys, named by the tool input that set them. */
export function webhookRoutineKeysRefusal(
  filters: Readonly<Record<string, string>>,
): { readonly reason: string; readonly message: string } | undefined {
  const reading = readWebhookRoutineRules(filters);
  if (reading.status === "read") return undefined;
  const input = inputNameOf(reading.key);
  return {
    reason: reading.kind,
    message:
      reading.kind === "unknown-key"
        ? `${input} is not a key the Webhook source reads.`
        : reading.kind === "never-present"
          ? `${input} ${neverPresentText(reading.key, filters[reading.key] ?? "", reading.reason)}`
          : `${input} cannot be read: "${filters[reading.key] ?? ""}". ${GRAMMAR}`,
  };
}

const GRAMMAR =
  'Conditions are "<expression> <test>", expressions body.<path>, headers.<name> or query.<name>, and a replay key holds at least one {{expression}}.';

function neverPresentText(key: string, value: string, reason: string): string {
  return `"${value}" can never ${key.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX) ? "hold" : "fill"}: ${reason}.`;
}

/** Why a Save of these keys from the routine editor is refused, in the words of what the person typed. */
export function webhookRoutineSaveRefusal(
  filters: Readonly<Record<string, string>>,
): string | undefined {
  const reading = readWebhookRoutineRules(filters);
  if (reading.status === "read") return undefined;
  const value = filters[reading.key] ?? "";
  return reading.kind === "unknown-key"
    ? `The Webhook source does not read ${reading.key}.`
    : reading.kind === "never-present"
      ? neverPresentText(reading.key, value, reading.reason)
      : unreadableInForm(reading.key, value);
}

/** What a field of the form takes, for a value it cannot read. */
function unreadableInForm(key: string, value: string): string {
  switch (key) {
    case AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER:
      return `“${WEBHOOK_KEY_LABELS[key]}” takes a whole number of seconds from 1 to ${AUTOMATION_WEBHOOK_FOLD_SECONDS_MAX.toLocaleString("en-US")}.`;
    case AUTOMATION_WEBHOOK_MAX_AGE_FILTER:
      return `“${WEBHOOK_KEY_LABELS[key]}” takes a whole number of minutes from 1 to ${AUTOMATION_WEBHOOK_MAX_AGE_MINUTES_MAX.toLocaleString("en-US")}.`;
    case AUTOMATION_WEBHOOK_FOLD_BY_FILTER:
      return `“${WEBHOOK_KEY_LABELS[key]}” takes a field, like body.pull_request.number.`;
    case AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER:
      return `“${WEBHOOK_KEY_LABELS[key]}” takes a value from the delivery in double braces, like {{body.id}}.`;
    default:
      return `“${value}” is not a condition Octant can read. Choose its field, comparison and value again, or remove it.`;
  }
}

/**
 * A condition in the words the automation form has for it. The values stand in
 * quotes: `is` with the value "not closed" would otherwise read as **is not**.
 */
function conditionInWords(text: string): string {
  const parts = splitWebhookCondition(text);
  const test = readWebhookCondition(text)?.test;
  if (parts === undefined || test === undefined) return text;
  const values =
    test.kind === "exists" ? [] : test.kind === "starts-with" ? [test.text] : test.values;
  return [
    parts.field,
    WEBHOOK_COMPARISON_LABELS[test.kind],
    ...(values.length === 0 ? [] : [values.map((value) => `"${value}"`).join(", ")]),
  ].join(" ");
}

/** One rule of a webhook routine: as stored, and as an approval card says it. */
interface WebhookRule {
  readonly condition: boolean;
  readonly stored: string;
  readonly line: string;
}

function webhookRules(filters: Readonly<Record<string, string>>): ReadonlyArray<WebhookRule> {
  const conditions = Object.entries(filters).flatMap(([key, value]) =>
    key.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX)
      ? // Its number says only where it stands in the list.
        [{ condition: true, stored: value, line: `Only when: ${conditionInWords(value)}` }]
      : [],
  );
  const others = SCALAR_INPUTS.flatMap(({ key }) => {
    const value = filters[key];
    if (value === undefined) return [];
    const unit =
      key === AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER
        ? " second"
        : key === AUTOMATION_WEBHOOK_MAX_AGE_FILTER
          ? " minute"
          : "";
    const amount = `${value}${unit}${unit === "" || value === "1" ? "" : "s"}`;
    return [
      {
        condition: false,
        stored: `${key}: ${value}`,
        line: `${WEBHOOK_KEY_LABELS[key]}: ${amount}`,
      },
    ];
  });
  return [...conditions, ...others].map((rule) => ({ ...rule, line: cardLine(rule.line) }));
}

/** The lines a person's card shows for these keys, so it shows exactly what will run. */
export function webhookRoutineKeysSummary(
  filters: Readonly<Record<string, string>>,
): ReadonlyArray<string> {
  return webhookRules(filters).map((rule) => rule.line);
}

/**
 * The card's lines for a change of these keys: each rule it adds, each it
 * takes away, and how many stay. None where the rules are the same.
 */
export function webhookRoutineKeysChange(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
): ReadonlyArray<string> {
  const had = webhookRules(before);
  const has = webhookRules(after);
  const added = has.filter((rule) => !had.some((old) => old.stored === rule.stored));
  const gone = had.filter((rule) => !has.some((next) => next.stored === rule.stored));
  if (added.length === 0 && gone.length === 0) return [];
  const kept = has.length - added.length;
  const opened =
    gone.some((rule) => rule.condition) && !has.some((rule) => rule.condition)
      ? " After this, any delivery can start one."
      : "";
  return [
    `Which deliveries start a run changes.${opened}`,
    ...(added.length === 0 ? [] : ["New:", ...added.map((rule) => rule.line)]),
    ...(gone.length === 0 ? [] : ["Taken away:", ...gone.map((rule) => rule.line)]),
    ...(kept === 0
      ? []
      : [kept === 1 ? "1 other rule stays as it is." : `${kept} other rules stay as they are.`]),
  ];
}

function inputNameOf(key: string): string {
  if (key.startsWith(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX)) {
    const index = Number(key.slice(AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX.length));
    return Number.isInteger(index) && index >= 1 ? `webhookConditions[${index - 1}]` : key;
  }
  return SCALAR_INPUTS.find((entry) => entry.key === key)?.input ?? key;
}
