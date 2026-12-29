import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { UsageLimitDefaults } from "../usage/usageLimitDefaults";
import { stopLeftToUsageLimitHandoff, threadActivityTime } from "@octant/domain";
import { usageLimitDefaultCommands } from "../usage/usageLimitDefaultCommands";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal } from "../persistence/journal";
import { Schema } from "effect";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite } from "../persistence/sqlitePort";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { BrowserAutomationService } from "../browser/browserAutomationService";
import {
  createBrowserAppManagedTools,
  rememberModelBinding,
  type BrowserModelBinding,
} from "../browser/browserAppManagedTools";
import { BrowserToolApprovalService } from "../browser/browserToolApprovalService";
import {
  hydrateFolderProjectConversationsFromJournal,
  hydrateFolderThreadProjectionFromJournal,
} from "./folderThreadProjection";
import type { BrowserRuntimePort } from "../browser/browserRuntimePort";
import type { ToolActionAuthority, ToolActionRequest } from "@octant/contracts";
import {
  type AggregateVersion,
  type UtcTimestamp,
  decodeBindingRevisionId,
  decodeThreadWorkingDirectory,
  decodeUtcTimestamp,
  decodeProjectExtraFolder,
  decodeThreadWithFolderGrant,
  decodeProviderModel,
  decodeFolderThreadBootstrap,
  decodeThreadId,
  type ThreadId,
  decodeToolExtensionId,
  decodeProjectId,
  decodeProviderInstance,
  decodeEventActor,
  decodeWindowId,
  decodeFolderTurnAuthority,
  decodeFolderTurnState,
  decodeFolderTurnRequestId,
  decodeFolderTurnId,
  FOLDER_TURN_CAPABILITIES,
  ReplayCursor,
  type EventEnvelope,
  type Project,
  type FolderTurnState,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { TerminalSessionImportPort } from "../terminalSessions/terminalSessionImports";
import { FolderThreadProjection } from "./folderThreadProjection";
import { approvedWorkingFolderChoices } from "../approvedWorkingFolders";
import { FolderTurnProjection } from "./folderTurnProjection";
import {
  FolderThreadService,
  FolderThreadServiceError,
  type FolderThreadServiceDependencies,
} from "./folderThreadService";

const now = "2026-07-26T21:00:00.000Z" as UtcTimestamp;

describe("owner Work access recovery", () => {
  it("replays an owner's chosen level and its lowered-guardrail attribution from SQLite", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-owner-work-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      journal.append({
        aggregate: { aggregateType: "thread.folder", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [
          {
            eventId: ids.project,
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: ids.project,
            actor: { kind: "system", actorId: ids.project },
            occurredAt: now,
            payload: { kind: "thread-created", thread: thread() },
          },
        ],
      });
      let sequence = 100;
      const fixture = serviceFixture({
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      });
      fixture.persistence.journal.append.mockImplementation((input) => {
        journal.append(input);
      });
      fixture.persistence.journal.transaction.mockImplementation((body) =>
        journal.transaction(body),
      );
      const ownerMemberId = "72000000-0000-4000-8000-000000000099";
      fixture.service.changeOwnerAccess({
        threadId: ids.thread,
        expectedVersion: 1,
        access: "full-access",
        ownerMemberId,
        freshFull: true,
      });
      const recovered = new FolderThreadProjection();
      hydrateFolderThreadProjectionFromJournal({
        replay: ({ afterSequence, limit }) =>
          journal.replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence, limit })),
        projection: recovered,
      });
      expect(recovered.read(ids.thread)).toMatchObject({ access: "full-access", version: 2 });
      const ownerEvents = journal
        .replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence: 0, limit: 100 }))
        .filter((event) => event.actor.kind === "owner-unlock");
      expect(ownerEvents).toHaveLength(2);
      expect(
        ownerEvents.every(
          (event) => event.actor.kind === "owner-unlock" && event.actor.memberId === ownerMemberId,
        ),
      ).toBe(true);
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("journals the owner principal and refuses stale, unavailable or non-fresh Full access without a window", () => {
    const fixture = serviceFixture();
    const input = {
      threadId: ids.thread,
      expectedVersion: 1,
      access: "full-access" as const,
      ownerMemberId: "72000000-0000-4000-8000-000000000099",
      freshFull: false,
    };
    expect(() => fixture.service.changeOwnerAccess(input)).toThrow(/fresh owner unlock/);
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.service.changeOwnerAccess({ ...input, freshFull: true })).toMatchObject({
      access: "full-access",
      version: 2,
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            actor: {
              kind: "owner-unlock",
              actorId: input.ownerMemberId,
              memberId: input.ownerMemberId,
            },
          }),
        ],
      }),
    );
    expect(fixture.projects.bootstrap).not.toHaveBeenCalled();
    expect(() => fixture.service.changeOwnerAccess({ ...input, freshFull: true })).toThrow(
      /changed/,
    );
    const unavailable = serviceFixture({ project: { ...workProject(), lifecycle: "archived" } });
    expect(() => unavailable.service.changeOwnerAccess({ ...input, freshFull: true })).toThrow(
      /unavailable/,
    );
    expect(unavailable.persistence.journal.append).not.toHaveBeenCalled();
  });
});
const ids = {
  window: decodeWindowId("72000000-0000-4000-8000-000000000001"),
  project: decodeProjectId("72000000-0000-4000-8000-000000000002"),
  memoryProject: decodeProjectId("72000000-0000-4000-8000-000000000003"),
  thread: decodeThreadId("72000000-0000-4000-8000-000000000004"),
  provider: "72000000-0000-4000-8000-000000000005",
  binding: "72000000-0000-4000-8000-000000000008",
} as const;

describe("FolderThreadService", () => {
  it("bootstraps only threads from accessible active folder Projects", async () => {
    const allowed = thread();
    const hidden = thread({
      id: "72000000-0000-4000-8000-000000000006" as never,
      projectId: "72000000-0000-4000-8000-000000000007" as never,
      title: "Hidden",
      updatedAt: "2026-07-26T21:10:00.000Z" as UtcTimestamp,
    });
    const fixture = serviceFixture({ threads: [allowed, hidden] });

    await expect(fixture.service.bootstrap(ids.window)).resolves.toEqual(
      decodeFolderThreadBootstrap({
        threads: [allowed],
        // Nothing saved yet: new threads ask first and have no default model.
        settings: { defaultAccess: "ask-first", version: 0, updatedAt: "2026-07-26T21:00:00.000Z" },
      }),
    );
    expect(fixture.projects.bootstrap).toHaveBeenCalledWith(ids.window);
  });

  it("leaves archived threads out of bootstrap and pages them newest first through the archive read", async () => {
    const live = thread();
    const archived = Array.from({ length: 3 }, (_, index) =>
      thread({
        id: `72000000-0000-4000-8000-00000000002${index}` as never,
        lifecycle: "archived",
        title: `Archived ${index}`,
        updatedAt: `2026-07-26T21:0${index}:00.000Z` as UtcTimestamp,
      }),
    );
    const hidden = thread({
      id: "72000000-0000-4000-8000-000000000029" as never,
      projectId: "72000000-0000-4000-8000-000000000007" as never,
      lifecycle: "archived",
      title: "Hidden",
    });
    const fixture = serviceFixture({
      threads: [live, ...archived, hidden],
      clock: () => "2026-07-26T22:00:00.000Z",
    });

    const bootstrap = await fixture.service.bootstrap(ids.window);
    const [oldest, middle] = archived;
    if (!oldest || !middle) throw new Error("Expected archived folder threads");
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.pin,
      threadId: middle.id,
      expectedVersion: middle.version,
      pinned: true,
    });
    const first = await fixture.service.archivedThreads(ids.window, { limit: 2 });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.rename,
      threadId: oldest.id,
      expectedVersion: oldest.version,
      title: "Renamed",
    });
    const second = await fixture.service.archivedThreads(ids.window, {
      limit: 2,
      ...(first.nextCursor === undefined ? {} : { before: first.nextCursor }),
    });

    expect(bootstrap.threads.map((row) => row.title)).toEqual(["Draft brief"]);
    expect(first.threads.map((row) => row.title)).toEqual(["Archived 2", "Archived 1"]);
    expect(first.nextCursor).toBeDefined();
    expect(second.threads.map((row) => row.title)).toEqual(["Renamed"]);
    expect(second.nextCursor).toBeUndefined();
    await expect(fixture.service.archivedThreads(ids.window, { limit: 101 })).rejects.toThrow();
  });

  it("reads one archived thread by id that bootstrap leaves out, and refuses one in a Project the window cannot use", async () => {
    const archived = thread({
      id: "72000000-0000-4000-8000-000000000031" as never,
      lifecycle: "archived",
      title: "Put away",
    });
    const hidden = thread({
      id: "72000000-0000-4000-8000-000000000032" as never,
      projectId: "72000000-0000-4000-8000-000000000007" as never,
      lifecycle: "archived",
    });
    const fixture = serviceFixture({ threads: [archived, hidden] });

    const bootstrap = await fixture.service.bootstrap(ids.window);
    const read = await fixture.service.thread(ids.window, String(archived.id));

    expect(bootstrap.threads).toEqual([]);
    expect(read.title).toBe("Put away");
    await expect(fixture.service.thread(ids.window, String(hidden.id))).rejects.toThrow();
    await expect(
      fixture.service.thread(ids.window, "72000000-0000-4000-8000-0000000000ff"),
    ).rejects.toThrow();
  });

  it("reads navigation from projections without bootstrapping Projects", async () => {
    const allowed = thread();
    const archived = thread({
      id: "72000000-0000-4000-8000-000000000009" as never,
      lifecycle: "archived",
    });
    const deleted = thread({
      id: "72000000-0000-4000-8000-000000000010" as never,
      lifecycle: "deleted",
    });
    const fixture = serviceFixture({ threads: [allowed, archived, deleted] });

    await expect(fixture.service.navigation(ids.window)).resolves.toEqual({
      threads: [allowed],
      runtime: [{ threadId: allowed.id, executing: false }],
    });
    expect(fixture.projects.bootstrap).not.toHaveBeenCalled();
  });

  it("lists many threads of one Project with one read of that Project", async () => {
    const threads = Array.from({ length: 50 }, (_, index) =>
      thread({
        id: `72000000-0000-4000-8000-${String(1_000 + index).padStart(12, "0")}` as never,
      }),
    );
    const fixture = serviceFixture({ threads });
    fixture.persistence.readProject.mockClear();

    const navigation = await fixture.service.navigation(ids.window);

    expect(navigation.threads).toHaveLength(50);
    expect(fixture.persistence.readProject).toHaveBeenCalledTimes(1);
  });

  it("carries a running turn's start time and latest step onto its navigation row and bootstrap", async () => {
    const running = thread();
    const idle = thread({ id: "72000000-0000-4000-8000-000000000006" as never });
    const fixture = serviceFixture({
      threads: [running, idle],
      observeRuntime: (threadId) =>
        String(threadId) === String(running.id)
          ? {
              executing: false,
              awaitingInput: true,
              awaitingKind: "approval",
              turnStartedAt: now,
              liveStep: { kind: "waiting", reason: "approval" },
            }
          : { executing: false },
    });

    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime).toEqual([
      {
        threadId: running.id,
        executing: false,
        awaitingInput: true,
        awaitingKind: "approval",
        turnStartedAt: now,
        liveStep: { kind: "waiting", reason: "approval" },
      },
      { threadId: idle.id, executing: false },
    ]);
    const bootstrap = await fixture.service.bootstrap(ids.window);
    expect(bootstrap.runtime[0]).toMatchObject({
      turnStartedAt: now,
      liveStep: { kind: "waiting", reason: "approval" },
    });
  });

  it("reports each listed thread's last turn position on its navigation row and names only threads the window can browse in the bootstrap's activity", async () => {
    const allowed = thread();
    const quiet = thread({ id: "72000000-0000-4000-8000-000000000011" as never });
    const hidden = thread({
      id: "72000000-0000-4000-8000-000000000006" as never,
      projectId: "72000000-0000-4000-8000-000000000007" as never,
      title: "Hidden",
    });
    const positions = new Map([
      [String(allowed.id), 41],
      [String(hidden.id), 52],
    ]);
    const fixture = serviceFixture({
      threads: [allowed, quiet, hidden],
      turnProjection: {
        listForThread: vi.fn(() => []),
        lastSequenceOf: (threadId) => positions.get(String(threadId)),
      },
    });

    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime.find((row) => row.threadId === allowed.id)?.lastSequence).toBe(41);
    expect(navigation.runtime.find((row) => row.threadId === quiet.id)?.lastSequence).toBe(
      undefined,
    );
    const bootstrap = await fixture.service.bootstrap(ids.window);
    expect(bootstrap.activity).toEqual([{ threadId: allowed.id, lastSequence: 41 }]);
  });

  it("keeps bootstrap activity at the same position as its runtime row when a turn advances", async () => {
    const listed = thread();
    let position = 41;
    const fixture = serviceFixture({
      threads: [listed],
      turnProjection: {
        listForThread: vi.fn(() => []),
        lastSequenceOf: () => position,
      },
      observeRuntime: () => {
        queueMicrotask(() => {
          position = 42;
        });
        return { executing: false };
      },
    });

    const bootstrap = await fixture.service.bootstrap(ids.window);
    expect(position).toBe(42);
    expect(bootstrap.runtime[0]?.lastSequence).toBe(41);
    expect(bootstrap.activity).toEqual([{ threadId: listed.id, lastSequence: 41 }]);
  });

  it("lists when each thread's latest turn last moved, which the thread's own record does not follow", async () => {
    const turned = thread();
    const untouched = thread({ id: "72000000-0000-4000-8000-000000000011" as never });
    const lastTurnAt = "2026-07-27T08:00:00.000Z" as UtcTimestamp;
    const fixture = serviceFixture({
      threads: [turned, untouched],
      turnProjection: {
        listForThread: vi.fn(() => []),
        lastSequenceOf: (threadId) => (threadId === turned.id ? 41 : undefined),
        latestForThread: (threadId) =>
          threadId === turned.id ? ({ updatedAt: lastTurnAt } as never) : undefined,
      },
      observeRuntime: async () => ({ executing: false }),
    });

    // The record still says when the thread was last changed as a thread.
    expect(turned.updatedAt < lastTurnAt).toBe(true);
    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime).toEqual([
      { threadId: turned.id, executing: false, lastSequence: 41, lastTurnAt },
      { threadId: untouched.id, executing: false },
    ]);
    // A bootstrap lists it on the same rows, and not a second time in its activity.
    const bootstrap = await fixture.service.bootstrap(ids.window);
    expect(bootstrap.runtime).toEqual(navigation.runtime);
    expect(bootstrap.activity).toEqual([{ threadId: turned.id, lastSequence: 41 }]);
  });

  it("reports notableLastSequence alongside routineBackgroundOnly when a routine coordinator turn follows a user reply", async () => {
    const coord = thread({ id: "72000000-0000-4000-8000-000000000021" as never });
    const routineOnlyCoord = thread({ id: "72000000-0000-4000-8000-000000000022" as never });
    const userReq = "73000000-0000-4000-8000-000000000001" as never;
    const routineReq1 = "73000000-0000-4000-8000-000000000002" as never;
    const routineReq2 = "73000000-0000-4000-8000-000000000003" as never;
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: "72000000-0000-4000-8000-000000000099", change: "finished" as const },
    };
    const turnSeq = new Map<string, number>([
      [String(userReq), 5],
      [String(routineReq1), 6],
      [String(routineReq2), 8],
    ]);
    const fixture = serviceFixture({
      threads: [coord, routineOnlyCoord],
      coordinatorThreadIds: () => [coord.id, routineOnlyCoord.id],
      turnProjection: {
        listForThread: (threadId) =>
          threadId === coord.id
            ? ([
                {
                  requestId: userReq,
                  status: "completed",
                  updatedAt: "2026-07-27T08:00:00.000Z",
                },
                {
                  requestId: routineReq1,
                  status: "completed",
                  sender: routineSender,
                  updatedAt: "2026-07-27T08:01:00.000Z",
                },
              ] as never)
            : ([
                {
                  requestId: routineReq2,
                  status: "completed",
                  sender: routineSender,
                  updatedAt: "2026-07-27T08:02:00.000Z",
                },
              ] as never),
        lastSequenceOf: (threadId) => (threadId === coord.id ? 6 : 8),
        turnLastSequenceOf: (requestId) => turnSeq.get(String(requestId)),
      },
    });

    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime.find((row) => row.threadId === coord.id)).toMatchObject({
      lastSequence: 6,
      routineBackgroundOnly: true,
      notableLastSequence: 5,
    });
    const onlyRoutineRow = navigation.runtime.find((row) => row.threadId === routineOnlyCoord.id);
    expect(onlyRoutineRow).toMatchObject({
      lastSequence: 8,
      routineBackgroundOnly: true,
    });
    expect(onlyRoutineRow?.notableLastSequence).toBeUndefined();
  });

  it("keeps in-flight routine Work coordinator turns quiet, promotes on failure/approval/material outcomes, and never treats self-wakes as routine", async () => {
    const coord = thread({ id: "72000000-0000-4000-8000-000000000031" as never });
    const worker = thread({
      id: "72000000-0000-4000-8000-000000000032" as never,
      title: "Secret docs worker",
      coordinatorThreadId: coord.id,
      updatedAt: "2026-07-27T09:00:00.000Z" as UtcTimestamp,
    });
    const userReq = "73000000-0000-4000-8000-000000000011" as never;
    const routineReq = "73000000-0000-4000-8000-000000000012" as never;
    const workerReq = "73000000-0000-4000-8000-000000000013" as never;
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: String(worker.id), change: "finished" as const },
    };
    let latestTurn: Record<string, unknown> = {
      requestId: routineReq,
      status: "running",
      sender: routineSender,
      updatedAt: "2026-07-27T08:01:00.000Z",
    };
    let workerTurns: Array<Record<string, unknown>> = [];
    let awaiting = false;
    let executing = true;
    const turnSeq = new Map<string, number>([
      [String(userReq), 5],
      [String(routineReq), 9],
    ]);
    const fixture = serviceFixture({
      threads: [coord, worker],
      coordinatorThreadIds: () => [coord.id],
      observeRuntime: (threadId) =>
        threadId === coord.id
          ? {
              executing,
              ...(awaiting ? { awaitingInput: true, awaitingKind: "approval" as const } : {}),
            }
          : { executing: false },
      turnProjection: {
        listForThread: (threadId) =>
          threadId === coord.id
            ? ([
                {
                  requestId: userReq,
                  status: "completed",
                  updatedAt: "2026-07-27T08:00:00.000Z",
                },
                latestTurn,
              ] as never)
            : (workerTurns as never),
        lastSequenceOf: (threadId) => (threadId === coord.id ? 9 : undefined),
        turnLastSequenceOf: (requestId) => turnSeq.get(String(requestId)),
      },
    });

    // While running, routine turn does NOT flip unread: routineBackgroundOnly is true and notableLastSequence stays at 5.
    // Also, worker with no completed turn must NOT emit "finished".
    const whileRunning = await fixture.service.navigation(ids.window);
    const runningRow = whileRunning.runtime.find((row) => row.threadId === coord.id);
    expect(runningRow).toMatchObject({
      executing: true,
      lastSequence: 9,
      routineBackgroundOnly: true,
      notableLastSequence: 5,
    });
    expect(runningRow?.coordinatorProgress?.text).not.toContain("finished");

    // Asking for approval during the in-flight turn immediately promotes it.
    awaiting = true;
    const whileAwaiting = await fixture.service.navigation(ids.window);
    expect(
      whileAwaiting.runtime.find((row) => row.threadId === coord.id)?.routineBackgroundOnly,
    ).toBeUndefined();

    // A scheduled self-wake (wake with no worker payload) is never silenced.
    awaiting = false;
    executing = false;
    latestTurn = {
      requestId: routineReq,
      status: "completed",
      sender: { kind: "wake", threadId: String(coord.id) },
      updatedAt: "2026-07-27T08:02:00.000Z",
    };
    const afterSelfWake = await fixture.service.navigation(ids.window);
    expect(
      afterSelfWake.runtime.find((row) => row.threadId === coord.id)?.routineBackgroundOnly,
    ).toBeUndefined();

    // A worker turn with a credential tool step stays notable even when completed.
    latestTurn = {
      requestId: routineReq,
      status: "completed",
      sender: { kind: "worker", threadId: String(worker.id) },
      toolSteps: [{ toolCallId: "t-1", toolName: "octant_request_secret", state: "completed" }],
      updatedAt: "2026-07-27T08:02:30.000Z",
    };
    const afterCredential = await fixture.service.navigation(ids.window);
    expect(
      afterCredential.runtime.find((row) => row.threadId === coord.id)?.routineBackgroundOnly,
    ).toBeUndefined();

    // Once the worker positively completes a turn, progress emits generic finished text (hiding worker title) with the turn completion timestamp.
    workerTurns = [
      {
        requestId: workerReq,
        status: "completed",
        updatedAt: "2026-07-27T08:03:00.000Z",
      },
    ];
    const afterWorkerDone = await fixture.service.navigation(ids.window);
    expect(
      afterWorkerDone.runtime.find((row) => row.threadId === coord.id)?.coordinatorProgress,
    ).toEqual({
      text: "1 worker finished",
      kind: "changed",
      updatedAt: "2026-07-27T08:03:00.000Z",
    });

    // Mixed sent+refused delivery receipts stay notable (not routineBackgroundOnly).
    latestTurn = {
      requestId: routineReq,
      status: "completed",
      sender: { kind: "worker", threadId: String(worker.id) },
      toolSteps: [
        {
          toolCallId: "t-send",
          toolName: "octant_threads",
          state: "completed",
          sentMessages: [
            { threadId: String(worker.id), state: "sent" },
            {
              threadId: "72000000-0000-4000-8000-000000000039",
              state: "refused",
              reason: "Thread is closed",
            },
          ],
        },
      ],
      updatedAt: "2026-07-27T08:03:30.000Z",
    };
    const afterRefusedDelivery = await fixture.service.navigation(ids.window);
    expect(
      afterRefusedDelivery.runtime.find((row) => row.threadId === coord.id)?.routineBackgroundOnly,
    ).toBeUndefined();
  });

  it("reads worker-title settings 0 times without coordinators and at most once per multi-coordinator Work list", async () => {
    const projectHidden = ids.project;
    const projectVisible = "72000000-0000-4000-8000-0000000000aa" as typeof ids.project;
    const readSettings = vi.fn(() => ({
      coordinatorWorkerListing: { sidebar: true, board: false },
      coordinatorWorkerListingByProject: {
        [String(projectHidden)]: { sidebar: false, board: true },
      },
    }));
    const readWorkerTitlePolicy = () => {
      const settings = readSettings();
      return (projectId: typeof ids.project) => {
        const own =
          settings.coordinatorWorkerListingByProject[
            String(projectId) as keyof typeof settings.coordinatorWorkerListingByProject
          ];
        return (own ?? settings.coordinatorWorkerListing).sidebar === true;
      };
    };

    // 0 coordinators -> 0 settings reads.
    const plainFixture = serviceFixture({
      threads: [thread(), thread({ id: "72000000-0000-4000-8000-000000000041" as never })],
      readWorkerTitlePolicy,
    });
    await plainFixture.service.navigation(ids.window);
    expect(readSettings).toHaveBeenCalledTimes(0);

    // Multiple coordinators + multiple workers across Projects -> exactly 1 settings read,
    // and per-Project { sidebar: false, board: true } hides worker titles while keeping visible Projects detailed.
    const coordHidden = thread({
      id: "72000000-0000-4000-8000-000000000051" as never,
      projectId: projectHidden,
    });
    const workerHidden = thread({
      id: "72000000-0000-4000-8000-000000000052" as never,
      projectId: projectHidden,
      title: "Secret payroll worker",
      coordinatorThreadId: coordHidden.id,
    });
    const coordVisible = thread({
      id: "72000000-0000-4000-8000-000000000053" as never,
      projectId: projectVisible,
    });
    const workerVisible = thread({
      id: "72000000-0000-4000-8000-000000000054" as never,
      projectId: projectVisible,
      title: "Public docs worker",
      coordinatorThreadId: coordVisible.id,
    });
    const multiFixture = serviceFixture({
      threads: [coordHidden, workerHidden, coordVisible, workerVisible],
      accessibleProjects: [
        { id: String(projectHidden), type: "work", name: "Hidden", lifecycle: "active" },
        { id: String(projectVisible), type: "work", name: "Visible", lifecycle: "active" },
      ],
      coordinatorThreadIds: () => [coordHidden.id, coordVisible.id],
      readWorkerTitlePolicy,
      observeRuntime: (threadId) =>
        threadId === workerHidden.id || threadId === workerVisible.id
          ? {
              executing: true,
              liveStep: { kind: "tool", tool: "shell", argument: "cat secret.env" },
            }
          : { executing: false },
    });
    const nav = await multiFixture.service.navigation(ids.window);
    expect(readSettings).toHaveBeenCalledTimes(1);
    const hiddenProgress = nav.runtime.find(
      (row) => row.threadId === coordHidden.id,
    )?.coordinatorProgress;
    expect(hiddenProgress?.text).toBe("1 worker running");
    expect(hiddenProgress?.text).not.toContain("Secret payroll worker");
    expect(hiddenProgress?.text).not.toContain("secret.env");
    const visibleProgress = nav.runtime.find(
      (row) => row.threadId === coordVisible.id,
    )?.coordinatorProgress;
    expect(visibleProgress?.text).toContain("Public docs worker");
    expect(visibleProgress?.genericText).toBe("1 worker running");
  });

  it("keeps Work routine wakes notable when a standalone image job belongs to the turn", async () => {
    const coord = thread({ id: "72000000-0000-4000-8000-000000000061" as never });
    const worker = thread({
      id: "72000000-0000-4000-8000-000000000062" as never,
      coordinatorThreadId: coord.id,
    });
    const routineReq = "73000000-0000-4000-8000-000000000063" as never;
    const fixture = serviceFixture({
      threads: [coord, worker],
      coordinatorThreadIds: () => [coord.id],
      imageJobs: [{ createdAt: "2026-07-27T08:05:10.000Z" }],
      turnProjection: {
        listForThread: (threadId) =>
          threadId === coord.id
            ? ([
                {
                  requestId: routineReq,
                  status: "completed",
                  sender: {
                    kind: "wake",
                    worker: { threadId: String(worker.id), change: "finished" },
                  },
                  acceptedAt: "2026-07-27T08:05:00.000Z",
                  updatedAt: "2026-07-27T08:05:20.000Z",
                },
              ] as never)
            : [],
      },
    });
    const nav = await fixture.service.navigation(ids.window);
    expect(
      nav.runtime.find((row) => row.threadId === coord.id)?.routineBackgroundOnly,
    ).toBeUndefined();
  });

  it("marks only the Project's newest open thread when a status date is due", async () => {
    const older = thread();
    const newest = thread({
      id: "72000000-0000-4000-8000-000000000006" as never,
      title: "Renewal prep",
      updatedAt: "2026-07-26T22:00:00.000Z" as UtcTimestamp,
    });
    const completed = thread({
      id: "72000000-0000-4000-8000-000000000007" as never,
      title: "Signed offer",
      completedAt: "2026-07-26T23:00:00.000Z" as UtcTimestamp,
      updatedAt: "2026-07-26T23:00:00.000Z" as UtcTimestamp,
    });
    const projectDueReminder = vi.fn(async () => ({
      date: "2026-07-20" as const,
      text: "Offer v2 signature window closed",
      state: "overdue" as const,
    }));
    const fixture = serviceFixture({
      threads: [older, newest, completed],
      project: { ...workProject(), statusFile: "enabled" } as Project,
      projectDueReminder,
    });

    const navigation = await fixture.service.navigation(ids.window);
    const byThread = new Map(
      navigation.runtime.map((entry) => [String(entry.threadId), entry] as const),
    );
    expect(byThread.get(String(newest.id))).toEqual({
      threadId: newest.id,
      executing: false,
      followUpDue: {
        date: "2026-07-20",
        text: "Offer v2 signature window closed",
        state: "overdue",
      },
    });
    expect(byThread.get(String(older.id))).toEqual({ threadId: older.id, executing: false });
    expect(byThread.get(String(completed.id))).toEqual({
      threadId: completed.id,
      executing: false,
    });
    expect(projectDueReminder).toHaveBeenCalledTimes(1);
    expect(fixture.persistence.readProject).toHaveBeenCalledTimes(1);
  });

  it("leaves the reminder off when the Project keeps no status file, the read fails, or nothing is due", async () => {
    const unread = vi.fn(async () => ({
      date: "2026-07-20" as const,
      text: "Left over from before the setting",
      state: "overdue" as const,
    }));
    const optedOut = serviceFixture({ threads: [thread()], projectDueReminder: unread });
    await expect(optedOut.service.navigation(ids.window)).resolves.toMatchObject({
      runtime: [{ threadId: ids.thread, executing: false }],
    });
    expect(unread).not.toHaveBeenCalled();

    const enabled = { ...workProject(), statusFile: "enabled" } as Project;
    const failing = serviceFixture({
      threads: [thread()],
      project: enabled,
      projectDueReminder: vi.fn(async () => {
        throw new Error("folder refused the read");
      }),
    });
    await expect(failing.service.navigation(ids.window)).resolves.toMatchObject({
      runtime: [{ threadId: ids.thread, executing: false }],
    });

    const quiet = serviceFixture({
      threads: [thread()],
      project: enabled,
      projectDueReminder: vi.fn(async () => undefined),
    });
    await expect(quiet.service.navigation(ids.window)).resolves.toMatchObject({
      runtime: [{ threadId: ids.thread, executing: false }],
    });
  });

  it("does not read a deleted folder thread from its durable projection", async () => {
    const deleted = thread({ lifecycle: "deleted" });
    const fixture = serviceFixture({ threads: [deleted] });

    await expect(fixture.service.read(ids.window, ids.thread)).resolves.toBeUndefined();
  });

  it("journals an explicit initial access with creation, without a later mutation", async () => {
    const fixture = serviceFixture({ threads: [] });
    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
      access: "full-access",
      fullAccessSandbox: true,
    });
    expect(result).toMatchObject({
      kind: "thread-created",
      thread: { access: "full-access", fullAccessSandbox: true, version: 1 },
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledTimes(1);
  });

  describe("connectors marked for every new thread", () => {
    const marked = decodeToolExtensionId("30000000-0000-4000-8000-000000000009");
    const create = (threadId: string) => ({
      kind: THREAD_COMMAND.folder.create,
      threadId: decodeThreadId(threadId),
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local" as const,
      bindingRevisionId: ids.binding,
    });

    it("marking a connector does not change a Codex thread that started before", async () => {
      let marks: ReadonlyArray<typeof marked> = [];
      const fixture = serviceFixture({
        threads: [],
        providerDriverKind: "codex",
        newThreadOfferIds: () => marks,
      });
      const before = await fixture.service.execute(
        ids.window,
        create("72000000-0000-4000-8000-0000000000a1"),
      );
      marks = [marked];
      const after = await fixture.service.execute(
        ids.window,
        create("72000000-0000-4000-8000-0000000000a2"),
      );
      expect(before).toMatchObject({ kind: "thread-created" });
      expect(after).toMatchObject({
        kind: "thread-created",
        thread: { offeredExtensionIds: [marked] },
      });
      const earlier = fixture.projection.read(
        decodeThreadId("72000000-0000-4000-8000-0000000000a1"),
      );
      expect(earlier?.title).toBe("Draft brief");
      expect(earlier).not.toHaveProperty("offeredExtensionIds");
      expect(fixture.persistence.journal.append).toHaveBeenLastCalledWith(
        expect.objectContaining({
          events: [
            expect.objectContaining({
              eventName: "thread.created@1",
              payload: {
                kind: "thread-created",
                thread: expect.objectContaining({ offeredExtensionIds: [marked] }),
              },
            }),
          ],
        }),
      );
    });

    it("unmarking a connector leaves the threads that started with it unchanged", async () => {
      let marks: ReadonlyArray<typeof marked> = [marked];
      const fixture = serviceFixture({ threads: [], newThreadOfferIds: () => marks });
      const started = await fixture.service.execute(
        ids.window,
        create("72000000-0000-4000-8000-0000000000a3"),
      );
      expect(started).toMatchObject({ kind: "thread-created" });
      marks = [];
      expect(
        fixture.projection.read(decodeThreadId("72000000-0000-4000-8000-0000000000a3"))
          ?.offeredExtensionIds,
      ).toEqual([marked]);
    });
  });

  it("journals the local person's per-run Full access flag with folder thread creation", async () => {
    const fixture = serviceFixture({
      threads: [],
      project: {
        ...workProject(),
        defaultPermissionMode: "full-access",
      } as Project,
    });
    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
      fullAccessRunFlag: true,
    });
    expect(result).toMatchObject({
      kind: "thread-created",
      thread: { access: "full-access", fullAccessRunFlag: true, version: 1 },
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "thread.created@1",
            payload: {
              kind: "thread-created",
              thread: expect.objectContaining({ fullAccessRunFlag: true }),
            },
          }),
        ],
      }),
    );
  });

  it("refuses a Work creation run flag under resolved Strict before journaling or preparing the thread", async () => {
    const create = {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local" as const,
      bindingRevisionId: ids.binding,
      access: "full-access" as const,
      fullAccessRunFlag: true as const,
    };
    const projectStrict = serviceFixture({
      threads: [],
      project: { ...workProject(), defaultStrict: true } as Project,
    });
    await expect(projectStrict.service.execute(ids.window, create)).rejects.toMatchObject({
      failure: { category: "invalid", message: expect.stringMatching(/Strict/) },
    });
    expect(projectStrict.persistence.journal.append).not.toHaveBeenCalled();
    expect(projectStrict.workingDirectories.resolve).not.toHaveBeenCalled();

    const settingsStrict = serviceFixture({ threads: [] });
    await settingsStrict.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: 0,
      defaultAccess: "ask-first",
      defaultStrict: true,
    });
    const journaledSettings = settingsStrict.persistence.journal.append.mock.calls.length;
    await expect(settingsStrict.service.execute(ids.window, create)).rejects.toMatchObject({
      failure: { category: "invalid", message: expect.stringMatching(/Strict/) },
    });
    expect(settingsStrict.persistence.journal.append).toHaveBeenCalledTimes(journaledSettings);
    expect(settingsStrict.workingDirectories.resolve).not.toHaveBeenCalled();

    await expect(
      projectStrict.service.execute(ids.window, { ...create, strict: false }),
    ).resolves.toMatchObject({ thread: { access: "full-access", strict: false } });
  });

  it("refuses a non-person's Work creation run flag before journaling or preparing the thread", async () => {
    const fixture = serviceFixture({ threads: [] });
    const actor = decodeEventActor({
      kind: "remote-device",
      actorId: "72000000-0000-4000-8000-000000000090",
      deviceId: "72000000-0000-4000-8000-000000000091",
    });
    await expect(
      fixture.service.execute(
        ids.window,
        {
          kind: THREAD_COMMAND.folder.create,
          threadId: ids.thread,
          projectId: ids.project,
          title: "Draft brief",
          providerInstanceId: ids.provider,
          modelId: "model-a",
          hostId: "local",
          bindingRevisionId: ids.binding,
          access: "full-access",
          fullAccessRunFlag: true,
        },
        { actor },
      ),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.workingDirectories.resolve).not.toHaveBeenCalled();
  });

  it("creates a thread for the active folder Project with a local-user event", async () => {
    const fixture = serviceFixture({ threads: [] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).resolves.toEqual({ kind: "thread-created", thread: thread() });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregate: { aggregateType: "thread.folder", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [
          expect.objectContaining({
            eventName: "thread.created@1",
            actor: {
              kind: "local-user",
              actorId: "00000000-0000-4000-8000-000000000002",
            },
            payload: { kind: "thread-created", thread: thread() },
          }),
        ],
      }),
    );
  });

  it("marks a thread a host caller makes from a marked thread before journaling it, or refuses it", async () => {
    const command = {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    };
    const inheritedMark = {
      sourceLabel: "follow-up",
      contentReference: "follow-up-source-thread-new-thread",
    };
    const record = vi.fn<
      NonNullable<FolderThreadServiceDependencies["recordExternalContentIngestion"]>
    >(() => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["follow-up"] },
    }));
    const marked = serviceFixture({ threads: [], recordExternalContentIngestion: record });

    await expect(
      marked.service.execute(ids.window, command, { inheritedMark }),
    ).resolves.toMatchObject({ kind: "thread-created" });
    expect(record).toHaveBeenCalledWith({
      threadId: ids.thread,
      provenance: { origin: "external-content", sourceLabel: "follow-up" },
      contentReference: inheritedMark.contentReference,
      correlationId: expect.any(String),
      authorized: true,
    });
    expect(record.mock.invocationCallOrder[0]).toBeLessThan(
      marked.persistence.journal.append.mock.invocationCallOrder[0] ?? 0,
    );

    const refused = serviceFixture({
      threads: [],
      recordExternalContentIngestion: () => ({ kind: "refused", reason: "malformed" }),
    });
    await expect(
      refused.service.execute(ids.window, command, { inheritedMark }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(refused.persistence.journal.append).not.toHaveBeenCalled();
    expect(refused.projection.read(ids.thread)).toBeUndefined();
  });

  it("starts a thread from a terminal session in the Project's folder, marked before it exists, or refuses one from elsewhere", async () => {
    const command = {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
      terminalSession: { provider: "claude", sessionId: "0b4c1f2e-1111-4111-8111-111111111111" },
    } as const;
    const prepared = {
      mark: {
        sourceLabel: "terminal-session",
        contentReference: "terminal-session-claude-0b4c1f2e-1111-4111-8111-111111111111",
      },
      imported: { title: "Upload test flake" } as never,
    };
    const terminalSessions = {
      prepare: vi.fn<TerminalSessionImportPort["prepare"]>(async (_request, folder) =>
        folder === "/private/tmp/knowledge"
          ? { status: "ready", prepared }
          : { status: "refused", message: "That terminal session was started in another folder." },
      ),
      journalImported: vi.fn<TerminalSessionImportPort["journalImported"]>(),
    };
    const record = vi.fn<
      NonNullable<FolderThreadServiceDependencies["recordExternalContentIngestion"]>
    >(() => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["terminal-session"] },
    }));
    const imported = serviceFixture({
      threads: [],
      recordExternalContentIngestion: record,
      terminalSessions,
    });

    await expect(imported.service.execute(ids.window, command as never)).resolves.toMatchObject({
      kind: "thread-created",
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: ids.thread,
        provenance: { origin: "external-content", sourceLabel: "terminal-session" },
        contentReference: prepared.mark.contentReference,
      }),
    );
    expect(record.mock.invocationCallOrder[0]).toBeLessThan(
      imported.persistence.journal.append.mock.invocationCallOrder[0] ?? 0,
    );
    expect(terminalSessions.journalImported).toHaveBeenCalledWith(String(ids.thread), prepared, {
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000002",
    });
    expect(imported.persistence.journal.transaction).toHaveBeenCalledTimes(1);

    const elsewhere = serviceFixture({
      threads: [],
      project: { ...workProject(), binding: { canonicalRoot: "/private/tmp/other" } } as never,
      recordExternalContentIngestion: record,
      terminalSessions,
    });
    await expect(elsewhere.service.execute(ids.window, command as never)).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: "That terminal session was started in another folder.",
      },
    });
    expect(elsewhere.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses a thread that starts from both an issue and a terminal session", async () => {
    const terminalSessions = {
      prepare: vi.fn<TerminalSessionImportPort["prepare"]>(),
      journalImported: vi.fn<TerminalSessionImportPort["journalImported"]>(),
    };
    const fixture = serviceFixture({ threads: [], terminalSessions });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
        issueContext: { owner: "octant", name: "octant", number: 7 },
        terminalSession: { provider: "claude", sessionId: "0b4c1f2e-1111-4111-8111-111111111111" },
      } as never),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(terminalSessions.prepare).not.toHaveBeenCalled();
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("attributes a routine's thread to the routine, not to an open window", async () => {
    const fixture = serviceFixture({ threads: [] });

    await fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "thread.created@1",
            actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000002" },
          }),
        ],
      }),
    );
  });

  it("starts a new thread with the access Work settings give it, and refuses a stale settings save", async () => {
    const fixture = serviceFixture({ threads: [] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 0,
        defaultAccess: "auto-accept-edits",
      }),
    ).resolves.toMatchObject({
      kind: "settings-updated",
      settings: { defaultAccess: "auto-accept-edits", version: 1 },
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregate: {
          aggregateType: "folder-settings",
          aggregateId: "00000000-0000-4000-8000-000000000030",
        },
        expectedVersion: 0,
      }),
    );
    // A save made against the version before it is refused, not merged.
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 0,
        defaultAccess: "ask-first",
      }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });

    const created = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    });
    expect(created).toMatchObject({
      kind: "thread-created",
      thread: { access: "auto-accept-edits" },
    });
  });

  it("starts a new Full access thread with the sandbox its Project or Settings choose, and keeps the Settings choice through a save that does not mention it", async () => {
    const fixture = serviceFixture({ threads: [] });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: 0,
      defaultAccess: "full-access",
      defaultFullAccessSandbox: true,
    });
    // A later save that does not mention the sandbox keeps it.
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 1,
        defaultAccess: "full-access",
        autoReviewer: "octant-shield",
      }),
    ).resolves.toMatchObject({
      settings: { defaultFullAccessSandbox: true, autoReviewer: "octant-shield" },
    });
    // A later save that does not mention autoReviewer keeps it too.
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 2,
        defaultAccess: "full-access",
      }),
    ).resolves.toMatchObject({
      settings: { defaultFullAccessSandbox: true, autoReviewer: "octant-shield" },
    });
    const create = {
      kind: THREAD_COMMAND.folder.create,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a" as never,
      hostId: "local" as const,
      bindingRevisionId: ids.binding,
    };
    await expect(
      fixture.service.execute(ids.window, { ...create, threadId: ids.thread }),
    ).resolves.toMatchObject({
      thread: { access: "full-access", fullAccessSandbox: true },
    });

    // A Project that turned the sandbox off wins over Settings.
    const projectOff = serviceFixture({
      threads: [],
      project: {
        ...workProject(),
        defaultPermissionMode: "full-access",
        defaultFullAccessSandbox: false,
      } as Project,
    });
    const created = await projectOff.service.execute(ids.window, {
      ...create,
      threadId: ids.thread,
    });
    expect(created).toMatchObject({ thread: { access: "full-access" } });
    expect("thread" in created ? created.thread.fullAccessSandbox : "missing").toBeUndefined();
  });

  it("starts a new thread at its folder Project's own mode, over Work's default in Settings", async () => {
    const fixture = serviceFixture({
      threads: [],
      project: { ...workProject(), defaultPermissionMode: "auto" } as Project,
    });
    const created = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    });
    expect(created).toMatchObject({ kind: "thread-created", thread: { access: "auto" } });
  });

  it("starts a new thread in Plan when its folder Project starts threads in Plan", async () => {
    const fixture = serviceFixture({
      threads: [],
      project: { ...workProject(), defaultPermissionMode: "plan" } as Project,
    });
    const created = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    });
    expect(created).toMatchObject({ kind: "thread-created", thread: { access: "plan" } });
  });

  it("commits a lowering record in the same unit as the level change", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    let open = false;
    const inUnit: Array<string> = [];
    fixture.persistence.journal.transaction.mockImplementation(<A>(body: () => A): A => {
      open = true;
      try {
        return body();
      } finally {
        open = false;
      }
    });
    fixture.persistence.journal.append.mockImplementation((request: any) => {
      if (open) inUnit.push(request.events[0].eventName);
    });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "full-access",
    });
    expect(inUnit).toEqual(["thread.updated@1", "guardrail.level-lowered@1"]);
  });

  it.each([true, false])(
    "keeps the older Full-access boundary when explicitly migrating Work to Strict %s",
    async (strict) => {
      const f = serviceFixture({
        threads: [thread({ access: "full-access", fullAccessSandbox: true })],
      });
      const result = await f.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: ids.thread,
        expectedVersion: 1,
        access: "full-access",
        strict,
      });
      if (!("kind" in result) || result.kind !== "thread-updated")
        throw new Error("No updated thread");
      expect(result.thread.strict).toBe(strict);
      const { strict: _newPreference, ...olderReader } = result.thread;
      expect(olderReader.fullAccessSandbox === true).toBe(strict);
    },
  );

  it("clears a folder thread's Strict override and legacy flag when the person chooses inheritance", async () => {
    const f = serviceFixture({
      threads: [thread({ access: "full-access", strict: false, fullAccessSandbox: true })],
    });
    const result = await f.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "full-access",
      strict: null,
    });
    if (!("kind" in result) || result.kind !== "thread-updated")
      throw new Error("No updated thread");
    expect(result.thread).not.toHaveProperty("strict");
    expect(result.thread).not.toHaveProperty("fullAccessSandbox");
    expect(result.thread.access).toBe("full-access");
  });

  it("journals the person's per-run Full access flag on the thread until it leaves Full access, and refuses it at another level or from a routine", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    const raised = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "full-access",
      fullAccessRunFlag: true,
    });
    expect(raised).toMatchObject({
      thread: { access: "full-access", fullAccessRunFlag: true },
    });
    const lowered = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 2,
      access: "auto",
    });
    expect(lowered).toMatchObject({ thread: { access: "auto" } });
    expect((lowered as { thread: object }).thread).not.toHaveProperty("fullAccessRunFlag");
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: ids.thread,
        expectedVersion: 3,
        access: "auto",
        fullAccessRunFlag: true,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: ids.thread,
        expectedVersion: 3,
        access: "full-access",
        fullAccessRunFlag: true,
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
  });

  it("refuses the per-run Full access flag under Strict, from Settings or the thread's own choice, and accepts it once the thread turns Strict off", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: 0,
      defaultAccess: "ask-first",
      defaultStrict: true,
    });
    const raise = (extra: { readonly strict?: boolean }) =>
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: ids.thread,
        expectedVersion: 1,
        access: "full-access",
        fullAccessRunFlag: true,
        ...extra,
      });
    await expect(raise({})).rejects.toMatchObject({
      failure: { category: "invalid", message: expect.stringMatching(/Strict/) },
    });
    await expect(raise({ strict: true })).rejects.toMatchObject({
      failure: { category: "invalid", message: expect.stringMatching(/Strict/) },
    });
    await expect(raise({ strict: false })).resolves.toMatchObject({
      thread: { access: "full-access", fullAccessRunFlag: true },
    });
  });

  it("journals who lowered Work's default or a thread's level, from which level and at which scope", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: 0,
      defaultAccess: "full-access",
    });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "auto",
    });
    // Going back to Ask first is a change the journal records too, so a raise
    // back out of it later can be told from the level simply never moving.
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 2,
      access: "ask-first",
    });
    // Every level change is recorded under the event that means it: raises
    // to a permissive level are lowerings, and a tightening is journaled as a
    // change, never as `guardrail.level-lowered@1`.
    const events = fixture.persistence.journal.append.mock.calls
      .map(([request]) => request.events[0])
      .filter((event) => event.eventName.startsWith("guardrail."));
    expect(events.map((event) => [event.eventName, event.payload])).toEqual([
      [
        "guardrail.level-lowered@1",
        { scope: "global", surface: "work", from: "ask-first", to: "full-access" },
      ],
      [
        "guardrail.level-lowered@1",
        {
          scope: "thread",
          surface: "work",
          from: "ask-first",
          to: "auto",
          projectId: ids.project,
          threadId: ids.thread,
        },
      ],
      [
        "guardrail.level-changed@1",
        {
          scope: "thread",
          surface: "work",
          from: "auto",
          to: "ask-first",
          projectId: ids.project,
          threadId: ids.thread,
        },
      ],
    ]);
    const lowered = events.filter((event) => event.eventName === "guardrail.level-lowered@1");
    expect(lowered[0]).toMatchObject({
      actor: { kind: "local-user" },
      occurredAt: expect.any(String),
    });
  });

  it("journals a thread's raise from Plan to Ask first, so an access notice can see it", async () => {
    const fixture = serviceFixture({ threads: [thread({ access: "plan" })] });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "ask-first",
    });
    const changed = fixture.persistence.journal.append.mock.calls
      .map(([request]) => request.events[0])
      .filter((event) => event.eventName === "guardrail.access-raised@1");
    expect(changed.map((event) => event.payload)).toEqual([
      {
        scope: "thread",
        surface: "work",
        from: "plan",
        to: "ask-first",
        projectId: ids.project,
        threadId: ids.thread,
      },
    ]);
  });

  it("moves a thread into Plan remembering the level it left, and an approved plan back to it as the person who answered", async () => {
    const fixture = serviceFixture({ threads: [thread({ access: "auto-accept-edits" })] });
    const entered = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "plan",
    });
    expect(entered).toMatchObject({
      kind: "thread-updated",
      thread: { access: "plan", planReturnAccess: "auto-accept-edits" },
    });

    const deviceId = "72000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const left = fixture.service.changeLevelAtAgentRequest({
      threadId: ids.thread,
      kind: "exit-plan",
      actor: device,
    });
    expect(left).toMatchObject({ status: "changed", thread: { access: "auto-accept-edits" } });
    expect(left.status === "changed" ? left.thread.planReturnAccess : "kept").toBeUndefined();
    const updated = fixture.persistence.journal.append.mock.calls
      .map(([request]) => request.events[0])
      .filter((event) => event.eventName === "thread.updated@1");
    expect(updated.at(-1)?.actor).toEqual(device);
    // The answer came after the thread already left Plan: nothing moves again.
    expect(
      fixture.service.changeLevelAtAgentRequest({
        threadId: ids.thread,
        kind: "exit-plan",
        actor: device,
      }),
    ).toMatchObject({ status: "refused" });
  });

  it("returns a thread the agent moved to Plan from Full access to Ask first, never to Full access", () => {
    const fixture = serviceFixture({ threads: [thread({ access: "full-access" })] });
    const person = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" } as never;
    expect(
      fixture.service.changeLevelAtAgentRequest({
        threadId: ids.thread,
        kind: "enter-plan",
        actor: person,
      }),
    ).toMatchObject({
      status: "changed",
      thread: { access: "plan", planReturnAccess: "ask-first" },
    });
    expect(
      fixture.service.changeLevelAtAgentRequest({
        threadId: ids.thread,
        kind: "exit-plan",
        actor: person,
      }),
    ).toMatchObject({ status: "changed", thread: { access: "ask-first" } });
  });

  it("journals a paired device's Full access changes with the device as their actor, and a local window's as the local user", async () => {
    const deviceId = "72000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const actorsOf = (fixture: ReturnType<typeof serviceFixture>) =>
      fixture.persistence.journal.append.mock.calls.flatMap(([request]) =>
        request.events.map((event: { eventName: string; actor: unknown }) => [
          event.eventName,
          event.actor,
        ]),
      );
    const raise = {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "full-access",
    };
    const raiseDefault = {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: 0,
      defaultAccess: "full-access",
    };

    const paired = serviceFixture({ threads: [thread()] });
    await paired.service.execute(ids.window, raiseDefault, { actor: device });
    await paired.service.execute(ids.window, raise, { actor: device });
    expect(actorsOf(paired)).toEqual([
      ["folder.settings-updated@1", device],
      ["guardrail.level-lowered@1", device],
      ["thread.updated@1", device],
      ["guardrail.level-lowered@1", device],
    ]);

    const local = serviceFixture({ threads: [thread()] });
    await local.service.execute(ids.window, raiseDefault);
    await local.service.execute(ids.window, raise);
    expect(actorsOf(local).map(([, actor]) => actor)).toEqual(
      Array.from({ length: 4 }, () => ({
        kind: "local-user",
        actorId: "00000000-0000-4000-8000-000000000002",
      })),
    );
  });

  it("refuses to create a thread when promised GitHub issue context cannot be loaded", async () => {
    const fixture = serviceFixture({
      threads: [],
      issueContext: {
        prepare: vi.fn(async () => ({
          status: "refused" as const,
          reason: "unauthorized" as const,
          message: "The selected GitHub issue could not be loaded. The thread was not created.",
        })),
        bindCreatedThread: vi.fn(),
        peekFramedForFirstTurn: vi.fn(),
        consumeFramedForFirstTurn: vi.fn(),
        takeFramedForFirstTurn: vi.fn(),
      },
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unauthorized",
        message: "The selected GitHub issue could not be loaded. The thread was not created.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses to create a thread when promised Linear issue context cannot be loaded", async () => {
    const fixture = serviceFixture({
      threads: [],
      linearIssueContext: {
        prepare: vi.fn(async () => ({
          status: "refused" as const,
          reason: "unauthorized" as const,
          message: "The selected Linear issue could not be loaded. The thread was not created.",
        })),
        bindCreatedThread: vi.fn(),
        peekFramedForFirstTurn: vi.fn(),
        consumeFramedForFirstTurn: vi.fn(),
        takeFramedForFirstTurn: vi.fn(),
      },
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
        linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unauthorized",
        message: "The selected Linear issue could not be loaded. The thread was not created.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("still creates a thread when recording issue-context taint throws", async () => {
    const fixture = serviceFixture({
      threads: [],
      issueContext: {
        prepare: vi.fn(async () => ({
          status: "ready" as const,
          host: "github.com",
          framed: {
            section: "workspace-context" as const,
            text: "framed",
          },
        })),
        bindCreatedThread: vi.fn(() => {
          throw new Error("taint journal failed");
        }),
        peekFramedForFirstTurn: vi.fn(),
        consumeFramedForFirstTurn: vi.fn(),
        takeFramedForFirstTurn: vi.fn(),
      },
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).resolves.toEqual({ kind: "thread-created", thread: thread() });
    expect(fixture.persistence.journal.append).toHaveBeenCalled();
  });

  it("requires an enabled provider instance and active folder Project", async () => {
    const fixture = serviceFixture({
      threads: [],
      providerEnabled: false,
      accessibleProjects: [],
      project: {
        id: ids.memoryProject,
        type: "chat",
        name: "Chat only",
        lifecycle: "active",
        pinned: false,
        rank: "0/1" as never,
        version: 1 as never,
        createdAt: now as never,
        updatedAt: now as never,
      } as Project,
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unauthorized",
        message: "Project is unavailable for this window.",
      }),
    );

    fixture.projects.bootstrap.mockResolvedValue({
      active: [
        {
          id: ids.project,
          type: "work",
          name: "Knowledge",
          lifecycle: "active",
        },
      ],
      archived: [],
    });
    fixture.persistence.readProject.mockReturnValue(workProject());

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unavailable",
        message: "Selected provider is unavailable.",
      }),
    );
  });

  it("rejects a create when the selected model lacks verified Work tool authority", async () => {
    const probeProvider = vi.fn(
      async () =>
        ({
          readiness: "ready",
          models: [
            {
              id: "model-a",
              displayName: "Chat-only model",
              source: "discovered",
              verification: "unverified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            },
          ],
        }) as never,
    );
    const fixture = serviceFixture({ threads: [], probeProvider });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unsupported",
        message: "Selected model has no verified tool authority.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("verifies a direct-endpoint model's tools by itself when a thread first selects it, then admits it", async () => {
    const verified: Array<string> = [];
    const verifyModelToolsOnFirstUse = vi.fn(async (_provider: unknown, modelId: unknown) => {
      verified.push(String(modelId));
    });
    const probeProvider = vi.fn(
      async () =>
        ({
          readiness: "ready",
          verifiedToolModelIds: [...verified],
          models: [
            {
              id: "model-a",
              displayName: "Endpoint model",
              source: "discovered",
              verification: "unverified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            },
          ],
        }) as never,
    );
    const fixture = serviceFixture({ threads: [], probeProvider, verifyModelToolsOnFirstUse });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Draft brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).resolves.toMatchObject({ kind: "thread-created" });
    expect(verifyModelToolsOnFirstUse).toHaveBeenCalledExactlyOnceWith(ids.provider, "model-a");
  });

  it("admits native-agent provider models whose runtime supplies tool execution", async () => {
    const probeProvider = vi.fn(
      async () =>
        ({
          readiness: "ready",
          models: [
            {
              id: "model-a",
              displayName: "Codex runtime model",
              source: "discovered",
              verification: "verified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            },
          ],
        }) as never,
    );
    const fixture = serviceFixture({
      threads: [],
      probeProvider,
      providerDriverKind: "codex",
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Native brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).resolves.toMatchObject({ kind: "thread-created" });
  });

  it("admits an explicitly verified Azure Foundry deployment", async () => {
    const probeProvider = vi.fn(
      async () =>
        ({
          readiness: "ready",
          models: [
            {
              id: "model-a",
              displayName: "Foundry deployment",
              source: "discovered",
              verification: "verified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            },
          ],
          verifiedToolModelIds: ["model-a"],
        }) as never,
    );
    const fixture = serviceFixture({
      threads: [],
      probeProvider,
      providerDriverKind: "azure-foundry",
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.thread,
        projectId: ids.project,
        title: "Foundry brief",
        providerInstanceId: ids.provider,
        modelId: "model-a",
        hostId: "local",
        bindingRevisionId: ids.binding,
      }),
    ).resolves.toMatchObject({ kind: "thread-created" });
  });

  it("revalidates exact Project authority after an asynchronous provider probe", async () => {
    let resolveProbe: ((value: unknown) => void) | undefined;
    const probeProvider = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        }) as never,
    );
    const fixture = serviceFixture({ threads: [], probeProvider });
    const creating = fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Native brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    });
    await vi.waitFor(() => expect(probeProvider).toHaveBeenCalledOnce());
    fixture.projects.bootstrap.mockResolvedValue({ active: [], archived: [] });
    fixture.persistence.readProject.mockReturnValue({
      ...workProject(),
      lifecycle: "archived",
    } as Project);
    resolveProbe?.({
      readiness: "ready",
      models: [
        {
          id: "model-a",
          displayName: "Verified model",
          source: "discovered",
          verification: "verified",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
          capabilityEvidence: [
            {
              capability: "tool-calling",
              support: "supported",
              source: "provider-metadata",
              confidence: "high",
              observedAt: now,
            },
          ],
        },
      ],
    });

    await expect(creating).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unauthorized",
        message: "Project is unavailable for this window.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("revalidates provider authority after an asynchronous provider probe", async () => {
    let resolveProbe: ((value: unknown) => void) | undefined;
    const probeProvider = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        }) as never,
    );
    const fixture = serviceFixture({ threads: [], probeProvider });
    const initialProvider = fixture.persistence.readProviderInstance()!;
    fixture.persistence.readProviderInstance.mockReturnValue(initialProvider);
    const creating = fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Native brief",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
    });
    await vi.waitFor(() => expect(probeProvider).toHaveBeenCalledOnce());
    fixture.persistence.readProviderInstance.mockReturnValue({
      ...initialProvider,
      enabled: false,
      version: 2,
    } as never);
    resolveProbe?.({
      readiness: "ready",
      models: [
        {
          id: "model-a",
          displayName: "Verified model",
          source: "discovered",
          verification: "verified",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
          capabilityEvidence: [
            {
              capability: "tool-calling",
              support: "supported",
              source: "provider-metadata",
              confidence: "high",
              observedAt: now,
            },
          ],
        },
      ],
    });

    await expect(creating).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unavailable",
        message: "Selected provider changed. Reload and try again.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("persists a switched task profile in SQLite and requires fresh agent approval on the replacement", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-task-profile-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    const contexts = new Set<string>();
    let browser: BrowserAutomationService | undefined;
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      journal.append({
        aggregate: { aggregateType: "thread.folder", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [
          {
            eventId: "72000000-0000-4000-8000-000000000070" as never,
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: "72000000-0000-4000-8000-000000000071" as never,
            actor: { kind: "local-user", actorId: "72000000-0000-4000-8000-000000000076" as never },
            occurredAt: now,
            payload: { kind: "thread-created", thread: thread() },
          },
        ],
      });
      const fixture = serviceFixture();
      fixture.persistence.journal.append.mockImplementation(((
        input: Parameters<Journal["append"]>[0],
      ) => journal.append(input)) as never);
      const authority: ToolActionAuthority = {
        hostId: "72000000-0000-4000-8000-000000000072" as never,
        mode: "work",
        projectId: ids.project,
        rootId: "72000000-0000-4000-8000-000000000073" as never,
        providerInstanceId: ids.provider as never,
        extension: { kind: "core" },
      };
      const action: ToolActionRequest = {
        actionId: "72000000-0000-4000-8000-000000000074" as never,
        correlationId: "72000000-0000-4000-8000-000000000075" as never,
        capability: { id: "browser-automation" as never, version: 1 },
        authority,
        intent: "Open this task’s page.",
        approval: { kind: "not-required" },
      };
      const policy = {
        profileMode: "isolated" as const,
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true as const,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300000,
      };
      const runtime = {
        available: async () => true,
        nativeAvailable: async () => true,
        createContext: async (id: string) => {
          contexts.add(id);
        },
        inspectTarget: async () => ({ sensitive: false }),
        act: vi.fn(async () => ({
          url: "https://example.com",
          title: "Fresh replacement",
          extractedText: "Profile page",
          contentHash: "a".repeat(64),
        })),
        closeContext: async (id: string) => {
          contexts.delete(id);
        },
        closeAll: async () => {
          contexts.clear();
        },
      } as unknown as BrowserRuntimePort;
      let sequence = 80;
      browser = new BrowserAutomationService({
        runtime,
        authority: { resolve: () => authority, canAccessWindow: () => true },
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
        clock: () => now,
        now: () => Date.parse(now),
        schedule: () => () => undefined,
      });
      const threadId = ids.thread as never;
      const initial = await browser.create({ windowId: ids.window, threadId, action, policy });
      const bindings = new Map<string, BrowserModelBinding>();
      const switched = await browser.switchTaskProfile({
        windowId: ids.window,
        threadId,
        action,
        profile: { kind: "personal" },
        expectedContextId: initial.context!.contextId,
        isCurrent: () => true,
        save: async (commitBrowserProfile) => {
          await fixture.service.execute(
            ids.window,
            {
              kind: THREAD_COMMAND.folder.changeBrowserProfile,
              threadId: ids.thread,
              expectedVersion: 1,
              browserTaskProfile: "personal",
            },
            { commitBrowserProfile },
          );
          return { status: "saved" };
        },
        bind: (id, authority) =>
          rememberModelBinding(bindings, String(id), {
            modelId: "model-a",
            authority,
            approval: "pending",
          }),
      });
      expect(switched.status).toBe("changed");
      const recovered = new FolderThreadProjection();
      hydrateFolderThreadProjectionFromJournal({
        replay: ({ afterSequence, limit }) => journal.replay({ afterSequence, limit } as never),
        projection: recovered,
      });
      expect(recovered.read(ids.thread)).toMatchObject({
        browserTaskProfile: "personal",
        version: 2,
      });
      expect(contexts.has(String(initial.context!.contextId))).toBe(false);
      const approvals = new BrowserToolApprovalService({
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
        now: () => Date.now(),
        authorityIsCurrent: () => true,
      });
      const tools = createBrowserAppManagedTools({
        windowId: ids.window,
        threadId,
        mode: "work",
        modelId: "model-a",
        resolveModelId: () => "model-a",
        resolveTaskProfile: () => recovered.read(ids.thread)?.browserTaskProfile,
        resolveAuthority: () => authority,
        modelBindings: bindings,
        executionPolicy: "approval-gated",
        browser,
        approvals,
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      });
      vi.mocked(runtime.act).mockClear();
      const answer = tools.execute({
        name: "octant_browser",
        inputJson: '{"operation":"snapshot"}',
      });
      await vi.waitFor(() => expect(approvals.list(ids.window)).toHaveLength(1));
      expect(runtime.act).not.toHaveBeenCalled();
      const prompt = approvals.list(ids.window)[0]!;
      expect(prompt.profile).toEqual({ kind: "personal" });
      approvals.decide(ids.window, { approvalId: prompt.approvalId, decision: "approved" });
      expect((await answer).isError).toBe(false);
      expect(runtime.act).toHaveBeenCalledOnce();
      approvals.close();
      const kept = browser.inspectThread(ids.window, threadId).context!;
      let releaseAccess!: (value: Awaited<ReturnType<typeof fixture.projects.bootstrap>>) => void;
      const access = new Promise<Awaited<ReturnType<typeof fixture.projects.bootstrap>>>(
        (resolve) => {
          releaseAccess = resolve;
        },
      );
      fixture.projects.bootstrap.mockReturnValueOnce(access);
      let authorizing = false;
      const delayed = browser.switchTaskProfile({
        windowId: ids.window,
        threadId,
        action,
        profile: { kind: "private" },
        expectedContextId: kept.contextId,
        isCurrent: () => true,
        bind: vi.fn(),
        save: async (commitBrowserProfile) => {
          authorizing = true;
          try {
            await fixture.service.execute(
              ids.window,
              {
                kind: THREAD_COMMAND.folder.changeBrowserProfile,
                threadId: ids.thread,
                expectedVersion: 2,
                browserTaskProfile: "private",
              },
              { commitBrowserProfile },
            );
            return { status: "saved" };
          } catch {
            return {
              status: "refused",
              failure: {
                category: "stale",
                message: "Page changed while Project access was checked.",
              },
            };
          }
        },
      });
      await vi.waitFor(() => expect(authorizing).toBe(true));
      browser.takeOver(ids.window, threadId);
      releaseAccess({
        active: [{ id: ids.project, type: "work", name: "Knowledge", lifecycle: "active" }],
        archived: [],
      });
      expect((await delayed).status).toBe("refused");
      expect(browser.inspectThread(ids.window, threadId).context?.contextId).toBe(kept.contextId);
      expect(browser.inspectThread(ids.window, threadId).waitingForPerson).toBe("take-over");
      const afterRace = new FolderThreadProjection();
      hydrateFolderThreadProjectionFromJournal({
        replay: ({ afterSequence, limit }) => journal.replay({ afterSequence, limit } as never),
        projection: afterRace,
      });
      expect(afterRace.read(ids.thread)).toMatchObject({
        browserTaskProfile: "personal",
        version: 2,
      });
      expect(contexts.size).toBe(1);
    } finally {
      await browser?.close();
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("records a default Browser profile for this task and refuses an archived task", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    const changed = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeBrowserProfile,
      threadId: ids.thread,
      expectedVersion: 1,
      browserTaskProfile: "personal",
    });
    expect(changed).toMatchObject({
      kind: "thread-updated",
      thread: { browserTaskProfile: "personal", version: 2 },
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "thread.updated@1",
            payload: expect.objectContaining({
              thread: expect.objectContaining({ browserTaskProfile: "personal" }),
            }),
          }),
        ],
      }),
    );
    const archived = serviceFixture({ threads: [thread({ lifecycle: "archived" })] });
    await expect(
      archived.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeBrowserProfile,
        threadId: ids.thread,
        expectedVersion: 1,
        browserTaskProfile: "project",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("records the thread's choice of Claude artifacts and refuses it on an archived thread", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeDocumentDelivery,
        threadId: ids.thread,
        expectedVersion: 1,
        documentDelivery: "native-artifacts",
      }),
    ).resolves.toEqual({
      kind: "thread-updated",
      thread: thread({
        documentDelivery: "native-artifacts",
        version: 2 as AggregateVersion,
        updatedAt: now,
      }),
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            eventName: "thread.updated@1",
            payload: expect.objectContaining({
              thread: expect.objectContaining({ documentDelivery: "native-artifacts" }),
            }),
          }),
        ],
      }),
    );

    const archived = serviceFixture({ threads: [thread({ lifecycle: "archived" })] });
    await expect(
      archived.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeDocumentDelivery,
        threadId: ids.thread,
        expectedVersion: 1,
        documentDelivery: "native-artifacts",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("moves a folder thread to another level from its composer, Full access included, and journals it", async () => {
    for (const access of ["auto", "auto-accept-edits", "full-access", "ask-first"] as const) {
      const fixture = serviceFixture({ threads: [thread()] });
      await expect(
        fixture.service.execute(ids.window, {
          kind: THREAD_COMMAND.folder.changeAccess,
          threadId: ids.thread,
          expectedVersion: 1,
          access,
        }),
      ).resolves.toEqual({
        kind: "thread-updated",
        thread: thread({ access, version: 2 as AggregateVersion, updatedAt: now }),
      });
      expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
        expect.objectContaining({
          events: [
            expect.objectContaining({
              eventName: "thread.updated@1",
              payload: expect.objectContaining({ thread: expect.objectContaining({ access }) }),
            }),
          ],
        }),
      );
    }

    const archived = serviceFixture({ threads: [thread({ lifecycle: "archived" })] });
    await expect(
      archived.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: ids.thread,
        expectedVersion: 1,
        access: "full-access",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("keeps the sandbox a folder thread asked for at Full access, and drops it at any other level", async () => {
    const raised = serviceFixture({ threads: [thread()] });
    const sandboxed = await raised.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "full-access",
      fullAccessSandbox: true,
    });
    expect(sandboxed).toMatchObject({
      kind: "thread-updated",
      thread: { access: "full-access", fullAccessSandbox: true },
    });

    // A level change that does not mention the sandbox keeps it at Full access.
    const kept = serviceFixture({
      threads: [thread({ access: "full-access", fullAccessSandbox: true })],
    });
    await expect(
      kept.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: ids.thread,
        expectedVersion: 1,
        access: "full-access",
      }),
    ).resolves.toMatchObject({ thread: { fullAccessSandbox: true } });

    // Lowered below Full access, the choice is dropped, not carried to a later raise.
    const lowered = serviceFixture({
      threads: [thread({ access: "full-access", fullAccessSandbox: true })],
    });
    const result = await lowered.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
      access: "auto",
      fullAccessSandbox: true,
    });
    expect(result).toMatchObject({ thread: { access: "auto" } });
    expect("thread" in result ? result.thread.fullAccessSandbox : "missing").toBeUndefined();
  });

  it("marks a thread as carrying outside content before journaling the session it adopted with its imported history, and refuses when it cannot", () => {
    const adopted = {
      nativeSessionId: "outside-1",
      providerSessionId: "11111111-1111-4111-8111-111111111111" as never,
      resumeCursor: { driverKind: "claude", value: "outside-cursor" } as never,
      providerInstanceId: ids.provider as never,
      modelId: "model-a" as never,
      bindingRevisionId: ids.binding as never,
      workingDirectory: "." as never,
    };
    const record = vi.fn<
      NonNullable<FolderThreadServiceDependencies["recordExternalContentIngestion"]>
    >(() => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["adopted-provider-session"] },
    }));
    const marked = serviceFixture({ threads: [thread()], recordExternalContentIngestion: record });

    const history = {
      status: "imported" as const,
      messages: [{ role: "person" as const, text: "Summarize the board notes" }],
    };
    const result = marked.service.recordAdoptedSession(thread(), adopted, history);

    expect(result).toMatchObject({ status: "recorded", thread: { adoptedSession: adopted } });
    // The imported history is its own record, never part of the thread snapshot.
    expect(marked.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregate: { aggregateType: "native-session-history", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [
          expect.objectContaining({
            eventName: "native-session.history-imported@1",
            payload: expect.objectContaining({ mode: "work", history }),
          }),
        ],
      }),
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: ids.thread,
        provenance: { origin: "external-content", sourceLabel: "adopted-provider-session" },
      }),
    );
    expect(record.mock.invocationCallOrder[0]).toBeLessThan(
      marked.persistence.journal.append.mock.invocationCallOrder[0] ?? 0,
    );
    expect(marked.projection.read(ids.thread)?.adoptedSession).toEqual(adopted);

    const refused = serviceFixture({
      threads: [thread()],
      recordExternalContentIngestion: () => ({ kind: "refused", reason: "malformed" }),
    });
    expect(refused.service.recordAdoptedSession(thread(), adopted).status).toBe("refused");
    expect(refused.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("journals an adopted session and its imported history as the paired device that asked, and as the local person when none is named", () => {
    const device = decodeEventActor({
      kind: "remote-device",
      actorId: "90000000-0000-4000-8000-0000000000e3",
      deviceId: "90000000-0000-4000-8000-0000000000e3",
    });
    const adopted = {
      nativeSessionId: "outside-1",
      providerSessionId: "11111111-1111-4111-8111-111111111111" as never,
      resumeCursor: { driverKind: "claude", value: "outside-cursor" } as never,
      providerInstanceId: ids.provider as never,
      modelId: "model-a" as never,
      bindingRevisionId: ids.binding as never,
      workingDirectory: "." as never,
    };
    const history = {
      status: "imported" as const,
      messages: [{ role: "person" as const, text: "Summarize the board notes" }],
    };
    for (const asked of [device, undefined]) {
      const record = vi.fn<
        NonNullable<FolderThreadServiceDependencies["recordExternalContentIngestion"]>
      >(() => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: [] },
      }));
      const fixture = serviceFixture({
        threads: [thread()],
        recordExternalContentIngestion: record,
      });
      expect(fixture.service.recordAdoptedSession(thread(), adopted, history, asked).status).toBe(
        "recorded",
      );
      // The outside-content mark names who adopted the session, not the host.
      expect(record.mock.calls[0]?.[0].actor).toEqual(
        asked ?? { kind: "local-user", actorId: expect.any(String) },
      );
      const actors = fixture.persistence.journal.append.mock.calls.flatMap(([input]) =>
        input.events.map((event: { readonly actor: unknown }) => event.actor),
      );
      // The thread's adoption and the imported conversation.
      expect(actors).toHaveLength(2);
      for (const named of actors)
        expect(named).toEqual(asked ?? { kind: "local-user", actorId: expect.any(String) });
    }
  });

  it("commits an adopted provider session and its imported history to a real journal together", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-work-adopt-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      journal.append({
        aggregate: { aggregateType: "thread.folder", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [
          {
            eventId: ids.project,
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: ids.project,
            actor: { kind: "system", actorId: ids.project },
            occurredAt: now,
            payload: { kind: "thread-created", thread: thread() },
          },
        ],
      });
      let sequence = 100;
      const fixture = serviceFixture({
        threads: [thread()],
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
        recordExternalContentIngestion: () => ({
          kind: "recorded",
          taint: { externalContentIngested: true, ingestedSources: ["adopted-provider-session"] },
        }),
      });
      // The service calls the journal it was given; a real one reads its own
      // private state, so a call detached from it would throw.
      Object.assign(fixture.persistence, { journal });
      const adopted = {
        nativeSessionId: "outside-1",
        providerSessionId: "11111111-1111-4111-8111-111111111111" as never,
        resumeCursor: { driverKind: "claude", value: "outside-cursor" } as never,
        providerInstanceId: ids.provider as never,
        modelId: "model-a" as never,
        bindingRevisionId: ids.binding as never,
        workingDirectory: "." as never,
      };
      const history = {
        status: "imported" as const,
        messages: [{ role: "person" as const, text: "Summarize the board notes" }],
      };

      expect(fixture.service.recordAdoptedSession(thread(), adopted, history)).toMatchObject({
        status: "recorded",
      });
      const names = journal
        .replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence: 0, limit: 100 }))
        .map((event) => event.eventName);
      expect(names).toEqual([
        "thread.created@1",
        "thread.updated@1",
        "native-session.history-imported@1",
      ]);
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("journals a person turning Wake when a message arrives on and off for a folder thread", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    const on = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setMessageWake,
      threadId: ids.thread,
      expectedVersion: 1,
      wake: true,
    });
    expect(on).toEqual({
      kind: "thread-updated",
      thread: thread({ messageWake: true, version: 2 as AggregateVersion, updatedAt: now }),
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledOnce();

    // Setting it to what it already is journals nothing.
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setMessageWake,
      threadId: ids.thread,
      expectedVersion: 2,
      wake: true,
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledOnce();

    const off = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setMessageWake,
      threadId: ids.thread,
      expectedVersion: 2,
      wake: false,
    });
    expect("thread" in off ? off.thread.messageWake : "missing").toBeUndefined();
    expect("thread" in off ? off.thread.version : 0).toBe(3);
  });

  it("updates thread metadata with optimistic versions and maps concurrency conflicts", async () => {
    const current = thread();
    const fixture = serviceFixture({ threads: [current] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.rename,
        threadId: ids.thread,
        expectedVersion: 1,
        title: "Reviewed brief",
      }),
    ).resolves.toEqual({
      kind: "thread-updated",
      thread: thread({
        title: "Reviewed brief",
        version: 2 as AggregateVersion,
        updatedAt: now,
        // A rename is not activity, so it records when the thread last moved.
        quietUpdate: { at: now, activityAt: now },
      }),
    });

    fixture.persistence.journal.append.mockImplementationOnce(() => {
      throw new ConcurrencyConflict({
        aggregateType: "thread.folder",
        aggregateId: String(ids.thread),
        expectedVersion: 1,
        actualVersion: 2,
      });
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: ids.thread,
        expectedVersion: 1,
        lifecycle: "archived",
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "stale",
        message: "Thread changed. Reload and try again.",
      }),
    );
  });

  it("lets a person mark a folder thread Done with no evidence text", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    const marked = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    expect(marked).toMatchObject({
      kind: "thread-completion-confirmed",
      thread: { id: ids.thread, lifecycle: "active", version: 2, completionConfirmed: true },
    });
    if (!("thread" in marked)) throw new Error("Expected the marked thread.");
    // The mark keeps its own time: a thread that stays out has no completedAt
    // for a finish wait to read.
    expect(marked.thread.markedDoneAt).toBe(now);
    // No note means no evidence record, so a paired phone on an older build
    // still decodes the thread.
    expect(marked.thread).not.toHaveProperty("completionEvidence");
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        events: [
          expect.objectContaining({
            eventName: "thread.completion-confirmed@1",
            actor: expect.objectContaining({ kind: "local-user" }),
          }),
        ],
      }),
    );

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 2,
        deliveryTarget: "Draft brief",
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "invalid",
        message: "Thread completion was already confirmed.",
      }),
    );
  });

  it("puts a folder thread away when a person marks it Done and Settings says to, but not while its turn runs", async () => {
    const fixture = serviceFixture({ threads: [thread()], putAwayWhenDone: () => true });
    const marked = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    if (!("thread" in marked)) throw new Error("Expected the marked thread.");
    expect(marked.thread).toMatchObject({ completionConfirmed: true });
    expect(marked.thread.completedAt).toBeDefined();

    const running = serviceFixture({
      threads: [thread()],
      putAwayWhenDone: () => true,
      observeRuntime: () => ({ executing: true, awaitingInput: false }) as never,
    });
    const markedWhileRunning = await running.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    if (!("thread" in markedWhileRunning)) throw new Error("Expected the marked thread.");
    expect(markedWhileRunning.thread).toMatchObject({ completionConfirmed: true });
    expect(markedWhileRunning.thread).not.toHaveProperty("completedAt");
  });

  it("records Done but leaves a folder thread set to Never in the list, while a person's Settle still works", async () => {
    const fixture = serviceFixture({
      threads: [thread({ autoSettle: "never" })],
      putAwayWhenDone: () => true,
    });
    const marked = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    if (!("thread" in marked)) throw new Error("Expected the marked thread.");
    expect(marked.thread).toMatchObject({ completionConfirmed: true });
    expect(marked.thread).not.toHaveProperty("completedAt");

    const settled = await serviceFixture({
      threads: [thread({ autoSettle: "never" })],
    }).service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.complete,
      threadId: ids.thread,
      expectedVersion: 1,
    });
    expect(settled).toMatchObject({
      thread: { settledBy: "person", autoSettle: "never" },
    });
  });

  it("settles no folder thread whose side task is not done: Settle says why, Mark done only marks, and the host leaves it alone", async () => {
    const unfinishedWork = vi.fn(
      () => ({ kind: "side-task-report", title: "Fix the docs" }) as const,
    );
    const held = serviceFixture({
      threads: [thread()],
      putAwayWhenDone: () => true,
      unfinishedWork,
    });
    await expect(
      held.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.complete,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: expect.stringMatching(/side task “Fix the docs” has a report/),
      },
    });
    expect(unfinishedWork).toHaveBeenCalledWith(String(ids.thread));
    const marked = await held.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    if (!("thread" in marked)) throw new Error("Expected the marked thread.");
    expect(marked.thread).toMatchObject({ completionConfirmed: true });
    expect(marked.thread).not.toHaveProperty("completedAt");
  });

  it("names a running child run instead of the turn a folder thread reads as running for it", async () => {
    const held = serviceFixture({
      threads: [thread()],
      observeRuntime: () => ({ executing: true, awaitingInput: false }),
      unfinishedWork: () => ({ kind: "child-run", title: "Compare the exports" }),
    });
    await expect(
      held.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.complete,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({
      failure: {
        message: expect.stringMatching(/agent “Compare the exports” is still running/),
      },
    });
  });

  it("does not settle a folder thread by itself while it holds an open follow-up suggestion, though Mark done does", async () => {
    const held = serviceFixture({
      threads: [thread()],
      putAwayWhenDone: () => true,
      openFollowUps: () => true,
    });
    await expect(
      held.service.settleInactiveThread(ids.thread, {
        afterDays: 1,
        now: "2099-01-01T00:00:00.000Z",
        readLastActivityAt: () => now,
      }),
    ).resolves.toEqual({
      status: "skipped",
      reason: "follow-ups-open",
    });
    const marked = await held.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    if (!("thread" in marked)) throw new Error("Expected the marked thread.");
    expect(marked.thread.completedAt).toBeDefined();
  });

  it("keeps a person's snooze when a side task's report starts a folder turn, and brings a settled thread back", () => {
    const at = decodeUtcTimestamp(now);
    const snooze = { until: decodeUtcTimestamp("2099-01-01T00:00:00.000Z"), at };
    const fixture = serviceFixture({ threads: [thread({ completedAt: at, snooze })] });
    fixture.service.noteReportAdmitted(ids.thread);
    expect(fixture.projection.read(ids.thread)).toMatchObject({ snooze });
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("completedAt");

    fixture.service.noteTurnRequested(ids.thread);
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("snooze");

    const failed = serviceFixture({ threads: [thread({ snooze })] });
    failed.service.noteReportTurnFailed(ids.thread);
    expect(failed.projection.read(ids.thread)).not.toHaveProperty("snooze");
  });

  it("reports waitingSince on idle active folder threads and omits it while executing, awaiting input, or settled", async () => {
    const waitingAt = "2026-11-26T09:50:00.000Z";
    const idleThread = thread();
    const busyThread = thread({
      id: decodeThreadId("72000000-0000-4000-8000-000000000022"),
    });
    const settledThread = thread({
      id: decodeThreadId("72000000-0000-4000-8000-000000000023"),
      completedAt: decodeUtcTimestamp(now),
    });
    const threadsWaitingSince = vi.fn(
      () =>
        new Map([
          [String(idleThread.id), waitingAt],
          [String(busyThread.id), waitingAt],
          [String(settledThread.id), waitingAt],
        ]),
    );
    const fixture = serviceFixture({
      threads: [idleThread, busyThread, settledThread],
      observeRuntime: (id) => ({ executing: String(id) === String(busyThread.id) }),
      turnProjection: {
        listForThread: () => [],
        hasChildObservations: (id) => id === busyThread.id,
      },
      threadsWaitingSince,
    });

    const nav = await fixture.service.navigation(ids.window);
    // The idle thread's wake-up is still reported without reading its child history.
    expect(threadsWaitingSince).toHaveBeenCalledWith([busyThread.id]);
    expect(nav.runtime.find((r) => String(r.threadId) === String(idleThread.id))).toMatchObject({
      waitingSince: waitingAt,
    });
    expect(
      nav.runtime.find((r) => String(r.threadId) === String(busyThread.id)),
    ).not.toHaveProperty("waitingSince");
    expect(
      nav.runtime.find((r) => String(r.threadId) === String(settledThread.id)),
    ).not.toHaveProperty("waitingSince");

    const boot = await fixture.service.bootstrap(ids.window);
    expect(threadsWaitingSince).toHaveBeenLastCalledWith([busyThread.id]);
    expect(boot.runtime.find((r) => String(r.threadId) === String(idleThread.id))).toMatchObject({
      waitingSince: waitingAt,
    });
  });

  it("keeps an evidence note an older client sends with the mark", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Draft brief",
        satisfactionEvidence: "The requested brief was reviewed and saved.",
      }),
    ).resolves.toMatchObject({
      kind: "thread-completion-confirmed",
      thread: {
        completionConfirmed: true,
        completionEvidence: {
          deliveryTarget: "Draft brief",
          satisfactionEvidence: "The requested brief was reviewed and saved.",
        },
      },
    });
  });

  it("refuses a routine or anything else acting as the host when it tries to mark a thread Done", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "Draft brief",
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unauthorized",
        message: "Only a person can mark a thread Done.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.projection.read(ids.thread)?.completionConfirmed).toBeUndefined();
  });

  it("refuses a mark that names a different delivery target than the thread holds", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 1,
        deliveryTarget: "A different request",
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "invalid",
        message: "The thread title has changed. Refresh the thread and try again.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("clears confirmed completion when an archived thread is reactivated", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeLifecycle,
      threadId: ids.thread,
      expectedVersion: 2,
      lifecycle: "archived",
    });

    const reactivated = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeLifecycle,
      threadId: ids.thread,
      expectedVersion: 3,
      lifecycle: "active",
    });
    expect(reactivated).toMatchObject({
      kind: "thread-updated",
      thread: { lifecycle: "active", version: 4 },
    });
    if (!("thread" in reactivated)) throw new Error("Expected the thread update.");
    expect(reactivated.thread).not.toHaveProperty("completionConfirmed");
    expect(reactivated.thread).not.toHaveProperty("completionEvidence");
    expect(reactivated.thread).not.toHaveProperty("markedDoneAt");

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 4,
        deliveryTarget: "Draft brief",
      }),
    ).resolves.toMatchObject({
      kind: "thread-completion-confirmed",
      thread: { version: 5 },
    });
  });

  it("reopens a thread a person marked Done in one step, and lets it be marked again", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
      satisfactionEvidence: "The brief was saved.",
    });
    const reopened = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.reopen,
      threadId: ids.thread,
      expectedVersion: 2,
    });

    expect(reopened).toMatchObject({
      kind: "thread-updated",
      thread: { lifecycle: "active", version: 3 },
    });
    if (!("thread" in reopened)) throw new Error("Expected the thread update.");
    expect(reopened.thread).not.toHaveProperty("completionConfirmed");
    expect(reopened.thread).not.toHaveProperty("completionEvidence");
    expect(reopened.thread).not.toHaveProperty("markedDoneAt");
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("completionConfirmed");
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeProvider,
        threadId: ids.thread,
        expectedVersion: 3,
        providerInstanceId: ids.provider,
        modelId: "model-b",
      }),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { version: 4 } });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.confirmCompletion,
        threadId: ids.thread,
        expectedVersion: 4,
        deliveryTarget: "Draft brief",
      }),
    ).resolves.toMatchObject({ kind: "thread-completion-confirmed", thread: { version: 5 } });
  });

  it("attaches a fresh finished receipt as completion evidence when marking Work Done, ignores stale ones, and clears it on reopen", async () => {
    const receiptId = "77777777-7777-4777-8777-777777777777";
    let stale = false;
    const fixture = serviceFixture({
      threads: [thread()],
      readLatestFinishedReceipt: () =>
        ({
          receipt: {
            receiptId,
            threadId: String(ids.thread),
            mode: "work",
            projectId: ids.project,
            summary: "Finished drafting brief.",
            items: [
              {
                kind: "check",
                label: "check-doc",
                command: "check-doc",
                status: "proven",
                exitCode: 0,
              },
            ],
            diff: { status: "unavailable", reason: "No Git diff." },
            recordedAt: now,
          },
          status: stale ? "stale" : "proven",
          stale,
          provenCount: 1,
          claimedCount: 0,
          failedCount: 0,
          unavailableCount: 0,
        }) as never,
    });

    const freshDone = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    });
    expect(freshDone).toMatchObject({
      kind: "thread-completion-confirmed",
      thread: { completionConfirmed: true, completionReceiptId: receiptId, version: 2 },
    });

    const reopened = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.reopen,
      threadId: ids.thread,
      expectedVersion: 2,
    });
    expect(reopened).toMatchObject({ kind: "thread-updated", thread: { version: 3 } });
    if ("thread" in reopened) {
      expect(reopened.thread).not.toHaveProperty("completionReceiptId");
    }

    stale = true;
    const staleDone = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 3,
      deliveryTarget: "Draft brief",
    });
    expect(staleDone).toMatchObject({
      kind: "thread-completion-confirmed",
      thread: { completionConfirmed: true, version: 4 },
    });
    if ("thread" in staleDone) {
      expect(staleDone.thread).not.toHaveProperty("completionReceiptId");
    }
  });

  it("refuses a routine or anything else acting as the host when it tries to reopen a thread a person marked Done", async () => {
    const fixture = serviceFixture({ threads: [thread({ completionConfirmed: true })] });

    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        kind: THREAD_COMMAND.folder.reopen,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "unauthorized",
        message: "Only a person can reopen a thread marked Done.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.projection.read(ids.thread)?.completionConfirmed).toBe(true);
  });

  it("refuses a provider or model change on a thread a person marked Done until it is back in play", async () => {
    const fixture = serviceFixture({ threads: [thread({ completionConfirmed: true })] });
    const change = (expectedVersion: number) =>
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeProvider,
        threadId: ids.thread,
        expectedVersion,
        providerInstanceId: ids.provider,
        modelId: "model-b",
      });

    await expect(change(1)).rejects.toEqual(
      new FolderThreadServiceError({
        category: "invalid",
        message: "This task is marked Done. Reopen it before changing its provider.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();

    for (const [expectedVersion, lifecycle] of [
      [1, "archived"],
      [2, "active"],
    ] as const) {
      await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: ids.thread,
        expectedVersion,
        lifecycle,
      });
    }
    await expect(change(3)).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { modelId: "model-b", version: 4 },
    });
  });

  it("rejects lifecycle commands that do not make a real transition", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: ids.thread,
        expectedVersion: 1,
        lifecycle: "active",
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "invalid",
        message: "Thread already has that lifecycle.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses undeclared Work reasoning and saves a declared selection", async () => {
    const model = decodeProviderModel({
      id: "model-a",
      displayName: "Reasoning model",
      source: "discovered",
      verification: "verified",
      reasoning: "supported",
      inputModalities: ["text"],
      options: [
        { kind: "selection", id: "effort", displayName: "Effort", values: ["low", "high"] },
      ],
    });
    const fixture = serviceFixture({ readProviderModel: () => model });
    const command = {
      kind: THREAD_COMMAND.folder.changeProvider,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "model-a",
    };
    await expect(
      fixture.service.execute(ids.window, { ...command, modelOptionValues: { effort: "max" } }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    await fixture.service.execute(ids.window, {
      ...command,
      modelOptionValues: { effort: "high" },
    });
    expect(fixture.projection.read(ids.thread)?.modelOptionValues).toEqual({ effort: "high" });
    expect(fixture.projection.read(ids.thread)?.providerHandoff).toBeUndefined();
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: [
          expect.objectContaining({
            payload: expect.objectContaining({
              thread: expect.objectContaining({ modelOptionValues: { effort: "high" } }),
            }),
          }),
        ],
      }),
    );
  });

  it("resets reasoning when changing the Work model", async () => {
    const fixture = serviceFixture({
      threads: [thread({ modelOptionValues: { effort: "high" } })],
    });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeProvider,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "model-b",
    });
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("modelOptionValues");
  });

  it("changes provider/model without changing Work authority or losing the handoff event", async () => {
    const current = thread({
      workingDirectory: "research/brief" as never,
    });
    const fixture = serviceFixture({ threads: [current] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeProvider,
        threadId: ids.thread,
        expectedVersion: 1,
        providerInstanceId: ids.provider,
        modelId: "model-b",
      }),
    ).resolves.toMatchObject({
      kind: "thread-updated",
      thread: {
        providerInstanceId: ids.provider,
        modelId: "model-b",
        projectId: ids.project,
        workingDirectory: "research/brief",
        providerHandoff: {
          previousProviderInstanceId: ids.provider,
          previousModelId: "model-a",
          nextProviderInstanceId: ids.provider,
          nextModelId: "model-b",
          changedAt: now,
        },
        version: 2,
      },
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        events: [
          expect.objectContaining({
            eventName: "thread.updated@1",
            payload: expect.objectContaining({
              kind: "thread-updated",
              thread: expect.objectContaining({
                providerInstanceId: ids.provider,
                modelId: "model-b",
              }),
            }),
          }),
        ],
      }),
    );
  });

  it("creates a task in a server-issued approved folder and refuses a withdrawn choice", async () => {
    const base = workProject();
    if (base.type !== "work") throw new Error("Expected a Work Project");
    const extra = decodeProjectExtraFolder({
      canonicalRoot: "/approved/notes",
      addedAt: now,
      addedBy: base.bindingHistory[0]?.actor,
    });
    const project = { ...base, extraFolders: [extra] };
    const choice = approvedWorkingFolderChoices(project).find((folder) => folder.kind === "extra");
    if (choice === undefined) throw new Error("Missing approved folder");
    const fixture = serviceFixture({ project, threads: [] });
    const created = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.create,
      threadId: ids.thread,
      projectId: ids.project,
      title: "Notes",
      providerInstanceId: ids.provider,
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: ids.binding,
      workingFolderId: choice.id,
      workingDirectory: "drafts",
    });
    expect(created).toMatchObject({
      kind: "thread-created",
      thread: { workingFolderId: choice.id, workingDirectory: "drafts" },
    });
    expect(fixture.workingDirectories.resolve).toHaveBeenCalledWith("/approved/notes", "drafts");
    const withdrawn = serviceFixture({
      project: base,
      threads: [thread({ workingFolderId: choice.id })],
    });
    await expect(
      withdrawn.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeWorkingDirectory,
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: ".",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(withdrawn.workingDirectories.resolve).not.toHaveBeenCalled();
  });

  it("persists a host-validated working directory and rejects unavailable paths", async () => {
    const current = thread();
    const fixture = serviceFixture({ threads: [current] });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeWorkingDirectory,
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: "research/brief",
      }),
    ).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { workingDirectory: "research/brief", version: 2 },
    });
    expect(fixture.workingDirectories.resolve).toHaveBeenCalledWith(
      "/private/tmp/knowledge",
      "research/brief",
    );
    expect(fixture.onWorkingDirectoryChanged).toHaveBeenCalledWith({
      mode: "work",
      projectId: ids.project,
      threadId: ids.thread,
    });

    const unavailable = serviceFixture({ threads: [current] });
    unavailable.workingDirectories.resolve.mockRejectedValueOnce(new Error("unavailable"));
    await expect(
      unavailable.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeWorkingDirectory,
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: "missing",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });
});

it("validates the target before journaling an unavailable provider", async () => {
  const current = thread();
  const probeProvider = vi.fn(async () => ({ readiness: "unavailable", models: [] }) as never);
  const fixture = serviceFixture({ threads: [current], probeProvider });

  await expect(
    fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.changeProvider,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "model-b",
    }),
  ).rejects.toEqual(
    new FolderThreadServiceError({
      category: "unavailable",
      message: "Selected provider is not ready.",
    }),
  );
  expect(probeProvider).toHaveBeenCalledWith(ids.provider, {
    modelId: "model-b",
    windowId: ids.window,
    request: { kind: "mentions", mode: "work", modelsFor: ids.provider, threadId: ids.thread },
  });
  expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  expect(fixture.projection.read(ids.thread)).toEqual(current);
});

function serviceFixture(
  options: {
    readonly threads?: ReadonlyArray<ReturnType<typeof thread>>;
    readonly accessibleProjects?: ReadonlyArray<{
      id: string;
      type: "work";
      name: string;
      lifecycle: "active";
    }>;
    readonly providerEnabled?: boolean;
    readonly providerDriverKind?: "openai-compatible" | "azure-foundry" | "codex";
    readonly probeProvider?: FolderThreadServiceDependencies["probeProvider"];
    readonly verifyModelToolsOnFirstUse?: FolderThreadServiceDependencies["verifyModelToolsOnFirstUse"];
    readonly readProviderModel?: FolderThreadServiceDependencies["readProviderModel"];
    readonly project?: Project;
    readonly events?: ReadonlyArray<EventEnvelope>;
    readonly issueContext?: FolderThreadServiceDependencies["issueContext"];
    readonly linearIssueContext?: FolderThreadServiceDependencies["linearIssueContext"];
    readonly observeRuntime?: FolderThreadServiceDependencies["observeRuntime"];
    readonly projectDueReminder?: FolderThreadServiceDependencies["projectDueReminder"];
    readonly turns?: ReadonlyArray<FolderTurnState>;
    readonly recordExternalContentIngestion?: FolderThreadServiceDependencies["recordExternalContentIngestion"];
    readonly terminalSessions?: TerminalSessionImportPort;
    readonly turnProjection?: FolderThreadServiceDependencies["turnProjection"];
    readonly isMarked?: FolderThreadServiceDependencies["isMarked"];
    readonly workflowOwnerOfTurn?: FolderThreadServiceDependencies["workflowOwnerOfTurn"];
    readonly readLatestFinishedReceipt?: FolderThreadServiceDependencies["readLatestFinishedReceipt"];
    readonly putAwayWhenDone?: FolderThreadServiceDependencies["putAwayWhenDone"];
    readonly unfinishedWork?: FolderThreadServiceDependencies["unfinishedWork"];
    readonly openFollowUps?: FolderThreadServiceDependencies["openFollowUps"];
    readonly threadsWaitingSince?: FolderThreadServiceDependencies["threadsWaitingSince"];
    readonly uuid?: () => string;
    readonly clock?: () => string;
    readonly serverProjects?: FolderThreadServiceDependencies["serverProjects"];
    readonly newThreadOfferIds?: FolderThreadServiceDependencies["newThreadOfferIds"];
    readonly coordinatorThreadIds?: FolderThreadServiceDependencies["coordinatorThreadIds"];
    readonly readWorkerTitlePolicy?: FolderThreadServiceDependencies["readWorkerTitlePolicy"];
    readonly imageJobs?: ReadonlyArray<{ readonly createdAt: string }>;
    readonly helperModelRolesSetUp?: FolderThreadServiceDependencies["helperModelRolesSetUp"];
  } = {},
) {
  const projection = new FolderThreadProjection();
  for (const entry of options.threads ?? [thread()]) {
    projection.apply({ kind: "thread-created", thread: entry });
  }
  const turnProjection = options.turnProjection ?? {
    listForThread: vi.fn((threadId: ThreadId): ReadonlyArray<FolderTurnState> =>
      (options.turns ?? []).filter((turn) => String(turn.threadId) === String(threadId)),
    ),
  };
  const persistence = {
    status: vi.fn(() => ({ state: "current", integrity: "ok" })),
    readShellSettings: vi.fn(() => ({ settings: { folderThreadsEnabled: true } })),
    readProject: vi.fn(() => options.project ?? workProject()),
    readProviderInstance: vi.fn(() => {
      const driverKind = options.providerDriverKind ?? "openai-compatible";
      return decodeProviderInstance({
        id: ids.provider,
        displayName: "Provider",
        driverKind,
        configuration:
          driverKind === "codex"
            ? { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" }
            : driverKind === "azure-foundry"
              ? {
                  kind: "azure-foundry-openai-http",
                  baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
                  authentication: "api-key",
                  protocol: "responses",
                  manualModelIds: ["model-a"],
                }
              : {
                  kind: "openai-compatible-http",
                  baseUrl: "https://example.invalid/v1/",
                  authentication: "bearer",
                  protocol: "responses",
                  manualModelIds: ["model-a"],
                },
        enabled: options.providerEnabled ?? true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }),
    journal: {
      append: vi.fn(),
      replay: vi.fn(() => options.events ?? []),
      transaction: vi.fn(<A>(body: () => A): A => body()),
    },
    ...(options.imageJobs === undefined
      ? {}
      : {
          imageJobProjection: {
            listByScope: () => options.imageJobs as never,
          },
        }),
  };
  const projects = {
    bootstrap: vi.fn().mockResolvedValue({
      active: options.accessibleProjects ?? [
        {
          id: ids.project,
          type: "work",
          name: "Knowledge",
          lifecycle: "active",
        },
      ],
      archived: [],
    }),
  };
  const workingDirectories = {
    resolve: vi.fn(async (root: string, relativeDirectory: string) =>
      relativeDirectory === "." ? root : `${root}/${relativeDirectory}`,
    ),
  };
  const onWorkingDirectoryChanged = vi.fn(async () => undefined);
  const service = new FolderThreadService({
    persistence: persistence as never,
    projects: projects as never,
    projection,
    turnProjection,
    uuid: options.uuid ?? (() => "72000000-0000-4000-8000-000000000099"),
    ...(options.isMarked === undefined ? {} : { isMarked: options.isMarked }),
    ...(options.workflowOwnerOfTurn === undefined
      ? {}
      : { workflowOwnerOfTurn: options.workflowOwnerOfTurn }),
    ...(options.readLatestFinishedReceipt === undefined
      ? {}
      : { readLatestFinishedReceipt: options.readLatestFinishedReceipt }),
    clock: options.clock ?? (() => now),
    workingDirectories,
    onWorkingDirectoryChanged,
    ...(options.probeProvider === undefined ? {} : { probeProvider: options.probeProvider }),
    ...(options.verifyModelToolsOnFirstUse === undefined
      ? {}
      : { verifyModelToolsOnFirstUse: options.verifyModelToolsOnFirstUse }),
    ...(options.readProviderModel === undefined
      ? {}
      : { readProviderModel: options.readProviderModel }),
    ...(options.issueContext === undefined ? {} : { issueContext: options.issueContext }),
    ...(options.linearIssueContext === undefined
      ? {}
      : { linearIssueContext: options.linearIssueContext }),
    ...(options.observeRuntime === undefined ? {} : { observeRuntime: options.observeRuntime }),
    ...(options.putAwayWhenDone === undefined ? {} : { putAwayWhenDone: options.putAwayWhenDone }),
    ...(options.unfinishedWork === undefined ? {} : { unfinishedWork: options.unfinishedWork }),
    ...(options.openFollowUps === undefined ? {} : { openFollowUps: options.openFollowUps }),
    ...(options.threadsWaitingSince === undefined
      ? {}
      : { threadsWaitingSince: options.threadsWaitingSince }),
    ...(options.projectDueReminder === undefined
      ? {}
      : { projectDueReminder: options.projectDueReminder }),
    ...(options.recordExternalContentIngestion === undefined
      ? {}
      : { recordExternalContentIngestion: options.recordExternalContentIngestion }),
    ...(options.terminalSessions === undefined
      ? {}
      : { terminalSessions: options.terminalSessions }),
    ...(options.serverProjects === undefined ? {} : { serverProjects: options.serverProjects }),
    ...(options.newThreadOfferIds === undefined
      ? {}
      : { newThreadOfferIds: options.newThreadOfferIds }),
    ...(options.coordinatorThreadIds === undefined
      ? {}
      : { coordinatorThreadIds: options.coordinatorThreadIds }),
    ...(options.readWorkerTitlePolicy === undefined
      ? {}
      : { readWorkerTitlePolicy: options.readWorkerTitlePolicy }),
    ...(options.helperModelRolesSetUp === undefined
      ? {}
      : { helperModelRolesSetUp: options.helperModelRolesSetUp }),
  });
  return {
    service,
    persistence,
    projects,
    projection,
    workingDirectories,
    onWorkingDirectoryChanged,
  };
}

function workProject(): Project {
  return {
    id: ids.project,
    type: "work",
    name: "Knowledge",
    lifecycle: "active",
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    binding: { canonicalRoot: "/private/tmp/knowledge" },
    bindingHistory: [
      {
        revisionId: ids.binding as never,
        revision: 1,
        currentBinding: { canonicalRoot: "/private/tmp/knowledge" },
        actor: {
          kind: "local-user",
          actorId: "72000000-0000-4000-8000-000000000009" as never,
        },
        changedAt: now as never,
      },
    ],
  } as Project;
}

function thread(overrides: Partial<ReturnType<typeof decodeThreadWithFolderGrant>> = {}) {
  return decodeThreadWithFolderGrant({
    id: ids.thread,
    projectId: ids.project,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    bindingRevisionId: ids.binding,
    workingDirectory: ".",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

describe("a folder thread in a Project on a server", () => {
  const serverProject = decodeProjectId("72000000-0000-4000-8000-000000000021");
  const serverBinding = "72000000-0000-4000-8000-000000000022";
  const serverProjects: NonNullable<FolderThreadServiceDependencies["serverProjects"]> = {
    bindingRevisionId: (projectId) =>
      String(projectId) === String(serverProject) ? (serverBinding as never) : undefined,
    holdsThread: (candidate) =>
      String(candidate.projectId) === String(serverProject) &&
      String(candidate.bindingRevisionId) === serverBinding,
  };
  const create = {
    kind: THREAD_COMMAND.folder.create,
    threadId: ids.thread,
    projectId: serverProject,
    title: "Server notes",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    hostId: "local",
    bindingRevisionId: serverBinding,
  } as const;
  // The server Project is in its own catalog: the local one names nothing.
  const fixture = () => {
    const made = serviceFixture({ threads: [], serverProjects, accessibleProjects: [] });
    made.persistence.readProject.mockReturnValue(undefined as never);
    return made;
  };

  it("is created against the Project's derived binding, in its folder, resolving nothing here", async () => {
    const made = fixture();
    const created = await made.service.execute(ids.window, create);
    expect(created).toMatchObject({
      kind: "thread-created",
      thread: { projectId: serverProject, bindingRevisionId: serverBinding, workingDirectory: "." },
    });
    expect(made.workingDirectories.resolve).not.toHaveBeenCalled();
    expect(made.projects.bootstrap).toHaveBeenCalledWith(ids.window);
    await expect(made.service.read(ids.window, ids.thread)).resolves.toMatchObject({
      id: ids.thread,
    });
    expect((await made.service.bootstrap(ids.window)).threads.map((one) => one.id)).toEqual([
      ids.thread,
    ]);
    expect((await made.service.navigation(ids.window)).threads.map((one) => one.id)).toEqual([
      ids.thread,
    ]);
  });

  it("refuses a stale binding, another folder, or a source read from this host", async () => {
    const made = fixture();
    await expect(
      made.service.execute(ids.window, { ...create, bindingRevisionId: ids.binding }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
    await expect(
      made.service.execute(ids.window, { ...create, workingDirectory: "docs" }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    await expect(
      made.service.execute(ids.window, {
        ...create,
        terminalSession: { provider: "claude", sessionId: "0b4c1f2e-1111-4111-8111-111111111111" },
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(made.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("checks every server binding when the same Project has both stale and current threads", async () => {
    const made = fixture();
    const current = thread({
      id: decodeThreadId("72000000-0000-4000-8000-000000000024"),
      projectId: serverProject,
      bindingRevisionId: decodeBindingRevisionId(serverBinding),
    });
    const stale = thread({ projectId: serverProject });
    made.projection.apply({ kind: "thread-created", thread: stale });
    made.projection.apply({ kind: "thread-created", thread: current });
    const navigation = await made.service.navigation(ids.window);
    expect(navigation.threads).toEqual([current]);
    expect(navigation.runtime).toEqual([{ threadId: current.id, executing: false }]);
  });

  it("stays in its folder: it is not moved, nor sent to another folder", async () => {
    const made = fixture();
    await made.service.execute(ids.window, create);
    await expect(
      made.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeWorkingDirectory,
        threadId: ids.thread,
        expectedVersion: 1,
        workingDirectory: "docs",
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    await expect(
      made.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.move,
        threadId: ids.thread,
        expectedVersion: 1,
        projectId: ids.project,
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    await expect(
      made.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.rename,
        threadId: ids.thread,
        expectedVersion: 1,
        title: "Renamed",
      }),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { title: "Renamed" } });
  });
});

describe("a folder Project's highest level", () => {
  const limited = (accessLimit: "no-full-access" | "ask-first") =>
    ({ ...workProject(), accessLimit }) as Project;
  const create = {
    kind: THREAD_COMMAND.folder.create,
    threadId: ids.thread,
    projectId: ids.project,
    title: "Draft brief",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    hostId: "local",
    bindingRevisionId: ids.binding,
  } as const;
  const aboveLimit = {
    failure: { category: "unauthorized", message: expect.stringContaining("highest level") },
  };

  it("refuses a new thread above it, holds a routine's, and starts the rest at the level it allows", async () => {
    const fixture = serviceFixture({ threads: [], project: limited("no-full-access") });
    await expect(
      fixture.service.execute(ids.window, { ...create, access: "full-access" }),
    ).rejects.toMatchObject({
      failure: {
        message:
          "Full access is above this Project's highest level, Auto or Accept edits. Change it on the Project's page.",
      },
    });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, { ...create, access: "full-access" }),
    ).resolves.toMatchObject({ kind: "thread-created", thread: { access: "ask-first" } });

    // A coordinator's worker, at the level fixed for its workers.
    const worker = serviceFixture({ threads: [], project: limited("no-full-access") });
    await expect(
      worker.service.execute(
        ids.window,
        { ...create, access: "full-access" },
        { coordinatorThreadId: decodeThreadId("72000000-0000-4000-8000-0000000000c1") },
      ),
    ).resolves.toMatchObject({ kind: "thread-created", thread: { access: "ask-first" } });

    const auto = serviceFixture({ threads: [], project: limited("no-full-access") });
    await expect(
      auto.service.execute(ids.window, { ...create, access: "auto" }),
    ).resolves.toMatchObject({ thread: { access: "auto" } });
  });

  it("holds a new thread to a limit set while its creation waited", async () => {
    const fixture = serviceFixture({ threads: [] });
    fixture.workingDirectories.resolve.mockImplementationOnce(async () => {
      fixture.persistence.readProject.mockReturnValue(limited("ask-first"));
      return "/private/tmp/knowledge";
    });
    await expect(
      fixture.service.execute(ids.window, { ...create, access: "auto" }),
    ).resolves.toMatchObject({ kind: "thread-created", thread: { access: "ask-first" } });
    expect(fixture.projection.read(ids.thread)?.access).toBe("ask-first");
  });

  it("holds the level a new thread starts at when none was asked for", async () => {
    const fixture = serviceFixture({
      threads: [],
      project: { ...limited("ask-first"), defaultPermissionMode: "full-access" } as Project,
    });
    await expect(fixture.service.execute(ids.window, create)).resolves.toMatchObject({
      thread: { access: "ask-first" },
    });
  });

  it("refuses raising a thread, or what Plan returns to, above it, an owner's fresh unlock included", async () => {
    const fixture = serviceFixture({ project: limited("ask-first") });
    const change = {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId: ids.thread,
      expectedVersion: 1,
    } as const;
    for (const raised of [
      { access: "full-access" },
      { access: "auto" },
      { access: "plan", planReturnAccess: "auto-accept-edits" },
    ] as const) {
      await expect(
        fixture.service.execute(ids.window, { ...change, ...raised }),
      ).rejects.toMatchObject(aboveLimit);
    }
    expect(() =>
      fixture.service.changeOwnerAccess({
        threadId: ids.thread,
        expectedVersion: 1,
        access: "full-access",
        ownerMemberId: "72000000-0000-4000-8000-000000000099",
        freshFull: true,
      }),
    ).toThrow(/highest level/);
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.execute(ids.window, { ...change, access: "plan" }),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { access: "plan" } });
  });

  it("lowers the Project's own threads above it as recorded changes and keeps their place in lists", () => {
    const planning = decodeThreadId("72000000-0000-4000-8000-0000000000b1");
    const within = decodeThreadId("72000000-0000-4000-8000-0000000000b2");
    const elsewhere = decodeThreadId("72000000-0000-4000-8000-0000000000b3");
    const later = "2026-07-21T08:00:00.000Z";
    const fixture = serviceFixture({
      threads: [
        thread({ access: "full-access", fullAccessSandbox: true }),
        thread({ id: planning, access: "plan", planReturnAccess: "auto" }),
        thread({ id: within, access: "ask-first" }),
        thread({ id: elsewhere, projectId: ids.memoryProject, access: "full-access" }),
      ],
      project: limited("ask-first"),
      clock: () => later,
    });
    const actor = { kind: "local-user", actorId: ids.window } as never;

    fixture.service.lowerThreadsToProjectLimit(ids.project, actor);

    expect(fixture.projection.read(ids.thread)).toMatchObject({
      access: "ask-first",
      version: 2,
      quietUpdate: { at: later, activityAt: now },
    });
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("fullAccessSandbox");
    expect(fixture.projection.read(planning)).toMatchObject({
      access: "plan",
      planReturnAccess: "ask-first",
    });
    expect(fixture.projection.read(within)?.version).toBe(1);
    expect(fixture.projection.read(elsewhere)).toMatchObject({ access: "full-access", version: 1 });
    expect(
      fixture.persistence.journal.append.mock.calls.map((call) => call[0]?.events[0]),
    ).toMatchObject([
      { eventName: "thread.updated@1", actor },
      {
        eventName: "guardrail.level-changed@1",
        actor,
        payload: { threadId: String(ids.thread), from: "full-access", to: "ask-first" },
      },
      { eventName: "thread.updated@1" },
    ]);
  });
});

describe("moving a folder thread to another Project", () => {
  const otherProject = decodeProjectId("72000000-0000-4000-8000-000000000011");
  const otherBinding = "72000000-0000-4000-8000-000000000012";

  function destination(folder: string, overrides: Partial<Project> = {}): Project {
    const base = workProject();
    if (base.type !== "work") throw new Error("fixture must be a Work Project");
    return {
      ...base,
      id: otherProject,
      name: "Elsewhere",
      binding: { canonicalRoot: folder },
      bindingHistory: [
        {
          ...base.bindingHistory[0]!,
          revisionId: otherBinding as never,
          currentBinding: { canonicalRoot: folder },
        },
      ],
      ...overrides,
    } as Project;
  }

  function moveFixture(
    folder: string,
    options: Parameters<typeof serviceFixture>[0] = {},
    destinationOverrides: Partial<Project> = {},
  ) {
    const target = destination(folder, destinationOverrides);
    const fixture = serviceFixture({
      threads: [thread({ workingDirectory: decodeThreadWorkingDirectory("drafts") })],
      accessibleProjects: [
        { id: ids.project, type: "work", name: "Knowledge", lifecycle: "active" },
        { id: otherProject, type: "work", name: "Elsewhere", lifecycle: "active" },
      ],
      ...options,
    });
    fixture.persistence.readProject.mockImplementation(((id: string) =>
      String(id) === String(otherProject) ? target : workProject()) as never);
    return fixture;
  }

  const move = (expectedVersion = 1) =>
    ({
      kind: THREAD_COMMAND.folder.move,
      threadId: ids.thread,
      expectedVersion,
      projectId: otherProject,
    }) as const;

  it("files the thread into a Project bound to the same folder and journals who moved it", async () => {
    const fixture = moveFixture("/private/tmp/knowledge");
    const result = await fixture.service.execute(ids.window, move());

    expect(result).toMatchObject({
      kind: "thread-updated",
      thread: {
        projectId: otherProject,
        bindingRevisionId: otherBinding,
        workingDirectory: "drafts",
        access: "ask-first",
        title: "Draft brief",
        version: 2,
      },
    });
    expect(fixture.projection.read(ids.thread)?.projectId).toBe(otherProject);
    const append = fixture.persistence.journal.append.mock.calls[0]?.[0];
    expect(append?.events[0]).toMatchObject({
      eventName: "thread.updated@1",
      actor: { kind: "local-user" },
      occurredAt: now,
    });
  });

  it("lowers a thread above its new Project's highest level with the move, as a recorded change", async () => {
    const fixture = moveFixture(
      "/private/tmp/knowledge",
      { threads: [thread({ access: "full-access", fullAccessSandbox: true })] },
      { accessLimit: "no-full-access" } as never,
    );
    const result = await fixture.service.execute(ids.window, move());
    expect(result).toMatchObject({
      kind: "thread-updated",
      thread: { projectId: otherProject, access: "ask-first", version: 2 },
    });
    expect(result).not.toHaveProperty("thread.fullAccessSandbox");
    expect(
      fixture.persistence.journal.append.mock.calls.map((call) => call[0]?.events[0]),
    ).toMatchObject([
      { eventName: "thread.updated@1" },
      {
        eventName: "guardrail.level-changed@1",
        payload: { projectId: otherProject, from: "full-access", to: "ask-first" },
      },
    ]);
  });

  it("keeps the thread in the same place when the Project's folder contains it", async () => {
    const fixture = moveFixture("/private");
    const result = await fixture.service.execute(ids.window, move());

    expect(result).toMatchObject({
      kind: "thread-updated",
      thread: { projectId: otherProject, workingDirectory: "tmp/knowledge/drafts" },
    });
    expect(fixture.workingDirectories.resolve).toHaveBeenCalledWith(
      "/private",
      "tmp/knowledge/drafts",
    );
  });

  it("refuses a Project bound to a different folder and changes nothing", async () => {
    for (const folder of ["/private/tmp/other", "/private/tmp/knowledge/drafts"]) {
      const fixture = moveFixture(folder);
      await expect(fixture.service.execute(ids.window, move())).rejects.toMatchObject({
        failure: { category: "invalid", message: /different folder/ },
      });
      expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
      expect(fixture.projection.read(ids.thread)?.projectId).toBe(ids.project);
    }
  });

  it("refuses a memory Project, a Project the window cannot see, and a thread that is running", async () => {
    const chat = moveFixture("/private/tmp/knowledge", {}, { type: "chat" } as never);
    await expect(chat.service.execute(ids.window, move())).rejects.toMatchObject({
      failure: { message: /own kind/ },
    });

    const hidden = moveFixture("/private/tmp/knowledge", {
      accessibleProjects: [
        { id: ids.project, type: "work", name: "Knowledge", lifecycle: "active" },
      ],
    });
    await expect(hidden.service.execute(ids.window, move())).rejects.toMatchObject({
      failure: { message: /not available/ },
    });

    const running = moveFixture("/private/tmp/knowledge", {
      observeRuntime: () => ({ executing: true, awaitingInput: false }),
    });
    await expect(running.service.execute(ids.window, move())).rejects.toMatchObject({
      failure: { message: /running turn/ },
    });
    for (const fixture of [chat, hidden, running]) {
      expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    }
  });

  it("refuses a move a routine makes as the host, and a stale version", async () => {
    const routine = moveFixture("/private/tmp/knowledge");
    await expect(routine.service.execute(ROUTINE_HOST_SCOPE_ID, move())).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });

    const stale = moveFixture("/private/tmp/knowledge");
    await expect(stale.service.execute(ids.window, move(7))).rejects.toMatchObject({
      failure: { category: "stale" },
    });
  });

  it("refuses a Project whose provider policy excludes the thread's provider", async () => {
    const fixture = moveFixture("/private/tmp/knowledge", {}, {
      providerPolicy: { mode: "whitelist", providerInstanceIds: [] },
    } as never);
    await expect(fixture.service.execute(ids.window, move())).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });
});

describe("completing and snoozing a folder thread", () => {
  const later = new Date(Date.parse(now) + 24 * 60 * 60 * 1_000).toISOString();

  it("puts a finished thread away and brings it back with Reopen", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.complete,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { completedAt: now, version: 2 } });
    expect(fixture.projection.read(ids.thread)?.completedAt).toBe(now);

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.reopen,
        threadId: ids.thread,
        expectedVersion: 2,
      }),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { version: 3 } });
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("completedAt");
  });

  it("refuses to put a thread away while its turn runs or waits on the person", async () => {
    const running = serviceFixture({
      threads: [thread()],
      observeRuntime: () => ({ executing: true, awaitingInput: false }),
    });
    await expect(
      running.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.complete,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({
      failure: { category: "invalid", message: /before settling this thread/ },
    });

    const waiting = serviceFixture({
      threads: [thread()],
      observeRuntime: () => ({ executing: false, awaitingInput: true }),
    });
    await expect(
      waiting.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.snooze,
        threadId: ids.thread,
        expectedVersion: 1,
        until: later,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid", message: /waiting on you/ } });
    expect(running.persistence.journal.append).not.toHaveBeenCalled();
    expect(waiting.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("snoozes a running thread, remembers the turn under way, and wakes it again", async () => {
    const fixture = serviceFixture({
      threads: [thread()],
      observeRuntime: () => ({ executing: true, awaitingInput: false }),
    });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.snooze,
        threadId: ids.thread,
        expectedVersion: 1,
        until: later,
      }),
    ).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { snooze: { until: later, at: now, duringTurn: true }, version: 2 },
    });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.wake,
        threadId: ids.thread,
        expectedVersion: 2,
      }),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { version: 3 } });
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("snooze");
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.snooze,
        threadId: ids.thread,
        expectedVersion: 3,
        until: new Date(Date.parse(now) - 60 * 60 * 1_000).toISOString(),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid", message: /still ahead/ } });
  });

  it("brings a resting thread back when a person asks it for a turn, and journals nothing otherwise", () => {
    const resting = serviceFixture({
      threads: [thread({ completedAt: now as never, snooze: { until: later, at: now } as never })],
    });
    resting.service.noteTurnRequested(ids.thread);
    expect(resting.persistence.journal.append).toHaveBeenCalledTimes(1);
    const back = resting.projection.read(ids.thread);
    expect(back?.version).toBe(2);
    expect(back).not.toHaveProperty("completedAt");
    expect(back).not.toHaveProperty("snooze");

    const inPlay = serviceFixture({ threads: [thread()] });
    inPlay.service.noteTurnRequested(ids.thread);
    expect(inPlay.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("keeps a thread's activity time through a rename, a pin and a snooze, until a turn wakes it", async () => {
    const lastMoved = decodeUtcTimestamp("2026-07-24T08:00:00.000Z");
    const pinnedAt = "2026-07-26T21:10:00.000Z";
    const snoozedAt = "2026-07-26T21:20:00.000Z";
    const wokenAt = "2026-07-26T21:30:00.000Z";
    let clock: string = now;
    const fixture = serviceFixture({
      clock: () => clock,
      threads: [thread({ createdAt: lastMoved, updatedAt: lastMoved })],
    });
    const stored = () => {
      const found = fixture.projection.read(ids.thread);
      if (found === undefined) throw new Error("Expected the folder thread.");
      return found;
    };

    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.rename,
      threadId: ids.thread,
      expectedVersion: 1,
      title: "Renamed, not worked on",
    });
    expect(stored().updatedAt).toBe(now);
    expect(threadActivityTime(stored())).toBe(lastMoved);

    clock = pinnedAt;
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.pin,
      threadId: ids.thread,
      expectedVersion: 2,
      pinned: true,
    });
    expect(stored().updatedAt).toBe(pinnedAt);
    expect(threadActivityTime(stored())).toBe(lastMoved);

    clock = snoozedAt;
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.snooze,
      threadId: ids.thread,
      expectedVersion: 3,
      until: later,
    });
    expect(stored().updatedAt).toBe(snoozedAt);
    expect(stored().quietUpdate).toEqual({ at: snoozedAt, activityAt: lastMoved });

    clock = wokenAt;
    fixture.service.noteTurnRequested(ids.thread);
    expect(stored().updatedAt).toBe(wokenAt);
    expect(threadActivityTime(stored())).toBe(wokenAt);
  });

  describe("an Undo of a Settle", () => {
    const lastMoved = decodeUtcTimestamp("2026-07-24T08:00:00.000Z");
    const settledAt = "2026-07-26T21:10:00.000Z";
    const undoneAt = "2026-07-26T21:20:00.000Z";
    const settleThenReopen = async (input: {
      readonly undoesSettle?: true;
      readonly between?: (fixture: ReturnType<typeof serviceFixture>) => void;
    }) => {
      let clock: string = settledAt;
      const fixture = serviceFixture({
        clock: () => clock,
        threads: [thread({ createdAt: lastMoved, updatedAt: lastMoved })],
      });
      await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.complete,
        threadId: ids.thread,
        expectedVersion: 1,
      });
      clock = "2026-07-26T21:15:00.000Z";
      input.between?.(fixture);
      clock = undoneAt;
      const current = fixture.projection.read(ids.thread);
      if (current === undefined) throw new Error("Expected the folder thread.");
      await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.reopen,
        threadId: ids.thread,
        expectedVersion: current.version,
        ...(input.undoesSettle === undefined ? {} : { undoesSettle: input.undoesSettle }),
      });
      const reopened = fixture.projection.read(ids.thread);
      if (reopened === undefined) throw new Error("Expected the folder thread.");
      return reopened;
    };

    it("puts the thread back where it was, with updatedAt still stamped", async () => {
      const reopened = await settleThenReopen({ undoesSettle: true });
      expect(reopened).not.toHaveProperty("completedAt");
      expect(reopened).not.toHaveProperty("settledFrom");
      expect(reopened.updatedAt).toBe(undoneAt);
      expect(reopened.quietUpdate).toEqual({ at: undoneAt, activityAt: lastMoved });
      expect(threadActivityTime(reopened)).toBe(lastMoved);
    });

    it("counts a reopen without the marker as activity, as a deliberate Un-settle and an older client send it", async () => {
      const reopened = await settleThenReopen({});
      expect(threadActivityTime(reopened)).toBe(undoneAt);
    });

    it("counts the Undo as activity once a message reached the thread after the Settle", async () => {
      const reopened = await settleThenReopen({
        undoesSettle: true,
        between: (fixture) => fixture.service.noteTurnRequested(ids.thread),
      });
      expect(threadActivityTime(reopened)).toBe(undoneAt);
    });

    it("rebuilds the same activity time from the journal", async () => {
      const directory = mkdtempSync(join(tmpdir(), "octant-work-undo-settle-"));
      const connection = openSqlite(join(directory, "events.sqlite3"));
      try {
        applyMigrations(connection, MIGRATIONS, () => now);
        const registries = createPhase1RuntimeRegistries();
        const journal = new Journal({
          connection,
          registry: registries.events,
          projections: registries.projections,
          clock: () => now,
        });
        const created = thread({ createdAt: lastMoved, updatedAt: lastMoved });
        journal.append({
          aggregate: { aggregateType: "thread.folder", aggregateId: ids.thread },
          expectedVersion: 0,
          events: [
            {
              eventId: ids.project,
              eventName: "thread.created@1",
              eventVersion: 1,
              correlationId: ids.project,
              actor: { kind: "system", actorId: ids.project },
              occurredAt: lastMoved,
              payload: { kind: "thread-created", thread: created },
            },
          ],
        });
        let sequence = 100;
        let clock: string = settledAt;
        const fixture = serviceFixture({
          clock: () => clock,
          threads: [created],
          uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
        });
        fixture.persistence.journal.append.mockImplementation((input) => {
          journal.append(input);
        });
        await fixture.service.execute(ids.window, {
          kind: THREAD_COMMAND.folder.complete,
          threadId: ids.thread,
          expectedVersion: 1,
        });
        clock = undoneAt;
        await fixture.service.execute(ids.window, {
          kind: THREAD_COMMAND.folder.reopen,
          threadId: ids.thread,
          expectedVersion: 2,
          undoesSettle: true,
        });

        const recovered = new FolderThreadProjection();
        const replay = () =>
          hydrateFolderThreadProjectionFromJournal({
            replay: ({ afterSequence, limit }) =>
              journal.replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence, limit })),
            projection: recovered,
          });
        replay();
        replay();
        const rebuilt = recovered.read(ids.thread);
        if (rebuilt === undefined) throw new Error("Expected the rebuilt folder thread.");
        expect(rebuilt).toEqual(fixture.projection.read(ids.thread));
        expect(threadActivityTime(rebuilt)).toBe(lastMoved);
      } finally {
        connection.close();
        rmSync(directory, { recursive: true, force: true });
      }
    });
  });

  it("archives a completed thread on the host's timer as the system, only once it is old enough", () => {
    const completedAt = new Date(Date.parse(now) - 7 * 24 * 60 * 60 * 1_000).toISOString();
    const fixture = serviceFixture({ threads: [thread({ completedAt: completedAt as never })] });
    expect(
      fixture.service.archiveCompletedThread(ids.thread, {
        afterDays: 7,
        now: new Date(Date.parse(now) - 60 * 60 * 1_000).toISOString(),
      }),
    ).toEqual({ status: "skipped", reason: "not-due" });
    expect(fixture.service.archiveCompletedThread(ids.thread, { afterDays: 7, now })).toEqual({
      status: "archived",
    });
    expect(fixture.persistence.journal.append).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        events: [
          expect.objectContaining({
            eventName: "thread.updated@1",
            actor: expect.objectContaining({ kind: "system" }),
          }),
        ],
      }),
    );
    expect(fixture.projection.read(ids.thread)?.lifecycle).toBe("archived");
  });
});

describe("pinning a folder thread to the sidebar", () => {
  const pin = (pinned: boolean, expectedVersion = 1) => ({
    kind: THREAD_COMMAND.folder.pin,
    threadId: ids.thread,
    expectedVersion,
    pinned,
  });
  const lastJournaledThread = (fixture: ReturnType<typeof serviceFixture>): unknown =>
    fixture.persistence.journal.append.mock.calls.at(-1)?.[0]?.events?.[0]?.payload?.thread;

  it("pins a thread and erases the pin again rather than storing a false", async () => {
    const fixture = serviceFixture({ threads: [thread()] });

    await expect(fixture.service.execute(ids.window, pin(true))).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { pinned: true, version: 2 },
    });
    expect(fixture.persistence.journal.append).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        events: [expect.objectContaining({ eventName: "thread.updated@1" })],
      }),
    );
    expect(lastJournaledThread(fixture)).toMatchObject({ pinned: true });
    expect(fixture.projection.read(ids.thread)?.pinned).toBe(true);

    await expect(fixture.service.execute(ids.window, pin(false, 2))).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { version: 3 },
    });
    expect(lastJournaledThread(fixture)).not.toHaveProperty("pinned");
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("pinned");
  });

  it("adds no refusal of its own: a thread that runs, waits on the person, is marked Done or is archived can be pinned", async () => {
    for (const fixture of [
      serviceFixture({
        threads: [thread()],
        observeRuntime: () => ({ executing: true, awaitingInput: false }),
      }),
      serviceFixture({
        threads: [thread()],
        observeRuntime: () => ({ executing: false, awaitingInput: true }),
      }),
      serviceFixture({ threads: [thread({ completionConfirmed: true })] }),
      serviceFixture({ threads: [thread({ lifecycle: "archived" })] }),
    ]) {
      await expect(fixture.service.execute(ids.window, pin(true))).resolves.toMatchObject({
        thread: { pinned: true },
      });
    }
  });

  it("rejects a changed local or server Project binding before journaling a pin", async () => {
    const changed = serviceFixture({
      threads: [thread({ bindingRevisionId: decodeBindingRevisionId(ids.project) })],
    });
    const moved = serviceFixture({
      accessibleProjects: [],
      serverProjects: {
        holdsThread: vi.fn(() => false).mockReturnValueOnce(true),
        bindingRevisionId: () => decodeBindingRevisionId(ids.binding),
      },
    });
    for (const fixture of [changed, moved]) {
      await expect(fixture.service.execute(ids.window, pin(true))).rejects.toMatchObject({
        failure: { category: "stale" },
      });
      expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    }
  });

  it("refuses pins while Work is off, including server Projects, or the thread is being deleted", async () => {
    for (const fixture of [
      serviceFixture({ threads: [thread()] }),
      serviceFixture({
        threads: [thread()],
        accessibleProjects: [],
        serverProjects: {
          holdsThread: () => true,
          bindingRevisionId: () => decodeBindingRevisionId(ids.binding),
        },
      }),
    ]) {
      fixture.persistence.readShellSettings.mockReturnValue({
        settings: { folderThreadsEnabled: false },
      });
      await expect(fixture.service.execute(ids.window, pin(true))).rejects.toThrow(
        "Folder threads are turned off",
      );
      expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    }
    const deleting = serviceFixture({ threads: [thread({ lifecycle: "deleting" })] });
    await expect(deleting.service.execute(ids.window, pin(true))).rejects.toThrow(/delet/);
    expect(deleting.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("drops the pin on explicit settlement and legacy completion", async () => {
    const settledByPerson = serviceFixture({ threads: [thread({ pinned: true })] });
    await settledByPerson.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.complete,
      threadId: ids.thread,
      expectedVersion: 1,
    });
    expect(settledByPerson.projection.read(ids.thread)).toMatchObject({ completedAt: now });
    expect(settledByPerson.projection.read(ids.thread)).not.toHaveProperty("pinned");
    // Reopen brings the thread back without the pin; putting it back is the person's.
    await settledByPerson.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.reopen,
      threadId: ids.thread,
      expectedVersion: 2,
    });
    expect(settledByPerson.projection.read(ids.thread)).not.toHaveProperty("pinned");

    const markDone = {
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: ids.thread,
      expectedVersion: 1,
      deliveryTarget: "Draft brief",
    };
    const markedAndSettled = serviceFixture({
      threads: [thread({ pinned: true })],
      putAwayWhenDone: () => true,
    });
    await markedAndSettled.service.execute(ids.window, markDone);
    expect(markedAndSettled.projection.read(ids.thread)).toMatchObject({ completedAt: now });
    expect(markedAndSettled.projection.read(ids.thread)).not.toHaveProperty("pinned");

    const markedOnly = serviceFixture({ threads: [thread({ pinned: true })] });
    await markedOnly.service.execute(ids.window, markDone);
    expect(markedOnly.projection.read(ids.thread)).toMatchObject({
      completionConfirmed: true,
      pinned: true,
    });
  });

  it("never settles a pinned thread for being quiet, and settles it once the pin is lifted", async () => {
    const quiet = {
      afterDays: 1,
      now: "2099-01-01T00:00:00.000Z",
      readLastActivityAt: () => "2026-01-01T00:00:00.000Z",
    };
    const fixture = serviceFixture({ threads: [thread({ pinned: true })] });

    await expect(fixture.service.settleInactiveThread(ids.thread, quiet)).resolves.toEqual({
      status: "skipped",
      reason: "not-due",
    });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();

    await fixture.service.execute(ids.window, pin(false));
    await expect(fixture.service.settleInactiveThread(ids.thread, quiet)).resolves.toEqual({
      status: "settled",
    });
  });

  it("refuses a pin from a window that cannot use the thread's Project, at a version the thread has left and for a thread that is gone, and journals nothing", async () => {
    const elsewhere = serviceFixture({ threads: [thread()], accessibleProjects: [] });
    await expect(elsewhere.service.execute(ids.window, pin(true))).rejects.toMatchObject({
      failure: {
        category: "unauthorized",
        message: "Project is unavailable for this window.",
      },
    });

    const moved = serviceFixture({ threads: [thread()] });
    await expect(moved.service.execute(ids.window, pin(true, 4))).rejects.toMatchObject({
      failure: { category: "stale", message: "Thread changed. Reload and try again." },
    });

    const gone = serviceFixture({ threads: [] });
    await expect(gone.service.execute(ids.window, pin(true))).rejects.toMatchObject({
      failure: { category: "invalid", message: "Thread was not found." },
    });

    for (const fixture of [elsewhere, moved, gone]) {
      expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    }
    expect(elsewhere.projection.read(ids.thread)).not.toHaveProperty("pinned");
  });

  it("rebuilds a pin from the journal, and an archived thread stays archived and pinned", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-work-pin-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      journal.append({
        aggregate: { aggregateType: "thread.folder", aggregateId: ids.thread },
        expectedVersion: 0,
        events: [
          {
            eventId: ids.project,
            eventName: "thread.created@1",
            eventVersion: 1,
            correlationId: ids.project,
            actor: { kind: "system", actorId: ids.project },
            occurredAt: now,
            payload: { kind: "thread-created", thread: thread() },
          },
        ],
      });
      let sequence = 100;
      const fixture = serviceFixture({
        threads: [thread()],
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      });
      fixture.persistence.journal.append.mockImplementation((input) => {
        journal.append(input);
      });
      await fixture.service.execute(ids.window, pin(true));
      await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: ids.thread,
        expectedVersion: 2,
        lifecycle: "archived",
      });

      const recovered = new FolderThreadProjection();
      const replay = () =>
        hydrateFolderThreadProjectionFromJournal({
          replay: ({ afterSequence, limit }) =>
            journal.replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence, limit })),
          projection: recovered,
        });
      replay();
      expect(recovered.read(ids.thread)).toEqual(fixture.projection.read(ids.thread));
      expect(recovered.read(ids.thread)).toMatchObject({
        pinned: true,
        lifecycle: "archived",
        version: 3,
      });
      // Replaying the same journal again changes nothing.
      replay();
      expect(recovered.read(ids.thread)).toEqual(fixture.projection.read(ids.thread));
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("scheduling a folder thread's usage-limit resume", () => {
  const usageLimitTurn = (
    usageLimit: object = { kind: "exhausted", resetsAt: "2026-07-19T13:00:00.000Z" },
  ) =>
    decodeFolderTurnState({
      requestId: "72000000-0000-4000-8000-0000000000a1",
      threadId: ids.thread,
      turnId: "72000000-0000-4000-8000-0000000000b2",
      projectId: ids.project,
      authority: decodeFolderTurnAuthority({
        hostId: "local",
        projectId: ids.project,
        bindingRevisionId: ids.binding,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: ids.provider,
        modelId: "model-a",
      }),
      providerSessionId: "72000000-0000-4000-8000-0000000000c3",
      resumeCursor: { driverKind: "openai-compatible", value: "session-1" },
      status: "waiting",
      prompt: "Keep going.",
      transcript: [],
      failure: {
        category: "rate-limited",
        message: "The provider's usage window is spent.",
        usageLimit,
      },
      capabilities: {
        workspace: "project-backed",
        confinement: "project-root-confined",
        shell: "denied",
        git: "denied",
        worktree: "denied",
        pullRequest: "denied",
        code: "denied",
      },
      version: 1,
      acceptedAt: now,
      updatedAt: now,
    });

  it("schedules a host-owned resume for a turn waiting on a provider usage limit", async () => {
    const turn = usageLimitTurn();
    const fixture = serviceFixture({ threads: [thread()], turns: [turn] });

    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.scheduleUsageResume,
      threadId: ids.thread,
      expectedVersion: 1,
      turnId: turn.turnId,
    });
    expect(result).toMatchObject({ kind: "thread-updated" });
    expect(fixture.projection.read(ids.thread)?.usageResume).toMatchObject({
      status: "scheduled",
      record: {
        turnId: String(turn.turnId),
        providerInstanceId: String(ids.provider),
        resetsAt: "2026-07-19T13:00:00.000Z",
      },
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        events: [
          expect.objectContaining({ eventName: "usage-resume.scheduled@1" }),
          expect.objectContaining({ eventName: "thread.updated@1" }),
        ],
      }),
    );
  });

  it("refuses to schedule a resume on a turn a workflow owns, naming the workflow", async () => {
    const turn = usageLimitTurn();
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [turn],
      workflowOwnerOfTurn: (threadId, turnId) =>
        threadId === String(ids.thread) && turnId === String(turn.turnId)
          ? "Weekly digest"
          : undefined,
    });

    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.scheduleUsageResume,
        threadId: ids.thread,
        expectedVersion: 1,
        turnId: turn.turnId,
      }),
    ).rejects.toEqual(
      new FolderThreadServiceError({
        category: "invalid",
        message: 'This turn belongs to the workflow run "Weekly digest". Continue it from the run.',
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("arms the default resume at reset and the default snooze as the host, through the ordinary commands", async () => {
    const turn = usageLimitTurn({ kind: "exhausted", resetsAt: "2099-07-19T13:00:00.000Z" });
    const fixture = serviceFixture({ threads: [thread()], turns: [turn] });
    const defaults = new UsageLimitDefaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: true }),
      providerInstanceOf: () => String(ids.provider),
      refusesHostContinuations: () => false,
      leftToAccountHandoff: () => false,
      clock: () => new Date(now),
      ...usageLimitDefaultCommands({
        hostScope: ROUTINE_HOST_SCOPE_ID,
        readVersion: (_aggregateType, threadId) =>
          fixture.projection.read(threadId as never)?.version ?? 0,
        chat: { execute: async () => undefined },
        work: {
          execute: (windowId, input, context) => fixture.service.execute(windowId, input, context),
        },
        code: { execute: async () => undefined },
      }),
    });

    const armed = await defaults.arm({
      mode: "work",
      threadId: String(ids.thread),
      turnId: String(turn.turnId),
      usageLimit: { kind: "exhausted", resetsAt: "2099-07-19T13:00:00.000Z" as never },
    });

    expect(armed).toEqual({ resumed: true, snoozed: true });
    const armedThread = fixture.projection.read(ids.thread);
    expect(armedThread?.usageResume).toMatchObject({
      status: "scheduled",
      record: { turnId: String(turn.turnId), origin: "default" },
    });
    expect(armedThread?.snooze).toMatchObject({
      until: "2099-07-19T13:00:00.000Z",
      origin: "usage-limit",
    });
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        events: expect.arrayContaining([
          expect.objectContaining({
            eventName: "usage-resume.scheduled@1",
            actor: expect.objectContaining({ kind: "system" }),
          }),
        ]),
      }),
    );
  });

  it("refuses to schedule a resume on a thread a person marked Done until it is back in play", async () => {
    const turn = usageLimitTurn();
    const fixture = serviceFixture({
      threads: [thread({ completionConfirmed: true })],
      turns: [turn],
    });
    const schedule = (expectedVersion: number) =>
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.scheduleUsageResume,
        threadId: ids.thread,
        expectedVersion,
        turnId: turn.turnId,
      });

    await expect(schedule(1)).rejects.toEqual(
      new FolderThreadServiceError({
        category: "invalid",
        message: "This task is marked Done. Reopen it before resuming it.",
      }),
    );
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();

    for (const [expectedVersion, lifecycle] of [
      [1, "archived"],
      [2, "active"],
    ] as const) {
      await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: ids.thread,
        expectedVersion,
        lifecycle,
      });
    }
    await expect(schedule(3)).resolves.toMatchObject({ kind: "thread-updated" });
    expect(fixture.projection.read(ids.thread)?.usageResume?.status).toBe("scheduled");
  });

  it("withdraws the scheduled resume when the person cancels it", async () => {
    const turn = usageLimitTurn();
    const fixture = serviceFixture({ threads: [thread()], turns: [turn] });
    fixture.projection.applyUsageResume({
      eventName: "usage-resume.scheduled@1",
      payload: {
        resume: {
          threadId: String(ids.thread),
          turnId: String(turn.turnId),
          providerInstanceId: String(ids.provider),
          usageLimit: { kind: "exhausted", resetsAt: "2026-07-19T13:00:00.000Z" },
          resetsAt: "2026-07-19T13:00:00.000Z",
          scheduledAt: now,
        },
      },
    });

    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.cancelUsageResume,
      threadId: ids.thread,
      expectedVersion: 1,
    });
    expect(result).toMatchObject({ kind: "thread-updated" });
    expect(fixture.projection.read(ids.thread)?.usageResume).toBeUndefined();
    expect(fixture.persistence.journal.append).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        events: [
          expect.objectContaining({ eventName: "usage-resume.cancelled@1" }),
          expect.objectContaining({ eventName: "thread.updated@1" }),
        ],
      }),
    );
  });

  it("refuses to schedule a resume for a waiting turn that discloses no reset", async () => {
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [usageLimitTurn({ kind: "exhausted" })],
    });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.scheduleUsageResume,
        threadId: ids.thread,
        expectedVersion: 1,
        turnId: "72000000-0000-4000-8000-0000000000b2" as never,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("hides the thread until the provider's declared reset without a provider turn", async () => {
    const lastActivityAt = decodeUtcTimestamp("2026-07-26T20:50:00.000Z");
    const turn = {
      ...usageLimitTurn({ kind: "exhausted", resetsAt: "2099-01-02T09:00:00.000Z" }),
      updatedAt: lastActivityAt,
    };
    const fixture = serviceFixture({ threads: [thread()], turns: [turn] });

    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
      threadId: ids.thread,
      expectedVersion: 1,
    });
    expect(result).toMatchObject({
      kind: "thread-updated",
      thread: {
        snooze: { until: "2099-01-02T09:00:00.000Z", at: now, origin: "usage-limit" },
      },
    });
    expect(fixture.projection.read(ids.thread)?.snooze).toMatchObject({
      until: "2099-01-02T09:00:00.000Z",
      origin: "usage-limit",
      lastActivityAt,
    });
  });

  it("keeps an armed resume when the thread hides until the reset", async () => {
    const turn = usageLimitTurn({ kind: "exhausted", resetsAt: "2099-01-02T09:00:00.000Z" });
    const fixture = serviceFixture({ threads: [thread()], turns: [turn] });
    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.scheduleUsageResume,
      threadId: ids.thread,
      expectedVersion: 1,
      turnId: turn.turnId,
    });
    const armed = fixture.projection.read(ids.thread);
    if (armed === undefined) throw new Error("Expected the thread.");

    await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
      threadId: ids.thread,
      expectedVersion: armed.version,
    });
    const view = fixture.projection.read(ids.thread);
    expect(view?.snooze?.origin).toBe("usage-limit");
    expect(view?.usageResume?.status).toBe("scheduled");
  });

  it("marks the navigation row Limited, not Needs you, while the stop is current", async () => {
    const turn = usageLimitTurn();
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [turn],
      observeRuntime: () => ({ executing: false, awaitingInput: true, waitsOnTurnAlone: true }),
    });

    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime).toEqual([
      {
        threadId: ids.thread,
        executing: false,
        limited: { resetsAt: "2026-07-19T13:00:00.000Z" },
        stoppedTurnId: "72000000-0000-4000-8000-0000000000b2",
        lastTurnAt: turn.updatedAt,
      },
    ]);
    expect((await fixture.service.bootstrap(ids.window)).runtime).toEqual(navigation.runtime);
  });

  it("lets the person settle or snooze a thread only a usage limit holds, not one that asks", async () => {
    const until = "2027-07-20T09:00:00.000Z" as never;
    const commands = [
      { kind: THREAD_COMMAND.folder.complete, threadId: ids.thread, expectedVersion: 1 },
      { kind: THREAD_COMMAND.folder.snooze, threadId: ids.thread, expectedVersion: 1, until },
    ] as const;
    for (const command of commands) {
      const held = (waitsOnTurnAlone: boolean) =>
        serviceFixture({
          threads: [thread()],
          turns: [usageLimitTurn()],
          observeRuntime: () => ({
            executing: false,
            awaitingInput: true,
            ...(waitsOnTurnAlone ? { waitsOnTurnAlone } : {}),
          }),
        });
      await expect(held(true).service.execute(ids.window, command)).resolves.toMatchObject({
        kind: "thread-updated",
      });
      await expect(held(false).service.execute(ids.window, command)).rejects.toMatchObject({
        failure: { category: "invalid", message: /waiting on you/ },
      });
    }
  });

  it("keeps Needs you on a limited thread that also waits on the person", async () => {
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [usageLimitTurn()],
      observeRuntime: () => ({ executing: false, awaitingInput: true }),
    });

    await expect(fixture.service.navigation(ids.window)).resolves.toMatchObject({
      runtime: [
        {
          awaitingInput: true,
          limited: {},
          stoppedTurnId: "72000000-0000-4000-8000-0000000000b2",
        },
      ],
    });
  });

  it("raises neither Limited nor Needs you for a stop a model change released", async () => {
    const turn = usageLimitTurn();
    const released = thread({
      providerHandoff: {
        previousProviderInstanceId: ids.provider as never,
        previousModelId: "model-a" as never,
        nextProviderInstanceId: ids.provider as never,
        nextModelId: "model-b" as never,
        changedAt: now as never,
        releasedStopId: String(turn.turnId),
      },
    });
    const fixture = serviceFixture({
      threads: [released],
      turns: [turn],
      observeRuntime: () => ({ executing: false, awaitingInput: true, waitsOnTurnAlone: true }),
    });

    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime).toEqual([
      { threadId: ids.thread, executing: false, lastTurnAt: turn.updatedAt },
    ]);
  });

  it("drops the limit from the navigation row once a later turn resumes the thread", async () => {
    const { failure: _limit, ...stopped } = usageLimitTurn();
    const resumed = decodeFolderTurnState({
      ...stopped,
      requestId: "72000000-0000-4000-8000-0000000000a2",
      turnId: "72000000-0000-4000-8000-0000000000b3",
      status: "running",
    });
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [usageLimitTurn(), resumed],
      observeRuntime: () => ({ executing: true, awaitingInput: false }),
    });

    const navigation = await fixture.service.navigation(ids.window);
    expect(navigation.runtime).toEqual([
      { threadId: ids.thread, executing: true, lastTurnAt: resumed.updatedAt },
    ]);
  });

  const stoppedTurn = (
    turnId: string,
    status: "failed" | "cancelled" | "completed" | "running",
    extra: object = {},
  ) => {
    const { failure: _limit, ...base } = usageLimitTurn();
    return decodeFolderTurnState({
      ...base,
      requestId: `72000000-0000-4000-8000-0000000000${turnId}`,
      turnId: `72000000-0000-4000-8000-0000000000${turnId}`,
      status,
      ...(status === "failed"
        ? { failure: { category: "failed", message: "The provider refused the request." } }
        : {}),
      ...extra,
    });
  };

  it("says a thread's latest turn failed, and which turn, until a retry or a later turn replaces it", async () => {
    const failed = stoppedTurn("d1", "failed");
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [failed],
      observeRuntime: () => ({ executing: false }),
    });
    expect((await fixture.service.navigation(ids.window)).runtime).toEqual([
      {
        threadId: ids.thread,
        executing: false,
        latestTurnFailed: true,
        stoppedTurnId: "72000000-0000-4000-8000-0000000000d1",
        lastTurnAt: failed.updatedAt,
      },
    ]);

    const replaced = serviceFixture({
      threads: [thread()],
      turns: [failed, stoppedTurn("d2", "running")],
      observeRuntime: () => ({ executing: true }),
    });
    expect((await replaced.service.navigation(ids.window)).runtime).toEqual([
      { threadId: ids.thread, executing: true, lastTurnAt: failed.updatedAt },
    ]);
  });

  it("only settles the latest completed folder turn for a quiet routine", () => {
    const turn = stoppedTurn("e4", "completed");
    const fixture = serviceFixture({ threads: [thread()], turns: [turn] });
    expect(fixture.service.settleQuietRoutineThread(ids.thread, "earlier", now)).toBe(false);
    expect(fixture.service.settleQuietRoutineThread(ids.thread, turn.requestId, now)).toBe(true);
    expect(fixture.projection.read(ids.thread)).toMatchObject({
      completedAt: now,
      settledBy: "quiet-automation",
    });
    expect(fixture.service.settleQuietRoutineThread(ids.thread, turn.requestId, now)).toBe(false);
    expect(fixture.persistence.journal.append).toHaveBeenCalledOnce();
  });

  it("says nothing of failure for an interrupted, cancelled, completed or copied latest turn", async () => {
    const interrupted = stoppedTurn("e1", "failed", {
      failure: { category: "interrupted", message: "The host restarted during this turn." },
    });
    const copied = stoppedTurn("e2", "failed", {
      carriedFrom: {
        threadId: "72000000-0000-4000-8000-0000000000f1",
        requestId: "72000000-0000-4000-8000-0000000000f2",
      },
    });
    for (const turn of [
      interrupted,
      copied,
      stoppedTurn("e3", "cancelled"),
      stoppedTurn("e4", "completed"),
    ]) {
      const fixture = serviceFixture({
        threads: [thread()],
        turns: [turn],
        observeRuntime: () => ({ executing: false }),
      });
      expect((await fixture.service.navigation(ids.window)).runtime).toEqual([
        { threadId: ids.thread, executing: false, lastTurnAt: turn.updatedAt },
      ]);
    }
  });

  it("refuses to hide a thread whose latest turn is not waiting on a usage limit", async () => {
    const fixture = serviceFixture({ threads: [thread()], turns: [] });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses to hide a thread when the limited turn discloses no reset", async () => {
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [usageLimitTurn({ kind: "exhausted" })],
    });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses to hide a thread whose declared reset has already passed", async () => {
    const fixture = serviceFixture({
      threads: [thread()],
      turns: [usageLimitTurn({ kind: "exhausted", resetsAt: "2020-01-01T00:00:00.000Z" })],
    });
    await expect(
      fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });
});

describe("forking a folder thread from one of its turns", () => {
  const forkId = decodeThreadId("72000000-0000-4000-8000-000000000040");
  const first = decodeFolderTurnRequestId("72000000-0000-4000-8000-000000000041");
  const second = decodeFolderTurnRequestId("72000000-0000-4000-8000-000000000042");

  /** A source thread with two turns, in a real turn projection; the second may still run. */
  function sourceTurns(options: { readonly secondRunning?: boolean } = {}) {
    const turns = new FolderTurnProjection();
    for (const [requestId, turn, prompt, response] of [
      [first, "72000000-0000-4000-8000-000000000051", "Draft the brief", "Here is a draft"],
      [second, "72000000-0000-4000-8000-000000000052", "Make it longer", "A longer draft"],
    ] as const) {
      turns.apply({
        kind: "turn-accepted",
        requestId,
        threadId: ids.thread,
        turnId: decodeFolderTurnId(turn),
        projectId: ids.project,
        authority: decodeFolderTurnAuthority({
          hostId: "local",
          projectId: ids.project,
          bindingRevisionId: ids.binding,
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId: ids.provider,
          modelId: "model-a",
        }),
        providerSessionId: "72000000-0000-4000-8000-000000000060" as never,
        resumeCursor: { driverKind: "pi", value: "source-session" },
        prompt,
        ...(requestId === first
          ? {
              sender: { kind: "thread" as const, threadId: String(second) },
              threadMentionIds: ["release-notes-thread" as never],
              attachments: [
                {
                  attachmentId: "30000000-0000-4000-8000-000000000001" as never,
                  displayName: "Original.png",
                  mediaType: "image/png" as const,
                  byteLength: 12,
                  digest: "a".repeat(64) as never,
                },
              ],
            }
          : {}),
        capabilities: FOLDER_TURN_CAPABILITIES,
        acceptedAt: now,
      });
      turns.apply({
        kind: "turn-updated",
        requestId,
        threadId: ids.thread,
        turnId: decodeFolderTurnId(turn),
        status: requestId === second && options.secondRunning === true ? "running" : "completed",
        response,
        updatedAt: now,
      });
    }
    return turns;
  }

  function forkFixture(
    options: {
      readonly marked?: boolean;
      readonly secondRunning?: boolean;
      readonly windowReachesProject?: boolean;
    } = {},
  ) {
    const turns = sourceTurns(options);
    let next = 100;
    const record = vi.fn<
      NonNullable<FolderThreadServiceDependencies["recordExternalContentIngestion"]>
    >(() => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: ["work-fork"] },
    }));
    const fixture = serviceFixture({
      threads: [thread({ access: "full-access" })],
      turnProjection: turns,
      isMarked: () => options.marked === true,
      recordExternalContentIngestion: record,
      uuid: () => `72000000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`,
      ...(options.windowReachesProject === false ? { accessibleProjects: [] } : {}),
    });
    return { ...fixture, turns, record };
  }

  const forkThrough = (throughRequestId: typeof first) => ({
    kind: THREAD_COMMAND.folder.fork,
    threadId: forkId,
    sourceThreadId: ids.thread,
    throughRequestId,
    title: "Draft brief (fork)",
  });

  it("carries the source's turns through the point into a new thread at Ask first, and leaves the source untouched", async () => {
    const fixture = forkFixture();

    const result = await fixture.service.execute(ids.window, forkThrough(first));
    expect(result).toMatchObject({
      kind: "thread-created",
      thread: {
        id: forkId,
        projectId: ids.project,
        providerInstanceId: ids.provider,
        modelId: "model-a",
        // The source runs at Full access; the fork inherits none of it.
        access: "ask-first",
        forkedFrom: { threadId: ids.thread, throughRequestId: first, carriedTurnCount: 1 },
      },
    });
    const carried = fixture.turns.listForThread(forkId);
    expect(carried.map((turn) => [turn.prompt, turn.response, turn.status])).toEqual([
      ["Draft the brief", "Here is a draft", "completed"],
    ]);
    // A carried copy names its source turn and none of the source's session.
    expect(carried[0]?.carriedFrom).toEqual({ threadId: ids.thread, requestId: first });
    expect(carried[0]?.threadMentionIds).toEqual(["release-notes-thread"]);
    // An agent's message does not read as the person's in the copy.
    expect(carried[0]?.sender).toMatchObject({ kind: "thread", threadId: String(second) });
    expect(carried[0]?.attachments?.[0]).toMatchObject({
      displayName: "Original.png",
      source: {
        mode: "work",
        threadId: String(ids.thread),
        attachmentId: "30000000-0000-4000-8000-000000000001",
        projectId: String(ids.project),
      },
    });
    expect(carried[0]?.resumeCursor).toBeUndefined();
    expect(String(carried[0]?.requestId)).not.toBe(String(first));
    expect(fixture.turns.listForThread(ids.thread).map((turn) => turn.requestId)).toEqual([
      first,
      second,
    ]);
    // The thread and its carried turns commit as one journal unit.
    expect(fixture.persistence.journal.transaction).toHaveBeenCalledOnce();
    expect(fixture.record).not.toHaveBeenCalled();
  });

  it("carries what the person sent into a carried turn while it ran, and no later turn's", async () => {
    const fixture = forkFixture();
    const steered = (turnKey: typeof first, messageId: string, body: string) =>
      fixture.turns.applySteeredMessage({
        kind: "thread-message-steered",
        mode: "work",
        threadId: ids.thread as never,
        turnKey: String(turnKey),
        messageId,
        body,
        steeredAt: now,
      });
    steered(first, "72000000-0000-4000-8000-000000000071", "Skip the appendix.");
    steered(first, "72000000-0000-4000-8000-000000000072", "Cite sources.");
    steered(second, "72000000-0000-4000-8000-000000000073", "Add a chart.");

    await fixture.service.execute(ids.window, forkThrough(first));
    const carried = fixture.turns.listForThread(forkId);
    expect(carried.map((turn) => turn.steeredMessages?.map((message) => message.body))).toEqual([
      ["Skip the appendix.", "Cite sources."],
    ]);
    // Journaled for the fork's own turn, inside the unit that creates it, so a
    // restart rebuilds what the live fork shows.
    const journaled = fixture.persistence.journal.append.mock.calls.flatMap(([request]) =>
      request.events.flatMap((event: { readonly eventName: string; readonly payload: unknown }) =>
        event.eventName === "thread.message-steered@1" ? [event.payload] : [],
      ),
    );
    expect(journaled).toEqual([
      expect.objectContaining({
        threadId: forkId,
        turnKey: String(carried[0]?.requestId),
        body: "Skip the appendix.",
        steeredAt: now,
      }),
      expect.objectContaining({ threadId: forkId, body: "Cite sources." }),
    ]);
    expect(fixture.persistence.journal.transaction).toHaveBeenCalledOnce();
  });

  it("marks a fork of a marked source before it exists", async () => {
    const fixture = forkFixture({ marked: true });

    await fixture.service.execute(ids.window, forkThrough(second));
    expect(fixture.record).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: forkId,
        provenance: { origin: "external-content", sourceLabel: "work-fork" },
        contentReference: `work-fork-${ids.thread}-${second}`,
      }),
    );
    expect(fixture.record.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.persistence.journal.append.mock.invocationCallOrder[0] ?? 0,
    );
    expect(fixture.turns.listForThread(forkId)).toHaveLength(2);
  });

  it("refuses a fork through a turn that is still running, creating nothing", async () => {
    const fixture = forkFixture({ secondRunning: true });

    await expect(fixture.service.execute(ids.window, forkThrough(second))).rejects.toMatchObject({
      failure: { category: "stale" },
    });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.projection.read(forkId)).toBeUndefined();
  });

  it("refuses a fork for a window that cannot reach the source's Project, creating nothing", async () => {
    const fixture = forkFixture({ windowReachesProject: false });

    await expect(fixture.service.execute(ids.window, forkThrough(first))).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.projection.read(forkId)).toBeUndefined();
  });

  it("refuses a fork through a turn that is no longer in the thread, creating nothing", async () => {
    const fixture = forkFixture();

    await expect(
      fixture.service.execute(ids.window, {
        ...forkThrough(first),
        throughRequestId: decodeFolderTurnRequestId("72000000-0000-4000-8000-000000000049"),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(fixture.projection.read(forkId)).toBeUndefined();
  });
});

describe("searching Work message text", () => {
  const searchTurn = (input: {
    readonly threadId: string;
    readonly index: number;
    readonly prompt: string;
    readonly response?: string;
  }) =>
    decodeFolderTurnState({
      requestId: `72000000-0000-4000-8000-0000000002${String(input.index).padStart(2, "0")}`,
      threadId: input.threadId,
      turnId: `72000000-0000-4000-8000-0000000003${String(input.index).padStart(2, "0")}`,
      projectId: ids.project,
      authority: decodeFolderTurnAuthority({
        hostId: "local",
        projectId: ids.project,
        bindingRevisionId: ids.binding,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: ids.provider,
        modelId: "model-a",
      }),
      status: "completed",
      prompt: input.prompt,
      ...(input.response === undefined ? {} : { response: input.response }),
      transcript: [],
      capabilities: {
        workspace: "project-backed",
        confinement: "project-root-confined",
        shell: "denied",
        git: "denied",
        worktree: "denied",
        pullRequest: "denied",
        code: "denied",
      },
      version: 1,
      acceptedAt: now,
      updatedAt: now,
    });
  const archivedId = "72000000-0000-4000-8000-000000000031";
  const deletingId = "72000000-0000-4000-8000-000000000032";

  it("finds a prompt or a reply in active and archived threads, never in one being deleted", async () => {
    const fixture = serviceFixture({
      threads: [
        thread(),
        thread({ id: archivedId as never, title: "Old brief", lifecycle: "archived" }),
        thread({ id: deletingId as never, title: "Going", lifecycle: "deleting" }),
      ],
      turns: [
        searchTurn({ threadId: ids.thread, index: 1, prompt: "Draft the Release notes" }),
        searchTurn({
          threadId: archivedId,
          index: 2,
          prompt: "Summarize",
          response: "The release moved to Friday.",
        }),
        searchTurn({ threadId: deletingId, index: 3, prompt: "release plan" }),
        searchTurn({ threadId: ids.thread, index: 4, prompt: "Nothing to see" }),
      ],
    });

    const result = await fixture.service.searchTranscript(ids.window, "  release ");
    expect(result.query).toBe("release");
    expect(result.truncated).toBe(false);
    expect(
      result.hits.map((hit) => [String(hit.threadId), hit.lifecycle, hit.snippet, hit.matchRanges]),
    ).toEqual([
      [String(ids.thread), "active", "Draft the Release notes", [{ start: 10, end: 17 }]],
      [String(archivedId), "archived", "The release moved to Friday.", [{ start: 4, end: 11 }]],
    ]);
    expect(String(result.hits[0]?.turnId)).toBe("72000000-0000-4000-8000-000000000301");
  });

  it("finds what the person sent into a running turn, after its prompt and before its reply", async () => {
    const fixture = serviceFixture({
      turns: [
        {
          ...searchTurn({
            threadId: ids.thread,
            index: 1,
            prompt: "Draft the brief",
            response: "Left the appendix out.",
          }),
          steeredMessages: [
            {
              messageId: "72000000-0000-4000-8000-000000000391",
              body: "Skip the appendix",
              steeredAt: now,
            },
          ],
        },
      ],
    });

    expect(
      (await fixture.service.searchTranscript(ids.window, "appendix")).hits.map(
        (hit) => hit.snippet,
      ),
    ).toEqual(["Skip the appendix"]);
  });

  it("searches no thread whose Project is not an active folder Project", async () => {
    const fixture = serviceFixture({
      project: { ...workProject(), lifecycle: "archived" } as Project,
      turns: [searchTurn({ threadId: ids.thread, index: 1, prompt: "release" })],
    });
    await expect(fixture.service.searchTranscript(ids.window, "release")).resolves.toEqual({
      query: "release",
      hits: [],
      truncated: false,
    });
  });

  it("treats LIKE wildcards as text, caps the hits, and refuses an overlong query", async () => {
    const turns = Array.from({ length: 51 }, (_, index) =>
      searchTurn({ threadId: ids.thread, index, prompt: `item ${index} at 50% done` }),
    );
    const fixture = serviceFixture({
      turns: [...turns, searchTurn({ threadId: ids.thread, index: 60, prompt: "plain words" })],
    });

    const capped = await fixture.service.searchTranscript(ids.window, "50%");
    expect(capped.hits).toHaveLength(50);
    expect(capped.truncated).toBe(true);
    expect((await fixture.service.searchTranscript(ids.window, "_")).hits).toHaveLength(0);
    await expect(fixture.service.searchTranscript(ids.window, "x".repeat(201))).rejects.toThrow(
      "Transcript search query is too long.",
    );
    await expect(fixture.service.searchTranscript(ids.window, "   ")).resolves.toEqual({
      query: "",
      hits: [],
      truncated: false,
    });
  });
});

describe("moving a folder thread to another account", () => {
  const personal = "72000000-0000-4000-8000-0000000000e1";
  const account = (id: string, displayName: string, enabled = true) =>
    decodeProviderInstance({
      id,
      displayName,
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://example.invalid/v1/",
        authentication: "bearer",
        protocol: "responses",
        manualModelIds: ["model-a"],
      },
      enabled,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  const withAccounts = (
    fixture: ReturnType<typeof serviceFixture>,
    options: { readonly personalEnabled?: boolean } = {},
  ) => {
    fixture.persistence.readProviderInstance.mockImplementation(((id: string) =>
      String(id) === personal
        ? account(personal, "Personal", options.personalEnabled ?? true)
        : String(id) === String(ids.provider)
          ? account(ids.provider, "Work")
          : undefined) as never);
    return fixture;
  };
  const limitedTurn = (turnId = "72000000-0000-4000-8000-0000000000e2") =>
    decodeFolderTurnState({
      requestId: "72000000-0000-4000-8000-0000000000e3",
      threadId: ids.thread,
      turnId,
      projectId: ids.project,
      authority: decodeFolderTurnAuthority({
        hostId: "local",
        projectId: ids.project,
        bindingRevisionId: ids.binding,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: ids.provider,
        modelId: "model-a",
      }),
      providerSessionId: "72000000-0000-4000-8000-0000000000e4",
      status: "waiting",
      prompt: "Keep going.",
      transcript: [],
      failure: {
        category: "rate-limited",
        message: "The provider's usage window is spent.",
        usageLimit: { kind: "exhausted" },
      },
      capabilities: {
        workspace: "project-backed",
        confinement: "project-root-confined",
        shell: "denied",
        git: "denied",
        worktree: "denied",
        pullRequest: "denied",
        code: "denied",
      },
      version: 1,
      acceptedAt: now,
      updatedAt: now,
    });

  it("moves on the person's request, keeping the model, and records the provider handoff", async () => {
    const fixture = withAccounts(serviceFixture({ threads: [thread()] }));

    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.moveAccount,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: personal,
    });

    expect(result).toMatchObject({
      kind: "thread-updated",
      thread: {
        providerInstanceId: personal,
        modelId: "model-a",
        providerHandoff: {
          previousProviderInstanceId: ids.provider,
          nextProviderInstanceId: personal,
        },
      },
    });
  });

  it("releases a turn parked on the old account's usage limit when the person moves the thread", async () => {
    const fixture = withAccounts(serviceFixture({ threads: [thread()], turns: [limitedTurn()] }));

    const result = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.moveAccount,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: personal,
    });

    expect(result).toMatchObject({
      thread: { providerHandoff: { releasedStopId: "72000000-0000-4000-8000-0000000000e2" } },
    });
  });

  it("refuses a move from an agent, from a routine, and while a turn runs", async () => {
    const agent = {
      kind: "agent" as const,
      actorId: "72000000-0000-4000-8000-0000000000e5" as never,
      providerInstanceId: ids.provider as never,
      threadId: String(ids.thread),
    };
    const move = {
      kind: THREAD_COMMAND.folder.moveAccount,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: personal,
    } as const;
    const fixture = withAccounts(serviceFixture({ threads: [thread()] }));
    await expect(
      fixture.service.execute(ids.window, move, { actor: agent as never }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    await expect(fixture.service.execute(ROUTINE_HOST_SCOPE_ID, move)).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    const running = withAccounts(
      serviceFixture({
        threads: [thread()],
        observeRuntime: async () => ({ executing: true }) as never,
      }),
    );
    await expect(running.service.execute(ids.window, move)).rejects.toMatchObject({
      failure: { message: "Wait for the running answer to finish before moving this thread." },
    });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
    expect(running.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("hands off once to the account the person named when the account hits its usage limit", async () => {
    const fixture = withAccounts(
      serviceFixture({
        threads: [thread({ usageLimitHandoff: { providerInstanceId: personal as never } })],
        turns: [limitedTurn()],
      }),
    );

    await fixture.service.handOffAfterUsageLimit(ids.thread);
    await fixture.service.handOffAfterUsageLimit(ids.thread);

    const moved = fixture.projection.read(ids.thread);
    expect(moved).toMatchObject({
      providerInstanceId: personal,
      modelId: "model-a",
      providerHandoff: {
        previousProviderInstanceId: ids.provider,
        nextProviderInstanceId: personal,
        // The parked turn no longer holds the thread; its limit stays in history.
        releasedStopId: "72000000-0000-4000-8000-0000000000e2",
      },
      usageLimitHandoff: {
        providerInstanceId: personal,
        last: {
          kind: "handed-off",
          stopId: "72000000-0000-4000-8000-0000000000e2",
          fromProviderInstanceId: ids.provider,
          toProviderInstanceId: personal,
        },
      },
    });
    // One provider change and one record of it; the second call found the stop already handled.
    expect(fixture.persistence.journal.append).toHaveBeenCalledTimes(2);
    expect(fixture.persistence.journal.append).toHaveBeenLastCalledWith(
      expect.objectContaining({
        events: [expect.objectContaining({ actor: expect.objectContaining({ kind: "system" }) })],
      }),
    );
  });

  it("tells the host to continue only when the person turned on and continue there, and records the outcome once", async () => {
    const stopId = "72000000-0000-4000-8000-0000000000e2";
    const plain = withAccounts(
      serviceFixture({
        threads: [thread({ usageLimitHandoff: { providerInstanceId: personal as never } })],
        turns: [limitedTurn()],
      }),
    );
    await expect(plain.service.handOffAfterUsageLimit(ids.thread)).resolves.toBeUndefined();
    expect(plain.projection.read(ids.thread)?.usageLimitHandoff?.last).not.toHaveProperty(
      "continuation",
    );

    const fixture = withAccounts(
      serviceFixture({
        threads: [
          thread({
            usageLimitHandoff: { providerInstanceId: personal as never, continuesTurn: true },
          }),
        ],
        turns: [limitedTurn()],
      }),
    );
    await expect(fixture.service.handOffAfterUsageLimit(ids.thread)).resolves.toEqual({
      stopId,
      toProviderInstanceId: personal,
    });
    const continuation = { kind: "continued", at: now } as const;
    fixture.service.recordUsageLimitContinuation(ids.thread, stopId, continuation);
    expect(fixture.projection.read(ids.thread)?.usageLimitHandoff?.last).toMatchObject({
      kind: "handed-off",
      continuation,
    });
    // A continuation for some other stop leaves the thread as it is.
    const appends = fixture.persistence.journal.append.mock.calls.length;
    fixture.service.recordUsageLimitContinuation(ids.thread, "another-stop", continuation);
    expect(fixture.persistence.journal.append).toHaveBeenCalledTimes(appends);
  });

  it("lets only the person turn continue-there on, keeps it for the same account and clears it when turned off", async () => {
    const fixture = withAccounts(serviceFixture({ threads: [thread()] }));
    const set = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: personal,
      continuesTurn: true,
    });
    expect(set).toMatchObject({
      thread: { usageLimitHandoff: { providerInstanceId: personal, continuesTurn: true } },
    });
    const kept = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
      threadId: ids.thread,
      expectedVersion: 2,
      providerInstanceId: personal,
    });
    expect(kept).toMatchObject({ thread: { usageLimitHandoff: { continuesTurn: true } } });
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
        threadId: ids.thread,
        expectedVersion: 3,
        providerInstanceId: personal,
        continuesTurn: false,
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    const off = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
      threadId: ids.thread,
      expectedVersion: 3,
      providerInstanceId: personal,
      continuesTurn: false,
    });
    expect(fixture.projection.read(ids.thread)?.usageLimitHandoff).not.toHaveProperty(
      "continuesTurn",
    );
    expect(off).toMatchObject({ kind: "thread-updated" });
  });

  it("leaves a stop to the account handoff instead of arming the person's defaults on it", async () => {
    const parked = limitedTurn();
    const resetsAt = "2099-07-19T13:00:00.000Z";
    const stopped = decodeFolderTurnState({
      ...parked,
      failure: { ...parked.failure, usageLimit: { kind: "exhausted", resetsAt } },
    });
    const fixture = withAccounts(
      serviceFixture({
        threads: [thread({ usageLimitHandoff: { providerInstanceId: personal as never } })],
        turns: [stopped],
      }),
    );
    const defaults = new UsageLimitDefaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: true }),
      providerInstanceOf: () => String(ids.provider),
      refusesHostContinuations: () => false,
      leftToAccountHandoff: (stop) => {
        const current = fixture.projection.read(stop.threadId as never);
        const target = current?.usageLimitHandoff?.providerInstanceId;
        const account = fixture.persistence.readProviderInstance as (
          id: string,
        ) => ReturnType<typeof fixture.persistence.readProviderInstance>;
        return (
          current !== undefined &&
          stopLeftToUsageLimitHandoff({
            thread: current,
            stopId: stop.turnId,
            modelPoolOn: false,
            from: account(current.providerInstanceId),
            to: target === undefined ? undefined : account(target),
          })
        );
      },
      clock: () => new Date(now),
      ...usageLimitDefaultCommands({
        hostScope: ROUTINE_HOST_SCOPE_ID,
        readVersion: (_aggregateType, threadId) =>
          fixture.projection.read(threadId as never)?.version ?? 0,
        chat: { execute: async () => undefined },
        work: {
          execute: (windowId, input, context) => fixture.service.execute(windowId, input, context),
        },
        code: { execute: async () => undefined },
      }),
    });
    const stop = {
      mode: "work" as const,
      threadId: String(ids.thread),
      turnId: String(stopped.turnId),
      usageLimit: { kind: "exhausted" as const, resetsAt: resetsAt as never },
    };

    // The default arms while the handoff's provider change is still on its way.
    const handingOff = fixture.service.handOffAfterUsageLimit(ids.thread);
    const armed = await defaults.arm(stop);
    await handingOff;

    expect(fixture.projection.read(ids.thread)).toMatchObject({
      providerInstanceId: personal,
      usageLimitHandoff: { last: { kind: "handed-off", stopId: String(stopped.turnId) } },
    });
    expect(armed).toEqual({ resumed: false, snoozed: false });
    expect(fixture.projection.read(ids.thread)?.snooze).toBeUndefined();
    // After the move the stop is released, so a late default still arms nothing.
    expect(await defaults.arm(stop)).toEqual({
      resumed: false,
      snoozed: false,
    });
  });

  it("does not move a thread on a usage limit without the person's opt-in", async () => {
    const fixture = withAccounts(serviceFixture({ threads: [thread()], turns: [limitedTurn()] }));

    await fixture.service.handOffAfterUsageLimit(ids.thread);

    expect(fixture.projection.read(ids.thread)?.providerInstanceId).toBe(ids.provider);
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("stops and says why when the named account is turned off", async () => {
    const fixture = withAccounts(
      serviceFixture({
        threads: [thread({ usageLimitHandoff: { providerInstanceId: personal as never } })],
        turns: [limitedTurn()],
      }),
      { personalEnabled: false },
    );

    await fixture.service.handOffAfterUsageLimit(ids.thread);

    expect(fixture.projection.read(ids.thread)).toMatchObject({
      providerInstanceId: ids.provider,
      usageLimitHandoff: {
        last: {
          kind: "stopped",
          toProviderInstanceId: personal,
          detail: "Personal is turned off.",
        },
      },
    });
  });

  it("lets the person set and clear the opt-in, and refuses it from a routine", async () => {
    const fixture = withAccounts(serviceFixture({ threads: [thread()] }));
    const set = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: personal,
    });
    expect(set).toMatchObject({ thread: { usageLimitHandoff: { providerInstanceId: personal } } });
    await expect(
      fixture.service.execute(ROUTINE_HOST_SCOPE_ID, {
        kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
        threadId: ids.thread,
        expectedVersion: 2,
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    const cleared = await fixture.service.execute(ids.window, {
      kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
      threadId: ids.thread,
      expectedVersion: 2,
    });
    expect(cleared).toMatchObject({ kind: "thread-updated" });
    expect(fixture.projection.read(ids.thread)?.usageLimitHandoff).toBeUndefined();
  });
});

describe("the model a folder thread's agents run on", () => {
  const person = { fromPerson: true as const };
  const pickedModel = {
    kind: "model" as const,
    providerInstanceId: ids.provider,
    modelId: "model-b",
    reasoning: "high",
  };
  const change = (helperModel: unknown, expectedVersion = 1) => ({
    kind: THREAD_COMMAND.folder.setHelperModel,
    threadId: ids.thread,
    expectedVersion,
    ...(helperModel === undefined ? {} : { helperModel }),
  });
  const create = (helperModel?: unknown) => ({
    kind: THREAD_COMMAND.folder.create,
    threadId: decodeThreadId("72000000-0000-4000-8000-0000000000b1"),
    projectId: ids.project,
    title: "Draft brief",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    hostId: "local" as const,
    bindingRevisionId: ids.binding,
    ...(helperModel === undefined ? {} : { helperModel }),
  });
  const NOT_A_PERSON =
    "Only you, from a window or a device you paired, can choose the model a thread's agents run on.";

  it("saves each choice under the thread's version as one journaled change, and clears it for Use Settings", async () => {
    const fixture = serviceFixture({ threads: [thread()], helperModelRolesSetUp: () => true });
    let version = 1;
    for (const choice of [{ kind: "thread-model" }, { kind: "model-roles" }, pickedModel]) {
      await expect(
        fixture.service.execute(ids.window, change(choice, version), person),
      ).resolves.toMatchObject({
        kind: "thread-updated",
        thread: { helperModel: choice, version: version + 1 },
      });
      expect(fixture.persistence.journal.append).toHaveBeenLastCalledWith(
        expect.objectContaining({
          expectedVersion: version,
          events: [
            expect.objectContaining({
              eventName: "thread.updated@1",
              actor: expect.objectContaining({ kind: "local-user" }),
            }),
          ],
        }),
      );
      version += 1;
      expect(fixture.projection.read(ids.thread)?.helperModel).toEqual(choice);
    }
    // The same choice again changes nothing and journals nothing.
    await fixture.service.execute(ids.window, change(pickedModel, version), person);
    expect(fixture.persistence.journal.append).toHaveBeenCalledTimes(3);

    await expect(
      fixture.service.execute(ids.window, change(undefined, version), person),
    ).resolves.toMatchObject({ kind: "thread-updated", thread: { version: version + 1 } });
    expect(fixture.projection.read(ids.thread)).not.toHaveProperty("helperModel");
  });

  it("refuses a change made against a stale version", async () => {
    const fixture = serviceFixture({ threads: [thread({ version: 4 as never })] });
    await expect(
      fixture.service.execute(ids.window, change({ kind: "thread-model" }, 3), person),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses everyone but the person: a host caller, an agent's tool and a routine, at a change and at a start", async () => {
    const fixture = serviceFixture({ threads: [thread()] });
    for (const [scope, context] of [
      [ids.window, undefined],
      [ids.window, {}],
      [ROUTINE_HOST_SCOPE_ID, person],
    ] as const) {
      await expect(
        fixture.service.execute(scope, change({ kind: "thread-model" }), context),
      ).rejects.toMatchObject({ failure: { category: "unauthorized", message: NOT_A_PERSON } });
      // Clearing is a change too.
      await expect(
        fixture.service.execute(scope, change(undefined), context),
      ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
      await expect(
        fixture.service.execute(scope, create({ kind: "thread-model" }), context),
      ).rejects.toMatchObject({ failure: { category: "unauthorized", message: NOT_A_PERSON } });
    }
    expect(fixture.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses a coordinator and a worker the field, whoever asks", async () => {
    const coordinator = serviceFixture({
      threads: [thread()],
      coordinatorThreadIds: () => [ids.thread],
    });
    for (const choice of [{ kind: "thread-model" }, pickedModel, undefined])
      await expect(
        coordinator.service.execute(ids.window, change(choice), person),
      ).rejects.toMatchObject({
        failure: {
          category: "invalid",
          message: "A coordinator's agents follow model roles, so it keeps no choice of its own.",
        },
      });
    expect(coordinator.persistence.journal.append).not.toHaveBeenCalled();

    const worker = serviceFixture({
      threads: [
        thread({
          coordinatorThreadId: decodeThreadId("72000000-0000-4000-8000-0000000000c1"),
        }),
      ],
    });
    await expect(
      worker.service.execute(ids.window, change({ kind: "thread-model" }), person),
    ).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: "A worker's agents follow model roles, so it keeps no choice of its own.",
      },
    });
    // A worker a coordinator starts carries none either.
    const starting = serviceFixture({ threads: [] });
    await expect(
      starting.service.execute(ids.window, create({ kind: "thread-model" }), {
        ...person,
        coordinatorThreadId: decodeThreadId("72000000-0000-4000-8000-0000000000c1"),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(starting.persistence.journal.append).not.toHaveBeenCalled();
  });

  it("refuses model roles before any role is set up", async () => {
    const fixture = serviceFixture({ threads: [thread()], helperModelRolesSetUp: () => false });
    await expect(
      fixture.service.execute(ids.window, change({ kind: "model-roles" }), person),
    ).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: "Set up model roles in Settings before a thread's agents use them.",
      },
    });
  });

  it("carries the person's choice on the creation command, and a thread started without one keeps none", async () => {
    const chosen = serviceFixture({ threads: [] });
    await expect(
      chosen.service.execute(ids.window, create(pickedModel), person),
    ).resolves.toMatchObject({ kind: "thread-created", thread: { helperModel: pickedModel } });

    // A host caller that names no choice starts a thread as before.
    const plain = serviceFixture({ threads: [] });
    const created = await plain.service.execute(ROUTINE_HOST_SCOPE_ID, create());
    expect(created).toMatchObject({ kind: "thread-created" });
    expect((created as { thread: object }).thread).not.toHaveProperty("helperModel");
  });
});

describe(THREAD_COMMAND.folder.openProjectConversation, () => {
  it("binds one lasting conversation per folder Project, reuses it, and refuses lifecycle changes", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-work-project-conv-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      let sequence = 300;
      const fixture = serviceFixture({
        threads: [],
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      });
      fixture.persistence.journal.append.mockImplementation((input) => {
        journal.append(input);
      });
      // The real journal's method reads its own state, so a detached call must fail here too.
      fixture.persistence.journal.transaction.mockImplementation(function (this: unknown, body) {
        if (this !== fixture.persistence.journal) throw new TypeError("Detached journal call.");
        return journal.transaction(body);
      });
      Object.assign(fixture.persistence.journal, {
        replayAggregate: (query: Parameters<Journal["replayAggregate"]>[0]) =>
          journal.replayAggregate(query),
      });

      const first = await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.openProjectConversation,
        projectId: ids.project,
        model: { providerInstanceId: ids.provider, modelId: "model-a" as never },
      });
      if (!("kind" in first) || first.kind !== "work-project-conversation-opened") {
        throw new Error("expected work-project-conversation-opened");
      }
      expect(first.thread.projectId).toBe(ids.project);
      expect(first.thread.autoSettle).toBe("never");

      // Host automatic inactivity settlement and archival never settle or archive it.
      await expect(
        fixture.service.settleInactiveThread(first.thread.id, {
          afterDays: 1,
          now: "2027-06-01T00:00:00.000Z",
          readLastActivityAt: () => now,
        }),
      ).resolves.toEqual({ status: "skipped", reason: "not-due" });
      expect(
        fixture.service.archiveCompletedThread(first.thread.id, {
          afterDays: 1,
          now: "2027-06-01T00:00:00.000Z",
        }),
      ).toEqual({ status: "skipped", reason: "not-due" });

      const second = await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.openProjectConversation,
        projectId: ids.project,
      });
      expect(second).toMatchObject({
        kind: "work-project-conversation-opened",
        thread: { id: first.thread.id },
      });

      const boot = await fixture.service.bootstrap(ids.window);
      expect(boot.projectConversationIds).toContain(first.thread.id);
      const nav = await fixture.service.navigation(ids.window);
      expect(nav.projectConversationIds).toContain(first.thread.id);

      await expect(
        fixture.service.execute(ids.window, {
          kind: THREAD_COMMAND.folder.changeLifecycle,
          threadId: first.thread.id,
          expectedVersion: first.thread.version,
          lifecycle: "archived",
        }),
      ).rejects.toMatchObject({
        failure: {
          category: "invalid",
          message: "This conversation belongs to the Project and follows its lifecycle.",
        },
      });
      await expect(
        fixture.service.execute(ids.window, {
          kind: THREAD_COMMAND.folder.complete,
          threadId: first.thread.id,
          expectedVersion: first.thread.version,
        }),
      ).rejects.toMatchObject({
        failure: {
          category: "invalid",
          message: "This conversation belongs to the Project and follows its lifecycle.",
        },
      });
      await expect(
        fixture.service.execute(ids.window, {
          kind: THREAD_COMMAND.folder.rename,
          threadId: first.thread.id,
          expectedVersion: first.thread.version,
          title: "Renamed",
        }),
      ).rejects.toMatchObject({
        failure: {
          category: "invalid",
          message: "This conversation belongs to the Project and follows its lifecycle.",
        },
      });
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("pins and unpins a permanent Work Project conversation across journal replay while still refusing lifecycle mutations", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-work-project-conv-pin-"));
    const connection = openSqlite(join(directory, "events.sqlite3"));
    try {
      applyMigrations(connection, MIGRATIONS, () => now);
      const registries = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection,
        registry: registries.events,
        projections: registries.projections,
        clock: () => now,
      });
      let sequence = 400;
      const fixture = serviceFixture({
        threads: [],
        uuid: () => `72000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`,
      });
      fixture.persistence.journal.append.mockImplementation((input) => {
        journal.append(input);
      });
      fixture.persistence.journal.transaction.mockImplementation(function (this: unknown, body) {
        if (this !== fixture.persistence.journal) throw new TypeError("Detached journal call.");
        return journal.transaction(body);
      });
      Object.assign(fixture.persistence.journal, {
        replayAggregate: (query: Parameters<Journal["replayAggregate"]>[0]) =>
          journal.replayAggregate(query),
      });

      const opened = await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.openProjectConversation,
        projectId: ids.project,
        model: { providerInstanceId: ids.provider, modelId: "model-a" as never },
      });
      if (!("kind" in opened) || opened.kind !== "work-project-conversation-opened") {
        throw new Error("expected work-project-conversation-opened");
      }
      const conversationId = opened.thread.id;

      // Pin succeeds and persists through full journal replay into a fresh projection.
      const pinned = await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.pin,
        threadId: conversationId,
        expectedVersion: opened.thread.version,
        pinned: true,
      });
      expect(pinned).toMatchObject({
        kind: "thread-updated",
        thread: { id: conversationId, pinned: true, version: 2 },
      });

      const replayIntoFreshProjection = () => {
        const recovered = new FolderThreadProjection();
        const replay = ({ afterSequence, limit }: { afterSequence: number; limit: number }) =>
          journal.replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence, limit }));
        hydrateFolderThreadProjectionFromJournal({ replay, projection: recovered });
        hydrateFolderProjectConversationsFromJournal({ replay, projection: recovered });
        return recovered;
      };

      const afterPinReplay = replayIntoFreshProjection();
      expect(afterPinReplay.projectConversationId(ids.project)).toBe(conversationId);
      expect(afterPinReplay.read(conversationId)).toMatchObject({
        id: conversationId,
        pinned: true,
        version: 2,
      });

      // Unpin succeeds and clears the pin across journal replay.
      const unpinned = await fixture.service.execute(ids.window, {
        kind: THREAD_COMMAND.folder.pin,
        threadId: conversationId,
        expectedVersion: 2,
        pinned: false,
      });
      expect(unpinned).toMatchObject({
        kind: "thread-updated",
        thread: { id: conversationId, version: 3 },
      });
      if (!("thread" in unpinned)) throw new Error("expected thread-updated");
      expect("pinned" in unpinned.thread).toBe(false);

      const afterUnpinReplay = replayIntoFreshProjection();
      expect(afterUnpinReplay.projectConversationId(ids.project)).toBe(conversationId);
      const replayedThread = afterUnpinReplay.read(conversationId);
      expect(replayedThread?.version).toBe(3);
      expect(replayedThread !== undefined && "pinned" in replayedThread).toBe(false);

      // Archive, settle, confirmCompletion, snooze, rename and move stay refused.
      for (const command of [
        { kind: THREAD_COMMAND.folder.changeLifecycle, lifecycle: "archived" },
        { kind: THREAD_COMMAND.folder.complete },
        { kind: THREAD_COMMAND.folder.confirmCompletion, deliveryTarget: opened.thread.title },
        { kind: THREAD_COMMAND.folder.snooze, until: "2027-01-01T00:00:00.000Z" },
        { kind: THREAD_COMMAND.folder.rename, title: "Renamed" },
        { kind: THREAD_COMMAND.folder.move, projectId: ids.project },
      ]) {
        await expect(
          fixture.service.execute(ids.window, {
            ...command,
            threadId: conversationId,
            expectedVersion: 3,
          } as never),
        ).rejects.toMatchObject({
          failure: {
            category: "invalid",
            message: "This conversation belongs to the Project and follows its lifecycle.",
          },
        });
      }
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
