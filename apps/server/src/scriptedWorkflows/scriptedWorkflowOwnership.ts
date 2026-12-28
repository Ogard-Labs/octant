import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ScriptedWorkflowFenceCause,
  ScriptedWorkflowRefusalPhase,
  ScriptedWorkflowRefusedCause,
} from "@octant/contracts/scripted-workflows";
import {
  firstScriptedWorkflowFenceCause,
  hasScriptedWorkflowDeadlinePassed,
  isScriptedWorkflowRevoked,
  openScriptedWorkflowStep,
  type ScriptedWorkflowFoldedRun,
} from "@octant/domain/scripted-workflow-policy";
import {
  scriptedWorkflowAttemptThreadId,
  type ScriptedWorkflowEventStore,
} from "./scriptedWorkflowEventStore";
import type { ScriptedWorkflowProjection } from "./scriptedWorkflowProjection";

/** One claim of one slot of one attempt of one step. */
export interface ScriptedWorkflowClaimRef {
  readonly runId: string;
  readonly seq: number;
  readonly attempt: number;
  readonly slot: string;
  readonly claim: number;
}

export type ScriptedWorkflowLiveFacts = "hold" | "plan-mode" | "thread-changed" | "authority";

/**
 * The workflow policy the engine consults. Layer A injects it; the real one
 * reads the Workflows switch, the platform, the approved snapshot's live
 * facts and the person's settings. Every method is synchronous, because the
 * fence answers inside the receiving service's own admission.
 */
export interface ScriptedWorkflowPolicy {
  /** Workflows is on and the platform is supported. Off suspends every run. */
  readonly switchedOn: () => boolean;
  /**
   * The approved snapshot's live facts, for this run and, when given, this
   * claim's thread. `phase` is the fence's; the claim's own check passes none.
   */
  readonly liveFacts: (
    run: ScriptedWorkflowFoldedRun,
    claim?: ScriptedWorkflowClaimRef,
    phase?: ScriptedWorkflowRefusalPhase,
  ) => ScriptedWorkflowLiveFacts;
  /** For a continuation slot: the predecessor rule, at the phase the receiver names. */
  readonly predecessorHolds?: (
    run: ScriptedWorkflowFoldedRun,
    claim: ScriptedWorkflowClaimRef,
    phase: "before-acceptance" | "after-acceptance",
  ) => boolean;
  /** For a run marked as holding outside content: the thread's ingestion receipt is recorded. */
  readonly ingestionRecorded?: (
    run: ScriptedWorkflowFoldedRun,
    claim: ScriptedWorkflowClaimRef,
  ) => boolean;
  /** The provider's personal sign-in refuses unattended turns for this run's agent steps. */
  readonly refusesUnattended?: (run: ScriptedWorkflowFoldedRun) => boolean;
  readonly limits: () => {
    readonly activeRuns: number;
    readonly stepsPerRun: number;
    /** The highest value the step setting may take; at it, a `limit` pause on steps offers Cancel. */
    readonly stepsMaximum: number;
    readonly agentTurnsPerRun: number;
    /** The highest value the agent-turn setting may take; at it, a `limit` pause offers Cancel. */
    readonly agentTurnsMaximum: number;
  };
  readonly resumeAtResetByDefault: () => boolean;
  /** Root runs of this workflow allowed at once (`concurrency`, 1–16). */
  readonly concurrency: (definitionId: string) => number;
}

export type ScriptedWorkflowFenceAnswer =
  | { readonly status: "current" }
  | { readonly status: "refused"; readonly cause: ScriptedWorkflowRefusedCause }
  /** Refused, but the refusal could not be journaled; the receiver refuses all the same. */
  | { readonly status: "refused-unrecorded"; readonly cause: ScriptedWorkflowRefusedCause };

export type ScriptedWorkflowTurnOwnership = "owned" | "released" | "not-owned";

export type ScriptedWorkflowTurnIdentityQuery =
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly requestId?: string;
      readonly turnId?: string;
    }
  | { readonly mode: typeof THREAD_ROUTE.checkout; readonly operationId: string };

/** Who owns a turn, with the owning run's id and workflow name when a run does. */
export type ScriptedWorkflowTurnOwner =
  | { readonly status: "owned"; readonly runId: string; readonly workflow: string }
  | { readonly status: "released" }
  | { readonly status: "not-owned" };

/**
 * Who owns a turn, read from the workflow projection alone: `owned` for a
 * claimed identity of a run that exists, `released` for one a purge released
 * on a surviving thread, else `not-owned`. It reads the journal's projection
 * and needs no engine running, so every continuation path on the host asks
 * it, and it holds across a second crash.
 */
export function scriptedWorkflowTurnOwner(
  projection: ScriptedWorkflowProjection,
  identity: ScriptedWorkflowTurnIdentityQuery,
  threadId?: string,
): ScriptedWorkflowTurnOwner {
  const runId =
    identity.mode === THREAD_ROUTE.checkout
      ? projection.ownerOf(`checkout-operation:${identity.operationId}`)
      : ((identity.requestId === undefined
          ? undefined
          : projection.ownerOf(`folder-request:${identity.requestId}`)) ??
        (identity.turnId === undefined
          ? undefined
          : projection.ownerOf(`folder-turn:${identity.turnId}`)));
  if (runId !== undefined) {
    return {
      status: "owned",
      runId,
      workflow: String(projection.run(runId)?.started.workflow ?? "a workflow"),
    };
  }
  if (threadId !== undefined) {
    const released = projection
      .releasedTurnsOn(threadId)
      .some((turn) =>
        turn.mode === THREAD_ROUTE.checkout
          ? identity.mode === THREAD_ROUTE.checkout && turn.operationId === identity.operationId
          : identity.mode === THREAD_ROUTE.folder &&
            (turn.requestId === identity.requestId || turn.turnId === identity.turnId),
      );
    if (released) return { status: "released" };
  }
  return { status: "not-owned" };
}

/** What a purge erases: one thread, with the runs it owns, or a whole Project. */
export type ScriptedWorkflowErasureScope =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "project"; readonly projectId: string };

export interface ScriptedWorkflowOwnershipOptions {
  readonly store: ScriptedWorkflowEventStore;
  readonly policy: ScriptedWorkflowPolicy;
}

/**
 * Who owns a turn, the fence every send passes, and the erasure barrier.
 * The fence reads the journal's projection synchronously and journals a
 * refusal before it answers, so a crash after the answer reads as that
 * refusal, with its cause and phase.
 */
export class ScriptedWorkflowOwnership {
  readonly #store: ScriptedWorkflowEventStore;
  readonly #policy: ScriptedWorkflowPolicy;
  /** Barriers held over Projects and threads, counted: two purges may hold one at once. */
  readonly #erasingProjects = new Map<string, number>();
  readonly #erasingThreads = new Map<string, number>();

  constructor(options: ScriptedWorkflowOwnershipOptions) {
    this.#store = options.store;
    this.#policy = options.policy;
  }

  /**
   * `owned` for a claimed identity of a run that exists, `released` for one a
   * purge released on a surviving thread, else `not-owned`. Every
   * continuation path asks before it continues or resumes a turn.
   */
  ownsTurn(
    identity: ScriptedWorkflowTurnIdentityQuery,
    threadId?: string,
  ): ScriptedWorkflowTurnOwnership {
    return scriptedWorkflowTurnOwner(this.#store.projection, identity, threadId).status;
  }

  /**
   * Raises the erasure barrier over a scope, in memory only, so a crash lifts
   * it. Until the returned release runs, the scope refuses every start,
   * claim and worker message, and the fence answers `erasing`. Releasing
   * twice releases once.
   */
  raiseBarrier(scope: ScriptedWorkflowErasureScope): () => void {
    const held = scope.kind === "project" ? this.#erasingProjects : this.#erasingThreads;
    const key = scope.kind === "project" ? scope.projectId : scope.threadId;
    held.set(key, (held.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = (held.get(key) ?? 1) - 1;
      if (count <= 0) held.delete(key);
      else held.set(key, count);
    };
  }

  isErasing(projectId: string): boolean {
    return this.#erasingProjects.has(projectId);
  }

  isThreadErasing(threadId: string): boolean {
    return this.#erasingThreads.has(threadId);
  }

  /**
   * A start in this Project, from this owner thread, lands inside a barrier.
   * A run started there now would be created under the purge's feet.
   */
  refusesStart(projectId: string, ownerThreadId?: string): boolean {
    return (
      this.isErasing(projectId) ||
      (ownerThreadId !== undefined && this.isThreadErasing(ownerThreadId))
    );
  }

  /** The run's Project, or the thread that owns its tree, is being erased. */
  erasingRun(run: ScriptedWorkflowFoldedRun): boolean {
    if (this.isErasing(String(run.started.projectId))) return true;
    let current: ScriptedWorkflowFoldedRun | undefined = run;
    for (let depth = 0; current !== undefined && depth <= 17; depth += 1) {
      const owner = current.started.ownerThreadId;
      if (owner !== undefined && this.isThreadErasing(String(owner))) return true;
      const parentId: string | undefined =
        current.started.parentRunId === undefined ? undefined : String(current.started.parentRunId);
      current = parentId === undefined ? undefined : this.#store.readRun(parentId);
    }
    return false;
  }

  /**
   * Revoked: the run's own authorization epoch, or an ancestor's, is older
   * than its definition's, or a definition is gone. A child holds no epoch of
   * its own against its parent's, so disabling a parent revokes the children
   * it admitted, and reauthorizing the parent lifts it again.
   */
  revoked(run: ScriptedWorkflowFoldedRun): boolean {
    let current: ScriptedWorkflowFoldedRun | undefined = run;
    for (let depth = 0; current !== undefined && depth <= 17; depth += 1) {
      const definition = this.#store.projection.definition(String(current.started.definitionId));
      if (isScriptedWorkflowRevoked(current.authorizationEpoch, definition?.epoch)) return true;
      const parentId: string | undefined =
        current.started.parentRunId === undefined ? undefined : String(current.started.parentRunId);
      current = parentId === undefined ? undefined : this.#store.readRun(parentId);
    }
    return false;
  }

  /**
   * Revoked only because an ancestor's epoch is stale: the run's own definition
   * is present and its own epoch current, so reauthorizing the run cannot lift it.
   */
  revokedThroughAncestorOnly(run: ScriptedWorkflowFoldedRun): boolean {
    const definition = this.#store.projection.definition(String(run.started.definitionId));
    return (
      definition !== undefined &&
      !isScriptedWorkflowRevoked(run.authorizationEpoch, definition.epoch) &&
      this.revoked(run)
    );
  }

  /** The thread this attempt runs on is being erased, though its run is outside the purge. */
  attemptThreadErasing(run: ScriptedWorkflowFoldedRun, seq: number, attempt: number): boolean {
    if (this.#erasingThreads.size === 0) return false;
    const threadId = scriptedWorkflowAttemptThreadId(
      this.#store.projection,
      run.runId,
      seq,
      attempt,
    );
    return threadId !== undefined && this.isThreadErasing(threadId);
  }

  /**
   * The fence. Work calls it at admission, before spend admission and its
   * acceptance record, and again in preparation, before its provider request.
   * A new checkout thread calls it at creation as well: before the call to Code
   * and at Code's creation boundary, when the thread does not exist yet. So
   * at creation it leaves out the ingestion receipt, and the live facts leave
   * out the thread's plan mode and its changes; admission checks them on the
   * created thread. Any read error answers false.
   */
  admissionCurrent(
    claim: ScriptedWorkflowClaimRef,
    phase: ScriptedWorkflowRefusalPhase,
  ): ScriptedWorkflowFenceAnswer {
    let cause: ScriptedWorkflowFenceCause | undefined;
    try {
      cause = this.fenceCause(claim, phase);
    } catch {
      return { status: "refused-unrecorded", cause: "authority" };
    }
    if (cause === undefined) return { status: "current" };
    return this.#record(claim, cause, phase, "fence");
  }

  /** The spend ceiling's refusal of a claimed send, journaled before Work answers it. */
  recordRefusal(
    claim: ScriptedWorkflowClaimRef,
    cause: "spend-ceiling" | "authority",
  ): ScriptedWorkflowFenceAnswer {
    return this.#record(claim, cause, "admission", "receiver");
  }

  /**
   * The first fence condition that fails for this claim now; undefined when it
   * is current. `receiptAssumed` leaves out the ingestion receipt, so the
   * receipt's recorder can ask whether every other condition holds before it
   * writes to the thread.
   */
  fenceCause(
    claim: ScriptedWorkflowClaimRef,
    phase: ScriptedWorkflowRefusalPhase,
    options: { readonly receiptAssumed?: boolean } = {},
  ): ScriptedWorkflowFenceCause | undefined {
    const run = this.#store.readRun(claim.runId);
    if (run === undefined) return "cancelled";
    const open = openScriptedWorkflowStep(run);
    const latest = open?.attempt.claims.at(-1);
    const current =
      open !== undefined &&
      open.step.seq === claim.seq &&
      open.attempt.attempt === claim.attempt &&
      latest !== undefined &&
      latest.slot === claim.slot &&
      latest.claim === claim.claim;
    const continuation = claim.slot.startsWith("continuation-");
    const facts = this.#policy.liveFacts(run, claim, phase);
    return firstScriptedWorkflowFenceCause({
      cancelledOrEnded: this.#cancelledOrEnded(run),
      currentClaim: current,
      ...(continuation
        ? {
            predecessorHolds:
              this.#policy.predecessorHolds?.(
                run,
                claim,
                // Creation comes before admission, so it is before acceptance too.
                phase === "preparation" ? "after-acceptance" : "before-acceptance",
              ) ?? true,
          }
        : {}),
      deadlinePassed: hasScriptedWorkflowDeadlinePassed(this.#store.now(), open?.attempt.deadline),
      epochCurrent: !this.revoked(run),
      switchedOn: this.#policy.switchedOn(),
      erasing: this.erasingRun(run) || this.attemptThreadErasing(run, claim.seq, claim.attempt),
      // The receipt needs the thread, which does not exist before creation.
      ...(run.outsideContent && phase !== "creation" && options.receiptAssumed !== true
        ? { ingestionRecorded: this.#policy.ingestionRecorded?.(run, claim) ?? false }
        : {}),
      planMode: facts === "plan-mode",
      threadChanged: facts === "thread-changed",
      authorityHolds: facts === "hold" || facts === "plan-mode" || facts === "thread-changed",
    });
  }

  #cancelledOrEnded(run: ScriptedWorkflowFoldedRun): boolean {
    let current: ScriptedWorkflowFoldedRun | undefined = run;
    for (let depth = 0; current !== undefined && depth <= 17; depth += 1) {
      if (current.cancel !== undefined || current.ended !== undefined) return true;
      const parentId: string | undefined =
        current.started.parentRunId === undefined ? undefined : String(current.started.parentRunId);
      current = parentId === undefined ? undefined : this.#store.readRun(parentId);
    }
    return false;
  }

  #record(
    ref: ScriptedWorkflowClaimRef,
    cause: ScriptedWorkflowRefusedCause,
    phase: ScriptedWorkflowRefusalPhase,
    by: "fence" | "receiver",
  ): ScriptedWorkflowFenceAnswer {
    try {
      return this.#store.transaction(() => {
        const run = this.#store.readRun(ref.runId);
        const claim = run?.steps[ref.seq - 1]?.attempts
          .find((attempt) => attempt.attempt === ref.attempt)
          ?.claims.find(
            (candidate) => candidate.slot === ref.slot && candidate.claim === ref.claim,
          );
        if (run === undefined || claim === undefined) {
          return { status: "refused-unrecorded" as const, cause };
        }
        // At most one refusal per claim: a second refusal answers the first.
        if (claim.refused !== undefined)
          return { status: "refused" as const, cause: claim.refused.cause };
        this.#store.appendRun(run, [
          { name: "launch-refused", payload: { ...withoutRun(ref), cause, phase, by } },
        ]);
        return { status: "refused" as const, cause };
      });
    } catch {
      return { status: "refused-unrecorded", cause };
    }
  }
}

function withoutRun(ref: ScriptedWorkflowClaimRef) {
  return { seq: ref.seq, attempt: ref.attempt, slot: ref.slot, claim: ref.claim };
}
