import { describe, expect, it, vi } from "vitest";
import {
  decodeProviderInstance,
  decodeProviderServiceLimits,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderUsageLimitsEntry,
  type ProviderServiceLimits,
  type UtcTimestamp,
} from "@octant/contracts";
import { ProviderUsageLimitsService } from "./providerUsageLimitsService";
import { ProviderRuntimeUsageLimitsStore } from "./providerRuntimeUsageLimitsStore";

const firstId = "11111111-1111-4111-8111-111111111111" as ProviderInstanceId;
const secondId = "22222222-2222-4222-8222-222222222222" as ProviderInstanceId;

function instance(id: ProviderInstanceId, enabled = true): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName: `Provider ${String(id).slice(0, 4)}`,
    driverKind: "codex",
    enabled,
    configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
    environmentPolicy: "inherit-host",
    createdAt: "2026-08-23T12:00:00.000Z",
    updatedAt: "2026-08-23T12:00:00.000Z",
    version: 1,
  });
}

function limits(id: ProviderInstanceId, remaining: number): ProviderServiceLimits {
  return decodeProviderServiceLimits({
    providerInstanceId: id,
    scope: "account",
    requests: { status: "available", limit: 100, remaining },
    tokens: { status: "unavailable" },
    concurrency: { status: "unavailable" },
    retry: { status: "inactive" },
    quota: "available",
    source: "observed-evidence",
    confidence: "high",
    updatedAt: "2026-08-23T12:00:00.000Z",
  });
}

describe("ProviderUsageLimitsService", () => {
  it("coalesces concurrent refreshes and isolates an unavailable provider", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const observe = vi.fn(async (provider: ProviderInstance) => {
      await gate;
      return String(provider.id) === String(firstId)
        ? { source: "provider-runtime" as const, limits: limits(firstId, 75) }
        : undefined;
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId), instance(secondId)],
      observe,
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
    });

    const first = service.refresh();
    const second = service.refresh();
    release?.();
    const [a, b] = await Promise.all([first, second]);

    expect(observe).toHaveBeenCalledTimes(2);
    expect(a).toEqual(b);
    expect(a.entries).toEqual([
      expect.objectContaining({ providerInstanceId: firstId, status: "available" }),
      expect.objectContaining({ providerInstanceId: secondId, status: "unavailable" }),
    ]);
  });

  it("hands each provider's own reading from a scheduled pass on as capacity facts, and nothing a person asked for", async () => {
    let tick: (() => void) | undefined;
    const observedFacts: ProviderServiceLimits[] = [];
    const runtime = new ProviderRuntimeUsageLimitsStore();
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId), instance(secondId)],
      observe: async (provider) =>
        String(provider.id) === String(firstId)
          ? { source: "provider-runtime" as const, limits: limits(firstId, 40) }
          : undefined,
      runtimeLimits: (instanceId, observedAt) => runtime.serviceLimits(instanceId, observedAt),
      observedProviderFacts: (facts) => observedFacts.push(facts),
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
      schedule: (callback) => {
        tick = callback;
        return 0 as unknown as ReturnType<typeof setInterval>;
      },
      cancelSchedule: () => undefined,
    });
    service.start();
    tick?.();
    await service.refresh();
    expect(observedFacts).toEqual([limits(firstId, 40)]);

    await service.refresh({ onDemand: true });
    expect(observedFacts).toEqual([limits(firstId, 40)]);
  });

  it("hands nothing on from a pass stopped before it finished", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const observedFacts: ProviderServiceLimits[] = [];
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId), instance(secondId)],
      observe: async (provider) => {
        if (String(provider.id) === String(secondId)) await gate;
        return { source: "provider-runtime" as const, limits: limits(provider.id, 40) };
      },
      observedProviderFacts: (facts) => observedFacts.push(facts),
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
    });
    const pass = service.refresh();
    await Promise.resolve();
    service.stop();
    release?.();
    await pass;

    expect(observedFacts).toEqual([]);
  });

  it("keeps a usage reading when the capacity scheduler refuses its facts, and says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const service = new ProviderUsageLimitsService({
        listInstances: () => [instance(firstId)],
        observe: async () => ({ source: "provider-runtime" as const, limits: limits(firstId, 40) }),
        observedProviderFacts: () => {
          throw new Error("Observable concurrency ceiling exceeds the provider limit.");
        },
        now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
      });
      const first = await service.refresh();
      await service.refresh();

      expect(first.entries).toEqual([
        expect.objectContaining({ providerInstanceId: firstId, status: "available" }),
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("asks a source for a fresh reading only when a person asked, and runs that after a scheduled pass", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked: boolean[] = [];
    const observe = vi.fn(
      async (
        _provider: ProviderInstance,
        _signal: AbortSignal,
        request: { readonly onDemand: boolean },
      ) => {
        asked.push(request.onDemand);
        await gate;
        return undefined;
      },
    );
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe,
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
    });

    // The schedule's pass is still running when the person presses refresh.
    // It never asked the costly sources, so it cannot stand in for the
    // request: the requested pass runs once it is done.
    const scheduled = service.refresh();
    const requested = service.refresh({ onDemand: true });
    const requestedAgain = service.refresh({ onDemand: true });
    release?.();
    await Promise.all([scheduled, requested, requestedAgain]);

    expect(asked).toEqual([false, true]);
  });

  it("uses live normalized runtime windows when no active provider observer exists", async () => {
    const observedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => undefined),
      runtimeLimits: () =>
        decodeProviderServiceLimits({
          providerInstanceId: firstId,
          scope: "provider-instance",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "unknown",
          source: "runtime-reported",
          confidence: "high",
          updatedAt: observedAt,
          rateLimitWindows: [
            {
              window: "five_hour",
              status: "warning",
              utilization: 0.87,
              observedAt,
            },
          ],
        }),
      now: () => observedAt,
    });

    const snapshot = await service.refresh();

    expect(snapshot.entries[0]).toMatchObject({
      status: "available",
      source: "provider-runtime",
      limits: {
        rateLimitWindows: [{ window: "five_hour", utilization: 0.87 }],
      },
    });
  });

  it("includes a newly observed runtime window in a read without waiting for refresh", () => {
    const observedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => undefined),
      runtimeLimits: () =>
        decodeProviderServiceLimits({
          providerInstanceId: firstId,
          scope: "provider-instance",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "unknown",
          source: "runtime-reported",
          confidence: "high",
          updatedAt: observedAt,
          rateLimitWindows: [{ window: "weekly", status: "allowed", observedAt }],
        }),
      now: () => observedAt,
    });

    expect(service.snapshot().entries).toMatchObject([
      { status: "available", limits: { rateLimitWindows: [{ window: "weekly" }] } },
    ]);
  });

  it("preserves local observer provenance when runtime windows are merged", async () => {
    const observerObservedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const runtimeObservedAt = "2026-08-23T11:00:00.000Z" as UtcTimestamp;
    const runtime = decodeProviderServiceLimits({
      providerInstanceId: firstId,
      scope: "provider-instance",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "unavailable" },
      retry: { status: "inactive" },
      quota: "unknown",
      source: "runtime-reported",
      confidence: "high",
      updatedAt: runtimeObservedAt,
      rateLimitWindows: [{ window: "five_hour", status: "warning", observedAt: runtimeObservedAt }],
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => ({
        source: "local-observer" as const,
        limits: decodeProviderServiceLimits({
          ...limits(firstId, 75),
          updatedAt: observerObservedAt,
        }),
      })),
      runtimeLimits: () => runtime,
      now: () => observerObservedAt,
    });

    const snapshot = await service.refresh();

    expect(snapshot.entries[0]).toMatchObject({
      source: "local-observer",
      limits: {
        requests: { remaining: 75 },
        rateLimitWindows: [{ window: "five_hour" }],
      },
    });
  });

  it("merges poll and event windows by identity while keeping the newest observation", async () => {
    const observerObservedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const runtimeObservedAt = "2026-08-23T12:01:00.000Z" as UtcTimestamp;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => ({
        source: "local-observer" as const,
        limits: decodeProviderServiceLimits({
          ...limits(firstId, 75),
          updatedAt: observerObservedAt,
          rateLimitWindows: [
            {
              window: "codex:primary_5h",
              status: "warning",
              utilization: 0.8,
              observedAt: observerObservedAt,
            },
            {
              window: "codex:secondary_7d",
              status: "allowed",
              utilization: 0.2,
              observedAt: observerObservedAt,
            },
          ],
        }),
      })),
      runtimeLimits: () =>
        decodeProviderServiceLimits({
          ...limits(firstId, 75),
          source: "runtime-reported",
          updatedAt: runtimeObservedAt,
          rateLimitWindows: [
            {
              window: "codex:primary_5h",
              status: "exhausted",
              utilization: 1,
              observedAt: runtimeObservedAt,
            },
            {
              window: "codex-mini:primary_1h",
              status: "allowed",
              utilization: 0.1,
              observedAt: runtimeObservedAt,
            },
          ],
        }),
      now: () => runtimeObservedAt,
    });

    const snapshot = await service.refresh();
    expect(snapshot.entries[0]).toMatchObject({
      source: "local-observer",
      limits: {
        rateLimitWindows: [
          { window: "codex-mini:primary_1h", utilization: 0.1 },
          { window: "codex:primary_5h", utilization: 1, status: "exhausted" },
          { window: "codex:secondary_7d", utilization: 0.2 },
        ],
      },
    });
  });

  it("keeps runtime evidence visible when an active observer fails", async () => {
    const runtimeObservedAt = "2026-08-23T01:00:00.000Z" as UtcTimestamp;
    const refreshStartedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const runtime = decodeProviderServiceLimits({
      providerInstanceId: firstId,
      scope: "provider-instance",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "unavailable" },
      retry: { status: "inactive" },
      quota: "unknown",
      source: "runtime-reported",
      confidence: "high",
      updatedAt: runtimeObservedAt,
      rateLimitWindows: [{ window: "weekly", status: "allowed", observedAt: runtimeObservedAt }],
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => {
        throw new Error("observer unavailable");
      }),
      runtimeLimits: () => runtime,
      now: () => refreshStartedAt,
    });

    await expect(service.refresh()).resolves.toMatchObject({
      entries: [
        {
          status: "failed",
          staleLimits: { rateLimitWindows: [{ window: "weekly" }] },
          lastSuccessfulAt: runtimeObservedAt,
        },
      ],
    });
    const refreshed = await service.refresh();
    expect(refreshed.entries[0]).toMatchObject({
      status: "failed",
      staleLimits: { rateLimitWindows: [{ window: "weekly" }] },
    });
    expect(refreshed.entries[0]).not.toMatchObject({
      lastSuccessfulAt: refreshStartedAt,
    });
  });

  it("does not keep an expired runtime window stale after a failed refresh", async () => {
    const runtimeObservedAt = "2026-08-23T01:00:00.000Z" as UtcTimestamp;
    const resetAt = "2026-08-23T02:00:00.000Z" as UtcTimestamp;
    let now = "2026-08-23T01:30:00.000Z" as UtcTimestamp;
    let fail = false;
    const store = new ProviderRuntimeUsageLimitsStore();
    store.record({
      instanceId: firstId,
      sessionId: "00000000-0000-4000-8000-000000000003" as never,
      sequence: 1,
      correlationId: "00000000-0000-4000-8000-000000000004" as never,
      occurredAt: runtimeObservedAt,
      kind: "rate-limit-window",
      window: "five_hour",
      status: "warning",
      utilization: 0.9,
      resetsAt: resetAt,
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: async () => {
        if (fail) throw new Error("observer unavailable");
        return undefined;
      },
      runtimeLimits: (instanceId, observedAt) => store.serviceLimits(instanceId, observedAt),
      now: () => now,
    });

    const available = await service.refresh();
    expect(available.entries[0]).toMatchObject({
      status: "available",
      limits: { rateLimitWindows: [{ window: "five_hour" }] },
    });

    now = "2026-08-23T02:30:00.000Z" as UtcTimestamp;
    fail = true;
    const failed = await service.refresh();

    expect(failed.entries[0]).toMatchObject({ status: "failed" });
    expect(JSON.stringify(failed)).not.toContain("five_hour");
  });

  it("prunes a runtime window that expires while a refresh is still observing", async () => {
    const runtimeObservedAt = "2026-08-23T00:00:00.000Z" as UtcTimestamp;
    const refreshCompletedAt = "2026-08-23T02:00:00.000Z" as UtcTimestamp;
    const store = new ProviderRuntimeUsageLimitsStore();
    store.record({
      instanceId: firstId,
      sessionId: "00000000-0000-4000-8000-000000000003" as never,
      sequence: 1,
      correlationId: "00000000-0000-4000-8000-000000000004" as never,
      occurredAt: runtimeObservedAt,
      kind: "rate-limit-window",
      window: "five_hour",
      status: "warning",
      utilization: 0.9,
      resetsAt: "2026-08-23T01:00:00.000Z" as UtcTimestamp,
    });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let nowCalls = 0;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: async () => {
        await gate;
        return undefined;
      },
      runtimeLimits: (instanceId, observedAt) => store.serviceLimits(instanceId, observedAt),
      now: () => {
        nowCalls += 1;
        return nowCalls === 1 ? runtimeObservedAt : refreshCompletedAt;
      },
    });

    const refresh = service.refresh();
    await vi.waitFor(() => expect(nowCalls).toBeGreaterThan(0));
    release?.();
    const snapshot = await refresh;

    expect(snapshot.refreshedAt).toBe(refreshCompletedAt);
    expect(snapshot.entries[0]).toMatchObject({ status: "unavailable" });
    expect(JSON.stringify(snapshot)).not.toContain("five_hour");

    const repeated = service.snapshot();
    expect(repeated.entries[0]).toMatchObject({ status: "unavailable" });
    expect(JSON.stringify(repeated)).not.toContain("five_hour");
  });

  it("preserves windows supplied by a direct observer when runtime evidence is absent", async () => {
    const observedAt = "2026-08-23T00:00:00.000Z" as UtcTimestamp;
    const limitsWithWindow = decodeProviderServiceLimits({
      providerInstanceId: firstId,
      scope: "provider-instance",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "unavailable" },
      retry: { status: "inactive" },
      quota: "unknown",
      source: "runtime-reported",
      confidence: "high",
      updatedAt: observedAt,
      rateLimitWindows: [
        {
          window: "provider-owned",
          status: "warning",
          utilization: 0.5,
          resetsAt: "2026-08-23T01:00:00.000Z",
          observedAt,
        },
      ],
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => ({
        source: "provider-runtime" as const,
        limits: limitsWithWindow,
      })),
      runtimeLimits: () => undefined,
      now: () => "2026-08-23T02:00:00.000Z" as UtcTimestamp,
    });

    await service.refresh();

    expect(service.snapshot().entries[0]).toMatchObject({
      status: "available",
      limits: { rateLimitWindows: [{ window: "provider-owned" }] },
    });
  });

  it("does not carry runtime ownership through provider removal and re-addition", async () => {
    let instances: ReadonlyArray<ProviderInstance> = [instance(firstId)];
    let runtimeAvailable = true;
    const runtimeObservedAt = "2026-08-23T00:00:00.000Z" as UtcTimestamp;
    const runtime = decodeProviderServiceLimits({
      providerInstanceId: firstId,
      scope: "provider-instance",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "unavailable" },
      retry: { status: "inactive" },
      quota: "unknown",
      source: "runtime-reported",
      confidence: "high",
      updatedAt: runtimeObservedAt,
      rateLimitWindows: [{ window: "runtime", status: "warning", observedAt: runtimeObservedAt }],
    });
    const direct = decodeProviderServiceLimits({
      ...runtime,
      rateLimitWindows: [{ window: "direct", status: "allowed", observedAt: runtimeObservedAt }],
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => instances,
      observe: vi.fn(async () =>
        runtimeAvailable ? undefined : { source: "provider-runtime" as const, limits: direct },
      ),
      runtimeLimits: () => (runtimeAvailable ? runtime : undefined),
      now: () => runtimeObservedAt,
    });

    await service.refresh();
    instances = [];
    await service.refresh();
    instances = [instance(firstId)];
    runtimeAvailable = false;
    await service.refresh();

    expect(service.snapshot().entries[0]).toMatchObject({
      status: "available",
      limits: { rateLimitWindows: [{ window: "direct" }] },
    });
  });

  it("retains the last successful result as stale after a failed refresh", async () => {
    const observe = vi
      .fn()
      .mockResolvedValueOnce({ source: "provider-runtime", limits: limits(firstId, 60) })
      .mockRejectedValueOnce(new Error("raw provider response must not cross"));
    let observedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe,
      now: () => observedAt,
    });

    await service.refresh();
    observedAt = "2026-08-23T12:05:00.000Z" as UtcTimestamp;
    const failed = await service.refresh();

    expect(failed.entries[0]).toMatchObject({
      status: "failed",
      failure: { category: "unavailable", message: "Provider limits could not be refreshed." },
      staleLimits: { requests: { remaining: 60 } },
      lastSuccessfulAt: "2026-08-23T12:00:00.000Z",
    });
    expect(JSON.stringify(failed)).not.toContain("raw provider response");
  });

  it("enforces the refresh timeout even when a provider ignores cancellation", async () => {
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: () => new Promise(() => undefined),
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
      refreshTimeoutMs: 10,
    });

    const result = await Promise.race([
      service.refresh(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 100)),
    ]);

    expect(result).toMatchObject({
      entries: [
        {
          providerInstanceId: firstId,
          status: "failed",
          failure: { category: "timeout" },
        },
      ],
    });
  });

  it("honors a provider retry window before asking the provider again", async () => {
    let observedAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const observe = vi
      .fn()
      .mockRejectedValueOnce({
        category: "rate-limited",
        message: "Retry later.",
        retryAfterMs: 60_000,
      })
      .mockResolvedValueOnce({ source: "provider-runtime", limits: limits(firstId, 80) });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe,
      now: () => observedAt,
    });

    const first = await service.refresh();
    observedAt = "2026-08-23T12:00:30.000Z" as UtcTimestamp;
    const duringRetry = await service.refresh();

    expect(observe).toHaveBeenCalledOnce();
    expect(duringRetry).toEqual({ ...first, refreshedAt: observedAt });
    expect(duringRetry.entries[0]).toMatchObject({
      status: "failed",
      failure: { category: "rate-limited", retryAt: "2026-08-23T12:01:00.000Z" },
    });

    observedAt = "2026-08-23T12:01:01.000Z" as UtcTimestamp;
    const afterRetry = await service.refresh();
    expect(observe).toHaveBeenCalledTimes(2);
    expect(afterRetry.entries[0]).toMatchObject({
      status: "available",
      limits: { requests: { remaining: 80 } },
    });
  });

  it("aborts an in-flight refresh when the service stops", async () => {
    let aborted = false;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: (_provider, signal) => {
        signal.addEventListener("abort", () => {
          aborted = true;
        });
        return new Promise(() => undefined);
      },
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
      refreshTimeoutMs: 60_000,
    });

    const refresh = service.refresh();
    service.stop();
    await Promise.race([
      refresh,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 100)),
    ]);

    expect(aborted).toBe(true);
  });

  it("runs scheduled refreshes through the same coalesced path", async () => {
    let scheduled: (() => void) | undefined;
    const clear = vi.fn();
    const timerHandle = setInterval(() => undefined, 60_000);
    const observe = vi.fn(async () => ({
      source: "provider-runtime" as const,
      limits: limits(firstId, 50),
    }));
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe,
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
      schedule: (callback) => {
        scheduled = callback;
        return timerHandle;
      },
      cancelSchedule: clear,
    });

    service.start();
    scheduled?.();
    await vi.waitFor(() => expect(observe).toHaveBeenCalledOnce());
    service.stop();

    expect(clear).toHaveBeenCalledWith(timerHandle);
    clearInterval(timerHandle);
  });

  it("names the runtime's own reason when no evidence exists instead of a pending report", async () => {
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId), instance(secondId)],
      observe: async () => undefined,
      unavailableReason: (provider) =>
        String(provider.id) === String(firstId) ? "runtime-does-not-report" : "endpoint-silent",
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
    });

    const snapshot = await service.refresh();

    expect(snapshot.entries).toEqual([
      expect.objectContaining({ status: "unavailable", reason: "runtime-does-not-report" }),
      expect.objectContaining({ status: "unavailable", reason: "endpoint-silent" }),
    ]);
  });

  it("shows header buckets a session reported and lets them go once they refill", async () => {
    const store = new ProviderRuntimeUsageLimitsStore();
    let now = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: async () => undefined,
      runtimeLimits: (instanceId, observedAt) => store.serviceLimits(instanceId, observedAt),
      unavailableReason: () => "endpoint-silent",
      now: () => now,
    });
    await service.refresh();
    expect(service.snapshot().entries[0]).toMatchObject({
      status: "unavailable",
      reason: "endpoint-silent",
    });

    store.record({
      instanceId: firstId,
      sessionId: "00000000-0000-4000-8000-000000000003" as never,
      sequence: 1,
      correlationId: "00000000-0000-4000-8000-000000000004" as never,
      occurredAt: "2026-08-23T12:01:00.000Z" as UtcTimestamp,
      kind: "rate-limit-bucket",
      bucket: "requests",
      limit: 500,
      remaining: 120,
      resetsAt: "2026-08-23T12:07:00.000Z" as UtcTimestamp,
    });

    expect(service.snapshot().entries[0]).toMatchObject({
      status: "available",
      source: "provider-runtime",
      limits: { requests: { status: "available", limit: 500, remaining: 120 } },
    });

    now = "2026-08-23T12:10:00.000Z" as UtcTimestamp;
    const refilled = service.snapshot();
    expect(refilled.entries[0]).toMatchObject({ status: "unavailable", reason: "endpoint-silent" });
    expect(JSON.stringify(refilled)).not.toContain("120");
  });

  it("shows that plan limits do not apply instead of empty windows", async () => {
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => ({
        source: "provider-runtime" as const,
        unavailableReason: "plan-limits-do-not-apply" as const,
      })),
      now: () => "2026-08-23T12:00:00.000Z" as UtcTimestamp,
    });

    const snapshot = await service.refresh();
    expect(snapshot.entries[0]).toMatchObject({
      status: "unavailable",
      reason: "plan-limits-do-not-apply",
    });
    expect(snapshot.entries[0]).not.toHaveProperty("limits");
  });
});

describe("ProviderUsageLimitsService across a restart", () => {
  const readAt = "2026-08-23T12:00:00.000Z" as UtcTimestamp;
  const laterToday = "2026-08-23T15:00:00.000Z" as UtcTimestamp;

  function windowLimits(id: ProviderInstanceId, resetsAt: string): ProviderServiceLimits {
    return decodeProviderServiceLimits({
      providerInstanceId: id,
      scope: "account",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
      concurrency: { status: "unavailable" },
      retry: { status: "inactive" },
      quota: "available",
      source: "runtime-reported",
      confidence: "high",
      updatedAt: readAt,
      rateLimitWindows: [
        { window: "five_hour", status: "allowed", utilization: 0.3, resetsAt, observedAt: readAt },
        {
          window: "seven_day",
          status: "allowed",
          utilization: 0.5,
          resetsAt: "2026-08-28T12:00:00.000Z",
          observedAt: readAt,
        },
      ],
    });
  }

  /** A host that read the limits once and wrote them down, as the wiring does. */
  async function readBeforeRestart(
    ids: ReadonlyArray<ProviderInstanceId>,
  ): Promise<ReadonlyArray<ProviderUsageLimitsEntry>> {
    let saved: ReadonlyArray<ProviderUsageLimitsEntry> = [];
    const before = new ProviderUsageLimitsService({
      listInstances: () => ids.map((id) => instance(id)),
      observe: vi.fn(async (provider: ProviderInstance) => ({
        source: "provider-runtime" as const,
        limits: windowLimits(provider.id, "2026-08-23T17:00:00.000Z"),
      })),
      persistEntries: (entries) => {
        saved = entries;
      },
      now: () => readAt,
    });
    await before.refresh({ onDemand: true });
    return saved;
  }

  function restarted(options: {
    readonly restored: ReadonlyArray<ProviderUsageLimitsEntry>;
    readonly instances: () => ReadonlyArray<ProviderInstance>;
    readonly now?: () => UtcTimestamp;
    readonly persistEntries?: (entries: ReadonlyArray<ProviderUsageLimitsEntry>) => void;
  }) {
    const observe = vi.fn(async () => undefined);
    const service = new ProviderUsageLimitsService({
      listInstances: options.instances,
      observe,
      restoredEntries: options.restored,
      ...(options.persistEntries === undefined ? {} : { persistEntries: options.persistEntries }),
      now: options.now ?? (() => laterToday),
    });
    return { service, observe };
  }

  it("lists the last reading of a provider after the host restarts, as read hours ago", async () => {
    const saved = await readBeforeRestart([firstId]);
    const { service, observe } = restarted({
      restored: saved,
      instances: () => [instance(firstId)],
    });

    expect(service.snapshot().entries).toEqual([
      expect.objectContaining({
        providerInstanceId: firstId,
        status: "available",
        observedAt: readAt,
      }),
    ]);

    // The launch-time and scheduled passes find nothing new and may not start
    // the provider to look, so the reading must survive them.
    const refreshed = await service.refresh();
    expect(observe).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      onDemand: false,
    });
    expect(refreshed.entries[0]).toMatchObject({ status: "available", observedAt: readAt });
  });

  it("does not list a stored reading of a provider that was removed or disabled", async () => {
    const saved = await readBeforeRestart([firstId, secondId]);
    const rewritten: Array<ReadonlyArray<ProviderUsageLimitsEntry>> = [];
    const { service } = restarted({
      restored: saved,
      instances: () => [instance(firstId, false)],
      persistEntries: (entries) => rewritten.push(entries),
    });

    expect(service.snapshot().entries).toEqual([]);
    const refreshed = await service.refresh();
    expect(refreshed.entries).toEqual([
      expect.objectContaining({
        providerInstanceId: firstId,
        status: "unavailable",
        reason: "not-configured",
      }),
    ]);
    // The saved readings of both are forgotten rather than waiting to return.
    expect(rewritten.at(-1)).toEqual([]);
  });

  it("drops the windows of a stored reading whose reset has passed", async () => {
    const saved = await readBeforeRestart([firstId]);
    const { service } = restarted({
      restored: saved,
      instances: () => [instance(firstId)],
      now: () => "2026-08-23T18:00:00.000Z" as UtcTimestamp,
    });

    const [entry] = service.snapshot().entries;
    expect(entry?.status).toBe("available");
    const windows = entry?.status === "available" ? entry.limits.rateLimitWindows : undefined;
    expect(windows?.map((window) => window.window)).toEqual(["seven_day"]);

    const weekGone = restarted({
      restored: saved,
      instances: () => [instance(firstId)],
      now: () => "2026-08-29T00:00:00.000Z" as UtcTimestamp,
    });
    expect(weekGone.service.snapshot().entries).toEqual([
      expect.objectContaining({ status: "unavailable" }),
    ]);
  });

  it("replaces a stored reading with the first fresh one and saves that", async () => {
    const saved = await readBeforeRestart([firstId]);
    const rewritten: Array<ReadonlyArray<ProviderUsageLimitsEntry>> = [];
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => ({
        source: "provider-runtime" as const,
        limits: limits(firstId, 40),
      })),
      restoredEntries: saved,
      persistEntries: (entries) => rewritten.push(entries),
      now: () => laterToday,
    });

    const refreshed = await service.refresh({ onDemand: true });

    expect(refreshed.entries[0]).toMatchObject({ status: "available", observedAt: laterToday });
    expect(rewritten.at(-1)).toEqual([
      expect.objectContaining({ providerInstanceId: firstId, observedAt: laterToday }),
    ]);
  });

  it("saves a runtime report as it arrives instead of at the next poll", async () => {
    const rewritten: Array<ReadonlyArray<ProviderUsageLimitsEntry>> = [];
    let reported: ProviderServiceLimits | undefined;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => undefined),
      runtimeLimits: () => reported,
      persistEntries: (entries) => rewritten.push(entries),
      now: () => laterToday,
    });
    expect(rewritten).toEqual([]);

    reported = windowLimits(firstId, "2026-08-23T17:00:00.000Z");
    service.noteRuntimeEvidence();

    expect(rewritten.at(-1)).toEqual([
      expect.objectContaining({ providerInstanceId: firstId, status: "available" }),
    ]);
  });

  it("replaces every figure of a restored reading when a mixed runtime report arrives", async () => {
    const stale: ProviderUsageLimitsEntry = {
      providerInstanceId: firstId,
      status: "available",
      source: "provider-runtime",
      observedAt: readAt,
      limits: decodeProviderServiceLimits({
        ...windowLimits(firstId, "2026-08-23T17:00:00.000Z"),
        requests: { status: "available", limit: 100, remaining: 90 },
        quota: "exhausted",
      }),
    };
    const live = decodeProviderServiceLimits({
      ...windowLimits(firstId, "2026-08-23T18:00:00.000Z"),
      requests: { status: "available", limit: 100, remaining: 10 },
      quota: "unknown",
      updatedAt: laterToday,
    });
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => undefined),
      restoredEntries: [stale],
      runtimeLimits: () => live,
      now: () => laterToday,
    });

    for (const snapshot of [service.snapshot(), await service.refresh()]) {
      const [entry] = snapshot.entries;
      expect(entry?.status === "available" ? entry.limits : undefined).toMatchObject({
        requests: { remaining: 10 },
        quota: "unknown",
      });
    }
  });

  it("keeps a stored reading whose only evidence is the quota state", async () => {
    const quotaOnly: ProviderUsageLimitsEntry = {
      providerInstanceId: firstId,
      status: "available",
      source: "provider-runtime",
      observedAt: readAt,
      limits: decodeProviderServiceLimits({
        providerInstanceId: firstId,
        scope: "account",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        retry: { status: "inactive" },
        quota: "exhausted",
        source: "runtime-reported",
        confidence: "high",
        updatedAt: readAt,
      }),
    };
    const rewritten: Array<ReadonlyArray<ProviderUsageLimitsEntry>> = [];
    const { service } = restarted({
      restored: [quotaOnly],
      instances: () => [instance(firstId)],
      persistEntries: (entries) => rewritten.push(entries),
    });

    expect(service.snapshot().entries).toEqual([
      expect.objectContaining({ status: "available", observedAt: readAt }),
    ]);
    // Whatever is rewritten still holds the reading.
    expect(rewritten.every((entries) => entries.length === 1)).toBe(true);
  });

  it("keeps the last good reading on disk while a refresh fails", async () => {
    const rewritten: Array<ReadonlyArray<ProviderUsageLimitsEntry>> = [];
    let fail = false;
    const service = new ProviderUsageLimitsService({
      listInstances: () => [instance(firstId)],
      observe: vi.fn(async () => {
        if (fail) throw new Error("offline");
        return { source: "provider-runtime" as const, limits: limits(firstId, 60) };
      }),
      persistEntries: (entries) => rewritten.push(entries),
      now: () => laterToday,
    });
    await service.refresh({ onDemand: true });
    fail = true;
    await service.refresh({ onDemand: true });

    expect(service.snapshot().entries[0]?.status).toBe("failed");
    expect(rewritten.at(-1)).toEqual([
      expect.objectContaining({ status: "available", observedAt: laterToday }),
    ]);
  });
});
