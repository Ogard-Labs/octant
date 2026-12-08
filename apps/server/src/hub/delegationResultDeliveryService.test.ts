import { describe, expect, it } from "vitest";
import {
  decodeCodeOperationResult,
  type CodeOperationCommand,
  type HubDelegationRecordedPayload,
  type ThreadDeliveryMark,
  type WorkThread,
  type WorkTurnState,
} from "@octant/contracts";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  DelegatingSpokeService,
  framedDelegationResultPiece,
  type DelegatingParentPort,
} from "./delegatingSpokeService";
import {
  DelegationResultDeliveryService,
  createCodeDelegationResultDeliveryPort,
  delegationResultDeliveryPrompt,
  createWorkDelegationResultDeliveryPort,
  type DelegationResultDeliveryModePort,
} from "./delegationResultDeliveryService";
import type { DelegationState, SentDelegation } from "./delegationStateStore";
import { WorkTurnServiceError } from "../work/workTurnService";

const PARENT = "33333333-3333-4333-8333-333333333333";
const MEMBER = "66666666-6666-4666-8666-666666666666";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const REQUEST = "77777777-7777-4777-8777-777777777771";
const SECOND_REQUEST = "77777777-7777-4777-8777-777777777772";
const SENT_AT = "2026-12-07T10:00:00.000Z";
const FINAL_MESSAGE = "The notes raise three open questions.";

function sent(
  requestId: string,
  overrides: Partial<SentDelegation> = {},
  mode: "work" | "code" = "work",
): SentDelegation {
  return {
    requestId,
    targetMemberId: MEMBER,
    projectId: PROJECT,
    parent: { mode, threadId: PARENT },
    authority: { mode, posture: "approval-gated" },
    state: "completed",
    resultRecorded: true,
    result: {
      requestId,
      summary: "Done.",
      finalMessage: FINAL_MESSAGE,
      artifacts: [],
      provenance: { memberId: MEMBER, projectId: PROJECT, completedAt: SENT_AT },
    },
    sentAt: SENT_AT,
    ...overrides,
  } as SentDelegation;
}

/** The delegating service over an in-memory state file, with nothing ever sent on the wire. */
function delegating(entries: ReadonlyArray<SentDelegation>) {
  let state: DelegationState = { received: [], sent: entries };
  const records: HubDelegationRecordedPayload[] = [];
  const ingested: Array<Parameters<DelegatingParentPort["ingest"]>[0]> = [];
  const spoke = new DelegatingSpokeService({
    state: { load: () => state, save: (next) => (state = next) },
    identity: () => {
      throw new Error("No request is signed in these tests.");
    },
    target: () => ({ status: "refused", kind: "not-in-roster" }),
    transport: {} as never,
    parent: {
      check: () => ({ status: "allowed", ceiling: "approval-gated" }),
      ingest: (input) => {
        ingested.push(input);
        return "recorded";
      },
    },
    record: (change) => records.push(change),
    now: () => Date.parse(SENT_AT),
  });
  return {
    spoke,
    records,
    ingested,
    delivery: (id: string) =>
      state.sent.find((entry) => String(entry.requestId) === id)?.resultDelivery,
  };
}

const workThread = {
  id: PARENT,
  projectId: PROJECT,
  bindingRevisionId: "88888888-8888-4888-8888-888888888888",
  providerInstanceId: "99999999-9999-4999-8999-999999999999",
  modelId: "gpt-5",
  lifecycle: "active",
} as unknown as WorkThread;

/**
 * A Work parent whose admission does what `WorkTurnService` does for this
 * mark: the host alone may claim it, the claim marks the parent just before
 * the turn is journaled, and each result is settled once it is. `before` runs
 * ahead of the admission, as a turn's preparation would.
 */
function workParent(
  spoke: DelegatingSpokeService,
  turns: WorkTurnState[] = [],
  before?: (attempt: number) => void,
  thread: () => WorkThread | undefined = () => workThread,
) {
  const started: Array<{ readonly windowId: string; readonly input: Record<string, unknown> }> = [];
  const port = createWorkDelegationResultDeliveryPort({
    uuid: () => crypto.randomUUID(),
    isEnabled: () => true,
    readThread: thread,
    listTurns: () => turns,
    startFirstTurn: async (windowId, input) => {
      const command = input as Record<string, unknown> & { delivery: ThreadDeliveryMark };
      started.push({ windowId: String(windowId), input: command });
      before?.(started.length);
      if (command.delivery.kind !== "delegation-result") throw new Error("Unexpected mark.");
      const requestIds = command.delivery.requestIds.map(String);
      if (!spoke.resultsOwed(PARENT, requestIds))
        throw new WorkTurnServiceError({ category: "invalid", message: "Not owed." });
      if (!spoke.claimResultDelivery(PARENT, requestIds)) throw new Error("Claim refused.");
      const turn = { delivery: command.delivery } as unknown as WorkTurnState;
      turns.push(turn);
      for (const requestId of requestIds) spoke.settleResultDelivery(requestId, "delivered");
      return { kind: "accepted", turn } as never;
    },
  });
  return { port, started, turns };
}

function service(
  spoke: DelegatingSpokeService,
  ports: {
    readonly work?: DelegationResultDeliveryModePort;
    readonly code?: DelegationResultDeliveryModePort;
  },
) {
  const unused: DelegationResultDeliveryModePort = {
    alreadyDelivered: () => false,
    dispatch: async () => {
      throw new Error("This mode is not used here.");
    },
  };
  return new DelegationResultDeliveryService({
    results: spoke,
    ports: { work: ports.work ?? unused, code: ports.code ?? unused },
    clock: () => new Date(SENT_AT),
    schedule: () => "timer",
    unschedule: () => undefined,
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a remote helper's result delivered into its parent", () => {
  it("starts one delivery turn in the Work parent when a remote result is recorded", async () => {
    const { spoke, records, ingested, delivery } = delegating([sent(REQUEST)]);
    const parent = workParent(spoke);
    const delivering = service(spoke, { work: parent.port });

    delivering.notify(PARENT);
    delivering.notify(PARENT);
    await settle();

    expect(parent.started).toHaveLength(1);
    const [turn] = parent.started;
    expect(turn?.windowId).toBe(String(ROUTINE_HOST_SCOPE_ID));
    expect(turn?.input.delivery).toEqual({ kind: "delegation-result", requestIds: [REQUEST] });
    expect(turn?.input.prompt).toContain(FINAL_MESSAGE);
    expect(turn?.input.prompt).toContain('origin="tool-result"');
    expect(ingested).toEqual([
      expect.objectContaining({
        threadId: PARENT,
        contentReference: `delegation-result:${REQUEST}`,
      }),
    ]);
    expect(delivery(REQUEST)).toBe("delivered");
    expect(records.map((record) => record.change)).toEqual(["result-delivered"]);
  });

  it("starts one delivery turn in the Code parent when a remote result is recorded", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST, {}, "code")]);
    const operations: CodeOperationCommand[] = [];
    const staged: string[] = [];
    const port = createCodeDelegationResultDeliveryPort({
      uuid: () => crypto.randomUUID(),
      readThread: () => ({ id: PARENT, checkoutId: crypto.randomUUID() }) as never,
      busy: () => false,
      turnDeliveryMarks: () => [],
      stageEvidence: (windowId, _threadId, text) => {
        staged.push(text);
        return { kind: "staged", windowId } as never;
      },
      executeOperation: (windowId, command) => {
        operations.push(command);
        if (String(windowId) !== String(ROUTINE_HOST_SCOPE_ID)) throw new Error("Not the host.");
        if (
          command.kind !== "start-provider-turn" ||
          command.delivery?.kind !== "delegation-result"
        )
          throw new Error("Unexpected command.");
        spoke.claimResultDelivery(PARENT, command.delivery.requestIds.map(String));
        return decodeCodeOperationResult({
          kind: "provider-turn-state",
          operationId: command.operationId,
          state: "running",
          delivery: command.delivery,
        });
      },
    });

    service(spoke, { code: port }).notify(PARENT);
    await settle();

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      kind: "start-provider-turn",
      delivery: { kind: "delegation-result", requestIds: [REQUEST] },
    });
    expect(staged[0]).toContain(FINAL_MESSAGE);
    expect(delivery(REQUEST)).toBe("delivered");
  });

  it("delivers a fixed notice without the member's words when a remote helper failed", async () => {
    const { spoke, ingested, delivery } = delegating([
      sent(REQUEST, { state: "failed", resultRecorded: undefined, result: undefined }),
    ]);
    const parent = workParent(spoke);

    service(spoke, { work: parent.port }).start();
    await settle();

    expect(parent.started).toHaveLength(1);
    const prompt = String(parent.started[0]?.input.prompt);
    expect(prompt).toContain("The member reported that this helper failed; no reply came back.");
    expect(prompt).not.toContain("external-content");
    // No outside words reached the parent, so nothing marked it.
    expect(ingested).toEqual([]);
    expect(delivery(REQUEST)).toBe("delivered");
  });

  it("delivers nothing for a cancelled remote helper", async () => {
    const { spoke } = delegating([
      sent(REQUEST, { state: "cancelled", resultRecorded: undefined, result: undefined }),
    ]);
    const parent = workParent(spoke);

    service(spoke, { work: parent.port }).start();
    await settle();

    expect(parent.started).toEqual([]);
  });

  it("starts no second turn after a restart replays a delivered remote result", async () => {
    // The state file lost its note that the result was delivered; the parent's
    // journaled turn still carries the mark, and that decides.
    const { spoke, delivery } = delegating([sent(REQUEST)]);
    const parent = workParent(spoke, [
      {
        delivery: { kind: "delegation-result", requestIds: [REQUEST] },
      } as unknown as WorkTurnState,
    ]);

    service(spoke, { work: parent.port }).start();
    await settle();

    expect(parent.started).toEqual([]);
    expect(delivery(REQUEST)).toBe("delivered");
  });

  it("starts no turn for a result that wait already handed back", async () => {
    const { spoke, records, delivery } = delegating([sent(REQUEST)]);
    const parent = workParent(spoke);
    expect(spoke.settleResultDelivery(REQUEST, "collected")).toBe(true);

    const delivering = service(spoke, { work: parent.port });
    delivering.start();
    delivering.notify(PARENT);
    await settle();

    expect(parent.started).toEqual([]);
    expect(delivery(REQUEST)).toBe("collected");
    // A delivery claimed later for the same result settles nothing more.
    expect(spoke.claimResultDelivery(PARENT, [REQUEST])).toBe(false);
    expect(records.map((record) => record.change)).toEqual(["result-collected"]);
  });

  it("carries several results in one turn and never claims another parent's request", async () => {
    const { spoke } = delegating([
      sent(REQUEST),
      sent(SECOND_REQUEST),
      sent("77777777-7777-4777-8777-777777777773", {
        parent: { mode: "work", threadId: "44444444-4444-4444-8444-444444444444" },
      }),
    ]);
    const parent = workParent(spoke);

    service(spoke, { work: parent.port }).notify(PARENT);
    await settle();

    expect(parent.started).toHaveLength(1);
    expect(parent.started[0]?.input.delivery).toEqual({
      kind: "delegation-result",
      requestIds: [REQUEST, SECOND_REQUEST],
    });
    expect(spoke.resultsOwed(PARENT, ["77777777-7777-4777-8777-777777777773"])).toBe(false);
  });

  it("delivers the rest of a batch when wait took one result while the turn was prepared", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST), sent(SECOND_REQUEST)]);
    const parent = workParent(spoke, [], (attempt) => {
      if (attempt === 1) spoke.settleResultDelivery(REQUEST, "collected");
    });

    service(spoke, { work: parent.port }).notify(PARENT);
    await settle();

    expect(parent.started.map((turn) => turn.input.delivery)).toEqual([
      { kind: "delegation-result", requestIds: [REQUEST, SECOND_REQUEST] },
      { kind: "delegation-result", requestIds: [SECOND_REQUEST] },
    ]);
    expect(delivery(REQUEST)).toBe("collected");
    expect(delivery(SECOND_REQUEST)).toBe("delivered");
  });

  it("keeps a result owed when its turn could not be journaled", async () => {
    const { spoke, records, delivery } = delegating([sent(REQUEST)]);
    const port = createWorkDelegationResultDeliveryPort({
      uuid: () => crypto.randomUUID(),
      isEnabled: () => true,
      readThread: () => workThread,
      listTurns: () => [],
      startFirstTurn: async (_windowId, input) => {
        const command = input as { delivery: { requestIds: ReadonlyArray<string> } };
        // The claim marks the parent; the journal append then fails.
        spoke.claimResultDelivery(PARENT, command.delivery.requestIds.map(String));
        throw new Error("The journal refused the append.");
      },
    });

    service(spoke, { work: port }).notify(PARENT);
    await settle();

    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
    expect(records.map((record) => record.change)).toEqual([]);
  });

  it("waits, rather than failing, when the Work parent is marked Done while the turn is prepared", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST)]);
    let done = false;
    const parent = workParent(
      spoke,
      [],
      () => {
        done = true;
        throw new WorkTurnServiceError({ category: "invalid", message: "Marked Done." });
      },
      () => ({ ...workThread, completionConfirmed: done }) as WorkThread,
    );

    service(spoke, { work: parent.port }).notify(PARENT);
    await settle();

    expect(parent.started).toHaveLength(1);
    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
  });

  /** A Code parent whose admission answers with `answer`, recording each operation it is asked for. */
  function codeParent(
    overrides: Partial<Parameters<typeof createCodeDelegationResultDeliveryPort>[0]> = {},
    answer: (command: CodeOperationCommand) => ReturnType<typeof decodeCodeOperationResult> = (
      command,
    ) =>
      decodeCodeOperationResult({
        kind: "operation-failed",
        operationId: command.operationId,
        failure: { category: "unauthorized", message: "Code turn admission is no longer current." },
        admission: "refused",
      }),
  ) {
    const operations: CodeOperationCommand[] = [];
    const port = createCodeDelegationResultDeliveryPort({
      uuid: () => crypto.randomUUID(),
      readThread: () => ({ id: PARENT, checkoutId: crypto.randomUUID() }) as never,
      busy: () => false,
      turnDeliveryMarks: () => [],
      stageEvidence: (windowId) => ({ kind: "staged", windowId }) as never,
      executeOperation: (_windowId, command) => {
        operations.push(command);
        return answer(command);
      },
      ...overrides,
    });
    return { port, operations };
  }

  it("waits while the Code parent is marked Done, and starts no turn that would reopen it", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST, {}, "code")]);
    const parent = codeParent({
      readThread: () =>
        ({ id: PARENT, checkoutId: crypto.randomUUID(), completedAt: SENT_AT }) as never,
    });

    service(spoke, { code: parent.port }).notify(PARENT);
    await settle();

    expect(parent.operations).toEqual([]);
    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
  });

  it("waits, rather than failing, when the Code admission refuses a turn a person can still allow", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST, {}, "code")]);
    const parent = codeParent();

    service(spoke, { code: parent.port }).notify(PARENT);
    await settle();

    expect(parent.operations).toHaveLength(1);
    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
  });

  it("waits, rather than failing, when the Work admission refuses a turn a person can still allow", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST)]);
    const parent = workParent(spoke, [], () => {
      throw new WorkTurnServiceError({
        category: "unauthorized",
        message: "This provider or model is not allowed by this Work Project's provider policy.",
      });
    });

    service(spoke, { work: parent.port }).notify(PARENT);
    await settle();

    expect(parent.started).toHaveLength(1);
    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
  });

  it("waits, rather than failing, when an archived Work parent's admission refuses the turn", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST)]);
    const parent = workParent(
      spoke,
      [],
      () => {
        throw new WorkTurnServiceError({
          category: "invalid",
          message: "Work thread was not found.",
        });
      },
      () => ({ ...workThread, lifecycle: "archived" }) as WorkThread,
    );

    service(spoke, { work: parent.port }).notify(PARENT);
    await settle();

    expect(parent.started).toHaveLength(1);
    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
  });

  it("waits while the Code parent's delivery history is being rebuilt", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST, {}, "code")]);
    const parent = codeParent({ turnDeliveryMarks: () => undefined });

    service(spoke, { code: parent.port }).notify(PARENT);
    await settle();

    expect(parent.operations).toEqual([]);
    expect(delivery(REQUEST)).toBeUndefined();
    expect(spoke.resultsOwed(PARENT, [REQUEST])).toBe(true);
  });

  it("settles a result as failed, without retrying, when the parent thread is gone", async () => {
    const { spoke, delivery } = delegating([sent(REQUEST)]);
    const port = createWorkDelegationResultDeliveryPort({
      uuid: () => crypto.randomUUID(),
      isEnabled: () => true,
      readThread: () => undefined,
      listTurns: () => [],
      startFirstTurn: async () => {
        throw new Error("No turn may start.");
      },
    });

    service(spoke, { work: port }).start();
    await settle();

    expect(delivery(REQUEST)).toBe("failed");
  });
});

describe("a remote result too large for one answer", () => {
  const finalMessage = "é".repeat(65_536);
  const result = { ...sent(REQUEST).result, finalMessage } as NonNullable<SentDelegation["result"]>;
  const body = `Summary:\nDone.\n\nFinal message:\n${finalMessage}`;
  /** The text between a frame's opening and closing lines. */
  const unframed = (framed: string) => framed.split("\n").slice(1, -1).join("\n");

  it("reads in pieces that each fit one tool answer and together hold all of it", () => {
    const bodies: string[] = [];
    let offset: number | undefined = 0;
    while (offset !== undefined) {
      const piece = framedDelegationResultPiece(result, MEMBER, offset, 60_000);
      if (piece === undefined) throw new Error(`No piece from offset ${offset}.`);
      expect(Buffer.byteLength(JSON.stringify(piece.framedText), "utf8")).toBeLessThanOrEqual(
        60_000,
      );
      bodies.push(unframed(piece.framedText));
      offset = piece.nextOffset;
    }
    expect(bodies.length).toBeGreaterThan(1);
    expect(bodies.join("")).toBe(body);
  });

  it("reads nothing from an offset past the end, so a result no one read is not taken", () => {
    expect(framedDelegationResultPiece(result, MEMBER, body.length + 1, 60_000)).toBeUndefined();
    expect(framedDelegationResultPiece(result, MEMBER, body.length, 60_000)).toBeUndefined();
  });

  it("names, in a delivery that cuts it, the offset where the rest starts", () => {
    const prompt = delegationResultDeliveryPrompt([
      {
        requestId: REQUEST as never,
        memberId: MEMBER,
        parent: { mode: "work", threadId: PARENT } as never,
        outcome: "completed",
        result,
      },
    ]);
    const offset = Number(/with offset (\d+)/u.exec(prompt)?.[1]);
    expect(offset).toBeGreaterThan(0);
    expect(prompt).toContain(body.slice(0, offset));
    expect(prompt).not.toContain(body.slice(0, offset + 1));
  });
});
