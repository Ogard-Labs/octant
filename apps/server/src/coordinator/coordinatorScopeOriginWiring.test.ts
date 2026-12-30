import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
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
vi.mock("../wiring/childTools", recording("wireChildTools"));
vi.mock("./coordinatorService", recording("CoordinatorService"));
vi.mock("../agentMessage/agentMessageService", recording("AgentMessageService"));
vi.mock("../checkout/codePlannerService", recording("CodePlannerService"));
vi.mock("../checkout/checkoutThreadService", recording("CheckoutThreadService"));
vi.mock("../checkout/codeOperationRuntime", recording("createCodeOperationRuntime"));
vi.mock("../playbook/playbookService", recording("PlaybookService"));
vi.mock("../messageQueue/threadMessageQueueService", recording("ThreadMessageQueueService"));
vi.mock("../messageQueue/threadMessageQueuePorts", recording("createThreadMessageQueuePort"));
vi.mock("../siblingThreads/siblingThreadTools", recording("createThreadsTools"));
vi.mock("../siblingThreads/hostSiblingThreadSource", recording("hostSiblingThreadSource"));
vi.mock("../siblingThreads/threadLifecycleService", recording("createCheckoutThreadLifecyclePort"));

const OUTSIDE = "20000000-0000-4000-8000-0000000000ee";
const LOWERED: CoordinatorScopeOrigin = { deviceId: "10000000-0000-4000-8000-0000000000d2" };
const threads = [
  checkoutThread(COORDINATOR, { coordinator: true, coordinatorScope: AWAY_SCOPE }),
  checkoutThread(HOME_WORKER, { coordinatorThreadId: COORDINATOR }),
  checkoutThread(AWAY_WORKER, { coordinatorThreadId: COORDINATOR, projectId: AWAY }),
  checkoutThread(OUTSIDE),
];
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
    ...(coordinatorScopeOrigin === undefined ? {} : { coordinatorScopeOrigin }),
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

  it("keeps a message whose origin does not stand out of a coordinator's running turn", () => {
    const { takesOrigin } = wired.inputs.get("createThreadMessageQueuePort").steering;
    const { activeTurns } = wired.inputs.get("createCodeOperationRuntime");
    activeTurns.set(COORDINATOR, { coordinatorScopeOrigin: {} });
    activeTurns.set(OUTSIDE, { coordinatorScopeOrigin: {} });
    try {
      expect(takesOrigin(COORDINATOR, undefined)).toBe(false);
      expect(takesOrigin(COORDINATOR, LOWERED)).toBe(false);
      expect(takesOrigin(COORDINATOR, {})).toBe(true);
      expect(takesOrigin(OUTSIDE, undefined)).toBe(true);
    } finally {
      activeTurns.clear();
    }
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
    expect(turnOnRecord(HOME_WORKER)).toBe(false);
    const page = { turns: [{}], hasMore: false, nextCursor: 1 };
    const read = vi.spyOn(events, "conversation").mockReturnValue(page as never);
    expect(turnOnRecord(HOME_WORKER)).toBe(true);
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
