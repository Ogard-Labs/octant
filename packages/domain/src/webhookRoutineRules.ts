// What a webhook routine asks of a delivery, read from the keys of its Webhook
// source. One grammar names a value in a delivery for conditions, folding,
// replay keys and placeholders: `body.<path>`, `headers.<name>` and
// `query.<name>`. A path segment ending in `[]` applies the rest of the path to
// each element of an array. Everything here is pure; the spoke reads the
// verified bytes and hands them in.

import {
  AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX,
  AUTOMATION_WEBHOOK_CONDITIONS_MAX,
  AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
} from "@octant/contracts";

/** One delivery as the spoke keeps it: no signature, timestamp or id header. */
export interface WebhookRequest {
  readonly method?: string;
  readonly path?: string;
  readonly contentType?: string;
  /** Lower-case names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  /** Absent when the bytes are not text. */
  readonly body?: string;
}

export interface WebhookPathSegment {
  readonly name: string;
  /** The segment names an array whose elements each take the rest of the path. */
  readonly each: boolean;
}

export type WebhookExpression =
  | { readonly kind: "body"; readonly path: ReadonlyArray<WebhookPathSegment> }
  | { readonly kind: "headers"; readonly name: string }
  | { readonly kind: "query"; readonly name: string };

export type WebhookConditionTest =
  | { readonly kind: "is" | "is-not"; readonly values: ReadonlyArray<string> }
  | { readonly kind: "starts-with"; readonly text: string }
  | { readonly kind: "exists" };

export interface WebhookCondition {
  readonly expression: WebhookExpression;
  readonly test: WebhookConditionTest;
}

export interface WebhookRoutineRules {
  readonly conditions: ReadonlyArray<WebhookCondition>;
}

export type WebhookRoutineRulesReading =
  | { readonly status: "read"; readonly rules: WebhookRoutineRules }
  | {
      readonly status: "refused";
      readonly kind: "unknown-key" | "unreadable-value";
      readonly key: string;
    };

const SEGMENT = /^([^\s.[\]{}]+)(\[\])?$/;
const HEADER_NAME = /^[a-z0-9!#$%&'*+^_`|~.-]+$/;
const QUERY_NAME = /^[^\s{}]+$/;
const NAME_MAX = 128;

/** Reads one expression, or nothing when it is not in the grammar. */
export function readWebhookExpression(text: string): WebhookExpression | undefined {
  const trimmed = text.trim();
  if (trimmed.startsWith("headers.")) {
    const name = trimmed.slice("headers.".length).toLowerCase();
    return name.length <= NAME_MAX && HEADER_NAME.test(name)
      ? { kind: "headers", name }
      : undefined;
  }
  if (trimmed.startsWith("query.")) {
    const name = trimmed.slice("query.".length);
    return name.length <= NAME_MAX && QUERY_NAME.test(name) ? { kind: "query", name } : undefined;
  }
  if (!trimmed.startsWith("body.")) return undefined;
  const path: WebhookPathSegment[] = [];
  for (const segment of trimmed.slice("body.".length).split(".")) {
    const match = SEGMENT.exec(segment);
    if (match?.[1] === undefined || match[1].length > NAME_MAX) return undefined;
    path.push({ name: match[1], each: match[2] !== undefined });
  }
  return { kind: "body", path };
}

/** Reads `<expression> <test>`; tests are `is a, b`, `is-not a, b`, `starts-with text` and `exists`. */
export function readWebhookCondition(text: string): WebhookCondition | undefined {
  const match = /^(\S+)\s+(is-not|is|starts-with|exists)(?:\s+(.*))?$/s.exec(text.trim());
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const expression = readWebhookExpression(match[1]);
  if (expression === undefined) return undefined;
  const argument = match[3]?.trim() ?? "";
  switch (match[2]) {
    case "exists":
      return argument === "" ? { expression, test: { kind: "exists" } } : undefined;
    case "starts-with":
      return argument === ""
        ? undefined
        : { expression, test: { kind: "starts-with", text: argument } };
    default: {
      const values = argument
        .split(",")
        .map((value) => value.trim())
        .filter((value) => value !== "");
      return values.length === 0
        ? undefined
        : { expression, test: { kind: match[2] === "is" ? "is" : "is-not", values } };
    }
  }
}

const CONDITION_KEY = new RegExp(`^${AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX}([1-9][0-9]?)$`);

/**
 * Reads a Webhook source's keys. An empty value is unset. An unknown key, or a
 * value that is not in the grammar, refuses the whole routine, so a Save never
 * stores a rule the spoke would ignore.
 */
export function readWebhookRoutineRules(
  filters: Readonly<Record<string, string>>,
): WebhookRoutineRulesReading {
  const conditions: WebhookCondition[] = [];
  for (const key of Object.keys(filters).sort(compareKeys)) {
    const value = filters[key]?.trim() ?? "";
    if (key === AUTOMATION_WEBHOOK_ENDPOINT_FILTER) continue;
    const condition = CONDITION_KEY.exec(key);
    if (condition?.[1] === undefined || Number(condition[1]) > AUTOMATION_WEBHOOK_CONDITIONS_MAX)
      return { status: "refused", kind: "unknown-key", key };
    if (value === "") continue;
    const read = readWebhookCondition(value);
    if (read === undefined) return { status: "refused", kind: "unreadable-value", key };
    conditions.push(read);
  }
  return { status: "read", rules: { conditions } };
}

/** `when-2` before `when-10`, so refusals and evaluation follow the person's order. */
function compareKeys(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

/** A delivery's body as data: JSON whatever the content type says, or form fields, or nothing. */
export function webhookBodyData(request: WebhookRequest): unknown {
  const body = request.body;
  if (body === undefined) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    /* Not JSON; it may still be form fields. */
  }
  const type = request.contentType?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return undefined;
  const fields: Record<string, string> = {};
  for (const [name, value] of new URLSearchParams(body)) {
    // The first value of a repeated name wins.
    if (!Object.hasOwn(fields, name)) fields[name] = value;
  }
  return fields;
}

/**
 * The values an expression names in a delivery: one for a plain path, one per
 * element for a `[]` segment, or nothing when the path is missing.
 */
export function webhookExpressionValues(
  expression: WebhookExpression,
  request: WebhookRequest,
  body: unknown = webhookBodyData(request),
): ReadonlyArray<unknown> | undefined {
  if (expression.kind === "headers") {
    const value = Object.hasOwn(request.headers, expression.name)
      ? request.headers[expression.name]
      : undefined;
    return value === undefined ? undefined : [value];
  }
  if (expression.kind === "query") {
    const value = Object.hasOwn(request.query, expression.name)
      ? request.query[expression.name]
      : undefined;
    return value === undefined ? undefined : [value];
  }
  const found = walk(body, expression.path);
  return found.length === 0 ? undefined : found;
}

function walk(value: unknown, path: ReadonlyArray<WebhookPathSegment>): ReadonlyArray<unknown> {
  const [segment, ...rest] = path;
  if (segment === undefined) return value === undefined ? [] : [value];
  const next = child(value, segment.name);
  if (next === undefined) return [];
  if (!segment.each) return walk(next, rest);
  if (!Array.isArray(next)) return [];
  return next.flatMap((element: unknown) => walk(element, rest));
}

function child(value: unknown, name: string): unknown {
  if (Array.isArray(value)) {
    if (!/^(0|[1-9][0-9]*)$/.test(name)) return undefined;
    const index = Number(name);
    return index < value.length ? value[index] : undefined;
  }
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, name)) return undefined;
  return (value as Readonly<Record<string, unknown>>)[name];
}

/** A scalar's text, or nothing for an object or array, which only `exists` can test. */
export function webhookScalarText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null) return "null";
  return undefined;
}

function conditionHolds(
  condition: WebhookCondition,
  request: WebhookRequest,
  body: unknown,
): boolean {
  const values = webhookExpressionValues(condition.expression, request, body);
  const test = condition.test;
  if (test.kind === "exists") return values !== undefined;
  if (test.kind === "is-not") {
    if (values === undefined) return true;
    return values.every((value) => {
      const text = webhookScalarText(value);
      return text !== undefined && !test.values.includes(text);
    });
  }
  if (values === undefined) return false;
  return values.some((value) => {
    const text = webhookScalarText(value);
    if (text === undefined) return false;
    return test.kind === "starts-with" ? text.startsWith(test.text) : test.values.includes(text);
  });
}

/** Whether a delivery meets every condition; a routine with none takes every delivery. */
export function webhookDeliveryMatches(
  rules: WebhookRoutineRules,
  request: WebhookRequest,
): boolean {
  if (rules.conditions.length === 0) return true;
  const body = webhookBodyData(request);
  return rules.conditions.every((condition) => conditionHolds(condition, request, body));
}
