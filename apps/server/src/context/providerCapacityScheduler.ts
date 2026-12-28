import {
  decodeCapacityReservation,
  decodeProviderServiceLimits,
  type CapacityReservation,
  type CapacityReservationId,
  type ContextSubjectRef,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderServiceLimits,
  type UtcTimestamp,
} from "@octant/contracts";
export type ProviderCapacitySchedulerRejectionCode =
  | "invalid-configuration"
  | "invalid-request"
  | "duplicate-reservation"
  | "unknown-reservation"
  | "invalid-transition"
  | "conflicting-terminal"
  | "unschedulable-demand"
  | "unsafe-arithmetic";

export class ProviderCapacitySchedulerRejected extends Error {
  readonly code: ProviderCapacitySchedulerRejectionCode;

  constructor(code: ProviderCapacitySchedulerRejectionCode, message: string) {
    super(message);
    this.name = "ProviderCapacitySchedulerRejected";
    this.code = code;
  }
}

export interface CapacityWorkRequest {
  readonly reservationId: CapacityReservationId;
  readonly subject: ContextSubjectRef;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly estimatedTokens: number;
  readonly requests: number;
  readonly origin: "thread" | "subagent";
}

export interface SchedulerProviderFacts {
  readonly limits: ProviderServiceLimits;
  readonly enforcement: SchedulerCapacityEnforcement;
}

export type SchedulerCapacityEnforcement =
  | { readonly kind: "observable-api"; readonly maxObservableConcurrency: number }
  | { readonly kind: "opaque-cli"; readonly maxObservableConcurrency: number };

export interface SchedulerCapacityAllocation {
  readonly requests: number;
  readonly tokens: number;
  readonly concurrency: number;
}

export type SchedulerUnavailableCapacityFact = "requests" | "tokens" | "concurrency" | "quota";

export type SchedulerCapacityAdmission =
  | {
      readonly status: "admitted";
      readonly unavailable: ReadonlyArray<SchedulerUnavailableCapacityFact>;
      readonly enforcement: "fine-grained" | "observable-turn-only";
    }
  | {
      readonly status: "waiting";
      readonly reason:
        | "request-capacity"
        | "token-capacity"
        | "provider-concurrency"
        | "observable-concurrency"
        | "retry-after"
        | "quota-exhausted";
      readonly notBeforeMs?: number;
      readonly unavailable: ReadonlyArray<SchedulerUnavailableCapacityFact>;
      readonly enforcement: "fine-grained" | "observable-turn-only";
    };

export interface SchedulerCapacityPolicy {
  readonly evaluateAdmission: (input: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly limits: ProviderServiceLimits;
    readonly enforcement: SchedulerCapacityEnforcement;
    readonly demand: { readonly requests: number; readonly estimatedTokens: number };
    readonly allocated: SchedulerCapacityAllocation;
    readonly nowMs: number;
    readonly retryJitterUnit: number;
    readonly maxRetryJitterMs: number;
  }) => SchedulerCapacityAdmission;
  readonly reconcileReservedTokens: (
    currentlyAllocatedTokens: number,
    reservedTokens: number,
    actualTokens: number,
  ) => number;
}

export interface ProviderCapacitySchedulerOptions {
  readonly now: () => number;
  readonly random: () => number;
  readonly maxRetryJitterMs: number;
  readonly ambiguousReservationTtlMs: number;
  /**
   * How long after the scheduler receives facts the next scheduled usage
   * reading would have arrived had it succeeded: the reading interval plus the
   * read's timeout, two numbers the host already has. A fact with no reset time
   * says nothing about when it ends, so it is evidence only until then; it is
   * counted from receipt, not from the reading's own time, because a reading
   * served from the account-usage cache is already about an interval old when
   * it is handed on. Without it such a fact holds until newer facts replace it,
   * which only tests that pin other rules rely on.
   */
  readonly nextReadingDueMs?: number;
  readonly capacityPolicy: SchedulerCapacityPolicy;
}

export type SubmissionResult =
  | {
      readonly status: "dispatched";
      readonly reservation: CapacityReservation;
      readonly enforcement: "fine-grained" | "observable-turn-only";
      readonly unavailable: ReadonlyArray<SchedulerUnavailableCapacityFact>;
    }
  | {
      readonly status: "queued";
      readonly reservation: CapacityReservation;
      readonly reason:
        | Extract<SchedulerCapacityAdmission, { status: "waiting" }>["reason"]
        | "queued-behind-earlier-work";
      readonly notBeforeMs?: number;
    };

/**
 * What a turn refused for capacity tells the person: what is full and, when
 * the scheduler knows, how long until it frees. A bare "capacity is
 * unavailable" pointed at the provider even when the wait was Octant's own
 * slot count or a rate limit the endpoint had named.
 */
export function capacityWaitSentence(input: {
  readonly reason: Extract<SubmissionResult, { status: "queued" }>["reason"];
  readonly notBeforeMs?: number;
  readonly nowMs: number;
}): string {
  const wait =
    input.notBeforeMs === undefined
      ? "Try this turn again shortly."
      : `Try this turn again in ${describeWait(input.notBeforeMs - input.nowMs)}.`;
  switch (input.reason) {
    case "retry-after":
      return `The provider rate-limited this endpoint. ${wait}`;
    case "quota-exhausted":
      return "The provider reports its quota is used up.";
    case "request-capacity":
      return `The provider's request allowance is used up. ${wait}`;
    case "token-capacity":
      return `The provider's token allowance is used up. ${wait}`;
    case "provider-concurrency":
    case "observable-concurrency":
      return "Other turns are using every request this provider takes at once. Try this turn again when one finishes.";
    case "queued-behind-earlier-work":
      return `Earlier work on this provider is still waiting for capacity. ${wait}`;
  }
}

function describeWait(milliseconds: number): string {
  const seconds = Math.max(1, Math.ceil(milliseconds / 1_000));
  if (seconds < 120) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

export interface CapacityTerminalSignal {
  readonly reservationId: CapacityReservationId;
  readonly outcome: "completed" | "cancelled" | "interrupted" | "timeout" | "process-death";
  readonly actualTokens?: number;
}

interface QueueRecord {
  readonly sequence: number;
  readonly reservationId: CapacityReservationId;
}

interface ReservationRecord {
  request: CapacityWorkRequest;
  reservation: CapacityReservation;
  sequence: number;
  dispatched: boolean;
  countsCapacity: boolean;
  concurrent: boolean;
  countedTokens: number;
  ambiguousSinceMs?: number;
  terminalSignature?: string;
}

interface ProviderState {
  facts: SchedulerProviderFacts;
  /** When this host took the facts, from which a fact with no reset time lapses. */
  receivedAtMs: number;
  retryJitterUnit: number;
  queue: Array<QueueRecord>;
  /** Until when this host backs the provider off after it signalled capacity. */
  backoffUntilMs?: number;
}

const MAX_AMBIGUOUS_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
/**
 * How long a provider is backed off after a capacity signal. These are the
 * bounds a direct endpoint's own retries use (`DEFAULT_ENDPOINT_RETRY_POLICY`):
 * by the time a turn fails on a rate limit those retries have already waited,
 * so this only keeps new turns from piling onto the same limit. A provider's
 * own wait is honoured up to the cap, so one header cannot refuse turns for an
 * hour; with no wait named the shorter default applies.
 */
export const DEFAULT_CAPACITY_BACKOFF_MS = 10_000;
export const MAX_CAPACITY_BACKOFF_MS = 60_000;
const MAX_OBSERVABLE_CONCURRENCY = 64;
const TERMINAL_OUTCOMES = new Set([
  "completed",
  "cancelled",
  "interrupted",
  "timeout",
  "process-death",
]);
const UNAVAILABLE_FACTS = new Set(["requests", "tokens", "concurrency", "quota"]);
const WAITING_REASONS = new Set([
  "request-capacity",
  "token-capacity",
  "provider-concurrency",
  "observable-concurrency",
  "retry-after",
  "quota-exhausted",
]);

function reject(code: ProviderCapacitySchedulerRejectionCode, message: string): never {
  throw new ProviderCapacitySchedulerRejected(code, message);
}

function safeNonNegative(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    reject("unsafe-arithmetic", `${label} must be a non-negative safe integer.`);
  }
  return value;
}

function safePositive(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    reject("unsafe-arithmetic", `${label} must be a positive safe integer.`);
  }
  return value;
}

function codePointCompare(left: string, right: string): number {
  if (left === right) return 0;
  const leftPoints = Array.from(left, (character) => character.codePointAt(0) ?? 0);
  const rightPoints = Array.from(right, (character) => character.codePointAt(0) ?? 0);
  const shared = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < shared; index++) {
    const difference = (leftPoints[index] ?? 0) - (rightPoints[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return leftPoints.length - rightPoints.length;
}

function compareQueueOrder(left: QueueRecord, right: QueueRecord): number {
  safePositive(left.sequence, "Queue sequence");
  safePositive(right.sequence, "Queue sequence");
  if (left.sequence !== right.sequence) return left.sequence - right.sequence;
  return codePointCompare(left.reservationId, right.reservationId);
}

function freezeReservation(reservation: CapacityReservation): CapacityReservation {
  return Object.freeze({
    ...reservation,
    subject: Object.freeze({ ...reservation.subject }),
  });
}

function freezeLimits(limits: ProviderServiceLimits): ProviderServiceLimits {
  return Object.freeze({
    ...limits,
    requests: Object.freeze({ ...limits.requests }),
    tokens: Object.freeze({ ...limits.tokens }),
    concurrency: Object.freeze({ ...limits.concurrency }),
    retry: Object.freeze({ ...limits.retry }),
  });
}

function normalizeEnforcement(value: unknown): SchedulerCapacityEnforcement {
  if (typeof value !== "object" || value === null) {
    return reject("invalid-configuration", "Provider capacity enforcement is malformed.");
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.kind !== "observable-api" && candidate.kind !== "opaque-cli") {
    return reject("invalid-configuration", "Provider capacity enforcement kind is unsupported.");
  }
  const maxObservableConcurrency = safePositive(
    candidate.maxObservableConcurrency as number,
    "Observable concurrency ceiling",
  );
  if (maxObservableConcurrency > MAX_OBSERVABLE_CONCURRENCY) {
    return reject(
      "invalid-configuration",
      "Observable concurrency ceiling exceeds the scheduler hard maximum.",
    );
  }
  return Object.freeze({ kind: candidate.kind, maxObservableConcurrency });
}

function validateAvailableBucket(bucket: ProviderServiceLimits["requests"], label: string): void {
  if (bucket.status === "unavailable") return;
  safePositive(bucket.limit, `${label} limit`);
  safeNonNegative(bucket.remaining, `${label} remaining`);
  if (bucket.remaining > bucket.limit) {
    reject("invalid-configuration", `${label} remaining exceeds its limit.`);
  }
  if (bucket.resetsAt !== undefined && !Number.isSafeInteger(Date.parse(bucket.resetsAt))) {
    reject("invalid-configuration", `${label} reset time is invalid.`);
  }
}

export class ProviderCapacityScheduler {
  readonly #options: ProviderCapacitySchedulerOptions;
  readonly #providers = new Map<ProviderInstanceId, ProviderState>();
  readonly #reservations = new Map<CapacityReservationId, ReservationRecord>();
  readonly #capacityFreedListeners = new Set<(providerInstanceId: ProviderInstanceId) => void>();
  #nextSequence = 1;

  constructor(options: ProviderCapacitySchedulerOptions) {
    if (
      typeof options.now !== "function" ||
      typeof options.random !== "function" ||
      typeof options.capacityPolicy?.evaluateAdmission !== "function" ||
      typeof options.capacityPolicy?.reconcileReservedTokens !== "function" ||
      !Number.isSafeInteger(options.maxRetryJitterMs) ||
      options.maxRetryJitterMs < 0 ||
      !Number.isSafeInteger(options.ambiguousReservationTtlMs) ||
      options.ambiguousReservationTtlMs <= 0 ||
      options.ambiguousReservationTtlMs > MAX_AMBIGUOUS_TTL_MS ||
      (options.nextReadingDueMs !== undefined &&
        (!Number.isSafeInteger(options.nextReadingDueMs) || options.nextReadingDueMs <= 0))
    ) {
      reject("invalid-configuration", "Scheduler timing configuration is outside hard bounds.");
    }
    this.#options = Object.freeze({ ...options });
    this.#now();
  }

  /**
   * Tells the listener, with the provider it ran on, each time work that held
   * a slot ends, so work that waits outside this queue knows when to try
   * again instead of only on a timer. A
   * listener runs inside the ending work's own terminal signal and must not
   * throw or call back into the scheduler: it schedules its retry and returns.
   */
  onCapacityFreed(listener: (providerInstanceId: ProviderInstanceId) => void): () => void {
    this.#capacityFreedListeners.add(listener);
    return () => {
      this.#capacityFreedListeners.delete(listener);
    };
  }

  updateProviderFacts(facts: SchedulerProviderFacts): void {
    let limits: ProviderServiceLimits;
    try {
      limits = freezeLimits(decodeProviderServiceLimits(facts.limits));
    } catch {
      return reject("invalid-configuration", "Provider service-limit facts are malformed.");
    }
    const enforcement = normalizeEnforcement(facts.enforcement);
    validateAvailableBucket(limits.requests, "Request bucket");
    validateAvailableBucket(limits.tokens, "Token bucket");
    validateAvailableBucket(limits.concurrency, "Concurrency bucket");
    if (!Number.isSafeInteger(Date.parse(limits.updatedAt))) {
      reject("invalid-configuration", "Provider fact timestamp is invalid.");
    }
    if (
      limits.concurrency.status === "available" &&
      enforcement.maxObservableConcurrency > limits.concurrency.limit
    ) {
      reject("invalid-configuration", "Observable concurrency ceiling exceeds the provider limit.");
    }
    const existing = this.#providers.get(limits.providerInstanceId);
    if (existing !== undefined) {
      const previousUpdatedAt = Date.parse(existing.facts.limits.updatedAt);
      const nextUpdatedAt = Date.parse(limits.updatedAt);
      if (!Number.isSafeInteger(previousUpdatedAt) || !Number.isSafeInteger(nextUpdatedAt)) {
        reject("invalid-configuration", "Provider fact timestamp is invalid.");
      }
      if (nextUpdatedAt < previousUpdatedAt) {
        reject(
          "invalid-configuration",
          "Stale provider capacity facts cannot replace newer facts.",
        );
      }
      if (nextUpdatedAt === previousUpdatedAt) {
        if (JSON.stringify(existing.facts) !== JSON.stringify({ limits, enforcement })) {
          reject("invalid-configuration", "Equal-time provider capacity facts conflict.");
        }
        return;
      }
    }
    const random = this.#options.random();
    if (!Number.isFinite(random) || random < 0 || random > 1) {
      reject("invalid-configuration", "Injected randomness must be between zero and one.");
    }

    try {
      this.#validateAdmission(
        this.#options.capacityPolicy.evaluateAdmission({
          providerInstanceId: limits.providerInstanceId,
          limits,
          enforcement,
          demand: { requests: 1, estimatedTokens: 0 },
          allocated: { requests: 0, tokens: 0, concurrency: 0 },
          nowMs: this.#now(),
          retryJitterUnit: random,
          maxRetryJitterMs: this.#options.maxRetryJitterMs,
        }),
        enforcement.kind === "opaque-cli" ? "observable-turn-only" : "fine-grained",
      );
    } catch (error) {
      if (error instanceof ProviderCapacitySchedulerRejected) throw error;
      return reject("invalid-configuration", "Capacity policy rejected provider facts.");
    }

    for (const record of this.#reservations.values()) {
      if (
        record.request.providerInstanceId === limits.providerInstanceId &&
        !record.concurrent &&
        (record.reservation.state === "reconciled" ||
          record.reservation.state === "released" ||
          record.reservation.state === "ambiguous")
      ) {
        record.countsCapacity = false;
      }
    }
    this.#providers.set(limits.providerInstanceId, {
      facts: { limits, enforcement },
      receivedAtMs: this.#now(),
      retryJitterUnit: random,
      queue: existing?.queue ?? [],
      ...(existing?.backoffUntilMs === undefined
        ? {}
        : { backoffUntilMs: existing.backoffUntilMs }),
    });
  }

  /**
   * Takes facts a turn or a host reading observed, unless facts at least as new
   * are already held. Unlike `updateProviderFacts`, an older or equal reading is
   * ignored rather than refused: newer facts stay authoritative, and a Chat
   * turn that read the provider just before the scheduled usage reading
   * replaced its facts must still start. Without an `enforcement` it only
   * refreshes a provider that already has facts, keeping their enforcement,
   * since the work that first admits there names it. A newer reading the
   * scheduler refuses for any other reason is refused with its own cause, as
   * `updateProviderFacts` refuses it. Taken facts may lift a hold, so queued
   * work is started and those waiting outside the queue are told. Returns
   * whether the facts were taken.
   */
  observeProviderFacts(input: {
    readonly limits: ProviderServiceLimits;
    readonly enforcement?: SchedulerCapacityEnforcement;
  }): boolean {
    const held = this.#providers.get(input.limits.providerInstanceId);
    const enforcement = input.enforcement ?? held?.facts.enforcement;
    if (enforcement === undefined) return false;
    const readAtMs = Date.parse(input.limits.updatedAt);
    const heldAtMs = held === undefined ? Number.NaN : Date.parse(held.facts.limits.updatedAt);
    // Only a reading known to be no newer is ignored; one whose time cannot be
    // read goes on to `updateProviderFacts`, which refuses it with that cause.
    if (
      held !== undefined &&
      Number.isFinite(readAtMs) &&
      Number.isFinite(heldAtMs) &&
      readAtMs <= heldAtMs
    ) {
      // The reading is older, but the work it came with still names how it
      // runs: a folderless turn keeps its two requests at once even when a scheduled
      // reading kept the enforcement a compaction seeded.
      if (input.enforcement !== undefined) this.#adoptEnforcement(held, input.enforcement);
      return false;
    }
    this.updateProviderFacts({ limits: input.limits, enforcement });
    this.drain(input.limits.providerInstanceId);
    this.#notifyCapacityFreed(input.limits.providerInstanceId);
    return true;
  }

  #adoptEnforcement(provider: ProviderState, value: SchedulerCapacityEnforcement): void {
    let enforcement: SchedulerCapacityEnforcement;
    try {
      enforcement = normalizeEnforcement(value);
    } catch (error) {
      if (error instanceof ProviderCapacitySchedulerRejected) return;
      throw error;
    }
    const concurrency = provider.facts.limits.concurrency;
    if (
      concurrency.status === "available" &&
      enforcement.maxObservableConcurrency > concurrency.limit
    ) {
      return;
    }
    provider.facts = Object.freeze({ limits: provider.facts.limits, enforcement });
  }

  /**
   * Backs a provider off after it refused a request for capacity: a rate limit,
   * or an overloaded endpoint that said how long to wait. Work on the provider
   * waits with reason `retry-after` until the bounded wait passes, then runs
   * again; facts observed meanwhile neither shorten nor erase it. Any other
   * failure is not a capacity signal and must not be reported here.
   */
  recordCapacitySignal(input: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly retryAfterMs?: number;
  }): void {
    const provider = this.#providers.get(input.providerInstanceId);
    if (provider === undefined) return;
    const waitMs =
      input.retryAfterMs === undefined
        ? DEFAULT_CAPACITY_BACKOFF_MS
        : Math.min(safeNonNegative(input.retryAfterMs, "Retry wait"), MAX_CAPACITY_BACKOFF_MS);
    const untilMs = this.#checkedAdd(this.#now(), waitMs, "Backoff deadline");
    provider.backoffUntilMs = Math.max(provider.backoffUntilMs ?? 0, untilMs);
  }

  submit(request: CapacityWorkRequest): SubmissionResult {
    this.#forgetEnded();
    if (this.#reservations.has(request.reservationId)) {
      reject("duplicate-reservation", `Reservation ${request.reservationId} already exists.`);
    }
    if (request.origin !== "thread" && request.origin !== "subagent") {
      reject("invalid-request", "Capacity work origin is invalid.");
    }
    safePositive(request.requests, "Requested request capacity");
    safeNonNegative(request.estimatedTokens, "Estimated tokens");
    const now = this.#now();
    const timestamp = new Date(now).toISOString();
    let reservation: CapacityReservation;
    try {
      reservation = freezeReservation(
        decodeCapacityReservation({
          id: request.reservationId,
          subject: request.subject,
          providerInstanceId: request.providerInstanceId,
          modelId: request.modelId,
          state: "requested",
          estimatedTokens: request.estimatedTokens,
          requests: request.requests,
          createdAt: timestamp,
          updatedAt: timestamp,
        }),
      );
    } catch {
      return reject("invalid-request", "Capacity work request is malformed.");
    }

    const normalizedRequest: CapacityWorkRequest = Object.freeze({
      reservationId: reservation.id,
      subject: Object.freeze({ ...reservation.subject }),
      providerInstanceId: reservation.providerInstanceId,
      modelId: reservation.modelId,
      estimatedTokens: reservation.estimatedTokens,
      requests: reservation.requests,
      origin: request.origin,
    });
    const provider = this.#providers.get(normalizedRequest.providerInstanceId);
    if (provider === undefined) {
      return reject("invalid-configuration", "Provider capacity facts are unavailable.");
    }
    this.#rejectImpossibleDemand(normalizedRequest, provider.facts.limits);
    const sequence = this.#claimSequence();
    const record: ReservationRecord = {
      request: normalizedRequest,
      reservation,
      sequence,
      dispatched: false,
      countsCapacity: false,
      concurrent: false,
      countedTokens: normalizedRequest.estimatedTokens,
    };
    this.#reservations.set(request.reservationId, record);
    provider.queue.push({ sequence, reservationId: request.reservationId });
    provider.queue.sort(compareQueueOrder);
    const drain = this.drain(request.providerInstanceId);
    if (drain.dispatched.some((entry) => entry.id === request.reservationId)) {
      return {
        status: "dispatched",
        reservation: record.reservation,
        enforcement:
          provider.facts.enforcement.kind === "opaque-cli"
            ? "observable-turn-only"
            : "fine-grained",
        unavailable: this.#unavailable(this.#currentLimits(provider, now)),
      };
    }
    const head = provider.queue[0];
    if (head?.reservationId !== request.reservationId) {
      return { status: "queued", reservation, reason: "queued-behind-earlier-work" };
    }
    const admission = this.#admission(provider, record);
    if (admission.status === "admitted") {
      return reject("invalid-transition", "Admitted queue head was not dispatched.");
    }
    return {
      status: "queued",
      reservation,
      reason: admission.reason,
      ...(admission.notBeforeMs === undefined ? {} : { notBeforeMs: admission.notBeforeMs }),
    };
  }

  drain(providerInstanceId?: ProviderInstanceId): {
    readonly dispatched: ReadonlyArray<CapacityReservation>;
  } {
    const providerIds =
      providerInstanceId === undefined
        ? [...this.#providers.keys()].sort(codePointCompare)
        : [providerInstanceId];
    const dispatched: Array<CapacityReservation> = [];
    for (const providerId of providerIds) {
      const provider = this.#providers.get(providerId);
      if (provider === undefined) continue;
      while (provider.queue.length > 0) {
        const head = provider.queue[0];
        if (head === undefined) break;
        const record = this.#reservations.get(head.reservationId);
        if (record === undefined) {
          reject(
            "unknown-reservation",
            `Queue references unknown reservation ${head.reservationId}.`,
          );
        }
        const admission = this.#admission(provider, record);
        if (admission.status === "waiting") break;
        const now = this.#now();
        const reservation = this.#transitionAt(record.reservation, "reserved", now);
        provider.queue.shift();
        record.dispatched = true;
        record.countsCapacity = true;
        record.concurrent = true;
        record.reservation = reservation;
        dispatched.push(record.reservation);
      }
    }
    return { dispatched };
  }

  markRunning(reservationId: CapacityReservationId): CapacityReservation {
    const record = this.#knownReservation(reservationId);
    if (record.reservation.state === "running") return record.reservation;
    if (record.reservation.state !== "reserved") {
      reject("invalid-transition", "Only a reserved capacity record can begin running.");
    }
    const now = this.#now();
    record.reservation = this.#transitionAt(record.reservation, "running", now);
    return record.reservation;
  }

  /** Return an admitted slot when the owner proves provider execution never started. */
  releaseUnstarted(reservationId: CapacityReservationId): {
    readonly reservation: CapacityReservation;
    readonly dispatched: ReadonlyArray<CapacityReservation>;
  } {
    const record = this.#knownReservation(reservationId);
    if (record.reservation.state === "released" && !record.countsCapacity)
      return { reservation: record.reservation, dispatched: [] };
    if (record.reservation.state !== "reserved")
      reject("invalid-transition", "Only a reserved, unstarted execution can return its capacity.");
    record.reservation = this.#transitionAt(record.reservation, "released", this.#now());
    record.concurrent = false;
    record.countsCapacity = false;
    record.dispatched = false;
    record.terminalSignature = "cancelled:";
    const dispatched = this.drain(record.request.providerInstanceId).dispatched;
    this.#notifyCapacityFreed(record.request.providerInstanceId);
    return { reservation: record.reservation, dispatched };
  }

  recordTerminal(signal: CapacityTerminalSignal): {
    readonly reservation: CapacityReservation;
    readonly dispatched: ReadonlyArray<CapacityReservation>;
  } {
    if (!TERMINAL_OUTCOMES.has(signal.outcome)) {
      reject("invalid-request", "Capacity terminal outcome is invalid.");
    }
    const record = this.#knownReservation(signal.reservationId);
    const signature = `${signal.outcome}:${signal.actualTokens ?? ""}`;
    if (record.terminalSignature !== undefined) {
      if (record.terminalSignature !== signature) {
        reject("conflicting-terminal", "A conflicting terminal signal was received.");
      }
      return { reservation: record.reservation, dispatched: [] };
    }
    if (record.reservation.state === "requested") {
      if (signal.outcome === "completed" || signal.actualTokens !== undefined) {
        reject("invalid-transition", "Never-dispatched work cannot report provider usage.");
      }
      const now = this.#now();
      const reservation = this.#transitionAt(record.reservation, "released", now);
      this.#removeQueued(record);
      record.reservation = reservation;
      record.terminalSignature = signature;
      return { reservation: record.reservation, dispatched: [] };
    }
    if (!record.concurrent) {
      reject("invalid-transition", "Reservation is already terminal.");
    }
    if (signal.actualTokens !== undefined) {
      const now = this.#now();
      this.#prepareActualTokens(record, signal.actualTokens, now);
      const reservation = this.#transitionAt(
        record.reservation,
        "reconciled",
        now,
        signal.actualTokens,
      );
      record.countedTokens = signal.actualTokens;
      record.concurrent = false;
      record.reservation = reservation;
    } else {
      const now = this.#now();
      const reservation = this.#transitionAt(record.reservation, "ambiguous", now);
      // A terminal signal says the owner saw the request end (an owner that
      // abandoned a request it could not stop sends none), so it no longer
      // occupies a provider slot; only its usage is unknown, and that stays
      // counted at the estimate until it is reconciled or expires. Holding the slot as well
      // leaked it for good, because nothing expires terminal work: a failed
      // turn, or one whose endpoint reported no usage, then refused every
      // later turn on that provider until the host restarted.
      record.concurrent = false;
      record.ambiguousSinceMs = now;
      record.reservation = reservation;
    }
    record.terminalSignature = signature;
    const dispatched = this.drain(record.request.providerInstanceId).dispatched;
    this.#notifyCapacityFreed(record.request.providerInstanceId);
    return { reservation: record.reservation, dispatched };
  }

  reconcile(
    reservationId: CapacityReservationId,
    actualTokens: number,
  ): {
    readonly reservation: CapacityReservation;
    readonly dispatched: ReadonlyArray<CapacityReservation>;
  } {
    const record = this.#knownReservation(reservationId);
    if (record.reservation.state === "reconciled") {
      if (record.reservation.actualTokens !== actualTokens) {
        reject("conflicting-terminal", "Reconciliation conflicts with recorded actual usage.");
      }
      return { reservation: record.reservation, dispatched: [] };
    }
    if (!record.dispatched) {
      reject("invalid-transition", "Never-dispatched work cannot reconcile provider usage.");
    }
    if (
      record.reservation.state !== "ambiguous" &&
      record.reservation.state !== "reserved" &&
      record.reservation.state !== "running" &&
      record.reservation.state !== "released"
    ) {
      reject("invalid-transition", "Reservation cannot be reconciled from its current state.");
    }
    const now = this.#now();
    this.#prepareActualTokens(record, actualTokens, now);
    const reservation = this.#transitionAt(record.reservation, "reconciled", now, actualTokens);
    record.countedTokens = actualTokens;
    record.concurrent = false;
    delete record.ambiguousSinceMs;
    record.reservation = reservation;
    const dispatched = this.drain(record.request.providerInstanceId).dispatched;
    this.#notifyCapacityFreed(record.request.providerInstanceId);
    return { reservation: record.reservation, dispatched };
  }

  restore(reservations: ReadonlyArray<CapacityReservation>): void {
    const prepared: Array<{ provider: ProviderState; record: ReservationRecord }> = [];
    const seen = new Set<CapacityReservationId>(this.#reservations.keys());
    let nextSequence = this.#nextSequence;
    const restoreNow = reservations.length === 0 ? undefined : this.#now();
    for (const candidate of reservations) {
      let reservation: CapacityReservation;
      try {
        reservation = freezeReservation(decodeCapacityReservation(candidate));
      } catch {
        return reject("invalid-request", "Restored reservation is malformed.");
      }
      if (seen.has(reservation.id)) {
        reject("duplicate-reservation", `Reservation ${reservation.id} already exists.`);
      }
      seen.add(reservation.id);
      const provider = this.#providers.get(reservation.providerInstanceId);
      if (provider === undefined) {
        reject("invalid-configuration", "Restore requires provider facts first.");
      }
      const sequence = nextSequence;
      nextSequence = this.#checkedAdd(nextSequence, 1, "Queue sequence");
      const request: CapacityWorkRequest = Object.freeze({
        reservationId: reservation.id,
        subject: Object.freeze({ ...reservation.subject }),
        providerInstanceId: reservation.providerInstanceId,
        modelId: reservation.modelId,
        estimatedTokens: reservation.estimatedTokens,
        requests: reservation.requests,
        origin: reservation.subject.aggregateType === "subagent" ? "subagent" : "thread",
      });
      this.#rejectImpossibleDemand(request, provider.facts.limits);
      const active =
        reservation.state === "reserved" ||
        reservation.state === "running" ||
        reservation.state === "ambiguous";
      const restored = active
        ? this.#transitionAt(reservation, "ambiguous", restoreNow as number)
        : reservation;
      prepared.push({
        provider,
        record: {
          request,
          reservation: restored,
          sequence,
          dispatched: reservation.state !== "requested",
          countsCapacity: active,
          concurrent: active,
          countedTokens: reservation.actualTokens ?? reservation.estimatedTokens,
          ...(active ? { ambiguousSinceMs: restoreNow as number } : {}),
        },
      });
    }

    this.#nextSequence = nextSequence;
    const affectedProviders = new Set<ProviderState>();
    for (const { provider, record } of prepared) {
      const reservation = record.reservation;
      this.#reservations.set(reservation.id, record);
      if (reservation.state === "requested") {
        provider.queue.push({ sequence: record.sequence, reservationId: reservation.id });
        affectedProviders.add(provider);
      }
    }
    for (const provider of affectedProviders) provider.queue.sort(compareQueueOrder);
  }

  expireAmbiguous(): {
    readonly released: ReadonlyArray<CapacityReservation>;
    readonly dispatched: ReadonlyArray<CapacityReservation>;
  } {
    const now = this.#now();
    const released: Array<CapacityReservation> = [];
    const providers = new Set<ProviderInstanceId>();
    for (const record of this.#reservations.values()) {
      if (record.reservation.state !== "ambiguous" || record.ambiguousSinceMs === undefined)
        continue;
      const age = now - record.ambiguousSinceMs;
      if (!Number.isSafeInteger(age) || age < 0) {
        reject("unsafe-arithmetic", "Ambiguous reservation age is invalid.");
      }
      if (age < this.#options.ambiguousReservationTtlMs) continue;
      const reservation = this.#transitionAt(record.reservation, "released", now);
      record.concurrent = false;
      delete record.ambiguousSinceMs;
      record.reservation = reservation;
      released.push(record.reservation);
      providers.add(record.request.providerInstanceId);
    }
    const dispatched = [...providers]
      .sort(codePointCompare)
      .flatMap((providerId) => this.drain(providerId).dispatched);
    return { released, dispatched };
  }

  shutdown(): ReadonlyArray<CapacityReservation> {
    const ambiguous: Array<CapacityReservation> = [];
    const now = this.#now();
    for (const record of this.#reservations.values()) {
      if (record.reservation.state !== "reserved" && record.reservation.state !== "running") {
        continue;
      }
      const reservation = this.#transitionAt(record.reservation, "ambiguous", now);
      record.ambiguousSinceMs = now;
      record.reservation = reservation;
      ambiguous.push(record.reservation);
    }
    return ambiguous;
  }

  getReservation(reservationId: CapacityReservationId): CapacityReservation | undefined {
    return this.#reservations.get(reservationId)?.reservation;
  }

  /**
   * The capacity facts this scheduler currently holds for a provider, or
   * `undefined` when nothing has been observed for it yet. Callers use this to
   * tell "no observation" apart from an observed limit, so an unobserving
   * caller can leave observed facts — an active retry window, an exhausted
   * quota, a live bucket — authoritative instead of replacing them.
   */
  providerFacts(providerInstanceId: ProviderInstanceId): SchedulerProviderFacts | undefined {
    const provider = this.#providers.get(providerInstanceId);
    if (provider === undefined) return undefined;
    return Object.freeze({
      limits: provider.facts.limits,
      enforcement: provider.facts.enforcement,
    });
  }

  snapshot(providerInstanceId: ProviderInstanceId): {
    readonly allocated: SchedulerCapacityAllocation;
    readonly queue: ReadonlyArray<QueueRecord>;
  } {
    const provider = this.#providers.get(providerInstanceId);
    return {
      allocated: this.#allocated(providerInstanceId),
      queue: provider?.queue.map((entry) => ({ ...entry })) ?? [],
    };
  }

  #admission(provider: ProviderState, record: ReservationRecord): SchedulerCapacityAdmission {
    try {
      const now = this.#now();
      const admission = this.#options.capacityPolicy.evaluateAdmission({
        providerInstanceId: record.request.providerInstanceId,
        limits: this.#currentLimits(provider, now),
        enforcement: provider.facts.enforcement,
        demand: {
          requests: record.request.requests,
          estimatedTokens: record.request.estimatedTokens,
        },
        allocated: this.#allocated(record.request.providerInstanceId, now),
        nowMs: now,
        retryJitterUnit: provider.retryJitterUnit,
        maxRetryJitterMs: this.#options.maxRetryJitterMs,
      });
      return this.#validateAdmission(
        admission,
        provider.facts.enforcement.kind === "opaque-cli" ? "observable-turn-only" : "fine-grained",
      );
    } catch (error) {
      if (error instanceof ProviderCapacitySchedulerRejected) throw error;
      return reject("invalid-configuration", "Capacity policy rejected scheduler admission.");
    }
  }

  /**
   * The provider's facts as evidence about now, with this host's own backoff
   * folded in as a retry window, so the policy waits on whichever of the two
   * ends later.
   */
  #currentLimits(provider: ProviderState, nowMs: number): ProviderServiceLimits {
    const limits = this.#withoutLapsedEvidence(provider.facts.limits, provider.receivedAtMs, nowMs);
    const backoffUntilMs = provider.backoffUntilMs;
    if (backoffUntilMs === undefined || nowMs >= backoffUntilMs) return limits;
    if (limits.retry.status === "active" && Date.parse(limits.retry.until) >= backoffUntilMs) {
      return limits;
    }
    return freezeLimits({
      ...limits,
      retry: { status: "active", until: new Date(backoffUntilMs).toISOString() as UtcTimestamp },
    });
  }

  /**
   * Facts whose reset time has passed are no longer evidence about the current
   * window: a bucket past its reset holds nothing, and an exhausted quota no
   * longer refuses once none of its exhausted windows still holds, each by its
   * own rule (its reset time passed, or, with none, the next scheduled reading
   * was due since the facts were received), until newer facts say otherwise. If the
   * provider then refuses a request, that refusal is its own answer. Only a folderless turn refreshed facts, so an exhausted window held every
   * routine run, managed child and compaction past its reset until the person
   * happened to send a folderless turn on that provider.
   */
  #withoutLapsedEvidence(
    limits: ProviderServiceLimits,
    receivedAtMs: number,
    nowMs: number,
  ): ProviderServiceLimits {
    const lapsed = (bucket: ProviderServiceLimits["requests"], label: string): boolean =>
      bucket.status === "available" && !this.#bucketHolds(bucket, receivedAtMs, nowMs, label);
    const exhaustedWindows = (limits.rateLimitWindows ?? []).filter(
      (window) => window.status === "exhausted",
    );
    const windowHolds = (window: (typeof exhaustedWindows)[number]): boolean =>
      window.resetsAt === undefined
        ? this.#readingStillCurrent(receivedAtMs, nowMs)
        : nowMs < this.#resetsAtMs(window.resetsAt, "Quota window");
    const quotaLapsed =
      limits.quota === "exhausted" &&
      (exhaustedWindows.length === 0
        ? !this.#readingStillCurrent(receivedAtMs, nowMs)
        : !exhaustedWindows.some(windowHolds));
    const requests = lapsed(limits.requests, "Request bucket");
    const tokens = lapsed(limits.tokens, "Token bucket");
    const concurrency = lapsed(limits.concurrency, "Concurrency bucket");
    if (!requests && !tokens && !concurrency && !quotaLapsed) return limits;
    return freezeLimits({
      ...limits,
      ...(requests ? { requests: { status: "unavailable" } } : {}),
      ...(tokens ? { tokens: { status: "unavailable" } } : {}),
      ...(concurrency ? { concurrency: { status: "unavailable" } } : {}),
      ...(quotaLapsed ? { quota: "unknown" } : {}),
    });
  }

  #allocated(
    providerInstanceId: ProviderInstanceId,
    nowMs = this.#now(),
  ): SchedulerCapacityAllocation {
    let requests = 0;
    let tokens = 0;
    let concurrency = 0;
    const provider = this.#providers.get(providerInstanceId);
    const limits = provider?.facts.limits;
    const receivedAtMs = provider?.receivedAtMs;
    for (const record of this.#reservations.values()) {
      if (record.request.providerInstanceId !== providerInstanceId || !record.countsCapacity)
        continue;
      if (
        record.concurrent ||
        this.#countsInCurrentWindow(limits?.requests, receivedAtMs, nowMs, "Request bucket")
      ) {
        requests = this.#checkedAdd(requests, record.request.requests, "Allocated requests");
      }
      if (
        record.concurrent ||
        this.#countsInCurrentWindow(limits?.tokens, receivedAtMs, nowMs, "Token bucket")
      ) {
        tokens = this.#checkedAdd(tokens, record.countedTokens, "Allocated tokens");
      }
      if (record.concurrent) concurrency = this.#checkedAdd(concurrency, 1, "Concurrency");
    }
    return { requests, tokens, concurrency };
  }

  #prepareActualTokens(record: ReservationRecord, actualTokens: number, nowMs: number): void {
    safeNonNegative(actualTokens, "Actual tokens");
    const provider = this.#providers.get(record.request.providerInstanceId);
    const reservedCountsInCurrentWindow =
      record.countsCapacity &&
      (record.concurrent ||
        this.#countsInCurrentWindow(
          provider?.facts.limits.tokens,
          provider?.receivedAtMs,
          nowMs,
          "Token bucket",
        ));
    if (!reservedCountsInCurrentWindow) return;
    const allocated = this.#allocated(record.request.providerInstanceId, nowMs);
    try {
      this.#options.capacityPolicy.reconcileReservedTokens(
        allocated.tokens,
        record.countedTokens,
        actualTokens,
      );
    } catch (error) {
      if (error instanceof ProviderCapacitySchedulerRejected) throw error;
      reject("unsafe-arithmetic", "Capacity policy rejected usage reconciliation.");
    }
  }

  #transitionAt(
    reservation: CapacityReservation,
    state: CapacityReservation["state"],
    nowMs: number,
    actualTokens?: number,
  ): CapacityReservation {
    try {
      return freezeReservation(
        decodeCapacityReservation({
          ...reservation,
          state,
          updatedAt: new Date(safeNonNegative(nowMs, "Clock value")).toISOString(),
          ...(state === "reconciled"
            ? { actualTokens }
            : { actualTokens: reservation.actualTokens }),
        }),
      );
    } catch {
      return reject("invalid-transition", `Invalid capacity transition to ${state}.`);
    }
  }

  /**
   * Whether ended work still counts against a bucket. Once a bucket's reset
   * time passes, its facts say nothing about the window the provider is in now,
   * so nothing counts against it until newer facts arrive. Work launched after
   * the reset used to be added up against the old figures, and a host that ran
   * only routines, which never refresh facts, held every run once a window's
   * worth had launched, for capacity that was free.
   */
  #countsInCurrentWindow(
    bucket: ProviderServiceLimits["requests"] | undefined,
    receivedAtMs: number | undefined,
    nowMs: number,
    label: string,
  ): boolean {
    if (bucket === undefined || bucket.status === "unavailable" || receivedAtMs === undefined) {
      return true;
    }
    return this.#bucketHolds(bucket, receivedAtMs, nowMs, label);
  }

  /**
   * Whether a reported bucket is still evidence: until its reset time, or, with
   * none, until the next scheduled reading was due after it was received.
   */
  #bucketHolds(
    bucket: ProviderServiceLimits["requests"],
    receivedAtMs: number,
    nowMs: number,
    label: string,
  ): boolean {
    if (bucket.status !== "available") return false;
    if (bucket.resetsAt !== undefined) return nowMs < this.#resetsAtMs(bucket.resetsAt, label);
    return this.#readingStillCurrent(receivedAtMs, nowMs);
  }

  /**
   * A fact with no reset time says nothing about when it ends, so it holds only
   * until the next scheduled reading would have arrived after it was received.
   * An exhausted window with none, read through a cache whose later reads
   * failed, otherwise held every run with no retry time until a person's Chat
   * turn.
   */
  #readingStillCurrent(receivedAtMs: number, nowMs: number): boolean {
    const due = this.#options.nextReadingDueMs;
    return due === undefined || nowMs < receivedAtMs + due;
  }

  #resetsAtMs(resetsAt: string, label: string): number {
    const resetsAtMs = Date.parse(resetsAt);
    if (!Number.isSafeInteger(resetsAtMs)) {
      return reject("invalid-configuration", `${label} reset time is invalid.`);
    }
    return resetsAtMs;
  }

  #validateAdmission(
    value: unknown,
    expectedEnforcement: "fine-grained" | "observable-turn-only",
  ): SchedulerCapacityAdmission {
    if (typeof value !== "object" || value === null) {
      return reject("invalid-configuration", "Capacity policy returned a malformed admission.");
    }
    const admission = value as Record<string, unknown>;
    if (admission.status !== "admitted" && admission.status !== "waiting") {
      return reject("invalid-configuration", "Capacity policy returned an unsupported status.");
    }
    if (
      admission.enforcement !== "fine-grained" &&
      admission.enforcement !== "observable-turn-only"
    ) {
      return reject(
        "invalid-configuration",
        "Capacity policy returned an unsupported enforcement label.",
      );
    }
    if (admission.enforcement !== expectedEnforcement) {
      return reject(
        "invalid-configuration",
        "Capacity policy returned a contradictory enforcement label.",
      );
    }
    if (!Array.isArray(admission.unavailable)) {
      return reject("invalid-configuration", "Capacity policy omitted unavailable facts.");
    }
    const unavailable = admission.unavailable as Array<unknown>;
    if (
      unavailable.some((fact) => !UNAVAILABLE_FACTS.has(fact as string)) ||
      new Set(unavailable).size !== unavailable.length
    ) {
      return reject("invalid-configuration", "Capacity policy returned invalid unavailable facts.");
    }
    if (admission.status === "waiting") {
      if (!WAITING_REASONS.has(admission.reason as string)) {
        return reject("invalid-configuration", "Capacity policy returned an unsupported wait.");
      }
      if (
        admission.notBeforeMs !== undefined &&
        (!Number.isSafeInteger(admission.notBeforeMs) || (admission.notBeforeMs as number) < 0)
      ) {
        return reject("invalid-configuration", "Capacity policy returned invalid wait timing.");
      }
    } else if (admission.reason !== undefined || admission.notBeforeMs !== undefined) {
      return reject("invalid-configuration", "Admitted capacity cannot include wait metadata.");
    }
    return value as SchedulerCapacityAdmission;
  }

  #notifyCapacityFreed(providerInstanceId: ProviderInstanceId): void {
    for (const listener of Array.from(this.#capacityFreedListeners)) listener(providerInstanceId);
  }

  /**
   * Forgets ended work that holds no slot and counts toward no allowance: a
   * withdrawn request, work returned before it started, ended work that newer
   * provider facts stopped counting, and ended work that no bucket the provider
   * reports still counts (its window has reset, or the provider reports no
   * buckets). Such a record changes no admission,
   * and nothing else removed it, so a routine run that withdrew and offered a
   * fresh request on every pass left thousands behind a day. It runs when the
   * next request arrives rather than at the end itself, so a repeated end
   * signal for the same work still gets the same answer until then; after it,
   * a repeated `recordTerminal` or `releaseUnstarted`, or a late `reconcile`,
   * is refused as `unknown-reservation`.
   */
  #forgetEnded(): void {
    const nowMs = this.#now();
    for (const [reservationId, record] of this.#reservations) {
      if (record.concurrent) continue;
      const state = record.reservation.state;
      if (state !== "released" && state !== "reconciled" && state !== "ambiguous") continue;
      if (record.countsCapacity && this.#stillCounted(record, nowMs)) continue;
      this.#reservations.delete(reservationId);
    }
  }

  /**
   * Whether an ended record still counts in a bucket the provider reports. A
   * bucket the provider does not report is not enforced, and newer facts stop
   * counting ended work anyway, so a record counted only there changes nothing.
   */
  #stillCounted(record: ReservationRecord, nowMs: number): boolean {
    const provider = this.#providers.get(record.request.providerInstanceId);
    if (provider === undefined) return true;
    const limits = provider.facts.limits;
    return (
      this.#bucketHolds(limits.requests, provider.receivedAtMs, nowMs, "Request bucket") ||
      this.#bucketHolds(limits.tokens, provider.receivedAtMs, nowMs, "Token bucket")
    );
  }

  #removeQueued(record: ReservationRecord): void {
    const provider = this.#providers.get(record.request.providerInstanceId);
    if (provider === undefined) return;
    provider.queue = provider.queue.filter(
      (entry) => entry.reservationId !== record.request.reservationId,
    );
  }

  #knownReservation(reservationId: CapacityReservationId): ReservationRecord {
    const record = this.#reservations.get(reservationId);
    if (record === undefined) {
      reject("unknown-reservation", `Unknown capacity reservation ${reservationId}.`);
    }
    return record;
  }

  #claimSequence(): number {
    const sequence = this.#nextSequence;
    this.#nextSequence = this.#checkedAdd(this.#nextSequence, 1, "Queue sequence");
    return sequence;
  }

  #checkedAdd(left: number, right: number, label: string): number {
    const result = safeNonNegative(left, label) + safeNonNegative(right, label);
    if (!Number.isSafeInteger(result)) reject("unsafe-arithmetic", `${label} overflowed.`);
    return result;
  }

  #now(): number {
    const value = this.#options.now();
    return safeNonNegative(value, "Clock value");
  }

  #rejectImpossibleDemand(request: CapacityWorkRequest, limits: ProviderServiceLimits): void {
    if (limits.requests.status === "available" && request.requests > limits.requests.limit) {
      reject("unschedulable-demand", "Requested capacity exceeds the provider request limit.");
    }
    if (limits.tokens.status === "available" && request.estimatedTokens > limits.tokens.limit) {
      reject("unschedulable-demand", "Estimated tokens exceed the provider token limit.");
    }
  }

  #unavailable(limits: ProviderServiceLimits): ReadonlyArray<SchedulerUnavailableCapacityFact> {
    const unavailable: Array<SchedulerUnavailableCapacityFact> = [];
    if (limits.requests.status === "unavailable") unavailable.push("requests");
    if (limits.tokens.status === "unavailable") unavailable.push("tokens");
    if (limits.concurrency.status === "unavailable") unavailable.push("concurrency");
    if (limits.quota === "unavailable" || limits.quota === "unknown") unavailable.push("quota");
    return unavailable;
  }
}
