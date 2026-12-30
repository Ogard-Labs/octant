import { describe, expect, it } from "vitest";
import {
  compareThreadBoardActivityDescending,
  compareThreadBoardProjectOrder,
  deriveThreadBoardStatus,
  THREAD_BOARD_GROUP_ORDER,
  THREAD_BOARD_GROUP_STATUSES,
  THREAD_BOARD_OPEN_GROUP_ORDER,
  threadBoardGroup,
  type ThreadBoardStatus,
  type ThreadBoardStatusInput,
} from "./threadBoardPolicy";

function statusInput(overrides: Partial<ThreadBoardStatusInput> = {}): ThreadBoardStatusInput {
  return {
    deliverySatisfaction: overrides.deliverySatisfaction ?? "pending",
    executing: overrides.executing ?? false,
    awaitingInput: overrides.awaitingInput ?? false,
    interrupted: overrides.interrupted ?? false,
    recovering: overrides.recovering ?? false,
    decisionPending: overrides.decisionPending ?? false,
  };
}

describe("deriveThreadBoardStatus", () => {
  it("files a thread whose finished turn asked for a decision under Waiting", () => {
    expect(deriveThreadBoardStatus(statusInput({ decisionPending: true }))).toEqual({
      status: "waiting",
      reason: "decision-pending",
    });
  });

  it("shows a live provider request ahead of a stale decision", () => {
    expect(
      deriveThreadBoardStatus(statusInput({ awaitingInput: true, decisionPending: true })),
    ).toEqual({ status: "waiting", reason: "awaiting-input" });
    expect(
      deriveThreadBoardStatus(statusInput({ executing: true, decisionPending: true })),
    ).toEqual({ status: "in-progress", reason: "executing" });
  });

  it("shows a legacy mark only on an idle thread", () => {
    const mark = { deliverySatisfaction: "done" } as const;
    expect(deriveThreadBoardStatus(statusInput(mark)).status).toBe("done");
    for (const activity of [
      { executing: true },
      { awaitingInput: true },
      { recovering: true },
      { interrupted: true },
      { decisionPending: true },
    ]) {
      expect(deriveThreadBoardStatus(statusInput({ ...mark, ...activity }))).toEqual(
        deriveThreadBoardStatus(statusInput(activity)),
      );
    }
  });

  it("does not treat a completed model turn as Done when the target is unmet", () => {
    // Executing (or having just executed) never produces Done. Pending delivery
    // with no wait signal is Ready; a waiting target is Waiting.
    expect(deriveThreadBoardStatus(statusInput({ executing: true }))).toEqual({
      status: "in-progress",
      reason: "executing",
    });
    expect(deriveThreadBoardStatus(statusInput({ deliverySatisfaction: "pending" }))).toEqual({
      status: "ready",
      reason: "idle-unmet-delivery",
    });
  });

  it("derives In Progress when a provider turn, tool, or subagent is executing", () => {
    expect(deriveThreadBoardStatus(statusInput({ executing: true }))).toEqual({
      status: "in-progress",
      reason: "executing",
    });
    expect(
      deriveThreadBoardStatus(
        statusInput({ executing: true, awaitingInput: true, recovering: true }),
      ),
    ).toEqual({ status: "in-progress", reason: "executing" });
  });

  it("derives Waiting with a specific reason for recovery, input, interruption, or delivery", () => {
    expect(deriveThreadBoardStatus(statusInput({ recovering: true }))).toEqual({
      status: "waiting",
      reason: "recovering",
    });
    expect(deriveThreadBoardStatus(statusInput({ awaitingInput: true }))).toEqual({
      status: "waiting",
      reason: "awaiting-input",
    });
    expect(deriveThreadBoardStatus(statusInput({ interrupted: true }))).toEqual({
      status: "waiting",
      reason: "interrupted",
    });
    expect(deriveThreadBoardStatus(statusInput({ deliverySatisfaction: "waiting" }))).toEqual({
      status: "waiting",
      reason: "delivery-waiting",
    });
  });

  it("picks the most specific Waiting reason when several wait signals apply", () => {
    expect(
      deriveThreadBoardStatus(
        statusInput({
          recovering: true,
          awaitingInput: true,
          interrupted: true,
          deliverySatisfaction: "waiting",
        }),
      ),
    ).toEqual({ status: "waiting", reason: "recovering" });
    expect(
      deriveThreadBoardStatus(
        statusInput({ awaitingInput: true, interrupted: true, deliverySatisfaction: "waiting" }),
      ),
    ).toEqual({ status: "waiting", reason: "awaiting-input" });
    expect(
      deriveThreadBoardStatus(statusInput({ interrupted: true, deliverySatisfaction: "waiting" })),
    ).toEqual({ status: "waiting", reason: "interrupted" });
  });

  it("keeps a thread waiting, never finished, while an agent it started still works", () => {
    for (const deliverySatisfaction of ["pending", "waiting", "done"] as const) {
      const derived = deriveThreadBoardStatus({
        ...statusInput({ deliverySatisfaction }),
        agentsWorking: true,
      });
      expect(derived).toEqual({
        status: "waiting",
        reason: "delivery-waiting",
        waitingForAgents: true,
      });
      expect(threadBoardGroup(derived)).toBe("waiting");
    }
    // A question for the person, or a turn that stopped short, still comes first.
    expect(
      deriveThreadBoardStatus({ ...statusInput({ awaitingInput: true }), agentsWorking: true })
        .reason,
    ).toBe("awaiting-input");
    expect(
      deriveThreadBoardStatus({ ...statusInput({ interrupted: true }), agentsWorking: true })
        .reason,
    ).toBe("interrupted");
  });

  it("never derives Done from a delivery target that is still waiting", () => {
    expect(
      deriveThreadBoardStatus(statusInput({ deliverySatisfaction: "waiting" })).status,
    ).not.toBe("done");
  });

  it("derives Ready when nothing else applies", () => {
    expect(deriveThreadBoardStatus(statusInput())).toEqual({
      status: "ready",
      reason: "idle-unmet-delivery",
    });
  });

  it("ignores unread and follow-up: only the runtime signals decide status", () => {
    const inputs: readonly [ThreadBoardStatusInput, ThreadBoardStatus][] = [
      [statusInput({ deliverySatisfaction: "done" }), "done"],
      [statusInput({ executing: true }), "in-progress"],
      [statusInput({ awaitingInput: true }), "waiting"],
      [statusInput(), "ready"],
    ];
    for (const [input, expected] of inputs) {
      expect(deriveThreadBoardStatus(input).status).toBe(expected);
    }
  });
});

describe("thread board groups", () => {
  it("orders the groups Needs you, Working, Finished, Waiting, Paused, with old Done marks last", () => {
    expect(THREAD_BOARD_GROUP_ORDER).toEqual([
      "needs-you",
      "working",
      "finished",
      "waiting",
      "paused",
      "done",
    ]);
    expect(THREAD_BOARD_OPEN_GROUP_ORDER).toEqual(
      THREAD_BOARD_GROUP_ORDER.filter((group) => group !== "done"),
    );
  });

  it("asks for the person only when something waits for an answer", () => {
    const awaiting = deriveThreadBoardStatus(statusInput({ awaitingInput: true }));
    const decision = deriveThreadBoardStatus(statusInput({ decisionPending: true }));
    const finished = deriveThreadBoardStatus(statusInput({ deliverySatisfaction: "waiting" }));
    const recovering = deriveThreadBoardStatus(statusInput({ recovering: true }));
    expect([awaiting, decision].map(threadBoardGroup)).toEqual(["needs-you", "needs-you"]);
    // The same Waiting status, held for the person to look at or for something else.
    expect(threadBoardGroup(finished)).toBe("finished");
    expect(threadBoardGroup(recovering)).toBe("waiting");
  });

  it("puts a stopped turn and an idle unfinished thread under Paused", () => {
    expect(threadBoardGroup(deriveThreadBoardStatus(statusInput({ interrupted: true })))).toBe(
      "paused",
    );
    expect(threadBoardGroup(deriveThreadBoardStatus(statusInput()))).toBe("paused");
  });

  it("reads Working while a turn runs, and keeps an old Done mark in a group of its own", () => {
    expect(threadBoardGroup(deriveThreadBoardStatus(statusInput({ executing: true })))).toBe(
      "working",
    );
    expect(
      threadBoardGroup(deriveThreadBoardStatus(statusInput({ deliverySatisfaction: "done" }))),
    ).toBe("done");
  });

  it("names every status a group's threads are held under, so a query can ask for one group", () => {
    const derived = [
      statusInput(),
      statusInput({ executing: true }),
      statusInput({ awaitingInput: true }),
      statusInput({ decisionPending: true }),
      statusInput({ interrupted: true }),
      statusInput({ recovering: true }),
      statusInput({ deliverySatisfaction: "waiting" }),
      statusInput({ deliverySatisfaction: "done" }),
    ].map(deriveThreadBoardStatus);
    for (const derivation of derived) {
      expect(THREAD_BOARD_GROUP_STATUSES[threadBoardGroup(derivation)]).toContain(
        derivation.status,
      );
    }
  });

  it("sorts a Project column by group, then most recent activity, keeping old Done marks last", () => {
    const cards = [
      {
        id: "done-new",
        status: "done" as const,
        reason: "delivery-satisfied" as const,
        lastMeaningfulActivityAtMs: 500,
      },
      {
        id: "paused",
        status: "ready" as const,
        reason: "idle-unmet-delivery" as const,
        lastMeaningfulActivityAtMs: 100,
      },
      {
        id: "finished",
        status: "waiting" as const,
        reason: "delivery-waiting" as const,
        lastMeaningfulActivityAtMs: 450,
      },
      {
        id: "asks-old",
        status: "waiting" as const,
        reason: "awaiting-input" as const,
        lastMeaningfulActivityAtMs: 200,
      },
      {
        id: "asks-new",
        status: "waiting" as const,
        reason: "decision-pending" as const,
        lastMeaningfulActivityAtMs: 400,
      },
      {
        id: "working",
        status: "in-progress" as const,
        reason: "executing" as const,
        lastMeaningfulActivityAtMs: 300,
      },
    ];
    const ordered = [...cards].sort(compareThreadBoardProjectOrder).map((card) => card.id);
    expect(ordered).toEqual(["asks-new", "asks-old", "working", "finished", "paused", "done-new"]);
  });

  it("sorts a state column purely by most recent meaningful activity, nulls last", () => {
    const cards = [
      { id: "old", lastMeaningfulActivityAtMs: 100 },
      { id: "never", lastMeaningfulActivityAtMs: null },
      { id: "new", lastMeaningfulActivityAtMs: 900 },
    ];
    const ordered = [...cards].sort(compareThreadBoardActivityDescending).map((card) => card.id);
    expect(ordered).toEqual(["new", "old", "never"]);
  });
});
