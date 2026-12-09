import {
  AUTOMATION_EVENT_FILTERS_MAX,
  type AutomationEventSourceChoice,
  type AutomationIntegrationEventTrigger,
} from "@octant/contracts";

/**
 * An agent's event trigger goes through the same seam as the person's editor:
 * the host offers only the choices a provider marks `agentSettable`, checks
 * the filter keys against that choice's own fields, and leaves the values to
 * the provider's `bind`. The host learns no source's vocabulary, so a
 * disabled plugin's choices, and with them its agent path, are simply absent
 * (maintainer decision, 2026-12-09).
 */

/** What an agent names: a listed source, and its filter values by field id. */
export interface AgentEventTriggerRequest {
  readonly source?: string;
  readonly filters?: Readonly<Record<string, string>>;
}

export type AgentEventTrigger =
  | {
      readonly status: "ok";
      readonly integrationId: string;
      readonly sourceId: string;
      readonly label: string;
      readonly filters: Readonly<Record<string, string>>;
    }
  | { readonly status: "refused"; readonly message: string };

/** A source as an agent lists it, with the fields its filters take. */
export interface AgentEventSourceListing {
  readonly source: string;
  readonly label: string;
  readonly fields: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly required: boolean;
    readonly placeholder?: string;
    readonly values?: ReadonlyArray<string>;
  }>;
}

/** The single identifier an agent names a choice by. */
export function agentEventSourceId(
  choice: Pick<AutomationEventSourceChoice, "integrationId" | "sourceId">,
): string {
  return `${choice.integrationId}/${choice.sourceId}`;
}

export function agentEventSourceListing(
  choices: ReadonlyArray<AutomationEventSourceChoice>,
): ReadonlyArray<AgentEventSourceListing> {
  return choices
    .filter((choice) => choice.agentSettable === true)
    .map((choice) => ({
      source: agentEventSourceId(choice),
      label: choice.label,
      fields: choice.fields.map((field) => ({
        id: field.id,
        label: field.label,
        required: field.required,
        ...(field.placeholder === undefined ? {} : { placeholder: field.placeholder }),
        ...(field.options === undefined || field.options.length === 0
          ? {}
          : { values: field.options.map((option) => option.value) }),
      })),
    }));
}

/**
 * An agent's filters: undefined when none is given, null when the value is
 * not an object of text values.
 */
export function readAgentEventFilters(
  value: unknown,
): Readonly<Record<string, string>> | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.some(([, entry]) => typeof entry !== "string")) return null;
  return Object.fromEntries(entries) as Readonly<Record<string, string>>;
}

/**
 * A value as one plain line of an approval card: controls, bidi overrides
 * and zero-width characters go, and whitespace runs collapse, so an agent's
 * value cannot add a card line or make its line read as something else.
 */
export function cardLine(text: string): string {
  return [...text]
    .filter((character) => {
      const code = character.charCodeAt(0);
      return !(
        code === 0x061c ||
        (code >= 0x200b && code <= 0x200f) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2060 && code <= 0x2069) ||
        code === 0xfeff
      );
    })
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || (code >= 0x7f && code <= 0x9f) ? " " : character;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** The trigger key the filter limit of the contract allows per value. */
const FILTER_VALUE_MAX = 256;

/**
 * Resolves an agent's request, or an edit of `current`, to a choice it may
 * set. Absent filters on an edit keep the routine's own.
 */
export function resolveAgentEventTrigger(
  choices: ReadonlyArray<AutomationEventSourceChoice>,
  request: AgentEventTriggerRequest,
  current?: AutomationIntegrationEventTrigger,
): AgentEventTrigger {
  const settable = choices.filter((choice) => choice.agentSettable === true);
  const refused = (message: string) => ({ status: "refused", message }) as const;
  if (
    current !== undefined &&
    !settable.some((choice) => agentEventSourceId(choice) === agentEventSourceId(current))
  )
    return refused(
      "Only a routine on an event source an agent may set takes source and filters, and its source must still be connected.",
    );
  const source =
    request.source?.trim() ?? (current === undefined ? undefined : agentEventSourceId(current));
  if (source === undefined || source === "")
    return refused("Name the event source, as octant_routines sources lists it.");
  const matching = settable.filter((choice) => agentEventSourceId(choice) === source);
  const choice = matching[0];
  if (choice === undefined || matching.length > 1)
    return refused(
      `No event source an agent may set is listed as ${source}. List them with octant_routines sources.`,
    );
  const given = request.filters ?? current?.filters ?? {};
  const fields = new Map(choice.fields.map((field) => [field.id, field]));
  const filters: Record<string, string> = {};
  for (const [key, value] of Object.entries(given)) {
    if (!fields.has(key))
      return refused(
        `${choice.label} has no field ${key}; its fields are ${[...fields.keys()].join(", ")}.`,
      );
    const trimmed = value.trim();
    if (trimmed.length > FILTER_VALUE_MAX)
      return refused(`Each filter value fits in ${FILTER_VALUE_MAX} characters.`);
    if (trimmed !== "") filters[key] = trimmed;
  }
  const missing = choice.fields.filter(
    (field) => field.required && filters[field.id] === undefined,
  );
  if (missing.length > 0)
    return refused(`${choice.label} needs ${missing.map((field) => field.id).join(", ")}.`);
  if (Object.keys(filters).length > AUTOMATION_EVENT_FILTERS_MAX)
    return refused(`A trigger holds at most ${AUTOMATION_EVENT_FILTERS_MAX} filters.`);
  return {
    status: "ok",
    integrationId: choice.integrationId,
    sourceId: choice.sourceId,
    label: choice.label,
    filters,
  };
}
