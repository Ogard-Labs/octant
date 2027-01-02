import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { AgentMessageBodyStore } from "../agentMessage/agentMessageBodyStore";
import { AgentMessageProjection } from "../agentMessage/agentMessageProjection";
import { AgentMessageService } from "../agentMessage/agentMessageService";
import { scopeOriginUnder } from "../turnScope";
import { createCoordinatorScopeOrigins, type ScopedWork } from "./coordinatorScopeOrigins";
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
  readCheckoutCoordinatorThreads,
  readCodePlannerProposals,
  readCoordinatorEndedSinceApproval,
  readThreadWithCheckout,
  readUnsettledApprovalIds,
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
  readonly hostTurns: Array<{
    readonly threadId: string;
    readonly prompt: string;
    readonly scopeOrigin: CoordinatorScopeOrigin | undefined;
  }>;
  /** The origin each turn is recorded with, by its id; host turns are added as they start. */
  readonly turnOrigins: Map<string, CoordinatorScopeOrigin | undefined>;
  /** When a turn began and who started it, by its id; a turn not named here is unknown. */
  readonly turnStarts: Map<string, { readonly at: string; readonly byPerson: boolean }>;
  /** The standing of each window that is not the person's own: a device's, or none. */
  readonly windowOrigins: Map<string, CoordinatorScopeOrigin | undefined>;
  /** Devices that are not paired at Full any more. */
  readonly loweredDevices: Set<string>;
  /** Runs while a worker's worktree is made, before its thread is recorded. */
  whileCreating: (() => unknown) | undefined;
  /** Runs once the host's own creation recorded a thread, before anyone hears of it. */
  afterRecording: (() => unknown) | undefined;
  settings: CheckoutSettings | undefined;
  clock: number;
  readonly close: () => void;
}

let endedTurns = 0;
/** A worker finished a turn: `origin` is where that turn came from, a person's local window unless named. */
export function endTurn(
  h: AcrossProjectsHarness,
  threadId: string,
  origin: { readonly from: CoordinatorScopeOrigin | undefined } = { from: {} },
): string {
  const id = `ended-${String((endedTurns += 1))}`;
  h.turnOrigins.set(id, origin.from);
  h.turns.set(threadId, { id, failed: false });
  h.states.set(threadId, "idle");
  return id;
}

type ScopedAct = Parameters<
  NonNullable<ConstructorParameters<typeof CheckoutThreadService>[0]["recordScopedAct"]>
>[0];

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
  const turnOrigins: AcrossProjectsHarness["turnOrigins"] = new Map();
  const windowOrigins: AcrossProjectsHarness["windowOrigins"] = new Map();
  const turnStarts: AcrossProjectsHarness["turnStarts"] = new Map();
  const loweredDevices = new Set<string>();
  const recorded = new Map<string, { readonly origin: CoordinatorScopeOrigin | undefined }>();
  const keyOf = (threadId: string, work: ScopedWork) => `${threadId} ${work.subject} ${work.id}`;
  const self: Pick<
    AcrossProjectsHarness,
    "whileCreating" | "afterRecording" | "settings" | "clock"
  > = {
    whileCreating: undefined,
    afterRecording: undefined,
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
    startHostTurn: async (threadId, prompt, _sender, scopeOrigin) => {
      hostTurns.push({ threadId: String(threadId), prompt, scopeOrigin });
      const operationId = `turn-${String(hostTurns.length)}`;
      turnOrigins.set(operationId, scopeOrigin);
      return { status: "started", operationId };
    },
    scopeOriginOfTurn: (operationId) => turnOrigins.get(operationId),
    turnBegan: (operationId) => turnStarts.get(operationId),
    scopeOriginOfWindow: (id) => {
      // The host's own scope says nothing about who acts.
      if (id === ROUTINE_HOST_SCOPE_ID) return undefined;
      return windowOrigins.has(String(id)) ? windowOrigins.get(String(id)) : {};
    },
    scopeOriginStands: (origin) => !loweredDevices.has(String(origin.deviceId)),
    scopeOrigins: {
      recorded: (threadId, work) => recorded.get(keyOf(threadId, work)),
      read: (threadId, work) => recorded.get(keyOf(threadId, work))?.origin,
      record: (threadId, work, origin) => void recorded.set(keyOf(threadId, work), { origin }),
      lower: () => undefined,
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
    turnOrigins,
    turnStarts,
    windowOrigins,
    loweredDevices,
    close: () => {
      connection.close();
      rmSync(directory, { force: true, recursive: true });
    },
  });
}

/**
 * The same coordinator with the proposals a person approves and the queue of
 * approved starts, over one real journal. `restart` closes the store, opens
 * it again and builds the journal and every service from it, as a host does
 * when it starts. A thread on record is read again; one a test only listed has
 * no record to read and stays, and so does what the harness says of turns.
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
  const openStore = () => {
    const opened = openSqlite(join(directory, "events.sqlite3"));
    applyMigrations(opened, MIGRATIONS, () => NOW);
    const runtime = createPhase1RuntimeRegistries();
    const written = new Journal({
      connection: opened,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => NOW,
    });
    return { connection: opened, journal: written };
  };
  const opened = openStore();
  let { connection, journal } = opened;
  const staged = () =>
    createCoordinatorStagedStartJournal({ journal, connection, clock: () => NOW });
  /** Stores a test adds, made again whenever the store opens. */
  const added: Array<(store: Pick<typeof opened, "journal" | "connection">) => object> = [];
  /** The host's own stores; one a test gave instead is left alone. */
  const stores = () => ({
    stagedStarts: staged(),
    ...("scopeOrigins" in extra
      ? {}
      : { scopeOrigins: createCoordinatorScopeOrigins({ journal, connection }) }),
    ...("counts" in extra ? {} : { counts: createCoordinatorCountStore(connection) }),
    ...Object.assign({}, ...added.map((make) => make({ journal, connection }))),
  });
  let service: CoordinatorService;
  let threadService: CheckoutThreadService;
  let planner: CodePlannerService;
  const base = acrossProjects(scope, {
    hostDispatchWindowId: ROUTINE_HOST_SCOPE_ID,
    ...stores(),
    readProposals: (projectId) => readCodePlannerProposals(connection, projectId),
    readAssignmentProposal: (id) => planner.assignmentProposal(id),
    holdProposal: (id, reason, actor) => planner.holdForReview(id, reason, actor),
    inUnit: (body) => journal.transaction(body),
    recoverApproval: (id) => planner.recoverApproval(id),
    unsettledApprovals: () => readUnsettledApprovalIds(connection),
    coordinatorEndedSinceApproval: (id) => readCoordinatorEndedSinceApproval(connection, id),
    // The coordinator is listed as the host's own projection lists it. Its
    // workers here stand in no journal.
    readThreads: () => {
      const listed = new Set(
        readCheckoutCoordinatorThreads(connection).map(({ id }) => String(id)),
      );
      return [...base.threads.values()].filter(
        ({ id }) => String(id) !== COORDINATOR || listed.has(COORDINATOR),
      );
    },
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
  let unhook: () => void = () => undefined;
  const build = () => {
    // The service built before hears nothing more, as on a host with one.
    unhook();
    service = new CoordinatorService(Object.assign(base.ports, stores()));
    planner = new CodePlannerService({
      persistence: {
        connection,
        journal,
        readProject: (id: string) => base.projects.get(String(id)),
        readThreadWithCheckout: (id: string) => base.threads.get(String(id)),
        readThreadsWithCheckout: () => [...base.threads.values()],
      } as unknown as PersistenceService,
      uuid: randomUUID,
      clock: () => new Date(base.clock).toISOString(),
      canAccessProject,
      isMarkedWithOutsideContent: () => false,
      proposalInScope: (proposal) => service.proposalInScope(proposal),
      approvalBlocked: (proposal) => service.approvalBlocked(proposal),
      refusingProviderRule: (proposal, model) => service.refusingProviderRule(proposal, model),
      approvalHoldReason: (proposal) => service.approvalHoldReason(proposal),
      hostWindowId: ROUTINE_HOST_SCOPE_ID,
      approvedWorkerMade: (proposal, workerId, sending) =>
        service.approvedWorkerMade(proposal, workerId, sending),
      startApprovedWorker: (proposal, workerId, approvedFrom) =>
        service.startApprovedWorker(proposal, workerId, approvedFrom),
      createThread: async (callerWindow, creation, signal, context) => {
        if (managedThreadCreation !== undefined) {
          const made = await createPlannerThreadCreation(() => threadService)(
            callerWindow,
            creation,
            signal,
            context,
          );
          if (made.kind === "thread-created" || made.kind === "managed-thread-created") {
            const recorded = readThreadWithCheckout(connection, made.thread.id);
            if (recorded !== undefined) base.threads.set(String(recorded.id), recorded);
            await base.afterRecording?.();
          }
          return made;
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
    unhook = journal.subscribeCommitted((append) => service.onCommittedEvents(append.events));
    threadService = openThreadService();
  };
  // The person's own commands go through the real thread service, which saves
  // the coordinator's record in the same journal as the queue and proposals.
  const LOCAL = { kind: "local-user" as const, actorId: randomUUID() as never };
  const restart = () => {
    connection.close();
    ({ connection, journal } = openStore());
    for (const id of base.threads.keys()) {
      const saved = readThreadWithCheckout(connection, id as ThreadId);
      if (saved !== undefined) base.threads.set(id, saved);
    }
    build();
  };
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
  const reload = () => {
    const saved = readThreadWithCheckout(connection, COORDINATOR as ThreadId);
    if (saved === undefined) throw new Error("The coordinator is not on record.");
    base.threads.set(COORDINATOR, saved);
    // A thread on record follows its record; one a test only listed stays as it is.
    for (const [id, thread] of base.threads) {
      const other = readThreadWithCheckout(connection, id as ThreadId);
      if (other !== undefined && other.version > thread.version) base.threads.set(id, other);
    }
    return saved;
  };
  /** Puts an ordinary thread on record, as a person's own New thread does. */
  const addThread = (id: string, fields: Record<string, unknown> = {}) => {
    const thread = checkoutThread(id, fields);
    journal.append({
      aggregate: { aggregateType: "thread.checkout", aggregateId: id },
      expectedVersion: 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.created@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: LOCAL,
          occurredAt: NOW,
          payload: { kind: "thread-created", thread },
        },
      ],
    } as never);
    base.threads.set(id, thread);
    return thread;
  };
  /** Saves the coordinator as another part of the host does, such as Done or archive. */
  const record = (fields: Record<string, unknown>) => {
    const current = base.threads.get(COORDINATOR);
    if (current === undefined) throw new Error("The coordinator is gone.");
    journal.append({
      aggregate: { aggregateType: "thread.checkout", aggregateId: COORDINATOR },
      expectedVersion: current.version,
      events: [
        {
          eventId: randomUUID(),
          eventName: "thread.updated@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: LOCAL,
          occurredAt: NOW,
          payload: {
            kind: "thread-updated",
            // As JSON, so a field named undefined is one taken away.
            thread: JSON.parse(
              JSON.stringify({ ...current, ...fields, version: current.version + 1 }),
            ),
          },
        },
      ],
    } as never);
    return reload();
  };
  /** A thread as it stands on record, or as a test listed it when it has no record. */
  const latest = (id: string) => {
    const listed = base.threads.get(String(id));
    const saved = readThreadWithCheckout(connection, id as ThreadId);
    return saved !== undefined && (listed === undefined || saved.version > listed.version)
      ? saved
      : listed;
  };
  const openThreadService = () =>
    new CheckoutThreadService({
      persistence: {
        connection,
        journal,
        readProject: (id: string) => base.projects.get(String(id)),
        readThreadWithCheckout: latest,
        readThreadsWithCheckout: () => [...base.threads.keys()].flatMap((id) => latest(id) ?? []),
        readCheckoutSettings: () => undefined,
        readCheckoutRuntimeWorks: () => [],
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
        window: WindowId,
        coordinator: ThreadWithCheckout,
        change: CoordinatorChange,
      ) =>
        service.planChange({
          coordinator,
          change,
          canRead: (id) =>
            base.projects.get(String(id))?.lifecycle === "active" && canAccessProject(window, id),
        }),
      coordinatorDirectionRefusal: (coordinator: ThreadWithCheckout, thread: ThreadWithCheckout) =>
        service.directionRefusal(coordinator, thread),
      queuedCoordinatorStarts: (id: string) => service.startsStanding(id),
      recordScopedAct: (act: ScopedAct) =>
        base.ports.scopeOrigins?.record(
          act.threadId,
          act.work,
          scopeOriginUnder(act.windowId, act.named, (id) => base.ports.scopeOriginOfWindow?.(id)),
        ),
      uuid: randomUUID,
      clock: () => NOW,
    } as unknown as ConstructorParameters<typeof CheckoutThreadService>[0]);
  build();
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
  /** An agent's own act on the coordinator, with Strict off and no card. */
  const agentUnasked = (
    command: Record<string, unknown>,
    context: Record<string, unknown> = { agentUnasked: true },
  ) =>
    threadService.execute(
      windowId,
      {
        threadId: COORDINATOR,
        expectedVersion: base.threads.get(COORDINATOR)?.version,
        ...command,
      } as never,
      undefined,
      context as never,
    );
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
    addThread,
    get threadService() {
      return threadService;
    },
    /** Every start this coordinator ever queued, as the journal has it now. */
    queued: () => staged().historyFor?.(COORDINATOR) ?? [],
    person,
    agentUnasked,
    preview,
    reload,
    record,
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
    /** The store and journal as they are open now; a restart opens new ones. */
    get connection() {
      return connection;
    },
    get journal() {
      return journal;
    },
    shown,
    coordinator: () => service,
    planner: () => planner,
    restart,
    /** Gives the services one more port over the store, now and after each restart. */
    addStore: (make: (typeof added)[number]) => {
      added.push(make);
      build();
    },
    close: () => {
      base.close();
      connection.close();
      rmSync(directory, { force: true, recursive: true });
    },
  };
}

/** The mailbox over the same journal, so a message sent wakes as on the host. */
export function mailboxOf(
  h: ReturnType<typeof acrossProjectsWithPlanner>,
  scopeOriginStands: (origin: CoordinatorScopeOrigin | undefined) => boolean = () => true,
) {
  const root = mkdtempSync(join(tmpdir(), "octant-coordinator-mail-"));
  const mail = new AgentMessageService({
    journal: h.journal,
    connection: h.connection,
    uuid: randomUUID,
    clock: () => NOW,
    actor: { kind: "local-user", actorId: randomUUID() },
    projection: new AgentMessageProjection(),
    bodyStore: new AgentMessageBodyStore(root),
    resolveEndpoint: (id) => {
      const thread = h.base.threads.get(id);
      return thread && { mode: "code", projectId: String(thread.projectId), terminal: false };
    },
    coordinatorReach: (from, to) => h.coordinator().coordinatorReach(from, to),
    scopeOriginStands,
    recordExternalContentIngestion: () => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["agent-message"] },
    }),
    openModes: ["chat", "work", "code"],
  } as ConstructorParameters<typeof AgentMessageService>[0]);
  return { mail, close: () => rmSync(root, { recursive: true, force: true }) };
}
