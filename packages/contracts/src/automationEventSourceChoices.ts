import { Schema } from "effect";
import { AUTOMATION_EVENT_FILTERS_MAX } from "./automationEvents";

// The event sources a host offers the Automations editor live apart from
// `automationEvents.ts`: only that editor reads them, and that module loads
// with the app.

const text = (maximum: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximum));

export const AutomationEventSourceFieldOption = Schema.Struct({
  value: text(128),
  label: text(128),
  /**
   * What the person should know while this option is chosen, shown under its
   * field until the field `untilFilled` names holds a value. A client that
   * predates it ignores it.
   */
  note: Schema.optional(Schema.Struct({ text: text(256), untilFilled: Schema.optional(text(64)) })),
});
export type AutomationEventSourceFieldOption = typeof AutomationEventSourceFieldOption.Type;

export const AutomationEventSourceField = Schema.Struct({
  id: text(64),
  label: text(128),
  required: Schema.Boolean,
  placeholder: Schema.optional(text(128)),
  options: Schema.optional(
    Schema.Array(AutomationEventSourceFieldOption).check(Schema.isMaxLength(100)),
  ),
});
export const AutomationEventSourceChoice = Schema.Struct({
  integrationId: text(256),
  sourceId: text(256),
  label: text(256),
  fields: Schema.Array(AutomationEventSourceField).check(
    Schema.isMaxLength(AUTOMATION_EVENT_FILTERS_MAX),
  ),
  /**
   * The source reads back to its previous window, so a routine on it starts
   * with no limit on automatic runs or on waiting events.
   */
  readsBack: Schema.optional(Schema.Literal(true)),
  /**
   * An agent in a folder or checkout thread may create and edit a routine on this
   * source, through the same fields and the provider's own `bind` (maintainer
   * decision, 2026-12-09). Absent, only the person sets it.
   */
  agentSettable: Schema.optional(Schema.Literal(true)),
});
export type AutomationEventSourceChoice = typeof AutomationEventSourceChoice.Type;
export const AutomationEventSourceChoices = Schema.Array(AutomationEventSourceChoice).check(
  Schema.isMaxLength(64),
);
