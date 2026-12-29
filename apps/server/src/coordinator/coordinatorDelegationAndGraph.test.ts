import {
  decodeCodePlannerProposalOutcome,
  decodeProjectId,
  decodeThreadId,
  decodeThreadWithCheckout,
  decodeWindowId,
  type CheckoutPlannerThreadCreation,
  type CheckoutThreadCommand,
  type Project,
  type ProjectId,
  type ThreadId,
  type ThreadWithCheckout,
  type WindowId,
} from "@octant/contracts";
import { THREAD_COMMAND, THREAD_HEADERS } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodePlannerService } from "../checkout/codePlannerService";
import { createCheckoutThreadRouteHandler } from "../checkoutThreadRoutes";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import { DeviceId, RemoteSessionId, decodeStableHostId } from "@octant/contracts/remote-access";
import { Schema } from "effect";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import type { PersistenceService } from "../persistence/persistenceService";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import { CoordinatorService } from "./coordinatorService";
import { createCoordinatorStagedStartJournal } from "./coordinatorStagedJournal";

const NOW = "2026-12-29T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000001");
const RESTRICTED_PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000009");
const COORD_ID = decodeThreadId("20000000-0000-4000-8000-000000000001");
const BUILD_ID = decodeThreadId("20000000-0000-4000-8000-000000000010");
const SITE_ID = decodeThreadId("20000000-0000-4000-8000-000000000011");
const NOTES_ID = decodeThreadId("20000000-0000-4000-8000-000000000012");
const UNRELATED_ID = decodeThreadId("20000000-0000-4000-8000-000000000013");
const ARCHIVED_ID = decodeThreadId("20000000-0000-4000-8000-000000000014");
const PROVIDER_A = "50000000-0000-4000-8000-000000000001";
const PROVIDER_B = "50000000-0000-4000-8000-000000000002";
const CHECKOUT_ID = "30000000-0000-4000-8000-000000000001";
const BINDING_ID = "70000000-0000-4000-8000-000000000001";
const WINDOW_ID = decodeWindowId("60000000-0000-4000-8000-000000000001");

const tempDirs: string[] = [];
const openConns: SqliteConnection[] = [];

afterEach(() => {
  for (const conn of openConns.splice(0)) conn.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function createDb(): { readonly connection: SqliteConnection; readonly journal: Journal } {
  const dir = mkdtempSync(join(tmpdir(), "octant-delegation-graph-"));
  tempDirs.push(dir);
  const connection = openSqlite(join(dir, "events.sqlite3"));
  openConns.push(connection);
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => NOW,
  });
  return { connection, journal };
}

function makeThread(id: ThreadId, overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: PROJECT_ID,
    bindingRevisionId: BINDING_ID,
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: CHECKOUT_ID,
    title: "Worker",
    lifecycle: "active",
    providerInstanceId: PROVIDER_A,
    modelId: "claude-sonnet-4-6",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "octant/worker",
      remoteName: "origin",
      proposedBaseRepository: "octo/release",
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

function makeCreationCommand(threadId: string, title: string): CheckoutPlannerThreadCreation {
  return {
    kind: THREAD_COMMAND.checkout.createManaged,
    threadId,
    projectId: PROJECT_ID,
    bindingRevisionId: BINDING_ID,
    title,
    providerInstanceId: PROVIDER_A,
    modelId: "claude-sonnet-4-6",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: `octant/${threadId.slice(0, 8)}`,
      remoteName: "origin",
      proposedBaseRepository: "octo/release",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: NOW,
    },
    sourceBranch: "main",
    startFromOrigin: false,
  } as unknown as CheckoutPlannerThreadCreation;
}

describe("CodePlannerService delegation preview edits, holds, queueing, and host validation", () => {
  it("versions edits, rejects stale revisions and incompatible Strict edits, persists holds, and queues dependent proposals without creating threads", async () => {
    const { connection, journal } = createDb();
    const project = {
      id: PROJECT_ID,
      type: "code",
      lifecycle: "active",
      name: "Release 2.0",
    } as unknown as Project;
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0 Coordinator",
      coordinator: true,
      executionPolicy: "auto-accept-edits",
    });
    const threads = new Map<string, ThreadWithCheckout>([[String(COORD_ID), coordinator]]);
    const persistence = {
      connection,
      journal,
      readProject: (id: ProjectId) => (String(id) === String(PROJECT_ID) ? project : undefined),
      readThreadWithCheckout: (id: ThreadId) => threads.get(String(id)),
      readThreadsWithCheckout: () => [...threads.values()],
    } as unknown as PersistenceService;

    const createdCommands: CheckoutPlannerThreadCreation[] = [];
    const queuedStarts: Array<{
      readonly proposalId: string;
      readonly after: ReadonlyArray<string>;
    }> = [];

    const service = new CodePlannerService({
      persistence,
      clock: () => NOW,
      uuid: () => randomUUID(),
      canAccessProject: () => true,
      isMarkedWithOutsideContent: () => false,
      createThread: async (_windowId, command) => {
        createdCommands.push(command);
        const createdId =
          command.kind === THREAD_COMMAND.checkout.createManaged
            ? command.threadId
            : command.thread.id;
        const createdTitle =
          command.kind === THREAD_COMMAND.checkout.createManaged
            ? command.title
            : command.thread.title;
        const created = makeThread(decodeThreadId(String(createdId)), {
          title: createdTitle,
          coordinatorThreadId: COORD_ID,
        });
        threads.set(String(created.id), created);
        return { kind: "managed-thread-created", thread: created } as never;
      },
      validateProposalForHost: (input) => {
        if (
          input.executionPolicy === "plan" &&
          input.strict === true &&
          input.proposal.workerOptions?.task !== "review"
        ) {
          return {
            status: "refused",
            reason: "incompatible-access",
            message: "Strict read-only cannot edit files for this assignment.",
          };
        }
        if (input.modelId === "unavailable-model") {
          return {
            status: "refused",
            reason: "model-unavailable",
            message: "Selected model is unavailable right now.",
          };
        }
        return { status: "ok", modelName: String(input.modelId ?? "claude-sonnet-4-6") };
      },
      queueStagedProposal: (input) => {
        const after = (input.proposal.workerOptions?.after ?? []).map(String);
        queuedStarts.push({ proposalId: String(input.proposal.id), after });
        return {
          status: "queued",
          stagedStartId: "90000000-0000-4000-8000-000000000001",
          waitingFor: after,
        };
      },
    });

    const editProposal = service.proposeForCoordinator(
      COORD_ID,
      {
        title: "Update site",
        intent: "Update landing page for Release 2.0.",
      },
      {
        task: "feature",
        size: "normal",
        providerInstanceId: PROVIDER_A,
        modelId: "claude-opus-4-6",
        modelName: "Claude Opus 4.6",
        executionPolicy: "approval-gated",
      },
    );
    expect(editProposal.status).toBe("proposed");
    if (editProposal.status !== "proposed") return;

    const reviewProposal = service.proposeForCoordinator(
      COORD_ID,
      {
        title: "Read-only release review",
        intent: "Review site changes read-only.",
      },
      {
        task: "review",
        executionPolicy: "plan",
        strict: true,
        after: [String(editProposal.proposal.id)],
      },
    );
    expect(reviewProposal.status).toBe("proposed");
    if (reviewProposal.status !== "proposed") return;

    const initialEditEntry = service
      .readView(WINDOW_ID, PROJECT_ID)
      .proposals.find((entry) => String(entry.proposal.id) === String(editProposal.proposal.id));
    expect(initialEditEntry).toBeDefined();
    if (initialEditEntry === undefined) return;

    // 1. Incompatible Strict read-only edit on an editing task is refused before saving.
    const badStrict = decodeCodePlannerProposalOutcome(
      await service.resolveProposal(WINDOW_ID, {
        kind: "edit-planner-work-proposal",
        proposalId: editProposal.proposal.id,
        expectedVersion: initialEditEntry.proposalVersion,
        executionPolicy: "plan",
        strict: true,
      }),
    );
    expect(badStrict.status).toBe("refused");
    if (badStrict.status === "refused") expect(badStrict.reason).toBe("incompatible-access");

    // 2. Unavailable model is refused before approval.
    const badModel = decodeCodePlannerProposalOutcome(
      await service.resolveProposal(WINDOW_ID, {
        kind: "edit-planner-work-proposal",
        proposalId: editProposal.proposal.id,
        expectedVersion: initialEditEntry.proposalVersion,
        providerInstanceId: PROVIDER_A as never,
        modelId: "unavailable-model" as never,
      }),
    );
    expect(badModel.status).toBe("refused");
    if (badModel.status === "refused") expect(badModel.reason).toBe("model-unavailable");

    // 3. Valid model change bumps revision; stale old version is refused.
    const edited = decodeCodePlannerProposalOutcome(
      await service.resolveProposal(WINDOW_ID, {
        kind: "edit-planner-work-proposal",
        proposalId: editProposal.proposal.id,
        expectedVersion: initialEditEntry.proposalVersion,
        providerInstanceId: PROVIDER_A as never,
        modelId: "claude-sonnet-4-6" as never,
      }),
    );
    expect(edited.status).toBe("updated");

    const staleAttempt = decodeCodePlannerProposalOutcome(
      await service.resolveProposal(WINDOW_ID, {
        kind: "hold-planner-work-proposal",
        proposalId: editProposal.proposal.id,
        expectedVersion: initialEditEntry.proposalVersion, // stale!
      }),
    );
    expect(staleAttempt.status).toBe("refused");
    if (staleAttempt.status === "refused") expect(staleAttempt.reason).toBe("proposal-changed");

    // 4. Hold blocks confirmation until resumed.
    const afterEditView = service.readView(WINDOW_ID, PROJECT_ID);
    const editEntry = afterEditView.proposals.find(
      (entry) => String(entry.proposal.id) === String(editProposal.proposal.id),
    );
    expect(editEntry).toBeDefined();
    if (editEntry === undefined) return;

    const held = await service.resolveProposal(WINDOW_ID, {
      kind: "hold-planner-work-proposal",
      proposalId: editProposal.proposal.id,
      expectedVersion: editEntry.proposalVersion,
      reason: "Checking estimates",
    });
    expect(held.status).toBe("updated");

    const heldView = service.readView(WINDOW_ID, PROJECT_ID);
    const heldEntry = heldView.proposals.find(
      (entry) => String(entry.proposal.id) === String(editProposal.proposal.id),
    );
    expect(heldEntry?.proposal.held?.reason).toBe("Checking estimates");
    if (heldEntry === undefined) return;

    const confirmWhileHeld = await service.resolveProposal(WINDOW_ID, {
      kind: "confirm-planner-work-proposal",
      proposalId: editProposal.proposal.id,
      expectedVersion: heldEntry.proposalVersion,
      creation: makeCreationCommand(String(SITE_ID), "Update site"),
    });
    expect(confirmWhileHeld.status).toBe("refused");
    if (confirmWhileHeld.status === "refused")
      expect(confirmWhileHeld.reason).toBe("proposal-held");
    expect(createdCommands).toHaveLength(0);

    // 5. Resume allows confirmation; duplicate confirm is refused (no duplicate worker starts).
    const resumed = await service.resolveProposal(WINDOW_ID, {
      kind: "resume-planner-work-proposal",
      proposalId: editProposal.proposal.id,
      expectedVersion: heldEntry.proposalVersion,
    });
    expect(resumed.status).toBe("updated");

    const resumedEntry = service
      .readView(WINDOW_ID, PROJECT_ID)
      .proposals.find((entry) => String(entry.proposal.id) === String(editProposal.proposal.id));
    expect(resumedEntry?.proposal.held).toBeUndefined();
    if (resumedEntry === undefined) return;

    const confirmed = await service.resolveProposal(WINDOW_ID, {
      kind: "confirm-planner-work-proposal",
      proposalId: editProposal.proposal.id,
      expectedVersion: resumedEntry.proposalVersion,
      creation: makeCreationCommand(String(SITE_ID), "Update site"),
    });
    expect(confirmed.status).toBe("confirmed");
    expect(createdCommands).toHaveLength(1);

    const duplicateConfirm = await service.resolveProposal(WINDOW_ID, {
      kind: "confirm-planner-work-proposal",
      proposalId: editProposal.proposal.id,
      expectedVersion: (Number(resumedEntry.proposalVersion) + 1) as never,
      creation: makeCreationCommand(String(NOTES_ID), "Duplicate site"),
    });
    expect(duplicateConfirm.status).toBe("refused");
    expect(createdCommands).toHaveLength(1);

    // 6. Queue dependent review proposal without creating a thread yet.
    const reviewEntry = service
      .readView(WINDOW_ID, PROJECT_ID)
      .proposals.find((entry) => String(entry.proposal.id) === String(reviewProposal.proposal.id));
    if (reviewEntry === undefined) return;
    const queued = await service.resolveProposal(WINDOW_ID, {
      kind: "queue-planner-work-proposal",
      proposalId: reviewProposal.proposal.id,
      expectedVersion: reviewEntry.proposalVersion,
    });
    expect(queued.status).toBe("queued");
    expect(queuedStarts).toHaveLength(1);
    expect(createdCommands).toHaveLength(1); // still NO thread created for queued review!
  });
});

describe("CoordinatorService graph snapshot, restart recovery, fallback reviews, and route auth", () => {
  it("builds a read-only dependency graph, preserves staged history across restart, handles archived prerequisites, enforces exact PR/settlement evidence, and redacts restricted viewers", () => {
    const { connection, journal } = createDb();
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => NOW,
    });
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0",
      coordinator: true,
      coordinatorDoneWhen: {
        items: [
          {
            kind: "pull-request-checks-green",
            repositoryOwner: "octo",
            repositoryName: "site",
            number: 42,
          },
          {
            kind: "thread-done",
            threadId: NOTES_ID,
          },
        ],
      },
    });
    const buildWorker = makeThread(BUILD_ID, {
      title: "Build release candidate",
      coordinatorThreadId: COORD_ID,
      markedDoneAt: NOW,
    });
    const siteWorker = makeThread(SITE_ID, {
      title: "Update site",
      coordinatorThreadId: COORD_ID,
      coordinatorAfter: [BUILD_ID],
    });
    const notesWorker = makeThread(NOTES_ID, {
      title: "Draft release notes",
      coordinatorThreadId: COORD_ID,
      coordinatorAfter: [BUILD_ID],
    });
    const archivedWorker = makeThread(ARCHIVED_ID, {
      title: "Archived step",
      coordinatorThreadId: COORD_ID,
      lifecycle: "archived",
    });
    const unrelatedWorker = makeThread(UNRELATED_ID, {
      title: "Secret infra check",
      projectId: RESTRICTED_PROJECT_ID,
      coordinatorThreadId: COORD_ID,
    });

    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(BUILD_ID), buildWorker],
      [String(SITE_ID), siteWorker],
      [String(NOTES_ID), notesWorker],
      [String(ARCHIVED_ID), archivedWorker],
      [String(UNRELATED_ID), unrelatedWorker],
    ]);

    const executeCodeSpy = vi.fn(async (_window: WindowId, _cmd: CheckoutThreadCommand) => ({
      kind: "branches-listed" as const,
      branches: ["main"],
    }));
    const sendTurnSpy = vi.fn(async () => ({ status: "started" as const, operationId: "op-2" }));

    const headSha = "a".repeat(40);
    const staleSha = "b".repeat(40);

    const makeService = () =>
      new CoordinatorService({
        now: () => NOW_MS,
        uuid: () => randomUUID(),
        readThread: (id: string) => threads.get(id),
        readThreads: () => [...threads.values()],
        readProject: (id: ProjectId) =>
          String(id) === String(PROJECT_ID)
            ? ({
                id: PROJECT_ID,
                name: "Release 2.0",
                type: "code",
                lifecycle: "active",
              } as Project)
            : ({
                id: RESTRICTED_PROJECT_ID,
                name: "Secret Infra",
                type: "code",
                lifecycle: "active",
              } as Project),
        readSettings: () => ({ coordinatorStarting: "propose-for-approval" }),
        isDesignatedPlanner: () => false,
        isMarked: () => false,
        isStrict: () => false,
        threadActivity: (id: string) => ({
          state: id === String(BUILD_ID) ? "idle" : "working",
          latestTurn: undefined,
        }),
        providerKnown: () => true,
        executeCode: executeCodeSpy as never,
        sendTurn: sendTurnSpy as never,
        proposeWorker: () => ({ status: "proposed" as const }),
        stagedStarts,
        workerPullRequestHead: (id: string) =>
          id === String(SITE_ID)
            ? {
                repositoryOwner: "octo",
                repositoryName: "site",
                number: 42,
                state: "open" as const,
                headSha,
                checksHeadSha: staleSha,
                checks: "passing" as const,
              }
            : undefined,
        workerSpend: () =>
          new Map([[String(BUILD_ID), { kind: "provider-recorded" as const, amountUsd: 0.44 }]]),
        providerModels: () => [
          {
            providerInstanceId: PROVIDER_A as never,
            displayName: "Anthropic",
            driverKind: "anthropic",
            models: [{ id: "claude-sonnet-4-6" as never, displayName: "Claude Sonnet 4.6" }],
          },
          {
            providerInstanceId: PROVIDER_B as never,
            displayName: "OpenAI",
            driverKind: "openai",
            models: [{ id: "gpt-5" as never, displayName: "GPT-5" }],
          },
        ],
      } as never);

    const service1 = makeService();
    const reviewProposalId = "80000000-0000-4000-8000-000000000099";
    const queued = service1.queueApprovedProposalStart({
      windowId: WINDOW_ID,
      after: [String(SITE_ID), String(NOTES_ID)],
      proposal: {
        id: reviewProposalId as never,
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        fromCoordinator: true,
        title: "Read-only release review",
        intent: "Review both edits.",
        status: "pending",
        proposedAt: NOW as never,
        workerOptions: {
          task: "review",
          executionPolicy: "plan",
          strict: true,
          providerInstanceId: PROVIDER_B as never,
          modelId: "gpt-5" as never,
          modelName: "GPT-5",
          after: [SITE_ID, NOTES_ID],
        },
      },
    });
    expect(queued.status).toBe("queued");

    // Simulate restart by creating a brand new CoordinatorService over the same SQLite journal!
    const service2 = makeService();
    const snapshot = service2.workspaceGraphSnapshot(String(COORD_ID), {
      canViewProject: (projectId) => String(projectId) === String(PROJECT_ID),
    });

    // Strictly read-only: zero work or checkouts triggered.
    expect(executeCodeSpy).not.toHaveBeenCalled();
    expect(sendTurnSpy).not.toHaveBeenCalled();

    expect(snapshot).toBeDefined();
    if (snapshot === undefined) return;

    // Split & join edges recorded faithfully across restart; unrelated worker has zero inferred edges.
    expect(snapshot.edges).toEqual(
      expect.arrayContaining([
        { fromId: String(BUILD_ID), toId: String(SITE_ID), kind: "prerequisite" },
        { fromId: String(BUILD_ID), toId: String(NOTES_ID), kind: "prerequisite" },
        { fromId: String(SITE_ID), toId: reviewProposalId, kind: "prerequisite" },
        { fromId: String(NOTES_ID), toId: reviewProposalId, kind: "prerequisite" },
      ]),
    );
    expect(
      snapshot.edges.some(
        (e) => e.fromId === String(UNRELATED_ID) || e.toId === String(UNRELATED_ID),
      ),
    ).toBe(false);

    // Queued review has NO worker thread yet and waits on missing prerequisites.
    const reviewNode = snapshot.nodes.find((n) => n.assignmentId === reviewProposalId);
    expect(reviewNode?.kind).toBe("queued");
    expect(reviewNode?.threadId).toBeUndefined();
    expect(reviewNode?.waitingReason?.kind).toBe("missing-prerequisites");

    // Restricted destination is redacted for this viewer.
    const restrictedNode = snapshot.nodes.find((n) => n.assignmentId === String(UNRELATED_ID));
    expect(restrictedNode?.restricted).toBe(true);
    expect(restrictedNode?.destination.projectName).toBe("Restricted destination");
    expect(restrictedNode?.threadId).toBeUndefined();

    // Earlier spend keeps provider-reported cost separate from unpriced work.
    expect(snapshot.earlierSpend.reportedUsd).toBe(0.44);
    expect(snapshot.earlierSpend.reportedWorkerCount).toBe(1);

    // Done when is separate from edges: stale check revision CANNOT clear blocker, notes awaits settlement.
    expect(snapshot.doneWhen).toHaveLength(2);
    const prCondition = snapshot.doneWhen.find((item) => item.kind === "pull-request-checks-green");
    expect(prCondition?.met).toBe(false);
    expect(prCondition?.staleRevision).toBe(true);
    const notesCondition = snapshot.doneWhen.find((item) => item.kind === "thread-done");
    expect(notesCondition?.met).toBe(false);
    expect(notesCondition?.settled).toBe(false);
  });

  it("enforces window/person authorization on /api/code/coordinator/graph and /api/code/coordinator/fallback/commands", async () => {
    const authority = new WindowAuthorityStore();
    const capability = `${"B".repeat(42)}A`;
    authority.register({ windowId: WINDOW_ID, capability, now: Date.now() });

    const readCoordinatorGraph = vi.fn(async () => ({
      coordinatorThreadId: COORD_ID,
      projectId: PROJECT_ID,
      startingMode: "propose-for-approval" as const,
      observedAt: NOW,
      earlierSpend: {
        reportedWorkerCount: 0,
        apiEquivalentWorkerCount: 0,
        unpricedWorkerCount: 0,
        currency: "USD" as const,
      },
      nodes: [],
      edges: [],
      fallbackReviews: [],
      doneWhen: [],
      automaticRecords: [],
    }));
    const executeCoordinatorFallback = vi.fn(async () => ({
      status: "refused" as const,
      reason: "fallback-not-found" as const,
      message: "No fallback review found.",
    }));

    const handler = createCheckoutThreadRouteHandler({
      windowAuthorityStore: authority,
      service: {
        readCoordinatorGraph,
        executeCoordinatorFallback,
      } as never,
    });

    // Authorized local window can read the graph (GET).
    const okGraph = await handler(
      new Request(
        `http://127.0.0.1/api/code/coordinator/graph?coordinatorThreadId=${String(COORD_ID)}`,
        {
          method: "GET",
          headers: {
            "x-octant-window-capability": capability,
          },
        },
      ),
    );
    expect(okGraph?.status).toBe(200);
    expect(readCoordinatorGraph).toHaveBeenCalledTimes(1);

    // Unauthenticated request is refused (401/403).
    const unauthGraph = await handler(
      new Request(
        `http://127.0.0.1/api/code/coordinator/graph?coordinatorThreadId=${String(COORD_ID)}`,
        {
          method: "GET",
        },
      ),
    );
    expect(unauthGraph?.status).toBe(401);

    // Person-only local window can submit fallback command.
    const personReq = new Request("http://127.0.0.1/api/code/coordinator/fallback/commands", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": capability,
      },
      body: JSON.stringify({
        kind: "decline-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: "90000000-0000-4000-8000-000000000009",
        expectedVersion: 1,
      }),
    });
    const okFallback = await handler(personReq);
    expect(okFallback?.status).toBe(200);
    expect(executeCoordinatorFallback).toHaveBeenCalledTimes(1);

    // Agent-origin principal is refused on fallback approval commands.
    const agentPrincipal = createRemoteDevicePrincipal({
      hostId: decodeStableHostId("00000000-0000-4000-8000-000000000914"),
      deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-000000000915"),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)("00000000-0000-4000-8000-000000000916"),
      credentialGeneration: 1,
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      admittedBy: "host-person",
      origin: AGENT_ACCESS_ORIGIN,
    });
    const agentReq = new Request("http://127.0.0.1/api/code/coordinator/fallback/commands", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": capability,
      },
      body: JSON.stringify({
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: "90000000-0000-4000-8000-000000000009",
        expectedVersion: 1,
      }),
    });
    bindPrincipalRouteContext(agentReq, {
      principal: agentPrincipal,
      scopeId: WINDOW_ID,
    });
    const deniedFallback = await handler(agentReq);
    expect(deniedFallback?.status).toBeGreaterThanOrEqual(401);
    expect(executeCoordinatorFallback).toHaveBeenCalledTimes(1);
  });

  it("creates a versioned first-turn fallback review when replacement asks first, approves once, and suppresses duplicates while running", async () => {
    const { connection, journal } = createDb();
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => NOW,
    });
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0",
      coordinator: true,
      executionPolicy: "auto-accept-edits",
    });
    const threads = new Map<string, ThreadWithCheckout>([[String(COORD_ID), coordinator]]);
    let turnCount = 0;
    const startedTurns: Array<{ readonly threadId: string; readonly prompt: string }> = [];
    const movedModels: Array<{ readonly threadId: string; readonly modelId: string }> = [];
    let latestWorkerTurn: Record<string, unknown> | undefined;
    let workerState: "working" | "waiting-for-person" | "idle" = "working";

    let firstTurnFailed = false;
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => ({
        coordinatorStarting: "start-without-asking",
      }),
      readRoles: () => ({
        host: {
          slots: [
            {
              id: "default",
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: PROVIDER_A,
                  modelId: "gpt-5",
                },
              ],
            },
            {
              id: "deep",
              askBeforeUsing: true,
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: PROVIDER_B,
                  modelId: "claude-opus-4-6",
                },
              ],
            },
          ],
        },
      }),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: (id: string) =>
        id === String(COORD_ID)
          ? { state: "idle", latestTurn: undefined }
          : { state: workerState, latestTurn: latestWorkerTurn as never },
      firstTurnFailedBeforeWork: () => firstTurnFailed,
      providerKnown: () => true,
      candidateFacts: (
        _project: Project,
        candidate: { readonly providerInstanceId: string; readonly modelId: string },
      ) => ({
        label: String(candidate.modelId) === "gpt-5" ? "GPT-5" : "Claude Opus 4.6",
        providerName: String(candidate.providerInstanceId) === PROVIDER_A ? "OpenAI" : "Anthropic",
        providerKind: String(candidate.providerInstanceId) === PROVIDER_A ? "openai" : "anthropic",
        allowed: true,
        toolsVerified: true,
        readsImages: true,
      }),
      executeCode: async (_windowId: WindowId, command: CheckoutThreadCommand) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            projectId: PROJECT_ID,
            bindingRevisionId: BINDING_ID,
            branches: ["main"],
          } as never;
        }
        if (command.kind === THREAD_COMMAND.checkout.createManaged) {
          const created = makeThread(decodeThreadId(String(command.threadId)), {
            title: command.title,
            coordinatorThreadId: COORD_ID,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
          });
          threads.set(String(created.id), created);
          return { kind: "managed-thread-created", thread: created } as never;
        }
        return { kind: "branches-listed", branches: ["main"] } as never;
      },
      startHostTurn: async (threadId: ThreadId, prompt: string) => {
        turnCount += 1;
        startedTurns.push({ threadId: String(threadId), prompt });
        return { status: "started", operationId: `op-${String(turnCount)}` };
      },
      moveWorkerToModel: async (
        worker: ThreadWithCheckout,
        candidate: { readonly providerInstanceId: string; readonly modelId: string },
      ) => {
        movedModels.push({ threadId: String(worker.id), modelId: String(candidate.modelId) });
        const updated = {
          ...worker,
          providerInstanceId:
            candidate.providerInstanceId as ThreadWithCheckout["providerInstanceId"],
          modelId: candidate.modelId as ThreadWithCheckout["modelId"],
        };
        threads.set(String(worker.id), updated);
        return "moved";
      },
      proposeWorker: () => ({ status: "proposed" as const }),
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    } as never);

    // Start worker on gpt-5 (default role)
    const started = await service.start({
      callerThreadId: String(COORD_ID),
      windowId: WINDOW_ID,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Update site",
        prompt: "Update Release 2.0 site copy.",
        task: "feature",
        size: "normal",
      },
    });
    expect(started).toEqual({
      isError: false,
      result: expect.objectContaining({ status: "started" }),
    });
    const worker = [...threads.values()].find((t) => String(t.id) !== String(COORD_ID));
    expect(worker).toBeDefined();
    if (worker === undefined) return;

    // Simulate first-turn availability failure before any output/tool call/edits.
    workerState = "idle";
    firstTurnFailed = true;
    latestWorkerTurn = {
      id: "op-1",
      failed: true,
    };
    await service.sweep();

    const reviews = service.fallbackReviewsOf(String(COORD_ID));
    expect(reviews).toHaveLength(1);
    const review = reviews[0];
    expect(review?.status).toBe("pending");
    expect(review?.proposedModelId).toBe("claude-opus-4-6");
    expect(review?.costEstimate.kind).toBe("estimated");
    if (review === undefined) return;

    // Stale version is refused before starting.
    const stale = await service.resolveFallbackReview(String(COORD_ID), {
      kind: "approve-first-turn-fallback",
      coordinatorThreadId: COORD_ID,
      fallbackId: review.fallbackId,
      expectedVersion: 99 as never,
    });
    expect(stale.status).toBe("refused");
    if (stale.status === "refused") expect(stale.reason).toBe("fallback-changed");
    expect(movedModels).toHaveLength(0);

    // Approving moves the worker and starts the replacement turn once.
    const approved = await service.resolveFallbackReview(String(COORD_ID), {
      kind: "approve-first-turn-fallback",
      coordinatorThreadId: COORD_ID,
      fallbackId: review.fallbackId,
      expectedVersion: review.version,
    });
    expect(approved.status).toBe("started");
    expect(movedModels).toEqual([{ threadId: String(worker.id), modelId: "claude-opus-4-6" }]);
    expect(startedTurns).toHaveLength(2);

    // Re-approving while running suppresses duplicate start!
    const duplicate = await service.resolveFallbackReview(String(COORD_ID), {
      kind: "approve-first-turn-fallback",
      coordinatorThreadId: COORD_ID,
      fallbackId: review.fallbackId,
      expectedVersion: review.version,
    });
    expect(duplicate.status).toBe("already-running");
    expect(startedTurns).toHaveLength(2);
  });
});
