import {
  decodeUtcTimestamp,
  nativeHarnessSlotCandidateKey,
  type CoordinatorModelRoleChoice,
  type NativeHarnessCandidateRejectionReason,
  type NativeHarnessJob,
  type NativeHarnessRouteDecision,
  type NativeHarnessRouteFailureReason,
  type NativeHarnessSlotCandidate,
  type NativeHarnessSlotId,
  type ProjectId,
} from "@octant/contracts";
import {
  nativeHarnessSlotIdForJob,
  resolveNativeHarnessRoute,
  type NativeHarnessCandidateFacts,
} from "@octant/domain";
import type { NativeHarnessRoutingStore } from "./nativeHarnessRoutingStore";

const DEFAULT_COOLDOWN_MS = 60_000;
const CIRCUIT_FAILURES = 5;
const CIRCUIT_WINDOW_MS = 60_000;
const CIRCUIT_OPEN_MS = 60_000;

export interface NativeHarnessRouterOptions {
  readonly store: Pick<NativeHarnessRoutingStore, "host" | "projectOverride">;
  /** Whether the candidate is ready for a model call the harness makes itself. */
  readonly isReady: (candidate: NativeHarnessSlotCandidate) => boolean;
  /** Whether the harness itself can run the candidate (a role may list any provider's model). */
  readonly canRunInHarness?: (candidate: NativeHarnessSlotCandidate) => boolean;
  readonly now?: () => number;
}

/**
 * How a caller that does not run the chosen model in the harness judges a
 * candidate. A helper is a managed child run on its own provider's runtime,
 * so its delegation judges each candidate as it judges a model the agent
 * names.
 */
export interface NativeHarnessOwnRuntimeJudgment {
  /** Why this caller cannot run the candidate, journaled with it; empty when it can. */
  readonly refusals: (
    candidate: NativeHarnessSlotCandidate,
  ) => ReadonlyArray<NativeHarnessCandidateRejectionReason>;
}

interface Cooldown {
  readonly reason: NativeHarnessRouteFailureReason;
  readonly untilMs: number;
}

/**
 * Resolves each job's model call from the configured slots and remembers what
 * the failure chain learned: a candidate that just failed sits out for a
 * cooldown and the chain reverts to the primary when it expires, and a slot
 * that keeps failing trips a breaker so a tight retry loop cannot burn the
 * whole chain at full price.
 */
export class NativeHarnessRouter {
  readonly #options: NativeHarnessRouterOptions;
  readonly #cooldowns = new Map<string, Cooldown>();
  readonly #failures = new Map<string, number[]>();
  readonly #circuits = new Map<string, number>();

  constructor(options: NativeHarnessRouterOptions) {
    this.#options = options;
  }

  resolve(input: {
    readonly job: NativeHarnessJob;
    /**
     * The model role a helper named, walked in place of the role its job is
     * bound to. The walk is the same: a coordinator's own list for the role,
     * then the Project's, then Settings', the role's breaker and its two
     * choices.
     */
    readonly modelRole?: NativeHarnessSlotId;
    readonly projectId?: ProjectId | undefined;
    /**
     * The roles a coordinator chose its own models for, read before the
     * Project's. A caller passes them for a coordinator's own call and for a
     * call by a worker it started, from the host's record of the thread.
     */
    readonly coordinator?: ReadonlyArray<CoordinatorModelRoleChoice> | undefined;
    /**
     * Set by a caller that runs the chosen candidate on that candidate's own
     * provider runtime, not in the harness. Its judgment stands in for the
     * harness's own two checks, `isReady` and `canRunInHarness`, which ask
     * what the harness can run, so a model of any provider may be chosen.
     * Absent, the harness runs the candidate itself and steps past one it
     * cannot run. Cooldowns, the slot's breaker and the role's two choices
     * apply to every caller.
     */
    readonly ownRuntime?: NativeHarnessOwnRuntimeJudgment;
    /**
     * Current authorized parent, used when neither role nor default slot
     * exists, and alone under `parentOnly`.
     */
    readonly inheritParent?: NativeHarnessSlotCandidate;
    /**
     * Set with `inheritParent` by a caller whose thread model roles do not
     * apply to: a helper of a thread a person started, while that person keeps
     * such helpers on the thread's model. No role is walked, and no role's
     * breaker or choices are read, since the role chooses nothing: the parent
     * is judged and chosen, or refused with its reason. Without a parent
     * nothing can run the call.
     */
    readonly parentOnly?: boolean;
    /** Whether the person confirmed using a role whose `askBeforeUsing` flag is on. */
    readonly approved?: boolean;
    /** True when resolving a fallback for a model that stopped mid-run. */
    readonly fallbackOnly?: boolean;
  }): NativeHarnessRouteDecision {
    const nowMs = this.#now();
    const override =
      input.projectId === undefined
        ? undefined
        : this.#options.store.projectOverride(input.projectId);
    const now = decodeUtcTimestamp(new Date(nowMs).toISOString());
    const { ownRuntime } = input;
    const facts = (candidate: NativeHarnessSlotCandidate): NativeHarnessCandidateFacts => {
      const cooldown = this.#cooldowns.get(nativeHarnessSlotCandidateKey(candidate));
      const active = cooldown !== undefined && cooldown.untilMs > nowMs;
      return {
        ...(ownRuntime === undefined
          ? {
              ready: this.#options.isReady(candidate),
              harnessRunnable: this.#options.canRunInHarness?.(candidate) ?? true,
            }
          : { ready: true, refusals: ownRuntime.refusals(candidate) }),
        ...(active
          ? {
              coolingDown: {
                reason: cooldown.reason,
                until: decodeUtcTimestamp(new Date(cooldown.untilMs).toISOString()),
              },
            }
          : {}),
      };
    };
    const circuitOpen = (slotId: NativeHarnessSlotId) =>
      (this.#circuits.get(String(slotId)) ?? 0) > nowMs;
    const host = this.#options.store.host().configuration;
    const project = override === undefined ? {} : { project: override.configuration };
    const parent = input.inheritParent;
    const base = { job: input.job, decidedAt: now } as const;
    /** The parent as this call's model in place of `slotId`'s role, or why it cannot be. */
    const inherited = (
      candidate: NativeHarnessSlotCandidate,
      slotId: NativeHarnessSlotId,
    ): NativeHarnessRouteDecision => {
      const parentFacts = facts(candidate);
      const parentReasons: NativeHarnessCandidateRejectionReason[] = [];
      if (parentFacts.harnessRunnable === false) parentReasons.push("not-harness-runnable");
      parentReasons.push(...(parentFacts.refusals ?? []));
      if (!parentFacts.ready || parentFacts.coolingDown !== undefined)
        parentReasons.push("provider-not-ready");
      if (parentReasons.length > 0)
        return {
          ...base,
          kind: "unroutable",
          slotId,
          reason: "no-eligible-candidate",
          rejected: [{ candidate, reasons: [...new Set(parentReasons)] }],
        };
      return {
        ...base,
        kind: "inherited-parent",
        requestedSlotId: slotId,
        candidate,
        rejected: [],
      };
    };
    if (input.parentOnly === true) {
      const slotId =
        input.modelRole ?? nativeHarnessSlotIdForJob({ job: input.job, host, ...project });
      return parent === undefined
        ? { ...base, kind: "unroutable", slotId, reason: "slot-empty", rejected: [] }
        : inherited(parent, slotId);
    }
    const decision = resolveNativeHarnessRoute({
      job: input.job,
      ...(input.modelRole === undefined ? {} : { modelRole: input.modelRole }),
      host,
      ...project,
      ...(input.coordinator === undefined ? {} : { coordinator: input.coordinator }),
      ...(input.approved === undefined ? {} : { approved: input.approved }),
      ...(input.fallbackOnly === undefined ? {} : { fallbackOnly: input.fallbackOnly }),
      facts,
      circuitOpen,
      now,
    });
    // A configured slot that failed must never escape its policy or breaker
    // through the parent. Only absent slots preserve implicit parent routing.
    if (parent === undefined || decision.kind !== "unroutable" || decision.reason !== "slot-empty")
      return decision;
    if (circuitOpen(decision.slotId)) return { ...decision, reason: "circuit-open" };
    return inherited(parent, decision.slotId);
  }

  /** A failure the chain should step around, with the reason the model sees. */
  reportFailure(input: {
    readonly slotId: NativeHarnessSlotId;
    readonly candidate: NativeHarnessSlotCandidate;
    readonly reason: NativeHarnessRouteFailureReason;
    readonly retryAfterMs?: number;
  }): void {
    const nowMs = this.#now();
    this.#cooldowns.set(nativeHarnessSlotCandidateKey(input.candidate), {
      reason: input.reason,
      untilMs: nowMs + Math.max(1_000, input.retryAfterMs ?? DEFAULT_COOLDOWN_MS),
    });
    const key = String(input.slotId);
    const recent = (this.#failures.get(key) ?? []).filter((at) => at > nowMs - CIRCUIT_WINDOW_MS);
    recent.push(nowMs);
    this.#failures.set(key, recent);
    if (recent.length >= CIRCUIT_FAILURES) {
      this.#circuits.set(key, nowMs + CIRCUIT_OPEN_MS);
      this.#failures.set(key, []);
    }
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}
