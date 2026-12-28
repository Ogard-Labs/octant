import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT,
  type CoordinatorBounds,
  type CoordinatorStartRefuseReason,
  type CoordinatorStartingChoice,
  type ProjectId,
  type ProjectLifecycle,
  type ProjectType,
  type FolderThreadAccess,
  type WorkCoordinatorDesignation,
  type WorkCoordinatorDesignationRefusalReason,
  type WorkCoordinatorProposal,
  type WorkCoordinatorStartInput,
  type WorkCoordinatorWorkerLevel,
  type ThreadId,
} from "@octant/contracts";
import { coordinatorBoundsFor } from "./coordinatorPolicy";
import { folderThreadAccessWithin } from "./guardrailPolicy";

/**
 * Pure coordinator policy for folder Projects (docs/design/coordinator-threads.md).
 *
 * A folder Project may designate at most one active non-worker folder thread as its
 * coordinator. Only that thread may propose or start sibling Work worker
 * threads in the same folder Project; below Full access starts always become
 * proposals awaiting a person's confirmation, and at Full access they follow
 * the Project/Settings starting choice under the same open-worker, hourly,
 * ceiling, and outside-content bounds as Code coordinators.
 */

export interface WorkCoordinatorProjectFacts {
  readonly id: ProjectId;
  readonly type: ProjectType;
  readonly lifecycle: ProjectLifecycle;
}

export interface FolderCoordinatorThreadFacts {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly lifecycle: "active" | "archived" | "deleting" | "deleted";
  readonly coordinatorThreadId?: ThreadId | undefined;
}

export interface WorkCoordinatorRefusal<Reason extends string> {
  readonly status: "refused";
  readonly reason: Reason;
  readonly message: string;
}

function refusal<Reason extends string>(
  reason: Reason,
  message: string,
): WorkCoordinatorRefusal<Reason> {
  return { status: "refused", reason, message };
}

function requireActiveWorkProject(
  project: WorkCoordinatorProjectFacts | undefined,
):
  | { readonly status: "ok"; readonly project: WorkCoordinatorProjectFacts }
  | WorkCoordinatorRefusal<"project-unavailable"> {
  if (project === undefined) {
    return refusal("project-unavailable", "The Project was not found.");
  }
  if (project.type !== THREAD_ROUTE.folder) {
    return refusal("project-unavailable", "This Project does not support a folder coordinator.");
  }
  if (project.lifecycle !== "active") {
    return refusal("project-unavailable", "An archived Project cannot change its coordinator.");
  }
  return { status: "ok", project };
}

/**
 * Maps `octant_threads` `start` level input (including Code's `approval-gated`
 * alias) into a Work worker level.
 */
export function normalizeWorkCoordinatorLevel(
  level: WorkCoordinatorStartInput["level"],
): WorkCoordinatorWorkerLevel | undefined {
  if (level === undefined) return undefined;
  return level === "approval-gated" ? "ask-first" : level;
}

/**
 * The effective Work access level for a coordinator's own turn. Outside Strict
 * it follows its thread's level; under Strict it keeps Plan's read-only gate
 * while its stored level remains the ceiling for workers it starts.
 */
export function workCoordinatorTurnAccess(
  access: FolderThreadAccess,
  strict: boolean,
): FolderThreadAccess {
  return strict ? "plan" : access;
}

export type WorkCoordinatorDesignationDecision =
  | { readonly status: "designate" }
  | WorkCoordinatorRefusal<WorkCoordinatorDesignationRefusalReason>;

export function decideWorkCoordinatorDesignation(input: {
  readonly project: WorkCoordinatorProjectFacts | undefined;
  readonly thread: FolderCoordinatorThreadFacts | undefined;
  readonly currentDesignation: WorkCoordinatorDesignation | undefined;
  /**
   * False when an existing designated coordinator thread was archived, deleted,
   * or moved out of this Project so a replacement may take over cleanly.
   * Absent reads as true.
   */
  readonly currentCoordinatorActive?: boolean;
}): WorkCoordinatorDesignationDecision {
  const project = requireActiveWorkProject(input.project);
  if (project.status === "refused") return project;
  if (input.thread === undefined) {
    return refusal("thread-not-found", "The thread to designate was not found.");
  }
  if (String(input.thread.projectId) !== String(project.project.id)) {
    return refusal(
      "thread-in-another-project",
      "A coordinator thread must belong to the Project it coordinates.",
    );
  }
  if (input.thread.lifecycle !== "active") {
    return refusal("thread-archived", "Choose an active thread to coordinate this Project.");
  }
  if (input.thread.coordinatorThreadId !== undefined) {
    return refusal(
      "thread-is-worker",
      "A worker thread cannot become a coordinator; its coordinator directs it.",
    );
  }
  if (input.currentDesignation?.kind === "designated" && input.currentCoordinatorActive !== false) {
    return refusal(
      "coordinator-already-designated",
      "This Project already has a coordinator thread. Remove it first.",
    );
  }
  return { status: "designate" };
}

export type WorkCoordinatorUndesignationDecision =
  | { readonly status: "undesignate" }
  | WorkCoordinatorRefusal<WorkCoordinatorDesignationRefusalReason>;

export function decideWorkCoordinatorUndesignation(input: {
  readonly project: WorkCoordinatorProjectFacts | undefined;
  readonly currentDesignation: WorkCoordinatorDesignation | undefined;
}): WorkCoordinatorUndesignationDecision {
  const project = requireActiveWorkProject(input.project);
  if (project.status === "refused") return project;
  if (input.currentDesignation?.kind !== "designated") {
    return refusal(
      "no-coordinator-designated",
      "This Project has no coordinator thread to remove.",
    );
  }
  return { status: "undesignate" };
}

/**
 * Whether a folder thread currently reads as its folder Project's active
 * coordinator. Workers and non-active threads never coordinate, and a thread
 * moved into another Project loses any designation tied to its former Project.
 */
export function readsAsWorkCoordinator(input: {
  readonly thread: FolderCoordinatorThreadFacts | undefined;
  readonly designation: WorkCoordinatorDesignation | undefined;
}): boolean {
  const { thread, designation } = input;
  if (thread === undefined || designation === undefined) return false;
  if (thread.lifecycle !== "active" || thread.coordinatorThreadId !== undefined) return false;
  if (designation.kind !== "designated") return false;
  return (
    String(designation.coordinatorThreadId) === String(thread.id) &&
    String(designation.projectId) === String(thread.projectId)
  );
}

export type WorkCoordinatorStartDecision =
  | {
      readonly status: "start" | "propose";
      readonly level: WorkCoordinatorWorkerLevel;
    }
  | WorkCoordinatorRefusal<CoordinatorStartRefuseReason>;

/**
 * Whether a Work coordinator's `start` call creates a sibling Work worker
 * directly or journals an approval-gated proposal, and at which Work access
 * level. Below Full access starts always propose so a person confirms every
 * new worker; at Full access starts follow the Project/Settings starting choice
 * under the same open-worker, hourly, ceiling, and Strict outside-content rules
 * as Code coordinators.
 */
export function decideWorkCoordinatorStart(input: {
  readonly caller:
    | {
        readonly designatedCoordinator: boolean;
        readonly lifecycle: "active" | "archived" | "deleting" | "deleted";
        readonly access: FolderThreadAccess;
        readonly marked: boolean;
        readonly strict?: boolean;
        readonly startedByCoordinator?: boolean;
      }
    | undefined;
  readonly profileAllowsStart: boolean;
  readonly starting: CoordinatorStartingChoice;
  readonly openWorkers: number;
  readonly openWorkerLimit: number | undefined;
  readonly startsInLastHour: number;
  readonly bounds?: CoordinatorBounds | undefined;
  readonly requestedLevel: WorkCoordinatorWorkerLevel | undefined;
  readonly fixedWorkerLevel?: WorkCoordinatorWorkerLevel | undefined;
}): WorkCoordinatorStartDecision {
  const caller = input.caller;
  if (
    caller === undefined ||
    caller.lifecycle !== "active" ||
    !caller.designatedCoordinator ||
    caller.startedByCoordinator === true
  ) {
    return refusal("unauthorized", "Only a coordinator thread may start workers.");
  }
  if (!input.profileAllowsStart) {
    return refusal("policy", "This thread's profile does not permit starting worker threads.");
  }
  if (caller.access === "plan") {
    return refusal("policy", "A coordinator with Plan access cannot start workers.");
  }
  const limit = input.openWorkerLimit ?? DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT;
  if (input.openWorkers >= limit) {
    return refusal(
      "limit-reached",
      `This coordinator already has ${String(limit)} open workers. Wait for one to finish or be settled.`,
    );
  }
  const { startsPerHour } = coordinatorBoundsFor(input.bounds);
  if (input.startsInLastHour >= startsPerHour) {
    return refusal(
      "rate-limited",
      `This coordinator may start at most ${String(startsPerHour)} workers in an hour.`,
    );
  }
  const status: "start" | "propose" =
    caller.access === "full-access" && input.starting === "start-without-asking"
      ? "start"
      : "propose";
  if (input.fixedWorkerLevel !== undefined) {
    return { status, level: input.fixedWorkerLevel };
  }
  const ceiling: WorkCoordinatorWorkerLevel = caller.access;
  const requested = input.requestedLevel;
  if (requested !== undefined && !folderThreadAccessWithin(requested, ceiling)) {
    return refusal("policy", "A worker cannot start at a higher level than its coordinator.");
  }
  const markCaps = caller.marked && caller.strict !== false;
  if (markCaps && requested === "full-access") {
    return refusal(
      "policy",
      "This coordinator has read outside content, so its workers cannot start at Full access.",
    );
  }
  const chosen: WorkCoordinatorWorkerLevel = requested ?? ceiling;
  const level: WorkCoordinatorWorkerLevel =
    markCaps && chosen === "full-access" ? "auto-accept-edits" : chosen;
  return { status, level };
}

export type WorkCoordinatorProposalResolutionDecision =
  | {
      readonly status: "allowed";
      readonly proposal: WorkCoordinatorProposal;
      readonly effectiveAccess?: FolderThreadAccess;
    }
  | WorkCoordinatorRefusal<
      | "proposal-not-found"
      | "proposal-not-pending"
      | "creation-project-mismatch"
      | "creation-above-proposed-level"
    >;

/**
 * Whether a person's confirm or decline may resolve a Work coordinator
 * proposal. A confirm must create inside the proposal's own folder Project and
 * never above the proposed guardrail level; omitting `creationAccess` defaults
 * to the proposed level so server-side creation cannot escalate to a higher
 * Project or host default.
 */
export function decideWorkCoordinatorProposalResolution(input: {
  readonly proposal: WorkCoordinatorProposal | undefined;
  readonly action: "confirm" | "decline";
  readonly creationProjectId?: ProjectId;
  readonly creationAccess?: FolderThreadAccess;
}): WorkCoordinatorProposalResolutionDecision {
  if (input.proposal === undefined) {
    return refusal("proposal-not-found", "The proposal was not found.");
  }
  if (input.proposal.status !== "pending") {
    return refusal("proposal-not-pending", "The proposal was already resolved.");
  }
  if (input.action === "confirm") {
    if (
      input.creationProjectId === undefined ||
      String(input.creationProjectId) !== String(input.proposal.projectId)
    ) {
      return refusal(
        "creation-project-mismatch",
        "A confirmed proposal must create its thread in the same Project.",
      );
    }
    const proposedLevel = input.proposal.workerOptions?.access;
    const effectiveAccess = input.creationAccess ?? proposedLevel;
    if (
      proposedLevel !== undefined &&
      effectiveAccess !== undefined &&
      !folderThreadAccessWithin(effectiveAccess, proposedLevel)
    ) {
      return refusal(
        "creation-above-proposed-level",
        "This worker was proposed at a lower guardrail level. Choose that level or lower.",
      );
    }
    return {
      status: "allowed",
      proposal: input.proposal,
      ...(effectiveAccess === undefined ? {} : { effectiveAccess }),
    };
  }
  return { status: "allowed", proposal: input.proposal };
}
