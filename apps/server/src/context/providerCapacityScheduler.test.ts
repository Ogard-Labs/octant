import { describe, expect, it } from "vitest";
import type {
  CapacityReservationId,
  ContextSubjectRef,
  ProviderInstanceId,
  ProviderModelId,
  ProviderServiceLimits,
  UtcTimestamp,
} from "@octant/contracts";
import {
  DEFAULT_CAPACITY_BACKOFF_MS,
  MAX_CAPACITY_BACKOFF_MS,
  ProviderCapacityScheduler,
  ProviderCapacitySchedulerRejected,
  type CapacityWorkRequest,
  type SchedulerCapacityPolicy,
} from "./providerCapacityScheduler";

const providerA = "00000000-0000-4000-8000-000000000005" as ProviderInstanceId;
const providerB = "00000000-0000-4000-8000-000000000006" as ProviderInstanceId;
const model = "model-a" as ProviderModelId;
const baseMs = Date.parse("2026-07-18T18:30:00.000Z");

function providerLimits(
  providerInstanceId: ProviderInstanceId,
  overrides: Partial<ProviderServiceLimits> = {},
): ProviderServiceLimits {
  return {
    providerInstanceId,
    scope: "provider-instance",
    requests: { status: "available", limit: 20, remaining: 20 },
    tokens: { status: "available", limit: 20_000, remaining: 20_000 },
    concurrency: { status: "available", limit: 2, remaining: 2 },
    retry: { status: "inactive" },
    quota: "available",
    source: "runtime-reported",
    confidence: "high",
    updatedAt: new Date(baseMs).toISOString() as ProviderServiceLimits["updatedAt"],
    ...overrides,
  };
}

function id(index: number): CapacityReservationId {
  return `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}` as CapacityReservationId;
}

function subject(index: number, kind: "thread" | "subagent" = "thread"): ContextSubjectRef {
  return {
    aggregateType: kind,
    aggregateId: `00000000-0000-4000-8000-${(index + 100).toString().padStart(12, "0")}`,
  } as ContextSubjectRef;
}

function work(index: number, overrides: Partial<CapacityWorkRequest> = {}): CapacityWorkRequest {
  return {
    reservationId: id(index),
    subject: subject(index),
    providerInstanceId: providerA,
    modelId: model,
    estimatedTokens: 500,
    requests: 1,
    origin: "thread",
    ...overrides,
  };
}

function checkedAdd(left: number, right: number): number {
  if (!Number.isSafeInteger(left) || left < 0 || !Number.isSafeInteger(right) || right < 0) {
    throw new Error("unsafe capacity arithmetic");
  }
  const result = left + right;
  if (!Number.isSafeInteger(result)) throw new Error("capacity overflow");
  return result;
}

function availableCapacity(
  bucket: ProviderServiceLimits["requests"],
  nowMs: number,
): { readonly remaining: number; readonly notBeforeMs?: number } | undefined {
  if (bucket.status === "unavailable") return undefined;
  if (bucket.resetsAt === undefined) return { remaining: bucket.remaining };
  const resetsAtMs = Date.parse(bucket.resetsAt);
  return nowMs >= resetsAtMs
    ? { remaining: bucket.limit }
    : { remaining: bucket.remaining, notBeforeMs: resetsAtMs };
}

const testCapacityPolicy: SchedulerCapacityPolicy = {
  evaluateAdmission(input) {
    const unavailable = [
      ...(input.limits.requests.status === "unavailable" ? (["requests"] as const) : []),
      ...(input.limits.tokens.status === "unavailable" ? (["tokens"] as const) : []),
      ...(input.limits.concurrency.status === "unavailable" ? (["concurrency"] as const) : []),
      ...(input.limits.quota === "unavailable" || input.limits.quota === "unknown"
        ? (["quota"] as const)
        : []),
    ];
    const enforcement: "fine-grained" | "observable-turn-only" =
      input.enforcement.kind === "opaque-cli" ? "observable-turn-only" : "fine-grained";
    const waiting = (
      reason:
        | "request-capacity"
        | "token-capacity"
        | "provider-concurrency"
        | "observable-concurrency"
        | "retry-after"
        | "quota-exhausted",
      notBeforeMs?: number,
    ) => ({
      status: "waiting" as const,
      reason,
      ...(notBeforeMs === undefined ? {} : { notBeforeMs }),
      unavailable,
      enforcement,
    });

    if (input.limits.quota === "exhausted") return waiting("quota-exhausted");
    if (input.limits.retry.status === "active") {
      const retryAt =
        Date.parse(input.limits.retry.until) +
        Math.floor(input.retryJitterUnit * input.maxRetryJitterMs);
      if (input.nowMs < retryAt) return waiting("retry-after", retryAt);
    }

    const requests = checkedAdd(input.allocated.requests, input.demand.requests);
    const tokens = checkedAdd(input.allocated.tokens, input.demand.estimatedTokens);
    const concurrency = checkedAdd(input.allocated.concurrency, 1);
    if (concurrency > input.enforcement.maxObservableConcurrency) {
      return waiting("observable-concurrency");
    }
    const requestCapacity = availableCapacity(input.limits.requests, input.nowMs);
    if (requestCapacity !== undefined && requests > requestCapacity.remaining) {
      return waiting("request-capacity", requestCapacity.notBeforeMs);
    }
    const tokenCapacity = availableCapacity(input.limits.tokens, input.nowMs);
    if (tokenCapacity !== undefined && tokens > tokenCapacity.remaining) {
      return waiting("token-capacity", tokenCapacity.notBeforeMs);
    }
    const concurrencyCapacity = availableCapacity(input.limits.concurrency, input.nowMs);
    if (concurrencyCapacity !== undefined && concurrency > concurrencyCapacity.remaining) {
      return waiting("provider-concurrency", concurrencyCapacity.notBeforeMs);
    }
    return { status: "admitted", unavailable, enforcement };
  },
  reconcileReservedTokens(currentlyAllocatedTokens, reservedTokens, actualTokens) {
    if (reservedTokens > currentlyAllocatedTokens) throw new Error("invalid token reservation");
    return checkedAdd(currentlyAllocatedTokens - reservedTokens, actualTokens);
  },
};

function fixture(
  options: { jitter?: number; ambiguousTtlMs?: number; nextReadingDueMs?: number } = {},
) {
  let nowMs = baseMs;
  let randomCalls = 0;
  const scheduler = new ProviderCapacityScheduler({
    now: () => nowMs,
    random: () => {
      randomCalls++;
      return options.jitter ?? 0;
    },
    maxRetryJitterMs: 400,
    ambiguousReservationTtlMs: options.ambiguousTtlMs ?? 5_000,
    ...(options.nextReadingDueMs === undefined
      ? {}
      : { nextReadingDueMs: options.nextReadingDueMs }),
    capacityPolicy: testCapacityPolicy,
  });
  return {
    scheduler,
    advance(ms: number) {
      nowMs += ms;
    },
    setNow(value: number) {
      nowMs = value;
    },
    get randomCalls() {
      return randomCalls;
    },
  };
}

describe("ProviderCapacityScheduler", () => {
  it("shares one fair provider queue across two threads and subagent-shaped work", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });

    expect(scheduler.submit(work(1)).status).toBe("dispatched");
    expect(scheduler.submit(work(2)).status).toBe("dispatched");
    expect(
      scheduler.submit(work(3, { subject: subject(3, "subagent"), origin: "subagent" })).status,
    ).toBe("queued");
    expect(scheduler.submit(work(4)).status).toBe("queued");

    const terminal = scheduler.recordTerminal({
      reservationId: id(1),
      outcome: "completed",
      actualTokens: 450,
    });
    expect(terminal.reservation.state).toBe("reconciled");
    expect(scheduler.snapshot(providerA).allocated.tokens).toBe(450 + 500 + 500);
    expect(terminal.dispatched.map((entry) => entry.id)).toEqual([id(3)]);
    expect(scheduler.snapshot(providerA).queue.map((entry) => entry.reservationId)).toEqual([
      id(4),
    ]);
    expect(
      scheduler
        .recordTerminal({
          reservationId: id(2),
          outcome: "completed",
          actualTokens: 400,
        })
        .dispatched.map((entry) => entry.id),
    ).toEqual([id(4)]);
  });

  it("keeps configured provider instances independent", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });
    scheduler.updateProviderFacts({
      limits: providerLimits(providerB, {
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });

    expect(scheduler.submit(work(10)).status).toBe("dispatched");
    expect(scheduler.submit(work(11, { providerInstanceId: providerB })).status).toBe("dispatched");
    expect(scheduler.snapshot(providerA).allocated.concurrency).toBe(1);
    expect(scheduler.snapshot(providerB).allocated.concurrency).toBe(1);
  });

  it("does not let stale or duplicate fact snapshots erase locally accounted usage", () => {
    const { scheduler } = fixture();
    const initial = providerLimits(providerA);
    scheduler.updateProviderFacts({
      limits: initial,
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    scheduler.submit(work(15));
    scheduler.recordTerminal({
      reservationId: id(15),
      outcome: "completed",
      actualTokens: 450,
    });
    expect(scheduler.snapshot(providerA).allocated).toMatchObject({ requests: 1, tokens: 450 });

    scheduler.updateProviderFacts({
      limits: initial,
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    expect(scheduler.snapshot(providerA).allocated).toMatchObject({ requests: 1, tokens: 450 });
    expect(() =>
      scheduler.updateProviderFacts({
        limits: {
          ...initial,
          updatedAt: new Date(baseMs - 1).toISOString() as ProviderServiceLimits["updatedAt"],
        },
        enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
      }),
    ).toThrow(ProviderCapacitySchedulerRejected);
    expect(scheduler.snapshot(providerA).allocated).toMatchObject({ requests: 1, tokens: 450 });

    scheduler.updateProviderFacts({
      limits: {
        ...initial,
        updatedAt: new Date(baseMs + 1).toISOString() as ProviderServiceLimits["updatedAt"],
      },
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    expect(scheduler.snapshot(providerA).allocated).toEqual({
      requests: 0,
      tokens: 0,
      concurrency: 0,
    });
  });

  it("labels opaque CLI enforcement honestly and never treats unavailable buckets as unlimited", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        quota: "unavailable",
        confidence: "unknown",
      }),
      enforcement: { kind: "opaque-cli", maxObservableConcurrency: 1 },
    });

    expect(scheduler.submit(work(20))).toMatchObject({
      status: "dispatched",
      enforcement: "observable-turn-only",
      unavailable: ["requests", "tokens", "concurrency", "quota"],
    });
    expect(scheduler.submit(work(21))).toMatchObject({
      status: "queued",
      reason: "observable-concurrency",
    });
  });

  it("samples bounded retry jitter once and requires an external drain instead of looping", () => {
    const state = fixture({ jitter: 0.5 });
    const retryUntil = new Date(baseMs + 2_000).toISOString() as ProviderServiceLimits["updatedAt"];
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, { retry: { status: "active", until: retryUntil } }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    expect(state.randomCalls).toBe(1);
    expect(state.scheduler.submit(work(30))).toMatchObject({
      status: "queued",
      reason: "retry-after",
      notBeforeMs: baseMs + 2_200,
    });
    expect(state.scheduler.drain(providerA).dispatched).toEqual([]);
    expect(state.scheduler.drain(providerA).dispatched).toEqual([]);
    expect(state.randomCalls).toBe(1);

    state.advance(2_201);
    expect(state.scheduler.drain(providerA).dispatched.map((entry) => entry.id)).toEqual([id(30)]);
    expect(state.randomCalls).toBe(1);
  });

  it("waits for a known request reset and dispatches only after an external drain", () => {
    const state = fixture();
    const resetsAt = new Date(baseMs + 1_000).toISOString() as ProviderServiceLimits["updatedAt"];
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        requests: { status: "available", limit: 2, remaining: 0, resetsAt },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    expect(state.scheduler.submit(work(35))).toMatchObject({
      status: "queued",
      reason: "request-capacity",
      notBeforeMs: baseMs + 1_000,
    });
    state.advance(999);
    expect(state.scheduler.drain(providerA).dispatched).toEqual([]);
    state.advance(1);
    expect(state.scheduler.drain(providerA).dispatched.map((entry) => entry.id)).toEqual([id(35)]);
  });

  it("rolls finalized request and token usage into the next known reset window", () => {
    const state = fixture();
    const resetsAt = new Date(baseMs + 1_000).toISOString() as ProviderServiceLimits["updatedAt"];
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        requests: { status: "available", limit: 1, remaining: 1, resetsAt },
        tokens: { status: "available", limit: 500, remaining: 500, resetsAt },
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });
    expect(state.scheduler.submit(work(36)).status).toBe("dispatched");
    state.scheduler.recordTerminal({
      reservationId: id(36),
      outcome: "completed",
      actualTokens: 500,
    });
    expect(state.scheduler.submit(work(37)).status).toBe("queued");
    state.advance(1_000);
    expect(state.scheduler.drain(providerA).dispatched.map((entry) => entry.id)).toEqual([id(37)]);
  });

  it.each(["completed", "cancelled", "interrupted", "timeout", "process-death"] as const)(
    "frees the slot of %s work with unreported usage at once and holds only its usage ambiguously",
    (outcome) => {
      const { scheduler } = fixture();
      scheduler.updateProviderFacts({
        limits: providerLimits(providerA, {
          concurrency: { status: "available", limit: 1, remaining: 1 },
        }),
        enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
      });
      scheduler.submit(work(40));
      expect(scheduler.submit(work(41)).status).toBe("queued");

      const terminal = scheduler.recordTerminal({ reservationId: id(40), outcome });
      expect(terminal.reservation.state).toBe("ambiguous");
      expect(terminal.dispatched.map((entry) => entry.id)).toEqual([id(41)]);
      expect(scheduler.snapshot(providerA).allocated).toMatchObject({
        concurrency: 1,
        tokens: 1_000,
      });

      const reconciled = scheduler.reconcile(id(40), 320);
      expect(reconciled.reservation.state).toBe("reconciled");
      expect(scheduler.snapshot(providerA).allocated).toMatchObject({
        concurrency: 1,
        tokens: 820,
      });
    },
  );

  it("keeps admitting work after any number of turns that ended without reported usage", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {}),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    for (let index = 0; index < 5; index++) {
      expect(scheduler.submit(work(80 + index)).status).toBe("dispatched");
      scheduler.markRunning(id(80 + index));
      scheduler.recordTerminal({ reservationId: id(80 + index), outcome: "interrupted" });
    }
    expect(scheduler.snapshot(providerA).allocated.concurrency).toBe(0);
  });

  it("tells a listener each time work that held a slot ends, and stops once it unsubscribes", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {}),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    let freed = 0;
    const providers: Array<string> = [];
    const unsubscribe = scheduler.onCapacityFreed((providerInstanceId) => {
      freed++;
      providers.push(providerInstanceId);
    });
    expect(scheduler.submit(work(90)).status).toBe("dispatched");
    expect(freed).toBe(0);
    scheduler.markRunning(id(90));
    scheduler.recordTerminal({ reservationId: id(90), outcome: "completed", actualTokens: 10 });
    expect(freed).toBe(1);
    expect(scheduler.submit(work(91)).status).toBe("dispatched");
    scheduler.releaseUnstarted(id(91));
    expect(freed).toBe(2);

    expect(providers).toEqual([providerA, providerA]);
    unsubscribe();
    expect(scheduler.submit(work(92)).status).toBe("dispatched");
    scheduler.recordTerminal({ reservationId: id(92), outcome: "interrupted" });
    expect(freed).toBe(2);
  });

  it("backs a provider off for its own wait after a capacity signal and admits work again once it passes", () => {
    const state = fixture();
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {}),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    state.scheduler.recordCapacitySignal({ providerInstanceId: providerA, retryAfterMs: 2_000 });
    expect(state.scheduler.submit(work(90))).toMatchObject({
      status: "queued",
      reason: "retry-after",
      notBeforeMs: baseMs + 2_000,
    });
    state.scheduler.recordTerminal({ reservationId: id(90), outcome: "cancelled" });

    // Facts observed during the wait do not erase it.
    state.advance(1_000);
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        updatedAt: new Date(baseMs + 1_000).toISOString() as ProviderServiceLimits["updatedAt"],
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    expect(state.scheduler.submit(work(91)).status).toBe("queued");
    state.scheduler.recordTerminal({ reservationId: id(91), outcome: "cancelled" });

    state.advance(1_000);
    expect(state.scheduler.submit(work(92)).status).toBe("dispatched");
  });

  it("bounds a capacity backoff whatever wait the provider names", () => {
    const state = fixture();
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {}),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    state.scheduler.recordCapacitySignal({ providerInstanceId: providerA });
    expect(state.scheduler.submit(work(93))).toMatchObject({
      reason: "retry-after",
      notBeforeMs: baseMs + DEFAULT_CAPACITY_BACKOFF_MS,
    });
    state.scheduler.recordTerminal({ reservationId: id(93), outcome: "cancelled" });

    state.scheduler.recordCapacitySignal({
      providerInstanceId: providerA,
      retryAfterMs: 24 * 60 * 60 * 1_000,
    });
    expect(state.scheduler.submit(work(94))).toMatchObject({
      reason: "retry-after",
      notBeforeMs: baseMs + MAX_CAPACITY_BACKOFF_MS,
    });
    state.scheduler.recordTerminal({ reservationId: id(94), outcome: "cancelled" });

    state.advance(MAX_CAPACITY_BACKOFF_MS);
    expect(state.scheduler.submit(work(95)).status).toBe("dispatched");
  });

  it("conservatively expires ambiguous restart work without assuming zero usage", () => {
    const state = fixture({ ambiguousTtlMs: 1_000 });
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
      }),
      enforcement: { kind: "opaque-cli", maxObservableConcurrency: 1 },
    });
    state.scheduler.restore([
      {
        id: id(50),
        subject: subject(50),
        providerInstanceId: providerA,
        modelId: model,
        state: "running",
        estimatedTokens: 700,
        requests: 1,
        createdAt: new Date(baseMs).toISOString() as ProviderServiceLimits["updatedAt"],
        updatedAt: new Date(baseMs).toISOString() as ProviderServiceLimits["updatedAt"],
      },
    ]);
    expect(state.scheduler.getReservation(id(50))?.state).toBe("ambiguous");
    expect(state.scheduler.submit(work(51)).status).toBe("queued");

    state.advance(999);
    expect(state.scheduler.expireAmbiguous().dispatched).toEqual([]);
    state.advance(2);
    const expired = state.scheduler.expireAmbiguous();
    expect(expired.released.map((entry) => entry.id)).toEqual([id(50)]);
    expect(expired.dispatched.map((entry) => entry.id)).toEqual([id(51)]);
    expect(state.scheduler.snapshot(providerA).allocated).toEqual({
      requests: 2,
      tokens: 1_200,
      concurrency: 1,
    });
  });

  it("reconciles expired ambiguous usage into its old bucket generation after reset", () => {
    const state = fixture({ ambiguousTtlMs: 1_000 });
    const resetsAt = new Date(baseMs + 500).toISOString() as ProviderServiceLimits["updatedAt"];
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        requests: { status: "available", limit: 1, remaining: 1, resetsAt },
        tokens: { status: "available", limit: 500, remaining: 500, resetsAt },
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });
    state.scheduler.submit(work(52));
    state.scheduler.recordTerminal({ reservationId: id(52), outcome: "timeout" });
    state.advance(1_001);
    expect(state.scheduler.expireAmbiguous().released.map((entry) => entry.id)).toEqual([id(52)]);
    expect(state.scheduler.snapshot(providerA).allocated).toEqual({
      requests: 0,
      tokens: 0,
      concurrency: 0,
    });

    const reconciled = state.scheduler.reconcile(id(52), 320);
    expect(reconciled.reservation).toMatchObject({ state: "reconciled", actualTokens: 320 });
    expect(state.scheduler.reconcile(id(52), 320).reservation).toEqual(reconciled.reservation);
    expect(state.scheduler.snapshot(providerA).allocated).toEqual({
      requests: 0,
      tokens: 0,
      concurrency: 0,
    });
  });

  it("marks running work ambiguous on shutdown and leaves never-dispatched queue work requested", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });
    scheduler.submit(work(60));
    scheduler.markRunning(id(60));
    scheduler.submit(work(61));

    const result = scheduler.shutdown();
    expect(result.map((entry) => [entry.id, entry.state])).toEqual([[id(60), "ambiguous"]]);
    expect(scheduler.getReservation(id(61))?.state).toBe("requested");
  });

  it("makes duplicate terminal signals idempotent but rejects conflicts and unknown ids", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    scheduler.submit(work(70));
    const signal = { reservationId: id(70), outcome: "completed" as const, actualTokens: 480 };
    const first = scheduler.recordTerminal(signal);
    const duplicate = scheduler.recordTerminal(signal);
    expect(duplicate.reservation).toEqual(first.reservation);
    expect(duplicate.dispatched).toEqual([]);
    expect(() => scheduler.recordTerminal({ ...signal, actualTokens: 481 })).toThrow(
      ProviderCapacitySchedulerRejected,
    );
    expect(() => scheduler.recordTerminal({ reservationId: id(999), outcome: "timeout" })).toThrow(
      ProviderCapacitySchedulerRejected,
    );
    scheduler.submit(work(71));
    expect(() =>
      scheduler.recordTerminal({
        reservationId: id(71),
        outcome: "runtime-mystery",
      } as unknown as Parameters<typeof scheduler.recordTerminal>[0]),
    ).toThrow(ProviderCapacitySchedulerRejected);
    expect(scheduler.getReservation(id(71))?.state).toBe("reserved");
  });

  it("leaves terminal and reconciliation state unchanged when a late clock failure occurs", () => {
    const state = fixture();
    state.scheduler.updateProviderFacts({
      limits: providerLimits(providerA),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    state.scheduler.submit(work(72));
    const beforeTerminal = state.scheduler.getReservation(id(72));
    const beforeTerminalSnapshot = state.scheduler.snapshot(providerA);
    state.setNow(-1);
    expect(() =>
      state.scheduler.recordTerminal({
        reservationId: id(72),
        outcome: "completed",
        actualTokens: 450,
      }),
    ).toThrow(ProviderCapacitySchedulerRejected);
    state.setNow(baseMs);
    expect(state.scheduler.getReservation(id(72))).toEqual(beforeTerminal);
    expect(state.scheduler.snapshot(providerA)).toEqual(beforeTerminalSnapshot);

    state.setNow(baseMs);
    state.scheduler.recordTerminal({ reservationId: id(72), outcome: "timeout" });
    const beforeReconcile = state.scheduler.getReservation(id(72));
    const beforeReconcileSnapshot = state.scheduler.snapshot(providerA);
    state.setNow(-1);
    expect(() => state.scheduler.reconcile(id(72), 450)).toThrow(ProviderCapacitySchedulerRejected);
    state.setNow(baseMs);
    expect(state.scheduler.getReservation(id(72))).toEqual(beforeReconcile);
    expect(state.scheduler.snapshot(providerA)).toEqual(beforeReconcileSnapshot);
  });

  it("returns all reserved capacity before execution and refuses to release running work as unstarted", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    const before = scheduler.snapshot(providerA);
    expect(scheduler.submit(work(75)).status).toBe("dispatched");
    expect(scheduler.releaseUnstarted(id(75)).reservation.state).toBe("released");
    expect(scheduler.snapshot(providerA)).toEqual(before);
    expect(scheduler.releaseUnstarted(id(75)).dispatched).toEqual([]);
    scheduler.submit(work(76));
    scheduler.markRunning(id(76));
    const running = scheduler.snapshot(providerA);
    expect(() => scheduler.releaseUnstarted(id(76))).toThrow(ProviderCapacitySchedulerRejected);
    expect(scheduler.snapshot(providerA)).toEqual(running);
  });

  it("releases never-dispatched cancellation without consuming capacity", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });
    scheduler.submit(work(75));
    scheduler.submit(work(76));
    const before = scheduler.snapshot(providerA).allocated;

    expect(
      scheduler.recordTerminal({ reservationId: id(76), outcome: "cancelled" }).reservation.state,
    ).toBe("released");
    expect(scheduler.snapshot(providerA).allocated).toEqual(before);
    expect(scheduler.snapshot(providerA).queue).toEqual([]);
  });

  it("rejects reconciliation after never-dispatched work is cancelled and released", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        concurrency: { status: "available", limit: 1, remaining: 1 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
    });
    scheduler.submit(work(78));
    expect(scheduler.submit(work(79)).status).toBe("queued");
    scheduler.recordTerminal({ reservationId: id(79), outcome: "cancelled" });
    const released = scheduler.getReservation(id(79));
    const snapshot = scheduler.snapshot(providerA);

    expect(() => scheduler.reconcile(id(79), 0)).toThrow(ProviderCapacitySchedulerRejected);
    expect(scheduler.getReservation(id(79))).toEqual(released);
    expect(scheduler.snapshot(providerA)).toEqual(snapshot);
  });

  it("fails closed before creating a reservation when provider facts are absent", () => {
    const { scheduler } = fixture();
    expect(() =>
      scheduler.updateProviderFacts({
        limits: providerLimits(providerA),
        enforcement: {
          kind: "runtime-mystery",
          maxObservableConcurrency: 1,
        } as unknown as Parameters<typeof scheduler.updateProviderFacts>[0]["enforcement"],
      }),
    ).toThrow(ProviderCapacitySchedulerRejected);
    expect(() => scheduler.submit(work(77))).toThrow(ProviderCapacitySchedulerRejected);
    expect(scheduler.getReservation(id(77))).toBeUndefined();
  });

  it("rejects duplicate reservation ids and demands that can never fit known hard limits", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA, {
        requests: { status: "available", limit: 2, remaining: 2 },
        tokens: { status: "available", limit: 1_000, remaining: 1_000 },
      }),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    scheduler.submit(work(80));
    expect(() => scheduler.submit(work(80))).toThrow(ProviderCapacitySchedulerRejected);
    expect(() => scheduler.submit(work(81, { estimatedTokens: 1_001 }))).toThrow(
      ProviderCapacitySchedulerRejected,
    );
    expect(() => scheduler.submit(work(82, { requests: 3 }))).toThrow(
      ProviderCapacitySchedulerRejected,
    );
  });

  it("rejects an invalid restore batch atomically", () => {
    const { scheduler } = fixture();
    scheduler.updateProviderFacts({
      limits: providerLimits(providerA),
      enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
    });
    const restored = {
      id: id(90),
      subject: subject(90),
      providerInstanceId: providerA,
      modelId: model,
      state: "running" as const,
      estimatedTokens: 700,
      requests: 1,
      createdAt: new Date(baseMs).toISOString() as ProviderServiceLimits["updatedAt"],
      updatedAt: new Date(baseMs).toISOString() as ProviderServiceLimits["updatedAt"],
    };

    expect(() => scheduler.restore([restored, restored])).toThrow(
      ProviderCapacitySchedulerRejected,
    );
    expect(scheduler.getReservation(id(90))).toBeUndefined();
    expect(scheduler.snapshot(providerA).allocated).toEqual({
      requests: 0,
      tokens: 0,
      concurrency: 0,
    });
  });

  describe("how long a capacity record lives", () => {
    const oneSlot = (updatedAtMs: number) =>
      providerLimits(providerA, {
        concurrency: { status: "available", limit: 1, remaining: 1 },
        updatedAt: new Date(updatedAtMs).toISOString() as ProviderServiceLimits["updatedAt"],
      });
    const enforcement = { kind: "observable-api", maxObservableConcurrency: 1 } as const;

    it("keeps no record of a request withdrawn and offered again 2,000 times, about eight hours of waiting", () => {
      const state = fixture();
      state.scheduler.updateProviderFacts({ limits: oneSlot(baseMs), enforcement });
      expect(state.scheduler.submit(work(1)).status).toBe("dispatched");
      state.scheduler.markRunning(id(1));

      // A routine run that finds its provider full withdraws its request and
      // offers a fresh one on every pass; at four a minute this is about eight
      // hours of waiting.
      const offered: Array<CapacityReservationId> = [];
      for (let index = 0; index < 2_000; index++) {
        state.advance(15_000);
        const request = work(1_000 + index);
        expect(state.scheduler.submit(request).status).toBe("queued");
        state.scheduler.recordTerminal({
          reservationId: request.reservationId,
          outcome: "cancelled",
        });
        offered.push(request.reservationId);
      }
      const kept = offered.filter((entry) => state.scheduler.getReservation(entry) !== undefined);
      expect(kept.length).toBeLessThanOrEqual(1);
      expect(state.scheduler.getReservation(id(1))?.state).toBe("running");

      // Ended work still counts toward the allowance until newer provider facts
      // arrive, and is forgotten once they do.
      state.scheduler.recordTerminal({
        reservationId: id(1),
        outcome: "completed",
        actualTokens: 400,
      });
      expect(state.scheduler.submit(work(4_999)).status).toBe("dispatched");
      state.scheduler.releaseUnstarted(id(4_999));
      expect(state.scheduler.getReservation(id(1))?.state).toBe("reconciled");
      expect(state.scheduler.snapshot(providerA).allocated).toEqual({
        requests: 1,
        tokens: 400,
        concurrency: 0,
      });
      state.advance(1_000);
      state.scheduler.updateProviderFacts({ limits: oneSlot(baseMs + 1), enforcement });
      expect(state.scheduler.submit(work(5_000)).status).toBe("dispatched");
      expect(state.scheduler.getReservation(id(1))).toBeUndefined();

      // Work returned before it started is forgotten too.
      state.scheduler.releaseUnstarted(id(5_000));
      expect(state.scheduler.submit(work(5_001)).status).toBe("dispatched");
      expect(state.scheduler.getReservation(id(5_000))).toBeUndefined();
      expect(state.scheduler.snapshot(providerA).allocated).toEqual({
        requests: 1,
        tokens: 500,
        concurrency: 1,
      });
    });

    it("refuses an end signal for work it has forgotten as unknown", () => {
      const state = fixture();
      state.scheduler.updateProviderFacts({ limits: oneSlot(baseMs), enforcement });
      expect(state.scheduler.submit(work(1)).status).toBe("dispatched");
      expect(state.scheduler.submit(work(2)).status).toBe("queued");
      const withdrawn = { reservationId: id(2), outcome: "cancelled" as const };
      state.scheduler.recordTerminal(withdrawn);
      // Until the next request arrives, the same signal gets the same answer.
      expect(state.scheduler.recordTerminal(withdrawn).reservation.state).toBe("released");
      state.scheduler.releaseUnstarted(id(1));
      expect(state.scheduler.submit(work(3)).status).toBe("dispatched");

      for (const repeat of [
        () => state.scheduler.recordTerminal(withdrawn),
        () => state.scheduler.releaseUnstarted(id(1)),
        () => state.scheduler.reconcile(id(1), 0),
      ]) {
        expect(repeat).toThrow(/^Unknown capacity reservation/);
      }
    });

    it("treats a forgotten request offered again under its old id exactly as a new request", () => {
      const forgetting = fixture();
      const fresh = fixture();
      for (const state of [forgetting, fresh]) {
        state.scheduler.updateProviderFacts({ limits: oneSlot(baseMs), enforcement });
        expect(state.scheduler.submit(work(1)).status).toBe("dispatched");
        state.scheduler.markRunning(id(1));
      }
      expect(forgetting.scheduler.submit(work(2)).status).toBe("queued");
      forgetting.scheduler.recordTerminal({ reservationId: id(2), outcome: "cancelled" });
      expect(forgetting.scheduler.submit(work(3)).status).toBe("queued");
      forgetting.scheduler.recordTerminal({ reservationId: id(3), outcome: "cancelled" });

      expect(forgetting.scheduler.submit(work(2))).toEqual(fresh.scheduler.submit(work(2)));
      expect(forgetting.scheduler.snapshot(providerA).allocated).toEqual(
        fresh.scheduler.snapshot(providerA).allocated,
      );
      const freed = { reservationId: id(1), outcome: "completed" as const, actualTokens: 400 };
      const granted = forgetting.scheduler.recordTerminal(freed).dispatched;
      expect(granted.map((entry) => entry.id)).toEqual([id(2)]);
      expect(granted).toEqual(fresh.scheduler.recordTerminal(freed).dispatched);
    });
  });

  describe("facts whose reset has passed", () => {
    const at = (ms: number) => new Date(ms).toISOString() as ProviderServiceLimits["updatedAt"];
    const enforcement = { kind: "observable-api", maxObservableConcurrency: 1 } as const;
    const oneAtATime = { status: "available", limit: 1, remaining: 1 } as const;
    // What a routine run does with an admission: it starts, reaches the
    // provider, and ends without a usage report.
    const launch = (state: ReturnType<typeof fixture>, index: number) => {
      const submission = state.scheduler.submit(work(index));
      if (submission.status !== "dispatched") return submission;
      state.scheduler.markRunning(id(index));
      state.scheduler.recordTerminal({ reservationId: id(index), outcome: "completed" });
      return submission;
    };

    it("admits every launch after a request window resets, though no newer facts arrive", () => {
      const state = fixture();
      const resetsAt = at(baseMs + 60_000);
      state.scheduler.updateProviderFacts({
        limits: providerLimits(providerA, {
          requests: { status: "available", limit: 3, remaining: 3, resetsAt },
          tokens: { status: "available", limit: 20_000, remaining: 20_000, resetsAt },
          concurrency: oneAtATime,
        }),
        enforcement,
      });
      for (const index of [1, 2, 3]) expect(launch(state, index).status).toBe("dispatched");
      // Before the reset the window still holds, with its retry time.
      expect(launch(state, 4)).toMatchObject({
        status: "queued",
        reason: "request-capacity",
        notBeforeMs: baseMs + 60_000,
      });
      state.scheduler.recordTerminal({ reservationId: id(4), outcome: "cancelled" });

      state.advance(60_000);
      for (let index = 10; index < 10 + 3 + 5; index++) {
        expect(launch(state, index).status).toBe("dispatched");
      }
      expect(state.scheduler.snapshot(providerA).allocated).toEqual({
        requests: 0,
        tokens: 0,
        concurrency: 0,
      });
    });

    it("keeps no record of ended work once its window has reset, over a long run on the same facts", () => {
      const state = fixture();
      const resetsAt = at(baseMs + 60_000);
      state.scheduler.updateProviderFacts({
        limits: providerLimits(providerA, {
          requests: { status: "available", limit: 3, remaining: 3, resetsAt },
          tokens: { status: "available", limit: 20_000, remaining: 20_000, resetsAt },
          concurrency: oneAtATime,
        }),
        enforcement,
      });
      state.advance(60_000);
      const launched: Array<CapacityReservationId> = [];
      for (let index = 0; index < 2_000; index++) {
        state.advance(15_000);
        expect(launch(state, 1_000 + index).status).toBe("dispatched");
        launched.push(id(1_000 + index));
      }
      const kept = launched.filter((entry) => state.scheduler.getReservation(entry) !== undefined);
      expect(kept.length).toBeLessThanOrEqual(1);
    });

    it("keeps no record of ended work on a provider that reports no buckets", () => {
      const state = fixture();
      state.scheduler.updateProviderFacts({
        limits: providerLimits(providerA, {
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
        }),
        enforcement,
      });
      const launched: Array<CapacityReservationId> = [];
      for (let index = 0; index < 500; index++) {
        state.advance(15_000);
        expect(launch(state, 1_000 + index).status).toBe("dispatched");
        launched.push(id(1_000 + index));
      }
      const kept = launched.filter((entry) => state.scheduler.getReservation(entry) !== undefined);
      expect(kept.length).toBeLessThanOrEqual(1);
    });

    it("lifts an exhausted quota once every exhausted window has reset", () => {
      const state = fixture();
      state.scheduler.updateProviderFacts({
        limits: providerLimits(providerA, {
          concurrency: oneAtATime,
          quota: "exhausted",
          rateLimitWindows: [
            {
              window: "five-hour",
              status: "exhausted",
              resetsAt: at(baseMs + 60_000),
              observedAt: at(baseMs),
            },
            { window: "weekly", status: "allowed", observedAt: at(baseMs) },
          ],
        }),
        enforcement,
      });
      expect(launch(state, 1)).toMatchObject({ status: "queued", reason: "quota-exhausted" });
      state.scheduler.recordTerminal({ reservationId: id(1), outcome: "cancelled" });
      state.advance(60_000);
      expect(launch(state, 2).status).toBe("dispatched");
    });

    it("holds on an exhausted quota with no reset time only until a newer reading lifts it", () => {
      const state = fixture();
      const exhausted = providerLimits(providerA, {
        concurrency: oneAtATime,
        quota: "exhausted",
        rateLimitWindows: [{ window: "credits", status: "exhausted", observedAt: at(baseMs) }],
      });
      state.scheduler.updateProviderFacts({ limits: exhausted, enforcement });
      state.advance(24 * 60 * 60_000);
      expect(launch(state, 1)).toMatchObject({ status: "queued", reason: "quota-exhausted" });
      state.scheduler.recordTerminal({ reservationId: id(1), outcome: "cancelled" });

      // A reading the host made on its own schedule, with no enforcement of its own.
      expect(
        state.scheduler.observeProviderFacts({
          limits: {
            ...exhausted,
            quota: "available",
            rateLimitWindows: [],
            updatedAt: at(baseMs + 1),
          },
        }),
      ).toBe(true);
      expect(launch(state, 2).status).toBe("dispatched");
    });

    it("holds launches past a request bucket with no reset time only until a newer reading arrives", () => {
      const state = fixture();
      const noReset = providerLimits(providerA, {
        requests: { status: "available", limit: 3, remaining: 3 },
        concurrency: oneAtATime,
      });
      state.scheduler.updateProviderFacts({ limits: noReset, enforcement });
      for (const index of [1, 2, 3]) expect(launch(state, index).status).toBe("dispatched");
      expect(launch(state, 4)).toMatchObject({ status: "queued", reason: "request-capacity" });
      state.scheduler.recordTerminal({ reservationId: id(4), outcome: "cancelled" });

      state.advance(5 * 60_000);
      expect(
        state.scheduler.observeProviderFacts({ limits: { ...noReset, updatedAt: at(baseMs + 1) } }),
      ).toBe(true);
      expect(launch(state, 5).status).toBe("dispatched");
      for (const index of [1, 2, 3])
        expect(state.scheduler.getReservation(id(index))).toBeUndefined();
    });

    it("lifts a lapsed hold though a folderless turn brings a reading stamped with the same time", () => {
      const state = fixture();
      const exhausted = providerLimits(providerA, {
        concurrency: oneAtATime,
        quota: "exhausted",
        rateLimitWindows: [
          {
            window: "five-hour",
            status: "exhausted",
            resetsAt: at(baseMs + 60_000),
            observedAt: at(baseMs),
          },
        ],
      });
      state.scheduler.updateProviderFacts({ limits: exhausted, enforcement });
      // A provider that reads nothing before a folderless turn answers with facts
      // that observed nothing, stamped with its probe's time, which can match.
      const unobserved = providerLimits(providerA, {
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
        concurrency: { status: "unavailable" },
        quota: "unavailable",
      });
      expect(state.scheduler.observeProviderFacts({ limits: unobserved, enforcement })).toBe(false);
      expect(launch(state, 1)).toMatchObject({ status: "queued", reason: "quota-exhausted" });
      state.scheduler.recordTerminal({ reservationId: id(1), outcome: "cancelled" });

      state.advance(60_000);
      expect(state.scheduler.observeProviderFacts({ limits: unobserved, enforcement })).toBe(false);
      expect(launch(state, 2).status).toBe("dispatched");
    });

    describe("an exhausted window with no reset time", () => {
      const interval = 300_000;
      const timeout = 15_000;
      const due = interval + timeout;
      const exhausted = (
        windows: ReadonlyArray<{ readonly window: string; readonly resetsAt?: number }>,
        readAtMs: number,
      ) =>
        providerLimits(providerA, {
          concurrency: oneAtATime,
          quota: "exhausted",
          updatedAt: at(readAtMs),
          rateLimitWindows: windows.map((window) => ({
            window: window.window,
            status: "exhausted" as const,
            observedAt: at(readAtMs),
            ...(window.resetsAt === undefined ? {} : { resetsAt: at(window.resetsAt) }),
          })),
        });
      const held = (state: ReturnType<typeof fixture>, index: number) => {
        const submission = launch(state, index);
        if (submission.status === "queued") {
          state.scheduler.recordTerminal({ reservationId: id(index), outcome: "cancelled" });
        }
        return submission.status === "queued";
      };
      // The account-usage cache hands on the reading the previous pass started,
      // so each one is already an interval old when the scheduler receives it.
      const handOnCachedReadings = (state: ReturnType<typeof fixture>, count: number) => {
        let launches = 0;
        let nowMs = baseMs;
        state.scheduler.updateProviderFacts({
          limits: exhausted([{ window: "credits" }], nowMs - interval),
          enforcement,
        });
        for (let pass = 0; pass < count; pass++) {
          // The next pass's reading comes in as late as the read's timeout.
          state.advance(due - 1);
          nowMs += due - 1;
          expect(held(state, ++launches)).toBe(true);
          expect(
            state.scheduler.observeProviderFacts({
              limits: exhausted([{ window: "credits" }], nowMs - interval),
            }),
          ).toBe(true);
          expect(held(state, ++launches)).toBe(true);
        }
        return launches;
      };

      it("holds without a gap while cached readings an interval old arrive, each still exhausted", () => {
        handOnCachedReadings(fixture({ nextReadingDueMs: due }), 3);
      });

      it("stops holding an interval plus the read's timeout after the last reading received, though every later reading fails", () => {
        const state = fixture({ nextReadingDueMs: due });
        const launches = handOnCachedReadings(state, 2);
        state.advance(due - 1);
        expect(held(state, launches + 1)).toBe(true);
        state.advance(1);
        expect(held(state, launches + 2)).toBe(false);
      });

      it("holds while any exhausted window still holds, each by its own rule", () => {
        const resetLater = fixture({ nextReadingDueMs: due });
        resetLater.scheduler.updateProviderFacts({
          limits: exhausted(
            [{ window: "credits" }, { window: "weekly", resetsAt: baseMs + 2 * due }],
            baseMs,
          ),
          enforcement,
        });
        resetLater.advance(due);
        expect(held(resetLater, 1)).toBe(true);
        resetLater.advance(due);
        expect(held(resetLater, 2)).toBe(false);

        const resetSooner = fixture({ nextReadingDueMs: due });
        resetSooner.scheduler.updateProviderFacts({
          limits: exhausted(
            [{ window: "credits" }, { window: "five-hour", resetsAt: baseMs + 60_000 }],
            baseMs,
          ),
          enforcement,
        });
        resetSooner.advance(60_000);
        expect(held(resetSooner, 1)).toBe(true);
        resetSooner.advance(due - 60_000);
        expect(held(resetSooner, 2)).toBe(false);
      });

      it("holds a quota with no windows, and a bucket with no reset time, until the next reading was due after receipt", () => {
        const quota = fixture({ nextReadingDueMs: due });
        quota.scheduler.updateProviderFacts({
          limits: providerLimits(providerA, {
            concurrency: oneAtATime,
            quota: "exhausted",
            updatedAt: at(baseMs - interval),
          }),
          enforcement,
        });
        quota.advance(due - 1);
        expect(held(quota, 1)).toBe(true);
        quota.advance(1);
        expect(held(quota, 2)).toBe(false);

        const bucket = fixture({ nextReadingDueMs: due });
        bucket.scheduler.updateProviderFacts({
          limits: providerLimits(providerA, {
            requests: { status: "available", limit: 1, remaining: 0 },
            concurrency: oneAtATime,
            updatedAt: at(baseMs - interval),
          }),
          enforcement,
        });
        bucket.advance(due - 1);
        expect(held(bucket, 1)).toBe(true);
        bucket.advance(1);
        expect(held(bucket, 2)).toBe(false);
      });
    });

    it("refuses a newer reading it cannot take with that reading's own cause, whether or not facts are held", () => {
      const chat = { kind: "observable-api", maxObservableConcurrency: 2 } as const;
      const narrow = (updatedAtMs: number) =>
        providerLimits(providerA, { concurrency: oneAtATime, updatedAt: at(updatedAtMs) });
      const fresh = fixture();
      expect(() =>
        fresh.scheduler.observeProviderFacts({ limits: narrow(baseMs), enforcement: chat }),
      ).toThrow(/Observable concurrency ceiling exceeds the provider limit/);

      const holding = fixture();
      holding.scheduler.updateProviderFacts({ limits: narrow(baseMs), enforcement });
      expect(() =>
        holding.scheduler.observeProviderFacts({ limits: narrow(baseMs + 10), enforcement: chat }),
      ).toThrow(/Observable concurrency ceiling exceeds the provider limit/);
      expect(holding.scheduler.providerFacts(providerA)?.limits.updatedAt).toBe(at(baseMs));
      expect(() =>
        holding.scheduler.observeProviderFacts({
          limits: { ...narrow(baseMs), updatedAt: "not a time" as UtcTimestamp },
        }),
      ).toThrow(/Provider service-limit facts are malformed/);
    });

    it("reports a bucket past its reset as unenforced when it admits work", () => {
      const state = fixture();
      state.scheduler.updateProviderFacts({
        limits: providerLimits(providerA, {
          requests: { status: "available", limit: 3, remaining: 3, resetsAt: at(baseMs + 60_000) },
          concurrency: oneAtATime,
        }),
        enforcement,
      });
      expect(state.scheduler.submit(work(1))).toMatchObject({
        status: "dispatched",
        unavailable: [],
      });
      state.scheduler.releaseUnstarted(id(1));
      state.advance(60_000);
      expect(state.scheduler.submit(work(2))).toMatchObject({
        status: "dispatched",
        unavailable: ["requests"],
      });
    });

    it("starts queued work and tells those waiting when a newer reading lifts a hold", () => {
      const state = fixture();
      const exhausted = providerLimits(providerA, { concurrency: oneAtATime, quota: "exhausted" });
      state.scheduler.updateProviderFacts({ limits: exhausted, enforcement });
      const freed: Array<string> = [];
      state.scheduler.onCapacityFreed((providerInstanceId) => freed.push(providerInstanceId));
      expect(state.scheduler.submit(work(1))).toMatchObject({
        status: "queued",
        reason: "quota-exhausted",
      });

      expect(
        state.scheduler.observeProviderFacts({
          limits: { ...exhausted, quota: "available", updatedAt: at(baseMs + 1) },
        }),
      ).toBe(true);
      expect(state.scheduler.getReservation(id(1))?.state).toBe("reserved");
      expect(freed).toEqual([providerA]);
    });

    it("keeps the enforcement a folderless turn names though a newer scheduled reading kept a compaction's", () => {
      const state = fixture();
      const facts = providerLimits(providerA, { concurrency: { status: "unavailable" } });
      state.scheduler.updateProviderFacts({ limits: facts, enforcement });
      state.scheduler.observeProviderFacts({ limits: { ...facts, updatedAt: at(baseMs + 10) } });
      const chat = { kind: "observable-api", maxObservableConcurrency: 2 } as const;
      expect(
        state.scheduler.observeProviderFacts({
          limits: { ...facts, updatedAt: at(baseMs + 5) },
          enforcement: chat,
        }),
      ).toBe(false);
      expect(state.scheduler.providerFacts(providerA)?.enforcement).toEqual(chat);
      expect(state.scheduler.providerFacts(providerA)?.limits.updatedAt).toBe(at(baseMs + 10));
      expect(state.scheduler.submit(work(1)).status).toBe("dispatched");
      expect(state.scheduler.submit(work(2)).status).toBe("dispatched");
    });

    it("takes an observed reading only when it is newer than what it holds, and never refuses an older one", () => {
      const state = fixture();
      const facts = providerLimits(providerA, { concurrency: oneAtATime });
      // A reading on its own schedule never seeds a provider: whoever first
      // admits work there names its enforcement.
      expect(state.scheduler.observeProviderFacts({ limits: facts })).toBe(false);
      expect(state.scheduler.providerFacts(providerA)).toBeUndefined();

      expect(state.scheduler.observeProviderFacts({ limits: facts, enforcement })).toBe(true);
      const newer = { ...facts, quota: "exhausted" as const, updatedAt: at(baseMs + 10) };
      expect(state.scheduler.observeProviderFacts({ limits: newer })).toBe(true);
      // A folderless turn that read the provider before that reading still starts.
      expect(
        state.scheduler.observeProviderFacts({
          limits: { ...facts, updatedAt: at(baseMs + 5) },
          enforcement: { kind: "observable-api", maxObservableConcurrency: 1 },
        }),
      ).toBe(false);
      expect(
        state.scheduler.observeProviderFacts({ limits: { ...facts, updatedAt: at(baseMs + 10) } }),
      ).toBe(false);
      expect(state.scheduler.providerFacts(providerA)?.limits.quota).toBe("exhausted");
      expect(state.scheduler.providerFacts(providerA)?.enforcement).toEqual(enforcement);
    });
  });
});
