import { THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import type {
  AgentRun,
  AgentRunAuthority,
  AgentRunConcurrency,
  AgentRunCommand,
  AgentRunCommandResult,
  AgentRunId,
  AgentRunParentThreadId,
  AgentRunWorkspaceReceipt,
  AgentRunResultEvidence,
} from "@octant/contracts";
import { DEFAULT_AGENT_RUN_CONCURRENCY, MAX_AGENT_RUN_RESULT_CHARACTERS } from "@octant/contracts";
import {
  agentRunExecutionRank,
  agentRunPoolRouteWaitingReason,
  agentRunResultReference,
  effectiveAgentRunExecutionTarget,
  isAgentRunTerminalStatus,
  AGENT_RUN_DEPENDENCY_WAITING_REASON,
  AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS,
  AGENT_RUN_CAPACITY_WAITING_REASON,
  AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
  agentRunProviderSlotWaitExpired,
  decideAgentRunDependencies,
} from "@octant/domain";
import type {
  AgentRunPersistenceService,
  RequestAgentRunInput,
} from "./agentRunPersistenceService";
import {
  AgentRunSessionError,
  type AgentRunSessionOutcome,
  type AgentRunPreparedResume,
  type AgentRunResumeReadiness,
} from "./agentRunSessionPort";

const MAX_RECOVERY_REASON_CHARACTERS = 1_024;

export type AgentRunOrchestrationFailureReason =
  | "workspace-denied"
  | "authority-drift"
  | "capacity-queued"
  | "not-found"
  | "unsupported";

export class AgentRunOrchestrationError extends Error {
  override readonly name = "AgentRunOrchestrationError";
  constructor(
    readonly reason: AgentRunOrchestrationFailureReason,
    message: string,
  ) {
    super(message);
  }
}

export interface AgentRunCapacityPort {
  readonly tryReserve: (input: {
    readonly runId: AgentRunId;
    readonly providerInstanceId: string;
    readonly parentThreadId: AgentRunParentThreadId;
  }) =>
    | { readonly status: "reserved"; readonly reservationId: string }
    | {
        readonly status: "queued";
        readonly reason: string;
        /** Which limit is full: the whole app's, or only this thread's. */
        readonly scope: "host" | "thread";
      };
  readonly release: (reservationId: string) => void;
}

export interface AgentRunWorktreePort {
  readonly isVerifiedIsolation: (
    workspace: Extract<AgentRunWorkspaceReceipt, { kind: typeof THREAD_WORKSPACE.checkout }>,
  ) => boolean;
  readonly isParentCheckout: (
    workspace: Extract<AgentRunWorkspaceReceipt, { kind: typeof THREAD_WORKSPACE.checkout }>,
  ) => boolean;
}

export interface AgentRunWorkBindingPort {
  readonly isCurrent: (
    workspace: Extract<AgentRunWorkspaceReceipt, { kind: typeof THREAD_WORKSPACE.folder }>,
  ) => boolean;
}

export interface AgentRunApprovalPort {
  readonly isCurrent: (input: {
    readonly runId: AgentRunId;
    readonly authority: AgentRunAuthority;
  }) => boolean;
}

export interface AgentRunProcessSupervisorPort {
  readonly checkResume?: (
    run: AgentRun,
  ) => AgentRunResumeReadiness | Promise<AgentRunResumeReadiness>;
  readonly prepareResume?: (
    run: AgentRun,
    input?: { readonly message?: string; readonly ownerWindowId?: string },
  ) => AgentRunPreparedResume | undefined;
  /** Reserves what a fresh child needs without starting it; absent means start reserves it. */
  readonly prepareStart?: (
    run: AgentRun,
    input?: { readonly ownerWindowId?: string },
  ) => AgentRunPreparedResume | undefined;
  readonly start: (run: AgentRun, input?: { readonly ownerWindowId?: string }) => unknown;
  /** Continues a saved provider conversation; absent means only explicit fresh retry is available. */
  readonly resume?: (
    run: AgentRun,
    input?: { readonly message?: string; readonly ownerWindowId?: string },
  ) => unknown;
  readonly stop: (runId: AgentRunId) => Promise<void>;
  readonly reconcile?: () => Promise<void>;
  readonly subscribeToProcessDeath?: (listener: (runId: AgentRunId) => void) => () => void;
  /**
   * Deliver a steering instruction to a live child. Absent or returning
   * `unsupported` means this host cannot steer that execution kind.
   */
  readonly steer?: (input: {
    readonly runId: AgentRunId;
    readonly message: string;
    readonly source?: "person" | "lead";
  }) => Promise<"steered" | "unsupported">;
}

export interface AgentRunParentSessionPort {
  /** Whether the parent thread's session starts nothing new until a person resumes it. */
  readonly isHeld: (parentThreadId: AgentRunParentThreadId) => boolean;
}

export interface AgentRunParentAuthorityPort {
  /**
   * The parent's grant as it stands now, or `undefined` when the parent no
   * longer lets a child start (tainted, archived, helpers off, no grant). Read
   * for a child that starts by itself, with no request to carry a grant.
   */
  readonly current: (run: AgentRun) => AgentRunAuthority | undefined;
}

export interface AgentRunOrchestrationServiceOptions {
  readonly persistence: AgentRunPersistenceService;
  readonly capacity: AgentRunCapacityPort;
  readonly worktree: AgentRunWorktreePort;
  readonly workBinding?: AgentRunWorkBindingPort;
  readonly approvals: AgentRunApprovalPort;
  readonly processes?: AgentRunProcessSupervisorPort;
  readonly parentSessions?: AgentRunParentSessionPort;
  /** Without it a child waiting for a provider slot is ended, never started on a stale grant. */
  readonly parentAuthority?: AgentRunParentAuthorityPort;
  /**
   * The person's setting for how long a helper waits for a full provider,
   * read at each check so a change applies to helpers already waiting.
   */
  readonly providerSlotWaitLimitMs?: () => number;
  /**
   * Called when an in-memory wait state changes without journaling an event
   * (such as lifting a restart hold on a child that still waits on siblings),
   * so Active work refreshes at once.
   */
  readonly onWaitStateChanged?: () => void;
}

export interface AdmitAgentRunInput {
  readonly command: Extract<AgentRunCommand, { kind: "request-agent-run" }>;
  readonly parentAuthority: AgentRunAuthority;
  readonly projectCeiling?: AgentRunAuthority;
  readonly globalCeiling?: AgentRunAuthority;
  readonly confirmed: boolean;
  readonly liveAuthority: AgentRunAuthority;
  readonly coordinatorScopeOrigin?: RequestAgentRunInput["coordinatorScopeOrigin"];
}

/**
 * Server orchestration over AgentRun persistence: workspace isolation checks,
 * live authority revalidation, capacity reservation/queueing, and leaf-first
 * cancellation. Provider process spawn remains outside this seam.
 */
export class AgentRunOrchestrationService {
  readonly #persistence: AgentRunPersistenceService;
  readonly #capacity: AgentRunCapacityPort;
  readonly #worktree: AgentRunWorktreePort;
  readonly #workBinding: AgentRunWorkBindingPort | undefined;
  readonly #approvals: AgentRunApprovalPort;
  readonly #processes: AgentRunProcessSupervisorPort | undefined;
  readonly #parentSessions: AgentRunParentSessionPort | undefined;
  readonly #parentAuthority: AgentRunParentAuthorityPort | undefined;
  readonly #providerSlotWaitLimitMs: () => number;
  readonly #onWaitStateChanged: (() => void) | undefined;
  readonly #reservations = new Map<AgentRunId, string>();
  /**
   * Runs already parked on their dependencies when this service was built,
   * which is host boot. A restart never resumes work on its own, so their
   * graph settling does not start them: a person resuming the run, or its
   * parent's harness session, lets them go. Rebuilt the same way at every
   * boot, so it needs no journal of its own.
   */
  readonly #heldSinceRestart = new Set<AgentRunId>();
  /**
   * Runs whose settled session outcome this service durably recorded. A run is
   * added only once an append succeeded: the marker suppresses the death the
   * supervisor publishes right after a settlement, so claiming membership for a
   * settlement no journal accepted would leave a sessionless run marked active
   * with nothing left to correct it.
   */
  readonly #settledSessions = new Set<AgentRunId>();
  /** Runs currently being stopped by {@link cancelLeafFirst}. */
  readonly #cancelling = new Map<AgentRunId, AgentRunResultEvidence | undefined>();
  /**
   * The children waiting for a provider slot, with what the provider last said
   * was full. The map is the host's own record of the wait: a run waits for a
   * slot only while it is here and Waiting, whatever text its recovery reason
   * carries, because a provider's own `waiting` message may read the same. The
   * sentence is the reason the wait ends with if no slot frees in time. A
   * restart interrupts every waiter, so nothing here needs a journal.
   */
  readonly #providerSlotRefusals = new Map<AgentRunId, string>();
  #dequeuing = false;

  constructor(options: AgentRunOrchestrationServiceOptions) {
    this.#persistence = options.persistence;
    this.#capacity = options.capacity;
    this.#worktree = options.worktree;
    this.#workBinding = options.workBinding;
    this.#approvals = options.approvals;
    this.#processes = options.processes;
    this.#parentSessions = options.parentSessions;
    this.#parentAuthority = options.parentAuthority;
    this.#providerSlotWaitLimitMs =
      options.providerSlotWaitLimitMs ?? (() => AGENT_RUN_PROVIDER_SLOT_WAIT_LIMIT_MS);
    this.#onWaitStateChanged = options.onWaitStateChanged;
    for (const run of this.#persistence.snapshot().values()) {
      if (
        run.lifecycleStatus === "waiting" &&
        run.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON
      ) {
        this.#heldSinceRestart.add(run.id);
      }
    }
    options.processes?.subscribeToProcessDeath?.((runId) => {
      const current = this.#persistence.getById(runId);
      if (current === undefined || isAgentRunTerminalStatus(current.lifecycleStatus)) return;
      // A managed session reports every non-completed outcome as death right
      // after it settles. A settlement that was durably recorded already holds
      // the honest state and the provider's own reason, so re-reporting it here
      // would overwrite that with a generic process death. A settlement no
      // journal accepted recorded nothing, so this death is what keeps the run
      // from claiming to be active without a session.
      if (this.#settledSessions.has(runId)) return;
      try {
        this.onProcessDeath(runId, current.version);
      } catch (error) {
        // The publisher is the supervisor's synchronous settle path. A throw
        // here would skip its death bookkeeping and propagate into the
        // runtime's settle listener, leaving a pending cancellation awaiting a
        // settlement that never resolves, so a still-broken journal is
        // surfaced on the host log instead.
        console.error(
          `AgentRun ${String(runId)} process death could not be persisted:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    });
  }

  admit(input: AdmitAgentRunInput): AgentRunCommandResult {
    const existing = this.#persistence.getByRequestId(String(input.command.requestId));
    if (existing !== undefined) return { kind: "run-accepted", run: existing };

    this.#assertWorkspaceAllowed(input.command.workspaceReceipt);
    // Live grant may be narrower than the mode/parent ceiling; it must never
    // claim wider authority. Admission clamps against both.
    this.#assertLiveGrantWithinParentCeiling(input.parentAuthority, input.liveAuthority);
    if (this.#processes === undefined) {
      throw new AgentRunOrchestrationError(
        "unsupported",
        "Managed AgentRun execution is unavailable on this host.",
      );
    }

    const accepted = this.#persistence.requestRun({
      command: input.command,
      parentAuthority: input.parentAuthority,
      liveParentGrant: input.liveAuthority,
      ...(input.projectCeiling === undefined ? {} : { projectCeiling: input.projectCeiling }),
      ...(input.globalCeiling === undefined ? {} : { globalCeiling: input.globalCeiling }),
      confirmed: input.confirmed,
      coordinatorScopeOrigin: input.coordinatorScopeOrigin,
    });
    if (accepted.kind !== "run-accepted") return accepted;

    // A pool decision without an eligible candidate is admitted durably but
    // never reserves capacity or starts; the immutable route already records
    // why every candidate was rejected.
    const poolWaitingReason = agentRunPoolRouteWaitingReason(accepted.run.routingReceipt);
    if (poolWaitingReason !== undefined) {
      return this.#persistence.applyCommand({
        kind: "wait-agent-run",
        runId: accepted.run.id,
        expectedVersion: accepted.run.version,
        recoveryReason: poolWaitingReason,
      });
    }

    // A run that waits on siblings holds no capacity while it waits: it parks
    // under its own reason, which the capacity queue never starts, and the
    // dependency scheduler releases it once its dependencies settle.
    if (accepted.run.dependsOn !== undefined && accepted.run.dependsOn.length > 0) {
      return this.#persistence.applyCommand({
        kind: "wait-agent-run",
        runId: accepted.run.id,
        expectedVersion: accepted.run.version,
        recoveryReason: AGENT_RUN_DEPENDENCY_WAITING_REASON,
      });
    }

    const reservation = this.#capacity.tryReserve({
      runId: accepted.run.id,
      parentThreadId: accepted.run.parentThreadId,
      // Reserve on the candidate that actually executes: the explicit pool
      // fallback when one was selected, otherwise the primary selection.
      providerInstanceId: String(
        effectiveAgentRunExecutionTarget(accepted.run.routingReceipt).providerInstanceId,
      ),
    });
    if (reservation.status === "queued") {
      return this.#persistence.applyCommand({
        kind: "wait-agent-run",
        runId: accepted.run.id,
        expectedVersion: accepted.run.version,
        recoveryReason: reservation.reason,
      });
    }

    this.#reservations.set(accepted.run.id, reservation.reservationId);
    return accepted;
  }

  start(
    runId: AgentRunId,
    expectedVersion: number,
    liveAuthority: AgentRunAuthority,
    input?: {
      readonly ownerWindowId?: string;
      readonly onExecutionAccepted?: (run: AgentRun) => void;
    },
  ): AgentRunCommandResult {
    return this.#start(
      runId,
      expectedVersion,
      liveAuthority,
      undefined,
      input?.ownerWindowId,
      input?.onExecutionAccepted,
    );
  }

  #start(
    runId: AgentRunId,
    expectedVersion: number,
    liveAuthority: AgentRunAuthority,
    continuation?: {
      readonly message?: string;
      readonly ownerWindowId?: string;
      readonly onExecutionAccepted?: (run: AgentRun) => void;
    },
    ownerWindowId = continuation?.ownerWindowId,
    onExecutionAccepted = continuation?.onExecutionAccepted,
  ): AgentRunCommandResult {
    const current = this.#persistence.getById(runId);
    if (current === undefined) {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "AgentRun does not exist.",
      };
    }
    if (agentRunPoolRouteWaitingReason(current.routingReceipt) !== undefined) {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message:
          "AgentRun pool route recorded no eligible candidate; the run remains Waiting until it is re-requested.",
      };
    }
    this.#assertWorkspaceAllowed(current.workspaceReceipt);
    this.#assertAuthorityWithinLiveAuthority(current.authority, liveAuthority);
    if (continuation !== undefined) {
      if (current.version !== expectedVersion) {
        return {
          kind: "run-command-failed",
          reason: "stale-version",
          message: `Expected version ${expectedVersion}, got ${current.version}`,
        };
      }
      if (this.#processes?.resume === undefined) {
        return {
          kind: "run-command-failed",
          reason: "unsupported-transition",
          message:
            current.lifecycleStatus === "completed"
              ? "This agent's saved session cannot be resumed. Start a new agent from its thread."
              : "This agent's saved session cannot be resumed. Use Retry for a fresh session.",
        };
      }
      if (
        current.lifecycleStatus !== "waiting" &&
        current.lifecycleStatus !== "interrupted" &&
        current.lifecycleStatus !== "completed"
      ) {
        return {
          kind: "run-command-failed",
          reason: "unsupported-transition",
          message: "Only a waiting, interrupted or finished agent can resume.",
        };
      }
      if (
        current.lifecycleStatus === "completed" &&
        (continuation.message === undefined ||
          continuation.message.trim().length === 0 ||
          continuation.message.length > 4096)
      ) {
        return {
          kind: "run-command-failed",
          reason: "unsupported-transition",
          message: "A finished agent needs a follow-up message to continue.",
        };
      }
    }
    if (!this.#approvals.isCurrent({ runId, authority: liveAuthority })) {
      if (isAgentRunTerminalStatus(current.lifecycleStatus)) {
        return {
          kind: "run-command-failed",
          reason: "unsupported-transition",
          message: "This agent's approval or extension grant has changed.",
        };
      }
      if (current.lifecycleStatus === "queued") {
        return this.#persistence.applyCommand({
          kind: "interrupt-agent-run",
          runId,
          expectedVersion: expectedVersion as never,
          recoveryReason: "approval-or-extension-drift",
        });
      }
      return this.#persistence.applyCommand({
        kind: "wait-agent-run",
        runId,
        expectedVersion: expectedVersion as never,
        recoveryReason: "approval-or-extension-drift",
      });
    }
    let prepared: AgentRunPreparedResume | undefined;
    try {
      prepared =
        continuation === undefined
          ? this.#processes?.prepareStart?.(
              current,
              ownerWindowId === undefined ? undefined : { ownerWindowId },
            )
          : this.#processes?.prepareResume?.(current, {
              ...(continuation.message === undefined ? {} : { message: continuation.message }),
              ...(ownerWindowId === undefined ? {} : { ownerWindowId }),
            });
    } catch (error) {
      if (continuation === undefined && error instanceof AgentRunSessionError) {
        return this.#refuseFreshStart(current, expectedVersion, error);
      }
      if (error instanceof AgentRunSessionError)
        return {
          kind: "run-command-failed",
          reason:
            error.reason === "spend-ceiling-exhausted" || error.reason === "capacity-unavailable"
              ? "limit-reached"
              : "unsupported-transition",
          message: error.message,
        };
      throw error;
    }
    try {
      let reservedForResume = false;
      if (continuation !== undefined) {
        if (!this.#reservations.has(runId)) {
          const reservation = this.#capacity.tryReserve({
            runId,
            parentThreadId: current.parentThreadId,
            providerInstanceId: String(
              effectiveAgentRunExecutionTarget(current.routingReceipt).providerInstanceId,
            ),
          });
          if (reservation.status === "queued") {
            return {
              kind: "run-command-failed",
              reason: "limit-reached",
              message:
                "This agent cannot resume until another agent finishes. Its saved conversation is unchanged.",
            };
          }
          this.#reservations.set(runId, reservation.reservationId);
          reservedForResume = true;
        }
      }
      let started: AgentRunCommandResult;
      try {
        started = this.#persistence.applyCommand({
          kind: continuation === undefined ? "start-agent-run" : "resume-agent-run",
          ...(continuation?.message === undefined ? {} : { message: continuation.message }),
          runId,
          expectedVersion: expectedVersion as never,
        });
      } catch (error) {
        if (reservedForResume) {
          const reservationId = this.#reservations.get(runId);
          if (reservationId !== undefined) this.#capacity.release(reservationId);
          this.#reservations.delete(runId);
          // The freed slot belongs to other waiters. This unchanged continuation
          // must not enter the fresh-start path after its resume failed to persist.
          this.#dequeueCapacityWaiter(runId);
        }
        throw error;
      }
      if (
        this.#processes === undefined ||
        started.kind !== "run-updated" ||
        started.run.lifecycleStatus !== "starting"
      ) {
        prepared?.release();
        if (reservedForResume) this.#releaseReservation(runId);
        return started;
      }
      try {
        // A run that waited after an earlier settlement is live again, so that
        // settlement must no longer suppress this incarnation's death report.
        this.#settledSessions.delete(started.run.id);
        this.#providerSlotRefusals.delete(started.run.id);
        if (continuation === undefined) {
          if (prepared !== undefined) prepared.start(started.run);
          else
            this.#processes.start(
              started.run,
              ownerWindowId === undefined ? undefined : { ownerWindowId },
            );
        } else {
          if (prepared !== undefined) prepared.start(started.run);
          else
            this.#processes.resume?.(started.run, {
              ...(continuation.message === undefined ? {} : { message: continuation.message }),
              ...(ownerWindowId === undefined ? {} : { ownerWindowId }),
            });
        }
        onExecutionAccepted?.(started.run);
        return started;
      } catch (error) {
        prepared?.release();
        if (continuation !== undefined && error instanceof AgentRunSessionError) {
          const waited = this.#persistence.applyCommand({
            kind: "wait-agent-run",
            runId: started.run.id,
            expectedVersion: started.run.version,
            recoveryReason: boundedRecoveryReason(`${error.reason}: ${error.message}`),
          });
          this.#releaseReservation(started.run.id);
          return waited;
        }
        if (error instanceof AgentRunSessionError) {
          // A typed start refusal means the child never reached its provider, so
          // no process died. Recording a death would hide what is missing (a
          // full provider, a spent ceiling, an unavailable workspace) from the
          // person and from the parent that started the child.
          this.#releaseReservation(started.run.id);
          return this.#persistence.applyCommand({
            kind: "interrupt-agent-run",
            runId: started.run.id,
            expectedVersion: started.run.version as never,
            recoveryReason:
              error.reason === "tools-unsupported"
                ? error.reason
                : boundedRecoveryReason(`${error.reason}: ${error.message}`),
          });
        }
        return this.onProcessDeath(started.run.id, started.run.version);
      }
    } finally {
      prepared?.release();
    }
  }

  /**
   * A fresh child the session port refused before it started. A provider that
   * is full only for now parks the child to start by itself when a slot frees
   * ({@link retryProviderSlotWaiters}). Every other typed refusal ends it
   * Interrupted under its own reason: the child never reached its provider, so
   * no process died, and recording one would hide what is missing from the
   * person and from the parent that started the child.
   */
  #refuseFreshStart(
    run: AgentRun,
    expectedVersion: number,
    error: AgentRunSessionError,
  ): AgentRunCommandResult {
    // The run slot goes back only after the refusal is recorded. Releasing it
    // first lets the capacity queue pick this same run, still parked under its
    // old reason, and start it again from inside this call, without end.
    try {
      if (error.waitsForCapacity && !this.#cancelling.has(run.id)) {
        // A child already waiting for a slot stays as it is: a second wait
        // command would journal a change that moved nothing and restart its
        // wait. One parked on something else (its siblings, a run slot) has not
        // waited for a slot yet, so it takes the slot wait now, with its own
        // reason and its own clock.
        if (this.waitsForProviderSlot(run)) {
          this.#providerSlotRefusals.set(run.id, error.message);
          return { kind: "run-updated", run };
        }
        let version = expectedVersion;
        let reopened = false;
        try {
          if (run.lifecycleStatus === "waiting") {
            const started = this.#persistence.applyCommand({
              kind: "start-agent-run",
              runId: run.id,
              expectedVersion: version as never,
            });
            if (started.kind !== "run-updated") return started;
            version = started.run.version;
            reopened = true;
          }
          const waiting = this.#persistence.applyCommand({
            kind: "wait-agent-run",
            runId: run.id,
            expectedVersion: version as never,
            recoveryReason: AGENT_RUN_PROVIDER_SLOT_WAITING_REASON,
          });
          if (waiting.kind === "run-updated") {
            this.#providerSlotRefusals.set(run.id, error.message);
            return waiting;
          }
          if (!reopened) return waiting;
        } catch (failure) {
          if (!reopened) throw failure;
        }
        // The child was reopened as Starting and could not be parked again, so
        // it has no session and no slot: end it, where Retry can start it,
        // instead of leaving it Starting for good.
        return this.#persistence.applyCommand({
          kind: "interrupt-agent-run",
          runId: run.id,
          expectedVersion: version as never,
          recoveryReason: boundedRecoveryReason(`${error.reason}: ${error.message}`),
        });
      }
      return this.#interruptWaiter(
        run,
        expectedVersion,
        error.reason === "tools-unsupported"
          ? error.reason
          : boundedRecoveryReason(`${error.reason}: ${error.message}`),
      );
    } finally {
      this.#releaseReservation(run.id);
    }
  }

  /**
   * Ends a waiting child as Interrupted. The host forgets it waits for a slot
   * only once that is recorded: if the append failed, the child is still
   * Waiting and must stay where the next round finds it, or nothing would ever
   * retry or expire it.
   */
  #interruptWaiter(
    run: AgentRun,
    expectedVersion: number,
    recoveryReason: string,
  ): AgentRunCommandResult {
    const result = this.#persistence.applyCommand({
      kind: "interrupt-agent-run",
      runId: run.id,
      expectedVersion: expectedVersion as never,
      recoveryReason,
    });
    if (result.kind === "run-updated") this.#providerSlotRefusals.delete(run.id);
    return result;
  }

  /**
   * Whether the host will start this waiting run with no one doing anything,
   * read from the same holds its start paths read:
   * - room under the subagent limit: the capacity queue starts it, unless the
   *   parent's session is held;
   * - a scheduled automatic resume after a provider usage limit: the host
   *   resumes it when the limit resets, unless the parent's session is held;
   * - a free request slot: retried until a slot frees, unless the parent's
   *   session is held;
   * - siblings: started once they all complete, unless held since the restart
   *   or by the parent's session, and only while each sibling it still waits on
   *   is itself on its way (queued, starting, running, or a wait like this).
   * A pool that named no eligible model, a sibling a person must retry, a
   * cycle, and every other wait need a person.
   */
  startsWithoutPerson(run: AgentRun): boolean {
    return this.waitsOnItsOwn()(run);
  }

  /**
   * The judgement above for one read of many runs. Siblings share
   * prerequisites, so each run is judged once and each parent's hold is read
   * once, whatever the number of paths that reach them: judged per path, a
   * graph of sixteen runs read one parent session tens of thousands of times.
   */
  waitsOnItsOwn(): (run: AgentRun) => boolean {
    const judged = new Map<string, boolean>();
    const judging = new Set<string>();
    const held = new Map<string, boolean>();
    const parentHeld = (run: AgentRun): boolean => {
      const key = String(run.parentThreadId);
      const known = held.get(key);
      if (known !== undefined) return known;
      const read = this.#parentSessions?.isHeld(run.parentThreadId) === true;
      held.set(key, read);
      return read;
    };
    const judge = (run: AgentRun): boolean => {
      const key = String(run.id);
      const known = judged.get(key);
      if (known !== undefined) return known;
      // A run met again while it is being judged waits on itself.
      if (judging.has(key)) return false;
      judging.add(key);
      const answer = decide(run);
      judging.delete(key);
      judged.set(key, answer);
      return answer;
    };
    const decide = (run: AgentRun): boolean => {
      if (run.lifecycleStatus !== "waiting") return false;
      if (parentHeld(run)) return false;
      if (run.recoveryReason === AGENT_RUN_CAPACITY_WAITING_REASON) return true;
      if (run.usageResume?.status === "scheduled") return true;
      if (run.recoveryReason !== AGENT_RUN_DEPENDENCY_WAITING_REASON) {
        return this.waitsForProviderSlot(run);
      }
      if (this.#heldSinceRestart.has(run.id)) return false;
      const decision = decideAgentRunDependencies(run, (id) => this.#persistence.getById(id));
      if (decision.kind === "ready") return true;
      if (decision.kind !== "wait") return false;
      return decision.pending.every((siblingId) => {
        const sibling = this.#persistence.getById(siblingId);
        if (sibling === undefined) return false;
        const { lifecycleStatus } = sibling;
        return (
          lifecycleStatus === "queued" ||
          lifecycleStatus === "starting" ||
          lifecycleStatus === "running" ||
          judge(sibling)
        );
      });
    };
    return judge;
  }

  /** Whether this child waits for a provider slot, by the host's record and not its reason text. */
  waitsForProviderSlot(run: Pick<AgentRun, "id" | "lifecycleStatus">): boolean {
    return run.lifecycleStatus === "waiting" && this.#providerSlotRefusals.has(run.id);
  }

  /** Whether any child waits for a provider slot, so an owner knows to keep trying. */
  hasProviderSlotWaiters(): boolean {
    for (const runId of this.#providerSlotRefusals.keys()) {
      const run = this.#persistence.getById(runId);
      if (run === undefined || run.lifecycleStatus !== "waiting") {
        this.#providerSlotRefusals.delete(runId);
      }
    }
    return this.#providerSlotRefusals.size > 0;
  }

  /**
   * Starts, in the order they began waiting, every child waiting for a provider
   * slot whose provider can now take it, and ends each one that has waited as
   * long as it may. Called when a slot may have freed and on a timer, because
   * a rate limit frees by the clock.
   *
   * A child still refused stays Waiting without a journal entry: asking for its
   * slot first, as a resume does, is what keeps every try from journaling a
   * start and a wait. A child does not queue inside the capacity scheduler. A
   * queued child would stand ahead of every later turn on its provider and
   * refuse them all as "earlier work is still waiting", so a helper nobody is
   * watching would hold up the person's own chat. A freed slot therefore goes
   * to whoever asks first, and a child that keeps losing it ends at its limit.
   * A child whose parent session is paused or needs a check after a restart
   * waits on, as every new child does, until the person lets it go or its time
   * runs out.
   */
  retryProviderSlotWaiters(
    nowMs: number,
    options?: {
      /** Whether a try may be made now for a provider; expiry and authority are checked either way. */
      readonly mayTry?: (providerInstanceId: string) => boolean;
    },
  ): void {
    const waiters = [...this.#persistence.snapshot().values()]
      .filter((run) => this.waitsForProviderSlot(run))
      .sort(
        (left, right) =>
          Date.parse(left.updatedAt) - Date.parse(right.updatedAt) ||
          String(left.id).localeCompare(String(right.id)),
      );
    const waitLimitMs = this.#providerSlotWaitLimitMs();
    for (const run of waiters) {
      if (this.#cancelling.has(run.id)) continue;
      if (agentRunProviderSlotWaitExpired(run, nowMs, waitLimitMs)) {
        this.#endProviderSlotWait(run, waitLimitMs);
        continue;
      }
      // The parent's grant is read now: a wait is long enough for the parent to
      // be tainted, archived, or narrowed, and the child's own persisted grant
      // is no evidence of what the parent still allows.
      const live = this.#parentAuthority?.current(run);
      if (!this.#withinParentAuthority(run, live)) {
        this.#endRevokedWait(run);
        continue;
      }
      if (
        !this.#approvals.isCurrent({ runId: run.id, authority: run.authority }) ||
        this.#parentSessions?.isHeld(run.parentThreadId) === true ||
        options?.mayTry?.(
          String(effectiveAgentRunExecutionTarget(run.routingReceipt).providerInstanceId),
        ) === false
      ) {
        continue;
      }
      this.#startAfterProviderSlotWait(run, live);
    }
  }

  #withinParentAuthority(
    run: AgentRun,
    live: AgentRunAuthority | undefined,
  ): live is AgentRunAuthority {
    if (live === undefined || !live.subagents) return false;
    try {
      this.#assertAuthorityWithinLiveAuthority(run.authority, live);
      return true;
    } catch (error) {
      if (error instanceof AgentRunOrchestrationError) return false;
      throw error;
    }
  }

  /** A waiting child whose parent no longer lets it start ends; it never starts on a stale grant. */
  #endRevokedWait(run: AgentRun): void {
    this.#interruptWaiter(
      run,
      run.version,
      "authority-drift: The parent thread no longer lets this agent start. Start it again from its thread.",
    );
  }

  #startAfterProviderSlotWait(
    run: AgentRun,
    liveAuthority: AgentRunAuthority,
    input?: {
      readonly ownerWindowId?: string;
      readonly onExecutionAccepted?: (run: AgentRun) => void;
    },
  ): void {
    const reservation = this.#capacity.tryReserve({
      runId: run.id,
      parentThreadId: run.parentThreadId,
      providerInstanceId: String(
        effectiveAgentRunExecutionTarget(run.routingReceipt).providerInstanceId,
      ),
    });
    // The run slots of the app or of this thread are full: the child holds
    // none while it waits, and the next freed run slot starts it.
    if (reservation.status === "queued") return;
    this.#reservations.set(run.id, reservation.reservationId);
    try {
      const started = this.start(run.id, run.version, liveAuthority, input);
      if (started.kind === "run-command-failed") this.#releaseReservation(run.id);
    } catch (error) {
      this.#releaseReservation(run.id);
      // A start refused for what the child needs (its workspace, its
      // authority) will be refused again at every try, so the wait ends with
      // that reason instead of failing quietly until its time runs out.
      if (error instanceof AgentRunOrchestrationError) {
        this.#interruptWaiter(
          run,
          run.version,
          boundedRecoveryReason(`${error.reason}: ${error.message}`),
        );
        return;
      }
      console.error(
        `AgentRun ${String(run.id)} could not start after waiting for a request slot:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  #endProviderSlotWait(run: AgentRun, waitLimitMs: number): void {
    const refusal =
      this.#providerSlotRefusals.get(run.id) ?? "Other work was still using the provider.";
    const minutes = Math.round(waitLimitMs / 60_000);
    this.#interruptWaiter(
      run,
      run.version,
      boundedRecoveryReason(
        `capacity-unavailable: Waited ${minutes} ${minutes === 1 ? "minute" : "minutes"} for a free request slot. ${refusal}`,
      ),
    );
  }

  retry(
    runId: AgentRunId,
    expectedVersion: number,
    liveAuthority: AgentRunAuthority,
    input?: { readonly ownerWindowId?: string },
  ): AgentRunCommandResult {
    // Checked before the retry is journaled, so a refused retry leaves the
    // run failed rather than queued under a grant that no longer holds it. A
    // parent lowered below its helper is the person's answer, so it comes
    // back as a refused command rather than an error.
    const current = this.#persistence.getById(runId);
    // A workspace that no longer holds (a rebound folder Project, a Code
    // worktree that no longer verifies) is refused the same way, before the
    // retry is journaled.
    const refusal =
      current === undefined
        ? undefined
        : (this.#authorityDrift(current.authority, liveAuthority) ??
          this.#workspaceRefusal(current.workspaceReceipt));
    if (refusal !== undefined)
      return { kind: "run-command-failed", reason: "unsupported-transition", message: refusal };
    const retried = this.#persistence.applyCommand({
      kind: "retry-agent-run",
      runId,
      expectedVersion: expectedVersion as never,
    });
    if (retried.kind !== "run-updated") return retried;
    return this.start(retried.run.id, retried.run.version, liveAuthority, input);
  }

  async resume(
    runId: AgentRunId,
    expectedVersion: number,
    liveAuthority: AgentRunAuthority,
    input?: {
      readonly message?: string;
      readonly ownerWindowId?: string;
      readonly resolveLiveAuthority?: () => AgentRunAuthority | undefined;
      readonly onExecutionAccepted?: (run: AgentRun) => void;
    },
  ): Promise<AgentRunCommandResult> {
    const current = this.#persistence.getById(runId);
    if (current === undefined)
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "AgentRun does not exist.",
      };
    if (current.version !== expectedVersion)
      return {
        kind: "run-command-failed",
        reason: "stale-version",
        message: `Expected version ${expectedVersion}, got ${current.version}`,
      };
    const waitingOnDependencies =
      current.lifecycleStatus === "waiting" &&
      current.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON;
    // A child waiting for a provider slot has not opened a session either, so
    // there is no saved conversation to check.
    const waitingOnSlot = this.waitsForProviderSlot(current);
    // A run held before it starts has no session for a message to reach:
    // releasing the hold starts it on its original task. A message sent now
    // would be reported delivered and never read, so it is refused and the
    // person's words stay with them.
    if ((waitingOnDependencies || waitingOnSlot) && input?.message !== undefined) {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: waitingOnDependencies
          ? "This agent has not started yet: it waits for another agent to finish. Send your message once it runs."
          : "This agent has not started yet: it waits for room at its provider. Send your message once it runs.",
      };
    }
    const readiness =
      waitingOnDependencies || waitingOnSlot
        ? undefined
        : await this.#processes?.checkResume?.(current);
    // Resume cannot release a dependency or run-slot hold while its parent is
    // paused, including a pause that arrived during the asynchronous preflight.
    // The parent's own hold is read, not #startHeld: a person's resume is the
    // release a restart hold on the run itself waits for.
    if (
      (current.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON ||
        current.recoveryReason === AGENT_RUN_CAPACITY_WAITING_REASON) &&
      this.#parentSessions?.isHeld(current.parentThreadId) === true
    ) {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "The parent thread is paused. Resume it first, and this run continues.",
      };
    }
    if (
      readiness?.status === "refused" ||
      (current.lifecycleStatus === "completed" && readiness === undefined)
    )
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message:
          readiness?.status === "refused"
            ? readiness.message
            : "This agent's saved conversation cannot be verified. Start a new agent from its thread.",
      };
    // The filesystem preflight can yield. The start boundary repeats version,
    // lifecycle and authority checks before reserving or advancing a generation.
    const authority =
      input?.resolveLiveAuthority === undefined ? liveAuthority : input.resolveLiveAuthority();
    if (authority === undefined)
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "The parent execution authority is no longer available.",
      };
    const refusal =
      this.#authorityDrift(current.authority, authority) ??
      this.#workspaceRefusal(current.workspaceReceipt);
    if (refusal !== undefined)
      return { kind: "run-command-failed", reason: "unsupported-transition", message: refusal };
    // A person resuming the run is the release a restart waits for.
    const releasedRestartHold = this.#heldSinceRestart.delete(runId);
    if (waitingOnDependencies) {
      // A dependency-parked child has never opened a provider session. Keep
      // dependency and capacity admission rather than requiring a saved cursor.
      this.releaseDependencyWait(runId);
      const after = this.#persistence.getById(runId) ?? current;
      // Releasing a restart hold on a child that still waits on siblings writes
      // nothing to the journal, so emit a live update for Active work now.
      if (releasedRestartHold && after.lifecycleStatus === "waiting") {
        this.#onWaitStateChanged?.();
      }
      return { kind: "run-updated", run: after };
    }
    if (waitingOnSlot) {
      // A person asking for the child now is asking for one more try; it keeps
      // waiting if the provider is still full.
      this.#startAfterProviderSlotWait(current, authority, {
        ...(input?.ownerWindowId === undefined ? {} : { ownerWindowId: input.ownerWindowId }),
        ...(input?.onExecutionAccepted === undefined
          ? {}
          : { onExecutionAccepted: input.onExecutionAccepted }),
      });
      return { kind: "run-updated", run: this.#persistence.getById(runId) ?? current };
    }
    return this.#start(runId, expectedVersion, authority, input ?? {});
  }

  async steer(input: {
    readonly runId: AgentRunId;
    readonly expectedVersion: number;
    readonly message: string;
    readonly source?: "person" | "lead";
  }): Promise<AgentRunCommandResult> {
    const current = this.#persistence.getById(input.runId);
    if (current === undefined) {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "AgentRun does not exist.",
      };
    }
    if (current.version !== (input.expectedVersion as never)) {
      return {
        kind: "run-command-failed",
        reason: "stale-version",
        message: `Expected version ${input.expectedVersion}, got ${current.version}`,
      };
    }
    if (this.#processes?.steer === undefined) {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "This computer cannot steer this agent.",
      };
    }
    const outcome = await this.#processes.steer({
      runId: input.runId,
      message: input.message,
      ...(input.source === undefined ? {} : { source: input.source }),
    });
    if (outcome !== "steered") {
      return {
        kind: "run-command-failed",
        reason: "unsupported-transition",
        message: "This agent could not be steered.",
      };
    }
    return { kind: "run-updated", run: current };
  }

  /**
   * Cancel leaf-first: descendants before parent. A cancellation is durable only
   * after its process confirms termination, so capacity cannot be reused while
   * execution might still be live.
   */
  async cancelLeafFirst(input: {
    readonly runId: AgentRunId;
    readonly scope: "self" | "subtree" | "hierarchy";
  }): Promise<ReadonlyArray<AgentRunCommandResult>> {
    const root = this.#persistence.getById(input.runId);
    if (root === undefined) {
      return [
        {
          kind: "run-command-failed",
          reason: "unsupported-transition",
          message: "AgentRun does not exist.",
        },
      ];
    }

    const order = this.#collectCancelOrder(root.id, input.scope);
    const results: AgentRunCommandResult[] = [];
    for (const id of order) {
      const run = this.#persistence.getById(id);
      if (run === undefined) continue;
      if (isAgentRunTerminalStatus(run.lifecycleStatus)) continue;
      let cancellationEvidence: AgentRunResultEvidence | undefined;
      if (this.#processes !== undefined) {
        // A managed session settles `cancelled` while this stop is still
        // awaited. Marking the run here is what lets that settlement defer to
        // this loop, which owns the leaf-first ordering and the reservation.
        this.#cancelling.set(id, undefined);
        try {
          await this.#processes.stop(id);
          cancellationEvidence = this.#cancelling.get(id);
        } catch {
          results.push({
            kind: "run-command-failed",
            reason: "unsupported-transition",
            message: "AgentRun process did not confirm termination; cancellation remains pending.",
          });
          continue;
        } finally {
          this.#cancelling.delete(id);
        }
      }
      this.#releaseReservation(id);
      this.#providerSlotRefusals.delete(id);
      results.push(
        this.#persistence.applyCommand(
          {
            kind: "cancel-agent-run",
            runId: id,
            expectedVersion: run.version as never,
            scope: "self",
          },
          cancellationEvidence,
        ),
      );
    }
    return results;
  }

  onProcessDeath(runId: AgentRunId, expectedVersion: number): AgentRunCommandResult {
    this.#releaseReservation(runId);
    return this.#persistence.applyCommand({
      kind: "interrupt-agent-run",
      runId,
      expectedVersion: expectedVersion as never,
      recoveryReason: "provider-process-death",
    });
  }

  /**
   * Records Running once a managed session has verified its workspace and is
   * starting its provider, so a child that is calling tools no longer reads as
   * Starting. Only a Starting run moves: a run already past it, or whose
   * session settled first, has nothing honest left to record.
   */
  onSessionRunning(runId: AgentRunId): AgentRunCommandResult | undefined {
    const current = this.#persistence.getById(runId);
    if (current?.lifecycleStatus !== "starting" || this.#settledSessions.has(runId)) {
      return undefined;
    }
    try {
      return this.#persistence.applyCommand({
        kind: "mark-agent-run-running",
        runId: current.id,
        expectedVersion: current.version as never,
      });
    } catch (error) {
      console.error(
        `AgentRun ${String(runId)} could not be recorded as running: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  }

  /**
   * Persists the one terminal fact of a managed in-process session.
   *
   * Mirrors {@link onProcessDeath}: the supervisor observes the outcome, this
   * service releases capacity and records the durable transition, so no
   * lifecycle command is ever invented outside the persistence seam. Only a
   * completion carrying a usable result may record Completed; every other
   * outcome keeps the ambiguity the session reported. Completion leaves the
   * parent's acknowledgement outstanding, so finishing a child never satisfies
   * the parent's delivery target.
   *
   * Returns `undefined` when there is nothing honest left to record: an unknown
   * run, a run already terminal through process death or restart recovery, a
   * repeated settle, or a cancellation {@link cancelLeafFirst} is persisting.
   *
   * The run is marked settled only once an append actually recorded the
   * outcome, so a settlement the journal rejected still lets the death the
   * supervisor publishes next record that this run has no session.
   */
  onSessionSettled(input: {
    readonly runId: AgentRunId;
    readonly outcome: AgentRunSessionOutcome;
  }): AgentRunCommandResult | undefined {
    const current = this.#persistence.getById(input.runId);
    if (current === undefined) return undefined;
    if (isAgentRunTerminalStatus(current.lifecycleStatus)) return undefined;
    if (this.#settledSessions.has(input.runId)) return undefined;
    if (input.outcome.kind === "cancelled" && this.#cancelling.has(input.runId)) {
      this.#cancelling.set(input.runId, input.outcome.evidence);
      return undefined;
    }

    this.#releaseReservation(input.runId);
    let recorded: AgentRunCommandResult;
    try {
      recorded = this.#recordSettlement(current, input.outcome);
    } catch (error) {
      return this.#failUnpersistedSettlement(input.runId, error);
    }
    if (recorded.kind === "run-updated") this.#settledSessions.add(input.runId);
    return recorded;
  }

  #recordSettlement(current: AgentRun, outcome: AgentRunSessionOutcome): AgentRunCommandResult {
    const expectedVersion = current.version as never;
    switch (outcome.kind) {
      case "completed":
        return this.#recordSessionCompletion(current, outcome);
      case "waiting":
        return this.#persistence.applyCommand(
          {
            kind: "wait-agent-run",
            runId: current.id,
            expectedVersion,
            recoveryReason: boundedRecoveryReason(outcome.reason),
          },
          outcome.evidence,
        );
      case "cancelled":
        return this.#persistence.applyCommand(
          {
            kind: "cancel-agent-run",
            runId: current.id,
            expectedVersion,
            scope: "self",
          },
          outcome.evidence,
        );
      case "failed":
        if (outcome.failure.usageLimit !== undefined) {
          // The provider's own protocol signal says this stop is a usage
          // limit, so the run parks as Waiting with the limit fact journaled —
          // never Failed, which would report a bounded wait as a dead run and
          // would offer Retry where the honest action is waiting out the
          // reset. Every other failure keeps the honest terminal state.
          return this.#persistence.applyCommand(
            {
              kind: "wait-agent-run",
              runId: current.id,
              expectedVersion,
              recoveryReason: boundedRecoveryReason(
                `${outcome.failure.category}: ${outcome.failure.message}`,
              ),
              usageLimit: outcome.failure.usageLimit,
            },
            outcome.evidence,
          );
        }
        return this.#persistence.applyCommand(
          {
            kind: "fail-agent-run",
            runId: current.id,
            expectedVersion,
            recoveryReason: boundedRecoveryReason(
              `${outcome.failure.category}: ${outcome.failure.message}`,
            ),
          },
          outcome.evidence,
        );
      case "interrupted":
        return this.#persistence.applyCommand(
          {
            kind: "interrupt-agent-run",
            runId: current.id,
            expectedVersion,
            recoveryReason: boundedRecoveryReason(outcome.reason),
          },
          outcome.evidence,
        );
    }
  }

  /**
   * A settlement whose journal append threw must not leave the run claiming to
   * be active while its session is already gone, and it must never propagate
   * back into the session supervisor: settlement always finishes so a pending
   * cancellation can resolve. The failure is recorded through the ordinary
   * fail path with a precise recovery reason; when even that append fails the
   * error is surfaced on the host log and the caller receives a command
   * failure instead of an exception.
   *
   * Only a recorded fail marks the run settled. Leaving the marker unset when
   * neither append landed is what lets the death the supervisor publishes right
   * after this settlement record the run's end, instead of being suppressed and
   * leaving a sessionless run active until the next host start.
   */
  #failUnpersistedSettlement(runId: AgentRunId, error: unknown): AgentRunCommandResult {
    const message = error instanceof Error ? error.message : String(error);
    const latest = this.#persistence.getById(runId);
    if (latest !== undefined && !isAgentRunTerminalStatus(latest.lifecycleStatus)) {
      try {
        const failed = this.#persistence.applyCommand({
          kind: "fail-agent-run",
          runId: latest.id,
          expectedVersion: latest.version as never,
          recoveryReason: boundedRecoveryReason(`settlement-persistence-failure: ${message}`),
        });
        if (failed.kind === "run-updated") {
          this.#settledSessions.add(runId);
          return failed;
        }
      } catch {
        // The fail append hit the same broken persistence; fall through so the
        // reported failure still names the original error.
      }
    }
    console.error(
      `AgentRun ${String(runId)} settled but its terminal state could not be persisted: ${message}`,
    );
    return {
      kind: "run-command-failed",
      reason: "invalid",
      message: `AgentRun settlement could not be persisted: ${message}`,
    };
  }

  /**
   * A session that completed without a visible reply delivered nothing, so it
   * is recorded as failed rather than as a completion with an invented result.
   * A real reply is an observed running child result, which the lifecycle
   * requires before Completed, so the run's execution is recorded first.
   *
   * The reply itself is persisted by the completion append, so the parent and
   * the user can read what the child answered after settlement and after a
   * restart, and the recorded reference names that stored reply.
   */
  #recordSessionCompletion(
    run: AgentRun,
    outcome: Extract<AgentRunSessionOutcome, { kind: "completed" }>,
  ): AgentRunCommandResult {
    const reply = boundedResultText(outcome.responseText);
    if (reply === undefined) {
      return this.#persistence.applyCommand({
        kind: "fail-agent-run",
        runId: run.id,
        expectedVersion: run.version as never,
        recoveryReason: "managed-session-completed-without-result",
      });
    }
    let current = run;
    if (current.lifecycleStatus !== "running") {
      const running = this.#persistence.applyCommand({
        kind: "mark-agent-run-running",
        runId: current.id,
        expectedVersion: current.version as never,
      });
      if (running.kind !== "run-updated") return running;
      current = running.run;
    }
    return this.#persistence.applyCommand({
      kind: "complete-agent-run",
      runId: current.id,
      expectedVersion: current.version as never,
      result: {
        reference: agentRunResultReference(current.id, current.generation),
        truncated: reply.truncated,
      },
      resultText: reply.text,
      ...(outcome.evidence === undefined ? {} : { resultEvidence: outcome.evidence }),
      ...(outcome.usage === undefined ? {} : { usage: outcome.usage }),
    });
  }

  parentSummary(parentThreadId: AgentRunParentThreadId) {
    return this.#persistence.parentSummary(parentThreadId);
  }

  cancellationTargets(input: {
    readonly runId: AgentRunId;
    readonly scope: "self" | "subtree" | "hierarchy";
  }): ReadonlyArray<AgentRun> {
    const root = this.#persistence.getById(input.runId);
    if (root === undefined) return [];
    return this.#collectCancelOrder(root.id, input.scope)
      .map((id) => this.#persistence.getById(id))
      .filter(
        (run): run is AgentRun =>
          run !== undefined && !isAgentRunTerminalStatus(run.lifecycleStatus),
      );
  }

  #collectCancelOrder(runId: AgentRunId, scope: "self" | "subtree" | "hierarchy"): AgentRunId[] {
    if (scope === "self") return [runId];
    const ordered: AgentRunId[] = [];
    const visit = (id: AgentRunId) => {
      for (const child of this.#persistence.snapshot().values()) {
        if (child.parentRunId === id) {
          visit(child.id);
        }
      }
      ordered.push(id);
    };
    if (scope === "subtree") {
      visit(runId);
      return ordered;
    }
    // hierarchy: cancel entire forest under top-most parent of runId
    let root = runId;
    const seen = new Set<AgentRunId>();
    while (true) {
      if (seen.has(root)) break;
      seen.add(root);
      const current = this.#persistence.getById(root);
      if (current?.parentRunId === undefined) break;
      root = current.parentRunId;
    }
    visit(root);
    return ordered;
  }

  #releaseReservation(runId: AgentRunId): void {
    const reservationId = this.#reservations.get(runId);
    if (reservationId !== undefined) {
      this.#capacity.release(reservationId);
      this.#reservations.delete(runId);
      this.#dequeueCapacityWaiter();
    }
  }

  /**
   * Settle a run parked on its dependencies: fail it when one can no longer
   * complete, start it when all completed and a slot is free. A ready run
   * with no free slot stays parked; the capacity queue starts it next. A
   * ready run that is held — parked since the host booted, or under a parent
   * session that is paused or needs a check after restart — stays parked
   * until {@link releaseAfterParentResumed} or a person's resume.
   */
  releaseDependencyWait(runId: AgentRunId): void {
    const run = this.#persistence.getById(runId);
    if (run === undefined) return;
    const decision = decideAgentRunDependencies(run, (id) => this.#persistence.getById(id));
    if (decision.kind === "fail") {
      this.#persistence.applyCommand({
        kind: "fail-agent-run",
        runId: run.id,
        expectedVersion: run.version,
        recoveryReason: decision.recoveryReason,
      });
      return;
    }
    if (decision.kind !== "ready" || this.#startHeld(run)) return;
    this.#startReserved(run);
  }

  /**
   * A person resumed the parent thread's harness session: lift the restart
   * hold on its children, settle each one still parked on dependencies, and
   * offer free run slots to the children that waited for room meanwhile.
   */
  releaseAfterParentResumed(parentThreadId: AgentRunParentThreadId): void {
    const parked: AgentRunId[] = [];
    for (const run of this.#persistence.snapshot().values()) {
      if (String(run.parentThreadId) !== String(parentThreadId)) continue;
      this.#heldSinceRestart.delete(run.id);
      if (run.recoveryReason === AGENT_RUN_DEPENDENCY_WAITING_REASON) parked.push(run.id);
    }
    for (const runId of parked) this.releaseDependencyWait(runId);
    this.#dequeueCapacityWaiter(undefined, true);
  }

  /** Whether this run may not start by itself: held since the restart, or under a held parent session. */
  #startHeld(run: AgentRun): boolean {
    return (
      this.#heldSinceRestart.has(run.id) ||
      this.#parentSessions?.isHeld(run.parentThreadId) === true
    );
  }

  /** Reserve a slot and start the run; false when no slot is free. */
  #startReserved(run: AgentRun): "started" | "host-full" | "thread-full" | "ended" {
    // The same check a child waiting for a provider slot gets: the grant it
    // was admitted with says nothing about what its parent allows now.
    const live = this.#parentAuthority?.current(run);
    if (!this.#withinParentAuthority(run, live)) {
      this.#endRevokedWait(run);
      return "ended";
    }
    const reservation = this.#capacity.tryReserve({
      runId: run.id,
      parentThreadId: run.parentThreadId,
      providerInstanceId: String(
        effectiveAgentRunExecutionTarget(run.routingReceipt).providerInstanceId,
      ),
    });
    if (reservation.status === "queued") {
      return reservation.scope === "host" ? "host-full" : "thread-full";
    }
    this.#reservations.set(run.id, reservation.reservationId);
    let started: AgentRunCommandResult;
    try {
      started = this.start(run.id, run.version, live);
    } catch {
      this.#capacity.release(reservation.reservationId);
      this.#reservations.delete(run.id);
      return "ended";
    }
    if (started.kind === "run-command-failed") {
      this.#capacity.release(reservation.reservationId);
      this.#reservations.delete(run.id);
    }
    // A child that no longer holds its run slot used none: it was refused
    // before it started (the provider was full, a ceiling was spent, a
    // workspace was missing) or it ended at once. A queue pass is already under
    // way, so the slot it gave back is not offered again from inside; this pass
    // offers it to the next waiter.
    if (!this.#reservations.has(run.id)) return "ended";
    return "started";
  }

  /**
   * A released reservation can admit the oldest persisted capacity waiter.
   * The normal start path repeats approval and workspace checks before spawning it.
   */
  retryResourceWaiters(): void {
    this.#dequeueCapacityWaiter(undefined, true);
  }

  #dequeueCapacityWaiter(excludedRunId?: AgentRunId, fillAvailable = false): void {
    // A waiter this pass starts may hand its run slot straight back (the
    // provider was full) and ask for the next waiter. This pass is already
    // walking them, so a nested one would only start the same runs again.
    if (this.#dequeuing) return;
    this.#dequeuing = true;
    try {
      this.#startQueuedWaiter(excludedRunId, fillAvailable);
    } finally {
      this.#dequeuing = false;
    }
  }

  #startQueuedWaiter(excludedRunId?: AgentRunId, fillAvailable = false): void {
    for (const run of this.#persistence.snapshot().values()) {
      if (excludedRunId !== undefined && String(run.id) === String(excludedRunId)) continue;
      // A run parked on dependencies that all completed is waiting only for a
      // slot now, exactly like a capacity waiter. Neither starts while held: a
      // paused parent starts no child until it is resumed.
      const waitsForSlot =
        (run.recoveryReason === AGENT_RUN_CAPACITY_WAITING_REASON ||
          decideAgentRunDependencies(run, (id) => this.#persistence.getById(id)).kind ===
            "ready") &&
        !this.#startHeld(run);
      if (
        run.lifecycleStatus !== "waiting" ||
        !waitsForSlot ||
        !this.#approvals.isCurrent({ runId: run.id, authority: run.authority })
      ) {
        continue;
      }
      // A thread at its own limit holds back only its own waiters; the next
      // thread's waiter may still take the slot that just freed.
      const outcome = this.#startReserved(run);
      // A thread at its limit, or a waiter the parent no longer allows, used
      // no slot: the next waiter may still take the one that freed.
      if (
        outcome === "thread-full" ||
        outcome === "ended" ||
        (fillAvailable && outcome === "started")
      )
        continue;
      return;
    }
  }

  #assertWorkspaceAllowed(workspace: AgentRun["workspaceReceipt"]): void {
    const refusal = this.#workspaceRefusal(workspace);
    if (refusal !== undefined) throw new AgentRunOrchestrationError("workspace-denied", refusal);
  }

  /** Why a run may not execute in its workspace now, or undefined when it may. */
  #workspaceRefusal(workspace: AgentRun["workspaceReceipt"]): string | undefined {
    if (workspace.kind === THREAD_WORKSPACE.text) return undefined;
    if (workspace.kind === THREAD_WORKSPACE.folder) {
      return this.#workBinding !== undefined && !this.#workBinding.isCurrent(workspace)
        ? "The agent must stay within the current Project binding."
        : undefined;
    }
    if (workspace.kind === THREAD_WORKSPACE.checkout) {
      if (this.#worktree.isParentCheckout(workspace))
        return "AgentRun cannot execute in the parent checkout.";
      if (!workspace.verified || !this.#worktree.isVerifiedIsolation(workspace))
        return "The agent needs a verified isolated worktree.";
      return undefined;
    }
    return "Unsupported AgentRun workspace.";
  }

  #assertLiveGrantWithinParentCeiling(
    parentCeiling: AgentRunAuthority,
    live: AgentRunAuthority,
  ): void {
    const booleanKeys = ["filesystem", "shell", "git", "network", "tools", "subagents"] as const;
    if (booleanKeys.some((key) => live[key] && !parentCeiling[key])) {
      throw new AgentRunOrchestrationError(
        "authority-drift",
        "Live authority drifted wider than the parent AgentRun authority ceiling.",
      );
    }
    if (agentRunExecutionRank(live) > agentRunExecutionRank(parentCeiling)) {
      throw new AgentRunOrchestrationError(
        "authority-drift",
        "Live authority drifted wider than the parent AgentRun execution policy ceiling.",
      );
    }
    if (
      live.permissionPersistence === "project-default" &&
      parentCeiling.permissionPersistence !== "project-default"
    ) {
      throw new AgentRunOrchestrationError(
        "authority-drift",
        "Live authority drifted wider than the parent AgentRun permission persistence ceiling.",
      );
    }
  }

  #assertAuthorityWithinLiveAuthority(effective: AgentRunAuthority, live: AgentRunAuthority): void {
    const drift = this.#authorityDrift(effective, live);
    if (drift !== undefined) throw new AgentRunOrchestrationError("authority-drift", drift);
  }

  /** Why the live grant no longer holds the admitted authority, if it does not. */
  #authorityDrift(effective: AgentRunAuthority, live: AgentRunAuthority): string | undefined {
    const booleanKeys = ["filesystem", "shell", "git", "network", "tools", "subagents"] as const;
    if (booleanKeys.some((key) => effective[key] && !live[key]))
      return "Live authority no longer permits the admitted AgentRun authority.";
    if (agentRunExecutionRank(effective) > agentRunExecutionRank(live))
      return "Live authority no longer permits the admitted AgentRun execution policy.";
    if (
      effective.permissionPersistence === "project-default" &&
      live.permissionPersistence !== "project-default"
    )
      return "Live authority no longer permits the admitted AgentRun permission persistence.";
    return undefined;
  }
}

const RESULT_TRUNCATION_MARKER = `\n\n[octant: agent reply truncated at ${String(
  MAX_AGENT_RUN_RESULT_CHARACTERS,
)} characters]`;

/**
 * A child reply is untrusted provider output entering an append-only journal,
 * so it is bounded here rather than at whatever produced it. An over-long reply
 * is truncated rather than rejected: the child did the work, and discarding a
 * long answer would be indistinguishable from a child that answered nothing.
 * The kept prefix states that it was cut, so no reader mistakes it for the
 * whole reply. An empty reply stays absent so the caller fails the run.
 */
function boundedResultText(
  responseText: string,
): { readonly text: string; readonly truncated: boolean } | undefined {
  const trimmed = responseText.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length <= MAX_AGENT_RUN_RESULT_CHARACTERS) {
    return { text: trimmed, truncated: false };
  }
  const kept = trimmed
    .slice(0, MAX_AGENT_RUN_RESULT_CHARACTERS - RESULT_TRUNCATION_MARKER.length)
    .trimEnd();
  return { text: `${kept}${RESULT_TRUNCATION_MARKER}`, truncated: true };
}

/**
 * A recovery reason is a bounded, non-empty contract field. A port that reports
 * an empty reason still ended the session, so the honest record is that the
 * reason was missing rather than a rejected command that leaves the run active.
 */
function boundedRecoveryReason(reason: string): string {
  const trimmed = reason.trim();
  return trimmed.length === 0
    ? "managed-session-ended-without-a-reported-reason"
    : trimmed.slice(0, MAX_RECOVERY_REASON_CHARACTERS);
}

/**
 * Run slots, counted for the whole app and for each thread. The limits are
 * read on every reservation, so a person changing them in Settings takes
 * effect at the next start; runs already holding a slot keep it.
 */
export function createInMemoryCapacityPort(
  limits: () => AgentRunConcurrency = () => DEFAULT_AGENT_RUN_CONCURRENCY,
  onQueued?: () => void,
): AgentRunCapacityPort & {
  readonly queued: string[];
} {
  const reserved = new Map<string, { readonly runId: string; readonly parentThreadId: string }>();
  const queued: string[] = [];
  let next = 1;
  return {
    queued,
    tryReserve: ({ runId, parentThreadId }) => {
      const { perThread, onHost } = limits();
      const forThread = [...reserved.values()].filter(
        (entry) => entry.parentThreadId === String(parentThreadId),
      ).length;
      const scope =
        reserved.size >= onHost ? "host" : forThread >= perThread ? "thread" : undefined;
      if (scope !== undefined) {
        if (!queued.includes(String(runId))) queued.push(String(runId));
        onQueued?.();
        return { status: "queued", reason: AGENT_RUN_CAPACITY_WAITING_REASON, scope };
      }
      const reservationId = `res-${next++}`;
      reserved.set(reservationId, {
        runId: String(runId),
        parentThreadId: String(parentThreadId),
      });
      return { status: "reserved", reservationId };
    },
    release: (reservationId) => {
      reserved.delete(reservationId);
    },
  };
}
