import {
  DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT,
  DEFAULT_COORDINATOR_ROUNDS,
  DEFAULT_COORDINATOR_STARTS_PER_HOUR,
  DEFAULT_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATORS_PER_PROJECT,
  type CoordinatorAutoReviewByProject,
  type CoordinatorBounds,
  type CoordinatorEscalationKind,
  type CoordinatorStartRefuseReason,
  type CoordinatorStartingByProject,
  type CoordinatorStartingChoice,
  type CoordinatorWorkerState,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { ACCESS_POSTURE_RANK } from "./checkoutThreadPolicy";

/**
 * Pure policy for coordinator threads (docs/design/coordinator-threads.md)
 * and the Wake when a message arrives switch. The server gathers the facts
 * and acts on the decision; nothing here reads storage or a clock.
 */

/**
 * The message-wake bounds Settings gives every thread whose coordinator set
 * none of its own; absent is the former fixed 30 an hour and 10 rounds.
 */
export interface MessageWakeDefaults {
  readonly wakesPerHour: number;
  readonly rounds: number;
}

/**
 * The bounds that apply: each one the person set, else its default. A
 * coordinator journaled before the bounds were settable has none stored and
 * reads as the defaults; so does a thread no coordinator directs.
 */
export function coordinatorBoundsFor(
  bounds: CoordinatorBounds | undefined,
  defaults?: MessageWakeDefaults,
): {
  /** At most this many wake turns per thread in any hour. */
  readonly wakesPerHour: number;
  /** A message or state notice at this many hops or more is carried but wakes nothing. */
  readonly rounds: number;
  readonly startsPerHour: number;
} {
  return {
    wakesPerHour:
      bounds?.wakesPerHour ?? defaults?.wakesPerHour ?? DEFAULT_COORDINATOR_WAKES_PER_HOUR,
    rounds: bounds?.rounds ?? defaults?.rounds ?? DEFAULT_COORDINATOR_ROUNDS,
    startsPerHour: bounds?.startsPerHour ?? DEFAULT_COORDINATOR_STARTS_PER_HOUR,
  };
}

/**
 * The posture a coordinator's own turn runs under, given the level its turn
 * would otherwise take. Outside Strict a coordinator's file, shell and Git
 * actions follow its thread's level like any thread's (maintainer decision,
 * 2026-11-25): the read-only gate was a limit Octant added, and a coordinator
 * that could not write handed every small edit to a worker. The level stays
 * on the thread as the ceiling for the workers it starts either way.
 *
 * Under the thread's Strict a coordinator reads and its workers write: its
 * own turn keeps Plan's read-only gate at every level, Full access included.
 */
export function coordinatorTurnPosture(
  level: ProviderExecutionPolicy,
  strict: boolean,
): ProviderExecutionPolicy {
  return strict ? "plan" : level;
}

export interface CoordinatorRoleFacts {
  readonly lifecycle: string;
  readonly coordinator: boolean;
  /** Set on a worker; a worker is never a coordinator. */
  readonly startedByCoordinator: boolean;
  /** A person put it under a coordinator that still directs it. */
  readonly directed?: boolean;
  readonly projectActive: boolean;
}

export type CoordinatorRoleDecision =
  | { readonly status: "allowed" }
  | { readonly status: "unchanged" }
  | { readonly status: "refused"; readonly message: string };

/** Whether a person may make a thread a coordinator, or stop it coordinating. */
export function decideCoordinatorRole(input: {
  readonly thread: CoordinatorRoleFacts;
  readonly make: boolean;
  /** Coordinators of the thread's Project now, this thread included if it is one. */
  readonly coordinatorsInProject: number;
  /** How many a checkout Project may hold, from Settings; absent is the default. */
  readonly coordinatorLimit?: number;
}): CoordinatorRoleDecision {
  if (input.make === input.thread.coordinator) return { status: "unchanged" };
  if (!input.make) return { status: "allowed" };
  if (input.thread.lifecycle === "archived") {
    return { status: "refused", message: "An archived thread cannot become a coordinator." };
  }
  if (!input.thread.projectActive) {
    return {
      status: "refused",
      message: "Choose a thread in an active Project that supports coordinators.",
    };
  }
  if (input.thread.startedByCoordinator) {
    return {
      status: "refused",
      message: "A worker thread cannot become a coordinator; its coordinator directs it.",
    };
  }
  if (input.thread.directed) {
    return {
      status: "refused",
      message: "Hand this thread back first. A coordinator directs it.",
    };
  }
  const limit = input.coordinatorLimit ?? MAX_COORDINATORS_PER_PROJECT;
  if (input.coordinatorsInProject >= limit) {
    return {
      status: "refused",
      message: `A Project may have at most ${limit === 1 ? "1 coordinator" : `${String(limit)} coordinators`}, the number set in Settings.`,
    };
  }
  return { status: "allowed" };
}

/**
 * Whether a checkout thread reads as a coordinator now. A thread holds the role
 * either on its own record or by being its Project's designated planner: the
 * planner reads as a coordinator whose starts always need approval, derived
 * from the designation so no journaled thread changes. A worker never
 * coordinates, and an archived thread directs nothing.
 */
export function readsAsCoordinator(thread: {
  readonly lifecycle: string;
  readonly coordinator: boolean;
  readonly startedByCoordinator: boolean;
  readonly designatedPlanner: boolean;
}): boolean {
  if (thread.lifecycle === "archived" || thread.startedByCoordinator) return false;
  return thread.coordinator || thread.designatedPlanner;
}

/** The Starting workers choice that applies in a Project: its override, else Settings. */
export function coordinatorStartingFor(input: {
  readonly settings: CoordinatorStartingChoice | undefined;
  readonly overrides: CoordinatorStartingByProject | undefined;
  readonly projectId: string;
}): CoordinatorStartingChoice {
  const override = input.overrides?.[input.projectId as keyof CoordinatorStartingByProject];
  return override ?? input.settings ?? "start-without-asking";
}

/** Whether automatic cross-provider worker review applies in a Project: override, else Settings, else off. */
export function coordinatorAutoReviewFor(input: {
  readonly settings: boolean | undefined;
  readonly overrides: CoordinatorAutoReviewByProject | undefined;
  readonly projectId: string;
}): boolean {
  const override = input.overrides?.[input.projectId as keyof CoordinatorAutoReviewByProject];
  return override ?? input.settings ?? false;
}

export type WorkerLevel = Exclude<ProviderExecutionPolicy, "plan">;

export type CoordinatorStartDecision =
  | {
      readonly status: "start" | "propose";
      readonly level: WorkerLevel;
    }
  | {
      readonly status: "refused";
      readonly reason: CoordinatorStartRefuseReason;
      readonly message: string;
    };

/**
 * Whether one `start` call may create a worker, or becomes a proposal, and
 * at which guardrail level. Where the person fixed the workers' level, every
 * worker starts at it, whatever the call names and whether or not the
 * coordinator is marked: a coordinator is marked as soon as it reads a worker,
 * and the level is the person's own choice. Otherwise a worker's level is the
 * one named, else the coordinator's, never higher than the coordinator's.
 * Under Strict it is also never Full access from a marked coordinator: there
 * the mark asks for confirmation on risky actions, and Full access would
 * switch that confirmation off at the start. Outside Strict the mark is only
 * carried to the worker.
 */
export function decideCoordinatorStart(input: {
  readonly caller:
    | {
        readonly coordinator: boolean;
        readonly lifecycle: string;
        readonly level: ProviderExecutionPolicy;
        readonly marked: boolean;
        /** Strict as the host resolved it for the caller; absent is Strict. */
        readonly strict?: boolean;
        /**
         * The caller is its Project's designated planner: it reads as a
         * coordinator, and its starts always become proposals whatever the
         * start setting, as the planner's always did.
         */
        readonly designatedPlanner?: boolean;
      }
    | undefined;
  readonly profileAllowsStart: boolean;
  readonly starting: CoordinatorStartingChoice;
  readonly openWorkers: number;
  readonly openWorkerLimit: number | undefined;
  readonly startsInLastHour: number;
  /** The coordinator's bounds as a person set them; absent is the defaults. */
  readonly bounds?: CoordinatorBounds | undefined;
  readonly requestedLevel: WorkerLevel | undefined;
  /** The level a person fixed for this coordinator's workers, if any. */
  readonly fixedWorkerLevel?: WorkerLevel | undefined;
}): CoordinatorStartDecision {
  const caller = input.caller;
  if (
    caller === undefined ||
    caller.lifecycle === "archived" ||
    !(caller.coordinator || caller.designatedPlanner === true)
  ) {
    return {
      status: "refused",
      reason: "unauthorized",
      message: "Only a coordinator thread may start workers.",
    };
  }
  if (!input.profileAllowsStart) {
    return {
      status: "refused",
      reason: "policy",
      message: "This thread's profile does not permit starting worker threads.",
    };
  }
  if (caller.level === "plan") {
    return {
      status: "refused",
      reason: "policy",
      message: "A coordinator with Plan access cannot start workers.",
    };
  }
  const limit = input.openWorkerLimit ?? DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT;
  if (input.openWorkers >= limit) {
    return {
      status: "refused",
      reason: "limit-reached",
      message: `This coordinator already has ${String(limit)} open workers. Wait for one to finish or be put away.`,
    };
  }
  const { startsPerHour } = coordinatorBoundsFor(input.bounds);
  if (input.startsInLastHour >= startsPerHour) {
    return {
      status: "refused",
      reason: "rate-limited",
      message: `This coordinator may start at most ${String(startsPerHour)} workers in an hour.`,
    };
  }
  const status =
    input.starting === "propose-for-approval" || caller.designatedPlanner === true
      ? "propose"
      : "start";
  if (input.fixedWorkerLevel !== undefined) return { status, level: input.fixedWorkerLevel };
  const ceiling = caller.level;
  const requested = input.requestedLevel;
  if (requested !== undefined && ACCESS_POSTURE_RANK[requested] > ACCESS_POSTURE_RANK[ceiling]) {
    return {
      status: "refused",
      reason: "policy",
      message: "A worker cannot start at a higher level than its coordinator.",
    };
  }
  const markCaps = caller.marked && caller.strict !== false;
  if (markCaps && requested === "full-access") {
    return {
      status: "refused",
      reason: "policy",
      message:
        "This coordinator has read outside content, so its workers cannot start at Full access.",
    };
  }
  const chosen: WorkerLevel = requested ?? ceiling;
  const level: WorkerLevel = markCaps && chosen === "full-access" ? "auto-accept-edits" : chosen;
  return { status, level };
}

export interface MessageWakeRecipientFacts {
  readonly messageWake: boolean;
  readonly coordinatorThreadId: string | undefined;
  readonly coordinatorWakeOff: boolean;
  /** Active Code outside Plan, no turn running or queued, not waiting for a person. */
  readonly idle: boolean;
}

export type MessageWakeDecision =
  | { readonly status: "wake" }
  | {
      readonly status: "carry";
      readonly reason: "switch-off" | "busy" | "hops" | "running" | "hourly";
    };

/**
 * Whether an admitted message (or a coordinator's state notice) starts a
 * turn on its recipient now. A message that does not wake still waits for
 * the recipient's next turn. A worker wakes for its own coordinator without
 * its switch: turning starting on was the person's consent to that.
 */
export function decideMessageWake(input: {
  readonly recipient: MessageWakeRecipientFacts;
  readonly senderThreadId: string;
  readonly hop: number;
  readonly wakeTurnRunning: boolean;
  readonly wakeTurnsInLastHour: number;
  /**
   * The bounds of the coordinator that directs the recipient (its own when it
   * coordinates); absent is the defaults.
   */
  readonly bounds?: CoordinatorBounds | undefined;
  /** The bounds from Settings for a thread no coordinator bounded. */
  readonly defaults?: MessageWakeDefaults | undefined;
  /**
   * False for a wake that no agent's answer caused, such as a playbook run's
   * own change: the rounds stop agents waking each other without end, and a
   * run is already finite, so only the hourly bound and the switch apply.
   */
  readonly countsRounds?: boolean;
}): MessageWakeDecision {
  const fromOwnCoordinator =
    input.recipient.coordinatorThreadId !== undefined &&
    input.recipient.coordinatorThreadId === input.senderThreadId &&
    !input.recipient.coordinatorWakeOff;
  if (!input.recipient.messageWake && !fromOwnCoordinator) {
    return { status: "carry", reason: "switch-off" };
  }
  const { rounds, wakesPerHour } = coordinatorBoundsFor(input.bounds, input.defaults);
  if (input.countsRounds !== false && input.hop >= rounds) {
    return { status: "carry", reason: "hops" };
  }
  if (input.wakeTurnRunning) return { status: "carry", reason: "running" };
  if (input.wakeTurnsInLastHour >= wakesPerHour) {
    return { status: "carry", reason: "hourly" };
  }
  if (!input.recipient.idle) return { status: "carry", reason: "busy" };
  return { status: "wake" };
}

/**
 * Whether a change in a worker that a coordinator's turn starts would wake the
 * coordinator again: its switch is on, and neither the hourly count nor the
 * rounds are used up. The worker's turn is one hop on from the turn that
 * started it, and its answer one more; a turn a person started counts none.
 */
export function workerChangeWouldWake(input: {
  readonly messageWake: boolean;
  /** The hop count of the wake that started the coordinator's turn; absent for any other turn. */
  readonly wakeHop: number | undefined;
  readonly wakeTurnsInLastHour: number;
  readonly bounds?: CoordinatorBounds | undefined;
  readonly defaults?: MessageWakeDefaults | undefined;
}): boolean {
  const { rounds, wakesPerHour } = coordinatorBoundsFor(input.bounds, input.defaults);
  const hop = input.wakeHop === undefined ? 1 : input.wakeHop + 2;
  return input.messageWake && hop < rounds && input.wakeTurnsInLastHour < wakesPerHour;
}

/** How many requests one worker may have waiting for an answer at once. */
export const MAX_OPEN_WORKER_ESCALATIONS = 4;

/**
 * Who a worker's request asks first. A blocked worker, and one that needs a
 * decision, has stopped for something only the person may be able to give, so
 * the person hears at once. What is unclear or out of scope is usually the
 * coordinator's own to settle, so it is asked first, and the person only when
 * it does not answer (docs/design/coordinator-threads.md#worker-escalation).
 */
export function workerEscalationAsksFirst(
  kind: CoordinatorEscalationKind,
): "person" | "coordinator" {
  return kind === "blocked" || kind === "needs-decision" ? "person" : "coordinator";
}

/**
 * Whether a worker's state change is worth a notice to its coordinator: its
 * turn ended, it started waiting for a person, or it became Done. Starting
 * to work is not, since the coordinator usually caused it.
 */
export function coordinatorNoticeFor(
  previous: CoordinatorWorkerState | undefined,
  next: CoordinatorWorkerState,
): boolean {
  if (previous === undefined || previous === next) return false;
  return next !== "working";
}

/**
 * Strictly closed-set host facts for one thread in a coordinator's roster or
 * state notice (never agent-written titles, paths, or summaries, so carrying
 * them never marks the coordinator as having read outside content).
 */
export interface CoordinatorEvidenceFacts {
  readonly pullRequest?: {
    readonly number: number;
    readonly state: "open" | "merged" | "closed" | "draft";
    readonly checks?: "passing" | "pending" | "failing" | "unknown";
  };
  readonly changedFiles?: number;
  readonly insertions?: number;
  readonly deletions?: number;
  readonly committedAhead?: number;
  readonly committedChanges?: true;
}

/** Formats closed-set host evidence for a single roster or notice line. */
export function formatCoordinatorEvidenceFacts(
  evidence: CoordinatorEvidenceFacts | undefined,
): string {
  if (evidence === undefined) return "";
  const parts: string[] = [];
  if (evidence.pullRequest !== undefined) {
    const checks =
      evidence.pullRequest.checks !== undefined && evidence.pullRequest.checks !== "unknown"
        ? ` checks:${evidence.pullRequest.checks}`
        : "";
    parts.push(`PR #${String(evidence.pullRequest.number)} ${evidence.pullRequest.state}${checks}`);
  }
  if (evidence.changedFiles !== undefined && evidence.changedFiles > 0) {
    const diff =
      evidence.insertions !== undefined && evidence.deletions !== undefined
        ? ` +${String(evidence.insertions)}/-${String(evidence.deletions)}`
        : "";
    const noun = evidence.changedFiles === 1 ? "file" : "files";
    parts.push(`${String(evidence.changedFiles)} ${noun}${diff}`);
  }
  if (evidence.committedAhead !== undefined && evidence.committedAhead > 0) {
    const noun = evidence.committedAhead === 1 ? "commit" : "commits";
    parts.push(`${String(evidence.committedAhead)} ${noun} ahead`);
  } else if (evidence.committedChanges === true) {
    parts.push("committed changes");
  }
  return parts.length === 0 ? "" : `, ${parts.join(", ")}`;
}

export interface CoordinatorAfterWorkerFact {
  readonly id: string;
  readonly lifecycle: string;
  readonly settled: boolean;
  readonly branchIntent?: string;
  /**
   * Set when the host knows this prerequisite can never settle, and why: its
   * thread was deleted or moved to another Project, its proposal was declined,
   * or its queued start ended without a worker. Work named after it is
   * refused with that reason instead of waiting for good.
   */
  readonly ended?: CoordinatorAfterEnded;
  /** The prerequisite's title, when the host has one, for the refusal text. */
  readonly title?: string;
}

export type CoordinatorAfterEnded = "deleted" | "moved" | "declined" | "not-started";

function afterEndedMessage(
  reference: string,
  worker: CoordinatorAfterWorkerFact & { readonly ended: CoordinatorAfterEnded },
): string {
  const name =
    worker.title === undefined ? `Worker ${reference}` : `"${worker.title}" (${reference})`;
  switch (worker.ended) {
    case "deleted":
      return `${name} was deleted, so work cannot run after it.`;
    case "moved":
      return `${name} moved to another Project, so work here cannot run after it.`;
    case "declined":
      return `${name} was declined, so work cannot run after it.`;
    case "not-started":
      return `${name} never started, so work cannot run after it.`;
  }
}

export type CoordinatorAfterDecision =
  | {
      readonly status: "ready";
      readonly dependencyIds: ReadonlyArray<string>;
      readonly baseBranch?: string;
    }
  | {
      readonly status: "wait";
      readonly dependencyIds: ReadonlyArray<string>;
      readonly pendingIds: ReadonlyArray<string>;
    }
  | {
      readonly status: "refused";
      readonly reason: "policy";
      readonly message: string;
    };

/**
 * Validates `after` and `baseFromDependency` on a coordinator `start` call.
 * Every dependency must be a worker started by this same coordinator, must not
 * be duplicated, and must not already be archived without settling.
 */
export function validateCoordinatorAfter(input: {
  readonly after: ReadonlyArray<string> | undefined;
  readonly baseFromDependency?: boolean;
  readonly ownWorkers: ReadonlyMap<string, CoordinatorAfterWorkerFact>;
}): CoordinatorAfterDecision {
  if (input.after === undefined || input.after.length === 0) {
    if (input.baseFromDependency === true) {
      return {
        status: "refused",
        reason: "policy",
        message: "baseFromDependency requires after to name exactly one worker.",
      };
    }
    return { status: "ready", dependencyIds: [] };
  }
  if (input.baseFromDependency === true && input.after.length !== 1) {
    return {
      status: "refused",
      reason: "policy",
      message: "baseFromDependency requires after to name exactly one worker.",
    };
  }
  const seen = new Set<string>();
  const dependencyIds: string[] = [];
  const pendingIds: string[] = [];
  let singleBranch: string | undefined;
  for (const reference of input.after) {
    const id = reference.split("@")[0] ?? reference;
    if (seen.has(id)) {
      return {
        status: "refused",
        reason: "policy",
        message: "after must not repeat the same worker reference.",
      };
    }
    const worker = input.ownWorkers.get(id);
    if (worker === undefined) {
      return {
        status: "refused",
        reason: "policy",
        message: `after may only name workers started by this coordinator (${reference} is unknown).`,
      };
    }
    if (worker.ended !== undefined) {
      return {
        status: "refused",
        reason: "policy",
        message: afterEndedMessage(reference, { ...worker, ended: worker.ended }),
      };
    }
    if (worker.lifecycle === "archived" && !worker.settled) {
      return {
        status: "refused",
        reason: "policy",
        message: `Worker ${reference} was archived without settling and cannot satisfy after.`,
      };
    }
    seen.add(id);
    dependencyIds.push(worker.id);
    if (!worker.settled) pendingIds.push(worker.id);
    singleBranch = worker.branchIntent;
  }
  if (pendingIds.length > 0) {
    return { status: "wait", dependencyIds, pendingIds };
  }
  return {
    status: "ready",
    dependencyIds,
    ...(input.baseFromDependency === true && singleBranch !== undefined
      ? { baseBranch: singleBranch }
      : {}),
  };
}
