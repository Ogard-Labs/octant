import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { pendingQuestionDeferrals } from "../pendingQuestionDeferrals";
import { WorkRequestEventStore } from "../folder/workRequestEventStore";
import { WorkRequestProjection } from "../folder/workRequestProjection";
import { WorkRequestRuntime } from "../folder/workRequestRuntime";
import { WorkRequestService, type WorkRequestLevelChangePort } from "../folder/workRequestService";
import type { RunningFolderTurnAccess } from "../folder/folderTurnService";
import type { EventActor, FolderThreadAccess } from "@octant/contracts";
import { workApprovalPostureOf } from "@octant/domain";
import type { ShieldReviewPort } from "../shield/octantShield";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { FoundationsWiring } from "./foundations";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { WorkspaceWiring } from "./workspace";
import { createTurnsAnsweredElsewhere } from "../automation/turnsAnsweredElsewhere";

/**
 * Journals a decline reason as the answerer's message on the asking turn.
 * Code names its turn; Work's is the thread's latest turn.
 */
export type DeclineReasonRecorder = (input: {
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
  readonly turnKey?: string;
  readonly messageId?: string;
  readonly body: string;
  readonly actor?: EventActor;
}) => void;

export type WorkRequestStateDependencies = Pick<ServerStart, "persistence"> &
  Pick<FoundationsWiring, "folderThreadProjection"> &
  Pick<AuthorityWiring, "codeActiveTurns"> &
  Pick<WorkspaceWiring, "planService">;

/**
 * Pending Work requests and the runtime that answers them. Provider drivers in
 * every mode report requests here, so the pair is built before any driver is.
 *
 * It also holds the access each running folder turn holds. The folder turn service
 * records it and the native harness checks edits against it, and the harness
 * is built before Work, so the record lives here and the harness only reads.
 */
export function wireWorkRequestState(deps: WorkRequestStateDependencies) {
  const { persistence, folderThreadProjection, codeActiveTurns, planService } = deps;
  const runningFolderTurns: RunningFolderTurnAccess = new Map();
  // A running turn is named by its own id, so a mark lasts only for it.
  const turnsAnsweredElsewhere = createTurnsAnsweredElsewhere((threadId) => {
    const work = runningFolderTurns.get(threadId);
    if (work !== undefined) return work.requestId;
    const code = codeActiveTurns.get(threadId);
    return code === undefined ? undefined : String(code.operationId);
  });

  const workRequestProjection = new WorkRequestProjection();
  const workRequestEventStore = new WorkRequestEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
  });
  // Work's thread and turn services are built after this service; an
  // approved level change reaches them once they exist, and is refused before.
  const workLevelChangeHolder: { port?: WorkRequestLevelChangePort } = {};
  // A decline reason the runtime took is journaled as the answerer's message
  // on the asking turn by Work, which is built after this service and after
  // the Code runtime; before then the agent still gets it.
  const declineReasonHolder: { record?: DeclineReasonRecorder } = {};
  const workRequestService = new WorkRequestService({
    projects: {
      projectType: (projectId) => persistence.readProject(projectId)?.type ?? "unknown",
      isActiveFolderProject: (projectId) => {
        const project = persistence.readProject(projectId);
        return project?.type === THREAD_ROUTE.folder && project.lifecycle === "active";
      },
      workCanonicalRoot: (projectId) => {
        const project = persistence.readProject(projectId);
        if (project === undefined || project.type !== THREAD_ROUTE.folder) return undefined;
        const root = project.binding.canonicalRoot;
        return root.length > 0 ? root : undefined;
      },
      threadProjectId: (threadId) => folderThreadProjection.read(threadId)?.projectId,
      threadProviderInstanceId: (threadId) =>
        folderThreadProjection.read(threadId)?.providerInstanceId,
      threadApprovalPosture: (threadId) => {
        const thread = folderThreadProjection.read(threadId);
        return thread === undefined ? undefined : workApprovalPostureOf(thread);
      },
    },
    projection: workRequestProjection,
    eventStore: workRequestEventStore,
    // The runtime wraps this service and answers through it, so the service
    // reaches the runtime only when a request is answered, never while it is
    // being built.
    providerSessions: {
      answerApproval: (input) => workRequestRuntime.answerApproval(input),
      answerUserInput: (input) => workRequestRuntime.answerUserInput(input),
      changeLevelInPlace: (input) => workRequestRuntime.changeLevelInPlace(input),
      cancel: (input) => workRequestRuntime.cancel(input),
    },
    levelChanges: {
      change: (input) =>
        workLevelChangeHolder.port?.change(input) ?? {
          status: "refused",
          message: "The thread is not ready for an access change.",
        },
      endTurn: (threadId) => workLevelChangeHolder.port?.endTurn(threadId),
      enteredPlanInPlace: (threadId) => workLevelChangeHolder.port?.enteredPlanInPlace?.(threadId),
      verifyPlanApproval: (requestId) => workRequestRuntime.verifyPlanApproval(requestId),
      approvePlan: (requestId) => workRequestRuntime.approvePlan(requestId),
    },
    declineReasons: {
      record: (input) =>
        declineReasonHolder.record?.({
          mode: THREAD_ROUTE.folder,
          threadId: String(input.threadId),
          body: input.body,
          actor: input.actor,
        }),
    },
    answeredElsewhere: turnsAnsweredElsewhere.mark,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // Octant Shield is built with the harness, after this runtime; a Work
  // thread's approval prompts go through it once it exists.
  const workShieldHolder: { port?: ShieldReviewPort } = {};
  const workRequestRuntime = new WorkRequestRuntime({
    requests: workRequestService,
    uuid: randomUUID,
    shield: () => workShieldHolder.port,
    readThread: (threadId) => folderThreadProjection.read(threadId),
    readPermissionPersistence: () => persistence.readProviderDefaults().permissionPersistence,
    planService,
  });
  workRequestService.hydrate();
  workRequestService.interruptOnRestart();
  workRequestService.reconcileUnavailableRequests();
  const runningFolderTurnAccess = (threadId: string): FolderThreadAccess | undefined =>
    runningFolderTurns.get(threadId)?.access;
  /** The sandbox choice a running folder turn started with; undefined when none runs. */
  const runningFolderTurnSandbox = (threadId: string): boolean | undefined => {
    const running = runningFolderTurns.get(threadId);
    return running === undefined ? undefined : running.fullAccessSandbox === true;
  };
  return {
    // Decisions and quiet routine settlement must see the same live resolutions.
    decisionAttention: pendingQuestionDeferrals(persistence.journal, persistence.connection),
    runningFolderTurnAccess,
    runningFolderTurnSandbox,
    runningFolderTurns,
    turnsAnsweredElsewhere,
    workRequestRuntime,
    workLevelChangeHolder,
    declineReasonHolder,
    workRequestService,
    workShieldHolder,
  };
}

export type WorkRequestStateWiring = ReturnType<typeof wireWorkRequestState>;
