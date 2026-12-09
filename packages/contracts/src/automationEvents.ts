import { Schema } from "effect";
import { NonNegativeInt } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";

const text = (maximum: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximum));
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const count = NonNegativeInt;

/**
 * The webhook source a spoke contributes for its own endpoints. A routine names
 * one endpoint in the filter `endpoint`; deliveries arrive as events whose data
 * is the sender's payload, framed as outside content like any event's.
 */
export const AUTOMATION_WEBHOOK_INTEGRATION_ID = "octant.webhooks";
export const AUTOMATION_WEBHOOK_SOURCE_ID = "endpoint";
export const AUTOMATION_WEBHOOK_ENDPOINT_FILTER = "endpoint";
/**
 * Optional keys of the Webhook source, each read by the spoke from the
 * verified delivery: conditions `when-1` to `when-32`, folding a burst into
 * one run, a maximum age, and a replay key.
 *
 * Thirty-two conditions of at most 256 characters hold 8,192 characters, the
 * bound on a routine's task, and 32 is the count the contract's other lists
 * on one routine keep (notification references, proposals): the definition
 * is journaled on every edit and sent whole to every client.
 */
export const AUTOMATION_WEBHOOK_CONDITIONS_MAX = 32;
export const AUTOMATION_WEBHOOK_CONDITION_FILTER_PREFIX = "when-";
export const AUTOMATION_WEBHOOK_FOLD_SECONDS_FILTER = "fold-seconds";
export const AUTOMATION_WEBHOOK_FOLD_BY_FILTER = "fold-by";
export const AUTOMATION_WEBHOOK_MAX_AGE_FILTER = "max-age-minutes";
export const AUTOMATION_WEBHOOK_REPLAY_KEY_FILTER = "replay-key";
/**
 * A spoke keeps a delivery, and the records folding and replay keys read, for
 * seven days (`WEBHOOK_DEDUPE_RETENTION_MS`), so no delivery a routine reads is
 * older: a fold window or maximum age past that would never act. The floors are
 * the smallest whole unit; zero would fold nothing or skip every delivery,
 * which an empty key already says or no routine wants.
 */
export const AUTOMATION_WEBHOOK_FOLD_SECONDS_MAX = 7 * 24 * 60 * 60;
export const AUTOMATION_WEBHOOK_MAX_AGE_MINUTES_MAX = 7 * 24 * 60;

/**
 * How many filter keys a trigger holds and how many fields a source offers:
 * a webhook routine's conditions beside its endpoint, folding, maximum age and
 * replay key.
 */
export const AUTOMATION_EVENT_FILTERS_MAX = AUTOMATION_WEBHOOK_CONDITIONS_MAX + 5;

/** A routine's limit the person may leave empty: a whole number of at least 1, no maximum. */
const optionalLimit = Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)));

export const AutomationIntegrationEventTrigger = Schema.Struct({
  kind: Schema.Literal("integration-event"),
  integrationId: text(256),
  sourceId: text(256),
  filters: Schema.Record(text(64), Schema.String.check(Schema.isMaxLength(256))).check(
    Schema.makeFilter((filters) => Object.keys(filters).length <= AUTOMATION_EVENT_FILTERS_MAX),
  ),
  sourceIdentity: Schema.optional(digest),
  sourceLabel: Schema.optional(text(256)),
  pollMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  /**
   * Automatic starts per arm before the routine needs Review. Absent means no
   * allowance: every matching event starts a run.
   */
  automaticStartLimit: optionalLimit,
  /**
   * Events that may wait to be claimed before the routine needs Review. Absent
   * means no cap for a source that reads back to its previous window
   * (`IntegrationEventSource.readsBack`) and 32 for any other.
   */
  pendingLimit: optionalLimit,
});
export type AutomationIntegrationEventTrigger = typeof AutomationIntegrationEventTrigger.Type;

/**
 * An event's data, for every source. A webhook delivery's request travels whole
 * up to this, and a larger one is shrunk with every cut marked, so a routine's
 * placeholders fill from what the sender sent.
 */
export const AUTOMATION_EVENT_DATA_MAX_CHARS = 120_000;

export const AutomationIntegrationEvent = Schema.Struct({
  id: text(256),
  label: text(256),
  occurredAt: UtcTimestamp,
  url: Schema.optional(text(512).check(Schema.isPattern(/^https:\/\//))),
  data: Schema.String.check(Schema.isMaxLength(AUTOMATION_EVENT_DATA_MAX_CHARS)),
  /**
   * The SHA-256 of `data` when a look journals a pending event again: its data
   * is journaled only on the look that first records it, and empty after.
   */
  dataDigest: Schema.optional(digest),
  /** A source's own attribution, never inferred from arbitrary event text. */
  routineOutput: Schema.Boolean,
});
export type AutomationIntegrationEvent = typeof AutomationIntegrationEvent.Type;

/** Coverage receipt before a source applies event filters; identifiers carry no event bodies. */
export const AutomationEventSourceWindow = Schema.Struct({
  ids: Schema.Array(text(256)).check(Schema.isMaxLength(256)),
  atLimit: Schema.Boolean,
}).check(
  Schema.makeFilter(
    (window) =>
      new Set(window.ids).size === window.ids.length && (!window.atLimit || window.ids.length > 0),
  ),
);
export type AutomationEventSourceWindow = typeof AutomationEventSourceWindow.Type;

export const AutomationEventSourceCheckpoint = Schema.Struct({
  sourceIdentity: digest,
  observationRevision: count,
  automaticStarts: count,
  baselineReady: Schema.Boolean,
  seen: Schema.Array(text(256)).check(Schema.isMaxLength(256)),
  /** Bounded by the trigger's `pendingLimit`, or by none for a source that reads back. */
  pending: Schema.Array(AutomationIntegrationEvent),
  /** Last complete source observation; failed attempts do not advance coverage. */
  observedAt: UtcTimestamp,
  observedWindow: Schema.optional(Schema.Array(text(256)).check(Schema.isMaxLength(256))),
  phase: Schema.Literals(["arming", "watching", "held", "unavailable", "needs-rearm"]),
  reason: Schema.optional(
    Schema.Literals([
      "source-unavailable",
      "source-changed",
      "source-limit",
      "routine-output",
      "busy-input",
      "automatic-start-limit",
      "activity-history-limit",
      /**
       * The host stopped between writing a claimed run and journaling its look,
       * so events that look first saw are gone; re-arm's baseline skips them.
       * Set only when the projection is rebuilt, never journaled.
       */
      "events-lost",
    ]),
  ),
  coverageGap: Schema.Boolean,
}).check(
  Schema.makeFilter(
    (checkpoint) =>
      new Set(checkpoint.seen).size === checkpoint.seen.length &&
      new Set(checkpoint.pending.map((event) => event.id)).size === checkpoint.pending.length &&
      new Set(checkpoint.observedWindow ?? []).size === (checkpoint.observedWindow?.length ?? 0),
  ),
);
export type AutomationEventSourceCheckpoint = typeof AutomationEventSourceCheckpoint.Type;

export const AutomationIntegrationEventReceipt = Schema.Struct({
  checkpoint: AutomationEventSourceCheckpoint,
  event: AutomationIntegrationEvent,
});
export type AutomationIntegrationEventReceipt = typeof AutomationIntegrationEventReceipt.Type;
