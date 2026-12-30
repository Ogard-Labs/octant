import type {
  CodePlannerProposalRefusalReason,
  CoordinatorFallbackReview,
  CoordinatorRecordedSpend,
  CoordinatorWorkerTask,
  ProjectAccessLimit,
  ProviderExecutionPolicy,
} from "@octant/contracts";
import { accessLevelName } from "./accessLevelNames";
import { ACCESS_POSTURE_RANK } from "./checkoutThreadPolicy";
import {
  levelWithinProjectLimit,
  permissionModeOf,
  projectAccessLimitName,
} from "./guardrailPolicy";
import { LOCAL_PRICING_REVISION } from "./localUsagePricing";

/**
 * Pure policies for Coordinator Delegation Preview:
 * - recorded spend of earlier workers (never treating unknown prices as $0). No
 *   cost is stated for work that has not run: a figure built from an assumed
 *   conversation size is the same for every task of that size, so it says
 *   nothing about this one,
 * - pre-approval edit validation (respecting fixed levels, ceilings, Strict, editing compatibility,
 *   independent review rules, and model availability),
 * - plan readiness summary (start-now vs waits-on-prerequisites vs held vs blocked), and
 * - first-turn fallback review eligibility and duplicate suppression.
 */

function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export type WorkerSpendInput =
  | {
      readonly kind: "provider-recorded" | "api-estimate" | "unavailable";
      readonly amountUsd?: number | undefined;
    }
  | {
      readonly kind: "mixed";
      readonly reportedUsd?: number | undefined;
      readonly reportedTurnCount?: number | undefined;
      readonly apiEquivalentUsd?: number | undefined;
      readonly apiEquivalentTurnCount?: number | undefined;
      readonly unpricedTurnCount?: number | undefined;
    };

/**
 * Summarizes earlier spend from existing/completed workers while keeping
 * provider-reported charges, API-equivalent estimates, and unpriced usage
 * strictly separate from one another and from proposed work — even when a
 * single worker contains a mix of recorded, estimated, and unpriced turns.
 */
export function summarizeEarlierSpend(
  entries: ReadonlyArray<WorkerSpendInput>,
  options?: { readonly periodLabel?: string | undefined },
): CoordinatorRecordedSpend {
  let reportedUsd = 0;
  let reportedWorkerCount = 0;
  let apiEquivalentUsd = 0;
  let apiEquivalentWorkerCount = 0;
  let unpricedWorkerCount = 0;
  for (const entry of entries) {
    if (entry.kind === "mixed") {
      const hasReported =
        entry.reportedUsd !== undefined &&
        Number.isFinite(entry.reportedUsd) &&
        entry.reportedUsd >= 0 &&
        (entry.reportedTurnCount === undefined || entry.reportedTurnCount > 0);
      const hasEstimated =
        entry.apiEquivalentUsd !== undefined &&
        Number.isFinite(entry.apiEquivalentUsd) &&
        entry.apiEquivalentUsd >= 0 &&
        (entry.apiEquivalentTurnCount === undefined || entry.apiEquivalentTurnCount > 0);
      const hasUnpriced = (entry.unpricedTurnCount ?? 0) > 0 || (!hasReported && !hasEstimated);
      if (hasReported) {
        reportedUsd += entry.reportedUsd;
        reportedWorkerCount += 1;
      }
      if (hasEstimated) {
        apiEquivalentUsd += entry.apiEquivalentUsd;
        apiEquivalentWorkerCount += 1;
      }
      if (hasUnpriced) {
        unpricedWorkerCount += 1;
      }
      continue;
    }
    if (
      entry.kind === "provider-recorded" &&
      entry.amountUsd !== undefined &&
      Number.isFinite(entry.amountUsd) &&
      entry.amountUsd >= 0
    ) {
      reportedUsd += entry.amountUsd;
      reportedWorkerCount += 1;
    } else if (
      entry.kind === "api-estimate" &&
      entry.amountUsd !== undefined &&
      Number.isFinite(entry.amountUsd) &&
      entry.amountUsd >= 0
    ) {
      apiEquivalentUsd += entry.amountUsd;
      apiEquivalentWorkerCount += 1;
    } else {
      unpricedWorkerCount += 1;
    }
  }
  return {
    ...(reportedWorkerCount > 0 ? { reportedUsd: roundUsd(reportedUsd) } : {}),
    reportedWorkerCount,
    ...(apiEquivalentWorkerCount > 0 ? { apiEquivalentUsd: roundUsd(apiEquivalentUsd) } : {}),
    apiEquivalentWorkerCount,
    unpricedWorkerCount,
    currency: "USD",
    ...(options?.periodLabel === undefined ? {} : { periodLabel: options.periodLabel }),
    ...(apiEquivalentWorkerCount > 0 ? { pricingRevision: LOCAL_PRICING_REVISION } : {}),
  };
}

/** A recorded USD amount to the cent ("$0.62"). */
export function formatUsdAmount(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** Whether a coordinator worker assignment edits files (as opposed to read-only review). */
export function assignmentRequiresEdits(task: CoordinatorWorkerTask | undefined): boolean {
  return task !== "review";
}

export interface ProposalValidationCandidateFacts {
  readonly available: boolean;
  readonly unavailableReason?: string | undefined;
  readonly allowed: boolean;
  readonly toolsVerified: boolean;
  readonly readsImages: boolean;
  readonly providerKind: string;
}

export type CoordinatorProposalValidationResult =
  | { readonly valid: true }
  | {
      readonly valid: false;
      readonly reason: CodePlannerProposalRefusalReason;
      readonly message: string;
    };

/**
 * Pure server-side and pre-approval validation for a coordinator worker
 * proposal's model and access level. Enforces:
 * - fixed worker level locks,
 * - coordinator and Project access ceilings,
 * - Plan, the read-only level, refused on an editing assignment,
 * - the Strict cap on a coordinator that has read outside content,
 * - independent review rules (reviewer must stay on another provider when one exists),
 * - model availability, Project provider policy, tool support, and image requirements.
 */
export function validateCoordinatorProposalConfig(input: {
  readonly task?: CoordinatorWorkerTask | undefined;
  readonly executionPolicy: ProviderExecutionPolicy;
  /**
   * Strict as the host resolves it for the coordinator now. It governs the
   * marked-coordinator Full access cap. A proposal carries no Strict of its
   * own: the worker follows its Project and Settings, like every thread.
   */
  readonly coordinatorStrict?: boolean | undefined;
  readonly coordinatorLevel: ProviderExecutionPolicy;
  readonly coordinatorMarked: boolean;
  readonly fixedWorkerLevel?: Exclude<ProviderExecutionPolicy, "plan"> | undefined;
  readonly projectAccessLimit?: ProjectAccessLimit | undefined;
  readonly originalProposedLevel?: ProviderExecutionPolicy | undefined;
  readonly needsImages?: boolean | undefined;
  readonly seesImagesAvailable?: boolean | undefined;
  readonly reviewedProviderKind?: string | undefined;
  readonly otherProviderAvailableForReview?: boolean | undefined;
  readonly candidate?: ProposalValidationCandidateFacts | undefined;
}): CoordinatorProposalValidationResult {
  if (input.fixedWorkerLevel !== undefined && input.executionPolicy !== input.fixedWorkerLevel) {
    return {
      valid: false,
      reason: "fixed-level-violation",
      message: `This coordinator fixes worker access at ${accessLevelName(input.fixedWorkerLevel)}.`,
    };
  }
  const requiresEdits = assignmentRequiresEdits(input.task);
  if (requiresEdits && input.executionPolicy === "plan") {
    return {
      valid: false,
      reason: "incompatible-access",
      // Plan is what makes the worker read-only. Strict is a separate
      // protection at any level, so it is never named as the reason here.
      message: `${accessLevelName("plan")} is read-only and cannot edit files for this assignment. Choose ${accessLevelName("approval-gated")} or higher to approve.`,
    };
  }
  if (
    input.coordinatorStrict === true &&
    input.coordinatorMarked &&
    input.executionPolicy === "full-access" &&
    input.fixedWorkerLevel === undefined
  ) {
    return {
      valid: false,
      reason: "incompatible-access",
      message: `Under Strict, a coordinator that has read outside content cannot start a worker at ${accessLevelName("full-access")}. Choose ${accessLevelName("auto-accept-edits")} or ${accessLevelName("approval-gated")}.`,
    };
  }
  if (
    input.fixedWorkerLevel === undefined &&
    ACCESS_POSTURE_RANK[input.executionPolicy] > ACCESS_POSTURE_RANK[input.coordinatorLevel]
  ) {
    return {
      valid: false,
      reason: "creation-above-proposed-level",
      message: `Worker access cannot exceed the coordinator's level (${accessLevelName(input.coordinatorLevel)}).`,
    };
  }
  if (
    input.originalProposedLevel !== undefined &&
    ACCESS_POSTURE_RANK[input.executionPolicy] > ACCESS_POSTURE_RANK[input.originalProposedLevel]
  ) {
    return {
      valid: false,
      reason: "creation-above-proposed-level",
      message: `Access cannot exceed the proposed level (${accessLevelName(input.originalProposedLevel)}).`,
    };
  }
  const mode = permissionModeOf({ executionPolicy: input.executionPolicy });
  if (!levelWithinProjectLimit(mode, input.projectAccessLimit)) {
    return {
      valid: false,
      reason: "incompatible-access",
      message: `${accessLevelName(input.executionPolicy)} is above this Project's highest level (${projectAccessLimitName(input.projectAccessLimit)}).`,
    };
  }
  const candidate = input.candidate;
  if (candidate !== undefined) {
    if (!candidate.available) {
      return {
        valid: false,
        reason: "model-unavailable",
        message:
          candidate.unavailableReason ??
          "The chosen model is currently unavailable. Choose another eligible model before approving.",
      };
    }
    if (!candidate.allowed) {
      return {
        valid: false,
        reason: "model-unavailable",
        message: "This Project's provider policy does not allow the chosen model.",
      };
    }
    if (!candidate.toolsVerified) {
      return {
        valid: false,
        reason: "model-unavailable",
        message: "The chosen model's tools are not verified for starting workers.",
      };
    }
    if (
      input.needsImages === true &&
      !candidate.readsImages &&
      input.seesImagesAvailable !== true
    ) {
      return {
        valid: false,
        reason: "model-unavailable",
        message: "This assignment needs image input, which the chosen model does not support.",
      };
    }
    if (
      input.reviewedProviderKind !== undefined &&
      candidate.providerKind === input.reviewedProviderKind &&
      input.otherProviderAvailableForReview !== false
    ) {
      return {
        valid: false,
        reason: "independent-review-violation",
        message:
          "Independent review requires a model from another provider while another eligible provider is available.",
      };
    }
  }
  return { valid: true };
}

export interface DelegationPlanEntry {
  readonly proposalId: string;
  readonly held: boolean;
  readonly hasUnsettledPrerequisites: boolean;
  readonly blockedReason?: string | undefined;
}

export interface DelegationPlanSummary {
  readonly total: number;
  readonly startNowCount: number;
  readonly waitingOnPrerequisitesCount: number;
  readonly heldCount: number;
  readonly blockedCount: number;
  readonly canApproveAll: boolean;
  readonly blockingReasons: ReadonlyArray<string>;
}

/**
 * Summarizes how many proposed assignments can start immediately in parallel,
 * how many depend on prerequisites, how many are held, and whether bulk
 * approval is permitted.
 */
export function summarizeDelegationPlan(
  entries: ReadonlyArray<DelegationPlanEntry>,
): DelegationPlanSummary {
  let startNowCount = 0;
  let waitingOnPrerequisitesCount = 0;
  let heldCount = 0;
  let blockedCount = 0;
  const blockingReasons: string[] = [];
  for (const entry of entries) {
    if (entry.blockedReason !== undefined) {
      blockedCount += 1;
      blockingReasons.push(entry.blockedReason);
      continue;
    }
    if (entry.held) {
      heldCount += 1;
      continue;
    }
    if (entry.hasUnsettledPrerequisites) {
      waitingOnPrerequisitesCount += 1;
    } else {
      startNowCount += 1;
    }
  }
  const canApproveAll = entries.length > 0 && blockedCount === 0 && heldCount === 0;
  return {
    total: entries.length,
    startNowCount,
    waitingOnPrerequisitesCount,
    heldCount,
    blockedCount,
    canApproveAll,
    blockingReasons,
  };
}

export type FirstTurnFallbackEligibility =
  | { readonly eligible: true }
  | {
      readonly eligible: false;
      readonly reason:
        | "not-first-turn"
        | "produced-work-or-edits"
        | "not-availability-failure"
        | "worker-inactive"
        | "person-changed-model"
        | "already-running"
        | "no-eligible-replacement";
      readonly message: string;
    };

/**
 * Pure policy encoding the first-turn fallback rules
 * (docs/design/coordinator-threads.md): a replacement model may be offered
 * ONLY when the worker's first turn failed with an availability error before
 * any output, reasoning, tool call, or edits, the worker is still active and
 * unchanged by the person, and no fallback is already running for that turn.
 */
export function evaluateFirstTurnFallbackEligibility(input: {
  readonly isFirstTurn: boolean;
  readonly failedBeforeAnyWork: boolean;
  readonly availabilityFailure: boolean;
  readonly workerActive: boolean;
  readonly workerSettled: boolean;
  readonly personChangedModel: boolean;
  readonly hasEligibleReplacement: boolean;
  readonly existingFallback?: Pick<CoordinatorFallbackReview, "status" | "proposedModelName">;
}): FirstTurnFallbackEligibility {
  if (input.existingFallback?.status === "running") {
    return {
      eligible: false,
      reason: "already-running",
      message: `A fallback is already running on ${input.existingFallback.proposedModelName}. Duplicate approval and retries are suppressed.`,
    };
  }
  if (!input.workerActive || input.workerSettled) {
    return {
      eligible: false,
      reason: "worker-inactive",
      message: "This worker is no longer active.",
    };
  }
  if (input.personChangedModel) {
    return {
      eligible: false,
      reason: "person-changed-model",
      message: "You already chose another model for this worker.",
    };
  }
  if (!input.isFirstTurn) {
    return {
      eligible: false,
      reason: "not-first-turn",
      message: "First-turn fallback applies only before a worker has completed any turn.",
    };
  }
  if (!input.failedBeforeAnyWork) {
    return {
      eligible: false,
      reason: "produced-work-or-edits",
      message:
        "This turn already produced work or edits. Inspect partial edits and send a follow-up to the same worker instead.",
    };
  }
  if (!input.availabilityFailure) {
    return {
      eligible: false,
      reason: "not-availability-failure",
      message:
        "Only availability failures before any output qualify for first-turn model fallback.",
    };
  }
  if (!input.hasEligibleReplacement) {
    return {
      eligible: false,
      reason: "no-eligible-replacement",
      message: "No eligible replacement model is available for this worker's role.",
    };
  }
  return { eligible: true };
}
