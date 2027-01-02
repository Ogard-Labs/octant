import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  CodePlannerDesignation,
  CodePlannerDesignationRefusalReason,
  CodePlannerWorkProposal,
  ThreadId,
  ThreadLifecycleWithCheckout,
  ProjectId,
  ProjectLifecycle,
  ProjectType,
} from "@octant/contracts";
import {
  MAX_COORDINATORS_PER_PROJECT,
  MAX_PENDING_CODE_PLANNER_PROPOSALS,
} from "@octant/contracts";

/**
 * Pure planner policy for checkout Projects.
 *
 * A checkout Project may designate exactly one of its own checkout threads as the
 * planner thread. Only that thread's agent may read the Project's board or
 * propose work, a proposal is advisory until the user confirms it, and every
 * refusal here is a value the server returns, never an exception. The server
 * gathers the facts and journals the outcome; nothing in this module reads
 * storage or performs I/O.
 */

export interface CodePlannerProjectFacts {
  readonly id: ProjectId;
  readonly type: ProjectType;
  readonly lifecycle: ProjectLifecycle;
}

export interface CheckoutPlannerThreadFacts {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly lifecycle: ThreadLifecycleWithCheckout;
}

export interface CodePlannerRefusal<Reason extends string> {
  readonly status: "refused";
  readonly reason: Reason;
  readonly message: string;
}

export type CodePlannerDesignationDecision =
  | { readonly status: "designate" }
  | CodePlannerRefusal<CodePlannerDesignationRefusalReason>;

const NO_THREAD_SURVEYS_THE_BOARD = "No thread is chosen to survey this Project's board.";

function refusal<Reason extends string>(
  reason: Reason,
  message: string,
): CodePlannerRefusal<Reason> {
  return { status: "refused", reason, message };
}

function requireActiveCodeProject(
  project: CodePlannerProjectFacts | undefined,
):
  | { readonly status: "ok"; readonly project: CodePlannerProjectFacts }
  | CodePlannerRefusal<"project-unavailable"> {
  if (project === undefined) {
    return refusal("project-unavailable", "The Project was not found.");
  }
  if (project.type !== THREAD_ROUTE.checkout) {
    return refusal(
      "project-unavailable",
      "This Project cannot have a thread that surveys its board.",
    );
  }
  if (project.lifecycle !== "active") {
    return refusal(
      "project-unavailable",
      "An archived Project cannot change which thread surveys its board.",
    );
  }
  return { status: "ok", project };
}

export function decideCodePlannerDesignation(input: {
  readonly project: CodePlannerProjectFacts | undefined;
  readonly thread: CheckoutPlannerThreadFacts | undefined;
  readonly currentDesignation: CodePlannerDesignation | undefined;
  /**
   * The designated planner reads as a coordinator
   * (docs/design/coordinator-threads.md), so a worker cannot hold the
   * designation and it counts toward the Project's coordinator limit.
   * `otherCoordinators` counts the Project's coordinators other than the
   * thread itself.
   */
  readonly coordinatorFacts?: {
    readonly startedByCoordinator: boolean;
    /** A person put it under a coordinator that still directs it. */
    readonly directed?: boolean;
    /** Already a coordinator by its own record, so already counted. */
    readonly threadIsCoordinator: boolean;
    readonly otherCoordinators: number;
    /** How many coordinators a checkout Project may hold, from Settings; absent is the default. */
    readonly coordinatorLimit?: number;
  };
}): CodePlannerDesignationDecision {
  const project = requireActiveCodeProject(input.project);
  if (project.status === "refused") return project;
  if (input.thread === undefined) {
    return refusal("thread-not-found", "The thread you chose was not found.");
  }
  if (String(input.thread.projectId) !== String(project.project.id)) {
    return refusal(
      "thread-in-another-project",
      "The thread that surveys the board must belong to this Project.",
    );
  }
  if (input.thread.lifecycle === "archived") {
    return refusal("thread-archived", "An archived thread cannot survey the board.");
  }
  if (input.currentDesignation?.kind === "designated") {
    // One planner per Project, full stop: re-designating even the same thread
    // refuses so a stale window learns the designation it holds is current.
    return refusal(
      "planner-already-designated",
      "This Project already has a thread that surveys its board. Stop using it first.",
    );
  }
  const coordinatorFacts = input.coordinatorFacts;
  if (coordinatorFacts?.startedByCoordinator === true) {
    return refusal(
      "thread-is-worker",
      "A worker cannot survey the board. Its coordinator directs it.",
    );
  }
  if (coordinatorFacts?.directed === true) {
    return refusal(
      "thread-is-worker",
      "Hand this thread back first. A coordinator directs it, so it cannot survey the board.",
    );
  }
  const coordinatorLimit = coordinatorFacts?.coordinatorLimit ?? MAX_COORDINATORS_PER_PROJECT;
  if (
    coordinatorFacts !== undefined &&
    !coordinatorFacts.threadIsCoordinator &&
    coordinatorFacts.otherCoordinators >= coordinatorLimit
  ) {
    return refusal(
      "coordinator-limit-reached",
      `A Project may have at most ${coordinatorLimit === 1 ? "1 coordinator" : `${String(coordinatorLimit)} coordinators`}, the number set in Settings. The thread that surveys the board counts as one.`,
    );
  }
  return { status: "designate" };
}

export type CodePlannerUndesignationDecision =
  | { readonly status: "undesignate" }
  | CodePlannerRefusal<CodePlannerDesignationRefusalReason>;

export function decideCodePlannerUndesignation(input: {
  readonly project: CodePlannerProjectFacts | undefined;
  readonly currentDesignation: CodePlannerDesignation | undefined;
}): CodePlannerUndesignationDecision {
  const project = requireActiveCodeProject(input.project);
  if (project.status === "refused") return project;
  if (input.currentDesignation?.kind !== "designated") {
    return refusal("no-planner-designated", NO_THREAD_SURVEYS_THE_BOARD);
  }
  return { status: "undesignate" };
}

export type CodePlannerAccessRefusalReason =
  | "no-planner-designated"
  | "not-the-planner-thread"
  | "planner-thread-unavailable";

export type CodePlannerBoardAccessDecision =
  | { readonly status: "allowed"; readonly projectId: ProjectId }
  | CodePlannerRefusal<CodePlannerAccessRefusalReason>;

/**
 * Whether a thread's agent may read its Project's board. Checked on every
 * call, so an undesignation takes effect immediately even for a turn that is
 * already running.
 */
export function decideCodePlannerBoardAccess(input: {
  readonly thread: CheckoutPlannerThreadFacts | undefined;
  readonly designation: CodePlannerDesignation | undefined;
}): CodePlannerBoardAccessDecision {
  if (input.thread === undefined || input.thread.lifecycle === "archived") {
    return refusal("planner-thread-unavailable", "The calling thread is not available.");
  }
  if (input.designation === undefined || input.designation.kind !== "designated") {
    return refusal("no-planner-designated", NO_THREAD_SURVEYS_THE_BOARD);
  }
  if (String(input.designation.plannerThreadId) !== String(input.thread.id)) {
    return refusal(
      "not-the-planner-thread",
      "Only the thread chosen to survey this Project's board may read it.",
    );
  }
  return { status: "allowed", projectId: input.thread.projectId };
}

export type CodePlannerProposalSubmissionDecision =
  | { readonly status: "allowed"; readonly projectId: ProjectId }
  | CodePlannerRefusal<CodePlannerAccessRefusalReason | "too-many-pending-proposals">;

export function decideCodePlannerProposalSubmission(input: {
  readonly thread: CheckoutPlannerThreadFacts | undefined;
  readonly designation: CodePlannerDesignation | undefined;
  readonly pendingProposals: number;
}): CodePlannerProposalSubmissionDecision {
  const access = decideCodePlannerBoardAccess(input);
  if (access.status === "refused") return access;
  if (input.pendingProposals >= MAX_PENDING_CODE_PLANNER_PROPOSALS) {
    return refusal(
      "too-many-pending-proposals",
      "This Project already has the maximum number of unresolved proposals.",
    );
  }
  return access;
}

export type CodePlannerProposalResolutionDecision =
  | { readonly status: "allowed"; readonly proposal: CodePlannerWorkProposal }
  | CodePlannerRefusal<"proposal-not-found" | "proposal-not-pending" | "creation-project-mismatch">;

/**
 * Whether the user's confirm or decline may resolve a proposal. A confirm must
 * create inside the proposal's own Project: the proposal never becomes a way
 * to reach into another Project's checkout.
 *
 * A proposal that was approved and queued behind a prerequisite has no worker
 * yet, so a person can still decline it. It cannot be confirmed a second time.
 */
export function decideCodePlannerProposalResolution(input: {
  readonly proposal: CodePlannerWorkProposal | undefined;
  readonly action: "confirm" | "decline";
  readonly creationProjectId?: ProjectId;
}): CodePlannerProposalResolutionDecision {
  if (input.proposal === undefined) {
    return refusal("proposal-not-found", "The proposal was not found.");
  }
  const undecided =
    input.proposal.status === "pending" ||
    (input.action === "decline" && input.proposal.status === "queued");
  if (!undecided) {
    return refusal("proposal-not-pending", "The proposal was already resolved.");
  }
  if (
    input.action === "confirm" &&
    (input.creationProjectId === undefined ||
      String(input.creationProjectId) !== String(input.proposal.projectId))
  ) {
    return refusal(
      "creation-project-mismatch",
      "A confirmed proposal must create its thread in the proposal's own Project.",
    );
  }
  return { status: "allowed", proposal: input.proposal };
}
