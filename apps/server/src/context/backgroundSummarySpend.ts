import {
  BACKGROUND_SUMMARY_REQUEST_SHAPE,
  BACKGROUND_SUMMARY_USAGE_AGGREGATE_TYPE,
  decodeSpendCeilingReservationId,
  type ProviderInstanceId,
  type ProviderModelId,
  type SpendCeilingThreadType,
  type TurnUsage,
} from "@octant/contracts";
import type { ProviderBackgroundSummarySpend } from "@octant/provider-sdk/driver";
import { recordOneShotUsage, type OneShotUsageLedger } from "../shield/shieldUsageLedger";
import type { SpendCeilingService } from "../spendCeilingService";

/** Journals what a summary prepared ahead of time spent, under its thread. */
export type RecordBackgroundSummaryUsage = (input: {
  readonly threadId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly usage: TurnUsage;
}) => void;

/**
 * Journals a background summary's usage under its thread, by the pricing and
 * unreported-usage rules every request without a context plan follows.
 */
export function backgroundSummaryUsageRecorder(
  ledger: OneShotUsageLedger,
): RecordBackgroundSummaryUsage {
  return (input) =>
    recordOneShotUsage(ledger, {
      ...input,
      aggregateType: BACKGROUND_SUMMARY_USAGE_AGGREGATE_TYPE,
      requestShape: BACKGROUND_SUMMARY_REQUEST_SHAPE,
    });
}

/**
 * The spend port a session's driver reserves a summary it prepares ahead of
 * time against. It reserves as a compaction a rule starts does: an upper bound
 * on the thread's and its Project's ceilings, not counted as a turn. Settling
 * journals the reported usage under the thread, where those ceilings count it,
 * then releases the reservation. A refusal reserves nothing.
 *
 * Undefined, so the driver prepares nothing, when the host has no ceiling or
 * no ledger to record the spend on: a summary paid for but counted nowhere is
 * the spend this port exists to prevent.
 */
export function backgroundSummarySpend(
  spendCeiling:
    | {
        readonly admit: SpendCeilingService["admit"];
        readonly settle: SpendCeilingService["settle"];
        readonly recordBackgroundSummaryUsage?: RecordBackgroundSummaryUsage;
      }
    | undefined,
  thread: {
    readonly threadId: string;
    readonly threadType: SpendCeilingThreadType;
    readonly projectId?: string;
    readonly providerInstanceId: ProviderInstanceId;
  },
  uuid: () => string,
): ProviderBackgroundSummarySpend | undefined {
  const record = spendCeiling?.recordBackgroundSummaryUsage;
  if (spendCeiling === undefined || record === undefined) return undefined;
  return {
    reserve: (upperBoundTokens) => {
      const reservationId = decodeSpendCeilingReservationId(uuid());
      const admission = spendCeiling.admit({
        reservationId,
        threadId: thread.threadId,
        threadType: thread.threadType,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
        turnUpperBoundTokens: upperBoundTokens,
        countsAsTurn: false,
      });
      if (admission.status === "refused") return { status: "refused" };
      let settled = false;
      return {
        status: "reserved",
        settle: (spent) => {
          if (settled) return;
          settled = true;
          if (spent.status === "reported") {
            try {
              record({
                threadId: thread.threadId,
                providerInstanceId: thread.providerInstanceId,
                modelId: spent.modelId,
                usage: spent.usage,
              });
            } catch {
              // A usage write may fail during host shutdown; the driver settles
              // from a background callback that has no one to report it to.
            }
          }
          const observedTokens =
            spent.status === "reported" ? spent.usage.inputTokens + spent.usage.outputTokens : 0;
          spendCeiling.settle({
            reservationId,
            ...(observedTokens > 0 ? { observedTokens } : {}),
          });
        },
      };
    },
  };
}

/** Spreads the port into a session's launch options only when there is one. */
export function backgroundSummarySpendOption(spend: ProviderBackgroundSummarySpend | undefined): {
  readonly backgroundSummarySpend?: ProviderBackgroundSummarySpend;
} {
  return spend === undefined ? {} : { backgroundSummarySpend: spend };
}
