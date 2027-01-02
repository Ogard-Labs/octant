import { isRoutineHostScope } from "../routineHostScope";
import { THREAD_COMMAND, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { projectConversationId } from "./projectConversationBinding";
import {
  ActorId,
  AggregateVersion,
  CorrelationId,
  EventActorProviderInstanceId,
  EventActorThreadId,
  EventId,
  UtcTimestamp,
  decodeCheckoutThreadFailure,
  PROPOSAL_ONLY_DECLINED,
  decodeCodePlannerCommand,
  decodeCodePlannerProposalCommand,
  decodeCodePlannerProposalDraft,
  decodeCodePlannerProposalId,
  decodeCodePlannerView,
  decodeCodePlannerWorkProposal,
  decodeProjectId,
  MAX_PENDING_CODE_PLANNER_PROPOSALS,
  type CheckoutThreadCommandResult,
  type CheckoutThreadFailure,
  type CodePlannerCommandOutcome,
  type CodePlannerDesignation,
  type CodePlannerProposalOutcome,
  type CodePlannerProposalRefusalReason,
  type ApprovedPlannerWorkCreation,
  type CheckoutPlannerThreadCreation,
  type CodePlannerView,
  type CodePlannerWorkProposal,
  type ThreadId,
  type CoordinatorWorkerChoice,
  type CoordinatorWorkerSize,
  type CoordinatorWorkerTask,
  type EventActor,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type WindowId,
} from "@octant/contracts";
import {
  decideCodePlannerBoardAccess,
  decideCodePlannerDesignation,
  decideCodePlannerProposalResolution,
  decideCodePlannerProposalSubmission,
  decideCodePlannerUndesignation,
  type CodePlannerProjectFacts,
  type CheckoutPlannerThreadFacts,
} from "@octant/domain/code-planner-policy";
import {
  readsAsCoordinator,
  standingDirector,
  validateCoordinatorAfter,
  workerBelongsToCoordinator,
  type CoordinatorAfterWorkerFact,
  validateCoordinatorProposalConfig,
} from "@octant/domain";
import { ACCESS_POSTURE_RANK } from "@octant/domain/checkout-thread-policy";
import { Schema } from "effect";
import { clampBoundedText } from "../coordinator/boundedText";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import type { PersistenceService } from "../persistence/persistenceService";
import {
  CODE_PLANNER_AGGREGATE_TYPE,
  CODE_PLANNER_PROPOSAL_AGGREGATE_TYPE,
  countPendingCodePlannerProposals,
  readCodePlannerAggregateVersion,
  readCodePlannerDesignation,
  readCodePlannerProposal,
  readCodePlannerProposals,
  readOpenCodePlannerProposalsElsewhere,
  type ProjectedCodePlannerProposal,
} from "../persistence/checkoutThreadProjection";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { ASSIGNMENT_MODEL_REFUSAL } from "../threadModelRule";
import {
  CheckoutThreadServiceError,
  type CheckoutThreadServiceExecutionContext,
} from "./checkoutThreadService";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeEventActorProviderInstanceId = Schema.decodeUnknownSync(EventActorProviderInstanceId);
const decodeEventActorThreadId = Schema.decodeUnknownSync(EventActorThreadId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);

const DESIGNATION_EVENT = "checkout.planner-designation-updated@1";
const PROPOSAL_EVENT = "checkout.planner-proposal-updated@1";

/** What the planner tool receives when it asks to read the board. */
export type CodePlannerBoardScope =
  | { readonly status: "allowed"; readonly projectId: ProjectId }
  | { readonly status: "refused"; readonly reason: string; readonly message: string };

/** What the planner tool receives back for a submitted proposal. */
export type CodePlannerProposeOutcome =
  | { readonly status: "proposed"; readonly proposal: CodePlannerWorkProposal }
  | { readonly status: "refused"; readonly reason: string; readonly message: string };

export interface CodePlannerServiceOptions {
  readonly persistence: PersistenceService;
  /** How many coordinators a checkout Project may hold, read from Settings; absent is 4. */
  readonly coordinatorsPerProject?: () => number;
  readonly uuid: () => string;
  readonly clock: () => string;
  /**
   * Whether an authenticated window may act on a checkout Project — the same
   * workspace-scoped check the Code command service applies, so the planner
   * cannot be read or redirected from a window the Project is not open in.
   */
  readonly canAccessProject: (windowId: WindowId, projectId: ProjectId) => boolean;
  /**
   * The ordinary thread-creation command path, injected so a confirmed
   * proposal creates its thread exactly the way the create dialog does. The
   * planner has no creation path of its own.
   */
  readonly createThread: (
    authenticatedWindowId: WindowId,
    creation: CheckoutPlannerThreadCreation,
    signal: AbortSignal | undefined,
    executionContext: CheckoutThreadServiceExecutionContext,
  ) => Promise<
    | CheckoutThreadCommandResult
    | { readonly kind: "creation-not-started"; readonly failure: CheckoutThreadFailure }
  >;
  /** Whether a thread is marked as having taken in outside content, as its mark reads now. */
  readonly isMarkedWithOutsideContent: (threadId: string) => boolean;
  /**
   * **Use Builder instead**: the coordinator's model choice run again in the
   * Builder role. Absent where coordinators are not wired, which refuses it.
   */
  readonly rechooseAsBuilder?: (
    coordinatorThreadId: string,
    filters: { readonly needsImages?: boolean; readonly reviewedProviderKind?: string },
    destinationId?: ProjectId,
  ) =>
    | {
        readonly status: "chosen";
        readonly resolved: {
          readonly providerInstanceId: string;
          readonly modelId: string;
          readonly choice?: CoordinatorWorkerChoice;
          readonly modelName?: string;
        };
      }
    | { readonly status: "refused"; readonly message: string };
  /**
   * Revalidates an edited or pending coordinator proposal on the host before
   * persisting edits or admitting dispatch (model availability, Project policy,
   * the Strict cap on a marked coordinator, fixed level, independent review,
   * capacity, spend).
   */
  readonly validateProposalForHost?: (input: {
    readonly proposal: CodePlannerWorkProposal;
    readonly mode: "edit" | "dispatch";
    readonly providerInstanceId?: ProviderInstanceId | undefined;
    readonly modelId?: ProviderModelId | undefined;
    readonly executionPolicy: ProviderExecutionPolicy;
  }) =>
    | { readonly status: "ok"; readonly modelName?: string | undefined }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      };
  /**
   * The creation an approval runs: the host places a coordinator's worker in
   * the Project and folder the person let it into, and gives a check that is
   * read again as the thread is recorded. When that check stops the worker,
   * `holdReason` says whether the proposal waits on hold for the person.
   * Absent, a proposal runs as sent.
   */
  readonly approvedCreation?: (input: {
    readonly windowId: WindowId;
    readonly proposal: CodePlannerWorkProposal;
    readonly creation: ApprovedPlannerWorkCreation;
  }) => Promise<
    | {
        readonly status: "ok";
        readonly creation: CheckoutPlannerThreadCreation;
        readonly creationRefusal?: () => string | undefined;
        readonly holdReason?: () => string | undefined;
        /** Called once the approval is settled, whatever came of it. */
        readonly done?: () => void;
      }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      }
  >;
  /**
   * Whether a proposal's coordinator still works, and the place the work goes
   * to stands in its scope now. It lets the host's person decide the proposal
   * from a window that shows the coordinator's home Project alone.
   */
  readonly proposalInScope?: (proposal: CodePlannerWorkProposal) => boolean;
  /**
   * The Project whose provider rule stops this work now, with the sentence that
   * names it. Only a reader who may see that Project hears the sentence.
   */
  readonly refusingProviderRule?: (
    proposal: CodePlannerWorkProposal,
    model?: { readonly providerInstanceId: string; readonly modelId: string },
  ) => { readonly projectId: ProjectId; readonly message: string } | undefined;
  /** Why the host would refuse to approve a coordinator's proposal now, naming no Project. */
  readonly approvalBlocked?: (proposal: CodePlannerWorkProposal) => string | undefined;
  /**
   * Why work a person approved waits on hold when no worker was made for it,
   * read from the coordinator as it is on record now.
   */
  readonly approvalHoldReason?: (proposal: CodePlannerWorkProposal) => string | undefined;
  /** The host's own scope, under which such an approval creates its worker. */
  readonly hostWindowId?: WindowId;
  /**
   * Told in the step that confirms a proposal whose worker has no first message
   * yet and no client that is known to send it. `sending` says the host does.
   */
  readonly approvedWorkerMade?: (
    proposal: CodePlannerWorkProposal,
    workerId: ThreadId,
    sending: boolean,
  ) => void;
  /** Sends a worker approved from such a window its first message; false when no turn began. */
  readonly startApprovedWorker?: (
    proposal: CodePlannerWorkProposal,
    workerId: ThreadId,
    /** The window the approval came from. */
    approvedFrom: WindowId,
  ) => Promise<boolean>;
  /**
   * Whether the coordinator may hear of this worker of its now. Work never
   * starts on what happened in a Project that is closed to it.
   */
  readonly prerequisiteInReach?: (coordinatorThreadId: string, workerThreadId: string) => boolean;
  /**
   * Durably queues an approved coordinator proposal whose prerequisites are
   * not yet settled, without creating a worker thread or worktree yet.
   */
  readonly queueStagedProposal?: (input: {
    readonly proposal: CodePlannerWorkProposal;
    readonly windowId: WindowId;
    readonly after: ReadonlyArray<string>;
    readonly stagedStartId?: string;
    /** The window the approval came from, where the queue acts under another. */
    readonly approvedFrom?: WindowId;
  }) =>
    | {
        readonly status: "queued";
        readonly stagedStartId: string;
        readonly waitingFor: ReadonlyArray<string>;
      }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      };
  /**
   * Takes a queued proposal's start out of the queue because a person
   * declined it. Refused while the host is creating its worker.
   */
  readonly cancelQueuedProposalStart?: (proposal: CodePlannerWorkProposal) =>
    | { readonly status: "cancelled" }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      };
}

export class CodePlannerServiceError extends Error {
  override readonly name = "CodePlannerServiceError";

  constructor(readonly failure: CheckoutThreadFailure) {
    super(failure.message);
  }
}

/**
 * Owns a checkout Project's planner designation and its work proposals.
 *
 * The designation and every proposal are journaled aggregates rebuilt by the
 * Code projection; nothing here is independently mutable. Expected policy
 * refusals — the wrong Project, a missing thread, a second planner, a stale
 * version — are returned as values so every caller must handle them. Only
 * malformed input and an unavailable store throw.
 */
export class CodePlannerService {
  readonly #persistence: PersistenceService;
  readonly #coordinatorsPerProject: (() => number) | undefined;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #createThread: CodePlannerServiceOptions["createThread"];
  readonly #canAccessProject: CodePlannerServiceOptions["canAccessProject"];
  readonly #isMarkedWithOutsideContent: CodePlannerServiceOptions["isMarkedWithOutsideContent"];
  readonly #rechooseAsBuilder: CodePlannerServiceOptions["rechooseAsBuilder"];
  readonly #validateProposalForHost: CodePlannerServiceOptions["validateProposalForHost"];
  readonly #approvedCreation: CodePlannerServiceOptions["approvedCreation"];
  readonly #proposalInScope: CodePlannerServiceOptions["proposalInScope"];
  readonly #refusingProviderRule: CodePlannerServiceOptions["refusingProviderRule"];
  readonly #approvalBlocked: CodePlannerServiceOptions["approvalBlocked"];
  readonly #approvalHoldReason: CodePlannerServiceOptions["approvalHoldReason"];
  readonly #hostWindowId: CodePlannerServiceOptions["hostWindowId"];
  readonly #startApprovedWorker: CodePlannerServiceOptions["startApprovedWorker"];
  readonly #approvedWorkerMade: CodePlannerServiceOptions["approvedWorkerMade"];
  readonly #prerequisiteInReach: CodePlannerServiceOptions["prerequisiteInReach"];
  readonly #queueStagedProposal: CodePlannerServiceOptions["queueStagedProposal"];
  readonly #cancelQueuedProposalStart: CodePlannerServiceOptions["cancelQueuedProposalStart"];
  readonly #creating = new Set<string>();

  constructor(options: CodePlannerServiceOptions) {
    this.#persistence = options.persistence;
    this.#coordinatorsPerProject = options.coordinatorsPerProject;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#createThread = options.createThread;
    this.#canAccessProject = options.canAccessProject;
    this.#isMarkedWithOutsideContent = options.isMarkedWithOutsideContent;
    this.#rechooseAsBuilder = options.rechooseAsBuilder;
    this.#validateProposalForHost = options.validateProposalForHost;
    this.#approvedCreation = options.approvedCreation;
    this.#proposalInScope = options.proposalInScope;
    this.#refusingProviderRule = options.refusingProviderRule;
    this.#approvalBlocked = options.approvalBlocked;
    this.#approvalHoldReason = options.approvalHoldReason;
    this.#hostWindowId = options.hostWindowId;
    this.#startApprovedWorker = options.startApprovedWorker;
    this.#approvedWorkerMade = options.approvedWorkerMade;
    this.#prerequisiteInReach = options.prerequisiteInReach;
    this.#queueStagedProposal = options.queueStagedProposal;
    this.#cancelQueuedProposalStart = options.cancelQueuedProposalStart;
  }

  readView(authenticatedWindowId: WindowId, projectIdInput: unknown): CodePlannerView {
    const projectId = this.#decodeProjectId(projectIdInput);
    if (this.#persistence.readProject(projectId) === undefined) {
      throw new CodePlannerServiceError(
        decodeCheckoutThreadFailure({ category: "invalid", message: "Project was not found." }),
      );
    }
    this.#assertWindowAccess(authenticatedWindowId, projectId);
    for (const entry of this.#proposalsReadFrom(projectId)) {
      if (this.#creating.has(String(entry.proposal.id))) continue;
      this.#recoverCutOffApproval(entry.proposal, entry.proposalVersion);
      this.#recoverStartedQueuedProposal(entry.proposal, entry.proposalVersion);
    }
    return decodeCodePlannerView({
      designation: this.#designation(projectId),
      designationVersion: readCodePlannerAggregateVersion(this.#persistence.connection, projectId),
      proposals: this.#proposalsReadFrom(projectId).map((entry) => {
        const { proposal } = entry;
        const blocked = this.#approvalBlockedFor(authenticatedWindowId, proposal);
        const attempt = proposal.creationAttempt;
        const said =
          attempt?.message === undefined
            ? undefined
            : this.#namedFor(authenticatedWindowId, proposal, attempt.message);
        return {
          ...entry,
          ...(attempt === undefined || said === undefined || said === attempt.message
            ? {}
            : {
                proposal: {
                  ...proposal,
                  creationAttempt: { ...attempt, message: clampBoundedText(said, 1_024) },
                },
              }),
          ...(blocked === undefined ? {} : { approvalBlocked: blocked }),
          ...(this.#hostPlaces(proposal) ? { placedByHost: true as const } : {}),
        };
      }),
    });
  }

  /**
   * Why no approval goes through now. A reader who may not see both the
   * coordinator's Project and the work's hears only that none does.
   */
  #approvalBlockedFor(windowId: WindowId, proposal: CodePlannerWorkProposal): string | undefined {
    if (proposal.status !== "pending" || proposal.fromCoordinator !== true) return undefined;
    const reason = this.#approvalBlocked?.(proposal);
    if (reason === undefined) return undefined;
    const home = this.#persistence.readThreadWithCheckout(proposal.plannerThreadId)?.projectId;
    return [home ?? proposal.projectId, proposal.projectId].every((projectId) =>
      this.#canAccessProject(windowId, projectId),
    )
      ? reason
      : PROPOSAL_ONLY_DECLINED;
  }

  /**
   * A refusal is recorded and answered without the Project whose provider rule
   * it came from. A reader who may see that Project hears its name.
   */
  #namedFor(
    windowId: WindowId,
    proposal: CodePlannerWorkProposal,
    message: string,
    model?: { readonly providerInstanceId: string; readonly modelId: string },
  ): string {
    if (!message.includes(ASSIGNMENT_MODEL_REFUSAL)) return message;
    const rule = this.#refusingProviderRule?.(proposal, model);
    return rule !== undefined && this.#canAccessProject(windowId, rule.projectId)
      ? message.replace(ASSIGNMENT_MODEL_REFUSAL, () => rule.message)
      : message;
  }

  /** Whether undecided work goes to another Project than its coordinator's, where the host places it. */
  #hostPlaces(proposal: CodePlannerWorkProposal): boolean {
    return (
      proposal.fromCoordinator === true &&
      (proposal.status === "pending" || proposal.status === "queued") &&
      String(this.#persistence.readThreadWithCheckout(proposal.plannerThreadId)?.projectId) !==
        String(proposal.projectId)
    );
  }

  /**
   * The Project's own proposals, then what its coordinators proposed for other
   * Projects and nobody decided. Whoever reads a coordinator's Project may
   * decline those there, and they count toward its limit, so they stay listed
   * after the coordinator stops. The text is the coordinator's own.
   */
  #proposalsReadFrom(projectId: ProjectId): ReadonlyArray<ProjectedCodePlannerProposal> {
    const connection = this.#persistence.connection;
    return [
      ...readCodePlannerProposals(connection, projectId),
      ...readOpenCodePlannerProposalsElsewhere(connection, projectId).filter(
        ({ proposal }) =>
          proposal.fromCoordinator === true &&
          String(this.#persistence.readThreadWithCheckout(proposal.plannerThreadId)?.projectId) ===
            String(projectId),
      ),
    ];
  }

  async execute(
    authenticatedWindowId: WindowId,
    input: unknown,
    /** Who asked, as the route resolved it; absent means the person at this host. */
    actor?: EventActor,
  ): Promise<CodePlannerCommandOutcome> {
    let command: ReturnType<typeof decodeCodePlannerCommand>;
    try {
      command = decodeCodePlannerCommand(input);
    } catch {
      throw new CodePlannerServiceError(
        decodeCheckoutThreadFailure({
          category: "invalid",
          message: "The board survey command is invalid.",
        }),
      );
    }
    const project = this.#projectFacts(command.projectId);
    // A missing Project stays the policy's project-unavailable refusal; a
    // Project this window's workspace cannot act on is unauthorized.
    if (project !== undefined) {
      this.#assertWindowAccess(authenticatedWindowId, command.projectId);
    }
    const currentDesignation = readCodePlannerDesignation(
      this.#persistence.connection,
      command.projectId,
    );
    const currentVersion = readCodePlannerAggregateVersion(
      this.#persistence.connection,
      command.projectId,
    );
    if (currentVersion !== command.expectedVersion) {
      return designationChanged();
    }

    const timestamp = decodeTimestamp(this.#clock());
    if (command.kind === "designate-code-planner-thread") {
      const conversation = projectConversationId(this.#persistence.journal, command.projectId);
      if (command.threadId === conversation)
        throw new CodePlannerServiceError(
          decodeCheckoutThreadFailure({
            category: "invalid",
            message: "The Project conversation cannot survey the board.",
          }),
        );
      const candidate = this.#persistence.readThreadWithCheckout(command.threadId);
      const decision = decideCodePlannerDesignation({
        project,
        thread: this.#threadFacts(command.threadId),
        currentDesignation,
        ...(candidate === undefined
          ? {}
          : {
              coordinatorFacts: {
                startedByCoordinator: candidate.coordinatorThreadId !== undefined,
                directed:
                  standingDirector(candidate, (threadId) =>
                    this.#persistence.readThreadWithCheckout(threadId as ThreadId),
                  ) !== undefined,
                threadIsCoordinator: candidate.coordinator === true,
                // No planner is designated here (the policy refused that), so
                // the Project's coordinators are the threads holding the role.
                otherCoordinators: this.#persistence
                  .readThreadsWithCheckout()
                  .filter(
                    (thread) =>
                      String(thread.projectId) === String(command.projectId) &&
                      String(thread.id) !== String(command.threadId) &&
                      thread.id !== conversation &&
                      thread.coordinator === true &&
                      thread.lifecycle !== "archived",
                  ).length,
                ...(this.#coordinatorsPerProject === undefined
                  ? {}
                  : { coordinatorLimit: this.#coordinatorsPerProject() }),
              },
            }),
      });
      if (decision.status === "refused") return decision;
      const designation: CodePlannerDesignation = {
        kind: "designated",
        projectId: command.projectId,
        plannerThreadId: command.threadId,
        designatedAt: timestamp,
      };
      const appended = this.#appendDesignation(
        command.projectId,
        command.expectedVersion,
        designation,
        actor,
      );
      if (appended === "conflict") return designationChanged();
      return {
        status: "designated",
        designation: this.#requireDesignation(command.projectId),
        designationVersion: decodeAggregateVersion(
          readCodePlannerAggregateVersion(this.#persistence.connection, command.projectId),
        ),
      };
    }

    const decision = decideCodePlannerUndesignation({ project, currentDesignation });
    if (decision.status === "refused") return decision;
    const designation: CodePlannerDesignation = {
      kind: "none",
      projectId: command.projectId,
      updatedAt: timestamp,
    };
    const appended = this.#appendDesignation(
      command.projectId,
      command.expectedVersion,
      designation,
      actor,
    );
    if (appended === "conflict") return designationChanged();
    return {
      status: "undesignated",
      designation: this.#requireDesignation(command.projectId),
      designationVersion: decodeAggregateVersion(
        readCodePlannerAggregateVersion(this.#persistence.connection, command.projectId),
      ),
    };
  }

  /**
   * Whether a thread's agent may read its Project's board, resolved from the
   * authoritative projection on every call — never from the turn that
   * advertised the tool.
   */
  boardScope(threadId: ThreadId): CodePlannerBoardScope {
    const thread = this.#threadFacts(threadId);
    return decideCodePlannerBoardAccess({
      thread,
      designation:
        thread === undefined
          ? undefined
          : readCodePlannerDesignation(this.#persistence.connection, thread.projectId),
    });
  }

  /** Used only to decide whether a turn advertises the planner's board operation and target. */
  isPlannerThread(threadId: ThreadId): boolean {
    return this.boardScope(threadId).status === "allowed";
  }

  /**
   * Records a planner-authored proposal as a pending, journaled item. The
   * proposal executes nothing: it waits for the user's confirm or decline.
   */
  propose(threadId: ThreadId, draftInput: unknown): CodePlannerProposeOutcome {
    let draft: ReturnType<typeof decodeCodePlannerProposalDraft>;
    try {
      draft = decodeCodePlannerProposalDraft(draftInput);
    } catch {
      return {
        status: "refused",
        reason: "invalid-proposal",
        message: "The proposal draft is invalid or over its bounds.",
      };
    }
    const thread = this.#threadFacts(threadId);
    const decision = decideCodePlannerProposalSubmission({
      thread,
      designation:
        thread === undefined
          ? undefined
          : readCodePlannerDesignation(this.#persistence.connection, thread.projectId),
      pendingProposals:
        thread === undefined
          ? 0
          : countPendingCodePlannerProposals(this.#persistence.connection, thread.projectId),
    });
    if (decision.status === "refused") return decision;
    const proposal: CodePlannerWorkProposal = {
      id: decodeCodePlannerProposalId(this.#uuid()),
      projectId: decision.projectId,
      plannerThreadId: threadId,
      title: draft.title,
      intent: draft.intent,
      ...(draft.rationale === undefined ? {} : { rationale: draft.rationale }),
      status: "pending",
      proposedAt: decodeTimestamp(this.#clock()),
    };
    try {
      this.#appendProposal(proposal, 0, this.#agentActor(threadId));
    } catch {
      return {
        status: "refused",
        reason: "planner-unavailable",
        message: "Board survey and proposal storage is unavailable.",
      };
    }
    return { status: "proposed", proposal };
  }

  /**
   * Records a coordinator's `start` as a pending proposal because a person
   * chose Propose for approval, or because the caller is the designated
   * planner, which reads as a coordinator whose starts always need approval.
   * The pending cap is the planner's.
   */
  assignmentProposal(id: string): CodePlannerWorkProposal | undefined {
    return readCodePlannerProposal(this.#persistence.connection, decodeCodePlannerProposalId(id))
      ?.proposal;
  }

  /**
   * Records that the host started the worker of a queued proposal, so the
   * proposal reads as confirmed with its thread instead of queued for ever.
   * Host-only. The coordinator service calls it after its sweep made the
   * worker. No wire command reaches it.
   */
  markQueuedProposalStarted(proposalId: string, threadId: ThreadId): void {
    let projected: ReturnType<typeof readCodePlannerProposal>;
    try {
      projected = readCodePlannerProposal(
        this.#persistence.connection,
        decodeCodePlannerProposalId(proposalId),
      );
    } catch {
      return;
    }
    if (projected === undefined) return;
    this.#confirmQueuedProposal(projected.proposal, projected.proposalVersion, threadId);
  }

  /**
   * Holds a proposal because the person took its place out of the coordinator's
   * scope or stopped the coordinator. An approval that had not started is
   * taken back, so the work needs a fresh decision. Host-only, inside the unit
   * that saves the person's change. Answers false when the proposal is
   * decided, started or being created. An approval that is still finding its
   * place then fails on the new version, whatever else it runs into.
   */
  holdForReview(proposalId: string, reason: string, actor: EventActor | undefined): boolean {
    const projected = readCodePlannerProposal(
      this.#persistence.connection,
      decodeCodePlannerProposalId(proposalId),
    );
    const proposal = projected?.proposal;
    if (
      projected === undefined ||
      proposal === undefined ||
      (proposal.status !== "queued" && proposal.status !== "pending") ||
      proposal.creationAttempt?.status === "creating"
    ) {
      return false;
    }
    const {
      stagedStartId: _staged,
      waitingFor: _waiting,
      resolvedAt: _resolved,
      ...undecided
    } = { stagedStartId: undefined, waitingFor: undefined, resolvedAt: undefined, ...proposal };
    this.#appendProposal(
      decodeCodePlannerWorkProposal({
        ...undecided,
        status: "pending",
        held: { heldAt: this.#clock(), reason: clampBoundedText(reason, 240) },
      }),
      projected.proposalVersion,
      actor ?? { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
    );
    return true;
  }

  /**
   * Confirms a proposal whose worker an approval made before the host stopped,
   * and gives one back to the person when no worker was made. Host-only, for
   * the coordinator's sweep. It sends nothing. It throws when the repair could
   * not be saved, so the sweep knows to try again.
   */
  recoverApproval(proposalId: string): void {
    if (this.#creating.has(proposalId)) return;
    const projected = readCodePlannerProposal(
      this.#persistence.connection,
      decodeCodePlannerProposalId(proposalId),
    );
    if (projected !== undefined)
      this.#recoverCutOffApproval(projected.proposal, projected.proposalVersion, (error) => {
        throw error;
      });
  }

  proposeForCoordinator(
    coordinatorThreadId: ThreadId,
    draftInput: { readonly title: string; readonly intent: string },
    workerOptions?: {
      readonly providerInstanceId?: string;
      readonly modelId?: string;
      readonly modelOptionValues?: ProviderModelOptionValues;
      readonly executionPolicy: string;
      readonly choice?: CoordinatorWorkerChoice;
      readonly modelName?: string;
      readonly needsImages?: true;
      readonly reviewedProviderKind?: string;
      readonly reviews?: string;
      readonly role?: string;
      readonly risk?: "high";
      /** The review flow the start named, by the name Settings holds for it. */
      readonly flow?: string;
      /** Earlier sibling workers or pending proposals of the same coordinator this start depends on. */
      readonly after?: ReadonlyArray<string>;
      /** When true with one `after` worker, branch from that settled worker's branch. */
      readonly baseFromDependency?: true;
      readonly task?: CoordinatorWorkerTask;
      readonly size?: CoordinatorWorkerSize;
      readonly branchBase?: string;
      readonly destinationFolder?: string;
      readonly fixedWorkerLevel?: true;
    },
    assignmentId?: string,
    /** The Project the host let the work into; absent is the coordinator's own. */
    destinationId?: ProjectId,
  ):
    | { readonly status: "proposed"; readonly proposal: CodePlannerWorkProposal }
    | { readonly status: "refused"; readonly message: string } {
    let draft: ReturnType<typeof decodeCodePlannerProposalDraft>;
    try {
      draft = decodeCodePlannerProposalDraft(draftInput);
    } catch {
      return { status: "refused", message: "The proposal is invalid or over its bounds." };
    }
    const thread = this.#persistence.readThreadWithCheckout(coordinatorThreadId);
    if (
      thread === undefined ||
      !readsAsCoordinator({
        lifecycle: thread.lifecycle,
        coordinator: thread.coordinator === true,
        startedByCoordinator: thread.coordinatorThreadId !== undefined,
        designatedPlanner: this.isPlannerThread(coordinatorThreadId),
      })
    ) {
      return { status: "refused", message: "Only a coordinator thread may propose a worker." };
    }
    const projectId = destinationId ?? thread.projectId;
    if (
      countPendingCodePlannerProposals(this.#persistence.connection, projectId) >=
      MAX_PENDING_CODE_PLANNER_PROPOSALS
    ) {
      return {
        status: "refused",
        message: "This Project already has the maximum number of unresolved proposals.",
      };
    }
    const proposal: CodePlannerWorkProposal = {
      id: decodeCodePlannerProposalId(assignmentId ?? this.#uuid()),
      projectId,
      plannerThreadId: coordinatorThreadId,
      title: draft.title,
      intent: draft.intent,
      fromCoordinator: true,
      status: "pending",
      proposedAt: decodeTimestamp(this.#clock()),
    };
    let withOptions: CodePlannerWorkProposal;
    try {
      withOptions =
        workerOptions === undefined
          ? proposal
          : decodeCodePlannerWorkProposal({ ...proposal, workerOptions });
    } catch {
      return { status: "refused", message: "The proposed worker's options are invalid." };
    }
    try {
      this.#appendProposal(withOptions, 0, this.#agentActor(coordinatorThreadId));
    } catch {
      return { status: "refused", message: "Board survey and proposal storage is unavailable." };
    }
    return { status: "proposed", proposal: withOptions };
  }

  async resolveProposal(
    authenticatedWindowId: WindowId,
    input: unknown,
    signal?: AbortSignal,
    /** Who resolved it, as the route resolved them; absent means the person at this host. */
    actor?: EventActor,
  ): Promise<CodePlannerProposalOutcome> {
    const outcome = await this.#resolveProposal(authenticatedWindowId, input, signal, actor);
    if (outcome.status !== "refused") return outcome;
    const command = decodeCodePlannerProposalCommand(input);
    const proposal = readCodePlannerProposal(
      this.#persistence.connection,
      command.proposalId,
    )?.proposal;
    const confirms = command.kind === "confirm-planner-work-proposal";
    const message =
      proposal === undefined
        ? outcome.message
        : this.#namedFor(
            authenticatedWindowId,
            proposal,
            outcome.message,
            confirms
              ? {
                  providerInstanceId: String(creationProvider(command.creation)),
                  modelId: String(creationModel(command.creation)),
                }
              : undefined,
          );
    return {
      ...outcome,
      message,
      ...(confirms && this.#madeNothing(command) ? { nothingMade: true } : {}),
    };
  }

  /**
   * Whether a refused approval certainly left no worker and none on its way,
   * read from the record. The window that sent it may then decide again. While
   * an attempt is on record as making one, or a thread has the submitted id,
   * the answer stays open.
   */
  #madeNothing(
    command: Extract<
      ReturnType<typeof decodeCodePlannerProposalCommand>,
      { readonly kind: "confirm-planner-work-proposal" }
    >,
  ): boolean {
    const { proposalId } = command;
    const current = readCodePlannerProposal(this.#persistence.connection, proposalId)?.proposal;
    return (
      !this.#creating.has(String(proposalId)) &&
      current?.creationAttempt?.status !== "creating" &&
      this.#persistence.readThreadWithCheckout(createdThreadId(command.creation)) === undefined
    );
  }

  async #resolveProposal(
    authenticatedWindowId: WindowId,
    input: unknown,
    signal: AbortSignal | undefined,
    /** Who resolved it, as the route resolved them; absent means the person at this host. */
    actor: EventActor | undefined,
  ): Promise<CodePlannerProposalOutcome> {
    let command: ReturnType<typeof decodeCodePlannerProposalCommand>;
    try {
      command = decodeCodePlannerProposalCommand(input);
    } catch {
      throw new CodePlannerServiceError(
        decodeCheckoutThreadFailure({
          category: "invalid",
          message: "The coordinator proposal command is invalid.",
        }),
      );
    }
    let projected = readCodePlannerProposal(this.#persistence.connection, command.proposalId);
    const throughScope =
      projected !== undefined &&
      this.#decidesThroughScope(authenticatedWindowId, projected.proposal, actor, command.kind);
    if (projected !== undefined && !throughScope) {
      this.#assertWindowAccess(authenticatedWindowId, projected.proposal.projectId);
    }
    const actingWindowId = throughScope
      ? (this.#hostWindowId ?? authenticatedWindowId)
      : authenticatedWindowId;
    const key = String(command.proposalId);
    if (command.kind === "use-builder-for-planner-work-proposal") {
      return this.#useBuilderInstead(projected, command.expectedVersion, actor);
    }
    if (command.kind === "edit-planner-work-proposal") {
      return this.#editProposal(projected, command, actor);
    }
    if (command.kind === "hold-planner-work-proposal") {
      return this.#holdProposal(projected, command.expectedVersion, command.reason, actor);
    }
    if (command.kind === "resume-planner-work-proposal") {
      return this.#resumeProposal(projected, command.expectedVersion, actor);
    }
    if (command.kind === "queue-planner-work-proposal") {
      return this.#queueProposal(
        actingWindowId,
        projected,
        command.expectedVersion,
        actor,
        authenticatedWindowId,
      );
    }
    if (this.#creating.has(key))
      return {
        status: "refused",
        reason: "proposal-changed",
        message:
          "This proposal is already creating its thread. Inspect the submitted thread and wait for its current state; no replacement was started.",
      };
    // A stale view can ask to decline a proposal whose worker the host
    // already made. Both repairs run first, so the answer follows the worker.
    if (
      projected !== undefined &&
      (this.#recoverCutOffApproval(projected.proposal, projected.proposalVersion) ||
        this.#recoverStartedQueuedProposal(projected.proposal, projected.proposalVersion))
    )
      projected = readCodePlannerProposal(this.#persistence.connection, command.proposalId);
    const decision = decideCodePlannerProposalResolution({
      proposal: projected?.proposal,
      action: command.kind === "confirm-planner-work-proposal" ? "confirm" : "decline",
      ...(command.kind === "confirm-planner-work-proposal"
        ? { creationProjectId: creationProjectId(command.creation) }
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
    // A coordinator's start resolved a level; approving it cannot start the
    // worker any higher, whatever the creation controls were set to.
    const proposedLevel = decision.proposal.workerOptions?.executionPolicy;
    if (
      command.kind === "confirm-planner-work-proposal" &&
      proposedLevel !== undefined &&
      ACCESS_POSTURE_RANK[creationLevel(command.creation)] > ACCESS_POSTURE_RANK[proposedLevel]
    ) {
      return {
        status: "refused",
        reason: "creation-above-proposed-level",
        message: "This worker was proposed at a lower guardrail level. Choose that level or lower.",
      };
    }
    if (decision.proposal.creationAttempt?.status === "creating")
      return {
        status: "refused",
        reason: "proposal-changed",
        message:
          "The earlier creation outcome is unresolved. Inspect its submitted thread; no replacement or decline was recorded.",
      };

    if (command.kind === "decline-planner-work-proposal") {
      const undecided = decision.proposal;
      let declined: CodePlannerWorkProposal;
      if (undecided.status === "queued") {
        const { stagedStartId: _stagedStartId, waitingFor: _waitingFor, ...rest } = undecided;
        declined = { ...rest, status: "declined", resolvedAt: decodeTimestamp(this.#clock()) };
      } else {
        declined = {
          ...undecided,
          status: "declined",
          resolvedAt: decodeTimestamp(this.#clock()),
        };
      }
      class QueuedStartNotCancelled extends Error {
        constructor(readonly refusal: Extract<CodePlannerProposalOutcome, { status: "refused" }>) {
          super(refusal.message);
        }
      }
      try {
        // Declining a queued proposal and taking its start out of the queue
        // are one unit. Neither is saved or announced without the other.
        this.#persistence.journal.transaction(() => {
          if (undecided.status === "queued") {
            const cancelled = this.#cancelQueuedProposalStart?.(undecided);
            if (cancelled?.status === "refused") throw new QueuedStartNotCancelled(cancelled);
          }
          this.#appendProposal(declined, command.expectedVersion, actor);
        });
      } catch (error) {
        if (error instanceof QueuedStartNotCancelled) return error.refusal;
        // A concurrent resolution between the version check and this append is
        // the same expected race the confirm path answers with a value.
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

    if (decision.proposal.held !== undefined && command.kind === "confirm-planner-work-proposal") {
      return {
        status: "refused",
        reason: "proposal-held",
        message: "This proposal is held for review. Resume it before approving.",
      };
    }
    if (command.kind === "confirm-planner-work-proposal") {
      const dispatchCheck = this.#revalidateProposal(
        decision.proposal,
        "dispatch",
        creationProvider(command.creation),
        creationModel(command.creation),
        creationLevel(command.creation),
      );
      if (dispatchCheck.status === "refused") return dispatchCheck;
    }

    const coordinator = this.#persistence.readThreadWithCheckout(decision.proposal.plannerThreadId);
    const proposedAfter = decision.proposal.workerOptions?.after;
    let dependencyBaseBranch: string | undefined;
    const resolvedAfterThreadIds: ThreadId[] = [];
    if (proposedAfter !== undefined && proposedAfter.length > 0) {
      const ownWorkers = new Map<string, CoordinatorAfterWorkerFact>();
      const effectiveAfterIds: string[] = [];
      for (const rawDepId of proposedAfter) {
        let depId = rawDepId;
        let dep = this.#persistence.readThreadWithCheckout(depId as ThreadId);
        if (dep === undefined) {
          // Sibling proposal confirmed earlier in the batch resolves to its created thread.
          const siblingProposal = this.#readProposalByIdSafe(rawDepId);
          const sameCoordinator =
            siblingProposal !== undefined &&
            String(siblingProposal.plannerThreadId) === String(decision.proposal.plannerThreadId);
          if (siblingProposal?.status === "confirmed") {
            depId = String(siblingProposal.createdThreadId);
            dep = this.#persistence.readThreadWithCheckout(siblingProposal.createdThreadId);
          } else if (
            sameCoordinator &&
            (siblingProposal.status === "pending" || siblingProposal.status === "queued")
          ) {
            // Earlier work that has no worker yet. It reads as unfinished,
            // not as a name nobody knows.
            ownWorkers.set(rawDepId, { id: rawDepId, lifecycle: "active", settled: false });
          } else if (sameCoordinator && siblingProposal.status === "declined") {
            ownWorkers.set(rawDepId, {
              id: rawDepId,
              lifecycle: "archived",
              settled: false,
              ended: "declined",
              title: siblingProposal.title,
            });
          }
        }
        effectiveAfterIds.push(depId);
        if (
          dep !== undefined &&
          coordinator !== undefined &&
          workerBelongsToCoordinator(dep, coordinator)
        ) {
          if (
            decision.proposal.workerOptions?.baseFromDependency === true &&
            String(dep.projectId) !== String(decision.proposal.projectId)
          ) {
            return {
              status: "refused",
              reason: "creation-not-started",
              message:
                "This worker branches from a worker in another Project, which has no such branch here. Decline it and ask for work without that base.",
            };
          }
          if (this.#prerequisiteInReach?.(String(coordinator.id), String(dep.id)) === false) {
            return {
              status: "refused",
              reason: "creation-not-started",
              message:
                "A prerequisite worker is in a Project that is closed to the coordinator. Approve once it opens.",
            };
          }
          ownWorkers.set(String(dep.id), {
            id: String(dep.id),
            lifecycle: dep.lifecycle,
            settled: dep.completedAt !== undefined || dep.markedDoneAt !== undefined,
            branchIntent: dep.deliveryTarget.branchIntent,
          });
          resolvedAfterThreadIds.push(dep.id);
        }
      }
      const afterCheck = validateCoordinatorAfter({
        after: effectiveAfterIds,
        ...(decision.proposal.workerOptions?.baseFromDependency === true
          ? { baseFromDependency: true as const }
          : {}),
        ownWorkers,
      });
      if (afterCheck.status === "wait") {
        return {
          status: "refused",
          reason: "creation-not-started",
          message: "Prerequisite worker(s) have not settled yet. Approve once they finish.",
        };
      }
      if (afterCheck.status === "refused") {
        return {
          status: "refused",
          reason: "creation-not-started",
          message: afterCheck.message,
        };
      }
      dependencyBaseBranch = afterCheck.baseBranch;
      if (
        dependencyBaseBranch !== undefined &&
        command.creation.kind === THREAD_COMMAND.checkout.create
      ) {
        return {
          status: "refused",
          reason: "creation-not-started",
          message:
            "This proposed worker branches from its prerequisite worker and requires a managed worktree.",
        };
      }
    }

    const submittedId = createdThreadId(command.creation);
    if (this.#persistence.readThreadWithCheckout(submittedId) !== undefined)
      return {
        status: "refused",
        reason: "proposal-changed",
        message:
          "That submitted thread id is already in use. Refresh the proposal before continuing.",
      };
    const admitted: CodePlannerWorkProposal = {
      ...decision.proposal,
      creationAttempt: {
        threadId: submittedId,
        status: "creating",
        admittedAt: decodeTimestamp(this.#clock()),
      },
    };
    // Held from here, before anything is awaited, so a second approval of the
    // same proposal is refused and cannot take this one's hold away.
    this.#creating.add(key);
    let approved:
      | Awaited<ReturnType<NonNullable<CodePlannerServiceOptions["approvedCreation"]>>>
      | undefined;
    let unwanted: string | undefined;
    let admittedVersion: number | undefined;
    // A coordinator that had ended before the approval holds nothing. One that
    // ends while the host finds the place or makes the worker does, as a Stop
    // does then.
    const endedBefore = this.#approvalHoldReason?.(admitted) !== undefined;
    const holdReason = () =>
      endedBefore
        ? undefined
        : ((approved?.status === "ok" ? approved.holdReason?.() : undefined) ??
          this.#approvalHoldReason?.(admitted));
    const endedSince = () => (endedBefore ? undefined : this.#approvalHoldReason?.(admitted));
    try {
      approved = await this.#approvedCreation?.({
        windowId: actingWindowId,
        proposal: decision.proposal,
        creation: command.creation,
      });
      if (approved?.status === "refused") {
        this.#recordNotAdmitted(admitted, approved.message, actor, endedSince());
        return approved;
      }
      const placed = approved?.creation ?? command.creation;
      if (placed.kind === "create-host-placed-worker") {
        const message = "This host cannot place this work. Reload and review it again.";
        this.#recordNotAdmitted(admitted, message, actor, endedSince());
        return { status: "refused", reason: "creation-not-started", message };
      }
      const creationWithOptions = this.#withProposedModelOptionValues(decision.proposal, placed);
      const creationCommand: CheckoutPlannerThreadCreation =
        dependencyBaseBranch !== undefined &&
        creationWithOptions.kind === THREAD_COMMAND.checkout.createManaged
          ? {
              ...creationWithOptions,
              sourceBranch: dependencyBaseBranch,
              startFromOrigin: false,
            }
          : creationWithOptions;
      const refusal = approved?.creationRefusal;
      const executionContext = {
        ...this.#inheritedMarkFor(decision.proposal),
        ...this.#choiceFor(decision.proposal, creationCommand),
        ...(resolvedAfterThreadIds.length === 0
          ? {}
          : { coordinatorAfter: resolvedAfterThreadIds }),
        ...(refusal === undefined ? {} : { creationRefusal: () => (unwanted = refusal()) }),
      };
      // The journal CAS is the admission owner across windows and restarts.
      // It runs synchronously before ordinary creation can await anything.
      this.#appendProposal(admitted, command.expectedVersion, actor);
      admittedVersion = Number(command.expectedVersion) + 1;
      const creation = await this.#createThread(
        actingWindowId,
        creationCommand,
        signal,
        executionContext,
      );
      if (creation.kind === "creation-not-started") {
        if (this.#persistence.readThreadWithCheckout(submittedId) !== undefined) {
          this.#recoverCreatedProposal(admitted, admittedVersion);
          return {
            status: "refused",
            reason: "proposal-changed",
            message:
              "A submitted thread exists. Inspect it; this approval did not start its first message.",
          };
        }
        return this.#creationFailed(
          admitted,
          admittedVersion,
          // The person may decide later, or on another device, so a coordinator's
          // proposal keeps the reason itself, as when the creation throws below.
          admitted.fromCoordinator === true
            ? creation.failure.message
            : `The host refused this attempt (${creation.failure.category}). Review the provider, Project and checkout settings before approving again.`,
          creation.failure.message,
          holdReason(),
        );
      }
      if (
        (creation.kind !== "thread-created" && creation.kind !== "managed-thread-created") ||
        String(creation.thread.id) !== String(submittedId) ||
        String(creation.thread.projectId) !== String(decision.proposal.projectId)
      )
        return {
          status: "refused",
          reason: "proposal-changed",
          message:
            "The host did not confirm the submitted thread identity. Inspect the unresolved attempt before continuing.",
        };
      const confirmed: CodePlannerWorkProposal = {
        ...admitted,
        status: "confirmed",
        resolvedAt: decodeTimestamp(this.#clock()),
        createdThreadId: submittedId,
      };
      const record = () => this.#appendProposal(confirmed, Number(admittedVersion), actor);
      if (throughScope)
        this.#persistence.journal.transaction(() => {
          record();
          this.#approvedWorkerMade?.(confirmed, submittedId, true);
        });
      else record();
      const outcome = {
        status: "confirmed",
        proposal: this.#requireProposal(confirmed.id),
        creation,
      } as const;
      if (!throughScope) return outcome;
      const sent =
        (await this.#startApprovedWorker?.(confirmed, submittedId, authenticatedWindowId).catch(
          () => false,
        )) === true;
      return { ...outcome, firstMessage: sent ? "sent" : "not-sent" };
    } catch (error) {
      if (
        admittedVersion !== undefined &&
        admitted.fromCoordinator === true &&
        this.#persistence.readThreadWithCheckout(submittedId) === undefined
      ) {
        // The creation ended before it recorded a thread, so the outcome is
        // known and the person may decide again. When the host stopped it and
        // the worktree could not be taken back, the reason says both.
        const failure = error instanceof CheckoutThreadServiceError ? error.failure : undefined;
        const failed = failure?.message ?? "The host could not make this worker.";
        const message =
          unwanted === undefined
            ? failed
            : failure?.category === "unauthorized"
              ? unwanted
              : `${unwanted} ${failed}`;
        return this.#creationFailed(admitted, admittedVersion, message, message, holdReason());
      }
      if (admittedVersion !== undefined) this.#recoverCreatedProposal(admitted, admittedVersion);
      const changed = error instanceof ConcurrencyConflict;
      if (admittedVersion === undefined) {
        this.#recordNotAdmitted(
          admitted,
          changed
            ? "The proposal changed before its worker was made."
            : "The host could not make this worker.",
          actor,
          endedSince(),
        );
      }
      if (changed) {
        return {
          status: "refused",
          reason: "proposal-changed",
          message: "The proposal changed while the thread was being created.",
        };
      }
      // A client reads a refused request as one that wrote nothing. This one
      // had an approval on record, so its answer says the outcome is unknown.
      const refusedRequest =
        error instanceof CheckoutThreadServiceError &&
        (error.failure.category === "invalid" || error.failure.category === "unauthorized");
      throw admittedVersion !== undefined && refusedRequest ? this.#unavailable() : error;
    } finally {
      this.#creating.delete(key);
      if (approved?.status === "ok") approved.done?.();
    }
  }

  /**
   * Records on the proposal as it stands now that an approval ended before the
   * host began to make anything. The window that sent it keeps the approval as
   * unresolved until the host says otherwise at a newer version.
   */
  #recordNotAdmitted(
    admitted: CodePlannerWorkProposal,
    message: string,
    actor: EventActor | undefined,
    heldFor: string | undefined,
  ): void {
    const attempt = admitted.creationAttempt;
    const current = readCodePlannerProposal(this.#persistence.connection, admitted.id);
    if (
      admitted.fromCoordinator !== true ||
      attempt === undefined ||
      current?.proposal.status !== "pending" ||
      current.proposal.creationAttempt?.status === "creating"
    ) {
      return;
    }
    try {
      this.#appendProposal(
        {
          ...current.proposal,
          creationAttempt: {
            ...attempt,
            status: "failed",
            message: clampBoundedText(message, 1_024),
          },
          ...(heldFor === undefined || current.proposal.held !== undefined
            ? {}
            : { held: { heldAt: decodeTimestamp(this.#clock()), reason: heldFor } }),
        },
        current.proposalVersion,
        actor,
      );
    } catch {
      // The answer stands without the note. The window stays careful.
    }
  }

  /** Records that an approval made no thread, so the person may decide again. */
  #creationFailed(
    admitted: CodePlannerWorkProposal,
    version: number,
    recorded: string,
    message: string,
    heldFor?: string,
  ): CodePlannerProposalOutcome {
    const attempt = admitted.creationAttempt;
    if (attempt === undefined) throw this.#unavailable();
    this.#appendProposal(
      {
        ...admitted,
        creationAttempt: {
          ...attempt,
          status: "failed",
          message: clampBoundedText(recorded, 1_024),
        },
        ...(heldFor === undefined
          ? {}
          : { held: { heldAt: decodeTimestamp(this.#clock()), reason: heldFor } }),
      },
      version,
      // The host found this out, whoever approved or happens to read it.
      { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
    );
    return { status: "refused", reason: "creation-not-started", message };
  }

  /**
   * Runs the proposal's model choice again in the Builder role and keeps it
   * pending on that model, under the proposal's version, so a person who
   * finds the asked role too expensive can approve the ordinary one.
   */
  #useBuilderInstead(
    projected: ReturnType<typeof readCodePlannerProposal>,
    expectedVersion: number,
    actor: EventActor | undefined,
  ): CodePlannerProposalOutcome {
    if (projected === undefined) {
      return { status: "refused", reason: "proposal-not-found", message: "Proposal not found." };
    }
    const proposal = projected.proposal;
    if (proposal.status !== "pending") {
      return {
        status: "refused",
        reason: "proposal-not-pending",
        message: "This proposal was already decided.",
      };
    }
    if (projected.proposalVersion !== expectedVersion) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "The proposal changed; reload and retry.",
      };
    }
    if (
      proposal.creationAttempt?.status === "creating" ||
      this.#creating.has(String(proposal.id))
    ) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "This proposal is already creating its thread.",
      };
    }
    if (
      proposal.fromCoordinator !== true ||
      proposal.workerOptions?.choice === undefined ||
      this.#rechooseAsBuilder === undefined
    ) {
      return {
        status: "refused",
        reason: "builder-unavailable",
        message: "This proposal's model was not chosen from the roles.",
      };
    }
    const kept = proposal.workerOptions;
    const rechosen = this.#rechooseAsBuilder(
      String(proposal.plannerThreadId),
      {
        ...(kept.needsImages === true ? { needsImages: true } : {}),
        ...(kept.reviewedProviderKind === undefined
          ? {}
          : { reviewedProviderKind: kept.reviewedProviderKind }),
      },
      proposal.projectId,
    );
    if (rechosen.status === "refused") {
      return { status: "refused", reason: "builder-unavailable", message: rechosen.message };
    }
    let next: CodePlannerWorkProposal;
    try {
      next = decodeCodePlannerWorkProposal({
        ...proposal,
        workerOptions: {
          executionPolicy: kept.executionPolicy,
          ...(kept.needsImages === true ? { needsImages: true } : {}),
          ...(kept.reviewedProviderKind === undefined
            ? {}
            : { reviewedProviderKind: kept.reviewedProviderKind }),
          ...(kept.reviews === undefined ? {} : { reviews: kept.reviews }),
          ...(kept.risk === undefined ? {} : { risk: kept.risk }),
          // The worker still runs its flow's stages, task, size, and dependencies; only its model changes.
          ...(kept.flow === undefined ? {} : { flow: kept.flow }),
          ...(kept.after === undefined ? {} : { after: kept.after }),
          ...(kept.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
          ...(kept.task === undefined ? {} : { task: kept.task }),
          ...(kept.size === undefined ? {} : { size: kept.size }),
          ...(kept.branchBase === undefined ? {} : { branchBase: kept.branchBase }),
          ...(kept.destinationFolder === undefined
            ? {}
            : { destinationFolder: kept.destinationFolder }),
          ...(kept.fixedWorkerLevel === true ? { fixedWorkerLevel: true as const } : {}),
          providerInstanceId: rechosen.resolved.providerInstanceId,
          modelId: rechosen.resolved.modelId,
          ...(rechosen.resolved.choice === undefined ? {} : { choice: rechosen.resolved.choice }),
          ...(rechosen.resolved.modelName === undefined
            ? {}
            : { modelName: rechosen.resolved.modelName }),
        },
      });
    } catch {
      return {
        status: "refused",
        reason: "builder-unavailable",
        message: "The Builder model could not be recorded.",
      };
    }
    try {
      this.#appendProposal(next, expectedVersion, actor);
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
    return { status: "rechosen", proposal: this.#requireProposal(next.id) };
  }

  #revalidateProposal(
    proposal: CodePlannerWorkProposal,
    mode: "edit" | "dispatch",
    providerInstanceId: ProviderInstanceId | undefined,
    modelId: ProviderModelId | undefined,
    executionPolicy: ProviderExecutionPolicy,
  ):
    | { readonly status: "ok"; readonly modelName?: string | undefined }
    | {
        readonly status: "refused";
        readonly reason: CodePlannerProposalRefusalReason;
        readonly message: string;
      } {
    if (this.#validateProposalForHost !== undefined) {
      return this.#validateProposalForHost({
        proposal,
        mode,
        ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
        ...(modelId === undefined ? {} : { modelId }),
        executionPolicy,
      });
    }
    const coordinator = this.#persistence.readThreadWithCheckout(proposal.plannerThreadId);
    const project = this.#persistence.readProject(proposal.projectId);
    const validation = validateCoordinatorProposalConfig({
      ...(proposal.workerOptions?.task === undefined ? {} : { task: proposal.workerOptions.task }),
      executionPolicy,
      coordinatorStrict: coordinator?.strict ?? true,
      coordinatorLevel: coordinator?.executionPolicy ?? executionPolicy,
      coordinatorMarked: this.#isMarkedWithOutsideContent(String(proposal.plannerThreadId)),
      ...(coordinator?.coordinatorWorkerLevel === undefined
        ? {}
        : { fixedWorkerLevel: coordinator.coordinatorWorkerLevel }),
      ...(project?.type === THREAD_ROUTE.checkout && project.accessLimit !== undefined
        ? { projectAccessLimit: project.accessLimit }
        : {}),
      ...(proposal.workerOptions?.executionPolicy === undefined
        ? {}
        : { originalProposedLevel: proposal.workerOptions.executionPolicy }),
      ...(proposal.workerOptions?.needsImages === true ? { needsImages: true } : {}),
      ...(proposal.workerOptions?.reviewedProviderKind === undefined
        ? {}
        : { reviewedProviderKind: proposal.workerOptions.reviewedProviderKind }),
    });
    return validation.valid
      ? { status: "ok" }
      : { status: "refused", reason: validation.reason, message: validation.message };
  }

  #editProposal(
    projected: ReturnType<typeof readCodePlannerProposal>,
    command: Extract<
      ReturnType<typeof decodeCodePlannerProposalCommand>,
      { readonly kind: "edit-planner-work-proposal" }
    >,
    actor: EventActor | undefined,
  ): CodePlannerProposalOutcome {
    if (projected === undefined) {
      return { status: "refused", reason: "proposal-not-found", message: "Proposal not found." };
    }
    const proposal = projected.proposal;
    if (proposal.status !== "pending") {
      return {
        status: "refused",
        reason: "proposal-not-pending",
        message: "This proposal was already decided.",
      };
    }
    if (projected.proposalVersion !== command.expectedVersion) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "The proposal changed; reload and retry.",
      };
    }
    if (
      proposal.creationAttempt?.status === "creating" ||
      this.#creating.has(String(proposal.id))
    ) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "This proposal is already creating its thread.",
      };
    }
    if ((command.providerInstanceId === undefined) !== (command.modelId === undefined)) {
      return {
        status: "refused",
        reason: "model-unavailable",
        message: "Choose a provider and model together.",
      };
    }
    const kept = proposal.workerOptions;
    const nextProvider = command.providerInstanceId ?? kept?.providerInstanceId;
    const nextModel = command.modelId ?? kept?.modelId;
    const nextPolicy = command.executionPolicy ?? kept?.executionPolicy ?? "approval-gated";
    const validated = this.#revalidateProposal(
      proposal,
      "edit",
      nextProvider,
      nextModel,
      nextPolicy,
    );
    if (validated.status === "refused") return validated;
    const modelChanged =
      command.providerInstanceId !== undefined &&
      command.modelId !== undefined &&
      (String(command.providerInstanceId) !== String(kept?.providerInstanceId ?? "") ||
        String(command.modelId) !== String(kept?.modelId ?? ""));
    const nextChoice =
      kept?.choice === undefined
        ? undefined
        : modelChanged
          ? {
              role: kept.choice.role,
              rank: "person" as const,
              ...(kept.choice.needsImages === true ? { needsImages: true as const } : {}),
              ...(kept.choice.reviewedProviderKind === undefined
                ? {}
                : { reviewedProviderKind: kept.choice.reviewedProviderKind }),
            }
          : kept.choice;
    let next: CodePlannerWorkProposal;
    try {
      next = decodeCodePlannerWorkProposal({
        ...proposal,
        workerOptions: {
          ...(kept ?? {}),
          executionPolicy: nextPolicy,
          ...(nextProvider === undefined ? {} : { providerInstanceId: nextProvider }),
          ...(nextModel === undefined ? {} : { modelId: nextModel }),
          ...(nextChoice === undefined ? {} : { choice: nextChoice }),
          ...(validated.modelName !== undefined
            ? { modelName: validated.modelName }
            : modelChanged && nextModel !== undefined
              ? { modelName: String(nextModel) }
              : {}),
        },
      });
    } catch {
      return {
        status: "refused",
        reason: "incompatible-access",
        message: "The edited proposal options are invalid.",
      };
    }
    try {
      this.#appendProposal(next, command.expectedVersion, actor);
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
    return { status: "updated", proposal: this.#requireProposal(next.id) };
  }

  #holdProposal(
    projected: ReturnType<typeof readCodePlannerProposal>,
    expectedVersion: number,
    reason: string | undefined,
    actor: EventActor | undefined,
  ): CodePlannerProposalOutcome {
    if (projected === undefined) {
      return { status: "refused", reason: "proposal-not-found", message: "Proposal not found." };
    }
    const proposal = projected.proposal;
    if (proposal.status !== "pending") {
      return {
        status: "refused",
        reason: "proposal-not-pending",
        message: "This proposal was already decided.",
      };
    }
    if (projected.proposalVersion !== expectedVersion) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "The proposal changed; reload and retry.",
      };
    }
    if (
      proposal.creationAttempt?.status === "creating" ||
      this.#creating.has(String(proposal.id))
    ) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "This proposal is already creating its thread.",
      };
    }
    // Work on hold keeps the reason it was held for.
    if (proposal.held !== undefined) return { status: "updated", proposal };
    const held: CodePlannerWorkProposal = {
      ...proposal,
      held: {
        heldAt: decodeTimestamp(this.#clock()),
        ...(reason === undefined ? {} : { reason }),
      },
    };
    try {
      this.#appendProposal(held, expectedVersion, actor);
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
    return { status: "updated", proposal: this.#requireProposal(held.id) };
  }

  #resumeProposal(
    projected: ReturnType<typeof readCodePlannerProposal>,
    expectedVersion: number,
    actor: EventActor | undefined,
  ): CodePlannerProposalOutcome {
    if (projected === undefined) {
      return { status: "refused", reason: "proposal-not-found", message: "Proposal not found." };
    }
    const proposal = projected.proposal;
    if (proposal.status !== "pending") {
      return {
        status: "refused",
        reason: "proposal-not-pending",
        message: "This proposal was already decided.",
      };
    }
    if (projected.proposalVersion !== expectedVersion) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "The proposal changed; reload and retry.",
      };
    }
    if (proposal.held === undefined) {
      return { status: "updated", proposal };
    }
    const { held: _held, ...resumed } = proposal;
    try {
      this.#appendProposal(resumed, expectedVersion, actor);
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
    return { status: "updated", proposal: this.#requireProposal(resumed.id) };
  }

  #queueProposal(
    authenticatedWindowId: WindowId,
    projected: ReturnType<typeof readCodePlannerProposal>,
    expectedVersion: number,
    actor: EventActor | undefined,
    approvedFrom: WindowId,
  ): CodePlannerProposalOutcome {
    if (projected === undefined) {
      return { status: "refused", reason: "proposal-not-found", message: "Proposal not found." };
    }
    const proposal = projected.proposal;
    const key = String(proposal.id);
    if (proposal.creationAttempt?.status === "creating" || this.#creating.has(key)) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "This proposal is already creating its thread.",
      };
    }
    if (proposal.status !== "pending") {
      return {
        status: "refused",
        reason: "proposal-not-pending",
        message: "This proposal was already decided.",
      };
    }
    if (projected.proposalVersion !== expectedVersion) {
      return {
        status: "refused",
        reason: "proposal-changed",
        message: "The proposal changed; reload and retry.",
      };
    }
    if (proposal.held !== undefined) {
      return {
        status: "refused",
        reason: "proposal-held",
        message: "This proposal is held for review. Resume it before approving.",
      };
    }
    const options = proposal.workerOptions;
    const after = options?.after;
    if (after === undefined || after.length === 0) {
      return {
        status: "refused",
        reason: "prerequisite-blocked",
        message: "This proposal has no prerequisites; approve and start it directly.",
      };
    }
    const validated = this.#revalidateProposal(
      proposal,
      "dispatch",
      options?.providerInstanceId,
      options?.modelId,
      options?.executionPolicy ?? "approval-gated",
    );
    if (validated.status === "refused") return validated;
    const resolvedAfter: string[] = [];
    for (const rawId of after) {
      const sibling = this.#readProposalByIdSafe(rawId);
      if (sibling?.status === "declined") {
        return {
          status: "refused",
          reason: "prerequisite-blocked",
          message: "A prerequisite proposal was declined, so this assignment cannot be queued.",
        };
      }
      const depId = sibling?.status === "confirmed" ? String(sibling.createdThreadId) : rawId;
      const worker = this.#persistence.readThreadWithCheckout(depId as ThreadId);
      if (
        worker !== undefined &&
        worker.lifecycle === "archived" &&
        worker.completedAt === undefined
      ) {
        return {
          status: "refused",
          reason: "prerequisite-blocked",
          message: "A prerequisite worker was archived before settling.",
        };
      }
      resolvedAfter.push(depId);
    }
    if (this.#queueStagedProposal === undefined) {
      return {
        status: "refused",
        reason: "creation-not-started",
        message: "Queued staged starts are unavailable on this host.",
      };
    }
    const queueStagedProposal = this.#queueStagedProposal;
    const stagedStartId = this.#uuid();
    const next = decodeCodePlannerWorkProposal({
      ...proposal,
      status: "queued",
      resolvedAt: decodeTimestamp(this.#clock()),
      stagedStartId,
      waitingFor: resolvedAfter,
    });
    class StagedQueueRefused extends Error {
      constructor(readonly refusal: Extract<CodePlannerProposalOutcome, { status: "refused" }>) {
        super(refusal.message);
      }
    }
    this.#creating.add(key);
    try {
      // Commit proposal CAS and staged-start admission as one journal unit,
      // so a version conflict or queueing refusal never leaves an orphaned
      // staged worker dispatch in the journal, and no listener hears of the
      // first write before the second has succeeded.
      const committed = this.#persistence.journal.transaction(() => {
        this.#appendProposal(next, expectedVersion, actor);
        const queued = queueStagedProposal({
          proposal,
          windowId: authenticatedWindowId,
          after: resolvedAfter,
          stagedStartId,
          approvedFrom,
        });
        if (queued.status === "refused") {
          throw new StagedQueueRefused(queued);
        }
        return queued;
      });
      return {
        status: "queued",
        proposal: this.#requireProposal(next.id),
        stagedStartId: committed.stagedStartId,
        waitingFor: [...committed.waitingFor],
      };
    } catch (error) {
      if (error instanceof StagedQueueRefused) return error.refusal;
      if (error instanceof ConcurrencyConflict) {
        return {
          status: "refused",
          reason: "proposal-changed",
          message: "The proposal changed; reload and retry.",
        };
      }
      throw this.#unavailable();
    } finally {
      this.#creating.delete(key);
    }
  }

  #readProposalByIdSafe(id: string): CodePlannerWorkProposal | undefined {
    try {
      return readCodePlannerProposal(this.#persistence.connection, decodeCodePlannerProposalId(id))
        ?.proposal;
    } catch {
      return undefined;
    }
  }

  #withProposedModelOptionValues(
    proposal: CodePlannerWorkProposal,
    creation: CheckoutPlannerThreadCreation,
  ): CheckoutPlannerThreadCreation {
    const options = proposal.workerOptions;
    const proposedValues = options?.modelOptionValues;
    if (
      proposedValues === undefined ||
      options?.providerInstanceId === undefined ||
      options.modelId === undefined
    ) {
      return creation;
    }
    if (creation.kind === THREAD_COMMAND.checkout.createManaged) {
      if (
        creation.modelOptionValues !== undefined ||
        String(creation.providerInstanceId) !== String(options.providerInstanceId) ||
        String(creation.modelId) !== String(options.modelId)
      ) {
        return creation;
      }
      return { ...creation, modelOptionValues: proposedValues };
    }
    if (
      creation.thread.modelOptionValues !== undefined ||
      String(creation.thread.providerInstanceId) !== String(options.providerInstanceId) ||
      String(creation.thread.modelId) !== String(options.modelId)
    ) {
      return creation;
    }
    return {
      ...creation,
      thread: { ...creation.thread, modelOptionValues: proposedValues },
    };
  }

  /**
   * The model choice a confirmed coordinator proposal journals on its worker:
   * the host's own when the person approved the proposed model, else the
   * person's pick in the same role.
   */
  #choiceFor(
    proposal: CodePlannerWorkProposal,
    creation: CheckoutPlannerThreadCreation,
  ): Pick<CheckoutThreadServiceExecutionContext, "coordinatorChoice"> {
    const options = proposal.workerOptions;
    if (proposal.fromCoordinator !== true || options?.choice === undefined) return {};
    const created =
      creation.kind === THREAD_COMMAND.checkout.createManaged
        ? { providerInstanceId: creation.providerInstanceId, modelId: creation.modelId }
        : {
            providerInstanceId: creation.thread.providerInstanceId,
            modelId: creation.thread.modelId,
          };
    const same =
      String(created.providerInstanceId) === String(options.providerInstanceId) &&
      String(created.modelId) === String(options.modelId);
    return {
      coordinatorChoice: same ? options.choice : { role: options.choice.role, rank: "person" },
    };
  }

  /**
   * Settles an approval an earlier host left unfinished. With a thread on
   * record the worker was made. With none, nothing was, and the proposal goes
   * back to the person, on hold when the coordinator or the place ended since.
   * Both are read from the journal, so a restart changes neither answer.
   */
  #recoverCutOffApproval(
    proposal: CodePlannerWorkProposal,
    version: number,
    /** Told of a repair that could not be saved. A reader goes on without it. */
    unsaved: (error: unknown) => void = () => undefined,
  ): boolean {
    if (this.#recoverCreatedProposal(proposal, version, unsaved)) return true;
    const attempt = proposal.creationAttempt;
    if (
      proposal.fromCoordinator !== true ||
      proposal.status !== "pending" ||
      attempt?.status !== "creating" ||
      this.#persistence.readThreadWithCheckout(attempt.threadId) !== undefined
    ) {
      return false;
    }
    try {
      const message = "The host stopped before it made this worker. Nothing started.";
      this.#creationFailed(
        proposal,
        version,
        message,
        message,
        this.#approvalHoldReason?.(proposal),
      );
      return true;
    } catch (error) {
      unsaved(error);
      return false;
    }
  }

  /** A stored task is recovery evidence, never permission to send a first turn. */
  #recoverCreatedProposal(
    proposal: CodePlannerWorkProposal,
    version: number,
    unsaved: (error: unknown) => void = () => undefined,
  ): boolean {
    if (proposal.status !== "pending" || proposal.creationAttempt?.status !== "creating")
      return false;
    const thread = this.#persistence.readThreadWithCheckout(proposal.creationAttempt.threadId);
    if (thread === undefined || String(thread.projectId) !== String(proposal.projectId))
      return false;
    try {
      const confirmed: CodePlannerWorkProposal = {
        ...proposal,
        status: "confirmed",
        resolvedAt: decodeTimestamp(this.#clock()),
        createdThreadId: thread.id,
      };
      this.#persistence.journal.transaction(() => {
        this.#appendProposal(confirmed, version, {
          kind: "system",
          actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
        });
        // Whoever was to send the first message is gone. The person sends it.
        this.#approvedWorkerMade?.(confirmed, thread.id, false);
      });
      return true;
    } catch (error) {
      unsaved(error);
      return false;
    }
  }

  /**
   * The mark a thread confirmed from a proposal starts with. The planner agent
   * wrote the proposal's intent, which becomes the new thread's opening
   * prompt, after reading whatever marked its thread, so the text can carry
   * it. Read when the thread is made, like a fork's: a planner a person
   * cleared passes on nothing.
   */
  #inheritedMarkFor(proposal: CodePlannerWorkProposal): CheckoutThreadServiceExecutionContext {
    const plannerThreadId = String(proposal.plannerThreadId);
    // A coordinator's proposal creates its worker: the host records the
    // lineage and the review flow the start named, and the mark carries the
    // coordinator-start label.
    const flow = proposal.workerOptions?.flow;
    const lineage =
      proposal.fromCoordinator === true
        ? {
            coordinatorThreadId: proposal.plannerThreadId,
            ...(flow === undefined ? {} : { coordinatorFlow: flow }),
          }
        : {};
    if (!this.#isMarkedWithOutsideContent(plannerThreadId)) return lineage;
    const label = proposal.fromCoordinator === true ? "coordinator-start" : "planner-proposal";
    return {
      ...lineage,
      inheritedMark: {
        sourceLabel: label,
        contentReference: `${label}-${plannerThreadId}-${String(proposal.id)}`,
      },
    };
  }

  #designation(projectId: ProjectId): CodePlannerDesignation {
    return (
      readCodePlannerDesignation(this.#persistence.connection, projectId) ?? {
        kind: "none",
        projectId,
        updatedAt: decodeTimestamp(this.#clock()),
      }
    );
  }

  #requireDesignation(projectId: ProjectId): CodePlannerDesignation {
    const designation = readCodePlannerDesignation(this.#persistence.connection, projectId);
    if (designation === undefined) throw this.#unavailable();
    return designation;
  }

  #requireProposal(proposalId: CodePlannerWorkProposal["id"]): CodePlannerWorkProposal {
    const projected = readCodePlannerProposal(this.#persistence.connection, proposalId);
    if (projected === undefined) throw this.#unavailable();
    return projected.proposal;
  }

  #projectFacts(projectId: ProjectId): CodePlannerProjectFacts | undefined {
    const project = this.#persistence.readProject(projectId);
    return project === undefined
      ? undefined
      : { id: project.id, type: project.type, lifecycle: project.lifecycle };
  }

  #threadFacts(threadId: ThreadId): CheckoutPlannerThreadFacts | undefined {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    return thread === undefined
      ? undefined
      : { id: thread.id, projectId: thread.projectId, lifecycle: thread.lifecycle };
  }

  #appendDesignation(
    projectId: ProjectId,
    expectedVersion: number,
    designation: CodePlannerDesignation,
    actor?: EventActor,
  ): "appended" | "conflict" {
    try {
      this.#persistence.journal.append({
        aggregate: { aggregateType: CODE_PLANNER_AGGREGATE_TYPE, aggregateId: projectId },
        expectedVersion,
        events: [
          this.#event(
            DESIGNATION_EVENT,
            { kind: "planner-designation-updated", designation },
            actor,
          ),
        ],
      });
      return "appended";
    } catch (error) {
      if (error instanceof ConcurrencyConflict) return "conflict";
      throw this.#unavailable();
    }
  }

  /**
   * A queued proposal whose worker exists was started by the host. This is
   * the repair for a host that stopped between creating the worker and
   * recording it.
   */
  #recoverStartedQueuedProposal(proposal: CodePlannerWorkProposal, version: number): boolean {
    if (proposal.status !== "queued") return false;
    // The worker's id is the proposal's own, or the queued start's when an
    // earlier try had used that one.
    for (const id of [proposal.id, proposal.stagedStartId]) {
      const thread = this.#persistence.readThreadWithCheckout(String(id) as ThreadId);
      if (
        thread !== undefined &&
        String(thread.projectId) === String(proposal.projectId) &&
        String(thread.coordinatorThreadId) === String(proposal.plannerThreadId)
      )
        return this.#confirmQueuedProposal(proposal, version, thread.id);
    }
    return false;
  }

  #confirmQueuedProposal(
    proposal: CodePlannerWorkProposal,
    version: number,
    threadId: ThreadId,
  ): boolean {
    if (proposal.status !== "queued") return false;
    const { stagedStartId: _stagedStartId, waitingFor: _waitingFor, ...rest } = proposal;
    try {
      this.#appendProposal(
        {
          ...rest,
          status: "confirmed",
          resolvedAt: decodeTimestamp(this.#clock()),
          createdThreadId: threadId,
        },
        version,
        { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) },
      );
      return true;
    } catch {
      return false;
    }
  }

  #appendProposal(
    proposal: CodePlannerWorkProposal,
    expectedVersion: number,
    actor?: EventActor,
  ): void {
    this.#persistence.journal.append({
      aggregate: { aggregateType: CODE_PLANNER_PROPOSAL_AGGREGATE_TYPE, aggregateId: proposal.id },
      expectedVersion,
      events: [this.#event(PROPOSAL_EVENT, { kind: "planner-proposal-updated", proposal }, actor)],
    });
  }

  /**
   * A proposal is authored by the planner thread's agent, and the journal
   * should say so; only a resolution is the user's act.
   */
  #agentActor(threadId: ThreadId): EventActor {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) throw this.#unavailable();
    return {
      kind: "agent",
      actorId: decodeActorId(this.#uuid()),
      providerInstanceId: decodeEventActorProviderInstanceId(String(thread.providerInstanceId)),
      threadId: decodeEventActorThreadId(String(threadId)),
    };
  }

  #event(eventName: string, payload: unknown, actor?: EventActor) {
    return {
      eventId: decodeEventId(this.#uuid()),
      eventName,
      eventVersion: 1,
      correlationId: decodeCorrelationId(this.#uuid()),
      actor: actor ?? {
        kind: "local-user" as const,
        actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
      },
      occurredAt: decodeTimestamp(this.#clock()),
      payload,
    };
  }

  /**
   * Whether the host's person decides a coordinator's own proposal from a
   * window that does not show where the work goes. The window must show the
   * coordinator's home Project. The route lets in only a local window or a
   * device paired at Full, as for a change to the scope. Declining starts
   * nothing, so it needs no place in the scope and works after Stop too.
   */
  #decidesThroughScope(
    windowId: WindowId,
    proposal: CodePlannerWorkProposal,
    actor: EventActor | undefined,
    kind: ReturnType<typeof decodeCodePlannerProposalCommand>["kind"],
  ): boolean {
    if (
      proposal.fromCoordinator !== true ||
      isRoutineHostScope(windowId) ||
      actor?.kind === "agent" ||
      actor?.kind === "system" ||
      this.#canAccessProject(windowId, proposal.projectId)
    ) {
      return false;
    }
    const coordinator = this.#persistence.readThreadWithCheckout(proposal.plannerThreadId);
    return (
      coordinator !== undefined &&
      this.#canAccessProject(windowId, coordinator.projectId) &&
      (kind === "decline-planner-work-proposal" || this.#proposalInScope?.(proposal) === true)
    );
  }

  #assertWindowAccess(authenticatedWindowId: WindowId, projectId: ProjectId): void {
    if (!this.#canAccessProject(authenticatedWindowId, projectId)) {
      throw new CodePlannerServiceError(
        decodeCheckoutThreadFailure({
          category: "unauthorized",
          message: "This window cannot manage board surveys for that Project.",
        }),
      );
    }
  }

  #decodeProjectId(input: unknown): ProjectId {
    try {
      return decodeProjectId(input);
    } catch {
      throw new CodePlannerServiceError(
        decodeCheckoutThreadFailure({ category: "invalid", message: "Project ID is invalid." }),
      );
    }
  }

  #unavailable(): CodePlannerServiceError {
    return new CodePlannerServiceError(
      decodeCheckoutThreadFailure({
        category: "unavailable",
        message: "Board survey and proposal storage is unavailable.",
      }),
    );
  }
}

function designationChanged(): CodePlannerCommandOutcome {
  return {
    status: "refused",
    reason: "designation-changed",
    message: "The thread that surveys the board was changed. Reload and try again.",
  };
}

function creationProjectId(creation: ApprovedPlannerWorkCreation): ProjectId {
  return creationFields(creation).projectId;
}

function creationLevel(creation: ApprovedPlannerWorkCreation) {
  return creationFields(creation).executionPolicy;
}

function creationProvider(creation: ApprovedPlannerWorkCreation): ProviderInstanceId {
  return creationFields(creation).providerInstanceId;
}

function creationModel(creation: ApprovedPlannerWorkCreation): ProviderModelId {
  return creationFields(creation).modelId;
}

function createdThreadId(creation: ApprovedPlannerWorkCreation): ThreadId {
  return creation.kind === THREAD_COMMAND.checkout.create ? creation.thread.id : creation.threadId;
}

function creationFields(creation: ApprovedPlannerWorkCreation) {
  return creation.kind === THREAD_COMMAND.checkout.create ? creation.thread : creation;
}
