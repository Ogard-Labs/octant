import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeThreadWithCheckout, type ThreadWithCheckout, type Project } from "@octant/contracts";
import { createCheckoutThreadRestartContinuationAttempts } from "../checkout/checkoutThreadRestartContinuation";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import { CoordinatorService, type CoordinatorServicePorts } from "./coordinatorService";
import type { CoordinatorTurn } from "./workerOutcome";
import {
  createCoordinatorWakeJournal,
  registerCoordinatorWakeEvents,
} from "./coordinatorWakeJournal";
import {
  continueCoordinatorWakesAfterRestart,
  type CoordinatorWakeRestartContinuationPorts,
} from "./coordinatorWakeRestartContinuation";

const now = "2026-11-13T12:00:00.000Z";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const COORDINATOR = "20000000-0000-4000-8000-000000000001";
const SENDER = "20000000-0000-4000-8000-000000000003";
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function checkoutThread(id: string, overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: PROJECT,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Coordinator",
    lifecycle: "active",
    providerInstanceId: "60000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "auto-accept-edits",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/coordinate",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

function openStoreFile(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-coordinator-wakes-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

/** One host's lifetime over a store file that outlives it. */
function startHost(
  connection: SqliteConnection,
  startHostTurn: CoordinatorServicePorts["startHostTurn"],
  states: Map<string, "working" | "idle"> = new Map(),
) {
  const journal = new Journal({
    connection,
    registry: registerCoordinatorWakeEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const wakes = createCoordinatorWakeJournal({ journal, connection, clock: () => now });
  const threads = new Map([[COORDINATOR, checkoutThread(COORDINATOR, { messageWake: true })]]);
  const turns = new Map<string, CoordinatorTurn>();
  const service = new CoordinatorService({
    readThread: (id) => threads.get(id),
    readThreads: () => [...threads.values()],
    readProject: () => ({ type: "code", lifecycle: "active" }) as unknown as Project,
    readSettings: () => undefined,
    isDesignatedPlanner: () => false,
    isMarked: () => false,
    threadActivity: (id) => ({ state: states.get(id) ?? "idle", latestTurn: turns.get(id) }),
    providerKnown: () => true,
    executeCode: async () => {
      throw new Error("unexpected command");
    },
    startHostTurn,
    propose: () => ({ status: "refused", message: "unused" }),
    counts: createCoordinatorCountStore(connection),
    wakes,
    uuid: randomUUID,
    now: () => Date.parse(now),
  });
  return { service, wakes, threads, turns };
}

/** A message from another thread, as the journal would commit it. */
function messageTo(service: CoordinatorService): void {
  service.onCommittedEvents([
    {
      eventName: "agent.message-sent@1",
      payload: {
        kind: "message-sent",
        messageId: randomUUID(),
        correlationId: randomUUID(),
        senderThreadId: SENDER,
        recipientThreadId: COORDINATOR,
        bodyReference: { contentReference: "agent-message-body-1", byteLength: 7 },
        occurredAt: now,
      },
    } as never,
  ]);
}

/** A turn start that never answers: the host stops while it is starting. */
const neverStarts: CoordinatorServicePorts["startHostTurn"] = () => new Promise(() => undefined);

function ports(
  host: ReturnType<typeof startHost>,
  connection: SqliteConnection,
  overrides: Partial<CoordinatorWakeRestartContinuationPorts> = {},
): CoordinatorWakeRestartContinuationPorts {
  return {
    quitByPerson: false,
    open: host.wakes.open(),
    enabled: () => true,
    modeEnabled: () => true,
    optedOut: () => false,
    heldByCode: new Set(),
    attempts: createCheckoutThreadRestartContinuationAttempts(connection),
    coordinator: host.service,
    ...overrides,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("coordinator wakes after a restart", () => {
  it("replays an older notice without guessing its outcome and rejects free-form reasons", () => {
    const connection = openStoreFile();
    const first = startHost(connection, neverStarts);
    const notice = { workerThreadId: SENDER, state: "done" as const, at: now };
    const wake = {
      wakeId: randomUUID(),
      cause: "notice" as const,
      senderThreadId: SENDER,
      hop: 0,
      notice,
    };
    first.wakes.decided(COORDINATOR, wake);
    const next = startHost(connection, neverStarts);
    expect(next.wakes.open()).toEqual([{ ...wake, threadId: COORDINATOR }]);
    const invalid = { ...notice, doneReason: "private error" };
    expect(() => next.wakes.decided(COORDINATOR, { ...wake, notice: invalid as never })).toThrow();
  });

  it.each([
    { coordinatorThreadId: COORDINATOR, projectId: "40000000-0000-4000-8000-000000000002" },
    { coordinatorThreadId: "20000000-0000-4000-8000-000000000002" },
  ])("drops a pending wake after a worker changes Project or coordinator (%o)", async (worker) => {
    const connection = openStoreFile();
    const first = startHost(connection, neverStarts);
    first.wakes.decided(COORDINATOR, {
      wakeId: randomUUID(),
      cause: "notice",
      senderThreadId: SENDER,
      hop: 0,
      notice: { workerThreadId: SENDER, state: "idle", at: now, latestTurnFailed: true },
    });
    const starts: string[] = [];
    const next = startHost(connection, async (id) => {
      starts.push(String(id));
      return { status: "started", operationId: "recovered" };
    });
    next.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, messageWake: true }),
    );
    next.threads.set(SENDER, checkoutThread(SENDER, worker));
    await continueCoordinatorWakesAfterRestart(ports(next, connection));
    expect(starts).toEqual([]);
    expect(next.service.contextFor(COORDINATOR)).not.toContain(SENDER);
    expect(next.wakes.open()).toEqual([]);
  });

  it("restores only the triggering notice's closed facts even if the worker has since reopened", async () => {
    const connection = openStoreFile();
    const first = startHost(connection, neverStarts);
    const coordinator = checkoutThread(COORDINATOR, { coordinator: true, messageWake: true });
    const worker = checkoutThread(SENDER, { coordinatorThreadId: COORDINATOR });
    first.threads.set(COORDINATOR, coordinator);
    first.threads.set(SENDER, worker);
    first.turns.set(SENDER, { id: "turn-1", failed: true });
    await first.service.sweep();
    first.threads.set(
      SENDER,
      checkoutThread(SENDER, {
        coordinatorThreadId: COORDINATOR,
        completedAt: now,
        settledBy: "pull-request-closed",
      }),
    );
    void first.service.sweep();
    await flush();
    expect(first.service.contextFor(COORDINATOR)).toContain(
      "settled (last turn failed, reason: pull-request-closed)",
    );

    const next = startHost(connection, async () => ({
      status: "started",
      operationId: "recovered",
    }));
    next.threads.set(COORDINATOR, coordinator);
    next.threads.set(SENDER, worker);
    expect(next.wakes.open().map((wake) => wake.notice)).toEqual([
      {
        workerThreadId: SENDER,
        state: "done",
        at: now,
        latestTurnFailed: true,
        doneReason: "pull-request-closed",
      },
    ]);
    await continueCoordinatorWakesAfterRestart(ports(next, connection));
    const context = next.service.contextFor(COORDINATOR);
    expect(context).toContain(`${SENDER}@${PROJECT}: idle (updated`);
    expect(context).toContain("became settled (last turn failed, reason: pull-request-closed)");
    expect(next.service.contextFor(COORDINATOR)).not.toContain("failed");
    expect(next.wakes.open()).toEqual([]);
  });

  it("records a wake when it is decided and again when its turn starts", async () => {
    const connection = openStoreFile();
    const host = startHost(connection, async () => ({ status: "started", operationId: "turn-1" }));
    messageTo(host.service);
    await flush();
    expect(host.wakes.open()).toEqual([]);
  });

  it("starts a wake the previous host never started, until its own starts are cut off twice", async () => {
    const connection = openStoreFile();
    const first = startHost(connection, neverStarts);
    messageTo(first.service);
    await flush();
    expect(first.wakes.open()).toMatchObject([{ threadId: COORDINATOR, cause: "message" }]);

    // Two restarts whose own start of the wake takes the host down.
    for (const _ of [1, 2]) {
      const host = startHost(connection, neverStarts);
      void continueCoordinatorWakesAfterRestart(ports(host, connection));
      await flush();
      expect(host.wakes.open()).toHaveLength(1);
    }

    const started: string[] = [];
    const third = startHost(connection, async (_threadId, prompt) => {
      started.push(prompt);
      return { status: "started", operationId: "turn-2" };
    });
    const recovered = await continueCoordinatorWakesAfterRestart(ports(third, connection));
    expect(started).toEqual([]);
    expect(recovered.held).toMatchObject([
      { mode: "code", threadId: COORDINATOR, reason: "crash-loop" },
    ]);
    // Held is journaled, so no later start runs it by itself.
    expect(third.wakes.open()).toEqual([]);
  });

  it("starts the open wake once on the next start and closes it", async () => {
    const connection = openStoreFile();
    messageTo(startHost(connection, neverStarts).service);
    await flush();
    const started: string[] = [];
    const host = startHost(connection, async (_threadId, prompt) => {
      started.push(prompt);
      return { status: "started", operationId: "turn-2" };
    });
    const recovered = await continueCoordinatorWakesAfterRestart(ports(host, connection));
    expect(recovered.continued).toEqual([{ mode: "code", threadId: COORDINATOR }]);
    expect(started).toHaveLength(1);
    expect(started[0]).toContain(SENDER);
    expect(host.wakes.open()).toEqual([]);
  });

  it("drops an open wake rather than start it beside a turn already on the thread", async () => {
    const connection = openStoreFile();
    messageTo(startHost(connection, neverStarts).service);
    await flush();
    const started: string[] = [];
    const host = startHost(
      connection,
      async (_threadId, prompt) => {
        started.push(prompt);
        return { status: "started", operationId: "turn-2" };
      },
      new Map([[COORDINATOR, "working"]]),
    );
    const recovered = await continueCoordinatorWakesAfterRestart(ports(host, connection));
    expect(started).toEqual([]);
    expect(recovered).toEqual({ continued: [], held: [] });
    expect(host.wakes.open()).toEqual([]);
  });

  it("holds an open wake after a deliberate quit, with the setting or Code off, or behind a held thread", async () => {
    for (const [overrides, held] of [
      [{ quitByPerson: true }, [{ reason: "quit" }]],
      [{ enabled: () => false }, [{ reason: "turned-off" }]],
      [{ optedOut: () => true }, [{ reason: "opted-out" }]],
      [
        { modeEnabled: () => false },
        [{ reason: "refused", detail: expect.stringContaining("General threads are turned off") }],
      ],
      [{ heldByCode: new Set([COORDINATOR]) }, []],
    ] as const) {
      const connection = openStoreFile();
      messageTo(startHost(connection, neverStarts).service);
      await flush();
      const host = startHost(connection, async () => {
        throw new Error("a held wake must not start");
      });
      const recovered = await continueCoordinatorWakesAfterRestart(
        ports(host, connection, overrides),
      );
      expect(recovered.continued).toEqual([]);
      expect(recovered.held).toMatchObject(held);
      expect(host.wakes.open()).toEqual([]);
    }
  });

  it("journals done-when satisfaction across restarts and clears it on reset", () => {
    const connection = openStoreFile();
    const first = startHost(connection, neverStarts);
    expect(first.wakes.satisfiedDoneWhen?.().size).toBe(0);
    first.wakes.markDoneWhenSatisfied?.(COORDINATOR, "pull-request-merged:ogard-labs/octant#42");

    const second = startHost(connection, neverStarts);
    expect(second.wakes.satisfiedDoneWhen?.().get(COORDINATOR)).toBe(
      "pull-request-merged:ogard-labs/octant#42",
    );

    second.wakes.resetDoneWhen?.(COORDINATOR);
    const third = startHost(connection, neverStarts);
    expect(third.wakes.satisfiedDoneWhen?.().has(COORDINATOR)).toBe(false);
  });
});
