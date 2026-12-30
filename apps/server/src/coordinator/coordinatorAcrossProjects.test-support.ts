import {
  decodeThreadWithCheckout,
  decodeWindowId,
  type CheckoutSettings,
  type CheckoutPlannerThreadCreation,
  type CheckoutThreadCommand,
  type CoordinatorChange,
  type Project,
  type ThreadId,
  type ThreadWithCheckout,
  type WindowId,
} from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CheckoutThreadService,
  CheckoutThreadServiceError,
} from "../checkout/checkoutThreadService";
import { CodePlannerService } from "../checkout/codePlannerService";
import {
  readCodePlannerProposals,
  readThreadWithCheckout,
} from "../persistence/checkoutThreadProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import type { PersistenceService } from "../persistence/persistenceService";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import { CoordinatorService, type CoordinatorServicePorts } from "./coordinatorService";
import { createCoordinatorStagedStartJournal } from "./coordinatorStagedJournal";
import { createPlannerThreadCreation } from "../wiring/plannerThreadCreation";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { CoordinatorTurn } from "./workerOutcome";

/** A coordinator whose home is one Project and whose scope may name two others. */
export const HOME = "40000000-0000-4000-8000-000000000001";
export const AWAY = "40000000-0000-4000-8000-000000000002";
export const ELSEWHERE = "40000000-0000-4000-8000-000000000003";
export const COORDINATOR = "20000000-0000-4000-8000-000000000001";
export const HOME_WORKER = "20000000-0000-4000-8000-000000000002";
export const AWAY_WORKER = "20000000-0000-4000-8000-000000000003";
export const PROVIDER = "60000000-0000-4000-8000-000000000001";
export const NOW = "2026-12-30T12:00:00.000Z";
export const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");

export const scopeEntry = (projectId: string, entry = projectId) => ({
  projectId,
  entryId: entry.replace(/^4/, "9"),
  addedAt: NOW,
});
export const AWAY_SCOPE = { projects: [scopeEntry(AWAY)] };
export const AWAY_REMOVED = {
  projects: [],
  removed: [{ projectId: AWAY, entryId: scopeEntry(AWAY).entryId, removedAt: NOW }],
};

export function checkoutThread(
  id: string,
  overrides: Record<string, unknown> = {},
): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: HOME,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Thread",
    lifecycle: "active",
    providerInstanceId: PROVIDER,
    modelId: "model-a",
    executionPolicy: "auto-accept-edits",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: `feature/${id.slice(-4)}`,
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: NOW,
    },
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

export function codeProject(id: string, overrides: Record<string, unknown> = {}): Project {
  const revision = {
    revisionId: `7${id.slice(1)}`,
    canonicalRoot: `/repos/${id.slice(-1)}`,
  };
  return {
    id,
    name: `Project ${id.slice(-1)}`,
    type: "code",
    lifecycle: "active",
    binding: revision,
    bindingHistory: [revision],
    ...overrides,
  } as unknown as Project;
}

export interface AcrossProjectsHarness {
  readonly service: CoordinatorService;
  readonly ports: CoordinatorServicePorts;
  readonly threads: Map<string, ThreadWithCheckout>;
  readonly projects: Map<string, Project>;
  readonly states: Map<string, "working" | "waiting-for-person" | "idle">;
  readonly turns: Map<string, CoordinatorTurn>;
  /** `projectId provider:model` pairs a Project's provider rule refuses. */
  readonly refusedModels: Set<string>;
  readonly executed: Array<{
    readonly windowId: WindowId;
    readonly command: CheckoutThreadCommand;
    readonly context: Record<string, unknown>;
  }>;
  readonly hostTurns: Array<{ readonly threadId: string; readonly prompt: string }>;
  /** Runs while a worker's worktree is made, before its thread is recorded. */
  whileCreating: (() => unknown) | undefined;
  settings: CheckoutSettings | undefined;
  clock: number;
  readonly close: () => void;
}

export function acrossProjects(
  /** `null` is a coordinator with no scope. */
  scope: unknown = AWAY_SCOPE,
  extra: Partial<CoordinatorServicePorts> = {},
): AcrossProjectsHarness {
  const directory = mkdtempSync(join(tmpdir(), "octant-across-projects-"));
  const connection = openSqlite(join(directory, "octant.sqlite"));
  const migration = MIGRATIONS.find((entry) => entry.name === "create_coordinator_count_store");
  if (migration === undefined) throw new Error("The coordinator count migration is missing.");
  connection.exec(migration.sql);
  const threads = new Map<string, ThreadWithCheckout>([
    [
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        ...(scope === null ? {} : { coordinatorScope: scope }),
      }),
    ],
    [HOME_WORKER, checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR })],
    [
      AWAY_WORKER,
      checkoutThread(AWAY_WORKER, { coordinatorThreadId: COORDINATOR, projectId: AWAY }),
    ],
  ]);
  const projects = new Map([HOME, AWAY, ELSEWHERE].map((id) => [id, codeProject(id)] as const));
  const states: AcrossProjectsHarness["states"] = new Map();
  const turns = new Map<string, CoordinatorTurn>();
  const refusedModels = new Set<string>();
  const executed: AcrossProjectsHarness["executed"] = [];
  const hostTurns: AcrossProjectsHarness["hostTurns"] = [];
  const self: Pick<AcrossProjectsHarness, "whileCreating" | "settings" | "clock"> = {
    whileCreating: undefined,
    settings: undefined,
    clock: Date.parse(NOW),
  };
  let ids = 0;
  const ports: CoordinatorServicePorts = {
    readThread: (id) => threads.get(id),
    readThreads: () => [...threads.values()],
    readProject: (id) => projects.get(String(id)),
    isModelAllowed: (project, model) =>
      !refusedModels.has(
        `${String(project.id)} ${String(model.providerInstanceId)}:${String(model.modelId)}`,
      ),
    readSettings: () => self.settings,
    isDesignatedPlanner: () => false,
    isMarked: () => false,
    isStrict: () => false,
    threadActivity: (id) => ({ state: states.get(id) ?? "idle", latestTurn: turns.get(id) }),
    providerKnown: () => true,
    executeCode: async (callerWindow, command, context) => {
      executed.push({ windowId: callerWindow, command, context });
      if (command.kind === "prepare-code-project-checkout") {
        const project = projects.get(String(command.projectId)) as unknown as {
          readonly bindingHistory: ReadonlyArray<{ readonly revisionId: string }>;
        };
        return {
          kind: "checkout-prepared",
          bindingRevisionId: project.bindingHistory[0]?.revisionId,
          checkout: {
            head: {
              kind: "branch",
              name: `trunk-${String(command.projectId).slice(-1)}`,
              oid: "a".repeat(40),
            },
          },
        } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.createManaged) {
        await self.whileCreating?.();
        const refusal = context.creationRefusal?.();
        if (refusal !== undefined) throw new Error(refusal);
        threads.set(
          String(command.threadId),
          checkoutThread(String(command.threadId), {
            projectId: command.projectId,
            coordinatorThreadId: context.coordinatorThreadId,
            ...(context.coordinatorChoice === undefined
              ? {}
              : { coordinatorChoice: context.coordinatorChoice }),
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            executionPolicy: command.executionPolicy,
            deliveryTarget: command.deliveryTarget,
          }),
        );
        return { kind: "managed-thread-created" } as never;
      }
      return { kind: "worktree-branch-names-listed", names: [] } as never;
    },
    startHostTurn: async (threadId, prompt) => {
      hostTurns.push({ threadId: String(threadId), prompt });
      return { status: "started", operationId: `turn-${String(hostTurns.length)}` };
    },
    propose: () => ({ status: "refused", message: "No planner in this test." }),
    counts: createCoordinatorCountStore(connection),
    uuid: () => `50000000-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
    now: () => self.clock,
    ...extra,
  };
  return Object.assign(self, {
    service: new CoordinatorService(ports),
    ports,
    threads,
    projects,
    states,
    turns,
    refusedModels,
    executed,
    hostTurns,
    close: () => {
      connection.close();
      rmSync(directory, { force: true, recursive: true });
    },
  });
}

/**
 * The same coordinator with the proposals a person approves and the queue of
 * approved starts, over one real journal. `restart` builds both services
 * again from that journal, as a host does when it starts.
 */
export function acrossProjectsWithPlanner(
  scope: unknown = AWAY_SCOPE,
  extra: Partial<CoordinatorServicePorts> = {},
  /** Given, an approval creates its worker through the host's own wrapper and thread service. */
  managedThreadCreation?: unknown,
  /** The checkout a worker without a worktree of its own starts in, as the host reads it. */
  existingCheckout?: {
    readonly observe: () => Promise<unknown>;
    readonly checkout: unknown;
  },
) {
  const directory = mkdtempSync(join(tmpdir(), "octant-across-planner-"));
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => NOW,
  });
  const staged = () =>
    createCoordinatorStagedStartJournal({ journal, connection, clock: () => NOW });
  let service: CoordinatorService;
  let planner: CodePlannerService;
  const base = acrossProjects(scope, {
    hostDispatchWindowId: ROUTINE_HOST_SCOPE_ID,
    stagedStarts: staged(),
    readProposals: (projectId) => readCodePlannerProposals(connection, projectId),
    readAssignmentProposal: (id) => planner.assignmentProposal(id),
    holdProposal: (id, reason, actor) => planner.holdForReview(id, reason, actor),
    inUnit: (body) => journal.transaction(body),
    recoverApproval: (id) => planner.recoverApproval(id),
    proposalStarted: (id, workerId) => planner.markQueuedProposalStarted(id, workerId as ThreadId),
    propose: (coordinatorId, draft, options, assignmentId, destinationId) => {
      const outcome = planner.proposeForCoordinator(
        coordinatorId,
        draft,
        options,
        assignmentId,
        destinationId,
      );
      return outcome.status === "proposed"
        ? { status: "proposed", proposalId: String(outcome.proposal.id) }
        : outcome;
    },
    ...extra,
  });
  /** Projects the person's window shows. */
  const shown = new Set([HOME, AWAY, ELSEWHERE]);
  const canAccessProject = (window: WindowId, projectId: string) =>
    window === ROUTINE_HOST_SCOPE_ID || shown.has(String(projectId));
  const creationProject = (creation: CheckoutPlannerThreadCreation) =>
    creation.kind === THREAD_COMMAND.checkout.createManaged
      ? creation.projectId
      : creation.thread.projectId;
  const build = () => {
    service = new CoordinatorService({ ...base.ports, stagedStarts: staged() });
    planner = new CodePlannerService({
      persistence: {
        connection,
        journal,
        readProject: (id: string) => base.projects.get(String(id)),
        readThreadWithCheckout: (id: string) => base.threads.get(String(id)),
        readThreadsWithCheckout: () => [...base.threads.values()],
      } as unknown as PersistenceService,
      uuid: randomUUID,
      clock: () => NOW,
      canAccessProject,
      isMarkedWithOutsideContent: () => false,
      proposalInScope: (proposal) => service.proposalInScope(proposal),
      hostWindowId: ROUTINE_HOST_SCOPE_ID,
      approvedWorkerMade: (proposal, workerId, sending) =>
        service.approvedWorkerMade(proposal, workerId, sending),
      startApprovedWorker: (proposal, workerId) => service.startApprovedWorker(proposal, workerId),
      createThread: async (callerWindow, creation, signal, context) => {
        if (managedThreadCreation !== undefined) {
          return createPlannerThreadCreation(() => threadService)(
            callerWindow,
            creation,
            signal,
            context,
          );
        }
        try {
          if (!canAccessProject(callerWindow, creationProject(creation))) {
            throw new Error("Managed thread creation is unauthorized.");
          }
          await base.ports.executeCode(
            callerWindow,
            creation as CheckoutThreadCommand,
            context as never,
          );
        } catch (error) {
          throw new CheckoutThreadServiceError({
            category: "unauthorized",
            message: error instanceof Error ? error.message : "refused",
          });
        }
        const id =
          creation.kind === THREAD_COMMAND.checkout.createManaged
            ? creation.threadId
            : creation.thread.id;
        return { kind: "managed-thread-created", thread: base.threads.get(String(id)) } as never;
      },
      approvedCreation: (input) => service.approvedCreation(input),
      prerequisiteInReach: (coordinatorId, workerId) =>
        service.prerequisiteInReach(coordinatorId, workerId),
      validateProposalForHost: (input) => service.validateProposalForHost(input),
      queueStagedProposal: (input) => service.queueApprovedProposalStart(input),
      cancelQueuedProposalStart: (proposal) => service.cancelQueuedProposalStart(proposal),
      rechooseAsBuilder: (...input) => service.rechooseAsBuilder(...input),
    });
  };
  build();
  // The person's own commands go through the real thread service, which saves
  // the coordinator's record in the same journal as the queue and proposals.
  const LOCAL = { kind: "local-user" as const, actorId: randomUUID() as never };
  journal.append({
    aggregate: { aggregateType: "thread.checkout", aggregateId: COORDINATOR },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: "thread.created@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: LOCAL,
        occurredAt: NOW,
        payload: { kind: "thread-created", thread: base.threads.get(COORDINATOR) },
      },
    ],
  } as never);
  journal.subscribeCommitted((append) => service.onCommittedEvents(append.events));
  const reload = () => {
    const saved = readThreadWithCheckout(connection, COORDINATOR as ThreadId);
    if (saved === undefined) throw new Error("The coordinator is not on record.");
    base.threads.set(COORDINATOR, saved);
    return saved;
  };
  const threadService = new CheckoutThreadService({
    persistence: {
      connection,
      journal,
      readProject: (id: string) => base.projects.get(String(id)),
      readThreadWithCheckout: (id: string) => base.threads.get(String(id)),
      readThreadsWithCheckout: () => [...base.threads.values()],
      readCheckoutSettings: () => undefined,
      readRoutesForThreadId: () => [],
      readCodeCheckout: () => existingCheckout?.checkout,
      readCodeCheckoutAggregateVersion: () => 0,
    },
    ...(existingCheckout === undefined ? {} : { checkouts: existingCheckout }),
    access: { canBrowseProject: () => true, canAccessProject },
    ...(managedThreadCreation === undefined
      ? {}
      : { managedThreadCreation, workingDirectories: {} }),
    coordinatorChangePlan: (
      _window: WindowId,
      coordinator: ThreadWithCheckout,
      change: CoordinatorChange,
    ) =>
      service.planChange({
        coordinator,
        change,
        canRead: (id) => base.projects.get(String(id))?.lifecycle === "active",
      }),
    uuid: randomUUID,
    clock: () => NOW,
  } as unknown as ConstructorParameters<typeof CheckoutThreadService>[0]);
  /** One of the person's commands on the coordinator, at the version it has now. */
  const person = async (command: Record<string, unknown>) => {
    const expectedVersion = base.threads.get(COORDINATOR)?.version;
    try {
      return await threadService.execute(
        windowId,
        { threadId: COORDINATOR, expectedVersion, ...command } as never,
        undefined,
        { actor: LOCAL } as never,
      );
    } finally {
      reload();
    }
  };
  const preview = async (change: Record<string, unknown>) => {
    const answer = await person({
      kind: THREAD_COMMAND.checkout.previewCoordinatorChange,
      change,
    });
    if (answer.kind !== "coordinator-change-previewed") throw new Error("No preview.");
    return answer;
  };
  return {
    base,
    /** Every start this coordinator ever queued, as the journal has it now. */
    queued: () => staged().historyFor?.(COORDINATOR) ?? [],
    person,
    preview,
    reload,
    /** Previews and saves the places, as the person does. */
    saveScope: async (projectIds: ReadonlyArray<string>, folders: ReadonlyArray<unknown> = []) => {
      const places = { projectIds, folders };
      const { digest } = await preview({ kind: "scope", places });
      return person({
        kind: THREAD_COMMAND.checkout.setCoordinatorScope,
        places,
        previewDigest: digest,
      });
    },
    connection,
    journal,
    shown,
    coordinator: () => service,
    planner: () => planner,
    restart: build,
    close: () => {
      base.close();
      connection.close();
      rmSync(directory, { force: true, recursive: true });
    },
  };
}
