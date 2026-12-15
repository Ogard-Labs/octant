import { decodeSpendCeilingReservationId, type SpendCeilingThreadType } from "@octant/contracts";
import type { ProviderBackgroundSummarySpend } from "@octant/provider-sdk/driver";
import type { SpendCeilingService } from "../spendCeilingService";

/**
 * The spend port a session's driver reserves a summary it prepares ahead of
 * time against. It reserves as a compaction a rule starts does: an upper bound
 * on the thread's and its Project's ceilings, not counted as a turn, settled
 * once with the tokens the summary spent. A refusal reserves nothing.
 */
export function backgroundSummarySpend(
  spendCeiling: Pick<SpendCeilingService, "admit" | "settle">,
  thread: {
    readonly threadId: string;
    readonly threadType: SpendCeilingThreadType;
    readonly projectId?: string;
  },
  uuid: () => string,
): ProviderBackgroundSummarySpend {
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
        settle: (spentTokens) => {
          if (settled) return;
          settled = true;
          spendCeiling.settle({
            reservationId,
            ...(spentTokens > 0 ? { observedTokens: spentTokens } : {}),
          });
        },
      };
    },
  };
}
