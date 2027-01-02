import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  ActorId,
  CorrelationId,
  EventActorProviderInstanceId,
  EventActorThreadId,
  EventId,
  LOCAL_HOST_ID,
  MAX_PENDING_WORK_COORDINATOR_PROPOSALS,
  UtcTimestamp,
  WORK_COORDINATOR_AGGREGATE_TYPE,
  WORK_COORDINATOR_EVENT_NAMES,
  WORK_COORDINATOR_PROPOSAL_AGGREGATE_TYPE,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeThreadWorkingDirectory,
  decodeWorkCoordinatorCommand,
  decodeWorkCoordinatorProposal,
  decodeWorkCoordinatorProposalCommand,
  decodeWorkCoordinatorProposalId,
  decodeWorkCoordinatorStartInput,
  decodeWorkCoordinatorView,
  decodeThreadId,
  type ThreadId,
  FolderThreadFailure as FolderThreadFailureSchema,
  type CoordinatorWorkerState,
  type CreateFolderThreadCommand,
  type EventActor,
  type MessageSender,
  type Project,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderModelOption,
  type ProviderModelOptionValues,
  type SiblingThreadState,
  type ThreadWorkingDirectory,
  type WindowId,
  type WorkCoordinatorCommandOutcome,
  type WorkCoordinatorDesignation,
  type WorkCoordinatorProposal,
  type WorkCoordinatorProposalOutcome,
  type WorkCoordinatorStartInput,
  type WorkCoordinatorView,
  type WorkCoordinatorWorkerLevel,
  type FolderSettings,
  type ThreadWithFolderGrant,
  type FolderThreadCommandResult,
  type FolderThreadFailure,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import {
  coordinatorNoticeFor,
  coordinatorStartingFor,
  decideWorkCoordinatorDesignation,
  decideWorkCoordinatorProposalResolution,
  decideWorkCoordinatorStart,
  decideWorkCoordinatorUndesignation,
  normalizeWorkCoordinatorLevel,
  parseAnySiblingThreadReference,
  readsAsWorkCoordinator,
  resolveOrchestrationModelOptionValues,
  resolveProviderInstanceIdentifier,
  folderAccessOf,
  type OfferedProviderModels,
  type WorkCoordinatorProjectFacts,
  type FolderCoordinatorThreadFacts,
} from "@octant/domain";
import { Schema } from "effect";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import type { InheritedExternalContentMark } from "../context/inheritedExternalContentMark";
import {
  LINKED_WORKER_GUIDANCE,
  type LinkedWorkerChange,
  type LinkedWorkerPort,
  type LinkedPlacement,
} from "../coordinator/linkedWorkers";
import type { CoordinatorCounts } from "../coordinator/coordinatorCountStore";
import { END_TURN_GUIDANCE } from "../coordinator/coordinatorGuidance";
import { OwedWakes } from "../coordinator/owedWakes";
import {
  describeWorkerOutcome,
  workerOutcome,
  type CoordinatorTurn,
  type WorkerOutcome,
} from "../coordinator/workerOutcome";
import { coordinatorSender } from "../messageSender/messageSender";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { CoordinatorToolPort } from "../siblingThreads/siblingThreadTools";
import {
  CoordinatorVoiceBriefingController,
  type CoordinatorVoiceDispatchPort,
} from "../coordinator/coordinatorVoiceBriefing";
import type { CoordinatorVoiceEvidenceItem } from "@octant/domain";
import type { WorkCoordinatorProjection } from "./workCoordinatorProjection";
import type { FolderThreadExecutionContext } from "./folderThreadService";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeEventActorProviderInstanceId = Schema.decodeUnknownSync(EventActorProviderInstanceId);
const decodeEventActorThreadId = Schema.decodeUnknownSync(EventActorThreadId);
const decodeFolderThreadFailure = Schema.decodeUnknownSync(FolderThreadFailureSchema);

export const MAX_WORK_COORDINATOR_ROSTER_ROWS = 32;
const HOUR_MS = 60 * 60_000;

interface PendingWorkNotice extends WorkerOutcome {
  readonly state: CoordinatorWorkerState;
  readonly at: string;
}

function workDoneReason(worker: ThreadWithFolderGrant): WorkerOutcome["doneReason"] {
  if (worker.completedAt !== undefined && worker.settledBy !== undefined) return worker.settledBy;
  if (worker.completionConfirmed === true) return "marked-done";
  return worker.lifecycle === "active" ? undefined : worker.lifecycle;
}

function isLocalWorker(
  thread: ThreadWithFolderGrant | undefined,
  coordinator: ThreadWithFolderGrant,
): thread is ThreadWithFolderGrant {
  return (
    thread?.coordinatorThreadId === coordinator.id &&
    thread.projectId === coordinator.projectId &&
    thread.lifecycle !== "deleted"
  );
}

type ToolAnswer = { readonly result: unknown; readonly isError: boolean };

export interface WorkCoordinatorServiceOptions {
  readonly linkedWorkers?: () => LinkedWorkerPort | undefined;
  readonly isProjectConversation?: (thread: ThreadWithFolderGrant) => boolean;
  readonly hasProjectConversations?: () => boolean;
  readonly journal: {
    readonly append: (request: {
      readonly aggregate: {
        readonly aggregateType: string;
        readonly aggregateId: string;
      };
      readonly expectedVersion: number;
      readonly events: ReadonlyArray<{
        readonly eventId: string;
        readonly eventName: string;
        readonly eventVersion: 1;
        readonly correlationId: string;
        readonly actor: EventActor;
        readonly occurredAt: string;
        readonly payload: unknown;
      }>;
    }) => void;
  };
  readonly projection: WorkCoordinatorProjection;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly readThreads: () => ReadonlyArray<ThreadWithFolderGrant>;
  readonly readSettings: () => FolderSettings | undefined;
  readonly canAccessProject: (windowId: WindowId, projectId: ProjectId) => boolean;
  readonly providerKnown: (providerInstanceId: string) => boolean;
  readonly providerModels?: () => ReadonlyArray<OfferedProviderModels>;
  readonly readModelOptions?: (
    providerInstanceId: string,
    modelId: string,
  ) => ReadonlyArray<ProviderModelOption> | undefined;
  readonly isMarked: (threadId: string) => boolean;
  readonly isStrict?: (threadId: string) => boolean;
  readonly threadState: (
    threadId: ThreadId,
  ) => "working" | "waiting-for-person" | "idle" | undefined;
  /**
   * Whether all the thread waits on is a usage limit that holds it no longer:
   * the reset has passed, or the limit named none. Nothing is journaled when a
   * reset passes, so a coordinator's wake asks for itself.
   */
  readonly usageLimitCleared?: (threadId: ThreadId) => boolean;
  readonly latestTurn: (threadId: ThreadId) => CoordinatorTurn | undefined;
  readonly resolveWorkingDirectory: (
    authoritativeRoot: string,
    workingDirectory: ThreadWorkingDirectory,
  ) => Promise<string>;
  readonly createThread: (
    authenticatedWindowId: WindowId,
    creation: CreateFolderThreadCommand,
    executionContext: FolderThreadExecutionContext,
  ) => Promise<
    | FolderThreadCommandResult
    | { readonly kind: "creation-not-started"; readonly failure: FolderThreadFailure }
  >;
  readonly startHostTurn: (
    threadId: ThreadId,
    prompt: string,
    sender: MessageSender,
  ) => Promise<
    | { readonly status: "started"; readonly turnId: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  readonly enableMessageWake?: (threadId: ThreadId, actor: EventActor) => void;
  readonly counts: Pick<CoordinatorCounts, "recordStart" | "startsSince">;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly now: () => number;
  /** Wakes the coordinator for a worker's change under its bounds, and says whether it decided to. */
  readonly onWorkerNotice?: (
    input: WorkerNoticeWake & { readonly others?: number },
  ) => Promise<boolean>;
  /** Counts the round of a worker that this coordinator's turn started. */
  readonly onWorkerStarted?: (input: {
    readonly coordinatorThreadId: ThreadId;
    readonly workerThreadId: ThreadId;
    readonly turnId: string;
  }) => void;
  /** Whether a change in a worker this coordinator's turn starts would wake it again. */
  readonly workerChangeWouldWake?: (coordinatorThreadId: ThreadId) => boolean;
}

type WorkerNoticeWake = WorkerOutcome & {
  readonly coordinatorThreadId: ThreadId;
  readonly workerThreadId: ThreadId;
  readonly state: CoordinatorWorkerState;
  readonly linked?: LinkedWorkerChange;
};

export class WorkCoordinatorServiceError extends Error {
  override readonly name = "WorkCoordinatorServiceError";

  constructor(readonly failure: FolderThreadFailure) {
    super(failure.message);
  }
}

/**
 * Owns folder Project coordinator designation, approval-gated worker proposals,
 * direct worker starts at Full access, host-written coordinator rosters, and
 * worker state notices.
 *
 * Strictly scoped to folder Projects and Work sibling threads: never converts
 * thread kinds, never creates Code worktrees, and routes every created worker
 * through the same folder grant checks as manual thread creation.
 */
export class WorkCoordinatorService implements CoordinatorToolPort {
  readonly #options: WorkCoordinatorServiceOptions;
  readonly #creating = new Set<string>();
  readonly #startsInFlight = new Map<string, Promise<ToolAnswer>>();
  readonly #lastState = new Map<string, CoordinatorWorkerState>();
  readonly #lastTurn = new Map<string, string | undefined>();
  readonly #notices = new Map<string, Map<string, PendingWorkNotice>>();
  readonly #owedWakes = new OwedWakes<WorkerNoticeWake>();
  #sweeping = false;

  constructor(options: WorkCoordinatorServiceOptions) {
    this.#options = options;
  }

  readView(authenticatedWindowId: WindowId, projectIdInput: unknown): WorkCoordinatorView {
    const projectId = this.#decodeProjectId(projectIdInput);
    const project = this.#options.readProject(projectId);
    if (project === undefined || project.type !== THREAD_ROUTE.folder) {
      throw new WorkCoordinatorServiceError(
        decodeFolderThreadFailure({ category: "invalid", message: "Project was not found." }),
      );
    }
    this.#assertWindowAccess(authenticatedWindowId, projectId);
    for (const entry of this.#options.projection.listProposalsForProject(projectId)) {
      if (!this.#creating.has(String(entry.proposal.id))) {
        this.#recoverCreatedProposal(entry.proposal, entry.proposalVersion);
      }
    }
    return decodeWorkCoordinatorView({
      designation: this.#designation(projectId),
      designationVersion: this.#options.projection.readDesignationVersion(projectId),
      proposals: this.#options.projection.listProposalsForProject(projectId),
    });
  }

  async execute(
    authenticatedWindowId: WindowId,
    input: unknown,
    actor?: EventActor,
  ): Promise<WorkCoordinatorCommandOutcome> {
    let command: ReturnType<typeof decodeWorkCoordinatorCommand>;
    try {
      command = decodeWorkCoordinatorCommand(input);
    } catch {
      throw new WorkCoordinatorServiceError(
        decodeFolderThreadFailure({
          category: "invalid",
          message: "Coordinator command is invalid.",
        }),
      );
    }
    const project = this.#projectFacts(command.projectId);
    if (project !== undefined) {
      this.#assertWindowAccess(authenticatedWindowId, command.projectId);
    }
    const currentDesignation = this.#options.projection.readDesignation(command.projectId);
    const currentVersion = this.#options.projection.readDesignationVersion(command.projectId);
    if (currentVersion !== command.expectedVersion) {
      return designationChanged();
    }

    const timestamp = decodeTimestamp(this.#options.clock());
    if (command.kind === "designate-work-coordinator-thread") {
      const targetThread = this.#options.readThread(command.threadId);
      if (targetThread !== undefined && this.#isProjectConversation(targetThread)) {
        return {
          status: "refused",
          reason: "coordinator-already-designated",
          message: "The Project conversation already coordinates this Project.",
        };
      }
      const existingThread =
        currentDesignation?.kind === "designated"
          ? this.#options.readThread(currentDesignation.coordinatorThreadId)
          : undefined;
      const currentCoordinatorActive =
        currentDesignation?.kind === "designated" &&
        existingThread !== undefined &&
        existingThread.lifecycle === "active" &&
        String(existingThread.projectId) === String(command.projectId) &&
        existingThread.coordinatorThreadId === undefined;
      const decision = decideWorkCoordinatorDesignation({
        project,
        thread: this.#threadFacts(command.threadId),
        currentDesignation,
        currentCoordinatorActive,
      });
      if (decision.status === "refused") return decision;
      const designation: WorkCoordinatorDesignation = {
        kind: "designated",
        projectId: command.projectId,
        coordinatorThreadId: command.threadId,
        designatedAt: timestamp,
        ...(command.workerLevel === undefined ? {} : { workerLevel: command.workerLevel }),
      };
      const effectiveActor = actor ?? localPerson();
      const appended = this.#appendDesignation(
        command.projectId,
        command.expectedVersion,
        designation,
        effectiveActor,
      );
      if (appended === "conflict") return designationChanged();
      // Mirror Code: making a thread a coordinator turns on its message wake
      // switch as part of the person's change; the person may turn it off later.
      try {
        this.#options.enableMessageWake?.(command.threadId, effectiveActor);
      } catch {
        // The designation is already committed; the switch can still be toggled.
      }
      return {
        status: "designated",
        designation: this.#designation(command.projectId),
        designationVersion: this.#options.projection.readDesignationVersion(command.projectId),
      };
    }

    const decision = decideWorkCoordinatorUndesignation({ project, currentDesignation });
    if (decision.status === "refused") return decision;
    const designation: WorkCoordinatorDesignation = {
      kind: "none",
      projectId: command.projectId,
      updatedAt: timestamp,
    };
    const appended = this.#appendDesignation(
      command.projectId,
      command.expectedVersion,
      designation,
      actor ?? localPerson(),
    );
    if (appended === "conflict") return designationChanged();
    return {
      status: "undesignated",
      designation: this.#designation(command.projectId),
      designationVersion: this.#options.projection.readDesignationVersion(command.projectId),
    };
  }

  async resolveProposal(
    authenticatedWindowId: WindowId,
    input: unknown,
    actor?: EventActor,
  ): Promise<WorkCoordinatorProposalOutcome> {
    let command: ReturnType<typeof decodeWorkCoordinatorProposalCommand>;
    try {
      command = decodeWorkCoordinatorProposalCommand(input);
    } catch {
      throw new WorkCoordinatorServiceError(
        decodeFolderThreadFailure({
          category: "invalid",
          message: "Coordinator proposal command is invalid.",
        }),
      );
    }
    let projected = this.#options.projection.readProposal(command.proposalId);
    if (projected !== undefined) {
      this.#assertWindowAccess(authenticatedWindowId, projected.proposal.projectId);
    }
    const key = String(command.proposalId);
    if (this.#creating.has(key)) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message:
          "This proposal is already creating its worker thread. Inspect the submitted thread before continuing.",
      };
    }
    if (
      projected !== undefined &&
      this.#recoverCreatedProposal(projected.proposal, projected.proposalVersion)
    ) {
      projected = this.#options.projection.readProposal(command.proposalId);
    }
    const decision = decideWorkCoordinatorProposalResolution({
      proposal: projected?.proposal,
      action: command.kind === "confirm-work-coordinator-proposal" ? "confirm" : "decline",
      ...(command.kind === "confirm-work-coordinator-proposal"
        ? {
            creationProjectId: command.creation.projectId,
            ...(command.creation.access === undefined
              ? {}
              : { creationAccess: command.creation.access }),
          }
        : {}),
    });
    if (decision.status === "refused") return decision;
    if (projected === undefined || projected.proposalVersion !== command.expectedVersion) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "The proposal changed; reload and retry.",
      };
    }
    if (decision.proposal.creationAttempt?.status === "creating") {
      return {
        status: "refused",
        reason: "proposal-changed",
        message:
          "The earlier creation outcome is unresolved. Inspect its submitted thread; no replacement or decline was recorded.",
      };
    }

    const effectiveActor = actor ?? localPerson();
    if (command.kind === "decline-work-coordinator-proposal") {
      const declined: WorkCoordinatorProposal = {
        ...decision.proposal,
        status: "declined",
        resolvedAt: decodeTimestamp(this.#options.clock()),
      };
      try {
        this.#appendProposal(declined, command.expectedVersion, effectiveActor);
      } catch (error) {
        if (error instanceof ConcurrencyConflict) {
          return {
            status: "refused",
            reason: "proposal-changed",
            message: "The proposal changed; reload and retry.",
          };
        }
        throw this.#unavailable();
      }
      return { status: "declined", proposal: this.#requireProposal(declined.id) };
    }

    const project = this.#options.readProject(decision.proposal.projectId);
    if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") {
      return {
        status: "refused",
        reason: "creation-not-started",
        message: "The Project is not active.",
      };
    }
    const submittedId = command.creation.threadId;
    if (this.#options.readThread(submittedId) !== undefined) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message:
          "That submitted thread id is already in use. Refresh the proposal before continuing.",
      };
    }
    const admitted: WorkCoordinatorProposal = {
      ...decision.proposal,
      creationAttempt: {
        threadId: submittedId,
        status: "creating",
        admittedAt: decodeTimestamp(this.#options.clock()),
      },
    };
    const executionContext: FolderThreadExecutionContext = {
      actor: effectiveActor,
      coordinatorThreadId: decision.proposal.coordinatorThreadId,
      ...this.#inheritedMarkFor(decision.proposal.coordinatorThreadId, submittedId),
    };
    this.#creating.add(key);
    let admittedVersion: number | undefined;
    try {
      // Journal CAS admission synchronously before creation can await anything.
      this.#appendProposal(admitted, command.expectedVersion, effectiveActor);
      admittedVersion = Number(command.expectedVersion) + 1;
      const proposedWorker = decision.proposal.workerOptions;
      const keepProposedOptions =
        command.creation.modelOptionValues === undefined &&
        proposedWorker?.modelOptionValues !== undefined &&
        proposedWorker.providerInstanceId !== undefined &&
        proposedWorker.modelId !== undefined &&
        String(command.creation.providerInstanceId) === String(proposedWorker.providerInstanceId) &&
        String(command.creation.modelId) === String(proposedWorker.modelId);
      const creationCommand: CreateFolderThreadCommand = {
        ...command.creation,
        ...(decision.effectiveAccess === undefined ? {} : { access: decision.effectiveAccess }),
        ...(keepProposedOptions && proposedWorker?.modelOptionValues !== undefined
          ? { modelOptionValues: proposedWorker.modelOptionValues }
          : {}),
      };
      const creation = await this.#options.createThread(
        authenticatedWindowId,
        creationCommand,
        executionContext,
      );
      if (!("kind" in creation) || creation.kind === "creation-not-started") {
        const creationFailure = "kind" in creation ? creation.failure : creation;
        if (this.#options.readThread(submittedId) !== undefined) {
          this.#recoverCreatedProposal(admitted, admittedVersion);
          return {
            status: "refused",
            reason: "proposal-changed",
            message:
              "A submitted worker thread exists. Inspect it; this approval did not start its first message.",
          };
        }
        this.#appendProposal(
          {
            ...admitted,
            creationAttempt: {
              threadId: submittedId,
              status: "failed",
              admittedAt:
                admitted.creationAttempt?.admittedAt ?? decodeTimestamp(this.#options.clock()),
              message: `This computer refused the attempt (${creationFailure.category}). Review settings before approving again.`,
            },
          },
          admittedVersion,
          systemActor(),
        );
        return {
          status: "refused",
          reason: "creation-not-started",
          message: creationFailure.message,
        };
      }
      if (
        creation.kind !== "thread-created" ||
        String(creation.thread.id) !== String(submittedId) ||
        String(creation.thread.projectId) !== String(decision.proposal.projectId)
      ) {
        return {
          status: "refused",
          reason: "proposal-changed",
          message:
            "This computer did not confirm the submitted thread identity. Inspect the unresolved attempt before continuing.",
        };
      }
      const confirmed: WorkCoordinatorProposal = {
        ...admitted,
        status: "confirmed",
        resolvedAt: decodeTimestamp(this.#options.clock()),
        createdThreadId: submittedId,
      };
      this.#appendProposal(confirmed, admittedVersion, effectiveActor);
      return { status: "confirmed", proposal: this.#requireProposal(confirmed.id), creation };
    } catch (error) {
      if (admittedVersion !== undefined) this.#recoverCreatedProposal(admitted, admittedVersion);
      if (error instanceof ConcurrencyConflict) {
        return {
          status: "refused",
          reason: "proposal-changed",
          message: "The proposal changed while the worker thread was being created.",
        };
      }
      throw error;
    } finally {
      this.#creating.delete(key);
    }
  }

  /**
   * The caller's stored Work access level mapped to `ProviderExecutionPolicy`
   * while it is its folder Project's designated coordinator, else `undefined`.
   */
  levelOf(threadId: string): ProviderExecutionPolicy | undefined {
    const thread = this.#readThreadByString(threadId);
    if (thread === undefined || !this.#readsAsCoordinator(thread)) return undefined;
    return folderAccessOf(thread.access).executionPolicy;
  }

  isCoordinator(threadId: string): boolean {
    return this.levelOf(threadId) !== undefined;
  }

  designatedThreadIds(): ReadonlyArray<ThreadId> {
    const ids = new Set<string>();
    const result: ThreadId[] = [];
    for (const threadId of this.#options.projection.designatedThreadIds()) {
      const thread = this.#options.readThread(threadId);
      if (thread !== undefined && this.#readsAsCoordinator(thread)) {
        ids.add(String(threadId));
        result.push(threadId);
      }
    }
    if (this.#options.isProjectConversation !== undefined) {
      for (const thread of this.#options.readThreads()) {
        if (
          !ids.has(String(thread.id)) &&
          this.#isProjectConversation(thread) &&
          this.#readsAsCoordinator(thread)
        ) {
          ids.add(String(thread.id));
          result.push(thread.id);
        }
      }
    }
    return result;
  }

  workersOf(
    threadId: string,
  ): { readonly workers: ReadonlyArray<ThreadId>; readonly truncated: boolean } | undefined {
    const coordinator = this.#readThreadByString(threadId);
    if (coordinator === undefined || !this.#readsAsCoordinator(coordinator)) return undefined;
    const workers = this.#rosterOf(coordinator);
    return {
      workers: workers.slice(0, MAX_WORK_COORDINATOR_ROSTER_ROWS).map((worker) => worker.id),
      truncated: workers.length > MAX_WORK_COORDINATOR_ROSTER_ROWS,
    };
  }

  /**
   * Host-written roster for a Work coordinator's turn, with worker state
   * notices that arrived since its last turn. Facts from host records only:
   * references, closed-set states and outcomes, and timestamps.
   */
  contextFor(threadId: string): string | undefined {
    const coordinator = this.#readThreadByString(threadId);
    if (coordinator === undefined || !this.#readsAsCoordinator(coordinator)) return undefined;
    const workers = this.#rosterOf(coordinator);
    const rows = workers.slice(0, MAX_WORK_COORDINATOR_ROSTER_ROWS).map((worker) => {
      const state = this.#workerState(worker);
      const outcome = workerOutcome(this.#options.latestTurn(worker.id), workDoneReason(worker));
      return `- ${String(worker.id)}@${String(worker.projectId)}: ${state ?? "unknown"}${describeWorkerOutcome(outcome)} (updated ${worker.updatedAt})`;
    });
    const linkedWorkers = this.#options.linkedWorkers?.();
    const linked = linkedWorkers?.roster(threadId) ?? [];
    const notices = this.#notices.get(String(coordinator.id));
    this.#notices.delete(String(coordinator.id));
    this.#owedWakes.settle(String(coordinator.id));
    const currentWorkers = new Set(workers.map((worker) => String(worker.id)));
    const changes = [...(notices?.entries() ?? [])]
      .filter(([workerId]) => currentWorkers.has(workerId))
      .map(
        ([workerId, notice]) =>
          `- ${workerId}@${String(coordinator.projectId)} became ${notice.state}${describeWorkerOutcome(notice)} at ${notice.at}`,
      );
    const strict = this.#options.isStrict?.(String(coordinator.id)) !== false;
    const isProjectConv = this.#isProjectConversation(coordinator);
    return [
      "Coordinator roster, written by Octant from its own records (no agent wrote this).",
      strict
        ? "This turn is read-only under Strict. Start workers with octant_threads start and message them with send."
        : "You coordinate this Project. Start worker threads with octant_threads start and message them with send.",
      ...(isProjectConv
        ? [
            "This is the lasting Project conversation. Answer questions inline. Start separate workers for distinct tasks inside this Project's folders, and send revisions to the worker already assigned.",
          ]
        : []),
      ...(this.#options.workerChangeWouldWake?.(coordinator.id) === true
        ? [END_TURN_GUIDANCE]
        : []),
      ...(linked.length > 0 || linkedWorkers?.hasComputers() === true
        ? [LINKED_WORKER_GUIDANCE]
        : []),
      workers.length === 0
        ? linked.length === 0
          ? "You have no workers yet."
          : "You have no local workers."
        : `Your workers (reference: state)${workers.length > rows.length ? `, newest ${String(rows.length)} of ${String(workers.length)}` : ""}:`,
      ...rows,
      ...linked,
      ...(changes.length === 0 ? [] : ["Changes since your last turn:", ...changes]),
    ].join("\n");
  }

  /**
   * Reads live, authoritative voice briefing evidence for a Work coordinator
   * thread, enforcing Project access, active lifecycle, and real linked-host
   * reachability.
   */
  readVoiceEvidence(
    coordinatorThreadId: string,
    authenticatedWindowId: WindowId,
  ): ReadonlyArray<CoordinatorVoiceEvidenceItem> {
    const coordinator = this.#readThreadByString(coordinatorThreadId);
    if (
      coordinator === undefined ||
      coordinator.completedAt !== undefined ||
      !this.#readsAsCoordinator(coordinator) ||
      !this.#options.canAccessProject(authenticatedWindowId, coordinator.projectId)
    ) {
      return [];
    }
    const localItems: Array<CoordinatorVoiceEvidenceItem> = this.#rosterOf(coordinator).map(
      (worker) => {
        const state = this.#workerState(worker);
        const latestTurn = this.#options.latestTurn(worker.id);
        const outcome = workerOutcome(latestTurn, workDoneReason(worker));
        const status: CoordinatorVoiceEvidenceItem["status"] =
          worker.completedAt !== undefined
            ? "done"
            : state === "waiting-for-person"
              ? "needs-approval"
              : state === "working"
                ? "running"
                : outcome.latestTurnFailed === true
                  ? "failed"
                  : "completed";
        const project = this.#options.readProject(worker.projectId);
        const updatedAtMs = Date.parse(worker.updatedAt);
        const safeUpdatedAt = Number.isFinite(updatedAtMs) ? updatedAtMs : Date.now();
        const grantActive =
          worker.lifecycle === "active" && project !== undefined && project.lifecycle === "active";
        const visibleToCaller = this.#options.canAccessProject(
          authenticatedWindowId,
          worker.projectId,
        );
        return {
          workerId: String(worker.id),
          workerTitle: worker.title,
          projectId: String(worker.projectId),
          projectName: project?.name ?? String(worker.projectId),
          mode: "folder" as const,
          linked: true,
          grantActive,
          visibleToCaller,
          hostReachable: true,
          status,
          summary: describeWorkerOutcome(outcome).trim() || state || status,
          updatedAtMs: safeUpdatedAt,
          evidenceKey: `work:${String(worker.id)}:${status}:${String(safeUpdatedAt)}`,
        };
      },
    );
    const linkedItems =
      this.#options.linkedWorkers?.()?.voiceEvidence?.(String(coordinator.id), "folder") ?? [];
    return [...localItems, ...linkedItems];
  }

  /**
   * Builds a voice briefing and follow-up controller scoped strictly to this
   * Work coordinator's authorized, visible linked workers.
   */
  createVoiceBriefingController(
    coordinatorThreadId: string,
    authenticatedWindowId: WindowId,
    sendToWorker: CoordinatorVoiceDispatchPort["sendToWorker"],
  ): CoordinatorVoiceBriefingController {
    return new CoordinatorVoiceBriefingController({
      readEvidence: () => this.readVoiceEvidence(coordinatorThreadId, authenticatedWindowId),
      sendToWorker,
    });
  }

  async start(input: {
    readonly linked?: LinkedPlacement;
    readonly assignmentId?: string;
    readonly callerThreadId: string;
    readonly windowId: WindowId;
    readonly fields: Readonly<Record<string, unknown>>;
    readonly profileAllowsStart: boolean;
    readonly signal?: AbortSignal;
  }): Promise<ToolAnswer> {
    const owner = input.callerThreadId;
    const previous = this.#startsInFlight.get(owner);
    const run = () => this.#start(input);
    const starting = previous === undefined ? run() : previous.then(run, run);
    this.#startsInFlight.set(owner, starting);
    try {
      return await starting;
    } finally {
      if (this.#startsInFlight.get(owner) === starting) this.#startsInFlight.delete(owner);
    }
  }

  async #start(input: {
    readonly linked?: LinkedPlacement;
    readonly assignmentId?: string;
    readonly callerThreadId: string;
    readonly windowId: WindowId;
    readonly fields: Readonly<Record<string, unknown>>;
    readonly profileAllowsStart: boolean;
  }): Promise<ToolAnswer> {
    let call: WorkCoordinatorStartInput;
    try {
      call = decodeWorkCoordinatorStartInput(input.fields);
    } catch {
      return refusedAnswer("policy", "The start input is invalid or over its bounds.");
    }
    const caller = this.#readThreadByString(input.callerThreadId);
    const project = caller === undefined ? undefined : this.#options.readProject(caller.projectId);
    const isDesignated = caller !== undefined && this.#readsAsCoordinator(caller);
    if (
      input.assignmentId !== undefined &&
      caller !== undefined &&
      isDesignated &&
      input.profileAllowsStart &&
      project?.type === THREAD_ROUTE.folder &&
      project.lifecycle === "active"
    ) {
      const linked = this.#options
        .linkedWorkers?.()
        ?.replay(input.callerThreadId, input.assignmentId);
      if (linked !== undefined) return linked;
      const replay = this.#replayAssignment(caller, input.assignmentId);
      if (replay !== undefined) return replay;
    }
    const settings = this.#options.readSettings();
    const now = this.#options.now();
    const designation =
      caller === undefined ? undefined : this.#options.projection.readDesignation(caller.projectId);
    const fixedWorkerLevel =
      designation?.kind === "designated" &&
      caller !== undefined &&
      !this.#isProjectConversation(caller) &&
      String(designation.coordinatorThreadId) === String(caller.id)
        ? designation.workerLevel
        : undefined;
    const decision = decideWorkCoordinatorStart({
      caller:
        caller === undefined
          ? undefined
          : {
              designatedCoordinator: isDesignated,
              lifecycle: caller.lifecycle,
              access: caller.access,
              marked: this.#options.isMarked(String(caller.id)),
              strict: this.#options.isStrict?.(String(caller.id)) !== false,
              startedByCoordinator: caller.coordinatorThreadId !== undefined,
            },
      profileAllowsStart: input.profileAllowsStart,
      starting: coordinatorStartingFor({
        settings: settings?.coordinatorStarting,
        overrides: settings?.coordinatorStartingByProject,
        projectId: caller === undefined ? "" : String(caller.projectId),
      }),
      openWorkers:
        caller === undefined
          ? 0
          : this.#openWorkers(caller).length +
            (this.#options.linkedWorkers?.()?.openCount(input.callerThreadId) ?? 0),
      openWorkerLimit: settings?.coordinatorOpenWorkerLimit,
      startsInLastHour: caller === undefined ? 0 : this.#startsInLastHour(caller, now),
      requestedLevel: normalizeWorkCoordinatorLevel(call.level),
      ...(fixedWorkerLevel === undefined ? {} : { fixedWorkerLevel }),
    });
    if (decision.status === "refused") return refusedAnswer(decision.reason, decision.message);
    if (caller === undefined) return refusedAnswer("unauthorized", "The caller is unavailable.");
    if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") {
      return refusedAnswer("unavailable", "The coordinator's Project is not active.");
    }
    if (input.linked !== undefined) {
      const linked = input.linked;
      const workersPort = this.#options.linkedWorkers?.();
      if (workersPort === undefined)
        return refusedAnswer("unavailable", "Linked workers are unavailable.");
      if (call.workingFolderId !== undefined || call.workingDirectory !== undefined)
        return refusedAnswer(
          "policy",
          "A linked worker uses the other Project’s folder. Omit workingFolderId and workingDirectory.",
        );
      if ((call.providerInstanceId === undefined) !== (call.modelId === undefined)) {
        return refusedAnswer("policy", "Name a provider and a model together, or neither.");
      }
      const ask =
        decision.status === "propose" || this.#options.isStrict?.(input.callerThreadId) !== false;
      this.#options.counts.recordStart(input.callerThreadId, now);
      return workersPort.start({
        callerThreadId: input.callerThreadId,
        assignmentId: input.assignmentId ?? this.#options.uuid(),
        linked: {
          ...linked,
          current: () => {
            const current = this.#readThreadByString(input.callerThreadId);
            const live = this.#options.readSettings();
            const designationNow = this.#options.projection.readDesignation(caller.projectId);
            return (
              linked.current() &&
              current !== undefined &&
              this.#readsAsCoordinator(current) &&
              current.access === caller.access &&
              (this.#isProjectConversation(current) ||
                (designationNow?.kind === "designated" &&
                  String(designationNow.coordinatorThreadId) === String(current.id) &&
                  designationNow.workerLevel === fixedWorkerLevel)) &&
              (decision.level !== "full-access" ||
                fixedWorkerLevel !== undefined ||
                this.#options.isStrict?.(input.callerThreadId) === false ||
                !this.#options.isMarked(input.callerThreadId)) &&
              this.#options.readProject(current.projectId)?.lifecycle === "active" &&
              (ask ||
                (this.#options.isStrict?.(input.callerThreadId) === false &&
                  coordinatorStartingFor({
                    settings: live?.coordinatorStarting,
                    overrides: live?.coordinatorStartingByProject,
                    projectId: String(current.projectId),
                  }) === "start-without-asking"))
            );
          },
        },
        mode: THREAD_ROUTE.folder,
        title: call.title,
        prompt: call.prompt,
        level: decision.level,
        ask,
        ...(call.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: call.providerInstanceId }),
        ...(call.modelId === undefined ? {} : { modelId: call.modelId }),
        ...(call.reasoning === undefined ? {} : { reasoning: call.reasoning }),
        ...(call.options === undefined ? {} : { options: call.options }),
      });
    }
    const latestBinding = project.bindingHistory.at(-1);
    if (latestBinding === undefined || project.binding.canonicalRoot.trim() === "") {
      return refusedAnswer("unavailable", "The Project folder is unavailable.");
    }
    if ((call.providerInstanceId === undefined) !== (call.modelId === undefined)) {
      return refusedAnswer("policy", "Name a provider and a model together, or neither.");
    }
    let resolvedProviderId: string | undefined;
    if (call.providerInstanceId !== undefined) {
      if (this.#options.providerModels !== undefined) {
        const matched = resolveProviderInstanceIdentifier(
          call.providerInstanceId,
          this.#options.providerModels(),
        );
        if (matched === "ambiguous") {
          return refusedAnswer(
            "provider-unavailable",
            `Multiple providers match "${call.providerInstanceId}"; name its exact providerInstanceId.`,
          );
        }
        if (matched === undefined) {
          return refusedAnswer(
            "provider-unavailable",
            `No provider "${call.providerInstanceId}" is set up on this host.`,
          );
        }
        if (matched.enabled === false) {
          return refusedAnswer(
            "provider-unavailable",
            `Provider "${matched.displayName ?? matched.providerInstanceId}" is disabled on this host.`,
          );
        }
        resolvedProviderId = matched.providerInstanceId;
      } else if (!this.#options.providerKnown(call.providerInstanceId)) {
        return refusedAnswer(
          "provider-unavailable",
          "That provider is not available on this host.",
        );
      } else {
        resolvedProviderId = call.providerInstanceId;
      }
    }
    const workingFolderId = call.workingFolderId ?? caller.workingFolderId;
    const workingDirectory =
      call.workingDirectory ?? caller.workingDirectory ?? decodeThreadWorkingDirectory(".");
    const folderRoot = approvedWorkingFolderRoot(project, workingFolderId);
    if (folderRoot === undefined) {
      return refusedAnswer("policy", "That working folder is not part of this Project.");
    }
    try {
      await this.#options.resolveWorkingDirectory(folderRoot, workingDirectory);
    } catch {
      return refusedAnswer(
        "policy",
        "The worker’s working directory must stay inside this Project’s folder.",
      );
    }

    const providerInstanceId =
      resolvedProviderId === undefined
        ? caller.providerInstanceId
        : decodeProviderInstanceId(resolvedProviderId);
    const modelId =
      call.modelId === undefined ? caller.modelId : decodeProviderModelId(call.modelId);
    let modelOptionValues: ProviderModelOptionValues | undefined;
    if (call.reasoning !== undefined || call.options !== undefined) {
      if (this.#options.readModelOptions === undefined) {
        return refusedAnswer("policy", "Model option resolution is unavailable on this host.");
      }
      const resolvedOpt = resolveOrchestrationModelOptionValues({
        declaredOptions: this.#options.readModelOptions(
          String(providerInstanceId),
          String(modelId),
        ),
        modelId: String(modelId),
        reasoning: call.reasoning,
        options: call.options,
      });
      if (!resolvedOpt.ok) {
        return refusedAnswer("policy", resolvedOpt.message);
      }
      modelOptionValues = resolvedOpt.modelOptionValues;
    }

    this.#options.counts.recordStart(String(caller.id), now);
    if (decision.status === "propose") {
      return this.#recordProposal(
        caller,
        call,
        {
          ...(resolvedProviderId !== undefined || modelOptionValues !== undefined
            ? { providerInstanceId, modelId }
            : {}),
          ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
          access: decision.level,
          workingDirectory,
          ...(workingFolderId === undefined ? {} : { workingFolderId }),
        },
        input.assignmentId,
      );
    }

    return await this.#createWorkerDirectly({
      windowId: input.windowId,
      caller,
      project,
      bindingRevisionId: latestBinding.revisionId,
      call,
      access: decision.level,
      providerInstanceId,
      modelId,
      ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
      workingDirectory,
      ...(workingFolderId === undefined ? {} : { workingFolderId }),
      ...(input.assignmentId === undefined ? {} : { assignmentId: input.assignmentId }),
    });
  }

  /**
   * The coordinator's own read or wait told it what a worker does now, so that
   * state wakes it no more.
   */
  saw(coordinatorId: string, reference: string, state: SiblingThreadState): void {
    const target = parseAnySiblingThreadReference(reference);
    if (target === undefined) return;
    const workerId = String(target.threadId);
    if (target.kind === "remote") {
      this.#options.linkedWorkers?.()?.saw(coordinatorId, reference, state);
      this.#owedWakes.forget(coordinatorId, workerId);
      return;
    }
    const worker = this.#readThreadByString(workerId);
    // The answer told only that state; what the worker has done since is news.
    if (
      worker?.coordinatorThreadId !== undefined &&
      worker.coordinatorThreadId === coordinatorId &&
      this.#workerState(worker) === state
    )
      this.#owedWakes.saw(coordinatorId, workerId, {
        state,
        turnId: this.#options.latestTurn(worker.id)?.id,
      });
  }

  /**
   * The changes still to wake a coordinator for. A worker that moved to another
   * Project, or that works again, has nothing to say.
   */
  #owedTo(coordinator: ThreadWithFolderGrant): ReadonlyArray<WorkerNoticeWake> {
    const coordinatorId = String(coordinator.id);
    for (const { linked, workerThreadId } of this.#owedWakes.owedTo(coordinatorId)) {
      if (linked !== undefined) continue;
      const worker = this.#options.readThread(workerThreadId);
      if (!isLocalWorker(worker, coordinator) || this.#workerState(worker) === "working")
        this.#owedWakes.forget(coordinatorId, String(workerThreadId));
    }
    return this.#owedWakes.owedTo(coordinatorId);
  }

  /**
   * Scans open workers of designated Work coordinators, records host-fact
   * state notices when a worker settles, waits on the person, or finishes, and
   * wakes an idle coordinator for one. A coordinator that was working when the
   * change came is woken by the first sweep that finds it idle.
   */
  async sweep(): Promise<void> {
    if (this.#sweeping) return;
    this.#owedWakes.keepOnly((id) => {
      const thread = this.#readThreadByString(id);
      return (
        thread !== undefined &&
        this.#workerState(thread) !== "done" &&
        this.#readsAsCoordinator(thread)
      );
    });
    if (
      this.#options.projection.designatedThreadIds().length === 0 &&
      !(
        this.#options.hasProjectConversations?.() ??
        this.#options.isProjectConversation !== undefined
      )
    )
      return;
    this.#sweeping = true;
    try {
      const threads = this.#options.readThreads();
      for (const coordinator of threads) {
        if (!this.#readsAsCoordinator(coordinator)) continue;
        const coordinatorId = String(coordinator.id);
        for (const candidate of threads) {
          if (candidate.coordinatorThreadId !== coordinator.id) continue;
          // An earlier coordinator's wake or linked refresh may have yielded
          // since we listed the threads. Never record a notice from that snapshot.
          const worker = this.#options.readThread(candidate.id);
          if (!isLocalWorker(worker, coordinator)) continue;
          const key = String(worker.id);
          const next = this.#workerState(worker);
          if (next === undefined) continue;
          const previous = this.#lastState.get(key);
          this.#lastState.set(key, next);
          const turn = this.#options.latestTurn(worker.id);
          const known = this.#owedWakes.knows(key, { state: next, turnId: turn?.id });
          const previousTurn = this.#lastTurn.get(key);
          this.#lastTurn.set(key, turn?.id);
          const finishedUnseen =
            previous !== undefined &&
            next !== "working" &&
            turn !== undefined &&
            turn.id !== previousTurn;
          if (!coordinatorNoticeFor(previous, next) && !finishedUnseen) continue;
          const current = this.#options.readThread(coordinator.id);
          if (
            !current ||
            current.projectId !== worker.projectId ||
            !this.#readsAsCoordinator(current)
          )
            break;
          const pending = this.#notices.get(coordinatorId) ?? new Map<string, PendingWorkNotice>();
          const outcome = workerOutcome(turn, workDoneReason(worker));
          pending.set(key, {
            state: next,
            at: new Date(this.#options.now()).toISOString(),
            ...outcome,
          });
          this.#notices.set(coordinatorId, pending);
          if (known) continue;
          this.#owedWakes.owe(coordinatorId, key, {
            coordinatorThreadId: coordinator.id,
            workerThreadId: worker.id,
            state: next,
            ...outcome,
          });
        }
        const linked =
          this.#coordinatorState(coordinator) === "idle"
            ? await this.#options.linkedWorkers?.()?.refresh(coordinatorId)
            : undefined;
        for (const change of linked ?? []) {
          if (change.state === "working") this.#owedWakes.forget(coordinatorId, change.threadId);
          else
            this.#owedWakes.owe(coordinatorId, change.threadId, {
              coordinatorThreadId: coordinator.id,
              workerThreadId: decodeThreadId(change.threadId),
              linked: change,
              state: change.state,
            });
        }
        const state = this.#coordinatorState(coordinator);
        this.#owedWakes.follow(coordinatorId, state, this.#options.latestTurn(coordinator.id));
        if (state !== "idle") continue;
        for (const wake of this.#owedWakes.owedTo(coordinatorId)) {
          // The refresh or the wake tried before this one may have yielded.
          const current = this.#options.readThread(coordinator.id);
          if (current === undefined || !this.#readsAsCoordinator(current)) break;
          const owed = this.#owedTo(current);
          if (!owed.includes(wake)) continue;
          const others = owed.length - 1;
          const notice = others === 0 ? wake : { ...wake, others };
          if ((await this.#options.onWorkerNotice?.(notice)) === true) {
            this.#owedWakes.settle(coordinatorId);
            break;
          }
        }
      }
    } finally {
      this.#sweeping = false;
    }
  }

  #recordProposal(
    caller: ThreadWithFolderGrant,
    call: WorkCoordinatorStartInput,
    workerOptions: NonNullable<WorkCoordinatorProposal["workerOptions"]>,
    assignmentId: string | undefined,
  ): ToolAnswer {
    if (
      this.#options.projection.countPendingProposals(caller.projectId) >=
      MAX_PENDING_WORK_COORDINATOR_PROPOSALS
    ) {
      return refusedAnswer(
        "unavailable",
        "This Project already has the maximum number of unresolved worker proposals.",
      );
    }
    const proposal = decodeWorkCoordinatorProposal({
      id: decodeWorkCoordinatorProposalId(assignmentId ?? this.#options.uuid()),
      projectId: caller.projectId,
      coordinatorThreadId: caller.id,
      title: call.title,
      intent: call.prompt,
      ...(call.rationale === undefined ? {} : { rationale: call.rationale }),
      status: "pending",
      proposedAt: decodeTimestamp(this.#options.clock()),
      workerOptions,
    });
    try {
      this.#appendProposal(proposal, 0, this.#agentActor(caller.id));
    } catch {
      return refusedAnswer("unavailable", "Coordinator storage is unavailable.");
    }
    return {
      result: {
        status: "proposed",
        proposalId: proposal.id,
        message: "A person approves this worker before it starts.",
      },
      isError: false,
    };
  }

  async #createWorkerDirectly(input: {
    readonly windowId: WindowId;
    readonly caller: ThreadWithFolderGrant;
    readonly project: Project;
    readonly bindingRevisionId: CreateFolderThreadCommand["bindingRevisionId"];
    readonly call: WorkCoordinatorStartInput;
    readonly access: WorkCoordinatorWorkerLevel;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly modelOptionValues?: ProviderModelOptionValues;
    readonly workingDirectory: ThreadWorkingDirectory;
    readonly workingFolderId?: ThreadWithFolderGrant["workingFolderId"];
    readonly assignmentId?: string;
  }): Promise<ToolAnswer> {
    const workerId = decodeThreadId(input.assignmentId ?? this.#options.uuid());
    const creation: CreateFolderThreadCommand = {
      kind: THREAD_COMMAND.folder.create,
      threadId: workerId,
      projectId: input.caller.projectId,
      title: input.call.title,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
      hostId: LOCAL_HOST_ID,
      bindingRevisionId: input.bindingRevisionId,
      workingDirectory: input.workingDirectory,
      ...(input.workingFolderId === undefined ? {} : { workingFolderId: input.workingFolderId }),
      access: input.access,
    };
    let created: Awaited<ReturnType<WorkCoordinatorServiceOptions["createThread"]>>;
    try {
      created = await this.#options.createThread(input.windowId, creation, {
        actor: this.#agentActor(input.caller.id),
        coordinatorThreadId: input.caller.id,
        ...this.#inheritedMarkFor(input.caller.id, workerId),
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "The worker thread could not be created.";
      return refusedAnswer("unavailable", message);
    }
    if (!("kind" in created)) {
      return refusedAnswer("unavailable", created.message);
    }
    if (created.kind !== "thread-created") {
      return refusedAnswer("unavailable", "The worker thread could not be created.");
    }
    const started = await this.#options.startHostTurn(
      created.thread.id,
      input.call.prompt,
      coordinatorSender(input.caller),
    );
    if (started.status === "started")
      this.#options.onWorkerStarted?.({
        coordinatorThreadId: input.caller.id,
        workerThreadId: created.thread.id,
        turnId: started.turnId,
      });
    return {
      result: {
        status: "started",
        title: created.thread.title,
        reference: `${String(created.thread.id)}@${String(input.caller.projectId)}`,
        firstTurn: started.status === "started" ? "started" : "not-started",
        ...(started.status === "refused" ? { firstTurnNote: started.message } : {}),
      },
      isError: false,
    };
  }

  #replayAssignment(caller: ThreadWithFolderGrant, assignmentId: string): ToolAnswer | undefined {
    const existing = this.#readThreadByString(assignmentId);
    if (
      existing !== undefined &&
      String(existing.coordinatorThreadId) === String(caller.id) &&
      String(existing.projectId) === String(caller.projectId)
    ) {
      return {
        result: {
          status: "started",
          title: existing.title,
          reference: `${String(existing.id)}@${String(caller.projectId)}`,
          firstTurn:
            this.#options.latestTurn(existing.id) === undefined ? "not-started" : "started",
        },
        isError: false,
      };
    }
    let proposalId: ReturnType<typeof decodeWorkCoordinatorProposalId>;
    try {
      proposalId = decodeWorkCoordinatorProposalId(assignmentId);
    } catch {
      return undefined;
    }
    const proposal = this.#options.projection.readProposal(proposalId)?.proposal;
    if (
      proposal === undefined ||
      String(proposal.coordinatorThreadId) !== String(caller.id) ||
      String(proposal.projectId) !== String(caller.projectId)
    ) {
      return undefined;
    }
    if (proposal.status === "confirmed") {
      return {
        result: {
          status: "started",
          title: proposal.title,
          reference: `${String(proposal.createdThreadId)}@${String(caller.projectId)}`,
        },
        isError: false,
      };
    }
    if (proposal.status === "declined") {
      return refusedAnswer("policy", "This assignment was declined.");
    }
    return { result: { status: "proposed", proposalId: proposal.id }, isError: false };
  }

  #isProjectConversation(thread: ThreadWithFolderGrant): boolean {
    return this.#options.isProjectConversation?.(thread) === true;
  }

  #readsAsCoordinator(thread: ThreadWithFolderGrant): boolean {
    if (
      this.#isProjectConversation(thread) &&
      thread.lifecycle === "active" &&
      thread.coordinatorThreadId === undefined
    ) {
      return true;
    }
    const designation = this.#options.projection.readDesignation(thread.projectId);
    return readsAsWorkCoordinator({
      thread: {
        id: thread.id,
        projectId: thread.projectId,
        lifecycle: thread.lifecycle,
        coordinatorThreadId: thread.coordinatorThreadId,
      },
      designation,
    });
  }

  #rosterOf(coordinator: ThreadWithFolderGrant): ReadonlyArray<ThreadWithFolderGrant> {
    return this.#options
      .readThreads()
      .filter(
        (worker) =>
          worker.lifecycle !== "deleted" &&
          String(worker.coordinatorThreadId) === String(coordinator.id) &&
          String(worker.projectId) === String(coordinator.projectId),
      )
      .sort(
        (left, right) =>
          right.updatedAt.localeCompare(left.updatedAt) ||
          String(left.id).localeCompare(String(right.id)),
      );
  }

  #openWorkers(coordinator: ThreadWithFolderGrant): ReadonlyArray<ThreadWithFolderGrant> {
    return this.#rosterOf(coordinator).filter(
      (worker) =>
        worker.lifecycle === "active" &&
        worker.completedAt === undefined &&
        worker.completionConfirmed !== true,
    );
  }

  #startsInLastHour(coordinator: ThreadWithFolderGrant, now: number): number {
    const since = now - HOUR_MS;
    const stored = this.#options.counts.startsSince(String(coordinator.id), since);
    const created = this.#rosterOf(coordinator).filter(
      (worker) => Date.parse(worker.createdAt) >= since,
    ).length;
    return Math.max(stored, created);
  }

  #workerState(worker: ThreadWithFolderGrant): CoordinatorWorkerState | undefined {
    if (worker.completionConfirmed === true) return "done";
    if (worker.lifecycle !== "active" || worker.completedAt !== undefined) return "done";
    return this.#options.threadState(worker.id);
  }

  /**
   * A coordinator's own state, for whether to wake it. A worker that stopped at
   * a usage limit is still told as waiting once the limit has cleared: it has
   * done nothing since, so there is no news to wake its coordinator with.
   */
  #coordinatorState(coordinator: ThreadWithFolderGrant): CoordinatorWorkerState | undefined {
    const state = this.#workerState(coordinator);
    return state === "waiting-for-person" &&
      this.#options.usageLimitCleared?.(coordinator.id) === true
      ? "idle"
      : state;
  }

  #inheritedMarkFor(
    coordinatorThreadId: ThreadId,
    workerThreadId: ThreadId,
  ): Pick<FolderThreadExecutionContext, "inheritedMark"> {
    if (!this.#options.isMarked(String(coordinatorThreadId))) return {};
    const inheritedMark: InheritedExternalContentMark = {
      sourceLabel: "coordinator-start",
      contentReference: `coordinator-start-${String(coordinatorThreadId)}-${String(workerThreadId)}`,
    };
    return { inheritedMark };
  }

  #recoverCreatedProposal(proposal: WorkCoordinatorProposal, version: number): boolean {
    if (proposal.status !== "pending" || proposal.creationAttempt?.status !== "creating") {
      return false;
    }
    const thread = this.#options.readThread(proposal.creationAttempt.threadId);
    if (thread === undefined || String(thread.projectId) !== String(proposal.projectId)) {
      return false;
    }
    try {
      this.#appendProposal(
        {
          ...proposal,
          status: "confirmed",
          resolvedAt: decodeTimestamp(this.#options.clock()),
          createdThreadId: thread.id,
        },
        version,
        systemActor(),
      );
      return true;
    } catch {
      return false;
    }
  }

  #designation(projectId: ProjectId): WorkCoordinatorDesignation {
    return (
      this.#options.projection.readDesignation(projectId) ?? {
        kind: "none",
        projectId,
        updatedAt: decodeTimestamp(this.#options.clock()),
      }
    );
  }

  #requireProposal(proposalId: WorkCoordinatorProposal["id"]): WorkCoordinatorProposal {
    const found = this.#options.projection.readProposal(proposalId);
    if (found === undefined) throw this.#unavailable();
    return found.proposal;
  }

  #appendDesignation(
    projectId: ProjectId,
    expectedVersion: number,
    designation: WorkCoordinatorDesignation,
    actor: EventActor,
  ): "ok" | "conflict" {
    const payload = { kind: "coordinator-designation-updated" as const, designation };
    try {
      this.#options.journal.append({
        aggregate: {
          aggregateType: WORK_COORDINATOR_AGGREGATE_TYPE,
          aggregateId: String(projectId),
        },
        expectedVersion,
        events: [
          {
            eventId: decodeEventId(this.#options.uuid()),
            eventName: WORK_COORDINATOR_EVENT_NAMES.designationUpdated,
            eventVersion: 1,
            correlationId: decodeCorrelationId(this.#options.uuid()),
            actor,
            occurredAt: decodeTimestamp(this.#options.clock()),
            payload,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) return "conflict";
      throw this.#unavailable();
    }
    this.#options.projection.applyDesignation(payload, expectedVersion + 1);
    return "ok";
  }

  #appendProposal(
    proposal: WorkCoordinatorProposal,
    expectedVersion: number,
    actor: EventActor,
  ): void {
    const payload = { kind: "coordinator-proposal-updated" as const, proposal };
    this.#options.journal.append({
      aggregate: {
        aggregateType: WORK_COORDINATOR_PROPOSAL_AGGREGATE_TYPE,
        aggregateId: String(proposal.id),
      },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: WORK_COORDINATOR_EVENT_NAMES.proposalUpdated,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor,
          occurredAt: decodeTimestamp(this.#options.clock()),
          payload,
        },
      ],
    });
    this.#options.projection.applyProposal(payload, expectedVersion + 1);
  }

  #agentActor(threadId: ThreadId): EventActor {
    const thread = this.#options.readThread(threadId);
    if (thread === undefined) return systemActor();
    return {
      kind: "agent",
      actorId: decodeActorId(String(thread.id)),
      providerInstanceId: decodeEventActorProviderInstanceId(String(thread.providerInstanceId)),
      threadId: decodeEventActorThreadId(String(thread.id)),
    };
  }

  #projectFacts(projectId: ProjectId): WorkCoordinatorProjectFacts | undefined {
    const project = this.#options.readProject(projectId);
    if (project === undefined) return undefined;
    return { id: project.id, type: project.type, lifecycle: project.lifecycle };
  }

  #threadFacts(threadId: ThreadId): FolderCoordinatorThreadFacts | undefined {
    const thread = this.#options.readThread(threadId);
    if (thread === undefined) return undefined;
    return {
      id: thread.id,
      projectId: thread.projectId,
      lifecycle: thread.lifecycle,
      coordinatorThreadId: thread.coordinatorThreadId,
    };
  }

  #readThreadByString(threadId: string): ThreadWithFolderGrant | undefined {
    try {
      return this.#options.readThread(decodeThreadId(threadId));
    } catch {
      return undefined;
    }
  }

  #decodeProjectId(input: unknown): ProjectId {
    try {
      return decodeProjectId(input);
    } catch {
      throw new WorkCoordinatorServiceError(
        decodeFolderThreadFailure({ category: "invalid", message: "Project id is invalid." }),
      );
    }
  }

  #assertWindowAccess(authenticatedWindowId: WindowId, projectId: ProjectId): void {
    if (!this.#options.canAccessProject(authenticatedWindowId, projectId)) {
      throw new WorkCoordinatorServiceError(
        decodeFolderThreadFailure({
          category: "unauthorized",
          message: "Window cannot access this Project.",
        }),
      );
    }
  }

  #unavailable(): WorkCoordinatorServiceError {
    return new WorkCoordinatorServiceError(
      decodeFolderThreadFailure({
        category: "unavailable",
        message: "Coordinator storage is unavailable.",
      }),
    );
  }
}

function refusedAnswer(reason: string, message: string): ToolAnswer {
  return { result: { status: "refused", reason, message }, isError: true };
}

function designationChanged(): WorkCoordinatorCommandOutcome {
  return {
    status: "refused",
    reason: "designation-changed",
    message: "The Project’s coordinator changed. Reload and try again.",
  };
}

function localPerson(): EventActor {
  return { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
}

function systemActor(): EventActor {
  return { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
}
