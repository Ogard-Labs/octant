import { describe, expect, it } from "vitest";
import {
  decodeContextCommand,
  decodeContextCompactionState,
  decodeContextCommandResult,
  decodeContextFailure,
  decodeContextInspectorRequest,
  decodeContextInspectorSnapshot,
  decodeContextInspectorResult,
} from "./contextRpc";

const subject = {
  aggregateType: "context-subject",
  aggregateId: "10000000-0000-4000-8000-000000000001",
};
const providerInstanceId = "20000000-0000-4000-8000-000000000001";
const manifestId = "30000000-0000-4000-8000-000000000001";
const planId = "40000000-0000-4000-8000-000000000001";
const entryId = "50000000-0000-4000-8000-000000000001";
const timestamp = "2026-07-18T20:00:00.000Z";

describe("context RPC contracts", () => {
  it("decodes an unplanned inspect as a successful typed result, not a failed snapshot", () => {
    expect(
      decodeContextInspectorResult({
        kind: "not-planned",
        subject,
      }),
    ).toEqual({ kind: "not-planned", subject });
    expect(() =>
      decodeContextInspectorResult({
        kind: "not-planned",
        subject,
        next: snapshot().next,
      }),
    ).toThrow();
    expect(decodeContextInspectorResult(snapshot())).toMatchObject({
      kind: "snapshot",
      snapshot: { sequence: snapshot().sequence },
    });
  });

  it("strictly decodes replay-aware inspector requests and rejects invented thread fields", () => {
    expect(decodeContextInspectorRequest({ subject, afterSequence: 41 })).toEqual({
      subject,
      afterSequence: 41,
    });
    expect(() =>
      decodeContextInspectorRequest({ subject, afterSequence: 41, threadId: "secret" }),
    ).toThrow();
  });

  it("decodes an attributed snapshot without calling unknown limits unlimited", () => {
    const decoded = decodeContextInspectorSnapshot(snapshot());
    expect(decoded.next.plan.health).toBe("watch");
    expect(decoded.serviceLimits.requests).toEqual({ status: "unavailable" });
    expect(decoded.next.manifest.entries[0]?.preview).toEqual({ redacted: true, label: "Request" });
  });

  it("rejects inconsistent snapshot subjects, providers, models, and plan identities", () => {
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        next: {
          ...snapshot().next,
          plan: { ...snapshot().next.plan, manifestId: "30000000-0000-4000-8000-000000000099" },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        modelLimits: {
          ...snapshot().modelLimits,
          providerInstanceId: "20000000-0000-4000-8000-000000000099",
        },
      }),
    ).toThrow();
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        latestUsage: {
          ...snapshot().latestUsage,
          planId: "40000000-0000-4000-8000-000000000099",
        },
      }),
    ).toThrow();
  });

  it("rejects saved inspection limits that belong to another model", () => {
    const original = snapshot();
    const inspection = {
      displayLabel: original.displayLabel,
      modelLimits: original.modelLimits,
      serviceLimits: original.serviceLimits,
      capabilities: original.capabilities,
      requestShape: "chat-turn",
      watchHeadroomTokens: 100,
    };
    const withInspection = (modelId: string) => ({
      ...original,
      next: {
        ...original.next,
        plan: {
          ...original.next.plan,
          inspection: { ...inspection, modelLimits: { ...inspection.modelLimits, modelId } },
        },
      },
    });
    expect(() => decodeContextInspectorSnapshot(withInspection("model-a"))).not.toThrow();
    expect(() => decodeContextInspectorSnapshot(withInspection("another-model"))).toThrow();
  });

  it("requires every planned entry to identify exactly one manifest entry", () => {
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        next: {
          ...snapshot().next,
          plan: { ...snapshot().next.plan, entries: [] },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        next: {
          ...snapshot().next,
          plan: {
            ...snapshot().next.plan,
            entries: [...snapshot().next.plan.entries, { ...snapshot().next.plan.entries[0] }],
          },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        next: {
          ...snapshot().next,
          plan: {
            ...snapshot().next.plan,
            entries: [
              {
                ...snapshot().next.plan.entries[0],
                entryId: "50000000-0000-4000-8000-000000000099",
              },
            ],
          },
        },
      }),
    ).toThrow();
  });

  it("accepts cross-provider summaries and durable historical source provenance", () => {
    const historical = {
      ...summary(),
      providerInstanceId: "20000000-0000-4000-8000-000000000099",
      modelId: "maintenance-model",
      sourceEntryIds: ["50000000-0000-4000-8000-000000000099"],
    };
    expect(
      decodeContextInspectorSnapshot({ ...snapshot(), summaries: [historical] }).summaries[0],
    ).toMatchObject(historical);
    expect(() =>
      decodeContextInspectorSnapshot({
        ...snapshot(),
        summaries: [{ ...historical, sourceEntryIds: [] }],
      }),
    ).toThrow();
  });

  it("requires stale-write protection for turn-scoped override and rebuild commands", () => {
    expect(
      decodeContextCommand({
        kind: "update-context-overrides",
        subject,
        expectedManifestId: manifestId,
        overrides: { pinnedEntryIds: [entryId], excludedEntryIds: [] },
      }).kind,
    ).toBe("update-context-overrides");
    expect(
      decodeContextCommand({
        kind: "rebuild-context-plan",
        subject,
        expectedManifestId: manifestId,
      }).kind,
    ).toBe("rebuild-context-plan");
    expect(() => decodeContextCommand({ kind: "rebuild-context-plan", subject })).toThrow();
    expect(() =>
      decodeContextCommand({
        kind: "update-context-overrides",
        subject,
        expectedManifestId: manifestId,
        overrides: { pinnedEntryIds: [], excludedEntryIds: [], sendAnyway: true },
      }),
    ).toThrow();
  });

  it("uses closed command results and redacted failure categories", () => {
    expect(decodeContextCommandResult({ kind: "context-updated", snapshot: snapshot() }).kind).toBe(
      "context-updated",
    );
    expect(decodeContextFailure({ category: "stale", message: "Reload context." })).toEqual({
      category: "stale",
      message: "Reload context.",
    });
    expect(() =>
      decodeContextFailure({ category: "stale", message: "Reload context.", raw: "token=secret" }),
    ).toThrow();
  });

  it("compacts by a window-chosen id, answers once journaled, and refuses with one closed reason", () => {
    const compactionId = "60000000-0000-4000-8000-000000000001";
    expect(decodeContextCommand({ kind: "compact-session", subject, compactionId })).toEqual({
      kind: "compact-session",
      subject,
      compactionId,
    });
    // The summarizer is always the thread's own provider and model.
    expect(() =>
      decodeContextCommand({
        kind: "compact-session",
        subject,
        compactionId,
        providerInstanceId,
      }),
    ).toThrow();
    const executor = { kind: "host", providerInstanceId, modelId: "model-a" };
    expect(
      decodeContextCommandResult({ kind: "compaction-started", compactionId, executor }),
    ).toEqual({ kind: "compaction-started", compactionId, executor });
    expect(
      decodeContextFailure({
        category: "compaction-refused",
        message: "A turn is running.",
        reason: "turn-running",
      }).reason,
    ).toBe("turn-running");
    expect(() =>
      decodeContextFailure({ category: "compaction-refused", message: "Refused." }),
    ).toThrow();
    expect(() =>
      decodeContextFailure({ category: "stale", message: "Reload.", reason: "turn-running" }),
    ).toThrow();
  });

  it("reports a compaction receipt whose freed figure is the difference it shows", () => {
    const compactionId = "60000000-0000-4000-8000-000000000001";
    const receipt = {
      compactionId,
      subject,
      executor: { kind: "host", providerInstanceId, modelId: "model-a" },
      trigger: "requested",
      tokensBefore: { kind: "known", tokens: 900, accuracy: "conservative-heuristic" },
      tokensAfter: { kind: "known", tokens: 300, accuracy: "conservative-heuristic" },
      tokensFreed: { kind: "estimated", tokens: 600, accuracy: "conservative-heuristic" },
      summary: {
        visibility: "stored",
        summaryId: "70000000-0000-4000-8000-000000000001",
        summaryTokens: { kind: "known", tokens: 80, accuracy: "provider-reported" },
        throughTurnId: "turn-3",
      },
      usage: { kind: "reported", inputTokens: 700, outputTokens: 80 },
      completedAt: timestamp,
    };
    const latestCompaction = { status: "completed", receipt };
    expect(
      decodeContextInspectorSnapshot(
        snapshot({ compaction: { status: "available" }, latestCompaction }),
      ).latestCompaction,
    ).toEqual(latestCompaction);
    const rejects = (changed: Record<string, unknown>) =>
      expect(() =>
        decodeContextInspectorSnapshot(
          snapshot({
            latestCompaction: { status: "completed", receipt: { ...receipt, ...changed } },
          }),
        ),
      ).toThrow();
    rejects({
      tokensFreed: { kind: "estimated", tokens: 700, accuracy: "conservative-heuristic" },
    });
    rejects({ summary: { visibility: "runtime-only" } });
    rejects({
      tokensAfter: { kind: "pending" },
      tokensFreed: { kind: "estimated", tokens: 0, accuracy: "conservative-heuristic" },
    });
    rejects({ subject: { ...subject, aggregateId: "10000000-0000-4000-8000-000000000099" } });
  });

  it("carries the person's choice to compact on return, and the offer only while compaction is available", () => {
    const compactionId = "60000000-0000-4000-8000-000000000001";
    expect(
      decodeContextCommand({
        kind: "compact-session",
        subject,
        compactionId,
        occasion: "returned",
      }),
    ).toEqual({ kind: "compact-session", subject, compactionId, occasion: "returned" });
    expect(() =>
      decodeContextCommand({ kind: "compact-session", subject, compactionId, occasion: "idle" }),
    ).toThrow();
    const executor = { kind: "runtime", driverKind: "claude", providerInstanceId };
    const returnOffer = { cacheExpiresAt: timestamp };
    expect(
      decodeContextCompactionState({
        subject,
        compaction: { status: "available" },
        executor,
        returnOffer,
      }).returnOffer,
    ).toEqual(returnOffer);
    expect(() =>
      decodeContextCompactionState({
        subject,
        compaction: { status: "refused", reason: "turn-running" },
        returnOffer,
      }),
    ).toThrow();
  });

  it("names who would compact only while the server offers it", () => {
    const executor = { kind: "runtime", driverKind: "codex", providerInstanceId };
    expect(
      decodeContextCompactionState({ subject, compaction: { status: "available" }, executor }),
    ).toEqual({ subject, compaction: { status: "available" }, executor });
    const running = {
      status: "running",
      compactionId: "60000000-0000-4000-8000-000000000001",
      executor,
      requestedAt: timestamp,
    };
    expect(
      decodeContextCompactionState({
        subject,
        compaction: { status: "refused", reason: "compaction-running" },
        latestCompaction: running,
      }).latestCompaction,
    ).toEqual(running);
    expect(() =>
      decodeContextCompactionState({ subject, compaction: { status: "available" } }),
    ).toThrow();
    expect(() =>
      decodeContextCompactionState({
        subject,
        compaction: { status: "refused", reason: "remote-client" },
        executor,
      }),
    ).toThrow();
  });
});

function snapshot(overrides: Record<string, unknown> = {}) {
  const entry = {
    id: entryId,
    source: { kind: "message", referenceId: "canonical-message-1" },
    category: "current-request",
    label: "Current request",
    eligibility: { providerInstanceId, status: "eligible", reason: "selected-provider" },
    posture: "required",
    retention: "active",
    priority: 100,
    originalSize: 180,
    includedSize: 180,
    tokens: { kind: "known", tokens: 42, accuracy: "exact-tokenizer" },
    state: "included",
    introducedAtTurn: 3,
    reuseCount: 0,
    preview: { redacted: true, label: "Request" },
  };
  const manifest = {
    id: manifestId,
    subject,
    providerInstanceId,
    modelId: "model-a",
    entries: [entry],
    overrides: { pinnedEntryIds: [], excludedEntryIds: [] },
    createdAt: timestamp,
  };
  const plan = {
    id: planId,
    manifestId,
    safeInputBudget: 900,
    plannedInputTokens: 42,
    reserves: { response: 50, reasoning: 10, framing: 10, variance: 20, safety: 10 },
    entries: [
      {
        entryId,
        state: "included",
        tokens: { kind: "known", tokens: 42, accuracy: "exact-tokenizer" },
        reason: "required",
      },
    ],
    health: "watch",
    blocked: false,
    remedies: [],
    createdAt: timestamp,
  };
  return {
    subject,
    sequence: 41,
    displayLabel: "Context fixture",
    snapshotAt: timestamp,
    modelLimits: {
      providerInstanceId,
      modelId: "model-a",
      contextWindow: 1000,
      maxOutput: 100,
      extendedContext: { kind: "unavailable" },
      reasoning: "included",
      compaction: "manual",
      tokenizer: { kind: "exact", id: "fixture" },
      source: "runtime-reported",
      confidence: "high",
      conflicts: [],
      verifiedAt: timestamp,
    },
    serviceLimits: {
      providerInstanceId,
      scope: "provider-instance",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "available", limit: 2, remaining: 1 },
      retry: { status: "inactive" },
      quota: "unknown",
      source: "runtime-reported",
      confidence: "medium",
      updatedAt: timestamp,
    },
    next: { manifest, plan },
    latestSent: { manifest, plan },
    summaries: [],
    latestUsage: {
      id: "60000000-0000-4000-8000-000000000001",
      planId,
      providerInstanceId,
      modelId: "model-a",
      requestShape: "fixture-turn",
      plannedInputTokens: 42,
      actualInputTokens: 44,
      actualOutputTokens: 10,
      varianceTokens: 2,
      observedAt: timestamp,
    },
    capacity: undefined,
    capabilities: { loadedTools: 2, availableTools: 8, loadedMcp: 0, availableMcp: 3 },
    ...overrides,
  };
}

function summary() {
  return {
    id: "80000000-0000-4000-8000-000000000001",
    sourceEntryIds: [entryId],
    providerInstanceId,
    modelId: "model-a",
    createdAt: timestamp,
    usageCount: 1,
    summaryTokens: { kind: "known", tokens: 10, accuracy: "exact-tokenizer" },
    originalTokens: { kind: "known", tokens: 42, accuracy: "exact-tokenizer" },
    estimatedSavingsTokens: 32,
    replacedSummaryIds: [],
  };
}
