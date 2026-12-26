import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_MESSAGE_EVENT_NAMES,
  decodeCodeThread,
  type CodeThread,
  type CoordinatorEscalationKind,
  type EventEnvelope,
  type Project,
} from "@octant/contracts";
import { MAX_OPEN_WORKER_ESCALATIONS } from "@octant/domain";
import { CODE_OPERATION_EVENT_RECORDED } from "../code/codeOperationEventStore";
import { THREAD_MESSAGE_STEERED } from "../messageQueue/threadMessageSteeredRecord";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import {
  COORDINATOR_ESCALATION_AGGREGATE_TYPE,
  COORDINATOR_ESCALATION_EVENT_NAMES,
  createCoordinatorEscalationJournal,
  escalationWait,
  registerCoordinatorEscalationEvents,
} from "./coordinatorEscalationJournal";
import { CoordinatorService } from "./coordinatorService";
import type { CoordinatorTurn } from "./workerOutcome";

const now = "2026-12-26T12:00:00.000Z";
const later = "2026-12-26T12:05:00.000Z";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const COORDINATOR = "20000000-0000-4000-8000-000000000001";
const WORKER = "20000000-0000-4000-8000-000000000002";
const OTHER_WORKER = "20000000-0000-4000-8000-000000000003";
const STRANGER = "20000000-0000-4000-8000-000000000004";
const SUMMARY = "Which address format should the export use?";
const OPTIONS = ["Street first", "Postcode first"];

const directories: string[] = [];
const connections: SqliteConnection[] = [];

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function codeThread(id: string, overrides: Record<string, unknown> = {}): CodeThread {
  return decodeCodeThread({
    id,
    projectId: PROJECT,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Tidy the address book",
    lifecycle: "active",
    providerInstanceId: "60000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "auto-accept-edits",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/tidy",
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

function openStore(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-worker-requests-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

/** The coordinator and two workers, which outlive a host as the store does. */
function world() {
  return {
    connection: openStore(),
    threads: new Map<string, CodeThread>([
      [COORDINATOR, codeThread(COORDINATOR, { coordinator: true, messageWake: true })],
      [WORKER, codeThread(WORKER, { coordinatorThreadId: COORDINATOR })],
      [OTHER_WORKER, codeThread(OTHER_WORKER, { coordinatorThreadId: COORDINATOR })],
    ]),
    states: new Map<string, "working" | "waiting-for-person" | "idle">(),
    turns: new Map<string, CoordinatorTurn>(),
  };
}

/** One host's lifetime over a store that outlives it. */
function startHost(
  { connection, threads, states, turns }: ReturnType<typeof world>,
  options: {
    readonly mailbox?: () => { status: "sent" } | { status: "refused"; message: string };
    readonly redact?: (text: string) => string;
  } = {},
) {
  const journal = new Journal({
    connection,
    registry: registerCoordinatorEscalationEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const escalations = createCoordinatorEscalationJournal({
    journal,
    connection,
    clock: () => now,
    ...(options.redact === undefined ? {} : { redact: options.redact }),
  });
  const wakes: string[] = [];
  const messages: string[] = [];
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
    startHostTurn: async (threadId) => {
      wakes.push(String(threadId));
      startTurn(String(threadId));
      return { status: "started", operationId: randomUUID() };
    },
    propose: () => ({ status: "refused", message: "unexpected proposal" }),
    counts: createCoordinatorCountStore(connection),
    escalations,
    sendEscalationMessage: ({ text }) => {
      messages.push(text);
      return options.mailbox?.() ?? { status: "sent" };
    },
    uuid: randomUUID,
    now: () => Date.parse(now),
  });
  const startTurn = (threadId: string) => {
    states.set(threadId, "working");
    turns.set(threadId, { id: randomUUID(), failed: false, sequence: Number.MAX_SAFE_INTEGER });
  };
  return {
    service,
    escalations,
    wakes,
    messages,
    startTurn,
    endTurn: (threadId: string) => states.set(threadId, "idle"),
    events: () =>
      journal
        .replayAggregateType({
          aggregateType: COORDINATOR_ESCALATION_AGGREGATE_TYPE,
          afterSequence: 0,
          limit: 1_000,
        })
        .map((event) => event.eventName),
    outcomes: () =>
      journal
        .replayAggregateType({
          aggregateType: COORDINATOR_ESCALATION_AGGREGATE_TYPE,
          afterSequence: 0,
          limit: 1_000,
        })
        .filter((event) => event.eventName === COORDINATOR_ESCALATION_EVENT_NAMES.settled)
        .map((event) => (event.payload as { outcome: string }).outcome),
    escalate: (
      kind: CoordinatorEscalationKind = "needs-decision",
      fields: { readonly summary?: string; readonly options?: ReadonlyArray<string> } = {},
      callerThreadId = WORKER,
    ) =>
      service.escalate({
        callerThreadId,
        fields: { operation: "escalate", kind, summary: SUMMARY, options: OPTIONS, ...fields },
      }),
    askedPerson: () => service.escalationsForPerson().map(({ escalation }) => escalation.summary),
    commit: (event: { readonly eventName: string; readonly payload: unknown }) =>
      service.onCommittedEvents([event as EventEnvelope]),
  };
}

function turnStarted(
  threadId: string,
  started: Record<string, unknown> = {},
  operationId: string = randomUUID(),
) {
  return {
    eventName: CODE_OPERATION_EVENT_RECORDED,
    payload: { threadId, operationId, event: { kind: "conversation-turn-started", ...started } },
  };
}

function steered(threadId: string, fields: Record<string, unknown> = {}) {
  return {
    eventName: THREAD_MESSAGE_STEERED,
    payload: { mode: "code", threadId, messageId: randomUUID(), body: "Street first", ...fields },
  };
}

function threadUpdated(thread: CodeThread) {
  return {
    eventName: "code.thread-updated@1",
    payload: { kind: "thread-updated", thread },
  };
}

function agentMessage(senderThreadId: string, recipientThreadId: string) {
  return {
    eventName: AGENT_MESSAGE_EVENT_NAMES.sent,
    payload: {
      kind: "message-sent",
      messageId: randomUUID(),
      correlationId: randomUUID(),
      senderThreadId,
      recipientThreadId,
      bodyReference: { contentReference: "agent-message-body-1", byteLength: 5 },
      occurredAt: now,
    },
  };
}

describe("who a worker's request asks", () => {
  it.each(["blocked", "needs-decision"] as const)(
    "asks the person at once when the worker is %s, and still tells the coordinator",
    async (kind) => {
      const host = startHost(world());
      const answer = await host.escalate(kind);
      expect(answer).toMatchObject({
        isError: false,
        result: { status: "escalated", kind, asked: "person" },
      });
      expect(host.askedPerson()).toEqual([SUMMARY]);
      expect(host.wakes).toEqual([COORDINATOR]);
      expect(host.messages[0]).toContain(SUMMARY);
    },
  );

  it.each(["ambiguous", "scope-change"] as const)(
    "gives the coordinator its turn first when the request is %s",
    async (kind) => {
      const host = startHost(world());
      expect((await host.escalate(kind)).result).toMatchObject({ asked: "coordinator" });
      // While the coordinator's turn runs the request is its to answer.
      await host.service.sweep();
      expect(host.askedPerson()).toEqual([]);
      expect(escalationWait(host.escalations.openFor(WORKER))?.on).toBe("coordinator");

      host.endTurn(COORDINATOR);
      await host.service.sweep();
      expect(host.askedPerson()).toEqual([SUMMARY]);
      // It has had its turn, so it is not woken for the same request again.
      await host.service.sweep();
      expect(host.wakes).toEqual([COORDINATOR]);
    },
  );

  it("asks the person when the coordinator is busy with another turn", async () => {
    const place = world();
    place.states.set(COORDINATOR, "working");
    const host = startHost(place);
    expect((await host.escalate("ambiguous")).result).toMatchObject({ asked: "person" });
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.wakes).toEqual([]);
  });

  it.each([
    ["its wake is turned off", { messageWake: undefined }],
    ["its wakes for the hour are spent", { coordinatorBounds: { wakesPerHour: 1 } }],
  ])("asks the person when the coordinator cannot be woken: %s", async (_why, overrides) => {
    const place = world();
    const { messageWake: _wake, ...coordinator } = place.threads.get(COORDINATOR)!;
    place.threads.set(
      COORDINATOR,
      decodeCodeThread({
        ...coordinator,
        ...("messageWake" in overrides ? {} : { messageWake: true, ...overrides }),
      }),
    );
    createCoordinatorCountStore(place.connection).recordWake(COORDINATOR, Date.parse(now));
    const host = startHost(place);
    expect((await host.escalate("scope-change")).result).toMatchObject({ asked: "person" });
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.wakes).toEqual([]);
  });

  it("asks the person when the coordinator's mailbox takes no more", async () => {
    const host = startHost(world(), {
      mailbox: () => ({ status: "refused", message: "This worker already has eight messages." }),
    });
    expect(await host.escalate("ambiguous")).toMatchObject({
      isError: false,
      result: { asked: "person" },
    });
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.wakes).toEqual([]);
  });

  it("wakes a coordinator that was busy once it is idle, and only once", async () => {
    const place = world();
    place.states.set(COORDINATOR, "working");
    const host = startHost(place);
    await host.escalate("needs-decision");
    await host.service.sweep();
    expect(host.wakes).toEqual([]);

    place.states.set(COORDINATOR, "idle");
    await host.service.sweep();
    expect(host.wakes).toEqual([COORDINATOR]);
    expect(host.service.contextFor(COORDINATOR)).toContain(
      `${WORKER}@${PROJECT} escalated (needs-decision)`,
    );
    host.endTurn(COORDINATOR);
    await host.service.sweep();
    expect(host.wakes).toEqual([COORDINATOR]);
    expect(host.askedPerson()).toEqual([SUMMARY]);
  });

  it("keeps the request's words out of the roster and says it is unanswered", async () => {
    const host = startHost(world());
    await host.escalate("needs-decision");
    for (const roster of [
      host.service.contextFor(COORDINATOR),
      host.service.contextFor(COORDINATOR),
    ]) {
      expect(roster).toContain("needs-decision request unanswered (the person is asked too)");
      expect(roster).not.toContain(SUMMARY);
      expect(roster).not.toContain(OPTIONS[0]);
    }
  });

  it("takes a repeated call as the same request and bounds how many wait", async () => {
    const host = startHost(world());
    await host.escalate();
    expect((await host.escalate()).result).toMatchObject({ status: "escalated" });
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.messages).toHaveLength(1);

    for (let index = 1; index < MAX_OPEN_WORKER_ESCALATIONS; index += 1)
      await host.escalate("blocked", { summary: `Question ${String(index)}` });
    expect(await host.escalate("blocked", { summary: "One too many" })).toMatchObject({
      isError: true,
      result: { status: "refused", reason: "limit-reached" },
    });
    expect(host.askedPerson()).toHaveLength(MAX_OPEN_WORKER_ESCALATIONS);
    // Another worker has its own allowance.
    expect((await host.escalate("blocked", {}, OTHER_WORKER)).isError).toBe(false);
  });

  it("refuses a thread that is no coordinator's worker and records nothing", async () => {
    const place = world();
    place.threads.set(STRANGER, codeThread(STRANGER));
    const host = startHost(place);
    expect((await host.escalate("blocked", {}, STRANGER)).isError).toBe(true);
    expect((await host.escalate("blocked", {}, COORDINATOR)).isError).toBe(true);
    expect(host.events()).toEqual([]);
  });
});

describe("what answers a worker's request", () => {
  it.each([
    ["a message that starts a turn", turnStarted(WORKER)],
    ["a message steered into its turn", steered(WORKER)],
  ])("is answered by the person's own words in the worker's thread: %s", async (_how, event) => {
    const host = startHost(world());
    await host.escalate();
    host.commit(event);
    expect(host.askedPerson()).toEqual([]);
    expect(host.outcomes()).toEqual(["person-answered"]);
    // The request is still in the coordinator's mailbox, so it is told.
    const roster = host.service.contextFor(COORDINATOR);
    expect(roster).toContain("escalated (needs-decision) and the person answered it");
    expect(roster).not.toContain("unanswered");
  });

  it.each([
    ["a routine", turnStarted(WORKER, { sender: { kind: "automation", name: "Nightly" } })],
    ["another thread", turnStarted(WORKER, { sender: { kind: "thread", threadId: STRANGER } })],
    ["Octant waking it", turnStarted(WORKER, { sender: { kind: "wake" } })],
    [
      "a turn its coordinator's earlier message woke",
      turnStarted(WORKER, { sender: { kind: "wake", threadId: COORDINATOR } }),
    ],
    [
      "an agent the person gave access to",
      turnStarted(WORKER, { sender: { kind: "outside-agent" } }),
    ],
    [
      "another coordinator",
      turnStarted(WORKER, { sender: { kind: "coordinator", threadId: STRANGER } }),
    ],
    ["an agent on another computer", steered(WORKER, { sentBy: "peer-agent" })],
    ["a helper's result", turnStarted(WORKER, { delivery: { kind: "side-task-report" } })],
    ["a turn moved between providers", turnStarted(WORKER, { moveContinuation: true })],
    ["a message in a Work thread", steered(WORKER, { mode: "work" })],
    ["the person in another thread", turnStarted(OTHER_WORKER)],
    ["another thread's agent message", agentMessage(STRANGER, WORKER)],
    ["the worker's own agent message", agentMessage(WORKER, COORDINATOR)],
  ])("still waits after %s", async (_who, event) => {
    const host = startHost(world());
    await host.escalate();
    host.commit(event);
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.outcomes()).toEqual([]);
  });

  it("still waits when the host sends the person's earlier message again", async () => {
    const host = startHost(world());
    await host.escalate();
    const operationId = randomUUID();
    host.service.noteTurnResent(operationId);
    host.commit(turnStarted(WORKER, {}, operationId));
    expect(host.askedPerson()).toEqual([SUMMARY]);
    host.commit(turnStarted(WORKER));
    expect(host.askedPerson()).toEqual([]);
  });

  it.each([
    ["an agent message", agentMessage(COORDINATOR, WORKER)],
    [
      "a message to its thread",
      turnStarted(WORKER, { sender: { kind: "coordinator", threadId: COORDINATOR } }),
    ],
  ])("is answered by its coordinator with %s", async (_how, event) => {
    const host = startHost(world());
    await host.escalate();
    await host.escalate("blocked", {}, OTHER_WORKER);
    host.commit(event);
    expect(host.outcomes()).toEqual(["coordinator-answered"]);
    // The coordinator answered one worker; the other still waits.
    expect(host.service.escalationsForPerson().map(({ worker }) => String(worker.id))).toEqual([
      OTHER_WORKER,
    ]);
  });

  it("answers only the request a card was for, and every one with a plain message", async () => {
    const host = startHost(world());
    await host.escalate("needs-decision", { summary: "First" });
    await host.escalate("blocked", { summary: "Second" });
    await host.escalate("blocked", { summary: "Third" });
    const [first] = host.escalations.openFor(WORKER);
    host.service.answeredByPerson(WORKER, first!.escalationId);
    expect(host.askedPerson()).toEqual(["Second", "Third"]);
    // The turn that answer starts is about the first request alone.
    host.commit(turnStarted(WORKER, {}, first!.escalationId));
    expect(host.askedPerson()).toEqual(["Second", "Third"]);
    host.commit(turnStarted(WORKER));
    expect(host.askedPerson()).toEqual([]);
  });
});

describe("what closes a worker's request", () => {
  it.each([
    ["the worker is archived", WORKER, { lifecycle: "archived" }, "worker-closed"],
    ["the worker is marked Done", WORKER, { markedDoneAt: later }, "worker-closed"],
    ["the coordinator is archived", COORDINATOR, { lifecycle: "archived" }, "coordinator-closed"],
    ["the coordinator is marked Done", COORDINATOR, { markedDoneAt: later }, "coordinator-closed"],
  ])("closes when %s", async (_why, threadId, overrides, outcome) => {
    const place = world();
    const host = startHost(place);
    await host.escalate();
    const closed = decodeCodeThread({ ...place.threads.get(threadId), ...overrides });
    place.threads.set(threadId, closed);
    host.commit(threadUpdated(closed));
    expect(host.askedPerson()).toEqual([]);
    expect(host.outcomes()).toEqual([outcome]);
  });

  it("stays open when a thread changes in any other way, or stops coordinating", async () => {
    const place = world();
    const host = startHost(place);
    await host.escalate("ambiguous");
    const { coordinator: _role, ...plain } = place.threads.get(COORDINATOR)!;
    const stopped = decodeCodeThread(plain);
    place.threads.set(COORDINATOR, stopped);
    host.commit(threadUpdated(stopped));
    host.commit(threadUpdated(place.threads.get(WORKER)!));
    await host.service.sweep();
    // Nobody coordinates the worker now, so the person is the one to ask.
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.outcomes()).toEqual([]);
  });

  it("is not closed by a Done mark from before the worker asked", async () => {
    const place = world();
    place.threads.set(
      WORKER,
      decodeCodeThread({
        ...place.threads.get(WORKER),
        markedDoneAt: "2026-12-26T11:00:00.000Z",
      }),
    );
    const host = startHost(place);
    await host.escalate();
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([SUMMARY]);
  });

  it("writes nothing about a worker that was purged", async () => {
    const place = world();
    const host = startHost(place);
    await host.escalate();
    place.threads.delete(WORKER);
    expect(host.askedPerson()).toEqual([]);
    await host.service.sweep();
    expect(host.escalations.open()).toEqual([]);
    expect(host.events()).toEqual([COORDINATOR_ESCALATION_EVENT_NAMES.raised]);
  });
});

describe("a worker's request across a restart", () => {
  it("still asks the person, with its words and options, and does not wake a told coordinator", async () => {
    const place = world();
    const before = startHost(place);
    await before.escalate();
    before.endTurn(COORDINATOR);

    const after = startHost(place);
    expect(after.service.escalationsForPerson()).toMatchObject([
      { escalation: { summary: SUMMARY, options: OPTIONS, kind: "needs-decision" } },
    ]);
    await after.service.sweep();
    expect(after.wakes).toEqual([]);
    expect(after.askedPerson()).toEqual([SUMMARY]);
  });

  it("asks the person when the host stopped during the coordinator's turn", async () => {
    const place = world();
    await startHost(place).escalate("ambiguous");
    // The turn ended with the host.
    place.states.set(COORDINATOR, "idle");
    const after = startHost(place);
    expect(after.askedPerson()).toEqual([]);
    await after.service.sweep();
    expect(after.askedPerson()).toEqual([SUMMARY]);
    expect(startHost(place).askedPerson()).toEqual([SUMMARY]);
  });

  it("closes what was archived while the host was down, and keeps what was answered answered", async () => {
    const place = world();
    const before = startHost(place);
    await before.escalate();
    await before.escalate("blocked", {}, OTHER_WORKER);
    before.commit(turnStarted(WORKER));
    place.threads.set(
      OTHER_WORKER,
      decodeCodeThread({ ...place.threads.get(OTHER_WORKER), lifecycle: "archived" }),
    );
    const after = startHost(place);
    expect(after.askedPerson()).toEqual([]);
    await after.service.sweep();
    expect(after.outcomes()).toEqual(["person-answered", "worker-closed"]);
    expect(startHost(place).escalations.open()).toEqual([]);
  });

  it("knows an answered request's id, so its late turn closes no other", async () => {
    const place = world();
    const before = startHost(place);
    await before.escalate("blocked", { summary: "First" });
    await before.escalate("blocked", { summary: "Second" });
    const [first] = before.escalations.openFor(WORKER);
    before.service.answeredByPerson(WORKER, first!.escalationId);
    const after = startHost(place);
    after.commit(turnStarted(WORKER, {}, first!.escalationId));
    expect(after.askedPerson()).toEqual(["Second"]);
  });
});

it("keeps held secrets out of the journal", async () => {
  const place = world();
  const host = startHost(place, { redact: (text) => text.replaceAll("hunter2", "[secret]") });
  await host.escalate("blocked", { summary: "Is hunter2 right?", options: ["Use hunter2"] });
  expect(host.escalations.openFor(WORKER)).toMatchObject([
    { summary: "Is [secret] right?", options: ["Use [secret]"] },
  ]);
});
