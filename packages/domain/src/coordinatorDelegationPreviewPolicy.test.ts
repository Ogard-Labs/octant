import { describe, expect, it } from "vitest";
import {
  estimateProposedWorkerCost,
  evaluateFirstTurnFallbackEligibility,
  summarizeDelegationPlan,
  summarizeEarlierSpend,
  summarizeProposedPlanCost,
  validateCoordinatorProposalConfig,
} from "./coordinatorDelegationPreviewPolicy";

describe("coordinatorDelegationPreviewPolicy", () => {
  it("estimates supportable costs and updates when switching models in the Release 2.0 scenario", () => {
    const opusEdit = estimateProposedWorkerCost({
      modelId: "claude-opus-4-6",
      providerKind: "anthropic",
      task: "feature",
      size: "normal",
    });
    const sonnetEdit = estimateProposedWorkerCost({
      modelId: "claude-sonnet-4-6",
      providerKind: "anthropic",
      task: "feature",
      size: "normal",
    });
    const review = estimateProposedWorkerCost({
      modelId: "gpt-5",
      providerKind: "openai",
      task: "review",
      size: "normal",
    });

    expect(opusEdit.kind).toBe("estimated");
    expect(sonnetEdit.kind).toBe("estimated");
    expect(review.kind).toBe("estimated");
    if (opusEdit.kind !== "estimated" || sonnetEdit.kind !== "estimated") return;
    expect(sonnetEdit.amountUsd).toBeLessThan(opusEdit.amountUsd);
    expect(sonnetEdit.lowUsd).toBeLessThanOrEqual(sonnetEdit.amountUsd);
    expect(sonnetEdit.highUsd).toBeGreaterThanOrEqual(sonnetEdit.amountUsd);
    expect(sonnetEdit.uncertainty).toMatch(/not a spending cap/i);

    const beforeSwitch = summarizeProposedPlanCost([opusEdit, sonnetEdit, review]);
    const afterSwitch = summarizeProposedPlanCost([sonnetEdit, sonnetEdit, review]);
    expect(beforeSwitch.kind).toBe("estimated");
    expect(afterSwitch.kind).toBe("estimated");
    if (beforeSwitch.kind !== "estimated" || afterSwitch.kind !== "estimated") return;
    expect(afterSwitch.totalUsd).toBeLessThan(beforeSwitch.totalUsd);
  });

  it("marks local/unpriced models unavailable and never treats unknown cost as $0", () => {
    const localModel = estimateProposedWorkerCost({
      modelId: "qwen2.5-coder:32b",
      providerKind: "ollama",
      task: "feature",
      size: "normal",
    });
    expect(localModel.kind).toBe("unavailable");

    const priced = estimateProposedWorkerCost({
      modelId: "claude-sonnet-4-6",
      providerKind: "anthropic",
      task: "feature",
      size: "quick",
    });
    const partial = summarizeProposedPlanCost([priced, localModel]);
    expect(partial.kind).toBe("partial");
    if (partial.kind !== "partial" || priced.kind !== "estimated") return;
    expect(partial.pricedCount).toBe(1);
    expect(partial.unpricedCount).toBe(1);
    expect(partial.totalUsd).toBe(priced.amountUsd);
    expect(partial.uncertainty).toMatch(/not counted as \$0/i);

    const allUnavailable = summarizeProposedPlanCost([localModel]);
    expect(allUnavailable.kind).toBe("unavailable");
  });

  it("keeps provider-reported spend, API-equivalent usage, and unpriced earlier work separate", () => {
    const spend = summarizeEarlierSpend([
      { kind: "provider-recorded", amountUsd: 0.35 },
      { kind: "api-estimate", amountUsd: 0.18 },
      { kind: "unavailable" },
    ]);
    expect(spend.reportedUsd).toBe(0.35);
    expect(spend.reportedWorkerCount).toBe(1);
    expect(spend.apiEquivalentUsd).toBe(0.18);
    expect(spend.apiEquivalentWorkerCount).toBe(1);
    expect(spend.unpricedWorkerCount).toBe(1);
  });

  it("preserves mixed spend buckets (recorded, estimated, and unpriced) within a single worker", () => {
    const spend = summarizeEarlierSpend([
      {
        kind: "mixed",
        reportedUsd: 1,
        reportedTurnCount: 1,
        apiEquivalentUsd: 2,
        apiEquivalentTurnCount: 1,
        unpricedTurnCount: 1,
      },
    ]);
    expect(spend.reportedUsd).toBe(1);
    expect(spend.reportedWorkerCount).toBe(1);
    expect(spend.apiEquivalentUsd).toBe(2);
    expect(spend.apiEquivalentWorkerCount).toBe(1);
    expect(spend.unpricedWorkerCount).toBe(1);
  });

  it("blocks Strict read-only on editing assignments and allows it on read-only reviews", () => {
    const editBlocked = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "plan",
      strict: true,
      coordinatorLevel: "approval-gated",
      coordinatorMarked: false,
    });
    expect(editBlocked.valid).toBe(false);
    if (editBlocked.valid) return;
    expect(editBlocked.reason).toBe("incompatible-access");
    expect(editBlocked.message).toMatch(/cannot edit files/i);

    const editRestored = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "approval-gated",
      strict: false,
      coordinatorLevel: "approval-gated",
      coordinatorMarked: false,
    });
    expect(editRestored).toEqual({ valid: true });

    const reviewAllowed = validateCoordinatorProposalConfig({
      task: "review",
      executionPolicy: "plan",
      strict: true,
      coordinatorLevel: "approval-gated",
      coordinatorMarked: false,
    });
    expect(reviewAllowed).toEqual({ valid: true });
  });

  it("enforces fixed worker levels, Project ceilings, independent review, and model availability", () => {
    const fixedViolation = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "auto-accept-edits",
      coordinatorLevel: "full-access",
      coordinatorMarked: false,
      fixedWorkerLevel: "approval-gated",
    });
    expect(fixedViolation.valid).toBe(false);
    if (!fixedViolation.valid) expect(fixedViolation.reason).toBe("fixed-level-violation");

    const ceilingViolation = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "auto-accept-edits",
      coordinatorLevel: "full-access",
      coordinatorMarked: false,
      projectAccessLimit: "ask-first",
    });
    expect(ceilingViolation.valid).toBe(false);
    if (!ceilingViolation.valid) expect(ceilingViolation.reason).toBe("incompatible-access");

    const reviewViolation = validateCoordinatorProposalConfig({
      task: "review",
      executionPolicy: "plan",
      coordinatorLevel: "approval-gated",
      coordinatorMarked: false,
      reviewedProviderKind: "anthropic",
      otherProviderAvailableForReview: true,
      candidate: {
        available: true,
        allowed: true,
        toolsVerified: true,
        readsImages: true,
        providerKind: "anthropic",
      },
    });
    expect(reviewViolation.valid).toBe(false);
    if (!reviewViolation.valid) expect(reviewViolation.reason).toBe("independent-review-violation");

    const unavailableModel = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "approval-gated",
      coordinatorLevel: "approval-gated",
      coordinatorMarked: false,
      candidate: {
        available: false,
        unavailableReason: "Provider rate-limited until 12:00.",
        allowed: true,
        toolsVerified: true,
        readsImages: false,
        providerKind: "openai",
      },
    });
    expect(unavailableModel.valid).toBe(false);
    if (!unavailableModel.valid) expect(unavailableModel.reason).toBe("model-unavailable");
  });

  it("summarizes parallel starts vs prerequisite waits, holds, and blocking validation", () => {
    const ready = summarizeDelegationPlan([
      { proposalId: "site", held: false, hasUnsettledPrerequisites: false },
      { proposalId: "notes", held: false, hasUnsettledPrerequisites: false },
      { proposalId: "review", held: false, hasUnsettledPrerequisites: true },
    ]);
    expect(ready).toEqual({
      total: 3,
      startNowCount: 2,
      waitingOnPrerequisitesCount: 1,
      heldCount: 0,
      blockedCount: 0,
      canApproveAll: true,
      blockingReasons: [],
    });

    const held = summarizeDelegationPlan([
      { proposalId: "site", held: true, hasUnsettledPrerequisites: false },
    ]);
    expect(held.canApproveAll).toBe(false);
    expect(held.heldCount).toBe(1);

    const blocked = summarizeDelegationPlan([
      {
        proposalId: "site",
        held: false,
        hasUnsettledPrerequisites: false,
        blockedReason: "Strict read-only cannot edit files.",
      },
    ]);
    expect(blocked.canApproveAll).toBe(false);
    expect(blocked.blockedCount).toBe(1);
  });

  it("enforces first-turn fallback eligibility and suppresses duplicates when already running", () => {
    expect(
      evaluateFirstTurnFallbackEligibility({
        isFirstTurn: true,
        failedBeforeAnyWork: true,
        availabilityFailure: true,
        workerActive: true,
        workerSettled: false,
        personChangedModel: false,
        hasEligibleReplacement: true,
      }),
    ).toEqual({ eligible: true });

    const afterEdits = evaluateFirstTurnFallbackEligibility({
      isFirstTurn: true,
      failedBeforeAnyWork: false,
      availabilityFailure: true,
      workerActive: true,
      workerSettled: false,
      personChangedModel: false,
      hasEligibleReplacement: true,
    });
    expect(afterEdits.eligible).toBe(false);
    if (!afterEdits.eligible) expect(afterEdits.reason).toBe("produced-work-or-edits");

    const alreadyRunning = evaluateFirstTurnFallbackEligibility({
      isFirstTurn: true,
      failedBeforeAnyWork: true,
      availabilityFailure: true,
      workerActive: true,
      workerSettled: false,
      personChangedModel: false,
      hasEligibleReplacement: true,
      existingFallback: { status: "running", proposedModelName: "Claude Sonnet 4.6" },
    });
    expect(alreadyRunning.eligible).toBe(false);
    if (!alreadyRunning.eligible) expect(alreadyRunning.reason).toBe("already-running");
  });

  it("enforces live coordinator Strict over stored proposal strict flag and allows fixed Full access on an Ask-first coordinator", () => {
    // Proposal saved while Strict was off (`strict: false`) must be refused once
    // live host Strict is on for a marked coordinator without fixedWorkerLevel.
    const refusedUnderLiveStrict = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "full-access",
      strict: false,
      coordinatorStrict: true,
      coordinatorLevel: "full-access",
      coordinatorMarked: true,
      originalProposedLevel: "full-access",
    });
    expect(refusedUnderLiveStrict.valid).toBe(false);
    if (!refusedUnderLiveStrict.valid) {
      expect(refusedUnderLiveStrict.reason).toBe("incompatible-access");
    }

    // Legitimate fixed Full access on an Ask-first (`approval-gated`) coordinator
    // is allowed even when marked, per coordinator-threads.md.
    const allowedFixedFullAccess = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "full-access",
      strict: true,
      coordinatorStrict: true,
      coordinatorLevel: "approval-gated",
      coordinatorMarked: true,
      fixedWorkerLevel: "full-access",
      originalProposedLevel: "full-access",
    });
    expect(allowedFixedFullAccess).toEqual({ valid: true });
  });
});
