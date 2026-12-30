import { describe, expect, it } from "vitest";
import {
  coordinatorAutoReviewFor,
  coordinatorNoticeFor,
  coordinatorStartingFor,
  decideCoordinatorRole,
  decideCoordinatorStart,
  coordinatorTurnPosture,
  decideMessageWake,
  formatCoordinatorEvidenceFacts,
  readsAsCoordinator,
  validateCoordinatorAfter,
  workerChangeWouldWake,
  workerEscalationAsksFirst,
} from "./coordinatorPolicy";
import { threadsToolOperations } from "./siblingThreadPolicy";

const thread = {
  lifecycle: "active",
  coordinator: false,
  startedByCoordinator: false,
  projectActive: true,
} as const;

const coordinator = {
  coordinator: true,
  lifecycle: "active",
  level: "auto-accept-edits",
  marked: false,
} as const;

const start = {
  caller: coordinator,
  profileAllowsStart: true,
  starting: "start-without-asking",
  openWorkers: 0,
  openWorkerLimit: undefined,
  startsInLastHour: 0,
  requestedLevel: undefined,
} as const;

describe("coordinator role", () => {
  it("refuses to make a worker or a fifth thread of a Project a coordinator", () => {
    expect(
      decideCoordinatorRole({
        thread: { ...thread, startedByCoordinator: true },
        make: true,
        coordinatorsInProject: 0,
      }).status,
    ).toBe("refused");
    expect(decideCoordinatorRole({ thread, make: true, coordinatorsInProject: 4 }).status).toBe(
      "refused",
    );
    expect(decideCoordinatorRole({ thread, make: true, coordinatorsInProject: 3 }).status).toBe(
      "allowed",
    );
  });

  it("holds a Project to the number of coordinators set in Settings", () => {
    expect(
      decideCoordinatorRole({ thread, make: true, coordinatorsInProject: 4, coordinatorLimit: 6 })
        .status,
    ).toBe("allowed");
    expect(
      decideCoordinatorRole({ thread, make: true, coordinatorsInProject: 1, coordinatorLimit: 1 }),
    ).toMatchObject({
      status: "refused",
      message: "A Project may have at most 1 coordinator, the number set in Settings.",
    });
  });

  it("runs a coordinator's own turn at its thread's level outside Strict, so it may write below Full access", () => {
    for (const level of ["full-access", "approval-gated", "auto-accept-edits", "plan"] as const) {
      expect(coordinatorTurnPosture(level, false)).toBe(level);
    }
  });

  it("keeps a coordinator's own turn read-only at every level under Strict, Full access included", () => {
    for (const level of ["full-access", "approval-gated", "auto-accept-edits", "plan"] as const) {
      expect(coordinatorTurnPosture(level, true)).toBe("plan");
    }
  });

  it("always lets a person stop a coordinator, even an archived one", () => {
    expect(
      decideCoordinatorRole({
        thread: { ...thread, coordinator: true, lifecycle: "archived" },
        make: false,
        coordinatorsInProject: 1,
      }).status,
    ).toBe("allowed");
  });
});

describe("starting workers", () => {
  it("refuses a thread that is not a coordinator and a coordinator set to Plan", () => {
    expect(
      decideCoordinatorStart({ ...start, caller: { ...coordinator, coordinator: false } }),
    ).toMatchObject({ status: "refused", reason: "unauthorized" });
    expect(
      decideCoordinatorStart({ ...start, caller: { ...coordinator, level: "plan" } }),
    ).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("starts at the coordinator's level unless a lower one is named, never a higher one", () => {
    expect(decideCoordinatorStart(start)).toEqual({ status: "start", level: "auto-accept-edits" });
    expect(decideCoordinatorStart({ ...start, requestedLevel: "approval-gated" })).toEqual({
      status: "start",
      level: "approval-gated",
    });
    expect(decideCoordinatorStart({ ...start, requestedLevel: "full-access" })).toMatchObject({
      status: "refused",
      reason: "policy",
    });
  });

  it("never starts a worker at Full access from a marked coordinator under Strict", () => {
    for (const strict of [true, undefined]) {
      const marked = {
        ...coordinator,
        level: "full-access",
        marked: true,
        ...(strict === undefined ? {} : { strict }),
      } as const;
      expect(decideCoordinatorStart({ ...start, caller: marked })).toEqual({
        status: "start",
        level: "auto-accept-edits",
      });
      expect(
        decideCoordinatorStart({ ...start, caller: marked, requestedLevel: "full-access" }),
      ).toMatchObject({ status: "refused", reason: "policy" });
    }
  });

  it("starts a marked coordinator's worker at the coordinator's level outside Strict, never above it", () => {
    const marked = { ...coordinator, level: "full-access", marked: true, strict: false } as const;
    expect(decideCoordinatorStart({ ...start, caller: marked })).toEqual({
      status: "start",
      level: "full-access",
    });
    expect(
      decideCoordinatorStart({
        ...start,
        caller: { ...marked, level: "approval-gated" },
        requestedLevel: "full-access",
      }),
    ).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("starts every worker at the level the person fixed, above the coordinator's own and despite its mark", () => {
    const marked = { ...coordinator, marked: true } as const;
    expect(
      decideCoordinatorStart({ ...start, caller: marked, fixedWorkerLevel: "full-access" }),
    ).toEqual({ status: "start", level: "full-access" });
    expect(
      decideCoordinatorStart({
        ...start,
        caller: marked,
        fixedWorkerLevel: "full-access",
        requestedLevel: "approval-gated",
      }),
    ).toEqual({ status: "start", level: "full-access" });
    expect(
      decideCoordinatorStart({
        ...start,
        fixedWorkerLevel: "approval-gated",
        requestedLevel: "full-access",
      }),
    ).toEqual({ status: "start", level: "approval-gated" });
    expect(
      decideCoordinatorStart({
        ...start,
        caller: { ...coordinator, level: "plan" },
        fixedWorkerLevel: "full-access",
      }),
    ).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("holds the open-worker and hourly bounds and turns a restricted start into a proposal", () => {
    expect(decideCoordinatorStart({ ...start, openWorkers: 6 })).toMatchObject({
      reason: "limit-reached",
    });
    expect(decideCoordinatorStart({ ...start, openWorkers: 6, openWorkerLimit: 8 }).status).toBe(
      "start",
    );
    expect(decideCoordinatorStart({ ...start, startsInLastHour: 59 }).status).toBe("start");
    expect(decideCoordinatorStart({ ...start, startsInLastHour: 60 })).toMatchObject({
      reason: "rate-limited",
    });
    expect(
      decideCoordinatorStart({ ...start, startsInLastHour: 2, bounds: { startsPerHour: 2 } }),
    ).toMatchObject({ reason: "rate-limited" });
    expect(
      decideCoordinatorStart({ ...start, startsInLastHour: 60, bounds: { startsPerHour: 61 } })
        .status,
    ).toBe("start");
    expect(decideCoordinatorStart({ ...start, starting: "propose-for-approval" }).status).toBe(
      "propose",
    );
  });

  it("always turns a designated planner's start into a proposal, even under Start without asking", () => {
    const planner = { ...coordinator, coordinator: false, designatedPlanner: true } as const;
    expect(decideCoordinatorStart({ ...start, caller: planner })).toEqual({
      status: "propose",
      level: "auto-accept-edits",
    });
  });

  it("reads a designated planner as a coordinator, but never a worker or an archived thread", () => {
    const facts = {
      lifecycle: "active",
      coordinator: false,
      startedByCoordinator: false,
      designatedPlanner: true,
    } as const;
    expect(readsAsCoordinator(facts)).toBe(true);
    expect(readsAsCoordinator({ ...facts, designatedPlanner: false })).toBe(false);
    expect(readsAsCoordinator({ ...facts, startedByCoordinator: true })).toBe(false);
    expect(readsAsCoordinator({ ...facts, lifecycle: "archived" })).toBe(false);
  });

  it("lets a Project's own choice win over Settings", () => {
    expect(
      coordinatorStartingFor({
        settings: "start-without-asking",
        overrides: { p: "propose-for-approval" } as never,
        projectId: "p",
      }),
    ).toBe("propose-for-approval");
    expect(
      coordinatorStartingFor({ settings: undefined, overrides: undefined, projectId: "p" }),
    ).toBe("start-without-asking");
  });
});

describe("waking for a message", () => {
  const idle = {
    messageWake: true,
    coordinatorThreadId: undefined,
    coordinatorWakeOff: false,
    idle: true,
  };
  const wake = {
    recipient: idle,
    senderThreadId: "sender",
    hop: 0,
    wakeTurnRunning: false,
    wakeTurnsInLastHour: 0,
  };

  it("wakes an idle thread whose switch is on, and only that", () => {
    expect(decideMessageWake(wake).status).toBe("wake");
    expect(decideMessageWake({ ...wake, recipient: { ...idle, messageWake: false } })).toEqual({
      status: "carry",
      reason: "switch-off",
    });
    expect(decideMessageWake({ ...wake, recipient: { ...idle, idle: false } })).toEqual({
      status: "carry",
      reason: "busy",
    });
  });

  it("wakes a worker for its own coordinator unless a person turned that off", () => {
    const worker = { ...idle, messageWake: false, coordinatorThreadId: "sender" };
    expect(decideMessageWake({ ...wake, recipient: worker }).status).toBe("wake");
    expect(
      decideMessageWake({ ...wake, recipient: { ...worker, coordinatorWakeOff: true } }).status,
    ).toBe("carry");
    expect(decideMessageWake({ ...wake, recipient: worker, senderThreadId: "other" }).status).toBe(
      "carry",
    );
  });

  it("expects a worker's change to wake the coordinator only while its switch and both bounds allow it", () => {
    const turn = { messageWake: true, wakeHop: undefined, wakeTurnsInLastHour: 0 };
    expect(workerChangeWouldWake(turn)).toBe(true);
    expect(workerChangeWouldWake({ ...turn, messageWake: false })).toBe(false);
    expect(workerChangeWouldWake({ ...turn, wakeTurnsInLastHour: 29 })).toBe(true);
    expect(workerChangeWouldWake({ ...turn, wakeTurnsInLastHour: 30 })).toBe(false);
    // The worker's turn is one hop on from the wake, and its answer the next.
    expect(workerChangeWouldWake({ ...turn, wakeHop: 7 })).toBe(true);
    expect(workerChangeWouldWake({ ...turn, wakeHop: 8 })).toBe(false);
    expect(workerChangeWouldWake({ ...turn, wakeHop: 8, bounds: { rounds: 20 } })).toBe(true);
    expect(workerChangeWouldWake({ ...turn, bounds: { rounds: 1 } })).toBe(false);
  });

  it("lets a wake no agent's answer caused pass the rounds, but not the hourly bound or the switch", () => {
    const own = { ...wake, countsRounds: false };
    expect(decideMessageWake({ ...own, hop: 40 }).status).toBe("wake");
    expect(decideMessageWake({ ...own, hop: 40, wakeTurnsInLastHour: 30 })).toEqual({
      status: "carry",
      reason: "hourly",
    });
    expect(
      decideMessageWake({ ...own, hop: 40, recipient: { ...idle, messageWake: false } }),
    ).toEqual({ status: "carry", reason: "switch-off" });
  });

  it("stops two agents waking each other after ten rounds and thirty turns an hour by default", () => {
    expect(decideMessageWake({ ...wake, hop: 9 }).status).toBe("wake");
    expect(decideMessageWake({ ...wake, hop: 10 })).toEqual({
      status: "carry",
      reason: "hops",
    });
    expect(decideMessageWake({ ...wake, wakeTurnsInLastHour: 29 }).status).toBe("wake");
    expect(decideMessageWake({ ...wake, wakeTurnsInLastHour: 30 })).toEqual({
      status: "carry",
      reason: "hourly",
    });
    expect(decideMessageWake({ ...wake, wakeTurnRunning: true }).status).toBe("carry");
  });

  it("holds a coordinator's own round and hourly bounds where a person set them", () => {
    const bounds = { rounds: 2, wakesPerHour: 40 };
    expect(decideMessageWake({ ...wake, bounds, hop: 2 })).toEqual({
      status: "carry",
      reason: "hops",
    });
    expect(decideMessageWake({ ...wake, bounds, hop: 1, wakeTurnsInLastHour: 39 }).status).toBe(
      "wake",
    );
    expect(decideMessageWake({ ...wake, bounds, wakeTurnsInLastHour: 40 })).toEqual({
      status: "carry",
      reason: "hourly",
    });
    // A bound the person left out keeps its default.
    expect(decideMessageWake({ ...wake, bounds: { rounds: 2 }, wakeTurnsInLastHour: 30 })).toEqual({
      status: "carry",
      reason: "hourly",
    });
  });

  it("holds a thread no coordinator bounds to the message-wake bounds set in Settings", () => {
    const defaults = { rounds: 3, wakesPerHour: 5 };
    expect(decideMessageWake({ ...wake, defaults, hop: 3 })).toEqual({
      status: "carry",
      reason: "hops",
    });
    expect(decideMessageWake({ ...wake, defaults, wakeTurnsInLastHour: 5 })).toEqual({
      status: "carry",
      reason: "hourly",
    });
    // A coordinator's own bounds still win over Settings.
    expect(decideMessageWake({ ...wake, defaults, bounds: { rounds: 8 }, hop: 5 }).status).toBe(
      "wake",
    );
  });

  it("notices a worker finishing, waiting, or Done, not starting to work", () => {
    expect(coordinatorNoticeFor("working", "idle")).toBe(true);
    expect(coordinatorNoticeFor("working", "waiting-for-person")).toBe(true);
    expect(coordinatorNoticeFor("idle", "done")).toBe(true);
    expect(coordinatorNoticeFor("idle", "working")).toBe(false);
    expect(coordinatorNoticeFor(undefined, "idle")).toBe(false);
  });

  it("formats closed-set host evidence facts without carrying free text", () => {
    expect(formatCoordinatorEvidenceFacts(undefined)).toBe("");
    expect(formatCoordinatorEvidenceFacts({ changedFiles: 0 })).toBe("");
    expect(
      formatCoordinatorEvidenceFacts({
        pullRequest: { number: 42, state: "open", checks: "passing" },
        changedFiles: 3,
        insertions: 48,
        deletions: 12,
      }),
    ).toBe(", PR #42 open checks:passing, 3 files +48/-12");
    expect(
      formatCoordinatorEvidenceFacts({
        pullRequest: { number: 7, state: "draft", checks: "unknown" },
        changedFiles: 1,
      }),
    ).toBe(", PR #7 draft, 1 file");
  });

  it("validates staged worker after dependencies and baseFromDependency rules", () => {
    const ownWorkers = new Map([
      ["w1", { id: "w1", lifecycle: "active", settled: true, branchIntent: "octant/worker-1" }],
      ["w2", { id: "w2", lifecycle: "active", settled: false, branchIntent: "octant/worker-2" }],
      ["w3", { id: "w3", lifecycle: "archived", settled: false, branchIntent: "octant/worker-3" }],
    ]);
    expect(validateCoordinatorAfter({ after: undefined, ownWorkers })).toEqual({
      status: "ready",
      dependencyIds: [],
    });
    expect(
      validateCoordinatorAfter({ after: undefined, baseFromDependency: true, ownWorkers }).status,
    ).toBe("refused");
    expect(
      validateCoordinatorAfter({
        after: ["w1@proj"],
        baseFromDependency: true,
        ownWorkers,
      }),
    ).toEqual({
      status: "ready",
      dependencyIds: ["w1"],
      baseBranch: "octant/worker-1",
    });
    expect(validateCoordinatorAfter({ after: ["w1", "w2"], ownWorkers })).toEqual({
      status: "wait",
      dependencyIds: ["w1", "w2"],
      pendingIds: ["w2"],
    });
    expect(
      validateCoordinatorAfter({ after: ["w1", "w2"], baseFromDependency: true, ownWorkers })
        .status,
    ).toBe("refused");
    expect(validateCoordinatorAfter({ after: ["w1", "w1"], ownWorkers }).status).toBe("refused");
    expect(validateCoordinatorAfter({ after: ["foreign"], ownWorkers }).status).toBe("refused");
    expect(validateCoordinatorAfter({ after: ["w3"], ownWorkers }).status).toBe("refused");
  });

  it("refuses work after a prerequisite that can never settle, and says which and why", () => {
    const ownWorkers = new Map([
      ["gone", { id: "gone", lifecycle: "archived", settled: false, ended: "deleted" as const }],
      [
        "no",
        {
          id: "no",
          lifecycle: "archived",
          settled: false,
          ended: "declined" as const,
          title: "Build release candidate",
        },
      ],
      [
        "never",
        { id: "never", lifecycle: "archived", settled: false, ended: "not-started" as const },
      ],
      ["away", { id: "away", lifecycle: "archived", settled: false, ended: "moved" as const }],
    ]);
    expect(validateCoordinatorAfter({ after: ["gone"], ownWorkers })).toEqual({
      status: "refused",
      reason: "policy",
      message: "Worker gone was deleted, so work cannot run after it.",
    });
    expect(validateCoordinatorAfter({ after: ["no"], ownWorkers })).toEqual({
      status: "refused",
      reason: "policy",
      message: '"Build release candidate" (no) was declined, so work cannot run after it.',
    });
    expect(validateCoordinatorAfter({ after: ["never"], ownWorkers })).toMatchObject({
      status: "refused",
      message: "Worker never never started, so work cannot run after it.",
    });
    expect(validateCoordinatorAfter({ after: ["away"], ownWorkers })).toMatchObject({
      status: "refused",
      message: "Worker away moved to another Project, so work here cannot run after it.",
    });
  });
});

describe("the threads tool for a coordinator", () => {
  const code = {
    mode: "code",
    posture: "plan",
    profileAllowsRead: true,
    profileAllowsSend: true,
    profileAllowsBoard: true,
    messagingCarried: true,
    plannerThread: false,
  } as const;

  it("offers messaging and start by the coordinator's own level, though its turn runs in Plan", () => {
    expect(
      threadsToolOperations({
        ...code,
        coordinatorLevel: "approval-gated",
        profileAllowsStart: true,
      }),
    ).toEqual(["help", "list", "read", "wait", "send", "acknowledge", "receipts", "start"]);
    expect(
      threadsToolOperations({ ...code, coordinatorLevel: "plan", profileAllowsStart: true }),
    ).toEqual(["help", "list", "read", "wait"]);
    expect(threadsToolOperations({ ...code, profileAllowsStart: true })).not.toContain("start");
  });

  it("lets a Project's own auto-review choice win over Settings and defaults to off", () => {
    expect(
      coordinatorAutoReviewFor({ settings: undefined, overrides: undefined, projectId: "p" }),
    ).toBe(false);
    expect(
      coordinatorAutoReviewFor({
        settings: false,
        overrides: { p: true } as never,
        projectId: "p",
      }),
    ).toBe(true);
    expect(
      coordinatorAutoReviewFor({
        settings: true,
        overrides: { p: false } as never,
        projectId: "p",
      }),
    ).toBe(false);
  });

  it("offers escalate only to a Code worker thread outside Plan", () => {
    expect(
      threadsToolOperations({
        ...code,
        posture: "auto-accept-edits",
        workerOfCoordinator: true,
      }),
    ).toContain("escalate");
    expect(
      threadsToolOperations({
        ...code,
        posture: "plan",
        workerOfCoordinator: true,
      }),
    ).not.toContain("escalate");
    expect(
      threadsToolOperations({
        ...code,
        posture: "auto-accept-edits",
        workerOfCoordinator: false,
      }),
    ).not.toContain("escalate");
  });
});

describe("whom a worker's request asks first", () => {
  it("asks the person at once only for a block and a needed decision", () => {
    expect(workerEscalationAsksFirst("blocked")).toBe("person");
    expect(workerEscalationAsksFirst("needs-decision")).toBe("person");
    expect(workerEscalationAsksFirst("ambiguous")).toBe("coordinator");
    expect(workerEscalationAsksFirst("scope-change")).toBe("coordinator");
  });
});
