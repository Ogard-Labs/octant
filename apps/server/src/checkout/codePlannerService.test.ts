import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCheckoutThreadFailure,
  decodeThreadId,
  type ThreadId,
  decodeThreadWithCheckout,
  decodeCodePlannerProposalOutcome,
  decodeProjectId,
  type CheckoutPlannerThreadCreation,
  type ThreadWithCheckout,
  type Project,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import type { PersistenceService } from "../persistence/persistenceService";
import { CheckoutThreadServiceError } from "./checkoutThreadService";
import { CodePlannerService, type CodePlannerServiceOptions } from "./codePlannerService";
import {
  CheckoutThreadProjection,
  readOpenCoordinatorProposerIds,
} from "../persistence/checkoutThreadProjection";
import { rebuildProjection } from "../persistence/projection";
import { createCheckoutThreadRouteHandler } from "../checkoutThreadRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createPlannerProposalTask } from "../../../web/src/checkout/plannerProposalCreation";

const directories: Array<string> = [];
const now = "2026-08-29T12:00:00.000Z";
const ids = {
  project: "10000000-0000-4000-8000-000000000001",
  otherProject: "10000000-0000-4000-8000-000000000002",
  thread: "20000000-0000-4000-8000-000000000001",
  otherThread: "20000000-0000-4000-8000-000000000002",
  provider: "50000000-0000-4000-8000-000000000001",
  window: "60000000-0000-4000-8000-000000000001",
  binding: "70000000-0000-4000-8000-000000000001",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-code-planner-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

interface FixtureOptions {
  readonly projectType?: ThreadRoute;
  readonly projectLifecycle?: "active" | "archived";
  readonly threadLifecycle?: ThreadWithCheckout["lifecycle"];
  readonly threadProjectId?: string;
  readonly createThread?: CodePlannerServiceOptions["createThread"];
  readonly approvalHoldReason?: CodePlannerServiceOptions["approvalHoldReason"];
  readonly canAccessProject?: (windowId: WindowId, projectId: ProjectId) => boolean;
  readonly isMarkedWithOutsideContent?: (threadId: string) => boolean;
  readonly rechooseAsBuilder?: CodePlannerServiceOptions["rechooseAsBuilder"];
}

function fixture(options?: FixtureOptions): {
  service: CodePlannerService;
  created: Array<CheckoutPlannerThreadCreation>;
  contexts: Array<unknown>;
  persistence: PersistenceService;
  createdThreads: Map<string, ThreadWithCheckout>;
} {
  const connection = openConnection();
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const project = {
    id: decodeProjectId(ids.project),
    type: options?.projectType ?? "code",
    lifecycle: options?.projectLifecycle ?? "active",
  } as unknown as Project;
  const thread = {
    id: decodeThreadId(ids.thread),
    projectId: decodeProjectId(options?.threadProjectId ?? ids.project),
    lifecycle: options?.threadLifecycle ?? "active",
    providerInstanceId: ids.provider,
    title: "Planner thread",
  } as unknown as ThreadWithCheckout;
  const createdThreads = new Map([[String(thread.id), thread]]);
  const persistence = {
    connection,
    journal,
    readProject: (projectId: ProjectId) =>
      String(projectId) === ids.project ? project : undefined,
    readThreadWithCheckout: (threadId: ThreadId) => createdThreads.get(String(threadId)),
    readThreadsWithCheckout: () => [...createdThreads.values()],
  } as unknown as PersistenceService;
  const created: Array<CheckoutPlannerThreadCreation> = [];
  const contexts: Array<unknown> = [];
  const service = new CodePlannerService({
    persistence,
    uuid: () => crypto.randomUUID(),
    clock: () => now,
    canAccessProject: options?.canAccessProject ?? (() => true),
    createThread:
      options?.createThread ??
      (async (_windowId, creation, _signal, executionContext) => {
        created.push(creation);
        contexts.push(executionContext);
        const createdThread =
          creation.kind === THREAD_COMMAND.checkout.create
            ? creation.thread
            : ({
                id: creation.threadId,
                projectId: creation.projectId,
                title: creation.title,
              } as ThreadWithCheckout);
        createdThreads.set(String(createdThread.id), createdThread);
        return { kind: "thread-created", thread: createdThread };
      }),
    isMarkedWithOutsideContent: options?.isMarkedWithOutsideContent ?? (() => false),
    ...(options?.approvalHoldReason === undefined
      ? {}
      : { approvalHoldReason: options.approvalHoldReason }),
    ...(options?.rechooseAsBuilder === undefined
      ? {}
      : { rechooseAsBuilder: options.rechooseAsBuilder }),
  });
  return { service, created, contexts, persistence, createdThreads };
}

const projectId = decodeProjectId(ids.project);
const threadId = decodeThreadId(ids.thread);
const windowId = ids.window as WindowId;

function designate(service: CodePlannerService) {
  return service.execute(windowId, {
    kind: "designate-code-planner-thread",
    projectId: ids.project,
    threadId: ids.thread,
    expectedVersion: 0,
  });
}

const draft = {
  title: "Stabilize the flaky replay test",
  intent: "Reproduce the replay flake and fix its root cause.",
  rationale: "Two board cards are stuck waiting on it.",
} as const;

function managedCreation(overrides?: { readonly projectId?: string }): Record<string, unknown> {
  return {
    kind: THREAD_COMMAND.checkout.createManaged,
    threadId: ids.otherThread,
    projectId: overrides?.projectId ?? ids.project,
    bindingRevisionId: ids.binding,
    title: draft.title,
    providerInstanceId: ids.provider,
    modelId: "model-1",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "fix/replay-flake",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
    sourceBranch: "main",
    startFromOrigin: false,
  };
}

describe("planner designation", () => {
  it("designates one thread of the Project and reads it back durably", async () => {
    const { service } = fixture();
    const outcome = await designate(service);
    expect(outcome.status).toBe("designated");
    const view = service.readView(windowId, ids.project);
    expect(view.designation).toMatchObject({ kind: "designated", plannerThreadId: ids.thread });
    expect(view.designationVersion).toBe(1);
  });

  it("refuses to designate a thread that does not exist", async () => {
    const { service } = fixture();
    const outcome = await service.execute(windowId, {
      kind: "designate-code-planner-thread",
      projectId: ids.project,
      threadId: ids.otherThread,
      expectedVersion: 0,
    });
    expect(outcome).toMatchObject({ status: "refused", reason: "thread-not-found" });
  });

  it("refuses to designate a thread that belongs to another Project", async () => {
    const { service } = fixture({ threadProjectId: ids.otherProject });
    const outcome = await designate(service);
    expect(outcome).toMatchObject({ status: "refused", reason: "thread-in-another-project" });
  });

  it("refuses a second planner while one is designated", async () => {
    const { service } = fixture();
    await designate(service);
    const outcome = await service.execute(windowId, {
      kind: "designate-code-planner-thread",
      projectId: ids.project,
      threadId: ids.thread,
      expectedVersion: 1,
    });
    expect(outcome).toMatchObject({ status: "refused", reason: "planner-already-designated" });
  });

  it("refuses to designate a fifth coordinator of the Project, because the planner reads as one", async () => {
    const { service, createdThreads } = fixture();
    for (let index = 0; index < 4; index += 1) {
      const id = `20000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
      createdThreads.set(id, {
        id: decodeThreadId(id),
        projectId,
        lifecycle: "active",
        coordinator: true,
      } as unknown as ThreadWithCheckout);
    }
    expect(await designate(service)).toMatchObject({
      status: "refused",
      reason: "coordinator-limit-reached",
    });
  });

  it("refuses a stale designation command instead of overwriting a newer one", async () => {
    const { service } = fixture();
    await designate(service);
    const outcome = await service.execute(windowId, {
      kind: "undesignate-code-planner-thread",
      projectId: ids.project,
      expectedVersion: 0,
    });
    expect(outcome).toEqual({
      status: "refused",
      reason: "designation-changed",
      message: "The thread that surveys the board was changed. Reload and try again.",
    });
  });

  it("refuses a planner command from a window that cannot act on the Project", async () => {
    const { service } = fixture({ canAccessProject: () => false });
    await expect(designate(service)).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(() => service.readView(windowId, ids.project)).toThrowError(
      expect.objectContaining({ failure: expect.objectContaining({ category: "unauthorized" }) }),
    );
  });

  it("undesignates the planner and the board access ends with it", async () => {
    const { service } = fixture();
    await designate(service);
    const outcome = await service.execute(windowId, {
      kind: "undesignate-code-planner-thread",
      projectId: ids.project,
      expectedVersion: 1,
    });
    expect(outcome.status).toBe("undesignated");
    expect(service.boardScope(threadId)).toMatchObject({
      status: "refused",
      reason: "no-planner-designated",
    });
  });
});

describe("planner board access", () => {
  it("allows the designated planner thread and scopes it to its own Project", async () => {
    const { service } = fixture();
    await designate(service);
    const scope = service.boardScope(threadId);
    expect(scope).toEqual({ status: "allowed", projectId });
  });

  it("refuses the board to a thread that is not the designated planner", async () => {
    const { service } = fixture();
    await designate(service);
    const scope = service.boardScope(decodeThreadId(ids.otherThread));
    expect(scope).toMatchObject({ status: "refused" });
  });
});

describe("a coordinator's proposed worker", () => {
  it("keeps the requested level and refuses an approval that would start the worker higher", async () => {
    const world = fixture();
    const thread = world.createdThreads.get(ids.thread);
    if (thread === undefined) throw new Error("Expected the fixture thread");
    world.createdThreads.set(ids.thread, { ...thread, coordinator: true });
    const proposed = world.service.proposeForCoordinator(threadId, draft, {
      executionPolicy: "approval-gated",
    });
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const { connection } = world.persistence;
    expect(readOpenCoordinatorProposerIds(connection)).toEqual([ids.thread]);
    // Every list refresh asks this, so it may not open the proposals decided before.
    const prepare = vi.spyOn(connection, "prepare");
    readOpenCoordinatorProposerIds(connection);
    const asked = prepare.mock.calls[0]?.[0];
    prepare.mockRestore();
    const plan = () => connection.prepare(`EXPLAIN QUERY PLAN ${asked}`).all();
    const searchAlone = [
      expect.objectContaining({
        detail: expect.stringMatching(/^SEARCH .* USING COVERING INDEX .*open_proposer/),
      }),
    ];
    expect(plan()).toEqual(searchAlone);
    connection.exec("ANALYZE");
    expect(plan()).toEqual(searchAlone);
    // A thread with work in both open states is still named once.
    const second = world.service.proposeForCoordinator(threadId, draft);
    if (second.status !== "proposed") throw new Error("Expected proposal");
    connection
      .prepare(
        "UPDATE checkout_planner_proposal_projection SET status = 'queued' WHERE proposal_id = ?",
      )
      .run(second.proposal.id);
    expect(readOpenCoordinatorProposerIds(connection)).toEqual([ids.thread]);
    await world.service.resolveProposal(windowId, {
      kind: "decline-planner-work-proposal",
      proposalId: second.proposal.id,
      expectedVersion: 1,
    });
    expect(proposed.proposal.workerOptions).toEqual({ executionPolicy: "approval-gated" });
    const above = await world.service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: { ...managedCreation(), executionPolicy: "full-access" },
    });
    expect(above).toMatchObject({ status: "refused", reason: "creation-above-proposed-level" });
    expect(world.created).toEqual([]);
    const at = await world.service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(at).toMatchObject({ status: "confirmed" });
    expect(readOpenCoordinatorProposerIds(connection)).toEqual([]);
  });
});

describe("a coordinator's proposal chosen from the roles", () => {
  const deepChoice = { role: "deep", rank: "main" } as const;
  function proposeDeep(world: ReturnType<typeof fixture>) {
    const thread = world.createdThreads.get(ids.thread);
    if (thread === undefined) throw new Error("Expected the fixture thread");
    world.createdThreads.set(ids.thread, { ...thread, coordinator: true });
    const proposed = world.service.proposeForCoordinator(threadId, draft, {
      executionPolicy: "approval-gated",
      providerInstanceId: ids.provider,
      modelId: "model-1",
      choice: { ...deepChoice, why: "a race across two services" },
      modelName: "Model One",
    });
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    return proposed.proposal;
  }

  it("journals the host's choice on the worker when the person approves the proposed model", async () => {
    const world = fixture();
    const proposal = proposeDeep(world);
    expect(proposal.workerOptions).toMatchObject({ modelName: "Model One", choice: deepChoice });
    await world.service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(world.contexts[0]).toMatchObject({
      coordinatorThreadId: ids.thread,
      coordinatorChoice: { ...deepChoice, why: "a race across two services" },
    });
  });

  it("records a person's pick when the approval starts another model", async () => {
    const world = fixture();
    const proposal = proposeDeep(world);
    await world.service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
      creation: { ...managedCreation(), modelId: "model-2" },
    });
    expect(world.contexts[0]).toMatchObject({
      coordinatorChoice: { role: "deep", rank: "person" },
    });
  });

  it("chooses again in the Builder role for Use Builder instead and keeps the proposal pending", async () => {
    const world = fixture({
      rechooseAsBuilder: () => ({
        status: "chosen",
        resolved: {
          providerInstanceId: ids.provider,
          modelId: "builder-model",
          choice: { role: "default", rank: "main" },
          modelName: "Builder Model",
        },
      }),
    });
    const proposal = proposeDeep(world);
    const outcome = await world.service.resolveProposal(windowId, {
      kind: "use-builder-for-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
    });
    expect(outcome).toMatchObject({
      status: "rechosen",
      proposal: {
        status: "pending",
        workerOptions: {
          executionPolicy: "approval-gated",
          modelId: "builder-model",
          modelName: "Builder Model",
          choice: { role: "default", rank: "main" },
        },
      },
    });
    expect(world.created).toEqual([]);
    const stale = await world.service.resolveProposal(windowId, {
      kind: "use-builder-for-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
    });
    expect(stale).toMatchObject({ status: "refused", reason: "proposal-changed" });
  });

  function proposeWithFlow(world: ReturnType<typeof fixture>, flow?: string) {
    const thread = world.createdThreads.get(ids.thread);
    if (thread === undefined) throw new Error("Expected the fixture thread");
    world.createdThreads.set(ids.thread, { ...thread, coordinator: true });
    const proposed = world.service.proposeForCoordinator(threadId, draft, {
      executionPolicy: "approval-gated",
      providerInstanceId: ids.provider,
      modelId: "model-1",
      choice: deepChoice,
      modelName: "Model One",
      ...(flow === undefined ? {} : { flow }),
    });
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    return proposed.proposal;
  }

  it("carries the review flow a start named and starts the worker with it", async () => {
    const world = fixture();
    const proposal = proposeWithFlow(world, "Security");
    expect(proposal.workerOptions).toMatchObject({ flow: "Security", choice: deepChoice });
    await world.service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(world.contexts[0]).toMatchObject({
      coordinatorThreadId: ids.thread,
      coordinatorFlow: "Security",
      coordinatorChoice: deepChoice,
    });
  });

  it("starts a worker with no review flow from a proposal that names none", async () => {
    const world = fixture();
    const proposal = proposeWithFlow(world);
    expect(proposal.workerOptions).not.toHaveProperty("flow");
    await world.service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(world.contexts[0]).toMatchObject({ coordinatorThreadId: ids.thread });
    expect(world.contexts[0]).not.toHaveProperty("coordinatorFlow");
  });

  it("keeps the review flow when the person chooses Use Builder instead", async () => {
    const world = fixture({
      rechooseAsBuilder: () => ({
        status: "chosen",
        resolved: {
          providerInstanceId: ids.provider,
          modelId: "builder-model",
          choice: { role: "default", rank: "main" },
          modelName: "Builder Model",
        },
      }),
    });
    const proposal = proposeWithFlow(world, "Security");
    const outcome = await world.service.resolveProposal(windowId, {
      kind: "use-builder-for-planner-work-proposal",
      proposalId: proposal.id,
      expectedVersion: 1,
    });
    expect(outcome).toMatchObject({
      status: "rechosen",
      proposal: { workerOptions: { flow: "Security", modelId: "builder-model" } },
    });
  });

  it("rebuilds a proposal's review flow from the journal", () => {
    const world = fixture();
    const proposal = proposeWithFlow(world, "Security");
    rebuildProjection({
      connection: world.persistence.connection,
      journal: world.persistence.journal,
      projection: new CheckoutThreadProjection(),
      clock: () => now,
    });
    const replayed = new CodePlannerService({
      persistence: world.persistence,
      uuid: () => crypto.randomUUID(),
      clock: () => now,
      canAccessProject: () => true,
      createThread: async () => {
        throw new Error("unused");
      },
      isMarkedWithOutsideContent: () => false,
    });
    expect(replayed.assignmentProposal(proposal.id)?.workerOptions).toMatchObject({
      flow: "Security",
    });
  });

  it("refuses Use Builder instead on a proposal whose model was not chosen from the roles", async () => {
    const world = fixture({
      rechooseAsBuilder: () => ({ status: "refused", message: "unused" }),
    });
    const thread = world.createdThreads.get(ids.thread);
    if (thread === undefined) throw new Error("Expected the fixture thread");
    world.createdThreads.set(ids.thread, { ...thread, coordinator: true });
    const proposed = world.service.proposeForCoordinator(threadId, draft, {
      executionPolicy: "approval-gated",
    });
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    expect(
      await world.service.resolveProposal(windowId, {
        kind: "use-builder-for-planner-work-proposal",
        proposalId: proposed.proposal.id,
        expectedVersion: 1,
      }),
    ).toMatchObject({ status: "refused", reason: "builder-unavailable" });
  });
});

describe("planner work proposals", () => {
  it("retains an unresolved admission across replay and another service instance after an unknown failure", async () => {
    const createThread = vi.fn<CodePlannerServiceOptions["createThread"]>(async () => {
      throw new Error("Unknown creation failure");
    });
    const world = fixture({ createThread });
    await designate(world.service);
    const proposed = world.service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const command = {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    };
    await expect(world.service.resolveProposal(windowId, command)).rejects.toThrow();
    rebuildProjection({
      connection: world.persistence.connection,
      journal: world.persistence.journal,
      projection: new CheckoutThreadProjection(),
      clock: () => now,
    });
    const restarted = new CodePlannerService({
      persistence: world.persistence,
      uuid: () => crypto.randomUUID(),
      clock: () => now,
      canAccessProject: () => true,
      createThread,
      isMarkedWithOutsideContent: () => false,
    });
    const current = restarted.readView(windowId, ids.project).proposals[0];
    expect(current).toMatchObject({
      proposalVersion: 2,
      proposal: {
        status: "pending",
        creationAttempt: { status: "creating", threadId: ids.otherThread },
      },
    });
    expect(
      await restarted.resolveProposal(windowId, {
        ...command,
        expectedVersion: current?.proposalVersion,
      }),
    ).toMatchObject({ status: "refused" });
    expect(
      await restarted.resolveProposal(windowId, {
        kind: "decline-planner-work-proposal",
        proposalId: proposed.proposal.id,
        expectedVersion: current?.proposalVersion,
      }),
    ).toMatchObject({ status: "refused" });
    expect(createThread).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["before the person approved", true, undefined],
    ["while the worker was made", false, { reason: "You stopped the coordinator." }],
  ])(
    "reads whether to hold failed work from a coordinator that ended %s",
    async (_name, before, held) => {
      let ended = before;
      const world = fixture({
        approvalHoldReason: () => (ended ? "You stopped the coordinator." : undefined),
        createThread: async () => {
          ended = true;
          return {
            kind: "creation-not-started",
            failure: decodeCheckoutThreadFailure({ category: "invalid", message: "Git refused." }),
          } as never;
        },
      });
      world.createdThreads.set(ids.thread, {
        ...world.createdThreads.get(ids.thread),
        coordinator: true,
      } as never);
      const proposed = world.service.proposeForCoordinator(threadId, draft);
      if (proposed.status !== "proposed") throw new Error("Expected proposal");
      await world.service.resolveProposal(windowId, {
        kind: "confirm-planner-work-proposal",
        proposalId: proposed.proposal.id,
        expectedVersion: 1,
        creation: managedCreation(),
      });
      const [entry] = world.service.readView(windowId, ids.project).proposals;
      expect(entry?.proposal.creationAttempt?.status).toBe("failed");
      if (held === undefined) expect(entry?.proposal.held).toBeUndefined();
      else expect(entry?.proposal.held).toMatchObject(held);
    },
  );

  it("never answers an approval it had on record as a refused request", async () => {
    const world: ReturnType<typeof fixture> = fixture({
      createThread: async (_window, creation) => {
        if (creation.kind !== THREAD_COMMAND.checkout.createManaged) throw new Error("Unexpected");
        world.createdThreads.set(String(creation.threadId), {
          id: creation.threadId,
          projectId,
        } as unknown as ThreadWithCheckout);
        throw new CheckoutThreadServiceError(
          decodeCheckoutThreadFailure({ category: "unauthorized", message: "Not from here." }),
        );
      },
    });
    await designate(world.service);
    const proposed = await world.service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    await expect(
      world.service.resolveProposal(windowId, {
        kind: "confirm-planner-work-proposal",
        proposalId: proposed.proposal.id,
        expectedVersion: 1,
        creation: managedCreation(),
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
  });

  it("leaves the outcome open when another thread than the submitted one came back", async () => {
    const { service } = fixture({
      createThread: async () => ({
        kind: "thread-created",
        thread: {
          id: "20000000-0000-4000-8000-0000000000ff",
          projectId: ids.project,
        } as unknown as ThreadWithCheckout,
      }),
    });
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const outcome = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(outcome).toMatchObject({ message: expect.stringContaining("did not confirm") });
    expect(outcome).not.toHaveProperty("nothingMade");
  });

  it("permits explicit repair retry only after the host records definitive noncreation at a newer version", async () => {
    let calls = 0;
    const createThread = vi.fn<CodePlannerServiceOptions["createThread"]>(
      async (_window, creation) => {
        calls += 1;
        if (calls === 1)
          return {
            kind: "creation-not-started",
            failure: {
              category: "unavailable",
              message: "Provider validation failed before creation.",
            },
          };
        return {
          kind: "thread-created",
          thread:
            creation.kind === THREAD_COMMAND.checkout.create
              ? creation.thread
              : ({ id: creation.threadId, projectId: creation.projectId } as ThreadWithCheckout),
        };
      },
    );
    const { service } = fixture({ createThread });
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const command = {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    };
    expect(await service.resolveProposal(windowId, command)).toMatchObject({
      status: "refused",
      reason: "creation-not-started",
    });
    const refreshed = service.readView(windowId, ids.project).proposals[0];
    expect(refreshed).toMatchObject({
      proposalVersion: 3,
      proposal: { status: "pending", creationAttempt: { status: "failed" } },
    });
    expect(await service.resolveProposal(windowId, command)).toMatchObject({ status: "refused" });
    expect(calls).toBe(1);
    expect(
      await service.resolveProposal(windowId, {
        ...command,
        expectedVersion: refreshed?.proposalVersion,
      }),
    ).toMatchObject({ status: "confirmed" });
    expect(calls).toBe(2);
  });

  it("keeps final-append failure reserved and links an observed stored task without another creation", async () => {
    const world = fixture();
    await designate(world.service);
    const proposed = world.service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const original = world.persistence.journal.append.bind(world.persistence.journal);
    const append = vi.spyOn(world.persistence.journal, "append").mockImplementation((input) => {
      const events =
        typeof input === "object" && input !== null && "events" in input ? input.events : undefined;
      if (
        Array.isArray(events) &&
        events.some(
          (event: unknown) =>
            typeof event === "object" &&
            event !== null &&
            "eventName" in event &&
            "payload" in event &&
            event.eventName === "checkout.planner-proposal-updated@1" &&
            JSON.stringify(event.payload).includes('"status":"confirmed"'),
        )
      )
        throw new Error("Final proposal journal unavailable");
      return original(input);
    });
    const command = {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    };
    await expect(world.service.resolveProposal(windowId, command)).rejects.toThrow();
    const current = world.service.readView(windowId, ids.project).proposals[0];
    expect(current).toMatchObject({
      proposalVersion: 2,
      proposal: { status: "pending", creationAttempt: { status: "creating" } },
    });
    expect(
      await world.service.resolveProposal(windowId, {
        ...command,
        expectedVersion: current?.proposalVersion,
      }),
    ).toMatchObject({ status: "refused" });
    expect(world.created).toHaveLength(1);
    append.mockRestore();
    expect(world.service.readView(windowId, ids.project).proposals[0]?.proposal).toMatchObject({
      status: "confirmed",
      createdThreadId: ids.otherThread,
    });
    expect(world.created).toHaveLength(1);
  });

  it("never submits a replacement after timeout and task404 while the real authenticated creation remains pending", async () => {
    vi.useFakeTimers();
    const gate = Promise.withResolvers<void>();
    const task = decodeThreadWithCheckout({
      id: ids.otherThread,
      projectId: ids.project,
      bindingRevisionId: ids.binding,
      repositoryId: `repo_${"a".repeat(64)}`,
      checkoutId: "80000000-0000-4000-8000-000000000001",
      title: draft.title,
      lifecycle: "active",
      providerInstanceId: ids.provider,
      modelId: "model-1",
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      deliveryTarget: managedCreation().deliveryTarget,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    let calls = 0;
    const world = fixture({
      createThread: async () => {
        calls += 1;
        await gate.promise;
        world.createdThreads.set(String(task.id), task);
        return { kind: "thread-created", thread: task };
      },
    });
    await designate(world.service);
    const proposed = world.service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const review = world.service.readView(windowId, ids.project).proposals[0];
    if (review === undefined) throw new Error("Expected proposal view");
    const store = new WindowAuthorityStore();
    const capability = "A".repeat(43);
    store.register({ windowId, capability, now: 0 });
    const route = createCheckoutThreadRouteHandler({
      service: {
        executePlannerProposal: (window: WindowId, command: unknown, signal: AbortSignal) =>
          world.service.resolveProposal(window, command, signal),
      } as never,
      windowAuthorityStore: store,
      now: () => 1,
    });
    let commandCalls = 0;
    let pending: Promise<unknown> | undefined;
    const readIds: string[] = [];
    const client = {
      executePlannerProposal: (
        command: Parameters<
          NonNullable<Parameters<typeof createPlannerProposalTask>[0]["executePlannerProposal"]>
        >[0],
      ) => {
        commandCalls += 1;
        const response = (async () => {
          const answer = await route(
            new Request("http://127.0.0.1/api/code/planner/proposals/commands", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-octant-window-capability": capability,
              },
              body: JSON.stringify(command),
            }),
          );
          if (answer === undefined || !answer.ok) throw new Error("Approval transport failed");
          return decodeCodePlannerProposalOutcome(await answer.json());
        })();
        pending = response;
        return response;
      },
      thread: async (id: ThreadId) => {
        readIds.push(String(id));
        const found = world.persistence.readThreadWithCheckout(id);
        if (found === undefined) throw new Error("HTTP404: submitted task is not present yet");
        return { thread: found };
      },
    };
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const creation = { kind: THREAD_COMMAND.checkout.create, thread: task };
    const firstSend = vi.fn();
    try {
      const first = createPlannerProposalTask(client, review, creation, storage).then((result) => {
        if (result.status === "confirmed") firstSend();
        return result;
      });
      await vi.waitFor(() => expect(calls).toBe(1));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await first).toMatchObject({ status: "unconfirmed" });
      const replacement = {
        ...creation,
        thread: decodeThreadWithCheckout({ ...task, id: "20000000-0000-4000-8000-000000000003" }),
      };
      // A new invocation/storage adapter models review remount/reload; pending/404 is not completion.
      expect(
        await createPlannerProposalTask({ ...client }, review, replacement, { ...storage }),
      ).toMatchObject({ status: "unconfirmed" });
      expect(commandCalls).toBe(1);
      expect(calls).toBe(1);
      expect(readIds).toEqual([String(task.id), String(task.id)]);
      expect(firstSend).not.toHaveBeenCalled();
      gate.resolve();
      await pending;
      expect(world.service.readView(windowId, ids.project).proposals[0]?.proposal).toMatchObject({
        status: "confirmed",
        createdThreadId: task.id,
      });
      expect(calls).toBe(1);
      expect(firstSend).not.toHaveBeenCalled();
    } finally {
      gate.resolve();
      try {
        await pending;
      } catch {
        /* The assertion reports the original failure. */
      }
      vi.useRealTimers();
    }
  });

  it("admits one creation across windows before awaiting the ordinary creation result", async () => {
    const gate = Promise.withResolvers<void>();
    let calls = 0;
    const { service } = fixture({
      createThread: async (_window, creation) => {
        calls += 1;
        await gate.promise;
        return {
          kind: "thread-created",
          thread:
            creation.kind === THREAD_COMMAND.checkout.create
              ? creation.thread
              : ({ id: creation.threadId, projectId: creation.projectId } as ThreadWithCheckout),
        };
      },
    });
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("Expected proposal");
    const first = service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: managedCreation(),
    });
    const second = service.resolveProposal("60000000-0000-4000-8000-000000000002" as WindowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 1,
      creation: { ...managedCreation(), threadId: "20000000-0000-4000-8000-000000000003" },
    });
    const pending = service.readView(windowId, ids.project).proposals[0];
    const currentVersionAttempt = service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: pending?.proposalVersion,
      creation: { ...managedCreation(), threadId: "20000000-0000-4000-8000-000000000004" },
    });
    gate.resolve();
    const results = await Promise.all([first, second, currentVersionAttempt]);
    expect(calls).toBe(1);
    expect(results.map((result) => result.status).sort()).toEqual([
      "confirmed",
      "refused",
      "refused",
    ]);
  });

  it("journals a designation and a proposal's decline with the paired device that asked as actor, and a local window's as the local user", async () => {
    const deviceId = "71000000-0000-4000-8000-0000000000d4";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const decidedBy = async (actor?: never) => {
      const { service, persistence } = fixture();
      const append = vi.spyOn(persistence.journal, "append");
      await service.execute(
        windowId,
        {
          kind: "designate-code-planner-thread",
          projectId: ids.project,
          threadId: ids.thread,
          expectedVersion: 0,
        },
        actor,
      );
      const proposed = service.propose(threadId, draft);
      if (proposed.status !== "proposed") throw new Error("expected a proposal");
      await service.resolveProposal(
        windowId,
        {
          kind: "decline-planner-work-proposal",
          proposalId: String(proposed.proposal.id),
          expectedVersion: 1,
        },
        undefined,
        actor,
      );
      return append.mock.calls.map(
        ([input]) =>
          (input as { events: ReadonlyArray<{ actor: { kind: string } }> }).events[0]?.actor,
      );
    };

    // The proposal between the two is the planner thread's agent's own.
    expect(await decidedBy(device)).toEqual([
      device,
      expect.objectContaining({ kind: "agent" }),
      device,
    ]);
    expect((await decidedBy()).map((actor) => actor?.kind)).toEqual([
      "local-user",
      "agent",
      "local-user",
    ]);
  });

  it("journals a pending proposal from the planner thread", async () => {
    const { service } = fixture();
    await designate(service);
    const outcome = service.propose(threadId, draft);
    expect(outcome.status).toBe("proposed");
    const view = service.readView(windowId, ids.project);
    expect(view.proposals).toHaveLength(1);
    expect(view.proposals[0]?.proposal).toMatchObject({ status: "pending", title: draft.title });
  });

  it("refuses a proposal from a thread that is not the planner", () => {
    const { service } = fixture();
    const outcome = service.propose(threadId, draft);
    expect(outcome).toMatchObject({ status: "refused", reason: "no-planner-designated" });
  });

  it("creates the confirmed thread through the ordinary creation command path", async () => {
    const { service, created } = fixture();
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("expected a proposal");
    const outcome = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(outcome.status).toBe("confirmed");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: THREAD_COMMAND.checkout.createManaged });
    const view = service.readView(windowId, ids.project);
    expect(view.proposals[0]?.proposal).toMatchObject({
      status: "confirmed",
      createdThreadId: ids.otherThread,
    });
  });

  it("asks for the confirmed thread to start marked when the planner thread is marked", async () => {
    for (const marked of [true, false]) {
      const { service, contexts } = fixture({
        isMarkedWithOutsideContent: (id) => marked && id === ids.thread,
      });
      await designate(service);
      const proposed = service.propose(threadId, draft);
      if (proposed.status !== "proposed") throw new Error("expected a proposal");
      await service.resolveProposal(windowId, {
        kind: "confirm-planner-work-proposal",
        proposalId: String(proposed.proposal.id),
        expectedVersion: 1,
        creation: managedCreation(),
      });
      expect(contexts).toEqual([
        marked
          ? {
              inheritedMark: {
                sourceLabel: "planner-proposal",
                contentReference: `planner-proposal-${ids.thread}-${String(proposed.proposal.id)}`,
              },
            }
          : {},
      ]);
    }
  });

  it("records a designated planner's start as a proposal whose confirmed thread is the planner's worker", async () => {
    const { service, contexts } = fixture();
    expect(service.proposeForCoordinator(threadId, draft)).toMatchObject({ status: "refused" });
    await designate(service);
    const proposed = service.proposeForCoordinator(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("expected a proposal");
    expect(proposed.proposal).toMatchObject({ fromCoordinator: true, plannerThreadId: threadId });
    const outcome = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(outcome.status).toBe("confirmed");
    expect(contexts).toEqual([{ coordinatorThreadId: threadId }]);
  });

  it("creates nothing when the user declines", async () => {
    const { service, created } = fixture();
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("expected a proposal");
    const outcome = await service.resolveProposal(windowId, {
      kind: "decline-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
    });
    expect(outcome.status).toBe("declined");
    expect(created).toHaveLength(0);
  });

  it("refuses to confirm a proposal into a different Project than it was proposed for", async () => {
    const { service, created } = fixture();
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("expected a proposal");
    const outcome = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
      creation: managedCreation({ projectId: ids.otherProject }),
    });
    expect(outcome).toMatchObject({ status: "refused", reason: "creation-project-mismatch" });
    expect(created).toHaveLength(0);
  });

  it("refuses to resolve a proposal twice", async () => {
    const { service } = fixture();
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("expected a proposal");
    await service.resolveProposal(windowId, {
      kind: "decline-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
    });
    const outcome = await service.resolveProposal(windowId, {
      kind: "decline-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 2,
    });
    expect(outcome).toMatchObject({ status: "refused", reason: "proposal-not-pending" });
  });

  it("leaves the proposal pending when the creation path itself fails", async () => {
    const { service } = fixture({
      createThread: async () => {
        throw new Error("worktree creation failed");
      },
    });
    await designate(service);
    const proposed = service.propose(threadId, draft);
    if (proposed.status !== "proposed") throw new Error("expected a proposal");
    await expect(
      service.resolveProposal(windowId, {
        kind: "confirm-planner-work-proposal",
        proposalId: String(proposed.proposal.id),
        expectedVersion: 1,
        creation: managedCreation(),
      }),
    ).rejects.toThrow();
    const view = service.readView(windowId, ids.project);
    expect(view.proposals[0]?.proposal.status).toBe("pending");
  });

  it("forwards proposed model option values when confirming a coordinator proposal on the proposed model and omits them when another model is chosen", async () => {
    const { service, created } = fixture();
    await designate(service);
    const sameModel = service.proposeForCoordinator(threadId, draft, {
      providerInstanceId: ids.provider as never,
      modelId: "model-1" as never,
      modelOptionValues: { thought_level: "high", fast: "false" },
      executionPolicy: "approval-gated",
    });
    if (sameModel.status !== "proposed") throw new Error("expected coordinator proposal");
    const confirmedSame = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(sameModel.proposal.id),
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(confirmedSame.status).toBe("confirmed");
    expect(created[0]).toMatchObject({
      kind: THREAD_COMMAND.checkout.createManaged,
      providerInstanceId: ids.provider,
      modelId: "model-1",
      modelOptionValues: { thought_level: "high", fast: "false" },
    });

    const differentModel = service.proposeForCoordinator(threadId, draft, {
      providerInstanceId: ids.provider as never,
      modelId: "model-1" as never,
      modelOptionValues: { thought_level: "high" },
      executionPolicy: "approval-gated",
    });
    if (differentModel.status !== "proposed") throw new Error("expected second proposal");
    const confirmedOther = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(differentModel.proposal.id),
      expectedVersion: 1,
      creation: {
        ...managedCreation(),
        threadId: "20000000-0000-4000-8000-000000000099",
        modelId: "model-2",
      },
    });
    expect(confirmedOther.status).toBe("confirmed");
    expect(
      created[1]?.kind === THREAD_COMMAND.checkout.createManaged
        ? created[1].modelOptionValues
        : undefined,
    ).toBeUndefined();
  });

  it("refuses approving a dependency-bearing proposal until prerequisites settle, then branches from the dependency when baseFromDependency is set", async () => {
    const { service, created, createdThreads } = fixture();
    await designate(service);
    const depId = "20000000-0000-4000-8000-000000000055";
    const depBranch = "octant/prereq-worker";
    const prereq = {
      id: decodeThreadId(depId),
      projectId: decodeProjectId(ids.project),
      coordinatorThreadId: decodeThreadId(ids.thread),
      lifecycle: "active",
      deliveryTarget: {
        branchIntent: depBranch,
        remoteName: "origin",
        proposedBaseRepository: "origin",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: now,
      },
      title: "Prereq worker",
    } as unknown as ThreadWithCheckout;
    createdThreads.set(depId, prereq);

    const proposed = service.proposeForCoordinator(threadId, draft, {
      providerInstanceId: ids.provider as never,
      modelId: "model-1" as never,
      executionPolicy: "approval-gated",
      after: [depId],
      baseFromDependency: true,
    });
    if (proposed.status !== "proposed") throw new Error("expected coordinator proposal");

    // While prerequisite is still active and unsettled, approval is refused without creating a thread.
    const refused = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(refused).toMatchObject({
      status: "refused",
      reason: "creation-not-started",
    });
    expect(created).toHaveLength(0);

    // Once the prerequisite settles, approval creates the managed worktree branched from the dependency.
    createdThreads.set(depId, {
      ...prereq,
      completedAt: now,
    } as unknown as ThreadWithCheckout);
    const confirmed = await service.resolveProposal(windowId, {
      kind: "confirm-planner-work-proposal",
      proposalId: String(proposed.proposal.id),
      expectedVersion: 1,
      creation: managedCreation(),
    });
    expect(confirmed.status).toBe("confirmed");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      kind: THREAD_COMMAND.checkout.createManaged,
      sourceBranch: depBranch,
      startFromOrigin: false,
    });
  });
});
