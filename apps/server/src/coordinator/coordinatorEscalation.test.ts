import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_MESSAGE_EVENT_NAMES,
  decodeThreadWithCheckout,
  decodeEventActor,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  decodeWindowId,
  SIBLING_THREAD_EVENT_NAMES,
  type ThreadWithCheckout,
  type CoordinatorEscalationKind,
  type EventEnvelope,
  type MessageSender,
  type Project,
} from "@octant/contracts";
import { MAX_OPEN_WORKER_ESCALATIONS } from "@octant/domain";
import { CODE_OPERATION_EVENT_RECORDED } from "../checkout/codeOperationEventStore";
import {
  queuedMessageReached,
  readQueuedMessages,
  readQueueState,
  THREAD_MESSAGE_QUEUE_CHANGED,
} from "../messageQueue/threadMessageQueuePersistence";
import { ThreadMessageQueueService } from "../messageQueue/threadMessageQueueService";
import { THREAD_MESSAGE_STEERED } from "../messageQueue/threadMessageSteeredRecord";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import {
  COORDINATOR_ESCALATION_AGGREGATE_TYPE,
  COORDINATOR_ESCALATION_EVENT_NAMES,
  createCoordinatorEscalationJournal,
  escalationWait,
} from "./coordinatorEscalationJournal";
import { answerEscalation } from "./coordinatorEscalationRequests";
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
const FIRST_CHOICE = "I chose option 1 for your request 1 (needs-decision).";
const SECOND_CHOICE = "I chose option 2 for your request 1 (needs-decision).";
const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const queueScope = decodeThreadMessageQueueScope({ mode: "code", threadId: WORKER });

const directories: string[] = [];
const connections: SqliteConnection[] = [];

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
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
    threads: new Map<string, ThreadWithCheckout>([
      [COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true, messageWake: true })],
      [WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR })],
      [OTHER_WORKER, checkoutThread(OTHER_WORKER, { coordinatorThreadId: COORDINATOR })],
    ]),
    states: new Map<string, "working" | "waiting-for-person" | "idle">(),
    turns: new Map<string, CoordinatorTurn>(),
    /** What a running turn does with a message sent to it. */
    runtime: { steers: false },
    time: { now: Date.parse(now) },
  };
}

/** One host's lifetime over a store that outlives it. */
function startHost(
  { connection, threads, states, turns, runtime, time }: ReturnType<typeof world>,
  options: {
    readonly mailbox?: () => { status: "sent" } | { status: "refused"; message: string };
    readonly redact?: (text: string) => string;
    /** The host stops before it hears that a turn started. */
    readonly deaf?: boolean;
  } = {},
) {
  const registries = createPhase1RuntimeRegistries();
  const clock = () => new Date(time.now).toISOString();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock,
  });
  const escalations = createCoordinatorEscalationJournal({
    journal,
    connection,
    clock,
    ...(options.redact === undefined ? {} : { redact: options.redact }),
  });
  let deaf = options.deaf === true;
  const wakes: string[] = [];
  const wokenBy: Array<MessageSender["worker"]> = [];
  const messages: string[] = [];
  /** How many requests asked the person each time the lists were told to look again. */
  const refreshes: number[] = [];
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
    startHostTurn: async (threadId, _prompt, sender) => {
      wakes.push(String(threadId));
      wokenBy.push(sender.worker);
      startTurn(String(threadId));
      return { status: "started", operationId: randomUUID() };
    },
    propose: () => ({ status: "refused", message: "unexpected proposal" }),
    counts: createCoordinatorCountStore(connection),
    escalations,
    queuedMessages: (threadId) =>
      readQueuedMessages(connection, decodeThreadMessageQueueScope({ mode: "code", threadId })),
    queuedMessageReached: (messageId) => queuedMessageReached(connection, messageId),
    onAnswerMoved: () => refreshes.push(service.escalationsForPerson().length),
    sendEscalationMessage: ({ text }) => {
      messages.push(text);
      return options.mailbox?.() ?? { status: "sent" };
    },
    uuid: randomUUID,
    now: () => time.now,
  });
  const startTurn = (threadId: string) => {
    states.set(threadId, "working");
    turns.set(threadId, {
      id: randomUUID(),
      failed: false,
      sequence: Number.MAX_SAFE_INTEGER,
      running: true,
    });
  };
  /** A turn that stopped, whatever its thread reads as afterwards. */
  const stopTurn = (threadId: string, state: "idle" | "waiting-for-person") => {
    states.set(threadId, state);
    const turn = turns.get(threadId);
    if (turn !== undefined) turns.set(threadId, { ...turn, running: false });
  };
  const delivered: string[] = [];
  const commit = (event: { readonly eventName: string; readonly payload: unknown }) => {
    if (!deaf) service.onCommittedEvents([event as EventEnvelope]);
  };
  // The host's own queue: a checkout turn it starts has an id of its own.
  const queue = new ThreadMessageQueueService({
    connection,
    journal,
    actor: decodeEventActor({ kind: "system", actorId: randomUUID() }),
    clock,
    port: {
      retain: () => ({ status: "retained" }),
      commit: () => undefined,
      release: async () => ({ status: "released" }),
      inspect: async ({ scope }) => ({
        status: states.get(String(scope.threadId)) === "working" ? "busy" : "ready",
        binding: "same",
      }),
      admit: async ({ scope, codeOperationId, payload, sender }) => {
        delivered.push(payload.prompt);
        startTurn(String(scope.threadId));
        commit(turnStarted(String(scope.threadId), { sender }, String(codeOperationId)));
        return { status: "accepted" };
      },
      steer: async ({ scope, messageId, payload, sender }) => {
        if (!runtime.steers) return "refused";
        delivered.push(payload.prompt);
        commit(steered(String(scope.threadId), { messageId: String(messageId), sender }));
        return "steered";
      },
      reconcile: async ({ scope }) => ({
        status: states.get(String(scope.threadId)) === "working" ? "accepted" : "completed",
      }),
    },
  });
  journal.subscribeCommitted(({ events }) => {
    for (const event of events) {
      if (event.eventName === THREAD_MESSAGE_QUEUE_CHANGED) commit(event);
    }
  });
  const answering = new Set<string>();
  const queueCommand = async (fields: Record<string, unknown>, sender?: MessageSender) =>
    await queue.execute(
      windowId,
      decodeThreadMessageQueueCommand({
        scope: queueScope,
        requestId: randomUUID(),
        expectedVersion: readQueueState(connection, queueScope).version,
        ...fields,
      }),
      sender,
    );
  return {
    service,
    escalations,
    wakes,
    wokenBy,
    messages,
    delivered,
    refreshes,
    startTurn,
    stopTurn,
    endTurn: (threadId: string) => stopTurn(threadId, "idle"),
    /** Answers the worker's request with this summary, as its card or row does. */
    answer: (summary: string, answer: string) =>
      answerEscalation(
        {
          open: (id) => escalations.openFor(id),
          answerWaits: (id, escalationId) => service.answerWaits(id, escalationId),
          workerParked: (id) => service.workerParked(id),
          answerSent: (id, sent) => escalations.answerSent(id, sent),
          answering,
          queue,
          uuid: randomUUID,
        },
        {
          windowId,
          workerThreadId: WORKER,
          escalationId:
            escalations.openFor(WORKER).find((open) => open.summary === summary)?.escalationId ??
            randomUUID(),
          answer,
        },
      ),
    /** Writes a message to the worker in its composer. */
    write: (prompt: string) =>
      queueCommand({ kind: "enqueue", messageId: randomUUID(), payload: { mode: "code", prompt } }),
    /** What the coordinator sends a busy worker: it waits in the worker's queue. */
    send: (prompt: string) =>
      queueCommand(
        { kind: "enqueue", messageId: randomUUID(), payload: { mode: "code", prompt } },
        { kind: "coordinator", threadId: COORDINATOR as never },
      ),
    goDeaf: () => {
      deaf = true;
    },
    /** A turn stopped by a usage limit: its thread waits for it to go on. */
    parkTurn: (threadId: string) => {
      stopTurn(threadId, "waiting-for-person");
      turns.set(threadId, { ...turns.get(threadId)!, parked: true });
    },
    queueCommand,
    queued: () => readQueueState(connection, queueScope).items,
    /** Lets the queue send what it can now, a steered message's answer included. */
    deliver: async () => {
      await queue.tick(queueScope);
      await new Promise((resolve) => setTimeout(resolve, 0));
      await queue.tick(queueScope);
    },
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
    commit,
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

function observed(threadId: string, targetThreadId: string, action = "read") {
  return {
    eventName: SIBLING_THREAD_EVENT_NAMES.observed,
    payload: { kind: "sibling-observed", threadId, targetThreadId, action },
  };
}

function threadUpdated(thread: ThreadWithCheckout) {
  return {
    aggregateType: "thread.checkout",
    eventName: "thread.updated@1",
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
      expect(host.wokenBy).toEqual([{ threadId: WORKER, change: "asked" }]);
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
    place.turns.set(COORDINATOR, { id: randomUUID(), failed: false, sequence: 0, running: true });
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
      decodeThreadWithCheckout({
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
    place.threads.set(STRANGER, checkoutThread(STRANGER));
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

  it("is not answered by a coordinator that has not read it", async () => {
    const place = world();
    place.states.set(COORDINATOR, "working");
    place.turns.set(COORDINATOR, { id: randomUUID(), failed: false, sequence: 0, running: true });
    const host = startHost(place);
    await host.escalate();
    // A note about something else, sent from the turn it was already in.
    host.commit(agentMessage(COORDINATOR, WORKER));
    expect(host.askedPerson()).toEqual([SUMMARY]);
    // Reading another thread shows it nothing; reading the worker does.
    host.commit(observed(COORDINATOR, OTHER_WORKER));
    host.commit(observed(COORDINATOR, WORKER, "wait"));
    host.commit(agentMessage(COORDINATOR, WORKER));
    expect(host.askedPerson()).toEqual([SUMMARY]);
    host.commit(observed(COORDINATOR, WORKER));
    host.commit(agentMessage(COORDINATOR, WORKER));
    expect(host.outcomes()).toEqual(["coordinator-answered"]);
  });

  it("closes every request with a plain message", async () => {
    const host = startHost(world());
    await host.escalate("needs-decision", { summary: "First" });
    await host.escalate("blocked", { summary: "Second" });
    host.commit(turnStarted(WORKER));
    expect(host.outcomes()).toEqual(["person-answered", "person-answered"]);
  });

  it("is not answered by a message the person wrote before the worker asked", async () => {
    const place = world();
    const host = startHost(place);
    host.startTurn(WORKER);
    await host.write("Update the guide too.");
    place.time.now += 1_000;
    await host.escalate();
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual(["Update the guide too."]);
    expect(host.askedPerson()).toEqual([SUMMARY]);
    place.time.now += 1_000;
    await host.write("Street first.");
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.askedPerson()).toEqual([]);
  });
});

describe("a coordinator's message in the worker's queue", () => {
  const ASKED = "ambiguous" as const;

  it("answers nothing when it was written before the coordinator knew of the request", async () => {
    const place = world();
    place.states.set(COORDINATOR, "working");
    place.turns.set(COORDINATOR, { id: randomUUID(), failed: false, sequence: 0, running: true });
    const host = startHost(place);
    host.startTurn(WORKER);
    await host.escalate();
    await host.send("Remember the changelog.");
    // Its next turn names the request, and only then does the worker get the note.
    host.startTurn(COORDINATOR);
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual(["Remember the changelog."]);
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(host.outcomes()).toEqual([]);
  });

  it("keeps the person from being asked while its answer is on its way", async () => {
    const host = startHost(world());
    host.startTurn(WORKER);
    await host.escalate(ASKED);
    await host.send("Street first.");
    host.endTurn(COORDINATOR);
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([]);
    expect(host.escalations.openFor(WORKER)).toMatchObject([{ asks: "coordinator" }]);
    expect(host.service.contextFor(COORDINATOR)).not.toContain("unanswered");
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.outcomes()).toEqual(["coordinator-answered"]);
  });

  it("answers each request it was written after, and asks the person when it is taken back", async () => {
    const host = startHost(world());
    host.startTurn(WORKER);
    await host.escalate(ASKED, { summary: "First" });
    await host.escalate(ASKED, { summary: "Second" });
    host.startTurn(COORDINATOR);
    await host.send("Street first, and keep the old page.");
    host.endTurn(COORDINATOR);
    await host.queueCommand({ kind: "remove", messageId: host.queued()[0]?.messageId });
    await host.service.sweep();
    expect(host.askedPerson()).toEqual(["First", "Second"]);
    host.startTurn(COORDINATOR);
    await host.send("Street first, and keep the old page.");
    expect(host.askedPerson()).toEqual([]);
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.outcomes()).toEqual(["coordinator-answered", "coordinator-answered"]);
  });

  it("leaves the person's own answer on its way when it is taken back", async () => {
    const host = startHost(world());
    await host.escalate();
    host.startTurn(COORDINATOR);
    host.startTurn(WORKER);
    await host.answer(SUMMARY, "Street first");
    await host.send("Use the street first.");
    await host.queueCommand({ kind: "remove", messageId: host.queued()[1]?.messageId });
    expect(host.askedPerson()).toEqual([]);
    expect(await host.answer(SUMMARY, "Postcode first")).toMatchObject({ status: "refused" });
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual([FIRST_CHOICE]);
    expect(host.outcomes()).toEqual(["person-answered"]);
  });

  it("is on record as the coordinator's when the host stopped as the worker got it", async () => {
    const place = world();
    const before = startHost(place);
    before.startTurn(WORKER);
    await before.escalate(ASKED);
    await before.send("Street first.");
    before.endTurn(COORDINATOR);
    before.endTurn(WORKER);
    before.goDeaf();
    await before.deliver();
    expect(before.outcomes()).toEqual([]);
    const after = startHost(place);
    await after.service.sweep();
    expect(after.outcomes()).toEqual(["coordinator-answered"]);
  });
});

describe("an answer on its way to the worker", () => {
  it("names a request by the number the worker was given, also after a restart", async () => {
    const place = world();
    const before = startHost(place);
    const ask = async (host: ReturnType<typeof startHost>, summary: string) =>
      (await host.escalate("needs-decision", { summary })).result;
    expect(await ask(before, "First")).toMatchObject({ request: 1 });
    expect(await ask(before, "Second")).toMatchObject({ request: 2 });
    expect(await ask(before, "First")).toMatchObject({ request: 1 });
    await before.answer("First", "Street first");
    await before.deliver();
    before.endTurn(WORKER);
    const after = startHost(place);
    expect(await ask(after, "Third")).toMatchObject({ request: 3 });
    await after.answer("Second", "Postcode first");
    await after.deliver();
    expect(after.delivered).toContain("I chose option 2 for your request 2 (needs-decision).");
  });

  it.each([
    ["starts its next turn", "idle"],
    ["joins its running turn", "working"],
  ])("closes only the request it was for when it %s", async (_how, state) => {
    const place = world();
    place.runtime.steers = true;
    const host = startHost(place);
    await host.escalate("needs-decision", { summary: "First" });
    await host.escalate("blocked", { summary: "Second" });
    if (state === "working") host.startTurn(WORKER);
    expect(await host.answer("First", "Street first")).toEqual({ status: "answered" });
    await host.deliver();
    expect(host.delivered).toEqual([FIRST_CHOICE]);
    expect(host.askedPerson()).toEqual(["Second"]);
    expect(host.outcomes()).toEqual(["person-answered"]);
  });

  it("asks nobody again while it waits, and closes the request once the worker gets it", async () => {
    const place = world();
    const host = startHost(place);
    await host.escalate();
    host.startTurn(WORKER);
    await host.answer(SUMMARY, "Street first");
    await host.deliver();
    expect(host.delivered).toEqual([]);
    expect(host.askedPerson()).toEqual([]);
    expect(host.outcomes()).toEqual([]);
    expect(await host.answer(SUMMARY, "Postcode first")).toMatchObject({ status: "refused" });
    // The wait outlives a restart, as the queue does.
    expect(startHost(place).askedPerson()).toEqual([]);
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual([FIRST_CHOICE]);
    expect(host.outcomes()).toEqual(["person-answered"]);
  });

  it("asks again when the person takes it back, and sends the new answer", async () => {
    const host = startHost(world());
    await host.escalate();
    host.startTurn(WORKER);
    await host.answer(SUMMARY, "Street first");
    await host.queueCommand({ kind: "remove", messageId: host.queued()[0]?.messageId });
    expect(host.askedPerson()).toEqual([SUMMARY]);
    // Open lists hear of it, though the request itself recorded nothing.
    expect(host.refreshes.at(-1)).toBe(1);
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(await host.answer(SUMMARY, "Postcode first")).toEqual({ status: "answered" });
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual([SECOND_CHOICE]);
    expect(host.outcomes()).toEqual(["person-answered"]);
  });

  it("is refused while the worker's messages are on hold, so it never waits unseen", async () => {
    const host = startHost(world());
    await host.escalate();
    await host.queueCommand({ kind: "pause" });
    expect(await host.answer(SUMMARY, "Street first")).toEqual({
      status: "refused",
      message: "This thread's messages are on hold. Open it and resume them, then answer.",
    });
    expect(host.queued()).toEqual([]);
    expect(host.askedPerson()).toEqual([SUMMARY]);
    await host.queueCommand({ kind: "resume" });
    expect(await host.answer(SUMMARY, "Street first")).toEqual({ status: "answered" });
  });

  it("asks again when the queue it waits in goes on hold, until the person resumes it", async () => {
    const host = startHost(world());
    await host.escalate();
    host.startTurn(WORKER);
    await host.answer(SUMMARY, "Street first");
    expect(host.askedPerson()).toEqual([]);
    await host.queueCommand({ kind: "pause" });
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(await host.answer(SUMMARY, "Postcode first")).toMatchObject({ status: "refused" });
    await host.queueCommand({ kind: "resume" });
    expect(host.askedPerson()).toEqual([]);
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual([FIRST_CHOICE]);
    expect(host.outcomes()).toEqual(["person-answered"]);
  });

  it("asks again while the worker's turn is stopped halfway, and takes no second answer", async () => {
    const place = world();
    const host = startHost(place);
    await host.escalate();
    host.startTurn(WORKER);
    await host.answer(SUMMARY, "Street first");
    host.parkTurn(WORKER);
    expect(host.askedPerson()).toEqual([SUMMARY]);
    expect(await host.answer(SUMMARY, "Postcode first")).toEqual({
      status: "refused",
      message:
        "This thread stopped halfway through its turn. Open it and set it going again, then answer.",
    });
    expect(host.queued()).toHaveLength(1);
    // Resumed, the turn goes on and the answer follows it.
    host.startTurn(WORKER);
    expect(host.askedPerson()).toEqual([]);
    host.endTurn(WORKER);
    await host.deliver();
    expect(host.delivered).toEqual([FIRST_CHOICE]);
    expect(host.outcomes()).toEqual(["person-answered"]);
  });

  it("goes once when two windows answer together", async () => {
    const host = startHost(world());
    await host.escalate();
    const answers = await Promise.all([
      host.answer(SUMMARY, "Street first"),
      host.answer(SUMMARY, "Postcode first"),
    ]);
    expect(answers.map(({ status }) => status)).toEqual(["answered", "refused"]);
    await host.deliver();
    expect(host.delivered).toEqual([FIRST_CHOICE]);
  });

  it("closes the request after a restart when the host stopped as the worker got it", async () => {
    const place = world();
    const before = startHost(place, { deaf: true });
    await before.escalate();
    await before.answer(SUMMARY, "Street first");
    await before.deliver();
    expect(before.delivered).toEqual([FIRST_CHOICE]);
    expect(before.outcomes()).toEqual([]);
    const after = startHost(place);
    expect(after.askedPerson()).toEqual([]);
    await after.service.sweep();
    expect(after.outcomes()).toEqual(["person-answered"]);
  });

  it("closes no other request when its turn is heard of after a restart", async () => {
    const place = world();
    const before = startHost(place, { deaf: true });
    await before.escalate("blocked", { summary: "First" });
    await before.escalate("blocked", { summary: "Second" });
    await before.answer("First", "Street first");
    await before.deliver();
    const operationId = String(before.queued()[0]?.codeOperationId);
    const after = startHost(place);
    after.commit(turnStarted(WORKER, {}, operationId));
    expect(after.askedPerson()).toEqual(["Second"]);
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
    const closed = decodeThreadWithCheckout({ ...place.threads.get(threadId), ...overrides });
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
    const stopped = decodeThreadWithCheckout(plain);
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
      decodeThreadWithCheckout({
        ...place.threads.get(WORKER),
        markedDoneAt: "2026-12-26T11:00:00.000Z",
      }),
    );
    const host = startHost(place);
    await host.escalate();
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([SUMMARY]);
  });

  it("asks the person when the coordinator it waited for was purged", async () => {
    const place = world();
    const host = startHost(place);
    await host.escalate("ambiguous");
    expect(host.askedPerson()).toEqual([]);
    place.threads.delete(COORDINATOR);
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

  it.each([
    ["stopped at a usage limit", "waiting-for-person"],
    ["was cut by a restart", "waiting-for-person"],
    ["ended with a question of its own", "waiting-for-person"],
  ] as const)("asks the person when the coordinator's turn %s", async (_why, state) => {
    const place = world();
    const host = startHost(place);
    await host.escalate("ambiguous");
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([]);
    host.stopTurn(COORDINATOR, state);
    await host.service.sweep();
    expect(host.askedPerson()).toEqual([SUMMARY]);
  });

  it("asks the person when the host stopped during the coordinator's turn", async () => {
    const place = world();
    await startHost(place).escalate("ambiguous");
    // The turn ended with the host.
    place.states.set(COORDINATOR, "waiting-for-person");
    place.turns.set(COORDINATOR, { ...place.turns.get(COORDINATOR)!, running: false });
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
      decodeThreadWithCheckout({ ...place.threads.get(OTHER_WORKER), lifecycle: "archived" }),
    );
    const after = startHost(place);
    expect(after.askedPerson()).toEqual([]);
    await after.service.sweep();
    expect(after.outcomes()).toEqual(["person-answered", "worker-closed"]);
    expect(startHost(place).escalations.open()).toEqual([]);
  });

  it("wakes no coordinator for a request that came with another host's data", async () => {
    for (const [reason, wakes] of [
      ["coordinator-unavailable", [COORDINATOR]],
      ["imported", []],
    ] as const) {
      const place = world();
      const before = startHost(place);
      before.escalations.raise(WORKER, {
        escalationId: randomUUID(),
        coordinatorThreadId: COORDINATOR,
        projectId: PROJECT,
        kind: "ambiguous",
        summary: SUMMARY,
        asks: "coordinator",
        raisedAt: now as never,
      });
      const [open] = before.escalations.openFor(WORKER);
      before.escalations.passOn(WORKER, { escalationId: open!.escalationId, reason });
      const after = startHost(place);
      await after.service.sweep();
      expect(after.wakes).toEqual(wakes);
      expect(after.askedPerson()).toEqual([SUMMARY]);
    }
  });
});

it("keeps held secrets out of the journal and the coordinator's message", async () => {
  const place = world();
  const host = startHost(place, { redact: (text) => text.replaceAll("hunter2", "[secret]") });
  await host.escalate("blocked", { summary: "Is hunter2 right?", options: ["Use hunter2"] });
  expect(host.escalations.openFor(WORKER)).toMatchObject([
    { summary: "Is [secret] right?", options: ["Use [secret]"] },
  ]);
  expect(host.messages.join()).not.toContain("hunter2");
  // Asking again in the same words is still the same request.
  await host.escalate("blocked", { summary: "Is hunter2 right?", options: ["Use hunter2"] });
  expect(host.escalations.openFor(WORKER)).toHaveLength(1);
});
