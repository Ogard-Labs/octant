import type { ContextEntryId, ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  resolveAccountCompactionRules,
  resolveClaudeQuietCompaction,
  decideReturnCompactionOffer,
  returnCompactionMinTokens,
  ContextCompactionRejected,
  compactionPrefixHolds,
  preparesInBackground,
  decideContextLengthRecovery,
  decideSessionCompaction,
  decideIdleCompaction,
  decideLimitCompaction,
  decideWindowFillCompaction,
  IDLE_COMPACTION_MIN_TOKENS,
  evaluateSemanticSummary,
  orderContextMaintenance,
  reconcileContextVariance,
  selectSessionCompaction,
  type SessionCompactionFacts,
  type SessionCompactionItem,
} from "./contextCompaction";

const entryId = (value: string) => value as ContextEntryId;
const providerId = (value: string) => value as ProviderInstanceId;
const modelId = (value: string) => value as ProviderModelId;

describe("context compaction policy", () => {
  it("orders deterministic maintenance before semantic summarization", () => {
    const actions = orderContextMaintenance([
      { entryId: entryId("summary"), kind: "semantic-summary", priority: 0 },
      { entryId: entryId("narrow"), kind: "narrow-retrieval", priority: 0 },
      { entryId: entryId("artifact"), kind: "artifact-reference", priority: 0 },
      { entryId: entryId("reuse"), kind: "reuse-summary", priority: 0 },
      { entryId: entryId("stale"), kind: "stale", priority: 0 },
      { entryId: entryId("superseded"), kind: "superseded", priority: 0 },
      { entryId: entryId("duplicate"), kind: "duplicate", priority: 0 },
    ]);

    expect(actions.map((action) => action.entryId)).toEqual([
      entryId("duplicate"),
      entryId("superseded"),
      entryId("stale"),
      entryId("reuse"),
      entryId("artifact"),
      entryId("narrow"),
      entryId("summary"),
    ]);
  });

  it("uses priority and original position as deterministic tie breakers", () => {
    const actions = orderContextMaintenance([
      { entryId: entryId("third"), kind: "stale", priority: 2 },
      { entryId: entryId("first"), kind: "stale", priority: 1 },
      { entryId: entryId("second"), kind: "stale", priority: 1 },
    ]);

    expect(actions.map((action) => action.entryId)).toEqual([
      entryId("first"),
      entryId("second"),
      entryId("third"),
    ]);
  });

  it("allows a net-positive eligible summary on the active provider by default", () => {
    const activeProviderInstanceId = providerId("active-provider");
    const decision = evaluateSemanticSummary({
      activeProviderInstanceId,
      activeModelId: modelId("active-model"),
      maintenanceProviderInstanceId: activeProviderInstanceId,
      maintenanceModelId: modelId("maintenance-model"),
      crossVendorOptIn: false,
      expectedReuseCount: 3,
      expectedSavingsPerReuseTokens: 400,
      maintenanceCostTokens: 500,
      materials: [
        {
          entryId: entryId("eligible"),
          sizeTokens: 800,
          eligible: true,
          providerInstanceId: activeProviderInstanceId,
          modelId: modelId("maintenance-model"),
        },
        {
          entryId: entryId("denied"),
          sizeTokens: 100,
          eligible: false,
          providerInstanceId: activeProviderInstanceId,
          modelId: modelId("maintenance-model"),
        },
      ],
      maxMaterialTokens: 1_000,
    });

    expect(decision).toEqual({
      kind: "summarize",
      providerInstanceId: activeProviderInstanceId,
      modelId: modelId("maintenance-model"),
      sourceEntryIds: [entryId("eligible")],
      boundedMaterialTokens: 800,
      expectedGrossSavingsTokens: 1_200,
      expectedNetSavingsTokens: 700,
    });
  });

  it("defaults maintenance to the active provider and model when no target is configured", () => {
    const decision = evaluateSemanticSummary({
      activeProviderInstanceId: providerId("active-provider"),
      activeModelId: modelId("active-model"),
      crossVendorOptIn: false,
      expectedReuseCount: 2,
      expectedSavingsPerReuseTokens: 300,
      maintenanceCostTokens: 200,
      materials: [
        {
          entryId: entryId("eligible"),
          sizeTokens: 400,
          eligible: true,
          providerInstanceId: providerId("active-provider"),
          modelId: modelId("active-model"),
        },
      ],
      maxMaterialTokens: 500,
    });

    expect(decision).toMatchObject({
      kind: "summarize",
      providerInstanceId: providerId("active-provider"),
      modelId: modelId("active-model"),
    });
  });

  it("requires explicit opt-in for cross-vendor maintenance", () => {
    const input = {
      activeProviderInstanceId: providerId("active-provider"),
      activeModelId: modelId("active-model"),
      maintenanceProviderInstanceId: providerId("other-provider"),
      maintenanceModelId: modelId("other-model"),
      expectedReuseCount: 3,
      expectedSavingsPerReuseTokens: 400,
      maintenanceCostTokens: 500,
      materials: [
        {
          entryId: entryId("eligible"),
          sizeTokens: 800,
          eligible: true,
          providerInstanceId: providerId("other-provider"),
          modelId: modelId("other-model"),
        },
      ],
      maxMaterialTokens: 1_000,
    } as const;

    expect(evaluateSemanticSummary({ ...input, crossVendorOptIn: false })).toEqual({
      kind: "skip",
      reason: "cross-vendor-opt-in-required",
    });
    expect(evaluateSemanticSummary({ ...input, crossVendorOptIn: true }).kind).toBe("summarize");
  });

  it("skips summaries that are ineligible, unbounded, or not net-positive", () => {
    const base = {
      activeProviderInstanceId: providerId("active-provider"),
      activeModelId: modelId("active-model"),
      maintenanceProviderInstanceId: providerId("active-provider"),
      maintenanceModelId: modelId("active-model"),
      crossVendorOptIn: false,
      expectedReuseCount: 1,
      expectedSavingsPerReuseTokens: 500,
      maintenanceCostTokens: 500,
      maxMaterialTokens: 1_000,
    } as const;

    expect(
      evaluateSemanticSummary({
        ...base,
        materials: [
          {
            entryId: entryId("denied"),
            sizeTokens: 100,
            eligible: false,
            providerInstanceId: providerId("active-provider"),
            modelId: modelId("active-model"),
          },
        ],
      }),
    ).toEqual({ kind: "skip", reason: "no-eligible-material" });
    expect(
      evaluateSemanticSummary({
        ...base,
        materials: [
          {
            entryId: entryId("large"),
            sizeTokens: 1_001,
            eligible: true,
            providerInstanceId: providerId("active-provider"),
            modelId: modelId("active-model"),
          },
        ],
      }),
    ).toEqual({ kind: "skip", reason: "material-limit-exceeded" });
    expect(
      evaluateSemanticSummary({
        ...base,
        materials: [
          {
            entryId: entryId("eligible"),
            sizeTokens: 500,
            eligible: true,
            providerInstanceId: providerId("active-provider"),
            modelId: modelId("active-model"),
          },
        ],
      }),
    ).toEqual({ kind: "skip", reason: "not-net-positive" });
  });

  it("scopes material eligibility to the selected maintenance provider and model", () => {
    const decision = evaluateSemanticSummary({
      activeProviderInstanceId: providerId("active-provider"),
      activeModelId: modelId("active-model"),
      maintenanceProviderInstanceId: providerId("other-provider"),
      maintenanceModelId: modelId("other-model"),
      crossVendorOptIn: true,
      expectedReuseCount: 2,
      expectedSavingsPerReuseTokens: 300,
      maintenanceCostTokens: 100,
      materials: [
        {
          entryId: entryId("wrong-provider"),
          sizeTokens: 300,
          eligible: true,
          providerInstanceId: providerId("active-provider"),
          modelId: modelId("active-model"),
        },
        {
          entryId: entryId("wrong-model"),
          sizeTokens: 300,
          eligible: true,
          providerInstanceId: providerId("other-provider"),
          modelId: modelId("different-model"),
        },
      ],
      maxMaterialTokens: 1_000,
    });

    expect(decision).toEqual({ kind: "skip", reason: "no-eligible-material" });
  });

  it("caps savings per reuse at the bounded eligible source size", () => {
    expect(
      evaluateSemanticSummary({
        activeProviderInstanceId: providerId("active-provider"),
        activeModelId: modelId("active-model"),
        crossVendorOptIn: false,
        expectedReuseCount: 2,
        expectedSavingsPerReuseTokens: 10_000,
        maintenanceCostTokens: 250,
        materials: [
          {
            entryId: entryId("small"),
            sizeTokens: 100,
            eligible: true,
            providerInstanceId: providerId("active-provider"),
            modelId: modelId("active-model"),
          },
        ],
        maxMaterialTokens: 500,
      }),
    ).toEqual({ kind: "skip", reason: "not-net-positive" });
  });

  it("reconciles positive and negative variance with bounded conservative reserve changes", () => {
    expect(
      reconcileContextVariance({
        requestShape: "code-tools",
        expectedRequestShape: "code-tools",
        plannedInputTokens: 1_000,
        actualInputTokens: 1_500,
        currentVarianceReserve: 200,
        maxAdjustmentTokens: 250,
      }),
    ).toEqual({
      requestShape: "code-tools",
      varianceTokens: 500,
      reserveAdjustmentTokens: 250,
      nextVarianceReserve: 450,
    });

    expect(
      reconcileContextVariance({
        requestShape: "code-tools",
        expectedRequestShape: "code-tools",
        plannedInputTokens: 1_500,
        actualInputTokens: 1_000,
        currentVarianceReserve: 400,
        maxAdjustmentTokens: 300,
      }),
    ).toEqual({
      requestShape: "code-tools",
      varianceTokens: -500,
      reserveAdjustmentTokens: -250,
      nextVarianceReserve: 150,
    });
  });

  it("converges on stable provider overhead instead of accumulating it each turn", () => {
    let reserve = 0;
    for (let turn = 0; turn < 4; turn++) {
      reserve = reconcileContextVariance({
        requestShape: "work-turn",
        expectedRequestShape: "work-turn",
        plannedInputTokens: 1_000,
        actualInputTokens: 1_500,
        currentVarianceReserve: reserve,
        maxAdjustmentTokens: 250,
      }).nextVarianceReserve;
    }
    expect(reserve).toBe(500);
  });

  it("rejects unsafe arithmetic and cross-shape variance learning", () => {
    expect(() =>
      reconcileContextVariance({
        requestShape: "chat-basic",
        expectedRequestShape: "code-tools",
        plannedInputTokens: 1,
        actualInputTokens: 2,
        currentVarianceReserve: 0,
        maxAdjustmentTokens: 10,
      }),
    ).toThrow(ContextCompactionRejected);
    expect(() =>
      evaluateSemanticSummary({
        activeProviderInstanceId: providerId("provider"),
        activeModelId: modelId("model"),
        maintenanceProviderInstanceId: providerId("provider"),
        maintenanceModelId: modelId("model"),
        crossVendorOptIn: false,
        expectedReuseCount: Number.MAX_SAFE_INTEGER,
        expectedSavingsPerReuseTokens: 2,
        maintenanceCostTokens: 0,
        materials: [
          {
            entryId: entryId("entry"),
            sizeTokens: 2,
            eligible: true,
            providerInstanceId: providerId("provider"),
            modelId: modelId("model"),
          },
        ],
        maxMaterialTokens: 2,
      }),
    ).toThrow(ContextCompactionRejected);
  });

  it("permits exactly one larger-margin context-length rebuild", () => {
    expect(
      decideContextLengthRecovery({
        currentMarginTokens: 200,
        marginIncreaseTokens: 150,
        rebuilds: 0,
      }),
    ).toEqual({ kind: "rebuild-once", nextMarginTokens: 350 });
    expect(
      decideContextLengthRecovery({
        currentMarginTokens: 350,
        marginIncreaseTokens: 150,
        rebuilds: 1,
      }),
    ).toEqual({ kind: "blocked", reason: "context-length-repeated" });
    expect(() =>
      decideContextLengthRecovery({
        currentMarginTokens: 200,
        marginIncreaseTokens: 0,
        rebuilds: 0,
      }),
    ).toThrow(ContextCompactionRejected);
  });
});

describe("session compaction on request", () => {
  const noFraming = { fixedTokens: 0, perItemTokens: 0 };
  const message = (
    id: string,
    exchangeKey: string,
    tokens: number,
    summarizable = true,
  ): SessionCompactionItem => ({
    entryId: entryId(id),
    kind: "message",
    exchangeKey,
    tokens,
    summarizable,
  });

  it("summarizes the conversation before a tail that fits a quarter of the safe budget", () => {
    const selection = selectSessionCompaction({
      summaryFraming: noFraming,
      safeInputBudget: 800,
      items: [
        message("u1", "turn-1", 100),
        message("a1", "turn-1", 100),
        message("u2", "turn-2", 100),
        message("a2", "turn-2", 100),
        message("u3", "turn-3", 100),
        message("a3", "turn-3", 90),
      ],
    });
    // A 200-token tail keeps turn 3 (190); turn 2 would push it to 390.
    expect(selection).toEqual({
      kind: "summarize",
      entryIds: ["u1", "a1", "u2", "a2"],
      materialTokens: 400,
      throughExchangeKey: "turn-2",
    });
  });

  it("always keeps the latest exchange, even one newer than the plan or larger than the tail", () => {
    expect(
      selectSessionCompaction({
        summaryFraming: noFraming,
        safeInputBudget: 400,
        items: [
          message("u1", "turn-1", 50),
          message("a1", "turn-1", 50),
          { kind: "message", exchangeKey: "turn-2", tokens: 900, summarizable: false },
        ],
      }),
    ).toEqual({
      kind: "summarize",
      entryIds: ["u1", "a1"],
      materialTokens: 100,
      throughExchangeKey: "turn-1",
    });
    expect(
      selectSessionCompaction({
        summaryFraming: noFraming,
        safeInputBudget: 400,
        items: [message("u1", "turn-1", 900), message("a1", "turn-1", 900)],
      }),
    ).toEqual({ kind: "nothing-to-compact" });
  });

  it("never summarizes pinned, excluded, or summarized entries, and leaves what does not fit", () => {
    expect(
      selectSessionCompaction({
        summaryFraming: noFraming,
        safeInputBudget: 400,
        items: [
          message("pinned", "turn-1", 50, false),
          message("a1", "turn-1", 300),
          message("u2", "turn-2", 300),
          message("a2", "turn-2", 50),
          message("u3", "turn-3", 20),
        ],
      }),
    ).toEqual({
      kind: "summarize",
      entryIds: ["a1"],
      materialTokens: 300,
      throughExchangeKey: "turn-1",
    });
  });

  it("leaves out material whose excerpt framing would overflow the summary request", () => {
    const items = [
      message("u1", "turn-1", 150),
      message("a1", "turn-1", 150),
      message("u2", "turn-2", 20),
    ];
    expect(
      selectSessionCompaction({ summaryFraming: noFraming, safeInputBudget: 300, items }),
    ).toMatchObject({ entryIds: ["u1", "a1"], materialTokens: 300 });
    // 40 for the instruction and 10 per excerpt: the second message no longer fits.
    expect(
      selectSessionCompaction({
        summaryFraming: { fixedTokens: 40, perItemTokens: 10 },
        safeInputBudget: 300,
        items,
      }),
    ).toEqual({
      kind: "summarize",
      entryIds: ["u1"],
      materialTokens: 150,
      throughExchangeKey: "turn-1",
    });
  });

  it("does not re-summarize an earlier summary on its own", () => {
    expect(
      selectSessionCompaction({
        summaryFraming: noFraming,
        safeInputBudget: 400,
        items: [
          {
            entryId: entryId("summary"),
            kind: "summary",
            exchangeKey: "summary",
            tokens: 40,
            summarizable: true,
          },
          message("u1", "turn-1", 20),
        ],
      }),
    ).toEqual({ kind: "nothing-to-compact" });
  });

  const available: SessionCompactionFacts = {
    principal: "local-window",
    modeEnabled: true,
    owner: "host",
    runtimeCompaction: "unsupported",
    turnAdmission: "admitted",
    hasSession: true,
    compactionRunning: false,
    turnRunning: false,
    providerAvailable: true,
    spendCeilingReached: false,
    somethingToCompact: true,
  };

  it("offers compaction only when every fact allows it, naming permanent refusals first", () => {
    expect(decideSessionCompaction(available)).toEqual({ status: "available" });
    const cases: ReadonlyArray<readonly [Partial<SessionCompactionFacts>, string]> = [
      [{ principal: "remote-device", modeEnabled: false }, "remote-client"],
      [{ modeEnabled: false, owner: "runtime" }, "mode-disabled"],
      [{ owner: "runtime", turnRunning: true }, "runtime-cannot-compact"],
      [{ owner: "runtime", runtimeCompaction: "unavailable" }, "runtime-version-unsupported"],
      [{ turnAdmission: "project-unavailable", hasSession: false }, "project-unavailable"],
      [
        { turnAdmission: "model-options-unsupported", turnRunning: true },
        "model-options-unsupported",
      ],
      [{ turnAdmission: "thread-paused", hasSession: false }, "thread-paused"],
      [{ turnAdmission: "host-draining", hasSession: false }, "host-draining"],
      [{ hasSession: false, turnRunning: true }, "no-session"],
      [{ compactionRunning: true, turnRunning: true }, "compaction-running"],
      [{ turnRunning: true, providerAvailable: false }, "turn-running"],
      [{ providerAvailable: false, spendCeilingReached: true }, "provider-unavailable"],
      [{ spendCeilingReached: true, somethingToCompact: false }, "spend-ceiling-reached"],
      [{ somethingToCompact: false }, "nothing-to-compact"],
    ];
    for (const [facts, reason] of cases) {
      expect(decideSessionCompaction({ ...available, ...facts })).toEqual({
        status: "refused",
        reason,
      });
    }
    expect(
      decideSessionCompaction({ ...available, owner: "runtime", runtimeCompaction: "supported" }),
    ).toEqual({ status: "available" });
  });

  it("admits a rule the person set wherever it admits their own window", () => {
    expect(decideSessionCompaction({ ...available, principal: "host-policy" })).toEqual({
      status: "available",
    });
    expect(
      decideSessionCompaction({
        ...available,
        principal: "host-policy",
        spendCeilingReached: true,
      }),
    ).toEqual({ status: "refused", reason: "spend-ceiling-reached" });
  });
});

describe("compacting when the window fills", () => {
  it("compacts once the window reaches the share the person set, and says how full it was", () => {
    expect(
      decideWindowFillCompaction({ thresholdPercent: 70, tokens: 72_000, contextWindow: 100_000 }),
    ).toEqual({ kind: "window-fill", filledPercent: 72, thresholdPercent: 70 });
    expect(
      decideWindowFillCompaction({ thresholdPercent: 70, tokens: 70_000, contextWindow: 100_000 }),
    ).toEqual({ kind: "window-fill", filledPercent: 70, thresholdPercent: 70 });
    expect(
      decideWindowFillCompaction({ thresholdPercent: 70, tokens: 69_999, contextWindow: 100_000 }),
    ).toBeUndefined();
  });

  it("does nothing when the rule is off or no window has been named", () => {
    expect(
      decideWindowFillCompaction({
        thresholdPercent: null,
        tokens: 99_000,
        contextWindow: 100_000,
      }),
    ).toBeUndefined();
    expect(
      decideWindowFillCompaction({
        thresholdPercent: 70,
        tokens: 99_000,
        contextWindow: undefined,
      }),
    ).toBeUndefined();
  });

  it("does not pay again until the window has grown past where the last attempt left it", () => {
    const facts = { thresholdPercent: 70, contextWindow: 100_000 } as const;
    // A failed attempt at 72%, or a completed one that only got the window to 72%.
    const leftAt72 = { leftPercent: 72 } as const;
    expect(
      decideWindowFillCompaction({ ...facts, tokens: 76_000, previousAttempt: leftAt72 }),
    ).toBeUndefined();
    expect(
      decideWindowFillCompaction({ ...facts, tokens: 77_000, previousAttempt: leftAt72 }),
    ).toEqual({ kind: "window-fill", filledPercent: 77, thresholdPercent: 70 });
    // A compaction that freed most of the window does not hold back the next one.
    expect(
      decideWindowFillCompaction({
        ...facts,
        tokens: 72_000,
        previousAttempt: { leftPercent: 20 },
      }),
    ).toEqual({ kind: "window-fill", filledPercent: 72, thresholdPercent: 70 });
  });
});

describe("compacting a quiet thread", () => {
  const endedAt = Date.parse("2026-11-07T10:00:00.000Z");
  const facts = { thresholdMinutes: 30, lastTurnEndedAt: endedAt, tokens: 60_000 };

  it("compacts a thread quiet past the rule's minutes and says how long it was quiet", () => {
    expect(decideIdleCompaction({ ...facts, now: endedAt + 31 * 60_000 })).toEqual({
      kind: "idle",
      idleMinutes: 31,
      thresholdMinutes: 30,
    });
    expect(decideIdleCompaction({ ...facts, now: endedAt + 29 * 60_000 + 59_999 })).toBeUndefined();
  });

  it("leaves a quiet thread that holds too little to be worth a compaction", () => {
    expect(
      decideIdleCompaction({
        ...facts,
        tokens: IDLE_COMPACTION_MIN_TOKENS - 1,
        now: endedAt + 60 * 60_000,
      }),
    ).toBeUndefined();
  });

  it("never compacts while the person has the rule off", () => {
    expect(
      decideIdleCompaction({ ...facts, thresholdMinutes: null, now: endedAt + 600 * 60_000 }),
    ).toBeUndefined();
  });
});

describe("compacting when an account limit gets close", () => {
  const now = Date.parse("2026-11-07T10:00:00.000Z");
  const later = "2026-11-07T13:00:00.000Z";

  it("compacts at the rule's share, naming the fullest window and its period", () => {
    const decided = decideLimitCompaction({
      thresholdPercent: 90,
      now,
      windows: [
        { window: "seven_day", status: "allowed", utilization: 0.4, resetsAt: later },
        { window: "five_hour", status: "warning", utilization: 0.913, resetsAt: later },
      ],
    });
    expect(decided).toEqual({
      cause: { kind: "limit-near", window: "five_hour", usedPercent: 91, thresholdPercent: 90 },
      crossing: `five_hour:${later}`,
    });
  });

  it("leaves a window below the share, one with no reset, and one already reset", () => {
    expect(
      decideLimitCompaction({
        thresholdPercent: 90,
        now,
        windows: [
          { window: "five_hour", status: "allowed", utilization: 0.89, resetsAt: later },
          { window: "seven_day", status: "warning", utilization: 0.95 },
          {
            window: "one_day",
            status: "warning",
            utilization: 0.97,
            resetsAt: "2026-11-07T09:00:00.000Z",
          },
        ],
      }),
    ).toBeUndefined();
  });

  it("counts an exhausted window with no share as full, and never acts with the rule off", () => {
    const exhausted = [{ window: "five_hour", status: "exhausted" as const, resetsAt: later }];
    expect(
      decideLimitCompaction({ thresholdPercent: 95, now, windows: exhausted })?.cause,
    ).toMatchObject({ usedPercent: 100 });
    expect(
      decideLimitCompaction({ thresholdPercent: null, now, windows: exhausted }),
    ).toBeUndefined();
  });
});

describe("a Claude thread whose cache has expired", () => {
  it("offers to compact when the person returns unless they chose otherwise", () => {
    expect(resolveClaudeQuietCompaction({})).toBe("when-you-return");
    expect(resolveClaudeQuietCompaction({ claudeQuietCompaction: "never" })).toBe("never");
  });

  it("keeps an older record's Before cache expiry switch as that rule", () => {
    expect(resolveClaudeQuietCompaction({ claudeCacheCompaction: true })).toBe(
      "before-cache-expiry",
    );
    expect(resolveClaudeQuietCompaction({ claudeCacheCompaction: false })).toBe("when-you-return");
  });

  it("lets the newer choice win over the older switch", () => {
    expect(
      resolveClaudeQuietCompaction({ claudeCacheCompaction: true, claudeQuietCompaction: "never" }),
    ).toBe("never");
  });
});

describe("the compaction rules one provider account follows", () => {
  const claude = providerId("11111111-1111-4111-8111-111111111111");
  const codex = providerId("22222222-2222-4222-8222-222222222222");
  const defaults = {
    autoCompactOctantWindowPercent: 85,
    autoCompactRuntimeWindowPercent: null,
    autoCompactIdleMinutes: 30,
    autoCompactLimitPercent: null,
    claudeCacheCompaction: true,
    claudeScheduleCompaction: false,
  } as const;

  it("an account's own choice wins over the default, and Use default follows the default", () => {
    const settings = {
      ...defaults,
      accountCompaction: {
        [claude]: {
          autoCompactIdleMinutes: null,
          autoCompactRuntimeWindowPercent: 70,
          claudeQuietCompaction: "never",
          claudeScheduleCompaction: true,
        },
        [codex]: { backgroundCompaction: true },
      },
    } as const;
    expect(resolveAccountCompactionRules(settings, claude)).toEqual({
      autoCompactOctantWindowPercent: 85,
      autoCompactRuntimeWindowPercent: 70,
      autoCompactIdleMinutes: null,
      claudeQuietCompaction: "never",
      autoCompactLimitPercent: null,
      backgroundCompaction: false,
      claudeScheduleCompaction: true,
    });
    // Codex chose only Background compaction; every other rule is the default,
    // and a later change to a default reaches it.
    expect(
      resolveAccountCompactionRules({ ...settings, autoCompactIdleMinutes: 60 }, codex),
    ).toMatchObject({ autoCompactIdleMinutes: 60, backgroundCompaction: true });
  });

  it("reads an older record, with no account choices, as the host-wide rules", () => {
    expect(resolveAccountCompactionRules(defaults, claude)).toEqual({
      autoCompactOctantWindowPercent: 85,
      autoCompactRuntimeWindowPercent: null,
      autoCompactIdleMinutes: 30,
      // The older "Before cache expiry" switch keeps its meaning.
      claudeQuietCompaction: "before-cache-expiry",
      autoCompactLimitPercent: null,
      backgroundCompaction: false,
      claudeScheduleCompaction: false,
    });
    expect(resolveAccountCompactionRules(defaults, undefined)).toEqual(
      resolveAccountCompactionRules(defaults, claude),
    );
  });
});

describe("offering to compact when the person returns", () => {
  const hour = 60 * 60_000;
  const facts = {
    rule: "when-you-return" as const,
    cacheExpiresAt: 10 * hour,
    now: 12 * hour,
    compactedSinceLastTurn: false,
    runtimeKeepsSession: true,
    tokens: 160_000,
    contextWindow: 1_000_000,
  };

  it("offers to compact a large Claude thread once its cache has probably expired", () => {
    expect(decideReturnCompactionOffer(facts)).toEqual({
      kind: "offer",
      cacheExpiresAt: 10 * hour,
    });
    // Half a 200K window is the bar, not 150,000.
    expect(
      decideReturnCompactionOffer({ ...facts, tokens: 100_000, contextWindow: 200_000 }),
    ).toEqual({ kind: "offer", cacheExpiresAt: 10 * hour });
  });

  it("does not offer for a small thread, one compacted since its last turn, or one whose cache is still warm", () => {
    expect(decideReturnCompactionOffer({ ...facts, tokens: 149_999 })).toBeUndefined();
    expect(
      decideReturnCompactionOffer({ ...facts, tokens: 99_999, contextWindow: 200_000 }),
    ).toBeUndefined();
    expect(decideReturnCompactionOffer({ ...facts, compactedSinceLastTurn: true })).toBeUndefined();
    expect(decideReturnCompactionOffer({ ...facts, now: 9 * hour })).toEqual({
      kind: "later",
      cacheExpiresAt: 10 * hour,
    });
  });

  it("does not offer when the person chose another rule, no deadline is known, or no runtime keeps the session", () => {
    expect(decideReturnCompactionOffer({ ...facts, rule: "never" })).toBeUndefined();
    expect(decideReturnCompactionOffer({ ...facts, rule: "before-cache-expiry" })).toBeUndefined();
    expect(decideReturnCompactionOffer({ ...facts, cacheExpiresAt: undefined })).toBeUndefined();
    expect(decideReturnCompactionOffer({ ...facts, runtimeKeepsSession: false })).toBeUndefined();
  });

  it("never asks a thread to hold less than the idle rule's floor", () => {
    expect(returnCompactionMinTokens(30_000)).toBe(20_000);
    expect(returnCompactionMinTokens(undefined)).toBe(150_000);
    expect(returnCompactionMinTokens(200_000)).toBe(100_000);
  });
});

describe("a summary prepared in the background", () => {
  const item = (key: string, content = key, summarizable = true) => ({
    key,
    content,
    summarizable,
  });

  it("still holds when the conversation only grew after the summarized part", () => {
    expect(
      compactionPrefixHolds(
        [item("a"), item("b")],
        [item("a"), item("b"), item("c"), item("d", "d", false)],
      ),
    ).toBe(true);
  });

  it("no longer holds after a pin, an exclusion, an edit or a rewind inside the summarized part", () => {
    const prepared = [item("a"), item("b")];
    // Pinned or excluded: the entry is still there but may no longer be summarized.
    expect(compactionPrefixHolds(prepared, [item("a"), item("b", "b", false)])).toBe(false);
    // Edited.
    expect(compactionPrefixHolds(prepared, [item("a", "changed"), item("b")])).toBe(false);
    // Rewound past it.
    expect(compactionPrefixHolds(prepared, [item("a")])).toBe(false);
    // Something inserted before the cut.
    expect(compactionPrefixHolds(prepared, [item("a"), item("x"), item("b")])).toBe(false);
  });

  it("prepares once a request passes 65% of the point, never without a point, and not again after one went unused", () => {
    const fresh = { unusedSinceCompaction: false };
    expect(preparesInBackground({ requestTokens: 649, pointTokens: 1_000, ...fresh })).toBe(false);
    expect(preparesInBackground({ requestTokens: 650, pointTokens: 1_000, ...fresh })).toBe(true);
    expect(preparesInBackground({ requestTokens: 650, pointTokens: 0, ...fresh })).toBe(false);
    // One went unused since the latest compaction: none more until the next.
    expect(
      preparesInBackground({ requestTokens: 900, pointTokens: 1_000, unusedSinceCompaction: true }),
    ).toBe(false);
  });
});
