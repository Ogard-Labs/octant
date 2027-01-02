import type { ThreadRoute } from "@octant/contracts/thread-route";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  EventActor,
  MAX_CODE_PLANNER_PROPOSAL_INTENT_LENGTH,
  MAX_OPEN_SIDE_TASKS,
  MAX_SIDE_TASK_PROMPT_LENGTH,
  MAX_SIDE_TASK_VIEW_ENTRIES,
  MAX_STARTED_SIDE_TASK_RECEIPTS,
  decodeAgentRunId,
  type SideTaskChildState,
  type WindowId,
} from "@octant/contracts";
import type { CodePlannerToolPort } from "../checkout/codePlannerTools";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import type { SideTaskAgentState } from "./sideTaskAgents";
import {
  continueSideTaskHere,
  dismissSideTask,
  sideTaskAgentTask,
  startSideTask,
  type SideTaskAgentStart,
  type SideTaskStartDependencies,
  type SideTaskStartedAgent,
} from "./sideTaskStart";
import { registerSideTaskEvents, SideTaskStore } from "./sideTaskStore";
import { createSideTaskRouteHandler, type SideTaskRouteDependencies } from "./sideTaskRoutes";
import {
  continueInThread,
  offeringTurnStanding,
  type SideTaskTurnReaders,
} from "./sideTaskThreads";
import { createSideTaskTools, sideTaskDefinition } from "./sideTaskTools";
import { WindowAuthorityStore } from "../windowAuthorityStore";

const directories: string[] = [];
const now = "2026-09-26T12:00:00.000Z";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
const threadId = "00000000-0000-4000-8000-000000000020";
const otherThreadId = "00000000-0000-4000-8000-0000000000ff";
const projectId = "00000000-0000-4000-8000-0000000000bb";
const windowId = "00000000-0000-4000-8000-0000000000f0";
const offeringTurnId = "00000000-0000-4000-8000-0000000000c1";
const claude = { providerInstanceId: "00000000-0000-4000-8000-000000000001", modelId: "sonnet" };

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-side-tasks-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop()!, { recursive: true, force: true });
});

function uuidFactory() {
  let counter = 0;
  return () => `aaaaaaaa-aaaa-4aaa-8aaa-${(++counter).toString(16).padStart(12, "0")}`;
}

function storeOn(
  connection: SqliteConnection,
  beforeAppend?: (
    events: ReadonlyArray<{ readonly eventName: string; readonly payload: unknown }>,
  ) => void,
) {
  const journal = new Journal({
    connection,
    registry: registerSideTaskEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  return new SideTaskStore({
    journal: {
      append: (input) => {
        if (beforeAppend !== undefined) {
          const request = Schema.decodeUnknownSync(
            Schema.Struct({
              events: Schema.Array(
                Schema.Struct({ eventName: Schema.String, payload: Schema.Unknown }),
              ),
            }),
          )(input);
          beforeAppend(request.events);
        }
        return journal.append(input);
      },
      replayAggregateType: journal.replayAggregateType.bind(journal),
    },
    uuid: uuidFactory(),
    actor,
    clock: () => now,
  });
}

function toolsFor(store: SideTaskStore, mode: ThreadRoute, uuid = uuidFactory()) {
  return createSideTaskTools({
    store,
    threadId,
    mode,
    projectId,
    turnId: offeringTurnId,
    suggestedBy: claude,
    uuid,
    clock: () => now,
  });
}

/** A host whose agent start, turn reads, and here-delivery a test does not reach. */
function startDependencies(
  store: SideTaskStore,
  overrides: Partial<SideTaskStartDependencies> = {},
): SideTaskStartDependencies {
  return {
    store,
    offeringTurn: () => "settled",
    startedAgent: () => undefined,
    startAgent: async () => {
      throw new Error("This test starts no agent.");
    },
    continueHere: async () => {
      throw new Error("This test continues nothing here.");
    },
    clock: () => now,
    ...overrides,
  };
}

const agentRunId = (index: number) =>
  decodeAgentRunId(`cccccccc-cccc-4ccc-8ccc-${String(index).padStart(12, "0")}`);

/**
 * The host's agent runs as a start meets them: each start admits one run
 * whose request id is the side task's id, and a run is found again by it.
 */
function agentHost() {
  const runs = new Map<string, SideTaskStartedAgent>();
  const startAgent = vi.fn(
    async (
      input: Parameters<SideTaskStartDependencies["startAgent"]>[0],
    ): Promise<SideTaskAgentStart> => {
      const runId = agentRunId(runs.size + 1);
      runs.set(String(input.offer.id), {
        runId,
        startedWith: input.includeConversation ? "fork" : "fresh",
      });
      return { kind: "started", runId };
    },
  );
  const startedAgent = vi.fn(({ sideTaskId }: { readonly sideTaskId: string }) =>
    runs.get(sideTaskId),
  );
  return { runs, startAgent, startedAgent };
}

/** Settles an offer the way a start did while a start created a thread. */
function startedAsThread(store: SideTaskStore, sideTaskId: string, child: string): void {
  expect(
    store.settle(threadId, {
      kind: "started",
      payload: {
        sideTaskId: sideTaskId as never,
        startedThreadId: child as never,
        startedWith: "fresh",
        startedAt: now as never,
      },
    }),
  ).toBe("settled");
}

const offer = {
  title: "Fix stale install docs",
  reason: "The README still names the removed setup script.",
  prompt: "Update README.md so the install steps match scripts/setup.ts.",
};

/** Who the task's message says sent it: the agent that wrote it, started by the person. */
const offeredBy = { kind: "thread", threadId, projectId, confirmedByPerson: true };

/** One id sequence for every offer the helper makes, so no two share an id. */
const offerIds = uuidFactory();

async function offered(
  store: SideTaskStore,
  mode: ThreadRoute = "chat",
  fields: Record<string, unknown> = {},
) {
  const answer = await toolsFor(store, mode, offerIds).execute({
    name: "octant_offer_side_task",
    inputJson: JSON.stringify({ ...offer, ...fields }),
  });
  expect(answer).toMatchObject({ result: { status: "offered" } });
  return String(store.read(threadId).tasks.at(-1)?.offer.id);
}

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** The side-task routes for one authenticated window. */
function routeOn(
  store: SideTaskStore,
  overrides: Partial<SideTaskRouteDependencies> = {},
  authorized: () => boolean = () => true,
) {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: windowId as WindowId, capability, now: 0 });
  const route = createSideTaskRouteHandler({
    ...startDependencies(store),
    store,
    windowAuthorityStore,
    authorizeThread: authorized,
    now: () => 1,
    ...overrides,
  });
  return {
    read: () =>
      route(
        new Request(`http://127.0.0.1/api/side-tasks/${threadId}`, {
          headers: { "x-octant-window-capability": capability },
        }),
      ),
    post: (action: string, body: unknown) =>
      route(
        new Request(`http://127.0.0.1/api/side-tasks/${threadId}/${action}`, {
          method: "POST",
          headers: { "x-octant-window-capability": capability },
          body: JSON.stringify(body),
        }),
      ),
  };
}

describe("side tasks", () => {
  it("records a model's offer as a card that survives a restart and names no target", async () => {
    const connection = openConnection();
    const store = storeOn(connection);
    await offered(store, "code");
    const [task] = storeOn(connection).read(threadId).tasks;
    expect(task).toMatchObject({
      status: "offered",
      offer: { ...offer, mode: "code", projectId, context: "fresh", turnId: offeringTurnId },
    });
    expect(task?.offer.target).toBeUndefined();
  });

  it("stamps every offer with its context, and refuses a context it does not know", async () => {
    const connection = openConnection();
    const store = storeOn(connection);
    await offered(store, "chat");
    await offered(store, "code", { context: "fork" });
    const refusedContext = await toolsFor(store, "work").execute({
      name: "octant_offer_side_task",
      inputJson: JSON.stringify({ ...offer, context: "later" }),
    });

    expect(refusedContext).toMatchObject({ isError: true, result: { status: "refused" } });
    expect(
      storeOn(connection)
        .read(threadId)
        .tasks.map((task) => task.offer),
    ).toMatchObject([
      { mode: "chat", context: "fresh", turnId: offeringTurnId },
      { mode: "code", context: "fork", turnId: offeringTurnId },
    ]);
  });

  it("takes no target, and refuses a model that keeps offering past the open limit", async () => {
    const store = storeOn(openConnection());
    const tools = toolsFor(store, "work");
    expect(tools.definitions[0]?.inputSchema).not.toHaveProperty("properties.target");
    for (const target of ["new-worktree", "new-thread"]) {
      const named = await tools.execute({
        name: "octant_offer_side_task",
        inputJson: JSON.stringify({ ...offer, target }),
      });
      expect(named).toMatchObject({
        isError: true,
        result: { status: "refused", message: expect.stringContaining("takes no target") },
      });
    }
    const notAnObject = await tools.execute({ name: "octant_offer_side_task", inputJson: '"x"' });
    expect(notAnObject).toMatchObject({
      isError: true,
      result: { message: expect.stringContaining("must be an object") },
    });
    expect(store.read(threadId).tasks).toEqual([]);

    for (let index = 0; index < MAX_OPEN_SIDE_TASKS; index += 1) {
      await tools.execute({ name: "octant_offer_side_task", inputJson: JSON.stringify(offer) });
    }
    const past = await tools.execute({
      name: "octant_offer_side_task",
      inputJson: JSON.stringify(offer),
    });
    expect(past).toMatchObject({ isError: true });
    expect(store.read(threadId).tasks).toHaveLength(MAX_OPEN_SIDE_TASKS);
  });

  describe("what the tool tells the model", () => {
    it.each([
      ["chat", "An agent here only reads and researches; it changes nothing."],
      ["work", "An agent here works in this thread's Project folder."],
      ["code", "An agent here works in its own worktree from the last commit."],
    ] as const)("says in %s what an agent of the thread can do", (mode, reach) => {
      const definition = sideTaskDefinition(mode, false);
      expect(definition.description).toContain(reach);
      expect(definition.description).toContain(
        "chooses whether an agent of this thread runs it or this thread does it",
      );
      expect(definition.description).toContain("Do not wait for that answer");
      expect(definition.description).toContain("comes back to this thread as a child result");
      expect(definition.description).toContain("The prompt must stand alone");
      expect(definition.description).toContain('"fork" adds a recent excerpt');
      // Nothing left of a start that made a thread, and no word for the
      // person's choice that the card does not use.
      expect(definition.description).not.toMatch(/new thread|new-thread|new-worktree|subagent/i);
      expect(definition.inputSchema).not.toHaveProperty("properties.target");
      expect(definition.inputSchema).toMatchObject({
        properties: { context: { enum: ["fresh", "fork"] } },
        required: ["title", "reason", "prompt"],
      });
    });

    it("gives the planner the board as its only target", () => {
      const definition = sideTaskDefinition("code", true);
      expect(definition.inputSchema).toMatchObject({
        properties: { target: { enum: ["board"] } },
      });
      expect(definition.description).toContain('use target "board"');
    });

    it("answers an offer by telling the model not to wait or do the work itself", async () => {
      const answer = await toolsFor(storeOn(openConnection()), "chat").execute({
        name: "octant_offer_side_task",
        inputJson: JSON.stringify(offer),
      });
      expect(answer).toMatchObject({
        result: {
          status: "offered",
          message: expect.stringContaining("Do not wait for the answer or do this work here"),
        },
      });
    });
  });

  describe("starting a side task as an agent of the offering thread", () => {
    it("admits one agent with the title and prompt as its task, and journals the start", async () => {
      const connection = openConnection();
      const journaled: string[] = [];
      const store = storeOn(connection, (events) => {
        journaled.push(...events.map((event) => event.eventName));
      });
      const sideTaskId = await offered(store, "code");
      const host = agentHost();

      const started = await startSideTask(startDependencies(store, host), {
        threadId,
        windowId,
        sideTaskId,
      });

      expect(started).toEqual({
        kind: "side-task-agent-started",
        sideTaskId,
        threadId,
        runId: agentRunId(1),
        title: offer.title,
        startedWith: "fresh",
      });
      expect(host.startAgent).toHaveBeenCalledExactlyOnceWith({
        windowId,
        offer: expect.objectContaining({ id: sideTaskId, mode: "code", projectId }),
        task: `${offer.title}\n\n${offer.prompt}`,
        includeConversation: false,
        allowOutsideContent: false,
      });
      expect(journaled).toEqual(["side-task-offered@1", "side-task-agent-started@1"]);
      for (const read of [store, storeOn(connection)]) {
        const [task] = read.read(threadId).tasks;
        expect(task).toMatchObject({
          status: "started",
          startedRunId: agentRunId(1),
          startedWith: "fresh",
          settledAt: now,
        });
        // No thread was created, so the receipt names none.
        expect(task?.startedThreadId).toBeUndefined();
        expect(read.startedChildrenOf(threadId)).toEqual([]);
      }
    });

    it("answers a repeated start with the run the first one made", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offered(store);
      const host = agentHost();
      const dependencies = startDependencies(store, host);
      const first = await startSideTask(dependencies, { threadId, windowId, sideTaskId });

      expect(await startSideTask(dependencies, { threadId, windowId, sideTaskId })).toEqual(first);
      // The receipt alone answers once the host no longer holds the run.
      expect(
        await startSideTask(startDependencies(storeOn(connection)), {
          threadId,
          windowId,
          sideTaskId,
        }),
      ).toEqual(first);
      expect(host.startAgent).toHaveBeenCalledTimes(1);
    });

    it("sends the prompt alone when it leaves no room for the title", () => {
      const long = "x".repeat(MAX_SIDE_TASK_PROMPT_LENGTH);
      expect(sideTaskAgentTask({ title: offer.title, prompt: long })).toBe(long);
      const fits = "x".repeat(MAX_SIDE_TASK_PROMPT_LENGTH - offer.title.length - 2);
      expect(sideTaskAgentTask({ title: offer.title, prompt: fits })).toBe(
        `${offer.title}\n\n${fits}`,
      );
    });

    it("leaves the offer open with a sentence the person can act on when the agent cannot start", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offered(store);
      const startAgent = vi.fn<SideTaskStartDependencies["startAgent"]>(async () => ({
        kind: "refused",
        reason: "unavailable",
        message: "Agents are turned off. Turn them on in Settings, or do it here.",
      }));

      expect(
        await startSideTask(startDependencies(store, { startAgent }), {
          threadId,
          windowId,
          sideTaskId,
        }),
      ).toEqual({
        kind: "side-task-refused",
        sideTaskId,
        reason: "target-unavailable",
        message: "Agents are turned off. Turn them on in Settings, or do it here.",
      });
      // A host that fails outright, or says nothing usable, still answers in words.
      for (const failing of [
        vi.fn<SideTaskStartDependencies["startAgent"]>(async () => {
          throw new Error("admission unavailable");
        }),
        vi.fn<SideTaskStartDependencies["startAgent"]>(async () => ({
          kind: "refused",
          reason: "unavailable",
          message: "x".repeat(513),
        })),
      ]) {
        expect(
          await startSideTask(startDependencies(store, { startAgent: failing }), {
            threadId,
            windowId,
            sideTaskId,
          }),
        ).toMatchObject({
          kind: "side-task-refused",
          reason: "target-unavailable",
          message: "An agent could not be started for this side task. Try again, or do it here.",
        });
      }
      expect(storeOn(connection).read(threadId).tasks[0]?.status).toBe("offered");
    });

    it("answers an outside-content refusal with the question, and starts once the person says yes", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const question = "Let this thread start agents?";
      const host = agentHost();
      const startAgent = vi.fn<SideTaskStartDependencies["startAgent"]>(async (input) =>
        input.allowOutsideContent
          ? host.startAgent(input)
          : { kind: "refused", reason: "outside-content", message: question },
      );
      const dependencies = startDependencies(store, { ...host, startAgent });

      expect(await startSideTask(dependencies, { threadId, windowId, sideTaskId })).toEqual({
        kind: "side-task-refused",
        sideTaskId,
        reason: "outside-content",
        message: question,
      });
      expect(store.read(threadId).tasks[0]?.status).toBe("offered");

      expect(
        await startSideTask(dependencies, {
          threadId,
          windowId,
          sideTaskId,
          allowOutsideContent: true,
        }),
      ).toMatchObject({ kind: "side-task-agent-started", runId: agentRunId(1) });
      expect(startAgent.mock.calls.map(([input]) => input.allowOutsideContent)).toEqual([
        false,
        true,
      ]);
    });

    it("settles the offer as started when the start failed after its run was admitted", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const host = agentHost();
      const startAgent = vi.fn<SideTaskStartDependencies["startAgent"]>(async (input) => {
        await host.startAgent(input);
        return { kind: "refused", reason: "unavailable", message: "The agent did not launch." };
      });

      expect(
        await startSideTask(startDependencies(store, { ...host, startAgent }), {
          threadId,
          windowId,
          sideTaskId,
        }),
      ).toMatchObject({ kind: "side-task-agent-started", runId: agentRunId(1) });
      expect(store.read(threadId).tasks[0]).toMatchObject({
        status: "started",
        startedRunId: agentRunId(1),
      });
    });

    describe("an offer whose run already exists", () => {
      async function admittedButNotJournaled() {
        const connection = openConnection();
        const store = storeOn(connection);
        const sideTaskId = await offered(store, "work", { context: "fork" });
        const host = agentHost();
        host.runs.set(sideTaskId, { runId: agentRunId(7), startedWith: "fork" });
        const startAgent = vi.fn<SideTaskStartDependencies["startAgent"]>();
        const continueHere = vi.fn<SideTaskStartDependencies["continueHere"]>();
        return {
          connection,
          store,
          sideTaskId,
          dependencies: startDependencies(store, { ...host, startAgent, continueHere }),
          startAgent,
          continueHere,
        };
      }
      const settledAsStarted = {
        status: "started",
        startedRunId: agentRunId(7),
        startedWith: "fork",
      };

      it("is answered by a start with that run, which starts no second agent", async () => {
        const { connection, store, sideTaskId, dependencies, startAgent } =
          await admittedButNotJournaled();
        expect(
          await startSideTask(dependencies, { threadId, windowId, sideTaskId, context: "fresh" }),
        ).toEqual({
          kind: "side-task-agent-started",
          sideTaskId,
          threadId,
          runId: agentRunId(7),
          title: offer.title,
          startedWith: "fork",
        });
        expect(startAgent).not.toHaveBeenCalled();
        expect(store.read(threadId).tasks[0]).toMatchObject(settledAsStarted);
        expect(storeOn(connection).read(threadId).tasks[0]).toMatchObject(settledAsStarted);
      });

      it("is not done here as well", async () => {
        const { store, sideTaskId, dependencies, continueHere } = await admittedButNotJournaled();
        expect(
          await continueSideTaskHere(dependencies, { threadId, windowId, sideTaskId }),
        ).toMatchObject({ kind: "side-task-refused", reason: "already-settled" });
        expect(continueHere).not.toHaveBeenCalled();
        expect(store.read(threadId).tasks[0]).toMatchObject(settledAsStarted);
      });

      it("is not dismissed", async () => {
        const { store, sideTaskId, dependencies } = await admittedButNotJournaled();
        expect(dismissSideTask(dependencies, { threadId, sideTaskId })).toMatchObject({
          kind: "side-task-refused",
          reason: "already-settled",
        });
        expect(store.read(threadId).tasks[0]).toMatchObject(settledAsStarted);
      });

      it("is still found on the next action when its start could not be journaled", async () => {
        const connection = openConnection();
        let journalDown = true;
        const store = storeOn(connection, (events) => {
          if (
            journalDown &&
            events.some((event) => event.eventName === "side-task-agent-started@1")
          )
            throw new Error("Journal unavailable");
        });
        const sideTaskId = await offered(store);
        const host = agentHost();
        const dependencies = startDependencies(store, host);

        expect(await startSideTask(dependencies, { threadId, windowId, sideTaskId })).toMatchObject(
          { kind: "side-task-agent-started", runId: agentRunId(1) },
        );
        expect(store.read(threadId).tasks[0]?.status).toBe("offered");

        journalDown = false;
        expect(dismissSideTask(dependencies, { threadId, sideTaskId })).toMatchObject({
          kind: "side-task-refused",
          reason: "already-settled",
        });
        expect(storeOn(connection).read(threadId).tasks[0]).toMatchObject({
          status: "started",
          startedRunId: agentRunId(1),
        });
        expect(host.startAgent).toHaveBeenCalledTimes(1);
      });
    });

    it("refuses a dismissal and a second start while the same side task is being started", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const host = agentHost();
      let dismissal: unknown;
      let second: unknown;
      const startAgent = vi.fn<SideTaskStartDependencies["startAgent"]>(async (input) => {
        dismissal = dismissSideTask(dependencies, { threadId, sideTaskId });
        second = await startSideTask(dependencies, { threadId, windowId, sideTaskId });
        return host.startAgent(input);
      });
      const dependencies = startDependencies(store, { ...host, startAgent });

      const result = await startSideTask(dependencies, { threadId, windowId, sideTaskId });

      expect(dismissal).toMatchObject({ kind: "side-task-refused", reason: "already-settled" });
      expect(second).toMatchObject({ kind: "side-task-refused", reason: "already-settled" });
      expect(result).toMatchObject({ kind: "side-task-agent-started" });
      expect(startAgent).toHaveBeenCalledTimes(1);
      expect(store.read(threadId).tasks[0]?.status).toBe("started");
    });

    it("refuses an offer the thread does not hold, and one that was dismissed", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const host = agentHost();
      const dependencies = startDependencies(store, host);
      expect(
        await startSideTask(dependencies, { threadId: otherThreadId, windowId, sideTaskId }),
      ).toMatchObject({ kind: "side-task-refused", reason: "not-found" });
      expect(dismissSideTask(dependencies, { threadId, sideTaskId })).toMatchObject({
        kind: "side-task-dismissed",
      });
      expect(await startSideTask(dependencies, { threadId, windowId, sideTaskId })).toMatchObject({
        kind: "side-task-refused",
        reason: "already-settled",
      });
      expect(host.startAgent).not.toHaveBeenCalled();
    });
  });

  describe("including the conversation", () => {
    function turns(state: "running" | "ended"): SideTaskTurnReaders {
      const active = state === "running";
      return {
        folderlessTurns: () => [
          { id: offeringTurnId, attempts: [{ outcome: active ? "streaming" : "completed" }] },
        ],
        folderTurns: () => [{ turnId: offeringTurnId, status: active ? "running" : "completed" }],
        checkoutTurns: () => [
          { operationId: offeringTurnId, status: active ? "incomplete" : "completed" },
        ],
      };
    }

    it.each(["chat", "work", "code"] as const)(
      "waits for a %s offering reply to finish, starting nothing until then",
      async (mode) => {
        const store = storeOn(openConnection());
        const sideTaskId = await offered(store, mode, { context: "fork" });
        const host = agentHost();
        const start = (state: "running" | "ended") =>
          startSideTask(
            startDependencies(store, {
              ...host,
              offeringTurn: (input) => offeringTurnStanding(turns(state), input),
            }),
            { threadId, windowId, sideTaskId },
          );

        expect(await start("running")).toMatchObject({
          kind: "side-task-refused",
          reason: "turn-running",
        });
        expect(host.startAgent).not.toHaveBeenCalled();
        expect(store.read(threadId).tasks.at(-1)?.status).toBe("offered");

        expect(await start("ended")).toMatchObject({
          kind: "side-task-agent-started",
          startedWith: "fork",
        });
        expect(host.startAgent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ includeConversation: true }),
        );
        expect(store.read(threadId).tasks.at(-1)).toMatchObject({
          status: "started",
          startedWith: "fork",
        });
      },
    );

    it("starts without the conversation while the reply runs, when the person chooses so", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store, "chat", { context: "fork" });
      const host = agentHost();

      const result = await startSideTask(
        startDependencies(store, {
          ...host,
          offeringTurn: (input) => offeringTurnStanding(turns("running"), input),
        }),
        { threadId, windowId, sideTaskId, context: "fresh" },
      );

      expect(result).toMatchObject({ kind: "side-task-agent-started", startedWith: "fresh" });
      expect(host.startAgent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ includeConversation: false }),
      );
    });

    it("includes it for an offer that names no turn, and for one whose turn is gone", async () => {
      const store = storeOn(openConnection());
      await createSideTaskTools({
        store,
        threadId,
        mode: "chat",
        suggestedBy: claude,
        uuid: uuidFactory(),
        clock: () => now,
      }).execute({ name: "octant_offer_side_task", inputJson: JSON.stringify(offer) });
      const unnamed = String(store.read(threadId).tasks[0]?.offer.id);
      const host = agentHost();
      const offeringTurn = vi.fn<SideTaskStartDependencies["offeringTurn"]>(() => "running");

      expect(
        await startSideTask(startDependencies(store, { ...host, offeringTurn }), {
          threadId,
          windowId,
          sideTaskId: unnamed,
          context: "fork",
        }),
      ).toMatchObject({ kind: "side-task-agent-started", startedWith: "fork" });
      expect(offeringTurn).not.toHaveBeenCalled();

      const gone = await offered(store, "work");
      expect(
        await startSideTask(
          startDependencies(store, {
            ...host,
            offeringTurn: (input) =>
              offeringTurnStanding({ ...turns("ended"), folderTurns: () => [] }, input),
          }),
          { threadId, windowId, sideTaskId: gone, context: "fork" },
        ),
      ).toMatchObject({ kind: "side-task-agent-started", startedWith: "fork" });
    });

    it("does not hold a start back for a later turn that is running in the thread", () => {
      const later = "00000000-0000-4000-8000-0000000000c2";
      const readers: SideTaskTurnReaders = {
        folderlessTurns: () => [
          { id: offeringTurnId, attempts: [{ outcome: "failed" }, { outcome: "completed" }] },
          { id: later, attempts: [{ outcome: "streaming" }] },
        ],
        folderTurns: () => [
          { turnId: offeringTurnId, status: "completed" },
          { turnId: later, status: "running" },
        ],
        checkoutTurns: () => [
          { operationId: offeringTurnId, status: "completed" },
          { operationId: later, status: "incomplete" },
        ],
      };
      for (const mode of ["chat", "work", "code"] as const) {
        expect(offeringTurnStanding(readers, { mode, threadId, turnId: offeringTurnId })).toBe(
          "settled",
        );
        expect(offeringTurnStanding(readers, { mode, threadId, turnId: later })).toBe("running");
        expect(offeringTurnStanding(readers, { mode, threadId, turnId: "no-such-turn" })).toBe(
          "not-found",
        );
      }
      // A Chat reply parked on the person has not finished; a Code history
      // too long to read cannot say, and holds nothing.
      expect(
        offeringTurnStanding(
          {
            ...readers,
            folderlessTurns: () => [{ id: offeringTurnId, attempts: [{ outcome: "waiting" }] }],
          },
          { mode: "chat", threadId, turnId: offeringTurnId },
        ),
      ).toBe("running");
      expect(
        offeringTurnStanding(
          { ...readers, checkoutTurns: () => undefined },
          { mode: "code", threadId, turnId: offeringTurnId },
        ),
      ).toBe("settled");
    });

    it("counts a folder thread's reply a usage limit stopped as finished, and one that waits on the person as not", () => {
      const waiting = { turnId: offeringTurnId, status: "waiting" } as const;
      const standing = (turn: ReturnType<SideTaskTurnReaders["folderTurns"]>[number]) =>
        offeringTurnStanding(
          { ...turns("ended"), folderTurns: () => [turn] },
          { mode: "work", threadId, turnId: offeringTurnId },
        );

      expect(
        standing({
          ...waiting,
          failure: {
            category: "rate-limited",
            message: "Usage limit reached.",
            usageLimit: { kind: "exhausted" },
          },
        }),
      ).toBe("settled");
      expect(standing(waiting)).toBe("running");
    });
  });

  describe("the journal of both kinds of start", () => {
    it("replays a start that created a thread beside one that started an agent", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const child = "00000000-0000-4000-8000-000000000095";
      const ids = [
        "bbbbbbbb-bbbb-4bbb-8bbb-000000000001",
        "bbbbbbbb-bbbb-4bbb-8bbb-000000000002",
        "bbbbbbbb-bbbb-4bbb-8bbb-000000000003",
      ] as const;
      // Offers as they were journaled while a start created a thread: a
      // target, and no context or turn.
      for (const id of ids) {
        store.offer({
          id: id as never,
          threadId,
          mode: "chat",
          suggestedBy: claude as never,
          title: offer.title,
          reason: offer.reason,
          prompt: offer.prompt,
          target: "new-thread",
          offeredAt: now as never,
        });
      }
      store.settle(threadId, {
        kind: "started",
        payload: {
          sideTaskId: ids[0] as never,
          startedThreadId: child as never,
          startedAt: now as never,
        },
      });
      const host = agentHost();
      await startSideTask(startDependencies(store, host), {
        threadId,
        windowId,
        sideTaskId: ids[1],
      });
      store.settle(threadId, {
        kind: "continued-here",
        payload: { sideTaskId: ids[2] as never, delivery: "queued", continuedAt: now as never },
      });

      const restarted = storeOn(connection);
      expect(restarted.read(threadId)).toEqual(store.read(threadId));
      const [asThread, asAgent, continued] = restarted.read(threadId).tasks;
      expect(asThread).toMatchObject({
        status: "started",
        startedThreadId: child,
        startedWith: "fresh",
        offer: { target: "new-thread" },
      });
      expect(asThread?.startedRunId).toBeUndefined();
      expect(asThread?.offer.context).toBeUndefined();
      expect(asAgent).toMatchObject({ status: "started", startedRunId: agentRunId(1) });
      expect(asAgent?.startedThreadId).toBeUndefined();
      expect(continued).toMatchObject({ status: "continued-here", continuedDelivery: "queued" });

      // The thread keeps its parent link and its reports; the agent has neither.
      expect(restarted.startedChildrenOf(threadId)).toMatchObject([
        { childThreadId: child, offer: { title: offer.title } },
      ]);
      expect(restarted.startedChildOf(threadId, ids[0])).toBe(child);
      expect(restarted.startedChildOf(threadId, ids[1])).toBeUndefined();
      expect(restarted.startedOfferFor(threadId, child)).toMatchObject({ title: offer.title });
    });

    it("names the offer an agent run was started from, and none for a delegated run", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offered(store);
      const run = (id: string, requestId: string, parentThreadId = threadId) =>
        ({ id, requestId, parentThreadId }) as never;
      const delegated = "dddddddd-dddd-4ddd-8ddd-000000000001";

      // The run is admitted before its start is journaled: its request id
      // already names the open offer.
      expect(store.offerOfAgentRun(run(agentRunId(1), sideTaskId))).toMatchObject({
        title: offer.title,
      });
      expect(store.offerOfAgentRun(run(agentRunId(1), sideTaskId, otherThreadId))).toBeUndefined();
      expect(store.offerOfAgentRun(run(agentRunId(2), delegated))).toBeUndefined();

      await startSideTask(startDependencies(store, agentHost()), {
        threadId,
        windowId,
        sideTaskId,
      });
      for (const read of [store, storeOn(connection)]) {
        expect(read.offerOfAgentRun(run(agentRunId(1), sideTaskId))).toMatchObject({
          title: offer.title,
        });
        // Named by the run once started, so another run cannot borrow the offer.
        expect(read.offerOfAgentRun(run(agentRunId(2), sideTaskId))).toBeUndefined();
        expect(read.offerOfAgentRun(run(agentRunId(1), sideTaskId, otherThreadId))).toBeUndefined();
      }
    });

    it("keeps a started receipt after newer offers push settled ones out, whichever kind started it", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const child = "00000000-0000-4000-8000-0000000000e1";
      const host = agentHost();
      const dependencies = startDependencies(store, host);
      startedAsThread(store, await offered(store), child);
      const agentTask = await offered(store);
      await startSideTask(dependencies, { threadId, windowId, sideTaskId: agentTask });

      // Enough later offers, each dismissed on arrival, to fill the capped view.
      for (let index = 0; index < 12; index += 1) {
        const newest = await offered(store, "chat", { title: `${offer.title} ${index}` });
        dismissSideTask(dependencies, { threadId, sideTaskId: newest });
      }
      const tasks = store.read(threadId).tasks;
      expect(tasks.some((task) => task.startedThreadId === child)).toBe(true);
      expect(tasks.some((task) => task.startedRunId === agentRunId(1))).toBe(true);
      expect(tasks.filter((task) => task.status === "dismissed")).toHaveLength(
        MAX_SIDE_TASK_VIEW_ENTRIES,
      );
      expect(storeOn(connection).read(threadId)).toEqual(store.read(threadId));

      // A restart replays the same indexes rather than rereading the capped view.
      for (const read of [store, storeOn(connection)]) {
        expect(read.startedOfferFor(threadId, child)).toMatchObject({
          title: offer.title,
          mode: "chat",
        });
        expect(read.startedOfferFor(otherThreadId, child)).toBeUndefined();
        expect(read.startedChildrenOf(threadId)).toMatchObject([
          { childThreadId: child, offer: { title: offer.title } },
        ]);
        expect(read.startedChildrenOf(otherThreadId)).toEqual([]);
      }
    });

    it("keeps the receipt of the latest start, however old its offer is, across both kinds", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const host = agentHost();
      const dependencies = startDependencies(store, host);
      const oldest = await offered(store);
      const firstChild = "00000000-0000-4000-8000-000000000900";
      startedAsThread(store, await offered(store), firstChild);
      for (let index = 1; index < MAX_STARTED_SIDE_TASK_RECEIPTS; index += 1) {
        await startSideTask(dependencies, { threadId, windowId, sideTaskId: await offered(store) });
      }
      await startSideTask(dependencies, { threadId, windowId, sideTaskId: oldest });
      const late = host.runs.get(oldest)?.runId;

      for (const read of [store, storeOn(connection)]) {
        const started = read.read(threadId).tasks.filter((task) => task.status === "started");
        expect(started).toHaveLength(MAX_STARTED_SIDE_TASK_RECEIPTS);
        expect(started.some((task) => task.startedRunId === late)).toBe(true);
        // The earliest start gave way, though its offer is newer than the latest's.
        expect(started.some((task) => task.startedThreadId === firstChild)).toBe(false);
        // Its thread still reports, so the index keeps what the view dropped.
        expect(read.startedOfferFor(threadId, firstChild)).toMatchObject({ title: offer.title });
      }
    });
  });

  describe("doing a side task here", () => {
    it.each(["sent", "queued"] as const)(
      "never repeats a %s delivery whose receipt could not be journaled, including after restart",
      async (delivery) => {
        const connection = openConnection();
        const store = storeOn(connection, (events) => {
          if (
            events.some(
              (event) =>
                event.eventName === "side-task-continued-here@1" &&
                typeof event.payload === "object" &&
                event.payload !== null &&
                "delivery" in event.payload &&
                event.payload.delivery === delivery,
            )
          )
            throw new Error("Receipt journal unavailable");
        });
        const sideTaskId = await offeredHere(store);
        const continueHere = vi.fn(async () => ({ kind: delivery }));
        const input = { threadId, windowId, sideTaskId };

        expect(
          await continueSideTaskHere(startDependencies(store, { continueHere }), input),
        ).toMatchObject({ delivery: "unconfirmed" });
        expect(store.read(threadId).tasks[0]).toMatchObject({
          status: "continued-here",
          continuedDelivery: "unconfirmed",
        });
        await continueSideTaskHere(startDependencies(store, { continueHere }), input);
        const restarted = storeOn(connection);
        expect(restarted.read(threadId).tasks[0]).toMatchObject({
          status: "continued-here",
          continuedDelivery: "unconfirmed",
        });
        await continueSideTaskHere(startDependencies(restarted, { continueHere }), input);
        expect(continueHere).toHaveBeenCalledTimes(1);
      },
    );

    it("dispatches nothing unless it can durably claim the offer first", async () => {
      const store = storeOn(openConnection(), (events) => {
        if (events.some((event) => event.eventName === "side-task-continued-here@1"))
          throw new Error("Journal unavailable");
      });
      const sideTaskId = await offeredHere(store);
      const continueHere = vi.fn(async () => ({ kind: "sent" as const }));
      const result = await continueSideTaskHere(startDependencies(store, { continueHere }), {
        threadId,
        windowId,
        sideTaskId,
      });
      expect(result).toMatchObject({ kind: "side-task-refused" });
      expect(continueHere).not.toHaveBeenCalled();
      expect(store.read(threadId).tasks[0]?.status).toBe("offered");
    });

    it("keeps thrown delivery uncertain after restart instead of offering a retry", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offeredHere(store);
      const continueHere = vi.fn(async () => {
        throw new Error("Delivery response lost");
      });
      const input = { threadId, windowId, sideTaskId };
      expect(
        await continueSideTaskHere(startDependencies(store, { continueHere }), input),
      ).toMatchObject({ delivery: "unconfirmed" });
      await continueSideTaskHere(startDependencies(storeOn(connection), { continueHere }), input);
      expect(continueHere).toHaveBeenCalledTimes(1);
    });

    function queueFake(standing: "idle" | "active" | "unconfirmed" | "unavailable") {
      const snapshot = {
        scope: { mode: "chat", threadId },
        version: 3,
        paused: false,
        items: [],
      };
      return {
        withTurnStanding: vi.fn(
          async (_windowId, _scope, act, _intent?: "read" | "dispatch") => await act(standing),
        ),
        read: vi.fn(async () => ({ status: "ready" as const, snapshot }) as never),
        execute: vi.fn(
          async (_windowId, command: { readonly requestId: string }) =>
            ({ status: "applied", requestId: command.requestId, snapshot }) as never,
        ),
      };
    }

    async function offeredHere(store: SideTaskStore) {
      await toolsFor(store, "chat").execute({
        name: "octant_offer_side_task",
        inputJson: JSON.stringify(offer),
      });
      return String(store.read(threadId).tasks[0]?.offer.id);
    }

    it("sends the prompt as the idle thread's next turn and journals it as sent", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offeredHere(store);
      const queue = queueFake("idle");
      const sendTurn = vi.fn(async () => true);

      const result = await continueSideTaskHere(
        startDependencies(store, {
          continueHere: (input) =>
            continueInThread({ queue, sendTurn, uuid: uuidFactory() }, input),
        }),
        { threadId, windowId, sideTaskId },
      );

      expect(result).toEqual({
        kind: "side-task-continued-here",
        sideTaskId,
        threadId,
        delivery: "sent",
      });
      expect(sendTurn).toHaveBeenCalledWith({
        windowId,
        mode: "chat",
        threadId,
        prompt: offer.prompt,
        sender: offeredBy,
      });
      expect(queue.execute).not.toHaveBeenCalled();
      // Asked as a sender, so a thread that takes no new message reads unavailable.
      expect(queue.withTurnStanding.mock.calls[0]?.[3]).toBe("dispatch");
      expect(storeOn(connection).read(threadId).tasks[0]).toMatchObject({
        status: "continued-here",
        continuedDelivery: "sent",
      });
    });

    it("queues the prompt behind a running turn and journals it as queued", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offeredHere(store);
      const queue = queueFake("active");
      const sendTurn = vi.fn(async () => true);

      const result = await continueSideTaskHere(
        startDependencies(store, {
          continueHere: (input) =>
            continueInThread({ queue, sendTurn, uuid: uuidFactory() }, input),
        }),
        { threadId, windowId, sideTaskId },
      );

      expect(result).toMatchObject({ kind: "side-task-continued-here", delivery: "queued" });
      expect(sendTurn).not.toHaveBeenCalled();
      expect(queue.execute).toHaveBeenCalledWith(
        windowId,
        expect.objectContaining({
          kind: "enqueue",
          expectedVersion: 3,
          payload: { mode: "chat", prompt: offer.prompt },
        }),
        offeredBy,
      );
      expect(store.read(threadId).tasks[0]?.continuedDelivery).toBe("queued");
    });

    it("sends nothing to a thread whose last message may not have gone out, and keeps the card open", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offeredHere(store);
      const queue = queueFake("unconfirmed");
      const sendTurn = vi.fn(async () => true);

      const result = await continueSideTaskHere(
        startDependencies(store, {
          continueHere: (input) =>
            continueInThread({ queue, sendTurn, uuid: uuidFactory() }, input),
        }),
        { threadId, windowId, sideTaskId },
      );

      expect(result).toMatchObject({ kind: "side-task-refused", reason: "target-unavailable" });
      expect(sendTurn).not.toHaveBeenCalled();
      expect(queue.execute).not.toHaveBeenCalled();
      expect(store.read(threadId).tasks[0]?.status).toBe("offered");
      expect(storeOn(connection).read(threadId).tasks[0]?.status).toBe("offered");
    });

    it("does not offer another send when an idle-thread delivery returned no confirmation", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offeredHere(store);
      const queue = queueFake("idle");
      const sendTurn = vi.fn(async () => false);
      const dependencies = startDependencies(store, {
        continueHere: (input) => continueInThread({ queue, sendTurn, uuid: uuidFactory() }, input),
      });
      const input = { threadId, windowId, sideTaskId };
      expect(await continueSideTaskHere(dependencies, input)).toMatchObject({
        delivery: "unconfirmed",
      });
      await continueSideTaskHere(dependencies, input);
      expect(sendTurn).toHaveBeenCalledTimes(1);
      expect(queue.execute).not.toHaveBeenCalled();
    });

    it("refuses a window the offering thread does not authorize before sending anything", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offeredHere(store);
      const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
      const windowAuthorityStore = new WindowAuthorityStore();
      windowAuthorityStore.register({ windowId: windowId as WindowId, capability, now: 0 });
      const continueHere = vi.fn(async () => ({ kind: "sent" as const }));
      let authorized = false;
      const route = createSideTaskRouteHandler({
        ...startDependencies(store, { continueHere }),
        store,
        windowAuthorityStore,
        authorizeThread: () => authorized,
        now: () => 1,
      });
      const post = () =>
        route(
          new Request(`http://127.0.0.1/api/side-tasks/${threadId}/continue`, {
            method: "POST",
            headers: { "x-octant-window-capability": capability },
            body: JSON.stringify({ sideTaskId, confirmed: true }),
          }),
        );

      expect((await post())?.status).toBe(403);
      expect(continueHere).not.toHaveBeenCalled();

      authorized = true;
      const response = await post();
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({
        kind: "side-task-continued-here",
        delivery: "sent",
      });
    });
  });

  describe("starting over the route", () => {
    it("starts nothing for a window the offering thread does not authorize", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const host = agentHost();
      let authorized = false;
      const { post } = routeOn(store, host, () => authorized);

      expect((await post("start", { sideTaskId, confirmed: true }))?.status).toBe(403);
      expect(host.startAgent).not.toHaveBeenCalled();

      authorized = true;
      const response = await post("start", { sideTaskId, confirmed: true });
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual({
        kind: "side-task-agent-started",
        sideTaskId,
        threadId,
        runId: agentRunId(1),
        title: offer.title,
        startedWith: "fresh",
      });
      expect(host.startAgent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ windowId, allowOutsideContent: false }),
      );
    });

    it("requires the explicit confirmation, and takes the yes to outside content only as its own field", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const question = "Let this thread start agents?";
      const host = agentHost();
      const startAgent = vi.fn<SideTaskStartDependencies["startAgent"]>(async (input) =>
        input.allowOutsideContent
          ? host.startAgent(input)
          : { kind: "refused", reason: "outside-content", message: question },
      );
      const { post } = routeOn(store, { ...host, startAgent });

      expect((await post("start", { sideTaskId }))?.status).toBe(400);
      expect(
        (await post("start", { sideTaskId, confirmed: true, allowOutsideContent: false }))?.status,
      ).toBe(400);
      expect(startAgent).not.toHaveBeenCalled();

      // A refusal the card shows is a conflict, never a denial of the window.
      const refusedStart = await post("start", { sideTaskId, confirmed: true, context: "fresh" });
      expect(refusedStart?.status).toBe(409);
      expect(await refusedStart?.json()).toEqual({
        kind: "side-task-refused",
        sideTaskId,
        reason: "outside-content",
        message: question,
      });

      const allowed = await post("start", {
        sideTaskId,
        confirmed: true,
        allowOutsideContent: true,
      });
      expect(allowed?.status).toBe(200);
      expect(await allowed?.json()).toMatchObject({ kind: "side-task-agent-started" });
      expect(startAgent.mock.calls.map(([input]) => input.allowOutsideContent)).toEqual([
        false,
        true,
      ]);
    });

    it("answers a refused start with a conflict and its sentence, and an unknown offer as not found", async () => {
      const store = storeOn(openConnection());
      const sideTaskId = await offered(store);
      const { post } = routeOn(store, {
        startAgent: async () => ({
          kind: "refused",
          reason: "unavailable",
          message: "This thread is paused, so it starts no agent. Resume it, then start again.",
        }),
      });

      const refusedStart = await post("start", { sideTaskId, confirmed: true });
      expect(refusedStart?.status).toBe(409);
      expect(await refusedStart?.json()).toMatchObject({
        kind: "side-task-refused",
        reason: "target-unavailable",
        message: "This thread is paused, so it starts no agent. Resume it, then start again.",
      });
      const unknown = await post("start", {
        sideTaskId: "bbbbbbbb-bbbb-4bbb-8bbb-0000000000aa",
        confirmed: true,
      });
      expect(unknown?.status).toBe(404);
    });
  });

  describe("reading a thread's side tasks", () => {
    type ReadTask = Record<string, unknown>;

    async function tasksOf(response: Response | undefined): Promise<ReadonlyArray<ReadTask>> {
      if (response === undefined) throw new Error("The route did not answer.");
      const body = (await response.json()) as {
        readonly sideTasks: { readonly tasks: ReadonlyArray<ReadTask> };
      };
      return body.sideTasks.tasks;
    }

    it("reads a started agent's run state and result delivery now, and journals neither", async () => {
      const connection = openConnection();
      const store = storeOn(connection);
      const sideTaskId = await offered(store);
      await startSideTask(startDependencies(store, agentHost()), {
        threadId,
        windowId,
        sideTaskId,
      });
      let state: SideTaskAgentState | undefined = { status: "running" };
      const agentState = vi.fn(() => state);
      const { read } = routeOn(store, { agentState });
      const firstTask = async () => (await tasksOf(await read()))[0];

      const running = await firstTask();
      expect(running).toMatchObject({
        status: "started",
        startedRunId: agentRunId(1),
        agentStatus: "running",
      });
      expect(running).not.toHaveProperty("agentResultDelivery");
      expect(agentState).toHaveBeenCalledWith({ threadId, runId: agentRunId(1) });

      state = { status: "completed", resultDelivery: "delivered" };
      expect(await firstTask()).toMatchObject({
        agentStatus: "completed",
        agentResultDelivery: "delivered",
      });

      // A run the host no longer holds leaves the receipt saying only that it started.
      state = undefined;
      const gone = await firstTask();
      expect(gone).toMatchObject({ status: "started", startedRunId: agentRunId(1) });
      expect(gone).not.toHaveProperty("agentStatus");
      expect(gone).not.toHaveProperty("agentResultDelivery");

      for (const stored of [store, storeOn(connection)]) {
        expect(stored.read(threadId).tasks[0]).not.toHaveProperty("agentStatus");
      }
    });

    it("reads a thread an older start created with its live state, beside an agent, and leaves others untouched", async () => {
      const store = storeOn(openConnection());
      const child = "00000000-0000-4000-8000-000000000092";
      startedAsThread(store, await offered(store), child);
      await startSideTask(startDependencies(store, agentHost()), {
        threadId,
        windowId,
        sideTaskId: await offered(store),
      });
      await offered(store);
      const childState = vi.fn(async () => "working" as const);
      const childStates = vi.fn(() => childState);
      const { read } = routeOn(store, {
        childStates,
        agentState: () => ({ status: "waiting" }),
      });

      const response = await read();
      expect(response?.status).toBe(200);
      const [asThread, asAgent, open] = await tasksOf(response);
      expect(asThread).toMatchObject({
        status: "started",
        startedThreadId: child,
        childState: "working",
      });
      expect(asThread).not.toHaveProperty("agentStatus");
      expect(asAgent).toMatchObject({ status: "started", agentStatus: "waiting" });
      expect(asAgent).not.toHaveProperty("childState");
      expect(asAgent).not.toHaveProperty("reporting");
      expect(open).toMatchObject({ status: "offered" });
      expect(open).not.toHaveProperty("agentStatus");
      expect(childStates).toHaveBeenCalledWith(windowId);
      expect(childState).toHaveBeenCalledExactlyOnceWith({ mode: "chat", threadId: child });

      // An unreadable child carries no state rather than a guessed one.
      const quiet = routeOn(store, { childStates: () => async () => undefined });
      expect((await tasksOf(await quiet.read()))[0]).not.toHaveProperty("childState");
    });

    it("shares one reader across the child threads a single read enriches", async () => {
      const store = storeOn(openConnection());
      const children = [
        "00000000-0000-4000-8000-000000000093",
        "00000000-0000-4000-8000-000000000094",
      ];
      for (const child of children) startedAsThread(store, await offered(store), child);
      const readThreads: string[] = [];
      const childStates = vi.fn(() => async (input: { readonly threadId: string }) => {
        readThreads.push(input.threadId);
        return "quiet" as const;
      });
      const { read } = routeOn(store, { childStates });

      expect((await read())?.status).toBe(200);
      expect(childStates).toHaveBeenCalledExactlyOnceWith(windowId);
      expect(readThreads).toEqual(children);
    });

    describe("the reporting switch on a thread an older start created", () => {
      const child = "00000000-0000-4000-8000-000000000093";

      async function startedThread() {
        const store = storeOn(openConnection());
        const sideTaskId = await offered(store);
        startedAsThread(store, sideTaskId, child);
        return { store, sideTaskId };
      }

      function reportingFake() {
        const switches = new Map<string, boolean>();
        return {
          switches,
          reports: {
            setReporting: (id: string, on: boolean) => {
              switches.set(id, on);
              return "set" as const;
            },
            reportingOn: (id: string) => switches.get(id) !== false,
          },
        };
      }

      it("refuses a window the offering thread does not authorize before switching anything", async () => {
        const { store, sideTaskId } = await startedThread();
        const { reports, switches } = reportingFake();
        const { post } = routeOn(store, { reports }, () => false);
        expect((await post("reporting", { sideTaskId, on: false }))?.status).toBe(403);
        expect(switches.size).toBe(0);
      });

      it("stops the thread's reports and reads the switch back on the receipt", async () => {
        const { store, sideTaskId } = await startedThread();
        const { reports, switches } = reportingFake();
        const { read, post } = routeOn(store, { reports });
        const reporting = async () => (await tasksOf(await read()))[0]?.reporting;

        const stopped = await post("reporting", { sideTaskId, on: false });
        expect(stopped?.status).toBe(200);
        expect(await stopped?.json()).toMatchObject({
          kind: "side-task-reporting",
          reporting: "stopped",
        });
        expect(switches.get(child)).toBe(false);
        expect(await reporting()).toBe("stopped");

        const resumed = await post("reporting", { sideTaskId, on: true });
        expect(await resumed?.json()).toMatchObject({
          kind: "side-task-reporting",
          reporting: "on",
        });
        expect(await reporting()).toBe("on");
      });

      it("reads the thread's state and its reporting switch together", async () => {
        const { store } = await startedThread();
        const { reports } = reportingFake();
        reports.setReporting(child, false);
        const state: SideTaskChildState = "attention";
        const { read } = routeOn(store, {
          reports,
          childStates: () => () => Promise.resolve(state),
        });
        expect((await tasksOf(await read()))[0]).toMatchObject({
          status: "started",
          startedThreadId: child,
          childState: "attention",
          reporting: "stopped",
        });
      });

      it("still switches a thread whose receipt aged out of even the started ones", async () => {
        const store = storeOn(openConnection());
        const children: string[] = [];
        for (let index = 0; index <= MAX_STARTED_SIDE_TASK_RECEIPTS; index += 1) {
          const started = `00000000-0000-4000-8000-${String(900 + index).padStart(12, "0")}`;
          children.push(started);
          startedAsThread(store, await offered(store), started);
        }
        const [first] = children;
        if (first === undefined) throw new Error("Expected a started child.");
        const firstOffer = store.startedOfferFor(threadId, first);
        expect(store.read(threadId).tasks.some((task) => task.startedThreadId === first)).toBe(
          false,
        );
        const { reports, switches } = reportingFake();
        const { post } = routeOn(store, { reports });
        const response = await post("reporting", { sideTaskId: firstOffer?.id, on: false });
        expect(response?.status).toBe(200);
        expect(switches.get(first)).toBe(false);
      });

      it("refuses the switch for a task that never started, and for one an agent runs", async () => {
        const store = storeOn(openConnection());
        const open = await offered(store);
        const asAgent = await offered(store);
        await startSideTask(startDependencies(store, agentHost()), {
          threadId,
          windowId,
          sideTaskId: asAgent,
        });
        const { reports, switches } = reportingFake();
        const { post } = routeOn(store, { reports });
        for (const sideTaskId of [open, asAgent]) {
          const response = await post("reporting", { sideTaskId, on: false });
          expect(response?.status).toBe(409);
          expect(await response?.json()).toMatchObject({ kind: "side-task-refused" });
        }
        expect(switches.size).toBe(0);
      });
    });
  });

  describe("the planner's offer to the Project board", () => {
    function plannerTools(
      options: {
        readonly designated?: boolean;
        readonly toolConstraints?: ReadonlyArray<string>;
        readonly propose?: CodePlannerToolPort["propose"];
      } = {},
    ) {
      const store = storeOn(openConnection());
      let designated = options.designated ?? true;
      const propose = vi.fn<CodePlannerToolPort["propose"]>(
        options.propose ??
          (async (_windowId, _threadId, draft) => ({
            status: "proposed",
            proposal: {
              id: "a0000000-0000-4000-8000-000000000001",
              title: draft.title,
              status: "pending",
            } as never,
          })),
      );
      const tools = createSideTaskTools({
        store,
        threadId,
        mode: "code",
        projectId,
        suggestedBy: claude,
        uuid: uuidFactory(),
        clock: () => now,
        planner: {
          port: {
            isPlannerThread: () => designated,
            board: async () => {
              throw new Error("A board offer never reads the board.");
            },
            propose,
          },
          windowId: windowId as WindowId,
        },
        toolConstraints: options.toolConstraints ?? [],
        profileDisplayName: "Planner",
      });
      const schema = tools.definitions[0]?.inputSchema as {
        readonly properties: Record<
          string,
          { readonly enum?: ReadonlyArray<string>; readonly maxLength?: number }
        >;
      };
      return {
        store,
        tools,
        schema,
        propose,
        undesignate: () => {
          designated = false;
        },
      };
    }
    const boardOffer = { ...offer, target: "board" };

    it("records a pending proposal the person confirms, not a side-task card", async () => {
      const { store, tools, schema, propose } = plannerTools();

      expect(schema.properties.target?.enum).toEqual(["board"]);
      const answer = await tools.execute({
        name: "octant_offer_side_task",
        inputJson: JSON.stringify(boardOffer),
      });

      expect(answer).toMatchObject({
        result: {
          status: "pending-user-confirmation",
          proposalId: "a0000000-0000-4000-8000-000000000001",
        },
      });
      expect(propose).toHaveBeenCalledExactlyOnceWith(windowId, threadId, {
        title: offer.title,
        intent: offer.prompt,
        rationale: offer.reason,
      });
      expect(store.read(threadId).tasks).toEqual([]);
    });

    it("states the planner's tighter bounds in the schema and refuses an intent past them", async () => {
      const { tools, schema, propose } = plannerTools();

      expect(schema.properties.prompt?.maxLength).toBe(MAX_CODE_PLANNER_PROPOSAL_INTENT_LENGTH);
      const tooLong = await tools.execute({
        name: "octant_offer_side_task",
        inputJson: JSON.stringify({
          ...boardOffer,
          prompt: "x".repeat(MAX_CODE_PLANNER_PROPOSAL_INTENT_LENGTH + 1),
        }),
      });

      expect(tooLong).toMatchObject({ isError: true, result: { status: "refused" } });
      expect(propose).not.toHaveBeenCalled();
    });

    it("passes on the planner's own refusal, such as its cap on waiting proposals", async () => {
      const { tools } = plannerTools({
        propose: async () => ({
          status: "refused",
          reason: "too-many-pending-proposals",
          message: "This Project already has 10 proposals waiting for a person.",
        }),
      });

      expect(
        await tools.execute({
          name: "octant_offer_side_task",
          inputJson: JSON.stringify(boardOffer),
        }),
      ).toMatchObject({
        isError: true,
        result: { status: "refused", message: expect.stringContaining("10 proposals") },
      });
    });

    it("offers board only to the designated planner whose profile names it, and refuses once undesignated", async () => {
      expect(plannerTools({ designated: false }).schema.properties.target).toBeUndefined();
      expect(
        plannerTools({ toolConstraints: ["octant_offer_side_task"] }).schema.properties.target,
      ).toBeUndefined();
      const named = plannerTools({ toolConstraints: ["octant_offer_side_task.board"] });
      expect(named.schema.properties.target?.enum).toEqual(["board"]);

      named.undesignate();
      expect(
        await named.tools.execute({
          name: "octant_offer_side_task",
          inputJson: JSON.stringify(boardOffer),
        }),
      ).toMatchObject({
        isError: true,
        result: {
          status: "refused",
          message: "Only the thread chosen to survey this Project's board may offer a task to it.",
        },
      });
      expect(named.propose).not.toHaveBeenCalled();
    });

    it("takes no target but the board from the planner, and offers a card when it names none", async () => {
      const { store, tools, propose } = plannerTools();

      expect(
        await tools.execute({
          name: "octant_offer_side_task",
          inputJson: JSON.stringify({ ...offer, target: "new-thread" }),
        }),
      ).toMatchObject({
        isError: true,
        result: {
          status: "refused",
          message: expect.stringContaining('The only target is "board"'),
        },
      });
      expect(
        await tools.execute({ name: "octant_offer_side_task", inputJson: JSON.stringify(offer) }),
      ).toMatchObject({ result: { status: "offered" } });
      expect(propose).not.toHaveBeenCalled();
      expect(store.read(threadId).tasks).toMatchObject([{ status: "offered" }]);
      expect(store.read(threadId).tasks[0]?.offer.target).toBeUndefined();
    });

    it("never offers board outside a Code planner", async () => {
      const tools = toolsFor(storeOn(openConnection()), "code");

      expect(tools.definitions[0]?.inputSchema).not.toHaveProperty("properties.target");
      expect(
        await tools.execute({
          name: "octant_offer_side_task",
          inputJson: JSON.stringify(boardOffer),
        }),
      ).toMatchObject({ isError: true, result: { status: "refused" } });
    });
  });
});
