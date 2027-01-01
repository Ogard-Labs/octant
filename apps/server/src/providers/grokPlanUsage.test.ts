import { decodeProviderInstanceId, type UtcTimestamp } from "@octant/contracts";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { makeGrokPlanUsageFacts, parseGrokUsageCommandPayload } from "./grokPlanUsage";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000390");
const otherId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000391");
const observedAt = "2027-01-01T21:00:00.000Z" as UtcTimestamp;

const SAMPLE_USAGE = JSON.stringify({
  status: "ok",
  plan: "Ultra",
  period: "weekly",
  usedPercent: 0.4314468814874989,
  resetsAt: "2027-01-06T10:45:04Z",
  payAsYouGo: { mode: "unlimited", usedCents: 0 },
  partialFailure: null,
});

describe("Grok Build plan usage", () => {
  it("parses grok usage --json on the 0–100 percent scale with unlimited PAYG overage", () => {
    const windows = parseGrokUsageCommandPayload(SAMPLE_USAGE, observedAt);
    expect(windows).toEqual([
      {
        window: "seven_day",
        status: "allowed",
        utilization: 0.004314468814874989,
        resetsAt: "2027-01-06T10:45:04.000Z",
        observedAt,
        overage: { status: "allowed" },
      },
    ]);
  });

  it("marks PAYG inUse when usedCents is positive and reflects warning/exhausted thresholds", () => {
    const warning = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "daily",
        usedPercent: 85,
        resetsAt: "2027-01-02T00:00:00Z",
      }),
      observedAt,
    );
    expect(warning).toEqual([
      {
        window: "one_day",
        status: "warning",
        utilization: 0.85,
        resetsAt: "2027-01-02T00:00:00.000Z",
        observedAt,
      },
    ]);

    const overage = parseGrokUsageCommandPayload(
      JSON.stringify({
        status: "ok",
        period: "weekly",
        usedPercent: 100,
        resetsAt: "2027-01-06T10:45:04Z",
        payAsYouGo: { mode: "unlimited", usedCents: 250 },
      }),
      observedAt,
    );
    expect(overage).toEqual([
      {
        window: "seven_day",
        status: "exhausted",
        utilization: 1,
        resetsAt: "2027-01-06T10:45:04.000Z",
        observedAt,
        overage: { status: "allowed", inUse: true },
      },
    ]);
  });

  it("rejects non-ok status, unknown periods, out-of-range percentages, and malformed JSON", () => {
    expect(parseGrokUsageCommandPayload("not json", observedAt)).toBeUndefined();
    expect(
      parseGrokUsageCommandPayload(
        JSON.stringify({ status: "error", period: "weekly", usedPercent: 10 }),
        observedAt,
      ),
    ).toBeUndefined();
    expect(
      parseGrokUsageCommandPayload(
        JSON.stringify({ status: "ok", period: "quarterly", usedPercent: 10 }),
        observedAt,
      ),
    ).toBeUndefined();
    expect(
      parseGrokUsageCommandPayload(
        JSON.stringify({ status: "ok", period: "weekly", usedPercent: 105 }),
        observedAt,
      ),
    ).toBeUndefined();
  });

  it("returns account-scoped service limits on demand and caches across reads", async () => {
    const runUsageCommand = vi.fn(async () => SAMPLE_USAGE);
    const facts = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "subscription",
      runUsageCommand,
      clock: () => observedAt,
      readings: new Map(),
    });

    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(limits).toMatchObject({
      providerInstanceId: instanceId,
      scope: "account",
      quota: "available",
      rateLimitWindows: [
        expect.objectContaining({
          window: "seven_day",
          status: "allowed",
          overage: { status: "allowed" },
        }),
      ],
    });
    expect(runUsageCommand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ binaryPath: "/usr/local/bin/grok" }),
    );

    const cached = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId })),
    );
    expect(cached).toEqual(limits);
    expect(runUsageCommand).toHaveBeenCalledTimes(1);
  });

  it("keeps quota available when weekly allowance is 100% used with unlimited PAYG", async () => {
    const facts = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "subscription",
      runUsageCommand: async () =>
        JSON.stringify({
          status: "ok",
          period: "weekly",
          usedPercent: 100,
          resetsAt: "2027-01-06T10:45:04Z",
          payAsYouGo: { mode: "unlimited", usedCents: 120 },
        }),
      clock: () => observedAt,
      readings: new Map(),
    });

    const limits = await Effect.runPromise(
      Effect.scoped(facts.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(limits.quota).toBe("available");
  });

  it("passes grokHome for isolated accounts and refuses api-key or mismatched instances", async () => {
    const runUsageCommand = vi.fn(async () => SAMPLE_USAGE);
    const isolated = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "isolated-account",
      grokHome: "/accounts/grok-1/.grok",
      runUsageCommand,
      clock: () => observedAt,
      readings: new Map(),
    });
    await Effect.runPromise(
      Effect.scoped(isolated.observeServiceLimits({ instanceId, onDemand: true })),
    );
    expect(runUsageCommand).toHaveBeenCalledWith(
      expect.objectContaining({ grokHome: "/accounts/grok-1/.grok" }),
    );

    const apiKey = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      authentication: "api-key",
      runUsageCommand,
      clock: () => observedAt,
      readings: new Map(),
    });
    await expect(
      Effect.runPromise(Effect.scoped(apiKey.observeServiceLimits({ instanceId, onDemand: true }))),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(runUsageCommand).toHaveBeenCalledTimes(1);

    await expect(
      Effect.runPromise(
        Effect.scoped(isolated.observeServiceLimits({ instanceId: otherId, onDemand: true })),
      ),
    ).rejects.toMatchObject({ category: "invalid-configuration" });
  });

  it("fails with fixed safe messages when the CLI fails or returns unreadable data", async () => {
    const failing = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      runUsageCommand: async () => {
        throw new Error("secret-token-leaked-in-stderr");
      },
      clock: () => observedAt,
      readings: new Map(),
    });
    await expect(
      Effect.runPromise(
        Effect.scoped(failing.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    ).rejects.toMatchObject({
      category: "unavailable",
      message: expect.not.stringContaining("secret-token"),
    });

    const malformed = makeGrokPlanUsageFacts({
      instanceId,
      binaryPath: "/usr/local/bin/grok",
      runUsageCommand: async () => '{"status":"ok","period":"unknown"}',
      clock: () => observedAt,
      readings: new Map(),
    });
    await expect(
      Effect.runPromise(
        Effect.scoped(malformed.observeServiceLimits({ instanceId, onDemand: true })),
      ),
    ).rejects.toMatchObject({ category: "protocol" });
  });
});
