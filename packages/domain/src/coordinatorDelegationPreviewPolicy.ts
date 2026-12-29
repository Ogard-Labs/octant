import type {
  CodePlannerProposalRefusalReason,
  CoordinatorDelegationCostEstimate,
  CoordinatorFallbackReview,
  CoordinatorPlanCostSummary,
  CoordinatorRecordedSpend,
  CoordinatorWorkerSize,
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
import {
  estimateApiEquivalentCost,
  LOCAL_PRICING_REVISION,
  type PricingProvider,
} from "./localUsagePricing";

/**
 * Pure policies for Coordinator Delegation Preview:
 * - supportable cost estimation (never treating unknown prices as $0 or estimates as guaranteed limits),
 * - pre-approval edit validation (respecting fixed levels, ceilings, Strict, editing compatibility,
 *   independent review rules, and model availability),
 * - plan readiness summary (start-now vs waits-on-prerequisites vs held vs blocked), and
 * - first-turn fallback review eligibility and duplicate suppression.
 */

interface ReferenceTokenBudget {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly label: string;
}

const REFERENCE_TOKEN_BUDGETS: Readonly<Record<CoordinatorWorkerSize, ReferenceTokenBudget>> = {
  quick: { inputTokens: 40_000, outputTokens: 8_000, label: "small assignment" },
  normal: { inputTokens: 120_000, outputTokens: 25_000, label: "standard assignment" },
  hard: { inputTokens: 240_000, outputTokens: 55_000, label: "large assignment" },
};

const REVIEW_TOKEN_BUDGET: ReferenceTokenBudget = {
  inputTokens: 90_000,
  outputTokens: 15_000,
  label: "read-only review",
};

const ESTIMATE_LOW_FACTOR = 0.6;
const ESTIMATE_HIGH_FACTOR = 1.75;

function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function inferPricingProvider(
  providerKind: string | undefined,
  modelId: string,
): PricingProvider | undefined {
  const normalizedKind = providerKind?.toLowerCase();
  if (normalizedKind !== undefined) {
    if (normalizedKind.includes("openai") || normalizedKind.includes("codex")) {
      return "openai";
    }
    if (normalizedKind.includes("anthropic") || normalizedKind.includes("claude")) {
      return "anthropic";
    }
    if (
      normalizedKind.includes("ollama") ||
      normalizedKind.includes("local") ||
      normalizedKind.includes("lmstudio") ||
      normalizedKind.includes("custom")
    ) {
      return undefined;
    }
  }
  const normalizedModel = modelId.trim().toLowerCase();
  if (normalizedModel.startsWith("openai/")) return "openai";
  if (normalizedModel.startsWith("anthropic/")) return "anthropic";
  if (normalizedModel.startsWith("gpt-") || /^o[134](?:-|$)/.test(normalizedModel)) {
    return "openai";
  }
  if (normalizedModel.startsWith("claude-")) return "anthropic";
  return undefined;
}

function bareModelId(modelId: string): string {
  const trimmed = modelId.trim();
  const slash = trimmed.indexOf("/");
  return slash === -1 ? trimmed : trimmed.slice(slash + 1);
}

/**
 * Estimates additional API-equivalent cost for one proposed worker using
 * checked-in standard API token pricing. Returns `unavailable` whenever the
 * provider or model lacks checked-in standard pricing — never `$0`.
 */
export function estimateProposedWorkerCost(input: {
  readonly modelId: string | undefined;
  readonly providerKind?: string | undefined;
  readonly task?: CoordinatorWorkerTask | undefined;
  readonly size?: CoordinatorWorkerSize | undefined;
}): CoordinatorDelegationCostEstimate {
  if (input.modelId === undefined || input.modelId.trim() === "") {
    return {
      kind: "unavailable",
      reason: "No model is selected yet; cost cannot be estimated.",
    };
  }
  const provider = inferPricingProvider(input.providerKind, input.modelId);
  if (provider === undefined) {
    return {
      kind: "unavailable",
      reason: `No standard API price table applies to ${input.modelId}; actual cost is unknown.`,
    };
  }
  const budget =
    input.task === "review" ? REVIEW_TOKEN_BUDGET : REFERENCE_TOKEN_BUDGETS[input.size ?? "normal"];
  const priced = estimateApiEquivalentCost(provider, {
    modelId: bareModelId(input.modelId),
    inputTokens: budget.inputTokens,
    uncachedInputTokens: budget.inputTokens,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    ...(provider === "anthropic" ? { cacheWriteDuration: "5-minute" as const } : {}),
    outputTokens: budget.outputTokens,
  });
  if (priced.kind === "unpriced") {
    return {
      kind: "unavailable",
      reason: `No standard API pricing is available for ${input.modelId} (${priced.reason}); actual cost is unknown.`,
    };
  }
  const amountUsd = roundUsd(priced.amount);
  const lowUsd = roundUsd(priced.amount * ESTIMATE_LOW_FACTOR);
  const highUsd = roundUsd(priced.amount * ESTIMATE_HIGH_FACTOR);
  return {
    kind: "estimated",
    amountUsd,
    lowUsd,
    highUsd,
    currency: "USD",
    basis: `Standard API token rates (${LOCAL_PRICING_REVISION}) for a typical ${budget.label} (${String(Math.round(budget.inputTokens / 1000))}k in / ${String(Math.round(budget.outputTokens / 1000))}k out).`,
    pricingRevision: priced.pricingRevision,
    uncertainty:
      "Estimate only; actual usage depends on conversation length and cache reuse, and is not a spending cap.",
  };
}

/**
 * Aggregates per-assignment estimates across a plan while preserving missing
 * prices honestly. Never treats an unpriced assignment as `$0`.
 */
export function summarizeProposedPlanCost(
  estimates: ReadonlyArray<CoordinatorDelegationCostEstimate>,
): CoordinatorPlanCostSummary {
  const totalCount = estimates.length;
  if (totalCount === 0) {
    return {
      kind: "unavailable",
      unpricedCount: 0,
      totalCount: 0,
      reason: "No proposed assignments to estimate.",
    };
  }
  let total = 0;
  let low = 0;
  let high = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  let revision = LOCAL_PRICING_REVISION;
  for (const estimate of estimates) {
    if (estimate.kind === "estimated") {
      total += estimate.amountUsd;
      low += estimate.lowUsd;
      high += estimate.highUsd;
      pricedCount += 1;
      revision = estimate.pricingRevision;
    } else {
      unpricedCount += 1;
    }
  }
  if (pricedCount === 0) {
    return {
      kind: "unavailable",
      unpricedCount,
      totalCount,
      reason:
        totalCount === 1
          ? "No standard price data is available for this proposed assignment."
          : `No standard price data is available for any of the ${String(totalCount)} proposed assignments.`,
    };
  }
  const basis = `Sum of standard API token rate estimates (${revision}) across priced assignments.`;
  const uncertainty =
    "Estimates are approximate and vary with turn length and caching; they are not a spending limit.";
  if (unpricedCount > 0) {
    return {
      kind: "partial",
      totalUsd: roundUsd(total),
      lowUsd: roundUsd(low),
      highUsd: roundUsd(high),
      currency: "USD",
      pricedCount,
      unpricedCount,
      totalCount,
      basis,
      pricingRevision: revision,
      uncertainty: `${String(unpricedCount)} of ${String(totalCount)} assignments have no price data and are excluded (not counted as $0). ${uncertainty}`,
    };
  }
  return {
    kind: "estimated",
    totalUsd: roundUsd(total),
    lowUsd: roundUsd(low),
    highUsd: roundUsd(high),
    currency: "USD",
    pricedCount,
    totalCount,
    basis,
    pricingRevision: revision,
    uncertainty,
  };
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

/** Formats a USD amount cleanly ("$0.62", "$3.02", "$2.30"). */
export function formatUsdEstimate(amount: number): string {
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
 * proposal's model, access level, and Strict posture. Enforces:
 * - fixed worker level locks,
 * - coordinator and Project access ceilings,
 * - Strict & read-only compatibility for editing assignments,
 * - independent review rules (reviewer must stay on another provider when one exists),
 * - model availability, Project provider policy, tool support, and image requirements.
 */
export function validateCoordinatorProposalConfig(input: {
  readonly task?: CoordinatorWorkerTask | undefined;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict?: boolean | undefined;
  /**
   * Live host/coordinator Strict policy when known. Governs the marked-coordinator
   * Full access cap even if the proposal itself recorded an older `strict` flag.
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
      message:
        input.strict === true
          ? `Strict read-only (${accessLevelName("plan")}) cannot edit files for this assignment. Return access to ${accessLevelName("approval-gated")} or higher to approve.`
          : `${accessLevelName("plan")} is read-only and cannot edit files for this assignment. Choose ${accessLevelName("approval-gated")} or higher to approve.`,
    };
  }
  const effectiveCoordinatorStrict = input.coordinatorStrict ?? input.strict === true;
  if (
    effectiveCoordinatorStrict &&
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
