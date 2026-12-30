import { Schema } from "effect";
import {
  AutomationThreadDefinition,
  AutomationFinishWaitRecord,
  AutomationId,
  AutomationRun,
  AutomationSummary,
  MAX_AUTOMATION_HISTORY_ENTRIES,
  MAX_AUTOMATION_QUERY_CURSOR_LENGTH,
  MAX_AUTOMATION_QUERY_LIMIT,
} from "./automation";
import { AutomationEventSourceCheckpoint } from "./automationEvents";
import { AutomationFileSourceSummary } from "./automationFileArrival";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

// The host's answers to the Automations view's list, detail and history reads
// live apart from `automation.ts`: only that view's client decodes them, and
// that module loads with the app.

export const AutomationListResponse = Schema.Struct({
  kind: Schema.Literal("automation-list"),
  items: Schema.Array(AutomationSummary).check(Schema.isMaxLength(MAX_AUTOMATION_QUERY_LIMIT)),
  /**
   * Present when the host could not rebuild Automation history at start: the
   * list is empty because nothing loaded, not because none exist, and nothing
   * is scheduled.
   */
  historyUnavailable: Schema.optional(Schema.Literal(true)),
  nextCursor: Schema.optional(
    Schema.String.check(Schema.isMaxLength(MAX_AUTOMATION_QUERY_CURSOR_LENGTH)),
  ),
  /**
   * Counts over every Automation the caller may see on this host for the
   * queried mode and Project, not just this page, so the header stays true
   * while the list pages. `succeeded` counts runs that completed, and
   * `ended` the runs no longer going, which is what a share is of; a host that
   * sends none counts every run.
   */
  totals: Schema.optional(
    Schema.Struct({
      automations: NonNegativeInt,
      enabled: NonNegativeInt,
      windowDays: Schema.Literal(30),
      runs: NonNegativeInt,
      succeeded: NonNegativeInt,
      ended: Schema.optional(NonNegativeInt),
    }),
  ),
});
export type AutomationListResponse = typeof AutomationListResponse.Type;

export const AutomationDetailResponse = Schema.Struct({
  eventSource: Schema.optional(AutomationEventSourceCheckpoint),
  /** Events the routine's source left out while it watched, since it was last armed. */
  eventSourceNotRun: Schema.optional(NonNegativeInt),
  fileSource: Schema.optional(AutomationFileSourceSummary),
  finishWait: Schema.optional(AutomationFinishWaitRecord),
  kind: Schema.Literal("automation-detail"),
  automation: AutomationThreadDefinition,
  runs: Schema.Array(AutomationRun).check(Schema.isMaxLength(MAX_AUTOMATION_HISTORY_ENTRIES)),
});
export type AutomationDetailResponse = typeof AutomationDetailResponse.Type;

export const AutomationHistoryResponse = Schema.Struct({
  kind: Schema.Literal("automation-history"),
  automationId: AutomationId,
  runs: Schema.Array(AutomationRun).check(Schema.isMaxLength(MAX_AUTOMATION_HISTORY_ENTRIES)),
  nextCursor: Schema.optional(
    Schema.String.check(Schema.isMaxLength(MAX_AUTOMATION_QUERY_CURSOR_LENGTH)),
  ),
});
export type AutomationHistoryResponse = typeof AutomationHistoryResponse.Type;

export const AutomationQueryResponse = Schema.Union([
  AutomationListResponse,
  AutomationDetailResponse,
  AutomationHistoryResponse,
]);
export type AutomationQueryResponse = typeof AutomationQueryResponse.Type;
export const AutomationQueryResult = AutomationQueryResponse;
export type AutomationQueryResult = AutomationQueryResponse;

export const decodeAutomationQueryResponse = Schema.decodeUnknownSync(
  AutomationQueryResponse,
  STRICT_DECODE_OPTIONS,
);
