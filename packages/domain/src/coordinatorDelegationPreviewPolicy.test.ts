import { describe, expect, it } from "vitest";
import {
  evaluateFirstTurnFallbackEligibility,
  summarizeDelegationPlan,
  summarizeEarlierSpend,
  validateCoordinatorProposalConfig,
} from "./coordinatorDelegationPreviewPolicy";

describe("coordinatorDelegationPreviewPolicy", () => {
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

  it("blocks Plan on editing assignments, whatever Strict says, and allows it on read-only reviews", () => {
    for (const coordinatorStrict of [true, false, undefined]) {
      const editBlocked = validateCoordinatorProposalConfig({
        task: "feature",
        executionPolicy: "plan",
        coordinatorStrict,
        coordinatorLevel: "approval-gated",
        coordinatorMarked: false,
      });
      expect(editBlocked.valid).toBe(false);
      if (editBlocked.valid) return;
      expect(editBlocked.reason).toBe("incompatible-access");
      // Plan is what makes the worker read-only, so Plan is what the reason
      // names. Strict is a separate protection and is not a level.
      expect(editBlocked.message).toBe(
        "Plan is read-only and cannot edit files for this assignment. Choose Ask first or higher to approve.",
      );
    }

    const editRestored = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "approval-gated",
      coordinatorLevel: "approval-gated",
      coordinatorMarked: false,
    });
    expect(editRestored).toEqual({ valid: true });

    const reviewAllowed = validateCoordinatorProposalConfig({
      task: "review",
      executionPolicy: "plan",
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
        blockedReason: "Plan is read-only and cannot edit files.",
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

  it("caps a marked coordinator under its live Strict and allows fixed Full access on an Ask-first coordinator", () => {
    // The cap reads Strict as the host resolves it for the coordinator now. A
    // proposal carries no Strict of its own to disagree with it.
    const refusedUnderLiveStrict = validateCoordinatorProposalConfig({
      task: "feature",
      executionPolicy: "full-access",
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
      coordinatorStrict: true,
      coordinatorLevel: "approval-gated",
      coordinatorMarked: true,
      fixedWorkerLevel: "full-access",
      originalProposedLevel: "full-access",
    });
    expect(allowedFixedFullAccess).toEqual({ valid: true });

    // With Strict off for the coordinator, the cap does not apply.
    expect(
      validateCoordinatorProposalConfig({
        task: "feature",
        executionPolicy: "full-access",
        coordinatorStrict: false,
        coordinatorLevel: "full-access",
        coordinatorMarked: true,
        originalProposedLevel: "full-access",
      }),
    ).toEqual({ valid: true });
  });
});
