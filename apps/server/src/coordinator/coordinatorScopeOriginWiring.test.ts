import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { Effect } from "effect";
import { readCoordinatorScopeOrigin } from "../checkout/codeProviderTurnRecordedState";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { wiredHost } from "../wiredHost.test-support";
import {
  AWAY,
  AWAY_SCOPE,
  AWAY_WORKER,
  checkoutThread,
  codeProject,
  COORDINATOR,
  HOME,
  HOME_WORKER,
  NOW,
  PROVIDER,
  windowId,
} from "./coordinatorAcrossProjects.test-support";

const { recording, wired } = await vi.hoisted(() => import("../recordedWiring.test-support"));

vi.mock("../wiring/foundations", recording("wireFoundations"));
vi.mock("../wiring/authority", recording("wireAuthority"));
vi.mock("../wiring/childTools", recording("wireChildTools"));
vi.mock("./coordinatorService", recording("CoordinatorService"));
vi.mock("../agentMessage/agentMessageService", recording("AgentMessageService"));
vi.mock("../checkout/codePlannerService", recording("CodePlannerService"));
vi.mock("../checkout/checkoutThreadService", recording("CheckoutThreadService"));
vi.mock("../checkout/codeOperationRuntime", recording("createCodeOperationRuntime"));
vi.mock("../playbook/playbookService", recording("PlaybookService"));
vi.mock("../messageQueue/threadMessageQueueService", recording("ThreadMessageQueueService"));
vi.mock("../messageQueue/threadMessageQueuePorts", recording("createThreadMessageQueuePort"));
vi.mock("../agentRun/agentResultDeliveryPorts", recording("createAgentResultSteering"));
vi.mock("../agentRun/helperQuestionDeliveryService", recording("HelperQuestionDeliveryService"));
vi.mock(
  "../harness/nativeHarnessSessionRoutes",
  recording("createNativeHarnessSessionRouteHandler"),
);
vi.mock("../siblingThreads/siblingThreadTools", recording("createThreadsTools"));
vi.mock("../siblingThreads/hostSiblingThreadSource", recording("hostSiblingThreadSource"));
vi.mock("../siblingThreads/threadLifecycleService", recording("createCheckoutThreadLifecyclePort"));

const RUN = "80000000-0000-4000-8000-000000000001";
const OUTSIDE = "20000000-0000-4000-8000-0000000000ee";
const LOWERED: CoordinatorScopeOrigin = { deviceId: "10000000-0000-4000-8000-0000000000d2" };
const threads = [
  checkoutThread(COORDINATOR, { coordinator: true, coordinatorScope: AWAY_SCOPE }),
  checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR }),
  checkoutThread(AWAY_WORKER, { coordinatorThreadId: COORDINATOR, projectId: AWAY }),
  checkoutThread(OUTSIDE),
];
/** Puts a running turn that began with this origin in the host's own journal. */
const runTurn = (threadId: string, origin: CoordinatorScopeOrigin | undefined) => {
  const id = randomUUID();
  journal().append({
    aggregate: { aggregateType: "code-operation", aggregateId: id },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: "thread.checkout.operation-event-recorded@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "local-user", actorId: randomUUID() },
        occurredAt: NOW,
        payload: {
          threadId,
          operationId: id,
          cursor: 1,
          occurredAt: NOW,
          event: {
            kind: "conversation-turn-started",
            providerInstanceId: PROVIDER,
            modelId: "model-a",
            sessionId: randomUUID(),
            prompt: { contentId: randomUUID(), digest: "a".repeat(64), byteLength: 1 },
            ...(origin === undefined ? {} : { coordinatorScopeOrigin: origin }),
          },
        },
      },
    ],
  });
  wired.inputs.get("createCodeOperationRuntime").activeTurns.set(threadId, { operationId: id });
  return id;
};
const journal = () => wired.inputs.get("CheckoutThreadService").persistence.journal;
const host = wiredHost(wired);
const started = vi.fn(async (..._input: ReadonlyArray<any>) => ({
  kind: "provider-turn-state",
  state: "running",
}));
beforeAll(async () => {
  await host.start({ threads, projects: [codeProject(HOME), codeProject(AWAY)] });
  const runtime = wired.results.get("createCodeOperationRuntime");
  runtime.execute = started;
  runtime.stageEvidence = async () => ({ kind: "staged" });
});
beforeEach(() => void started.mockClear());
afterAll(host.end);

/** What the host hands the threads tool of a turn on this thread with this origin. */
const turnOn = (threadId: string, coordinatorScopeOrigin?: CoordinatorScopeOrigin) => {
  wired.inputs.get("wireChildTools").checkoutThreadsToolsFor({
    windowId: ROUTINE_HOST_SCOPE_ID,
    thread: threads.find(({ id }) => String(id) === threadId),
    readPosture: () => "auto-accept-edits",
    hubReads: false,
    callerAccess: () => "auto-accept-edits",
    reader: { providerInstanceId: PROVIDER, modelId: "model-a" },
    ownTurn: { operationId: "50000000-0000-4000-8000-000000000001" },
    ...(coordinatorScopeOrigin === undefined
      ? {}
      : { coordinatorScopeOrigin: () => coordinatorScopeOrigin }),
  });
  return wired.inputs.get("createThreadsTools");
};

describe("the origin of a coordinator's turns, as the host wires it", () => {
  it("gives the threads tool the scope of a turn that has it, and of no other", () => {
    for (const [origin, holds] of [
      [{}, true],
      [undefined, false],
      [LOWERED, false],
    ] as const) {
      const tools = turnOn(COORDINATOR, origin);
      expect(tools.coordinatorScopeOrigin()).toEqual(holds ? origin : undefined);
      expect(wired.inputs.get("hostSiblingThreadSource").holdsCoordinatorScope()).toBe(holds);
    }
  });

  it.each(["the turn's own actions", "the coordinator's reach to its workers"])(
    "lends a thread no origin but a coordinator's to its worker and back, through %s",
    async (which) => {
      for (const [from, to, origin, lent] of [
        [COORDINATOR, HOME_WORKER, {}, {}],
        [AWAY_WORKER, COORDINATOR, {}, {}],
        [COORDINATOR, COORDINATOR, {}, {}],
        [COORDINATOR, HOME_WORKER, undefined, undefined],
        [COORDINATOR, HOME_WORKER, LOWERED, undefined],
        [OUTSIDE, COORDINATOR, {}, undefined],
        [HOME_WORKER, AWAY_WORKER, {}, undefined],
      ] as const) {
        const tools = turnOn(from, origin);
        if (which !== "the turn's own actions") tools.workerLifecycle();
        const port = wired.inputs.get("createCheckoutThreadLifecyclePort");
        const seen = async (
          run: () => Promise<unknown>,
          spy: ReturnType<typeof vi.fn>,
          at: number,
        ) => {
          spy.mockClear();
          await run();
          return spy.mock.calls[0]?.[at];
        };
        const command = { kind: "start-provider-turn", threadId: to };
        const turn = await seen(
          () => port.executeCodeOperation(ROUTINE_HOST_SCOPE_ID, command, {}),
          started,
          2,
        );
        expect(turn).toHaveProperty("coordinatorScopeOrigin", lent);
        const queued = vi
          .spyOn(wired.results.get("ThreadMessageQueueService"), "execute")
          .mockResolvedValue({} as never);
        expect(
          await seen(
            () => port.queue.execute({ scope: { threadId: to }, requestId: "one" }, undefined),
            queued as never,
            3,
          ),
        ).toEqual({ origin: lent });
        const settled = vi
          .spyOn(wired.results.get("CheckoutThreadService"), "execute")
          .mockResolvedValue({} as never);
        expect(
          await seen(
            () => port.executeCheckoutThreadCommand(ROUTINE_HOST_SCOPE_ID, { threadId: to }),
            settled as never,
            3,
          ),
        ).toHaveProperty("coordinatorScopeOrigin", lent);
        queued.mockRestore();
        settled.mockRestore();
      }
    },
  );

  it.each([[{}], [LOWERED], [undefined]])(
    "starts a host turn with the origin it was given (%j)",
    async (origin) => {
      const ports = wired.inputs.get("CoordinatorService");
      await ports.startHostTurn(COORDINATOR, "Go on.", { kind: "wake" }, origin);
      expect(started.mock.calls[0]?.[2]).toMatchObject({
        coordinatorHostTurn: true,
        coordinatorScopeOrigin: origin,
      });
    },
  );

  it("keeps words whose origin does not stand out of a coordinator's running turn", () => {
    const { activeTurns } = wired.inputs.get("createCodeOperationRuntime");
    const { takesOrigin } = wired.inputs.get("createThreadMessageQueuePort").steering;
    const { joins } = wired.inputs.get("createAgentResultSteering");
    for (const thread of [COORDINATOR, HOME_WORKER, OUTSIDE]) runTurn(thread, {});
    try {
      expect(takesOrigin(COORDINATOR, undefined)).toBe(false);
      expect(takesOrigin(COORDINATOR, LOWERED)).toBe(false);
      expect(takesOrigin(COORDINATOR, {})).toBe(true);
      expect(takesOrigin(OUTSIDE, undefined)).toBe(true);
      // A helper nobody recorded has no origin of its own.
      expect(joins({ id: RUN, parentThreadId: COORDINATOR })).toBe(false);
      expect(joins({ id: RUN, parentThreadId: HOME_WORKER })).toBe(false);
      expect(joins({ id: RUN, parentThreadId: OUTSIDE })).toBe(true);
    } finally {
      activeTurns.clear();
    }
  });

  it("holds a helper's question to the same answer", async () => {
    const { activeTurns } = wired.inputs.get("createCodeOperationRuntime");
    const { steer } = wired.inputs.get("HelperQuestionDeliveryService");
    const { liveTurns } = wired.results.get("wireAuthority");
    const sent = vi.fn(() => Effect.succeed("steered" as const));
    const connection = vi.spyOn(liveTurns, "connection").mockReturnValue({
      connection: { steer: sent },
      sessionId: "session",
      providerInstanceId: PROVIDER,
      takesSteeredResults: true,
      takesHelperQuestions: true,
    } as never);
    try {
      for (const [thread, joins] of [
        [COORDINATOR, false],
        [OUTSIDE, true],
      ] as const) {
        const turn = runTurn(thread, {});
        const run = { id: RUN, parentThreadId: thread, workspaceReceipt: { mode: "code" } };
        const answer = await steer({ run, requestId: "one" }, turn, "Which one?");
        expect([answer, sent.mock.calls.length]).toEqual([
          joins ? "steered" : "not-steered",
          joins ? 1 : 0,
        ]);
      }
    } finally {
      connection.mockRestore();
      activeTurns.clear();
    }
  });

  it("refuses an agent's note to a coordinator, whose later turn could read it", () => {
    const { steer } = wired.inputs.get("createNativeHarnessSessionRouteHandler");
    const note = (threadId: string, fromAgent: boolean) =>
      steer({
        threadId,
        command: { kind: "queue", text: "Go on." },
        actor: { kind: "local-user", actorId: randomUUID() },
        windowId,
        fromAgent,
      });
    const { windowAuthorityStore } = wired.results.get("wireAuthority");
    const registered = vi
      .spyOn(windowAuthorityStore, "listWindowIds")
      .mockReturnValue([windowId] as never);
    try {
      expect(note(COORDINATOR, true)).toBe("needs-own-turn");
      expect(note(HOME_WORKER, true)).toBe("needs-own-turn");
      expect(note(COORDINATOR, false)).not.toBe("needs-own-turn");
      expect(note(OUTSIDE, true)).not.toBe("needs-own-turn");
    } finally {
      registered.mockRestore();
    }
  });

  it("gives every reader what a turn has left once words took its origin", () => {
    const { activeTurns, coordinatorScopeOriginOfTurn } = wired.inputs.get(
      "createCodeOperationRuntime",
    );
    const readers = (turn: string): ReadonlyArray<CoordinatorScopeOrigin | undefined> => [
      coordinatorScopeOriginOfTurn(turn),
      wired.inputs.get("CoordinatorService").scopeOriginOfTurn(turn),
      readCoordinatorScopeOrigin(journal(), turn),
    ];
    const scoped = threads[0]!;
    threads[0] = checkoutThread(COORDINATOR, { coordinator: true });
    try {
      const turn = runTurn(COORDINATOR, {});
      expect(readers(turn)).toEqual([{}, {}, {}]);
      const { takesOrigin } = wired.inputs.get("createThreadMessageQueuePort").steering;
      expect(takesOrigin(COORDINATOR, undefined)).toBe(true);
      // The person adds a Project while the turn runs.
      threads[0] = scoped;
      expect(readers(turn)).toEqual([undefined, undefined, undefined]);
    } finally {
      threads[0] = scoped;
      activeTurns.clear();
    }
  });

  it("reads an origin off a turn's start in one place, which takes off what the turn lost", () => {
    const source = join(import.meta.dirname, "..");
    // Whatever a file calls the event, it needs both names to read one off the
    // other. A file that comes here is read by hand: only the reader may do it.
    const holders = readdirSync(source, { recursive: true, encoding: "utf8" }).filter((file) => {
      if (!file.endsWith(".ts") || /\.test(-support)?\.ts$/.test(file)) return false;
      const text = readFileSync(join(source, file), "utf8");
      return text.includes("conversation-turn-started") && text.includes("coordinatorScopeOrigin");
    });
    expect(holders.toSorted()).toEqual([
      // Reads starts for a rewind. The origin it hands on is a live turn's.
      "checkout/checkoutThreadService.ts",
      // Hands on the origin a live turn was given, and asks the reader for one on record.
      "checkout/codeOperationRuntime.ts",
      // Writes it into the start.
      "checkout/codeOperationService.ts",
      // The reader.
      "checkout/codeProviderTurnRecordedState.ts",
      // Reads who a turn was for. Its origins are those of messages and wakes.
      "coordinator/coordinatorService.ts",
      // Looks for a start among the frames. The origin is the waiting message's.
      "messageQueue/threadMessageQueuePorts.ts",
      // Takes the origin off a start before a client sees it.
      "messageSender/streamFrameRecords.ts",
      // Asks the reader.
      "usage/usageResumePorts.ts",
      // Reads a start to tell whose turn asks for a file. Its origins are those of live turns.
      "wiring/checkoutRuntime.ts",
      // Asks the reader.
      "wiring/continuation.ts",
      // Reads starts for attachments, and wires what tells a window's origin.
      "wiring/folderThreads.ts",
    ]);
  });

  // The scan above lets a file through by name. This one says what each file may
  // read the field off, so a file on that list cannot start to read a start.
  it("reads the field itself only off what each file was given, and off a start in two", () => {
    const source = join(import.meta.dirname, "..");
    const readsOf = (text: string): ReadonlyArray<string> => {
      const code = text.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, "");
      const found = [
        ...code.matchAll(
          /(?<![\w$])([a-z_$][\w$]*)\)?\s*(?:!?\.|\?\.)\s*coordinatorScopeOrigin\b/g,
        ),
        ...code.matchAll(
          /(?<![\w$])([a-z_$][\w$]*)!?(?:\?\.)?\[\s*["'`]coordinatorScopeOrigin["'`]\s*\]/g,
        ),
        // Taken apart: from a value, or as what a function was called with.
        ...code.matchAll(
          /(?:\{|\{[^{}]*,)\s*coordinatorScopeOrigin\b[^{}]*\}\s*=(?![=>])\s*([\w$.]+)/g,
        ),
        ...code.matchAll(
          /(?:\{|\{[^{}]*,)\s*coordinatorScopeOrigin\b[^{}]*\}(?=\s*(?::[^=;{}]*)?\)\s*=>)()/g,
        ),
      ];
      return [...new Set(found.map(([, from]) => from || "its argument"))].toSorted();
    };
    // Every way to read it is seen, or the list below would prove nothing.
    for (const read of [
      "started.coordinatorScopeOrigin",
      "started?.coordinatorScopeOrigin",
      "started!.coordinatorScopeOrigin",
      'started["coordinatorScopeOrigin"]',
      "const { kind, coordinatorScopeOrigin: origin } = started;",
      "const { coordinatorScopeOrigin } = started;",
    ])
      expect(readsOf(read), read).toEqual(["started"]);
    expect(readsOf("starts.map(({ coordinatorScopeOrigin }) => 1)")).toEqual(["its argument"]);
    expect(readsOf("return { coordinatorScopeOrigin };")).toEqual([]);

    const reads = readdirSync(source, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !/\.test(-support)?\.ts$/.test(file))
      .flatMap((file) => {
        const from = readsOf(readFileSync(join(source, file), "utf8"));
        return from.length === 0 ? [] : [`${file}: ${from.join(", ")}`];
      });
    expect(reads.toSorted()).toEqual([
      "agentMessage/agentMessageProjection.ts: sent",
      "agentMessage/agentMessageService.ts: record, request",
      "agentMessage/agentMessageTools.ts: input",
      "agentRun/agentRunControlAdmission.ts: input",
      "agentRun/agentRunDelegation.ts: options",
      "agentRun/agentRunEventStore.ts: payload",
      "agentRun/agentRunOrchestrationService.ts: input",
      "agentRun/agentRunPersistenceService.ts: input",
      "checkout/checkoutThreadService.ts: executionContext",
      "checkout/codeOperationRuntime.ts: active, input",
      "checkout/codeOperationService.ts: options",
      // The reader. The one read of a start that anything acts on.
      "checkout/codeProviderTurnRecordedState.ts: event",
      "coordinator/coordinatorService.ts: sent, wake",
      "messageQueue/threadMessageQueuePersistence.ts: item",
      "messageQueue/threadMessageQueuePorts.ts: input, its argument",
      "messageQueue/threadMessageQueueService.ts: head, item, its argument, value",
      // Takes it off a start before a client sees it.
      "messageSender/streamFrameRecords.ts: event",
      "siblingThreads/siblingThreadTools.ts: input",
      "wiring/checkoutRuntime.ts: input, its argument",
    ]);
  });

  it("names a Project in a model refusal only for a window that shows it", () => {
    const { modelRule } = wired.inputs.get("createCodeOperationRuntime");
    const service = wired.results.get("CoordinatorService");
    const refuses = vi
      .spyOn(service, "assignmentModelRefusal")
      .mockReturnValue({ projectId: AWAY, named: "Named." } as never);
    const model = { providerInstanceId: PROVIDER, modelId: "model-a" };
    expect(modelRule(COORDINATOR, model)?.assignment).toContain("A Project this coordinator");
    // This window shows no Project here. The host's own scope reaches them all,
    // and stands in for a window that does.
    expect(modelRule(COORDINATOR, model, windowId)?.assignment).not.toBe("Named.");
    expect(modelRule(COORDINATOR, model, ROUTINE_HOST_SCOPE_ID)?.assignment).toBe("Named.");
    refuses.mockRestore();
  });

  it("asks the journal, not the runtime, whether a worker has a turn", () => {
    const { turnOnRecord } = wired.inputs.get("CoordinatorService");
    const events = wired.results.get("wireFoundations").codeBoardEventStore;
    expect(turnOnRecord(AWAY_WORKER)).toBe(false);
    const page = { turns: [{}], hasMore: false, nextCursor: 1 };
    const read = vi.spyOn(events, "conversation").mockReturnValue(page as never);
    expect(turnOnRecord(AWAY_WORKER)).toBe(true);
    read.mockRestore();
  });

  it("sends a worker's request with the origin of its turn", async () => {
    const send = vi
      .spyOn(wired.results.get("AgentMessageService"), "send")
      .mockResolvedValue([] as never);
    for (const scopeOrigin of [{}, undefined]) {
      send.mockClear();
      await wired.inputs.get("CoordinatorService").sendEscalationMessage({
        fromThreadId: HOME_WORKER,
        toThreadId: COORDINATOR,
        text: "May I?",
        scopeOrigin,
      });
      expect(send.mock.calls[0]?.[0]).toHaveProperty("coordinatorScopeOrigin", scopeOrigin);
    }
    send.mockRestore();
  });

  it("asks at each use whether an origin still stands", () => {
    for (const part of ["CoordinatorService", "AgentMessageService"]) {
      const { scopeOriginStands } = wired.inputs.get(part);
      expect(scopeOriginStands({})).toBe(true);
      expect(scopeOriginStands(LOWERED)).toBe(false);
    }
    // A window nobody registered and the host itself have no person's standing.
    const { scopeOriginOfWindow } = wired.inputs.get("CoordinatorService");
    expect(scopeOriginOfWindow(windowId)).toBeUndefined();
    expect(scopeOriginOfWindow(ROUTINE_HOST_SCOPE_ID)).toBeUndefined();
  });

  it("keeps who settled a worker where the coordinator's wake reads it", () => {
    const { recordScopedAct } = wired.inputs.get("CheckoutThreadService");
    const { scopeOrigins } = wired.inputs.get("CoordinatorService");
    const work = { subject: "settled", id: NOW };
    const act = { threadId: HOME_WORKER, work, windowId: ROUTINE_HOST_SCOPE_ID };
    recordScopedAct({ ...act, named: { origin: {} } });
    expect(scopeOrigins.read(HOME_WORKER, work)).toEqual({});
    recordScopedAct({ ...act, named: undefined });
    expect(scopeOrigins.read(HOME_WORKER, work)).toBeUndefined();
  });

  it("says with a proposal why it cannot be approved, and finds who left one", () => {
    const { approvalBlocked } = wired.inputs.get("CodePlannerService");
    expect(approvalBlocked({ plannerThreadId: "20000000-0000-4000-8000-0000000000ef" })).toContain(
      "gone",
    );
    const { persistence } = wired.inputs.get("CheckoutThreadService");
    expect(persistence.readOpenCoordinatorProposerIds()).toEqual([]);
  });

  it("asks the record which approvals an earlier host left, and how their coordinator ended", () => {
    const { unsettledApprovals, coordinatorEndedSinceApproval } =
      wired.inputs.get("CoordinatorService");
    expect(unsettledApprovals()).toEqual([]);
    expect(coordinatorEndedSinceApproval("nobody")).toBeUndefined();
  });

  it("reads a playbook run's origin where the coordinator's wake asks for it", () => {
    const { scopeOrigins, playbooks } = wired.inputs.get("CoordinatorService");
    const runs = wired.inputs.get("PlaybookService");
    const work = { subject: "playbook-run", id: "run" };
    runs.scopeOrigins.record(COORDINATOR, work, {});
    expect(scopeOrigins.read(COORDINATOR, work)).toEqual({});
    const change = vi
      .spyOn(wired.results.get("PlaybookService"), "changeOrigin")
      .mockReturnValue({} as never);
    expect(playbooks.changeOrigin(COORDINATOR)).toEqual({});
    expect(change).toHaveBeenCalledWith(COORDINATOR);
    change.mockRestore();
  });
});
