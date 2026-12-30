import {
  decodeCheckoutSettings,
  decodeCodePlannerProposalOutcome,
  decodeCodePlannerWorkProposal,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeThreadId,
  decodeThreadWithCheckout,
  decodeUtcTimestamp,
  decodeWindowId,
  type CheckoutPlannerThreadCreation,
  type CheckoutSettings,
  type CheckoutThreadCommand,
  type Project,
  type ProjectId,
  type ThreadId,
  type ThreadWithCheckout,
  type WindowId,
} from "@octant/contracts";
import { decodeCoordinatorWorkspaceGraphSnapshot } from "@octant/contracts/coordinator-delegation-graph";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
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
import {
  createCoordinatorStagedStartJournal,
  queuedStartsStanding,
} from "./coordinatorStagedJournal";
import { readCoordinatorWorkerSpend } from "./coordinatorWorkerSpend";

const NOW = decodeUtcTimestamp("2026-12-29T12:00:00.000Z");
const NOW_MS = Date.parse(NOW);
const PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000001");
const RESTRICTED_PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000009");
const COORD_ID = decodeThreadId("20000000-0000-4000-8000-000000000001");
const BUILD_ID = decodeThreadId("20000000-0000-4000-8000-000000000010");
const SITE_ID = decodeThreadId("20000000-0000-4000-8000-000000000011");
const NOTES_ID = decodeThreadId("20000000-0000-4000-8000-000000000012");
const UNRELATED_ID = decodeThreadId("20000000-0000-4000-8000-000000000013");
const ARCHIVED_ID = decodeThreadId("20000000-0000-4000-8000-000000000014");
const PROVIDER_A = decodeProviderInstanceId("50000000-0000-4000-8000-000000000001");
const PROVIDER_B = decodeProviderInstanceId("50000000-0000-4000-8000-000000000002");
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

function makeCheckoutSettings(
  coordinatorStarting: "propose-for-approval" | "start-without-asking" = "propose-for-approval",
): CheckoutSettings {
  return decodeCheckoutSettings({
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    coordinatorStarting,
    version: 1,
    updatedAt: NOW,
  });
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
  it("versions edits, rejects stale revisions and Plan on an editing assignment, persists holds, and queues dependent proposals without creating threads", async () => {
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
        if (input.executionPolicy === "plan" && input.proposal.workerOptions?.task !== "review") {
          return {
            status: "refused",
            reason: "incompatible-access",
            message: "Plan is read-only and cannot edit files for this assignment.",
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
        after: [String(editProposal.proposal.id)],
      },
    );
    expect(reviewProposal.status).toBe("proposed");
    if (reviewProposal.status !== "proposed") return;

    const initialEditEntry = service
      .readView(WINDOW_ID, PROJECT_ID)
      .proposals.find((entry) => String(entry.proposal.id) === String(editProposal.proposal.id));
    expect(initialEditEntry).toBeDefined();
    if (initialEditEntry === undefined) throw new Error("initialEditEntry is missing");

    // 1. Plan, the read-only level, on an editing task is refused before saving.
    const badPlan = decodeCodePlannerProposalOutcome(
      await service.resolveProposal(WINDOW_ID, {
        kind: "edit-planner-work-proposal",
        proposalId: editProposal.proposal.id,
        expectedVersion: initialEditEntry.proposalVersion,
        executionPolicy: "plan",
      }),
    );
    expect(badPlan.status).toBe("refused");
    if (badPlan.status === "refused") expect(badPlan.reason).toBe("incompatible-access");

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
    if (editEntry === undefined) throw new Error("editEntry is missing");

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
    if (heldEntry === undefined) throw new Error("heldEntry is missing");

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
    if (resumedEntry === undefined) throw new Error("resumedEntry is missing");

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
    if (reviewEntry === undefined) throw new Error("reviewEntry is missing");
    const queued = await service.resolveProposal(WINDOW_ID, {
      kind: "queue-planner-work-proposal",
      proposalId: reviewProposal.proposal.id,
      expectedVersion: reviewEntry.proposalVersion,
    });
    expect(queued.status).toBe("queued");
    expect(queuedStarts).toHaveLength(1);
    expect(createdCommands).toHaveLength(1); // still NO thread created for queued review!
  });

  /** A planner service with one coordinator and one worker the queue waits on. */
  function makeQueuedPlannerHarness(input?: { readonly cancelRefused?: boolean }) {
    const { connection, journal } = createDb();
    const project = {
      id: PROJECT_ID,
      type: "code",
      lifecycle: "active",
      name: "Release 2.0",
    } as unknown as Project;
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), makeThread(COORD_ID, { coordinator: true })],
      [String(BUILD_ID), makeThread(BUILD_ID, { coordinatorThreadId: COORD_ID })],
    ]);
    const persistence = {
      connection,
      journal,
      readProject: (id: ProjectId) => (String(id) === String(PROJECT_ID) ? project : undefined),
      readThreadWithCheckout: (id: ThreadId) => threads.get(String(id)),
      readThreadsWithCheckout: () => [...threads.values()],
    } as unknown as PersistenceService;
    const cancelled: string[] = [];
    const service = new CodePlannerService({
      persistence,
      clock: () => NOW,
      uuid: () => randomUUID(),
      canAccessProject: () => true,
      isMarkedWithOutsideContent: () => false,
      createThread: async () => {
        throw new Error("unused");
      },
      validateProposalForHost: () => ({ status: "ok" }),
      queueStagedProposal: (queueInput) => ({
        status: "queued",
        stagedStartId: queueInput.stagedStartId ?? "90000000-0000-4000-8000-000000000002",
        waitingFor: [...queueInput.after],
      }),
      cancelQueuedProposalStart: (proposal) => {
        if (input?.cancelRefused === true) {
          return {
            status: "refused",
            reason: "proposal-changed",
            message: "This assignment is starting now. Open its worker to stop it.",
          };
        }
        cancelled.push(String(proposal.id));
        return { status: "cancelled" };
      },
    });
    const entryOf = (proposalId: string) =>
      service
        .readView(WINDOW_ID, PROJECT_ID)
        .proposals.find((entry) => String(entry.proposal.id) === proposalId);
    const queueOne = async () => {
      const proposed = service.proposeForCoordinator(
        COORD_ID,
        { title: "Publish release notes", intent: "Write the notes once the build is done." },
        { task: "feature", executionPolicy: "approval-gated", after: [String(BUILD_ID)] },
      );
      if (proposed.status !== "proposed") throw new Error("not proposed");
      const proposalId = String(proposed.proposal.id);
      const pending = entryOf(proposalId);
      if (pending === undefined) throw new Error("no pending entry");
      const queued = await service.resolveProposal(WINDOW_ID, {
        kind: "queue-planner-work-proposal",
        proposalId: proposed.proposal.id,
        expectedVersion: pending.proposalVersion,
      });
      expect(queued.status).toBe("queued");
      return proposalId;
    };
    return { service, threads, cancelled, entryOf, queueOne };
  }

  it("lets a person decline a queued proposal and takes its start out of the queue", async () => {
    const harness = makeQueuedPlannerHarness();
    const proposalId = await harness.queueOne();
    const queued = harness.entryOf(proposalId);
    if (queued === undefined) throw new Error("queued is missing");

    const declined = decodeCodePlannerProposalOutcome(
      await harness.service.resolveProposal(WINDOW_ID, {
        kind: "decline-planner-work-proposal",
        proposalId: queued.proposal.id,
        expectedVersion: queued.proposalVersion,
      }),
    );
    expect(declined.status).toBe("declined");
    expect(harness.cancelled).toEqual([proposalId]);
    const after = harness.entryOf(proposalId)?.proposal;
    expect(after?.status).toBe("declined");
    expect(after).not.toHaveProperty("stagedStartId");
    expect(after).not.toHaveProperty("waitingFor");
  });

  it("keeps a queued proposal queued when its worker is already being created", async () => {
    const harness = makeQueuedPlannerHarness({ cancelRefused: true });
    const proposalId = await harness.queueOne();
    const queued = harness.entryOf(proposalId);
    if (queued === undefined) throw new Error("queued is missing");

    const refused = decodeCodePlannerProposalOutcome(
      await harness.service.resolveProposal(WINDOW_ID, {
        kind: "decline-planner-work-proposal",
        proposalId: queued.proposal.id,
        expectedVersion: queued.proposalVersion,
      }),
    );
    expect(refused.status).toBe("refused");
    expect(harness.entryOf(proposalId)?.proposal.status).toBe("queued");
  });

  it("records a queued proposal as confirmed once the host has started its worker", async () => {
    const harness = makeQueuedPlannerHarness();
    const proposalId = await harness.queueOne();
    const workerId = decodeThreadId(proposalId);
    harness.threads.set(proposalId, makeThread(workerId, { coordinatorThreadId: COORD_ID }));

    harness.service.markQueuedProposalStarted(proposalId, workerId);
    const started = harness.service.assignmentProposal(proposalId);
    expect(started?.status).toBe("confirmed");
    if (started?.status === "confirmed") expect(started.createdThreadId).toBe(workerId);
    expect(started).not.toHaveProperty("stagedStartId");

    // A second report changes nothing, and it can no longer be declined.
    harness.service.markQueuedProposalStarted(proposalId, workerId);
    const entry = harness.entryOf(proposalId);
    if (entry === undefined) throw new Error("entry is missing");
    const declineStarted = await harness.service.resolveProposal(WINDOW_ID, {
      kind: "decline-planner-work-proposal",
      proposalId: entry.proposal.id,
      expectedVersion: entry.proposalVersion,
    });
    expect(declineStarted.status).toBe("refused");
  });

  it("repairs a queued proposal whose worker exists when the host stopped before recording it", async () => {
    const harness = makeQueuedPlannerHarness();
    const proposalId = await harness.queueOne();
    // The worker of a queued start takes the proposal's id.
    harness.threads.set(
      proposalId,
      makeThread(decodeThreadId(proposalId), { coordinatorThreadId: COORD_ID }),
    );

    const repaired = harness.entryOf(proposalId)?.proposal;
    expect(repaired?.status).toBe("confirmed");
  });

  it("says a prerequisite is not done or was declined on a direct approval, never that it is unknown", async () => {
    const harness = makeQueuedPlannerHarness();
    const earlier = harness.service.proposeForCoordinator(
      COORD_ID,
      { title: "Build the importer", intent: "Build it." },
      { task: "feature", executionPolicy: "approval-gated" },
    );
    if (earlier.status !== "proposed") throw new Error("earlier work was not proposed");
    const later = harness.service.proposeForCoordinator(
      COORD_ID,
      { title: "Document the importer", intent: "Write it up once it is built." },
      {
        task: "feature",
        executionPolicy: "approval-gated",
        after: [String(earlier.proposal.id)],
      },
    );
    if (later.status !== "proposed") throw new Error("later work was not proposed");
    const laterId = String(later.proposal.id);
    const approveLater = async () => {
      const entry = harness.entryOf(laterId);
      if (entry === undefined) throw new Error("entry is missing");
      return harness.service.resolveProposal(WINDOW_ID, {
        kind: "confirm-planner-work-proposal",
        proposalId: entry.proposal.id,
        expectedVersion: entry.proposalVersion,
        creation: makeCreationCommand(randomUUID(), "Document the importer"),
      });
    };

    const waiting = await approveLater();
    if (waiting.status !== "refused") throw new Error("expected a refusal");
    expect(waiting.message).toContain("have not settled yet");

    const earlierEntry = harness.entryOf(String(earlier.proposal.id));
    if (earlierEntry === undefined) throw new Error("earlierEntry is missing");
    await harness.service.resolveProposal(WINDOW_ID, {
      kind: "decline-planner-work-proposal",
      proposalId: earlierEntry.proposal.id,
      expectedVersion: earlierEntry.proposalVersion,
    });
    const ended = await approveLater();
    if (ended.status !== "refused") throw new Error("expected a refusal");
    expect(ended.message).toContain('"Build the importer"');
    expect(ended.message).toContain("was declined, so work cannot run after it");
    expect(`${waiting.message} ${ended.message}`).not.toContain("unknown");
  });

  it("refuses a decline from a view that has not refreshed once the worker exists", async () => {
    const harness = makeQueuedPlannerHarness();
    const proposalId = await harness.queueOne();
    // The view was read while the proposal was still queued.
    const stale = harness.entryOf(proposalId);
    if (stale === undefined) throw new Error("stale is missing");
    harness.threads.set(
      proposalId,
      makeThread(decodeThreadId(proposalId), { coordinatorThreadId: COORD_ID }),
    );

    const refused = await harness.service.resolveProposal(WINDOW_ID, {
      kind: "decline-planner-work-proposal",
      proposalId: stale.proposal.id,
      expectedVersion: stale.proposalVersion,
    });
    expect(refused.status).toBe("refused");
    // The start was never taken out of the queue, and the record follows the worker.
    expect(harness.cancelled).toEqual([]);
    expect(harness.service.assignmentProposal(proposalId)?.status).toBe("confirmed");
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
        readSettings: () => makeCheckoutSettings("propose-for-approval"),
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
    if (snapshot === undefined) throw new Error("snapshot is missing");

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
    // The host has not read the forge. The saved row's check summary and
    // revisions are not a required-checks verdict, so nothing is claimed.
    expect(prCondition?.statusReason).toMatch(/not been read from the forge/i);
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
    if (worker === undefined) throw new Error("worker is missing");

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
    // The offer names the model and the reason for consent. It states no cost:
    // nothing recorded supports a figure for a turn that has not run.
    expect(review).not.toHaveProperty("costEstimate");
    if (review === undefined) throw new Error("review is missing");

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

  it("preserves Plan read-only access, role routing, review target, and modelOptionValues through queued proposal dispatch, and stamps no Strict on the worker", async () => {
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
      strict: true,
    });
    const buildWorker = makeThread(BUILD_ID, {
      title: "Build release candidate",
      coordinatorThreadId: COORD_ID,
      providerInstanceId: PROVIDER_A,
      modelId: "gpt-5" as never,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(BUILD_ID), buildWorker],
    ]);
    const createdCommands: Array<
      Extract<
        CheckoutThreadCommand,
        { readonly kind: typeof THREAD_COMMAND.checkout.createManaged }
      >
    > = [];
    const createdContexts: Array<Record<string, unknown>> = [];
    const proposals = new Map<
      string,
      { proposal: ReturnType<typeof decodeCodePlannerWorkProposal>; proposalVersion: number }
    >();
    const proposalId = "50000000-0000-4000-8000-000000000071";
    const reviewProposal = decodeCodePlannerWorkProposal({
      id: proposalId,
      projectId: PROJECT_ID,
      plannerThreadId: COORD_ID,
      title: "Independent review",
      intent: "Review the release build without editing files.",
      fromCoordinator: true,
      status: "queued",
      proposedAt: NOW,
      resolvedAt: NOW,
      stagedStartId: "90000000-0000-4000-8000-000000000071",
      waitingFor: [String(BUILD_ID)],
      workerOptions: {
        providerInstanceId: PROVIDER_B,
        modelId: "claude-sonnet-4-6",
        modelName: "Claude Sonnet 4.6",
        modelOptionValues: { reasoningEffort: "high" },
        executionPolicy: "plan",
        task: "review",
        size: "normal",
        reviews: `${String(BUILD_ID)}@${String(PROJECT_ID)}`,
        reviewedProviderKind: "openai",
        choice: {
          role: "slow",
          rank: "main",
          reviewedProviderKind: "openai",
        },
        after: [String(BUILD_ID)],
      },
    });
    proposals.set(proposalId, { proposal: reviewProposal, proposalVersion: 2 });

    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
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
              id: "slow",
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: PROVIDER_B,
                  modelId: "claude-sonnet-4-6",
                },
              ],
            },
          ],
        },
      }),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => true,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      candidateFacts: (
        _project: Project,
        candidate: { readonly providerInstanceId: string; readonly modelId: string },
      ) => ({
        label: String(candidate.modelId) === "gpt-5" ? "GPT-5" : "Claude Sonnet 4.6",
        providerName: String(candidate.providerInstanceId) === PROVIDER_A ? "OpenAI" : "Anthropic",
        providerKind: String(candidate.providerInstanceId) === PROVIDER_A ? "openai" : "anthropic",
        allowed: true,
        toolsVerified: true,
        readsImages: true,
      }),
      executeCode: async (
        _windowId: WindowId,
        command: CheckoutThreadCommand,
        ctx: Record<string, unknown>,
      ) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            projectId: PROJECT_ID,
            bindingRevisionId: BINDING_ID,
            branches: ["main"],
          } as never;
        }
        if (command.kind === THREAD_COMMAND.checkout.createManaged) {
          createdCommands.push(command);
          createdContexts.push(ctx);
          const created = makeThread(decodeThreadId(String(command.threadId)), {
            title: command.title,
            coordinatorThreadId: COORD_ID,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            executionPolicy: command.executionPolicy,
          });
          threads.set(String(created.id), created);
          return { kind: "managed-thread-created", thread: created } as never;
        }
        return { kind: "branches-listed", branches: ["main"] } as never;
      },
      startHostTurn: async () => ({ status: "started", operationId: "op-review-1" }),
      propose: () => ({ status: "refused", message: "unused" }),
      readAssignmentProposal: (id: string) => proposals.get(id)?.proposal,
      readProposals: () => [...proposals.values()],
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    } as never);

    const queued = service.queueApprovedProposalStart({
      proposal: reviewProposal,
      windowId: WINDOW_ID,
      after: [String(BUILD_ID)],
      stagedStartId: "90000000-0000-4000-8000-000000000071",
    });
    expect(queued.status).toBe("queued");

    // Still waiting while prerequisite is unsettled.
    await service.sweep();
    expect(createdCommands).toHaveLength(0);

    // Settle prerequisite -> queued Plan review dispatches cleanly without failing raw-id-without-why.
    threads.set(String(BUILD_ID), { ...buildWorker, completedAt: NOW });
    await service.sweep();

    expect(createdCommands).toHaveLength(1);
    expect(createdCommands[0]?.executionPolicy).toBe("plan");
    // The coordinator here is under Strict. The worker still gets no Strict
    // of its own from the host: it resolves Strict for itself, from its
    // Project and Settings, like any other thread.
    expect(createdCommands[0]).not.toHaveProperty("strict");
    expect(createdCommands[0]?.providerInstanceId).toBe(PROVIDER_B);
    expect(createdCommands[0]?.modelId).toBe("claude-sonnet-4-6");
    expect(createdCommands[0]?.modelOptionValues).toEqual({ reasoningEffort: "high" });
    expect(createdContexts[0]?.coordinatorChoice).toEqual({
      role: "slow",
      rank: "main",
      reviewedProviderKind: "openai",
    });
    expect(createdContexts[0]?.coordinatorAfter).toEqual([BUILD_ID]);
  });

  /**
   * A coordinator with one unsettled build worker and one approved proposal
   * queued behind it. No model roles, so a proposal that names no model runs
   * on the coordinator's.
   */
  function makeQueuedProposalHarness(input: {
    readonly coordinator: Record<string, unknown>;
    readonly workerOptions: Record<string, unknown>;
    /** Runs when the dispatch path asks whether the coordinator is marked. */
    readonly onDispatchCheck?: (threads: Map<string, ThreadWithCheckout>) => void;
    /** What the queued start waits for. Defaults to the build worker. */
    readonly after?: ReadonlyArray<string>;
    /** Other proposals this coordinator made, as the planner holds them. */
    readonly otherProposals?: ReadonlyArray<Record<string, unknown>>;
    /** Ports that replace the harness defaults. */
    readonly ports?: Record<string, unknown>;
  }) {
    const { connection, journal } = createDb();
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => NOW,
    });
    const buildWorker = makeThread(BUILD_ID, {
      title: "Build release candidate",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), makeThread(COORD_ID, { coordinator: true, ...input.coordinator })],
      [String(BUILD_ID), buildWorker],
    ]);
    const createdCommands: Array<
      Extract<
        CheckoutThreadCommand,
        { readonly kind: typeof THREAD_COMMAND.checkout.createManaged }
      >
    > = [];
    const proposalId = "50000000-0000-4000-8000-000000000081";
    const stagedStartId = "90000000-0000-4000-8000-000000000081";
    const startedProposals: Array<{ readonly proposalId: string; readonly workerId: string }> = [];
    const after = input.after ?? [String(BUILD_ID)];
    const otherProposals = (input.otherProposals ?? []).map((other) =>
      decodeCodePlannerWorkProposal({
        projectId: PROJECT_ID,
        plannerThreadId: COORD_ID,
        intent: "Earlier work.",
        fromCoordinator: true,
        proposedAt: NOW,
        ...other,
      }),
    );
    const proposal = decodeCodePlannerWorkProposal({
      id: proposalId,
      projectId: PROJECT_ID,
      plannerThreadId: COORD_ID,
      title: "Publish release notes",
      intent: "Write the release notes once the build is done.",
      fromCoordinator: true,
      status: "queued",
      proposedAt: NOW,
      resolvedAt: NOW,
      stagedStartId,
      waitingFor: [...after],
      workerOptions: {
        task: "feature",
        size: "normal",
        after: [...after],
        ...input.workerOptions,
      },
    });
    let recorded = proposal;
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => {
        input.onDispatchCheck?.(threads);
        return false;
      },
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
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
          createdCommands.push(command);
          const created = makeThread(decodeThreadId(String(command.threadId)), {
            title: command.title,
            coordinatorThreadId: COORD_ID,
            providerInstanceId: command.providerInstanceId,
            modelId: command.modelId,
            executionPolicy: command.executionPolicy,
          });
          threads.set(String(created.id), created);
          return { kind: "managed-thread-created", thread: created } as never;
        }
        return { kind: "branches-listed", branches: ["main"] } as never;
      },
      startHostTurn: async () => ({ status: "started", operationId: "op-queued-1" }),
      propose: () => ({ status: "refused", message: "unused" }),
      readAssignmentProposal: (id: string) => (id === proposalId ? recorded : undefined),
      readProposals: () => [
        { proposal: recorded, proposalVersion: 2 },
        ...otherProposals.map((other) => ({ proposal: other, proposalVersion: 2 })),
      ],
      proposalStarted: (startedId: string, workerId: string) => {
        startedProposals.push({ proposalId: startedId, workerId });
      },
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
      ...input.ports,
    } as never);
    /** Puts a worker the host made for this proposal on the roster, as after a stop. */
    const addMadeWorker = () =>
      threads.set(
        proposalId,
        makeThread(decodeThreadId(proposalId), {
          title: "Publish release notes",
          coordinatorThreadId: COORD_ID,
        }),
      );
    /** The planner's record once a view read has repaired it to confirmed. */
    const recordConfirmed = () => {
      const {
        stagedStartId: _stagedStartId,
        waitingFor: _waitingFor,
        ...rest
      } = proposal as typeof proposal & {
        readonly stagedStartId?: string;
        readonly waitingFor?: ReadonlyArray<string>;
      };
      recorded = decodeCodePlannerWorkProposal({
        ...rest,
        status: "confirmed",
        createdThreadId: proposalId,
      });
    };
    const settled = () =>
      stagedStarts
        .historyFor?.(String(COORD_ID))
        .find((entry) => entry.stagedStartId === stagedStartId);
    const queue = () =>
      service.queueApprovedProposalStart({
        proposal,
        windowId: WINDOW_ID,
        after: [...after],
        stagedStartId,
      });
    const settleBuild = () => threads.set(String(BUILD_ID), { ...buildWorker, completedAt: NOW });
    const reopenBuild = () => threads.set(String(BUILD_ID), buildWorker);
    return {
      service,
      threads,
      createdCommands,
      stagedStarts,
      stagedStartId,
      proposal,
      proposalId,
      startedProposals,
      queue,
      settleBuild,
      reopenBuild,
      addMadeWorker,
      recordConfirmed,
      settled,
    };
  }

  /** Other workers of the coordinator that hold places on its roster. */
  function addBusyWorkers(threads: Map<string, ThreadWithCheckout>, count: number): ThreadId[] {
    const ids = Array.from({ length: count }, (_, index) =>
      decodeThreadId(`10000000-0000-4000-8000-0000000007${String(index + 1).padStart(2, "0")}`),
    );
    for (const id of ids) {
      threads.set(
        String(id),
        makeThread(id, { title: "Busy worker", coordinatorThreadId: COORD_ID }),
      );
    }
    return ids;
  }

  it("records a worker the host made before it stopped, though that worker fills the roster", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      ports: {
        threadActivity: (id: string) => ({
          state: "idle",
          latestTurn:
            id === harness.proposalId ? { id: "op-first", state: "completed" } : undefined,
        }),
      },
    });
    expect(harness.queue().status).toBe("queued");
    // Five other workers and the made one fill the default roster of six.
    addBusyWorkers(harness.threads, 5);
    harness.addMadeWorker();
    harness.settleBuild();
    await harness.service.sweep();

    // The start does not wait for the place its own worker holds.
    expect(harness.stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
    expect(harness.settled()?.status).toBe("dispatched");
    expect(harness.createdCommands).toHaveLength(0);
    expect(harness.startedProposals).toEqual([
      { proposalId: harness.proposalId, workerId: harness.proposalId },
    ]);
  });

  it("says a made worker's first turn did not start though the proposal already reads confirmed", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");
    harness.addMadeWorker();
    // A view read repaired the proposal before the sweep ran.
    harness.recordConfirmed();
    harness.settleBuild();
    await harness.service.sweep();

    const settled = harness.settled();
    expect(settled?.status).toBe("blocked");
    expect(settled?.workerThreadId).toBe(harness.proposalId);
    expect(settled?.reason).toContain("first turn did not start");
  });

  it("records the proposal as started when the worker was made and its first turn was refused", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      ports: {
        startHostTurn: async () => ({ status: "refused", message: "Turns are unavailable." }),
      },
    });
    expect(harness.queue().status).toBe("queued");
    harness.settleBuild();
    await harness.service.sweep();

    expect(harness.createdCommands).toHaveLength(1);
    expect(harness.settled()?.status).toBe("blocked");
    // The worker exists, so the planner is told and the proposal can no
    // longer be declined as if nothing had started.
    expect(harness.startedProposals).toEqual([
      { proposalId: harness.proposalId, workerId: String(harness.createdCommands[0]?.threadId) },
    ]);
    expect(harness.service.cancelQueuedProposalStart(harness.proposal).status).toBe("refused");
  });

  it("keeps later work waiting for a worker that was made though its first turn did not start", async () => {
    const laterId = "50000000-0000-4000-8000-000000000083";
    const laterStartId = "90000000-0000-4000-8000-000000000083";
    let later: ReturnType<typeof decodeCodePlannerWorkProposal> | undefined;
    let retried = false;
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      ports: {
        startHostTurn: async () => ({ status: "refused", message: "Turns are unavailable." }),
        readAssignmentProposal: (id: string) =>
          id === laterId ? later : id === harness.proposalId ? harness.proposal : undefined,
        threadActivity: (id: string) => ({
          state: "idle",
          latestTurn:
            retried && id === harness.proposalId
              ? { id: "op-retry", state: "completed" }
              : undefined,
        }),
      },
    });
    const node = (assignmentId: string) =>
      harness.service
        .workspaceGraphSnapshot(String(COORD_ID))
        ?.nodes.find((entry) => entry.assignmentId === assignmentId);
    expect(harness.queue().status).toBe("queued");
    harness.settleBuild();
    await harness.service.sweep();
    expect(harness.settled()?.status).toBe("blocked");
    const madeWorkerId = String(harness.createdCommands[0]?.threadId);

    // Later work names the first start by its place in the queue.
    later = decodeCodePlannerWorkProposal({
      ...harness.proposal,
      id: laterId,
      title: "Announce the release",
      stagedStartId: laterStartId,
      waitingFor: [harness.stagedStartId],
      workerOptions: { ...harness.proposal.workerOptions, after: [harness.stagedStartId] },
    });
    expect(
      harness.service.queueApprovedProposalStart({
        proposal: later,
        windowId: WINDOW_ID,
        after: [harness.stagedStartId],
        stagedStartId: laterStartId,
      }).status,
    ).toBe("queued");
    await harness.service.sweep();

    // The first worker exists and a person can retry it, so the later work
    // waits. It is not stopped as if nothing had started.
    expect(
      harness.stagedStarts.openFor(String(COORD_ID)).map((entry) => entry.stagedStartId),
    ).toEqual([laterStartId]);
    expect(harness.createdCommands).toHaveLength(1);
    // The graph says what the later work waits on and why that worker has
    // not moved. A worker that never ran does not read as finished.
    expect(node(madeWorkerId)?.status).toBe("blocked");
    expect(node(madeWorkerId)?.waitingReason?.message).toBe(
      "The worker was created; its first message did not start: Turns are unavailable.",
    );
    expect(node(laterId)?.status).toBe("queued");
    expect(node(laterId)?.waitingReason?.prerequisiteIds).toEqual([madeWorkerId]);

    // A person retried the first worker, which ends the block, and it finished.
    retried = true;
    expect(node(madeWorkerId)?.status).toBe("finished");
    expect(node(madeWorkerId)?.waitingReason).toBeUndefined();
    const made = harness.threads.get(madeWorkerId);
    if (made === undefined) throw new Error("expected the made worker");
    harness.threads.set(madeWorkerId, { ...made, completedAt: NOW });
    await harness.service.sweep();
    expect(harness.createdCommands).toHaveLength(2);
    expect(harness.createdCommands[1]?.title).toBe("Announce the release");
  });

  it("reads a queue as approved when a person approved any start in it, and as the thread's own otherwise", () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(queuedStartsStanding(harness.stagedStarts.openFor(String(COORD_ID)))).toBeUndefined();
    expect(harness.queue().status).toBe("queued");
    // Read back from the journal, as the Code service reads it.
    expect(queuedStartsStanding(harness.stagedStarts.openFor(String(COORD_ID)))).toBe("approved");
    expect(queuedStartsStanding([{}, {}])).toBe("own");
    expect(queuedStartsStanding([{}, { approvedFromProposal: true }])).toBe("approved");
  });

  it("refuses to take a start out of the queue once its worker exists", () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");
    harness.addMadeWorker();

    expect(harness.service.cancelQueuedProposalStart(harness.proposal).status).toBe("refused");
    expect(harness.stagedStarts.openFor(String(COORD_ID))).toHaveLength(1);
  });

  it("makes an approved start wait when the spend ceiling is reached between the check and the start", async () => {
    // Free at the sweep's own check, reached when the start asks, then free again.
    const answers = [true, false, false];
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      ports: {
        spendCeilingAvailable: () =>
          (answers.shift() ?? true)
            ? { ok: true }
            : { ok: false, message: "The spend ceiling for this Project is reached." },
      },
    });
    expect(harness.queue().status).toBe("queued");
    harness.settleBuild();
    await harness.service.sweep();

    expect(harness.createdCommands).toHaveLength(0);
    expect(harness.stagedStarts.openFor(String(COORD_ID))).toHaveLength(1);
    const graph = harness.service.workspaceGraphSnapshot(String(COORD_ID));
    const node = graph?.nodes.find((entry) => entry.assignmentId === harness.proposalId);
    expect(node?.waitingReason?.kind).toBe("capacity-wait");

    await harness.service.sweep();
    expect(harness.createdCommands).toHaveLength(1);
    expect(harness.settled()?.status).toBe("dispatched");
  });

  it("starts a queued approved worker at the level the person approved, without the coordinator's auto-approve", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated", autoApprove: true },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");
    harness.settleBuild();
    await harness.service.sweep();

    expect(harness.createdCommands).toHaveLength(1);
    expect(harness.createdCommands[0]?.executionPolicy).toBe("approval-gated");
    // The person approved Ask first. The coordinator running in Auto does not
    // turn that into Auto for a worker they approved.
    expect(harness.createdCommands[0]).not.toHaveProperty("autoApprove");
    // The planner is told, so the proposal stops reading as queued.
    expect(harness.startedProposals).toEqual([
      { proposalId: harness.proposalId, workerId: String(harness.createdCommands[0]?.threadId) },
    ]);
  });

  it("takes a declined proposal's start out of the queue, and refuses while its worker is being created", async () => {
    const declined = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(declined.queue().status).toBe("queued");
    expect(declined.service.cancelQueuedProposalStart(declined.proposal)).toEqual({
      status: "cancelled",
    });
    expect(declined.stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
    declined.settleBuild();
    await declined.service.sweep();
    expect(declined.createdCommands).toHaveLength(0);

    // Once the sweep is creating the worker, a decline can no longer stop it,
    // so the host says so instead of recording a decline that did nothing.
    let duringDispatch: ReturnType<typeof starting.service.cancelQueuedProposalStart> | undefined;
    const starting = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      onDispatchCheck: () => {
        duringDispatch ??= starting.service.cancelQueuedProposalStart(starting.proposal);
      },
    });
    expect(starting.queue().status).toBe("queued");
    starting.settleBuild();
    await starting.service.sweep();
    expect(duringDispatch?.status).toBe("refused");
    expect(starting.createdCommands).toHaveLength(1);
  });

  it("starts a queued approved worker on the model shown at approval after the coordinator's model changes", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { providerInstanceId: PROVIDER_A, modelId: "claude-sonnet-4-6" },
      // The proposal names no model, so approval showed the coordinator's.
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");

    const coordinator = harness.threads.get(String(COORD_ID));
    if (coordinator === undefined) throw new Error("coordinator missing");
    harness.threads.set(
      String(COORD_ID),
      decodeThreadWithCheckout({
        ...coordinator,
        providerInstanceId: PROVIDER_B,
        modelId: "gpt-5",
      }),
    );
    harness.settleBuild();
    await harness.service.sweep();

    expect(harness.createdCommands).toHaveLength(1);
    expect(harness.createdCommands[0]?.providerInstanceId).toBe(PROVIDER_A);
    expect(harness.createdCommands[0]?.modelId).toBe("claude-sonnet-4-6");
  });

  it("holds a ready approved start while the roster is full, then starts it when a worker finishes", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");
    // Six other workers fill the default roster of six.
    const busyIds = [1, 2, 3, 4, 5, 6].map((n) =>
      decodeThreadId(`10000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`),
    );
    for (const id of busyIds) {
      harness.threads.set(
        String(id),
        makeThread(id, { title: "Busy worker", coordinatorThreadId: COORD_ID }),
      );
    }
    harness.settleBuild();
    await harness.service.sweep();

    // A full roster passes by itself, so the approved start waits. It is not
    // marked blocked, which nothing would ever lift.
    expect(harness.createdCommands).toHaveLength(0);
    const waiting = harness.stagedStarts.openFor(String(COORD_ID));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.stagedStartId).toBe(harness.stagedStartId);
    const graph = harness.service.workspaceGraphSnapshot(String(COORD_ID));
    const node = graph?.nodes.find((entry) => entry.assignmentId === harness.proposalId);
    expect(node?.waitingReason?.kind).toBe("capacity-wait");

    const first = harness.threads.get(String(busyIds[0]));
    if (first === undefined) throw new Error("busy worker missing");
    harness.threads.set(String(busyIds[0]), { ...first, completedAt: NOW });
    await harness.service.sweep();
    expect(harness.createdCommands).toHaveLength(1);
    expect(harness.stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
  });

  it("keeps an approved start waiting while its Project is archived, and starts it when the Project is restored", async () => {
    let lifecycle: "active" | "archived" = "active";
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      ports: {
        readProject: () =>
          ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle }) as Project,
      },
    });
    expect(harness.queue().status).toBe("queued");
    // An agent can archive a Project with Strict off, and nobody is asked.
    lifecycle = "archived";
    harness.settleBuild();
    await harness.service.sweep();

    // The start is not stopped for good. It waits, and the graph says for what.
    expect(harness.createdCommands).toHaveLength(0);
    expect(
      harness.stagedStarts.openFor(String(COORD_ID)).map((entry) => entry.stagedStartId),
    ).toEqual([harness.stagedStartId]);
    expect(
      harness.service
        .workspaceGraphSnapshot(String(COORD_ID))
        ?.nodes.find((node) => node.assignmentId === harness.proposalId)?.waitingReason?.message,
    ).toBe("Waiting for its Project to be restored.");

    lifecycle = "active";
    await harness.service.sweep();
    expect(harness.createdCommands).toHaveLength(1);
  });

  it("does not hold an approved start to the hourly limit a second time", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: {
        executionPolicy: "approval-gated",
        coordinatorBounds: { startsPerHour: 1 },
      },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");
    // The build worker was created this hour, which already uses the one
    // start the coordinator may make. The proposal was counted when it was
    // made, so starting it now is not a second start against the limit.
    harness.settleBuild();
    await harness.service.sweep();
    expect(harness.createdCommands).toHaveLength(1);
  });

  it("stops a queued start with a plain reason when the worker it waits for is deleted", async () => {
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
    });
    expect(harness.queue().status).toBe("queued");
    harness.threads.delete(String(BUILD_ID));
    await harness.service.sweep();

    // Nothing can settle a deleted thread, so the start does not wait for
    // good. It stops, and the reason names what happened.
    expect(harness.createdCommands).toHaveLength(0);
    expect(harness.stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
    const settled = harness.stagedStarts
      .historyFor?.(String(COORD_ID))
      .find((entry) => entry.stagedStartId === harness.stagedStartId);
    expect(settled?.status).toBe("blocked");
    expect(settled?.reason).toBe(
      `Worker ${String(BUILD_ID)} was deleted, so work cannot run after it.`,
    );
  });

  it("stops a queued start with a plain reason when the proposal it waits for is declined", async () => {
    const declinedId = "50000000-0000-4000-8000-000000000082";
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "approval-gated" },
      workerOptions: { executionPolicy: "approval-gated" },
      after: [declinedId],
      otherProposals: [
        {
          id: declinedId,
          title: "Cut the release branch",
          status: "declined",
          resolvedAt: NOW,
        },
      ],
    });
    expect(harness.queue().status).toBe("queued");
    await harness.service.sweep();

    expect(harness.createdCommands).toHaveLength(0);
    const settled = harness.stagedStarts
      .historyFor?.(String(COORD_ID))
      .find((entry) => entry.stagedStartId === harness.stagedStartId);
    expect(settled?.status).toBe("blocked");
    expect(settled?.reason).toBe(
      `"Cut the release branch" (${declinedId}) was declined, so work cannot run after it.`,
    );
  });

  it("keeps a queued Plan worker read-only when its prerequisite reopens during dispatch", async () => {
    let reopenDuringDispatch = false;
    const harness = makeQueuedProposalHarness({
      coordinator: { executionPolicy: "auto-accept-edits" },
      workerOptions: { executionPolicy: "plan", task: "review" },
      onDispatchCheck: () => {
        if (reopenDuringDispatch) {
          reopenDuringDispatch = false;
          harness.reopenBuild();
        }
      },
    });
    expect(harness.queue().status).toBe("queued");

    // The sweep sees the prerequisite settled and begins dispatch. Before the
    // start path checks again, the prerequisite reopens.
    harness.settleBuild();
    reopenDuringDispatch = true;
    await harness.service.sweep();
    expect(reopenDuringDispatch).toBe(false);
    expect(harness.createdCommands).toHaveLength(0);

    // It is still the one queued item the person approved, with its level.
    const open = harness.stagedStarts.openFor(String(COORD_ID));
    expect(open).toHaveLength(1);
    expect(open[0]?.stagedStartId).toBe(harness.stagedStartId);
    expect(open[0]?.approvedExecutionPolicy).toBe("plan");

    // Once the prerequisite settles again, the worker starts read-only.
    harness.settleBuild();
    await harness.service.sweep();
    expect(harness.createdCommands).toHaveLength(1);
    expect(harness.createdCommands[0]?.executionPolicy).toBe("plan");
  });

  /**
   * A coordinator whose worker starts on GPT-5 and fails its first request.
   * The next model is Claude Opus: behind Ask before using when
   * `nextModelAsks`, so a person is offered it, or in the same role, so the
   * host moves the worker by itself.
   */
  function makeReplacementHarness(input: {
    readonly nextModelAsks: boolean;
    /**
     * The worker reviews work an Anthropic model wrote, both models share one
     * role, and that role starts asking only after the worker has started.
     */
    readonly reviewsAnthropicWork?: true;
  }) {
    const { connection, journal } = createDb();
    let clock = NOW_MS;
    let sharedRoleAsks = false;
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => new Date(clock).toISOString(),
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [
        String(COORD_ID),
        makeThread(COORD_ID, {
          title: "Release 2.0",
          coordinator: true,
          executionPolicy: "auto-accept-edits",
        }),
      ],
      ...(input.reviewsAnthropicWork === true
        ? [
            [
              String(BUILD_ID),
              makeThread(BUILD_ID, {
                title: "Build release candidate",
                coordinatorThreadId: COORD_ID,
                providerInstanceId: PROVIDER_B,
                modelId: "claude-opus-4-6",
                completedAt: NOW,
              }),
            ] as const,
          ]
        : []),
    ]);
    const sharesRole = !input.nextModelAsks || input.reviewsAnthropicWork === true;
    const opus = {
      hostId: "00000000-0000-4000-8000-0000000000aa",
      providerInstanceId: PROVIDER_B,
      modelId: "claude-opus-4-6",
    };
    const moves: Array<{
      readonly modelId: string;
      readonly approvedBy: unknown;
      readonly back?: unknown;
    }> = [];
    const errors: string[] = [];
    let refuseReturn: "refuse" | "throw" | undefined;
    let onReturnAsked: (() => void) | undefined;
    let onTurnAsked: (() => void) | undefined;
    let firstTurnFailed = false;
    let workerTurn: Record<string, unknown> | undefined;
    let workerState: "working" | "waiting-for-person" | "idle" = "working";
    let turns = 0;
    let refuseTurns: string | undefined;
    const service = new CoordinatorService({
      now: () => clock,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => ({ coordinatorStarting: "start-without-asking" }),
      readRoles: () => ({
        host: {
          slots: [
            {
              id: "default",
              ...(sharedRoleAsks ? { askBeforeUsing: true } : {}),
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: PROVIDER_A,
                  modelId: "gpt-5",
                },
                ...(sharesRole ? [opus] : []),
              ],
            },
            ...(sharesRole ? [] : [{ id: "deep", askBeforeUsing: true, candidates: [opus] }]),
          ],
        },
      }),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: (id: string) =>
        id === String(COORD_ID) || id === String(BUILD_ID)
          ? { state: "idle", latestTurn: undefined }
          : { state: workerState, latestTurn: workerTurn as never },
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
      startHostTurn: async () => {
        onTurnAsked?.();
        if (refuseTurns !== undefined) return { status: "refused", message: refuseTurns };
        turns += 1;
        return { status: "started", operationId: `op-${String(turns)}` };
      },
      onError: (message: string) => {
        errors.push(message);
      },
      moveWorkerToModel: async (
        worker: ThreadWithCheckout,
        candidate: { readonly providerInstanceId: string; readonly modelId: string },
        _choice: unknown,
        approvedBy: unknown,
        back?: unknown,
      ) => {
        moves.push({
          modelId: String(candidate.modelId),
          approvedBy,
          ...(back === undefined ? {} : { back }),
        });
        if (back !== undefined) onReturnAsked?.();
        if (back !== undefined && refuseReturn === "throw") {
          throw new Error("The thread changed.");
        }
        if (back !== undefined && refuseReturn === "refuse") return "refused";
        threads.set(String(worker.id), {
          ...worker,
          providerInstanceId:
            candidate.providerInstanceId as ThreadWithCheckout["providerInstanceId"],
          modelId: candidate.modelId as ThreadWithCheckout["modelId"],
        });
        return "moved";
      },
      propose: () => ({ status: "refused", message: "unused" }),
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    } as never);
    const worker = () => {
      const found = [...threads.values()].find(
        (thread) =>
          String(thread.id) !== String(COORD_ID) && String(thread.id) !== String(BUILD_ID),
      );
      if (found === undefined) throw new Error("expected the worker");
      return found;
    };
    const review = () => {
      const found = service.fallbackReviewsOf(String(COORD_ID))[0];
      if (found === undefined) throw new Error("expected a replacement offer");
      return found;
    };
    return {
      service,
      moves,
      worker,
      review,
      reviews: () => service.fallbackReviewsOf(String(COORD_ID)),
      turns: () => turns,
      refuseTurns: (message: string | undefined) => {
        refuseTurns = message;
      },
      /** Makes the host's own model change back to the failed model fail. */
      refuseReturn: (how: "refuse" | "throw" = "refuse") => {
        refuseReturn = how;
      },
      /** Runs when the host asks to move the worker back, before it is answered. */
      onReturnAsked: (run: () => void) => {
        onReturnAsked = run;
      },
      setWorkerModel: (modelId: string) => {
        const current = worker();
        threads.set(String(current.id), {
          ...current,
          modelId: modelId as ThreadWithCheckout["modelId"],
        });
      },
      /** Runs when the host asks to start a turn, before it is answered. */
      onTurnAsked: (run: () => void) => {
        onTurnAsked = run;
      },
      errors,
      /** Gives the worker the model options it runs with. */
      setWorkerOptions: (modelOptionValues: Record<string, string>) => {
        const current = worker();
        threads.set(
          String(current.id),
          decodeThreadWithCheckout({ ...current, modelOptionValues }),
        );
      },
      advanceMs: (ms: number) => {
        clock += ms;
      },
      setWorkerTurn: (
        turn: Record<string, unknown>,
        state: "working" | "waiting-for-person" | "idle",
      ) => {
        workerTurn = turn;
        workerState = state;
      },
      /** Starts the worker on GPT-5 and fails its first request before any work. */
      failFirstRequest: async () => {
        await service.start({
          callerThreadId: String(COORD_ID),
          windowId: WINDOW_ID,
          profileAllowsStart: true,
          fields:
            input.reviewsAnthropicWork === true
              ? {
                  operation: "start",
                  title: "Review the build",
                  prompt: "Review the release build.",
                  task: "review",
                  size: "normal",
                  reviews: String(BUILD_ID),
                }
              : {
                  operation: "start",
                  title: "Update site",
                  prompt: "Update Release 2.0 site copy.",
                  task: "feature",
                  size: "normal",
                },
        });
        if (input.reviewsAnthropicWork === true && input.nextModelAsks) sharedRoleAsks = true;
        workerState = "idle";
        firstTurnFailed = true;
        workerTurn = { id: "op-1", failed: true };
        await service.sweep();
      },
      decide: (
        kind: "approve-first-turn-fallback" | "decline-first-turn-fallback",
        actor?: unknown,
      ) =>
        service.resolveFallbackReview(
          String(COORD_ID),
          {
            kind,
            coordinatorThreadId: COORD_ID,
            fallbackId: review().fallbackId,
            expectedVersion: review().version,
          },
          actor as never,
        ),
    };
  }

  it("puts the worker back when a replacement is declined after its start was refused", async () => {
    const h = makeReplacementHarness({ nextModelAsks: true });
    await h.failFirstRequest();
    expect(h.review().status).toBe("pending");

    // The person approves, the worker moves, and the turn is refused.
    h.refuseTurns("Spend ceiling reached.");
    const person = { kind: "local-user", actorId: "00000000-0000-4000-8000-0000000000c1" };
    const refused = await h.decide("approve-first-turn-fallback", person);
    expect(refused.status).toBe("refused");
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");
    // The move is the approving person's on the record, not the host's.
    expect(h.moves).toEqual([{ modelId: "claude-opus-4-6", approvedBy: person }]);

    // Declining now means the worker does not run on that model.
    const declined = await h.decide("decline-first-turn-fallback");
    expect(declined.status).toBe("declined");
    expect(String(h.worker().modelId)).toBe("gpt-5");
    expect(h.review().resultNote).toBe("Replacement model declined. The worker is back on GPT-5.");
    expect(h.turns()).toBe(1);
  });

  it("puts the worker back when an offer expires after its start was refused, and not from a read", async () => {
    const h = makeReplacementHarness({ nextModelAsks: true });
    await h.failFirstRequest();
    h.refuseTurns("Spend ceiling reached.");
    await h.decide("approve-first-turn-fallback");
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");

    h.advanceMs(16 * 60_000);
    // Reading the offers ends the expired one and changes no thread.
    expect(h.review().status).toBe("superseded");
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");

    await h.service.sweep();
    expect(String(h.worker().modelId)).toBe("gpt-5");
    expect(h.review().resultNote).toBe(
      "Replacement model offer expired after 15 minutes. The worker is back on GPT-5.",
    );
  });

  it("keeps a replacement turn reading as running while it waits, and closes it when it fails or another turn follows", async () => {
    const started = async () => {
      const h = makeReplacementHarness({ nextModelAsks: true });
      await h.failFirstRequest();
      expect((await h.decide("approve-first-turn-fallback")).status).toBe("started");
      return h;
    };

    // Parked on a question: not over, so not completed.
    const waiting = await started();
    waiting.setWorkerTurn({ id: "op-2", failed: false, running: true }, "waiting-for-person");
    await waiting.service.sweep();
    expect(waiting.review().status).toBe("running");
    waiting.setWorkerTurn({ id: "op-2", failed: false, running: false }, "idle");
    await waiting.service.sweep();
    expect(waiting.review().status).toBe("completed");

    // A failed replacement turn closes the offer and says so.
    const failed = await started();
    failed.setWorkerTurn({ id: "op-2", failed: true, running: false }, "idle");
    await failed.service.sweep();
    const closed = failed.reviews().find((entry) => entry.startedOperationId === "op-2");
    expect(closed?.status).toBe("superseded");
    expect(closed?.resultNote).toBe(
      "The turn on Claude Opus 4.6 failed. Open the worker to see why.",
    );

    // A later turn means the replacement turn ended, whenever the sweep looks.
    const followed = await started();
    followed.setWorkerTurn({ id: "op-9", failed: false, running: true }, "working");
    await followed.service.sweep();
    expect(followed.review().status).toBe("completed");
  });

  it("puts the worker back and offers a retry when the host's own replacement start is refused", async () => {
    const h = makeReplacementHarness({ nextModelAsks: false });
    h.refuseTurns(undefined);
    // The first start succeeds, then every later start is refused.
    const original = h.service.start.bind(h.service);
    h.service.start = (async (...args: Parameters<typeof original>) => {
      const answer = await original(...args);
      h.refuseTurns("Too many turns are running.");
      return answer;
    }) as typeof original;
    await h.failFirstRequest();

    // The host moved the worker by itself and could not start it. It is not
    // left on the new model with nothing to say why.
    expect(h.moves.map((move) => move.modelId)).toEqual(["claude-opus-4-6", "gpt-5"]);
    expect(String(h.worker().modelId)).toBe("gpt-5");
    expect(h.review().status).toBe("pending");
    expect(h.review().reasonForConsent).toBe(
      "GPT-5 failed before any work, and the start on Claude Opus 4.6 was refused: Too many turns are running.",
    );

    // Approving retries it once there is room.
    h.refuseTurns(undefined);
    expect((await h.decide("approve-first-turn-fallback")).status).toBe("started");
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");
    expect(h.turns()).toBe(2);
  });

  it("gives a worker back the model options it ran with when it goes back", async () => {
    const h = makeReplacementHarness({ nextModelAsks: true });
    await h.failFirstRequest();
    h.setWorkerOptions({ effort: "high" });
    h.refuseTurns("Spend ceiling reached.");
    await h.decide("approve-first-turn-fallback");
    await h.decide("decline-first-turn-fallback");

    // The return is marked as one, so it is not refused because GPT-5 is
    // still down, and it carries the options the move dropped.
    expect(h.moves[1]).toEqual({
      modelId: "gpt-5",
      approvedBy: undefined,
      back: { modelOptionValues: { effort: "high" } },
    });
  });

  it("says the worker is still on the replacement when the host cannot put it back", async () => {
    const h = makeReplacementHarness({ nextModelAsks: true });
    await h.failFirstRequest();
    h.refuseTurns("Spend ceiling reached.");
    await h.decide("approve-first-turn-fallback");
    h.refuseReturn();

    const declined = await h.decide("decline-first-turn-fallback");
    expect(declined.status).toBe("declined");
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");
    expect(h.review().resultNote).toBe(
      "Replacement model declined. The worker is still on Claude Opus 4.6. Change its model before it runs again.",
    );
    // A return that did not go through is reported, never swallowed.
    expect(h.errors).toEqual(["A worker could not return to its model."]);
  });

  it("reports a return that threw once, not twice", async () => {
    const h = makeReplacementHarness({ nextModelAsks: true });
    await h.failFirstRequest();
    h.refuseTurns("Spend ceiling reached.");
    await h.decide("approve-first-turn-fallback");
    h.refuseReturn("throw");

    await h.decide("decline-first-turn-fallback");
    expect(h.errors).toEqual(["A worker could not return to its model."]);
    expect(h.review().resultNote).toContain("The worker is still on Claude Opus 4.6.");
  });

  it("says nothing about a worker a person moved while the host was putting it back", async () => {
    const h = makeReplacementHarness({ nextModelAsks: true });
    await h.failFirstRequest();
    h.refuseTurns("Spend ceiling reached.");
    await h.decide("approve-first-turn-fallback");
    // A person picks a third model while the host's move back is in flight,
    // so the host's move is stale and fails.
    h.refuseReturn("throw");
    h.onReturnAsked(() => h.setWorkerModel("claude-sonnet-4-6"));

    const declined = await h.decide("decline-first-turn-fallback");
    expect(declined.status).toBe("declined");
    expect(String(h.worker().modelId)).toBe("claude-sonnet-4-6");
    // The worker is theirs. Nothing failed, and the review must not say it
    // is still on the replacement.
    expect(h.errors).toEqual([]);
    expect(h.review().resultNote).toBe("Replacement model declined.");
  });

  it("makes no offer when a person took the worker on before the host's own replacement start", async () => {
    const h = makeReplacementHarness({ nextModelAsks: false });
    const original = h.service.start.bind(h.service);
    h.service.start = (async (...args: Parameters<typeof original>) => {
      const answer = await original(...args);
      // A person's message reaches the moved worker first, so the host's
      // own start on the new model is refused.
      h.refuseTurns("A turn is already running.");
      h.onTurnAsked(() => h.setWorkerTurn({ id: "op-person", running: true }, "working"));
      return answer;
    }) as typeof original;
    await h.failFirstRequest();

    // The worker is theirs now. It stays where they are using it, and no
    // offer appears that could be neither approved nor usefully declined.
    expect(h.moves.map((move) => move.modelId)).toEqual(["claude-opus-4-6"]);
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");
    expect(h.reviews()).toHaveLength(0);
  });

  it("approves a same-provider reviewer though the failed model reads as available again", async () => {
    // The reviewer started on GPT-5, the other provider from the work it
    // reviews, and failed. The offer is Claude Opus, the same provider as that
    // work. Nothing marks GPT-5 as down here, as after the few minutes that
    // mark lasts. It must not count as the better choice it just failed to be.
    const h = makeReplacementHarness({ nextModelAsks: true, reviewsAnthropicWork: true });
    await h.failFirstRequest();
    expect(String(h.worker().modelId)).toBe("gpt-5");
    expect(h.review().proposedModelId).toBe("claude-opus-4-6");

    const approved = await h.decide("approve-first-turn-fallback");
    expect(approved.status).toBe("started");
    expect(String(h.worker().modelId)).toBe("claude-opus-4-6");
  });

  it("validates proposals against LIVE host Strict policy and permits legitimate fixed Full access on an Ask-first coordinator", () => {
    const { connection } = createDb();
    let liveStrict = false;
    const markedCoordinator = makeThread(COORD_ID, {
      title: "Marked full-access coordinator",
      coordinator: true,
      executionPolicy: "full-access",
    });
    const fixedFullCoordId = decodeThreadId("10000000-0000-4000-8000-000000000098");
    const fixedFullCoordinator = makeThread(fixedFullCoordId, {
      title: "Ask-first coordinator with fixed Full access",
      coordinator: true,
      executionPolicy: "approval-gated",
      coordinatorWorkerLevel: "full-access",
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), markedCoordinator],
      [String(fixedFullCoordId), fixedFullCoordinator],
    ]);
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => true,
      isStrict: () => liveStrict,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      counts: createCoordinatorCountStore(connection),
    });

    const fullAccessProposal = decodeCodePlannerWorkProposal({
      id: "50000000-0000-4000-8000-000000000072",
      projectId: PROJECT_ID,
      plannerThreadId: COORD_ID,
      title: "Run deploy script",
      intent: "Deploy release.",
      fromCoordinator: true,
      status: "pending",
      proposedAt: NOW,
      workerOptions: {
        executionPolicy: "full-access",
        task: "feature",
        size: "normal",
      },
    });
    // While live Strict is OFF, marked coordinator may propose Full access.
    expect(
      service.validateProposalForHost({
        proposal: fullAccessProposal,
        mode: "dispatch",
        executionPolicy: "full-access",
      }).status,
    ).toBe("ok");

    // Once live host Strict is on for the coordinator, the same proposal is refused.
    liveStrict = true;
    const refused = service.validateProposalForHost({
      proposal: fullAccessProposal,
      mode: "dispatch",
      executionPolicy: "full-access",
    });
    expect(refused.status).toBe("refused");
    if (refused.status === "refused") {
      expect(refused.reason).toBe("incompatible-access");
    }

    // Legitimate fixed Full access on an Ask-first (`approval-gated`) coordinator passes even under Strict + marked.
    const fixedFullProposal = decodeCodePlannerWorkProposal({
      id: "50000000-0000-4000-8000-000000000073",
      projectId: PROJECT_ID,
      plannerThreadId: fixedFullCoordId,
      title: "Fixed full-access worker",
      intent: "Run task with fixed full access.",
      fromCoordinator: true,
      status: "pending",
      proposedAt: NOW,
      workerOptions: {
        executionPolicy: "full-access",
        fixedWorkerLevel: true,
        task: "feature",
        size: "normal",
      },
    });
    expect(
      service.validateProposalForHost({
        proposal: fixedFullProposal,
        mode: "dispatch",
        executionPolicy: "full-access",
      }).status,
    ).toBe("ok");
  });

  it("enforces fallback 15-min expiry, live role/coordinator revalidation, atomic concurrent reservation, and post-move turn retry recovery", async () => {
    const makeFallbackHarness = () => {
      const { connection, journal } = createDb();
      const stagedStarts = createCoordinatorStagedStartJournal({
        journal,
        connection,
        clock: () => new Date(clock).toISOString(),
      });
      let clock = NOW_MS;
      let coordinator = makeThread(COORD_ID, {
        title: "Release 2.0",
        coordinator: true,
        executionPolicy: "auto-accept-edits",
      });
      const threads = new Map<string, ThreadWithCheckout>([[String(COORD_ID), coordinator]]);
      let includeDeepRole = true;
      let firstTurnFailed = false;
      let latestWorkerTurn: Record<string, unknown> | undefined;
      let workerState: "working" | "waiting-for-person" | "idle" = "working";
      let turnCalls = 0;
      let moveCalls = 0;
      let startTurnBehavior: () => Promise<
        | { readonly status: "started"; readonly operationId: string }
        | { readonly status: "refused"; readonly message: string }
      > = async () => {
        turnCalls += 1;
        return { status: "started", operationId: `op-${String(turnCalls)}` };
      };
      let moveHook: (() => Promise<void>) | undefined;

      const service = new CoordinatorService({
        now: () => clock,
        uuid: () => randomUUID(),
        readThread: (id: string) => threads.get(id),
        readThreads: () => [...threads.values()],
        readProject: () =>
          ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
        readSettings: () => ({ coordinatorStarting: "start-without-asking" }),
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
              ...(includeDeepRole
                ? [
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
                  ]
                : []),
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
          providerName:
            String(candidate.providerInstanceId) === PROVIDER_A ? "OpenAI" : "Anthropic",
          providerKind:
            String(candidate.providerInstanceId) === PROVIDER_A ? "openai" : "anthropic",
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
        startHostTurn: async () => await startTurnBehavior(),
        moveWorkerToModel: async (
          worker: ThreadWithCheckout,
          candidate: { readonly providerInstanceId: string; readonly modelId: string },
        ) => {
          moveCalls += 1;
          if (moveHook !== undefined) await moveHook();
          threads.set(String(worker.id), {
            ...worker,
            providerInstanceId:
              candidate.providerInstanceId as ThreadWithCheckout["providerInstanceId"],
            modelId: candidate.modelId as ThreadWithCheckout["modelId"],
          });
          return "moved";
        },
        propose: () => ({ status: "refused", message: "unused" }),
        stagedStarts,
        counts: createCoordinatorCountStore(connection),
      } as never);

      const triggerPendingFallback = async () => {
        await service.start({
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
        workerState = "idle";
        firstTurnFailed = true;
        latestWorkerTurn = { id: "op-1", failed: true };
        await service.sweep();
        const review = service.fallbackReviewsOf(String(COORD_ID))[0];
        if (review === undefined) throw new Error("expected fallback review");
        return review;
      };

      return {
        service,
        triggerPendingFallback,
        advanceMs: (ms: number) => {
          clock += ms;
        },
        removeDeepRole: () => {
          includeDeepRole = false;
        },
        completeCoordinator: () => {
          coordinator = { ...coordinator, completedAt: NOW };
          threads.set(String(COORD_ID), coordinator);
        },
        setStartTurnBehavior: (fn: typeof startTurnBehavior) => {
          startTurnBehavior = fn;
        },
        setMoveHook: (fn: (() => Promise<void>) | undefined) => {
          moveHook = fn;
        },
        counts: () => ({ moveCalls, turnCalls }),
      };
    };

    // (a) 16-minute expiry rejects approval and transitions review to superseded.
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      h.advanceMs(16 * 60_000);
      const outcome = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(outcome.status).toBe("refused");
      if (outcome.status === "refused") {
        expect(outcome.reason).toBe("fallback-not-eligible");
        expect(outcome.message).toMatch(/15 minutes/i);
      }
      expect(h.service.fallbackReviewsOf(String(COORD_ID))[0]?.status).toBe("superseded");
    }

    // (b) Removed replacement role refuses approval live.
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      h.removeDeepRole();
      const outcome = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(outcome.status).toBe("refused");
      if (outcome.status === "refused") expect(outcome.reason).toBe("model-unavailable");
    }

    // (c) Completed coordinator refuses approval live.
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      h.completeCoordinator();
      const outcome = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(outcome.status).toBe("refused");
      if (outcome.status === "refused") expect(outcome.reason).toBe("worker-changed");
    }

    // (d) Concurrent approve + decline: atomic reservation ensures AT MOST ONE succeeds!
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      let releaseMove: (() => void) | undefined;
      const movePaused = new Promise<void>((resolve) => {
        releaseMove = resolve;
      });
      let moveStartedResolve: (() => void) | undefined;
      const moveStarted = new Promise<void>((resolve) => {
        moveStartedResolve = resolve;
      });
      h.setMoveHook(async () => {
        moveStartedResolve?.();
        await movePaused;
      });
      const approvePromise = h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      await moveStarted;
      const declineOutcome = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "decline-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(declineOutcome.status).toBe("refused");
      if (declineOutcome.status === "refused") {
        expect(declineOutcome.reason).toBe("fallback-changed");
      }
      releaseMove?.();
      const approveOutcome = await approvePromise;
      expect(approveOutcome.status).toBe("started");
    }

    // (e) moveWorkerToModel succeeds + startHostTurn temporarily refused -> clean retry succeeds!
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      let failOnce = true;
      h.setStartTurnBehavior(async () => {
        if (failOnce) {
          failOnce = false;
          return { status: "refused", message: "Spend ceiling temporarily reached." };
        }
        return { status: "started", operationId: "op-retry-ok" };
      });
      const firstAttempt = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(firstAttempt.status).toBe("refused");
      if (firstAttempt.status === "refused") expect(firstAttempt.reason).toBe("turn-not-started");
      expect(h.counts().moveCalls).toBe(1);

      // Retry succeeds cleanly without tripping personChangedModel or moving a second time.
      const retryAttempt = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(retryAttempt.status).toBe("started");
      expect(h.counts().moveCalls).toBe(1);
    }

    // (f) Marking coordinator Done while `moveWorkerToModel` is in flight refuses turn admission (0 replacement turns).
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      const turnsBefore = h.counts().turnCalls;
      h.setMoveHook(async () => {
        h.completeCoordinator();
      });
      const outcome = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(outcome.status).toBe("refused");
      if (outcome.status === "refused") {
        expect(outcome.reason).toBe("worker-changed");
      }
      expect(h.counts().turnCalls - turnsBefore).toBe(0);
      expect(h.service.fallbackReviewsOf(String(COORD_ID))[0]?.status).toBe("superseded");
    }

    // (g) Removing live role eligibility while `moveWorkerToModel` is in flight refuses turn admission (0 replacement turns).
    {
      const h = makeFallbackHarness();
      const review = await h.triggerPendingFallback();
      const turnsBefore = h.counts().turnCalls;
      h.setMoveHook(async () => {
        h.removeDeepRole();
      });
      const outcome = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: review.fallbackId,
        expectedVersion: review.version,
      });
      expect(outcome.status).toBe("refused");
      if (outcome.status === "refused") {
        expect(outcome.reason).toBe("model-unavailable");
      }
      expect(h.counts().turnCalls - turnsBefore).toBe(0);
    }
  });

  it("anchors fallback 15-minute expiry strictly to original turn start (fails at t=14m, approval at t=16m rejected with 0 starts)", async () => {
    const { connection, journal } = createDb();
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => NOW,
    });
    let clock = NOW_MS;
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0",
      coordinator: true,
      executionPolicy: "auto-accept-edits",
    });
    const threads = new Map<string, ThreadWithCheckout>([[String(COORD_ID), coordinator]]);
    let workerState: "working" | "idle" = "working";
    let firstTurnFailed = false;
    let latestWorkerTurn: { readonly id: string; readonly failed?: boolean } | undefined = {
      id: "op-t0",
    };
    let replacementTurnStarts = 0;
    let moveCalls = 0;

    const service = new CoordinatorService({
      now: () => clock,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => ({ coordinatorStarting: "start-without-asking" }),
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
          : { state: workerState, latestTurn: latestWorkerTurn },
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
      startHostTurn: async (_workerId: ThreadId) => {
        if (firstTurnFailed) {
          replacementTurnStarts += 1;
          return { status: "started", operationId: "op-replacement" };
        }
        return { status: "started", operationId: "op-t0" };
      },
      moveWorkerToModel: async (
        worker: ThreadWithCheckout,
        candidate: { readonly providerInstanceId: string; readonly modelId: string },
      ) => {
        moveCalls += 1;
        threads.set(String(worker.id), {
          ...worker,
          providerInstanceId:
            candidate.providerInstanceId as ThreadWithCheckout["providerInstanceId"],
          modelId: candidate.modelId as ThreadWithCheckout["modelId"],
        });
        return "moved";
      },
      propose: () => ({ status: "refused", message: "unused" }),
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    } as never);

    // t = 0m: start worker's original first turn.
    await service.start({
      callerThreadId: String(COORD_ID),
      windowId: WINDOW_ID,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Slow startup worker",
        prompt: "Update Release 2.0 site copy.",
        task: "feature",
        size: "normal",
      },
    });

    // t = 14m: original first turn fails before work -> fallback offer created.
    clock += 14 * 60_000;
    workerState = "idle";
    firstTurnFailed = true;
    latestWorkerTurn = { id: "op-t0", failed: true };
    await service.sweep();
    const review = service.fallbackReviewsOf(String(COORD_ID))[0];
    expect(review).toBeDefined();
    expect(review?.status).toBe("pending");

    // t = 16m (only 2m after failure, but 16m after original turn start) -> MUST expire!
    clock += 2 * 60_000;
    const outcome = await service.resolveFallbackReview(String(COORD_ID), {
      kind: "approve-first-turn-fallback",
      coordinatorThreadId: COORD_ID,
      fallbackId: review!.fallbackId,
      expectedVersion: review!.version,
    });
    expect(outcome.status).toBe("refused");
    if (outcome.status === "refused") {
      expect(outcome.reason).toBe("fallback-not-eligible");
      expect(outcome.message).toMatch(/15 minutes/i);
    }
    expect(moveCalls).toBe(0);
    expect(replacementTurnStarts).toBe(0);
    expect(service.fallbackReviewsOf(String(COORD_ID))[0]?.status).toBe("superseded");
  });

  it("commits proposal queuing atomically with creating guard so version conflicts or queueing refusals leave zero orphaned staged dispatch", async () => {
    const { connection, journal } = createDb();
    const coordinator = makeThread(COORD_ID, { title: "Release 2.0", coordinator: true });
    const buildWorker = makeThread(BUILD_ID, {
      title: "Build release candidate",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(BUILD_ID), buildWorker],
    ]);
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => NOW,
    });
    let failStagedQueue = false;
    let releaseCreate: (() => void) | undefined;
    let onCreateEntered: (() => void) | undefined;
    const createEntered = new Promise<void>((resolve) => {
      onCreateEntered = resolve;
    });
    const coordinatorService = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    });

    const planner = new CodePlannerService({
      persistence: {
        connection,
        journal,
        readProject: () =>
          ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
        readThreadWithCheckout: (id: ThreadId) => threads.get(String(id)),
        readThreadsWithCheckout: () => [...threads.values()],
      } as unknown as PersistenceService,
      uuid: () => randomUUID(),
      clock: () => NOW,
      canAccessProject: () => true,
      isMarkedWithOutsideContent: () => false,
      createThread: async (_windowId, command) => {
        onCreateEntered?.();
        await new Promise<void>((resolve) => {
          releaseCreate = resolve;
        });
        const createdId =
          command.kind === THREAD_COMMAND.checkout.createManaged
            ? command.threadId
            : command.thread.id;
        const created = makeThread(decodeThreadId(String(createdId)), {
          title: "Dependent review",
          coordinatorThreadId: COORD_ID,
        });
        threads.set(String(created.id), created);
        return { kind: "managed-thread-created", thread: created } as never;
      },
      queueStagedProposal: (input) => {
        if (failStagedQueue) {
          return {
            status: "refused",
            reason: "creation-not-started",
            message: "Simulated queue failure.",
          };
        }
        return coordinatorService.queueApprovedProposalStart(input);
      },
    });

    const proposed = planner.proposeForCoordinator(
      COORD_ID,
      { title: "Dependent review", intent: "Review after build." },
      {
        executionPolicy: "approval-gated",
        task: "review",
        size: "normal",
        after: [String(BUILD_ID)],
      },
    );
    expect(proposed.status).toBe("proposed");
    if (proposed.status !== "proposed") return;

    // (a) Stale version conflict leaves zero staged start in the journal.
    const stale = await planner.resolveProposal(WINDOW_ID, {
      kind: "queue-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: 99,
    });
    expect(stale.status).toBe("refused");
    if (stale.status === "refused") expect(stale.reason).toBe("proposal-changed");
    expect(stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);

    // (b) If queueStagedProposal refuses inside the transaction, proposal stays pending (rolled back) with zero staged start!
    failStagedQueue = true;
    const entry = planner
      .readView(WINDOW_ID, PROJECT_ID)
      .proposals.find((item) => String(item.proposal.id) === String(proposed.proposal.id))!;
    const rolledBack = await planner.resolveProposal(WINDOW_ID, {
      kind: "queue-planner-work-proposal",
      proposalId: proposed.proposal.id,
      expectedVersion: entry.proposalVersion,
    });
    expect(rolledBack.status).toBe("refused");
    expect(stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
    const afterRollback = planner
      .readView(WINDOW_ID, PROJECT_ID)
      .proposals.find((item) => String(item.proposal.id) === String(proposed.proposal.id))!;
    expect(afterRollback.proposal.status).toBe("pending");
    expect(afterRollback.proposalVersion).toBe(entry.proposalVersion);

    // (c) Concurrent/in-progress `creating` attempt refuses queuing with zero orphaned staged start.
    failStagedQueue = false;
    threads.set(
      String(BUILD_ID),
      makeThread(BUILD_ID, {
        title: "Build release candidate",
        coordinatorThreadId: COORD_ID,
        markedDoneAt: NOW,
      }),
    );
    const confirmInFlight = planner.resolveProposal(WINDOW_ID, {
      kind: "confirm-planner-work-proposal",
      proposalId: afterRollback.proposal.id,
      expectedVersion: afterRollback.proposalVersion,
      creation: makeCreationCommand(String(SITE_ID), "Dependent review"),
    });
    await createEntered;
    const whileCreating = await planner.resolveProposal(WINDOW_ID, {
      kind: "queue-planner-work-proposal",
      proposalId: afterRollback.proposal.id,
      expectedVersion: (Number(afterRollback.proposalVersion) + 1) as never,
    });
    expect(whileCreating.status).toBe("refused");
    if (whileCreating.status === "refused") expect(whileCreating.reason).toBe("proposal-changed");
    expect(stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
    releaseCreate?.();
    const confirmDone = await confirmInFlight;
    expect(confirmDone.status).toBe("confirmed");
    expect(stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);
  });

  it("keeps multi-stage sibling dependency chain A -> B -> C waiting cleanly across sweeps without blocking C", async () => {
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
    const workerA = makeThread(BUILD_ID, {
      title: "Step A",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(BUILD_ID), workerA],
    ]);
    const propBId = "50000000-0000-4000-8000-0000000000b1";
    const propCId = "50000000-0000-4000-8000-0000000000c1";
    const stagedBId = "90000000-0000-4000-8000-0000000000b1";
    const stagedCId = "90000000-0000-4000-8000-0000000000c1";
    const proposalB = decodeCodePlannerWorkProposal({
      id: propBId,
      projectId: PROJECT_ID,
      plannerThreadId: COORD_ID,
      title: "Step B",
      intent: "Run step B after A.",
      fromCoordinator: true,
      status: "queued",
      proposedAt: NOW,
      resolvedAt: NOW,
      stagedStartId: stagedBId,
      waitingFor: [String(BUILD_ID)],
      workerOptions: { executionPolicy: "approval-gated", after: [String(BUILD_ID)] },
    });
    const proposalC = decodeCodePlannerWorkProposal({
      id: propCId,
      projectId: PROJECT_ID,
      plannerThreadId: COORD_ID,
      title: "Step C",
      intent: "Run step C after B.",
      fromCoordinator: true,
      status: "queued",
      proposedAt: NOW,
      resolvedAt: NOW,
      stagedStartId: stagedCId,
      waitingFor: [propBId],
      workerOptions: { executionPolicy: "approval-gated", after: [propBId] },
    });
    const proposals = new Map([
      [propBId, { proposal: proposalB, proposalVersion: 2 }],
      [propCId, { proposal: proposalC, proposalVersion: 2 }],
    ]);
    const createdWorkers: Array<{
      readonly title: string;
      readonly after?: ReadonlyArray<ThreadId>;
    }> = [];

    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async (
        _windowId: WindowId,
        command: CheckoutThreadCommand,
        ctx: { readonly coordinatorAfter?: ReadonlyArray<ThreadId> },
      ) => {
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
            ...(ctx.coordinatorAfter === undefined
              ? {}
              : { coordinatorAfter: ctx.coordinatorAfter }),
          });
          threads.set(String(created.id), created);
          createdWorkers.push({
            title: command.title,
            ...(ctx.coordinatorAfter === undefined ? {} : { after: ctx.coordinatorAfter }),
          });
          return { kind: "managed-thread-created", thread: created } as never;
        }
        return { kind: "branches-listed", branches: ["main"] } as never;
      },
      startHostTurn: async () => ({ status: "started", operationId: randomUUID() }),
      propose: () => ({ status: "refused", message: "unused" }),
      readAssignmentProposal: (id: string) => proposals.get(id)?.proposal,
      readProposals: () => [...proposals.values()],
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    } as never);

    service.queueApprovedProposalStart({
      proposal: proposalB,
      windowId: WINDOW_ID,
      after: [String(BUILD_ID)],
      stagedStartId: stagedBId,
    });
    service.queueApprovedProposalStart({
      proposal: proposalC,
      windowId: WINDOW_ID,
      after: [propBId],
      stagedStartId: stagedCId,
    });

    // Sweep while A is still open: BOTH B and C stay queued (C is NOT blocked as unknown!).
    await service.sweep();
    expect(stagedStarts.openFor(String(COORD_ID)).map((s) => s.stagedStartId)).toEqual([
      stagedBId,
      stagedCId,
    ]);
    expect(createdWorkers).toHaveLength(0);

    // Settle A -> B dispatches; C STILL waits cleanly for B to settle!
    threads.set(String(BUILD_ID), { ...workerA, completedAt: NOW });
    await service.sweep();
    expect(createdWorkers.map((w) => w.title)).toEqual(["Step B"]);
    expect(stagedStarts.openFor(String(COORD_ID)).map((s) => s.stagedStartId)).toEqual([stagedCId]);

    // Settle B -> C dispatches with recorded coordinatorAfter pointing to B's worker thread!
    const workerB = [...threads.values()].find((t) => t.title === "Step B")!;
    threads.set(String(workerB.id), { ...workerB, completedAt: NOW });
    await service.sweep();
    expect(createdWorkers.map((w) => w.title)).toEqual(["Step B", "Step C"]);
    expect(createdWorkers[1]?.after).toEqual([workerB.id]);
    expect(stagedStarts.openFor(String(COORD_ID))).toHaveLength(0);

    // Settle AND archive C -> C MUST retain terminal settled state in the graph (NEVER queued or capacity-waiting!).
    const workerC = [...threads.values()].find((t) => t.title === "Step C")!;
    threads.set(String(workerC.id), { ...workerC, completedAt: NOW, lifecycle: "archived" });
    const snapshot = service.workspaceGraphSnapshot(String(COORD_ID));
    expect(snapshot).toBeDefined();
    const decoded = decodeCoordinatorWorkspaceGraphSnapshot(snapshot);
    const nodeC = decoded.nodes.find((node) => node.title === "Step C");
    expect(nodeC).toBeDefined();
    expect(nodeC?.kind).toBe("worker");
    expect(nodeC?.status).toBe("settled");
    expect(nodeC?.waitingReason).toBeUndefined();
    expect(nodeC?.threadId).toBe(workerC.id);
  });

  it("persists durable automatic-start routing history separately from manual proposals and ignores later worker edits or starting-mode changes", async () => {
    const { connection, journal } = createDb();
    const stagedStarts = createCoordinatorStagedStartJournal({
      journal,
      connection,
      clock: () => NOW,
    });
    let startingMode: "start-without-asking" | "propose-for-approval" = "start-without-asking";
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0",
      coordinator: true,
      executionPolicy: "auto-accept-edits",
    });
    const manualWorker = makeThread(SITE_ID, {
      title: "Manually approved worker",
      coordinatorThreadId: COORD_ID,
      providerInstanceId: PROVIDER_B,
      modelId: "claude-opus-4-6" as never,
      executionPolicy: "approval-gated",
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), manualWorker],
    ]);

    const buildService = () =>
      new CoordinatorService({
        now: () => NOW_MS,
        uuid: () => randomUUID(),
        readThread: (id: string) => threads.get(id),
        readThreads: () => [...threads.values()],
        readProject: () =>
          ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
        readSettings: () => ({ coordinatorStarting: startingMode }),
        isDesignatedPlanner: () => false,
        isMarked: () => false,
        isStrict: () => false,
        threadActivity: () => ({ state: "idle", latestTurn: undefined }),
        providerKnown: () => true,
        candidateFacts: (
          _project: Project,
          candidate: { readonly providerInstanceId: string; readonly modelId: string },
        ) => ({
          label: String(candidate.modelId),
          providerName:
            String(candidate.providerInstanceId) === PROVIDER_A ? "OpenAI" : "Anthropic",
          providerKind:
            String(candidate.providerInstanceId) === PROVIDER_A ? "openai" : "anthropic",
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
              executionPolicy: command.executionPolicy,
            });
            threads.set(String(created.id), created);
            return { kind: "managed-thread-created", thread: created } as never;
          }
          return { kind: "branches-listed", branches: ["main"] } as never;
        },
        startHostTurn: async () => ({ status: "started", operationId: "op-auto-1" }),
        propose: () => ({ status: "refused", message: "unused" }),
        stagedStarts,
        counts: createCoordinatorCountStore(connection),
      } as never);

    const service1 = buildService();
    const autoStarted = await service1.start({
      callerThreadId: String(COORD_ID),
      windowId: WINDOW_ID,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Automatic build",
        prompt: "Build release candidate automatically.",
        providerInstanceId: PROVIDER_A,
        modelId: "gpt-5",
        level: "auto-accept-edits",
      },
    });
    expect(autoStarted.isError).toBe(false);
    const autoWorker = [...threads.values()].find((t) => t.title === "Automatic build")!;

    // Mutate the automatic worker's live model & access level, switch startingMode to
    // propose-for-approval, and simulate a host restart!
    threads.set(String(autoWorker.id), {
      ...autoWorker,
      providerInstanceId: PROVIDER_B,
      modelId: "claude-opus-4-6" as never,
      executionPolicy: "approval-gated",
    });
    startingMode = "propose-for-approval";

    const service2 = buildService();
    const snap = service2.workspaceGraphSnapshot(String(COORD_ID));
    expect(snap).toBeDefined();
    // Only the durable automatic start is present — NEVER the manually approved worker!
    expect(snap?.automaticRecords).toHaveLength(1);
    expect(snap?.automaticRecords[0]).toMatchObject({
      dispatchMode: "automatic",
      workerThreadId: autoWorker.id,
      title: "Automatic build",
      providerInstanceId: PROVIDER_A,
      modelId: "gpt-5",
      accessLevel: "auto-accept-edits",
      recordedAt: NOW,
    });
  });

  /**
   * One coordinator whose Done when asks for green required checks on octo/site#42,
   * one worker that owns that pull request, a saved pull request row and a forge.
   */
  function makeChecksHarness(input: {
    readonly savedRow: () => {
      readonly checks: "passing" | "pending" | "failing" | "unknown";
      readonly headSha: string;
    };
    readonly forge?: () => {
      readonly headSha: string;
      readonly requiredChecks: "green" | "pending" | "failing";
    };
    /** What an earlier run of the host recorded as met, as a restart finds it. */
    readonly satisfied?: Map<string, string>;
    /** A second coordinator that only waits for the same pull request to merge. */
    readonly otherCoordinatorWaitsForMerge?: true;
  }) {
    const { connection } = createDb();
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
        ],
      },
    });
    const worker = makeThread(SITE_ID, { title: "Update site", coordinatorThreadId: COORD_ID });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    if (input.otherCoordinatorWaitsForMerge === true) {
      const otherId = decodeThreadId("10000000-0000-4000-8000-0000000000c2");
      threads.set(
        String(otherId),
        makeThread(otherId, {
          title: "Ship the site",
          coordinator: true,
          coordinatorDoneWhen: {
            items: [
              {
                kind: "pull-request-merged",
                repositoryOwner: "octo",
                repositoryName: "site",
                number: 42,
              },
            ],
          },
        }),
      );
    }
    const satisfied = input.satisfied ?? new Map<string, string>();
    const forge = input.forge;
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      wakes: {
        decided: () => {},
        settled: () => {},
        open: () => [],
        markDoneWhenSatisfied: (threadId, conditionKey) => {
          satisfied.set(threadId, conditionKey);
        },
        resetDoneWhen: (threadId) => {
          satisfied.delete(threadId);
        },
        satisfiedDoneWhen: () => new Map(satisfied),
      },
      ...(forge === undefined
        ? {}
        : {
            observePullRequest: async (
              _target: unknown,
              asked?: { readonly requiredChecks?: boolean },
            ) => {
              const answer = forge();
              return {
                status: "observed" as const,
                state: "open" as const,
                repositoryOwner: "octo",
                repositoryName: "site",
                number: 42,
                headSha: answer.headSha,
                // The forge reads required checks only for a caller that asks.
                ...(asked?.requiredChecks === false
                  ? {}
                  : { checksHeadSha: answer.headSha, requiredChecks: answer.requiredChecks }),
              };
            },
          }),
      workerPullRequestHead: () => {
        const row = input.savedRow();
        return {
          repositoryOwner: "octo",
          repositoryName: "site",
          number: 42,
          state: "open" as const,
          checks: row.checks,
          headSha: row.headSha,
          checksHeadSha: row.headSha,
        };
      },
      counts: createCoordinatorCountStore(connection),
    });
    const condition = () =>
      decodeCoordinatorWorkspaceGraphSnapshot(service.workspaceGraphSnapshot(String(COORD_ID)))
        .doneWhen[0];
    return { service, satisfied, condition };
  }

  it("never takes a required-checks verdict from the saved pull request row", async () => {
    const head = "a".repeat(40);
    // The saved row says every check passes on the current head. A required
    // check that has not reported yet is not in that summary, so this is not
    // "required checks green" until the forge says so.
    const unread = makeChecksHarness({ savedRow: () => ({ checks: "passing", headSha: head }) });
    await unread.service.sweep();
    expect(unread.condition()?.met).toBe(false);
    expect(unread.satisfied.size).toBe(0);

    const read = makeChecksHarness({
      savedRow: () => ({ checks: "passing", headSha: head }),
      forge: () => ({ headSha: head, requiredChecks: "green" }),
    });
    expect(read.condition()?.met).toBe(false);
    expect(read.condition()?.statusReason).toMatch(/not been read from the forge/i);
    await read.service.sweep();
    expect(read.condition()?.met).toBe(true);
    expect(read.satisfied.size).toBe(1);
  });

  it("meets required checks green while an optional check is red", async () => {
    const head = "a".repeat(40);
    // The saved row summarises every check, so one red optional check makes
    // it "failing". The forge read of required checks says green.
    const harness = makeChecksHarness({
      savedRow: () => ({ checks: "failing", headSha: head }),
      forge: () => ({ headSha: head, requiredChecks: "green" }),
    });
    await harness.service.sweep();

    expect(harness.satisfied.size).toBe(1);
    expect(harness.condition()?.met).toBe(true);
    expect(harness.condition()?.statusReason).toBe(
      "Required checks passed on the current revision.",
    );
  });

  it("still shows required checks as met after a restart dropped the forge read", async () => {
    const head = "a".repeat(40);
    const savedRow = () => ({ checks: "passing" as const, headSha: head });
    const before = makeChecksHarness({
      savedRow,
      forge: () => ({ headSha: head, requiredChecks: "green" }),
    });
    await before.service.sweep();
    expect(before.condition()?.met).toBe(true);

    // A restart keeps the recorded outcome and drops the read it was met on.
    let reads = 0;
    const after = makeChecksHarness({
      savedRow,
      forge: () => {
        reads += 1;
        return { headSha: head, requiredChecks: "green" };
      },
      satisfied: before.satisfied,
    });
    await after.service.sweep();
    // A met condition is not read again, so no new read could ever arrive.
    expect(reads).toBe(0);
    expect(after.condition()?.met).toBe(true);
    expect(after.condition()?.statusReason).toBe(
      "Required checks passed when this condition was met.",
    );
  });

  it("keeps one coordinator's checks read when another only waits for the same pull request to merge", async () => {
    const head = "a".repeat(40);
    const harness = makeChecksHarness({
      savedRow: () => ({ checks: "passing", headSha: head }),
      forge: () => ({ headSha: head, requiredChecks: "green" }),
      otherCoordinatorWaitsForMerge: true,
    });
    await harness.service.sweep();

    // The other coordinator's read asked for no checks. It does not replace
    // the read this coordinator's verdict stands on.
    expect(harness.condition()?.met).toBe(true);
    expect(harness.condition()?.statusReason).toBe(
      "Required checks passed on the current revision.",
    );
  });

  it("trusts the fresh forge head over an older saved pull request row", async () => {
    const oldHead = "a".repeat(40);
    const newHead = "b".repeat(40);
    // The saved row was last refreshed before the worker pushed. The forge
    // read is newer: it reports the new head, with green required checks.
    const harness = makeChecksHarness({
      savedRow: () => ({ checks: "pending", headSha: oldHead }),
      forge: () => ({ headSha: newHead, requiredChecks: "green" }),
    });
    await harness.service.sweep();

    expect(harness.satisfied.size).toBe(1);
    expect(harness.condition()?.met).toBe(true);
    expect(harness.condition()?.expectedHeadSha).toBe(newHead);
  });

  it("surfaces workerSpend and passive workerPendingRequests with exact requestKey in workspaceGraphSnapshot", () => {
    const { connection } = createDb();
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0",
      coordinator: true,
    });
    const worker = makeThread(SITE_ID, {
      title: "Update site",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "waiting-for-person", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      workerSpend: (ids) =>
        new Map(ids.map((id) => [id, { kind: "provider-recorded" as const, amountUsd: 0.42 }])),
      workerPendingRequests: (workerThreadId) =>
        workerThreadId === String(SITE_ID)
          ? [
              {
                requestKey: `checkout:${workerThreadId}:req-exact-42`,
                kind: "permission" as const,
                summary: "Run deploy verification command",
              },
            ]
          : [],
      counts: createCoordinatorCountStore(connection),
    });

    const snapshot = service.workspaceGraphSnapshot(String(COORD_ID));
    expect(snapshot?.earlierSpend).toMatchObject({
      reportedUsd: 0.42,
      reportedWorkerCount: 1,
      apiEquivalentWorkerCount: 0,
      unpricedWorkerCount: 0,
    });
    const node = snapshot?.nodes.find((item) => item.threadId === SITE_ID);
    expect(node?.pendingRequest).toEqual({
      requestKey: `checkout:${String(SITE_ID)}:req-exact-42`,
      kind: "permission",
      summary: "Run deploy verification command",
    });
  });

  it("hides a worker moved to a Project the viewer cannot reach: its record, its conditions and its spend", () => {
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
          { kind: "thread-done", threadId: SITE_ID },
          { kind: "thread-done", threadId: NOTES_ID },
        ],
      },
    });
    // Started by this coordinator in its own Project, then moved away.
    const movedWorker = makeThread(SITE_ID, {
      title: "Rotate staging credentials",
      coordinatorThreadId: COORD_ID,
      projectId: RESTRICTED_PROJECT_ID,
    });
    // Named by a condition, never a worker of this coordinator, moved away.
    const movedThread = makeThread(NOTES_ID, {
      title: "Private incident notes",
      projectId: RESTRICTED_PROJECT_ID,
    });
    const stayedWorker = makeThread(BUILD_ID, {
      title: "Build release candidate",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), movedWorker],
      [String(NOTES_ID), movedThread],
      [String(BUILD_ID), stayedWorker],
    ]);
    stagedStarts.recordAutomaticStart?.(String(COORD_ID), {
      dispatchMode: "automatic",
      assignmentId: String(SITE_ID),
      workerThreadId: SITE_ID,
      title: "Rotate staging credentials",
      destinationProjectId: PROJECT_ID,
      destinationProjectName: "Release 2.0",
      branchBase: "prod-hotfix",
      providerInstanceId: PROVIDER_A,
      providerName: "Anthropic",
      modelId: "claude-sonnet-4-6" as never,
      modelName: "Claude Sonnet 4.6",
      selectionReason: "Needs the credentials runbook.",
      accessLevel: "approval-gated",
      prerequisites: [],
      recordedAt: NOW,
    });
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("start-without-asking"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      workerSpend: (ids) =>
        new Map(
          ids.map((id) => [
            id,
            {
              kind: "provider-recorded" as const,
              amountUsd: id === String(SITE_ID) ? 7 : 0.5,
            },
          ]),
        ),
      workerPendingRequests: (threadId) =>
        threadId === String(NOTES_ID) || threadId === String(SITE_ID)
          ? [
              {
                requestKey: `checkout:${threadId}:req-1`,
                kind: "permission" as const,
                summary: "Read the incident vault",
              },
            ]
          : [],
      stagedStarts,
      counts: createCoordinatorCountStore(connection),
    });

    const snapshot = service.workspaceGraphSnapshot(String(COORD_ID), {
      canViewProject: (projectId) => String(projectId) === String(PROJECT_ID),
    });
    const shown = JSON.stringify(snapshot);
    expect(shown).not.toContain("Rotate staging credentials");
    expect(shown).not.toContain("Private incident notes");
    expect(shown).not.toContain("Read the incident vault");
    expect(shown).not.toContain("prod-hotfix");
    expect(shown).not.toContain("Needs the credentials runbook.");

    // The start record names the worker's model, provider, role and access
    // level, so it is left out whole.
    expect(snapshot?.automaticRecords).toHaveLength(0);
    // Only the worker the viewer can reach counts toward earlier spend.
    expect(snapshot?.earlierSpend).toMatchObject({ reportedUsd: 0.5, reportedWorkerCount: 1 });
    // The condition on the moved worker is hidden. The one on the moved
    // thread stays, unmet, with no title and no request text.
    expect(snapshot?.doneWhen).toHaveLength(1);
    expect(snapshot?.doneWhen[0]).toMatchObject({
      met: false,
      statusReason: "Thread is no longer in this Project.",
    });
    expect(snapshot?.doneWhen[0]).not.toHaveProperty("pendingRequestKey");

    // A viewer who reaches both Projects still sees the worker and its spend.
    const full = service.workspaceGraphSnapshot(String(COORD_ID), {
      canViewProject: () => true,
    });
    expect(full?.automaticRecords[0]?.title).toBe("Rotate staging credentials");
    expect(full?.earlierSpend).toMatchObject({ reportedUsd: 7.5, reportedWorkerCount: 2 });
  });

  it("shows green Done when checks as stale once the worker remote head advances", async () => {
    const { connection } = createDb();
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);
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
        ],
      },
    });
    const worker = makeThread(SITE_ID, {
      title: "Update site",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    let liveHeadSha = shaA;
    let liveChecks: "passing" | "failing" = "passing";
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      observePullRequest: async () => ({
        status: "observed",
        state: "open",
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        headSha: shaA,
        checksHeadSha: shaA,
        requiredChecks: "green",
      }),
      workerPullRequestHead: () => ({
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        state: "open",
        checks: liveChecks,
        headSha: liveHeadSha,
        checksHeadSha: liveHeadSha,
      }),
      counts: createCoordinatorCountStore(connection),
    });

    // Sweep observes green checks on SHA A -> Done when is met on SHA A.
    await service.sweep();
    const greenSnap = decodeCoordinatorWorkspaceGraphSnapshot(
      service.workspaceGraphSnapshot(String(COORD_ID)),
    );
    expect(greenSnap.doneWhen[0]?.met).toBe(true);
    expect(greenSnap.doneWhen[0]?.expectedHeadSha).toBe(shaA);

    // Worker remote head advances to SHA B with failing checks -> historical SHA A observation MUST NOT keep met: true!
    liveHeadSha = shaB;
    liveChecks = "failing";
    const failingSnap = decodeCoordinatorWorkspaceGraphSnapshot(
      service.workspaceGraphSnapshot(String(COORD_ID)),
    );
    expect(failingSnap.doneWhen[0]?.met).toBe(false);
    expect(failingSnap.doneWhen[0]?.expectedHeadSha).toBe(shaB);
    // The checks the host read were for SHA A. The saved row's own summary
    // counts every check, so it is never shown as a required-checks verdict.
    expect(failingSnap.doneWhen[0]?.observedHeadSha).toBe(shaA);
    expect(failingSnap.doneWhen[0]?.staleRevision).toBe(true);
    expect(failingSnap.doneWhen[0]?.statusReason).not.toMatch(/failing/i);
  });

  it("preserves mixed spend classification ($1 recorded + $2 estimated + 1 unpriced) from usage_record_projection", () => {
    const { connection } = createDb();
    const insertUsage = (
      reconciliationId: string,
      costUsdMicros: number | null,
      costKind: "provider-recorded" | "api-estimate" | null,
      sequence: number,
    ) => {
      connection
        .prepare(
          `INSERT INTO usage_record_projection (
            reconciliation_id, subject_type, subject_id, provider_instance_id, model_id,
            request_shape, quality, input_tokens, output_tokens, reasoning_tokens,
            cache_read_input_tokens, cache_write_input_tokens, provider_execution_duration_ms,
            cost_usd_micros, cost_kind,
            planned_input_tokens, variance_tokens, schema_version, attribution_json,
            observed_at, last_sequence, host_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          reconciliationId,
          "thread.checkout",
          String(SITE_ID),
          String(PROVIDER_A),
          "claude-sonnet-4-6",
          "code-provider-turn",
          "exact",
          1000,
          500,
          null,
          null,
          null,
          null,
          costUsdMicros,
          costKind,
          1000,
          0,
          2,
          "[]",
          NOW,
          sequence,
          "local",
        );
    };
    insertUsage(randomUUID(), 1_000_000, "provider-recorded", 1);
    insertUsage(randomUUID(), 2_000_000, "api-estimate", 2);
    insertUsage(randomUUID(), null, null, 3);

    const coordinator = makeThread(COORD_ID, { title: "Release 2.0", coordinator: true });
    const worker = makeThread(SITE_ID, {
      title: "Mixed spend worker",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      workerSpend: (ids) => readCoordinatorWorkerSpend(connection, ids),
      counts: createCoordinatorCountStore(connection),
    });

    const snapshot = decodeCoordinatorWorkspaceGraphSnapshot(
      service.workspaceGraphSnapshot(String(COORD_ID)),
    );
    expect(snapshot.earlierSpend.reportedUsd).toBe(1);
    expect(snapshot.earlierSpend.reportedWorkerCount).toBe(1);
    expect(snapshot.earlierSpend.apiEquivalentUsd).toBe(2);
    expect(snapshot.earlierSpend.apiEquivalentWorkerCount).toBe(1);
    expect(snapshot.earlierSpend.unpricedWorkerCount).toBe(1);
  });

  it("clamps doneWhen.statusReason to 400 characters when a worker has a 400-character pending request summary", () => {
    const { connection } = createDb();
    const longSummary = `${"A".repeat(350)} ${"B".repeat(49)}`;
    expect(longSummary.length).toBe(400);
    const coordinator = makeThread(COORD_ID, {
      title: "Release 2.0",
      coordinator: true,
      coordinatorDoneWhen: {
        items: [{ kind: "thread-done", threadId: SITE_ID }],
      },
    });
    const worker = makeThread(SITE_ID, {
      title: "Update site",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "waiting-for-person", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      workerPendingRequests: (workerThreadId) =>
        workerThreadId === String(SITE_ID)
          ? [
              {
                requestKey: `checkout:${workerThreadId}:req-long-400`,
                kind: "permission",
                summary: longSummary,
              },
            ]
          : [],
      counts: createCoordinatorCountStore(connection),
    });

    const rawSnapshot = service.workspaceGraphSnapshot(String(COORD_ID));
    expect(rawSnapshot).toBeDefined();
    const decoded = decodeCoordinatorWorkspaceGraphSnapshot(rawSnapshot);
    expect(decoded.doneWhen).toHaveLength(1);
    expect(decoded.doneWhen[0]!.statusReason.length).toBeLessThanOrEqual(400);
    expect(decoded.doneWhen[0]!.statusReason).toContain("Waiting on request");
    expect(decoded.doneWhen[0]!.statusReason).toContain("before settling.");
  });

  it("treats a forge read as stale when the worker PR head advances while the read is in flight: 0 satisfactions and met: false", async () => {
    const { connection } = createDb();
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);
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
        ],
      },
    });
    const worker = makeThread(SITE_ID, {
      title: "Update site",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    let liveHeadSha = shaA;
    let liveChecks: "passing" | "failing" = "passing";
    let releaseForgeRead: (() => void) | undefined;
    let notifyForgeEntered: (() => void) | undefined;
    const forgeEntered = new Promise<void>((resolve) => {
      notifyForgeEntered = resolve;
    });
    const recordedSatisfactions: Array<{
      readonly threadId: string;
      readonly conditionKey: string;
    }> = [];
    const satisfiedDoneWhen = new Map<string, string>();

    const service = new CoordinatorService({
      now: () => NOW_MS,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      wakes: {
        decided: () => {},
        settled: () => {},
        open: () => [],
        markDoneWhenSatisfied: (threadId, conditionKey) => {
          recordedSatisfactions.push({ threadId, conditionKey });
          satisfiedDoneWhen.set(threadId, conditionKey);
        },
        resetDoneWhen: (threadId) => {
          satisfiedDoneWhen.delete(threadId);
        },
        satisfiedDoneWhen: () => new Map(satisfiedDoneWhen),
      },
      observePullRequest: async () => {
        notifyForgeEntered?.();
        await new Promise<void>((resolve) => {
          releaseForgeRead = resolve;
        });
        return {
          status: "observed",
          state: "open",
          repositoryOwner: "octo",
          repositoryName: "site",
          number: 42,
          headSha: shaA,
          checksHeadSha: shaA,
          requiredChecks: "green",
        };
      },
      workerPullRequestHead: () => ({
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        state: "open",
        checks: liveChecks,
        headSha: liveHeadSha,
        checksHeadSha: liveHeadSha,
      }),
      counts: createCoordinatorCountStore(connection),
    });

    // Start sweep; suspend inside the forge read while live worker head is green SHA A.
    const sweepPromise = service.sweep();
    await forgeEntered;

    // While the forge read for SHA A is in flight, worker head advances to failing SHA B.
    liveHeadSha = shaB;
    liveChecks = "failing";
    releaseForgeRead?.();
    await sweepPromise;

    // Stale in-flight forge response for SHA A MUST NOT record satisfaction or show met: true.
    expect(recordedSatisfactions).toHaveLength(0);
    expect(satisfiedDoneWhen.size).toBe(0);
    const snapshot = decodeCoordinatorWorkspaceGraphSnapshot(
      service.workspaceGraphSnapshot(String(COORD_ID)),
    );
    expect(snapshot.doneWhen).toHaveLength(1);
    expect(snapshot.doneWhen[0]?.met).toBe(false);
    expect(snapshot.doneWhen[0]?.expectedHeadSha).toBe(shaB);
    // The forge answer was for SHA A, so it is stale for SHA B. No verdict is
    // made up for SHA B from the saved row.
    expect(snapshot.doneWhen[0]?.observedHeadSha).toBe(shaA);
    expect(snapshot.doneWhen[0]?.staleRevision).toBe(true);
    expect(snapshot.doneWhen[0]?.statusReason).not.toMatch(/failing/i);
  });

  it("revalidates live role eligibility and Ask before using consent after moveWorkerToModel during automatic first-turn fallback", async () => {
    const makeAutoFallbackHarness = () => {
      const { connection, journal } = createDb();
      const stagedStarts = createCoordinatorStagedStartJournal({
        journal,
        connection,
        clock: () => new Date(clock).toISOString(),
      });
      let clock = NOW_MS;
      const coordinator = makeThread(COORD_ID, {
        title: "Release 2.0",
        coordinator: true,
        executionPolicy: "auto-accept-edits",
      });
      const threads = new Map<string, ThreadWithCheckout>([[String(COORD_ID), coordinator]]);
      let includeDeepRole = true;
      let deepAskBeforeUsing = false;
      let firstTurnFailed = false;
      let workerState: "working" | "idle" = "working";
      let latestWorkerTurn: { readonly id: string; readonly failed?: boolean } | undefined;
      let initialTurnCount = 0;
      let replacementTurnStarts = 0;
      let moveCalls = 0;
      let moveHook: (() => Promise<void>) | undefined;

      const service = new CoordinatorService({
        now: () => clock,
        uuid: () => randomUUID(),
        readThread: (id: string) => threads.get(id),
        readThreads: () => [...threads.values()],
        readProject: () =>
          ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
        readSettings: () => ({ coordinatorStarting: "start-without-asking" }),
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
              ...(includeDeepRole
                ? [
                    {
                      id: "deep",
                      ...(deepAskBeforeUsing ? { askBeforeUsing: true as const } : {}),
                      candidates: [
                        {
                          hostId: "00000000-0000-4000-8000-0000000000aa",
                          providerInstanceId: PROVIDER_B,
                          modelId: "claude-opus-4-6",
                        },
                      ],
                    },
                  ]
                : []),
            ],
          },
        }),
        isDesignatedPlanner: () => false,
        isMarked: () => false,
        isStrict: () => false,
        threadActivity: (id: string) =>
          id === String(COORD_ID)
            ? { state: "idle", latestTurn: undefined }
            : { state: workerState, latestTurn: latestWorkerTurn },
        firstTurnFailedBeforeWork: () => firstTurnFailed,
        providerKnown: () => true,
        candidateFacts: (
          _project: Project,
          candidate: { readonly providerInstanceId: string; readonly modelId: string },
        ) => ({
          label: String(candidate.modelId) === "gpt-5" ? "GPT-5" : "Claude Opus 4.6",
          providerName:
            String(candidate.providerInstanceId) === PROVIDER_A ? "OpenAI" : "Anthropic",
          providerKind:
            String(candidate.providerInstanceId) === PROVIDER_A ? "openai" : "anthropic",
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
        startHostTurn: async () => {
          if (firstTurnFailed) {
            replacementTurnStarts += 1;
            return {
              status: "started",
              operationId: `op-replacement-${String(replacementTurnStarts)}`,
            };
          }
          initialTurnCount += 1;
          return { status: "started", operationId: `op-initial-${String(initialTurnCount)}` };
        },
        moveWorkerToModel: async (
          worker: ThreadWithCheckout,
          candidate: { readonly providerInstanceId: string; readonly modelId: string },
        ) => {
          moveCalls += 1;
          if (moveHook !== undefined) await moveHook();
          threads.set(String(worker.id), {
            ...worker,
            providerInstanceId:
              candidate.providerInstanceId as ThreadWithCheckout["providerInstanceId"],
            modelId: candidate.modelId as ThreadWithCheckout["modelId"],
          });
          return "moved";
        },
        propose: () => ({ status: "refused", message: "unused" }),
        stagedStarts,
        counts: createCoordinatorCountStore(connection),
      } as never);

      const startAndFailFirstTurn = async () => {
        await service.start({
          callerThreadId: String(COORD_ID),
          windowId: WINDOW_ID,
          profileAllowsStart: true,
          fields: {
            operation: "start",
            title: "Automatic fallback worker",
            prompt: "Build Release 2.0 package.",
            task: "feature",
            size: "normal",
          },
        });
        workerState = "idle";
        firstTurnFailed = true;
        latestWorkerTurn = { id: "op-initial-1", failed: true };
      };

      return {
        service,
        startAndFailFirstTurn,
        removeDeepRole: () => {
          includeDeepRole = false;
        },
        enableAskBeforeUsingOnDeep: () => {
          deepAskBeforeUsing = true;
        },
        advanceMs: (ms: number) => {
          clock += ms;
        },
        setMoveHook: (fn: (() => Promise<void>) | undefined) => {
          moveHook = fn;
        },
        counts: () => ({ moveCalls, replacementTurnStarts }),
      };
    };

    // (a) Removing the replacement role during moveWorkerToModel refuses starting any replacement turn.
    {
      const h = makeAutoFallbackHarness();
      await h.startAndFailFirstTurn();
      h.setMoveHook(async () => {
        h.removeDeepRole();
      });
      await h.service.sweep();
      // One move to the replacement, and one back when no turn can start on it.
      expect(h.counts().moveCalls).toBe(2);
      expect(h.counts().replacementTurnStarts).toBe(0);
      expect(h.service.fallbackReviewsOf(String(COORD_ID))).toHaveLength(0);
    }

    // (b) Enabling Ask before using during moveWorkerToModel blocks automatic turn start and records a pending consent review.
    {
      const h = makeAutoFallbackHarness();
      await h.startAndFailFirstTurn();
      h.setMoveHook(async () => {
        h.enableAskBeforeUsingOnDeep();
      });
      await h.service.sweep();
      // The worker goes back before the offer is made, so it does not wait on
      // a model the person has yet to agree to.
      expect(h.counts().moveCalls).toBe(2);
      expect(h.counts().replacementTurnStarts).toBe(0);
      const reviews = h.service.fallbackReviewsOf(String(COORD_ID));
      expect(reviews).toHaveLength(1);
      expect(reviews[0]?.status).toBe("pending");
      expect(reviews[0]?.requiresApproval).toBe(true);
      expect(reviews[0]?.proposedModelId).toBe("claude-opus-4-6");

      // Explicit approval within the 15-minute original turn lifetime moves the worker and starts the turn.
      const approved = await h.service.resolveFallbackReview(String(COORD_ID), {
        kind: "approve-first-turn-fallback",
        coordinatorThreadId: COORD_ID,
        fallbackId: reviews[0]!.fallbackId,
        expectedVersion: reviews[0]!.version,
      });
      expect(approved.status).toBe("started");
      expect(h.counts().moveCalls).toBe(3);
      expect(h.counts().replacementTurnStarts).toBe(1);
    }

    // (c) Enabling Ask before using AND expiring the 15-minute lifetime during moveWorkerToModel starts 0 turns and records 0 reviews.
    {
      const h = makeAutoFallbackHarness();
      await h.startAndFailFirstTurn();
      h.setMoveHook(async () => {
        h.enableAskBeforeUsingOnDeep();
        h.advanceMs(16 * 60_000);
      });
      await h.service.sweep();
      expect(h.counts().moveCalls).toBe(2);
      expect(h.counts().replacementTurnStarts).toBe(0);
      expect(h.service.fallbackReviewsOf(String(COORD_ID))).toHaveLength(0);
    }
  });

  it("preserves an unavailable forge observation in workspaceGraphSnapshot instead of falling back to cached passing worker checks", async () => {
    const { connection } = createDb();
    let clock = NOW_MS;
    const shaA = "a".repeat(40);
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
        ],
      },
    });
    const worker = makeThread(SITE_ID, {
      title: "Update site",
      coordinatorThreadId: COORD_ID,
    });
    const threads = new Map<string, ThreadWithCheckout>([
      [String(COORD_ID), coordinator],
      [String(SITE_ID), worker],
    ]);
    let forgeResult:
      | { readonly status: "unavailable" }
      | {
          readonly status: "observed";
          readonly state: "open";
          readonly repositoryOwner: string;
          readonly repositoryName: string;
          readonly number: number;
          readonly headSha: string;
          readonly checksHeadSha: string;
          readonly requiredChecks: "green";
        } = { status: "unavailable" };

    const service = new CoordinatorService({
      now: () => clock,
      uuid: () => randomUUID(),
      readThread: (id: string) => threads.get(id),
      readThreads: () => [...threads.values()],
      readProject: () =>
        ({ id: PROJECT_ID, name: "Release 2.0", type: "code", lifecycle: "active" }) as Project,
      readSettings: () => makeCheckoutSettings("propose-for-approval"),
      isDesignatedPlanner: () => false,
      isMarked: () => false,
      isStrict: () => false,
      threadActivity: () => ({ state: "idle", latestTurn: undefined }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unused");
      },
      startHostTurn: async () => ({ status: "refused", message: "unused" }),
      propose: () => ({ status: "refused", message: "unused" }),
      observePullRequest: async () => forgeResult,
      workerPullRequestHead: () => ({
        repositoryOwner: "octo",
        repositoryName: "site",
        number: 42,
        state: "open",
        checks: "passing",
        headSha: shaA,
        checksHeadSha: shaA,
      }),
      counts: createCoordinatorCountStore(connection),
    });

    // Forge returns unavailable (e.g. missing PR number or url) while worker has cached passing checks.
    await service.sweep();
    const unavailableSnap = decodeCoordinatorWorkspaceGraphSnapshot(
      service.workspaceGraphSnapshot(String(COORD_ID)),
    );
    expect(unavailableSnap.doneWhen).toHaveLength(1);
    expect(unavailableSnap.doneWhen[0]?.met).toBe(false);
    expect(unavailableSnap.doneWhen[0]?.observedHeadSha).toBeUndefined();
    expect(unavailableSnap.doneWhen[0]?.statusReason).toMatch(/unavailable/i);

    // Once verified forge evidence arrives on a later sweep, Done when updates to met: true.
    forgeResult = {
      status: "observed",
      state: "open",
      repositoryOwner: "octo",
      repositoryName: "site",
      number: 42,
      headSha: shaA,
      checksHeadSha: shaA,
      requiredChecks: "green",
    };
    clock += 60_000;
    await service.sweep();
    const verifiedSnap = decodeCoordinatorWorkspaceGraphSnapshot(
      service.workspaceGraphSnapshot(String(COORD_ID)),
    );
    expect(verifiedSnap.doneWhen[0]?.met).toBe(true);
    expect(verifiedSnap.doneWhen[0]?.observedHeadSha).toBe(shaA);
  });
});
