import type {
  AutomationOpaqueReference,
  AutomationThreadId,
  ProjectId,
  UtcTimestamp,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { decideRoutineFromAgent } from "./automationPolicy";
import {
  THREAD_FINISH_REMOTE_POLL_INITIAL_MS,
  THREAD_FINISH_REMOTE_POLL_MAX_MS,
  decideThreadFinishWaitArming,
  defaultThreadFinishWaitExpiry,
  evaluateThreadFinishWait,
  isThreadFinishConditionMetNow,
  nextRemoteFinishWaitPoll,
  quietRoutineTargetIsClear,
  type ThreadFinishTargetFacts,
} from "./automationThreadFinishPolicy";

const TARGET_ID = "44444444-4444-4444-8444-444444444444" as AutomationThreadId;
const ORIGIN_ID = "33333333-3333-4333-8333-333333333333" as AutomationThreadId;
const PROJECT_ID = "55555555-5555-4555-8555-555555555555" as ProjectId;
const ARMED_AT = "2026-11-28T10:00:00.000Z" as UtcTimestamp;
const EXPIRES_AT = defaultThreadFinishWaitExpiry(ARMED_AT);

function presentTarget(
  overrides: Partial<Extract<ThreadFinishTargetFacts, { readonly kind: "present" }>> = {},
): Extract<ThreadFinishTargetFacts, { readonly kind: "present" }> {
  return {
    kind: "present",
    threadId: String(TARGET_ID),
    mode: "code",
    projectId: String(PROJECT_ID),
    working: false,
    hasOpenRequest: false,
    hasPendingDecision: false,
    hasQueuedMessage: false,
    done: false,
    latestCompletedTurn: {
      turnId: "turn-2",
      completedAt: "2026-11-28T10:15:00.000Z" as UtcTimestamp,
    },
    ...overrides,
  };
}

it("requires affirmative evidence that the quiet routine still owns an idle thread with no asks", () => {
  expect(quietRoutineTargetIsClear(presentTarget(), "turn-2", 0)).toBe(true);
  expect(quietRoutineTargetIsClear(presentTarget(), "earlier", 0)).toBe(false);
  expect(quietRoutineTargetIsClear({ kind: "offline" }, "turn-2", 0)).toBe(false);
  for (const held of [
    { working: true },
    { hasOpenRequest: true },
    { hasPendingDecision: true },
    { hasQueuedMessage: true },
    { done: true },
  ]) {
    expect(quietRoutineTargetIsClear(presentTarget(held), "turn-2", 0)).toBe(false);
  }
});

it("preserves a pending merge watch and refuses quiet settlement without wake-up evidence", () => {
  for (const mode of ["code", "work"] as const) {
    expect(quietRoutineTargetIsClear(presentTarget({ mode }), "turn-2", 1)).toBe(false);
    expect(quietRoutineTargetIsClear(presentTarget({ mode }), "turn-2", undefined)).toBe(false);
  }
});

describe("thread-finished arming and evaluation policy", () => {
  it("refuses self-wait, child-run wait, and waits past per-thread or host bounds", () => {
    const base = {
      originThreadId: String(ORIGIN_ID),
      targetThreadId: String(TARGET_ID),
      isTargetChildOfOrigin: false,
      targetAvailable: true,
      activeWaitsForOriginThread: 0,
      activeWaitsForHost: 0,
      armedAt: ARMED_AT,
      expiresAt: EXPIRES_AT,
    };
    expect(decideThreadFinishWaitArming(base)).toEqual({ kind: "allowed" });
    expect(
      decideThreadFinishWaitArming({ ...base, targetThreadId: String(ORIGIN_ID) }),
    ).toMatchObject({ kind: "refused", reason: "self-wait" });
    expect(decideThreadFinishWaitArming({ ...base, isTargetChildOfOrigin: true })).toMatchObject({
      kind: "refused",
      reason: "child-run-wait",
    });
    expect(decideThreadFinishWaitArming({ ...base, activeWaitsForOriginThread: 8 })).toMatchObject({
      kind: "refused",
      reason: "thread-wait-limit",
      message: "A thread can have at most 8 waits for other threads at once.",
    });
    expect(decideThreadFinishWaitArming({ ...base, activeWaitsForHost: 32 })).toMatchObject({
      kind: "refused",
      reason: "host-wait-limit",
      message: "This computer can have at most 32 waits for other threads at once.",
    });
  });

  it("fires turn-finished only when idle with no open request, pending decision, or queued message and a new completed turn", () => {
    const wait = {
      targetThreadId: TARGET_ID,
      targetMode: "code" as const,
      targetProjectId: PROJECT_ID,
      condition: "turn-finished" as const,
      armedAt: ARMED_AT,
      expiresAt: EXPIRES_AT,
      baselineTurnId: "turn-1" as AutomationOpaqueReference,
      state: "armed" as const,
    };
    const now = "2026-11-28T10:20:00.000Z" as UtcTimestamp;

    expect(evaluateThreadFinishWait({ wait, target: presentTarget(), now })).toEqual({
      kind: "fire",
      attestedTurnId: "turn-2",
      finishedAt: "2026-11-28T10:15:00.000Z",
    });

    // Still working, waiting on approval/question, pending decision, or queued message never fires.
    expect(
      evaluateThreadFinishWait({ wait, target: presentTarget({ working: true }), now }),
    ).toEqual({ kind: "waiting" });
    expect(
      evaluateThreadFinishWait({ wait, target: presentTarget({ hasOpenRequest: true }), now }),
    ).toEqual({ kind: "waiting" });
    expect(
      evaluateThreadFinishWait({ wait, target: presentTarget({ hasPendingDecision: true }), now }),
    ).toEqual({ kind: "waiting" });
    expect(
      evaluateThreadFinishWait({ wait, target: presentTarget({ hasQueuedMessage: true }), now }),
    ).toEqual({ kind: "waiting" });

    // Baseline turn from before arming or a turn completed before arming never fires.
    expect(
      evaluateThreadFinishWait({
        wait,
        target: presentTarget({
          latestCompletedTurn: {
            turnId: "turn-1",
            completedAt: "2026-11-28T10:15:00.000Z" as UtcTimestamp,
          },
        }),
        now,
      }),
    ).toEqual({ kind: "waiting" });
    expect(
      evaluateThreadFinishWait({
        wait,
        target: presentTarget({
          latestCompletedTurn: {
            turnId: "turn-old",
            completedAt: "2026-11-28T09:59:59.000Z" as UtcTimestamp,
          },
        }),
        now,
      }),
    ).toEqual({ kind: "waiting" });
  });

  it("holds stale finishes past the lateness window as missed, expires after 7 days, and marks missing targets unavailable", () => {
    const wait = {
      targetThreadId: TARGET_ID,
      targetMode: "code" as const,
      targetProjectId: PROJECT_ID,
      condition: "turn-finished" as const,
      armedAt: ARMED_AT,
      expiresAt: EXPIRES_AT,
      state: "armed" as const,
    };

    // More than 24h after completion -> missed.
    expect(
      evaluateThreadFinishWait({
        wait,
        target: presentTarget({
          latestCompletedTurn: {
            turnId: "turn-2",
            completedAt: "2026-11-28T10:15:00.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-29T10:15:01.000Z" as UtcTimestamp,
      }),
    ).toMatchObject({ kind: "missed", attestedTurnId: "turn-2" });

    // Past 7-day expiry with no completion -> expired.
    expect(
      evaluateThreadFinishWait({
        wait,
        target: presentTarget({ working: true }),
        now: "2026-12-05T10:00:00.000Z" as UtcTimestamp,
      }),
    ).toMatchObject({ kind: "expired" });

    // Missing or moved target -> unavailable, never fires.
    expect(
      evaluateThreadFinishWait({
        wait,
        target: { kind: "unavailable", reason: "deleted" },
        now: "2026-11-28T10:20:00.000Z" as UtcTimestamp,
      }),
    ).toMatchObject({ kind: "unavailable", reason: "deleted" });
  });

  it("evaluates done waits only on unambiguous done truth and detects already-met targets", () => {
    const doneWait = {
      targetThreadId: TARGET_ID,
      targetMode: "code" as const,
      targetProjectId: PROJECT_ID,
      condition: "done" as const,
      armedAt: ARMED_AT,
      expiresAt: EXPIRES_AT,
      state: "armed" as const,
    };
    const now = "2026-11-28T10:20:00.000Z" as UtcTimestamp;

    expect(
      evaluateThreadFinishWait({ wait: doneWait, target: presentTarget({ done: false }), now }),
    ).toEqual({ kind: "waiting" });
    // Pre-existing Done evidence from before arming never fires or goes missed.
    expect(
      evaluateThreadFinishWait({
        wait: doneWait,
        target: presentTarget({
          done: true,
          doneAt: "2026-11-28T09:59:59.000Z" as UtcTimestamp,
        }),
        now,
      }),
    ).toEqual({ kind: "waiting" });
    expect(
      evaluateThreadFinishWait({
        wait: doneWait,
        target: presentTarget({
          done: true,
          doneAt: "2026-11-28T10:18:00.000Z" as UtcTimestamp,
        }),
        now,
      }),
    ).toEqual({
      kind: "fire",
      attestedTurnId: "turn-2",
      finishedAt: "2026-11-28T10:18:00.000Z",
    });

    expect(isThreadFinishConditionMetNow(presentTarget({ done: true }), "done")).toBe(true);
    expect(isThreadFinishConditionMetNow(presentTarget({ done: false }), "done")).toBe(false);
    expect(isThreadFinishConditionMetNow(presentTarget({ working: true }), "turn-finished")).toBe(
      false,
    );
    expect(isThreadFinishConditionMetNow(presentTarget({ working: false }), "turn-finished")).toBe(
      true,
    );
  });

  it("arms an agent-proposed finish wait with no card outside Strict, and keeps it on the card under Strict at every level", () => {
    const wait = {
      requestedByPerson: true,
      followUp: false,
      finishWait: true,
      startActiveAtFullAccess: true,
      readOutsideContent: false,
    } as const;
    for (const posture of ["approval-gated", "full-access"] as const) {
      expect(decideRoutineFromAgent({ ...wait, posture, strict: false })).toBe("create-active");
      expect(decideRoutineFromAgent({ ...wait, posture, strict: true })).toBe("ask-on-card");
    }
  });

  it("admits cross-host arming under the same bounds and backs off polling from 30 seconds to 15 minutes", () => {
    const memberId = "77777777-7777-4777-8777-777777777777";
    expect(
      decideThreadFinishWaitArming({
        originThreadId: String(ORIGIN_ID),
        targetThreadId: String(TARGET_ID),
        targetMemberId: memberId,
        isTargetChildOfOrigin: false,
        targetAvailable: true,
        activeWaitsForOriginThread: 0,
        activeWaitsForHost: 0,
        armedAt: ARMED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).toEqual({ kind: "allowed" });

    // Bounds still apply to cross-host waits (8 per thread, 32 per host, no child-run waits).
    expect(
      decideThreadFinishWaitArming({
        originThreadId: String(ORIGIN_ID),
        targetThreadId: String(TARGET_ID),
        targetMemberId: memberId,
        isTargetChildOfOrigin: true,
        targetAvailable: true,
        activeWaitsForOriginThread: 0,
        activeWaitsForHost: 0,
        armedAt: ARMED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).toMatchObject({ kind: "refused", reason: "child-run-wait" });

    // Polling schedule: 30s -> 60s -> 120s -> 240s -> 480s -> 900s cap, reset on state change.
    expect(THREAD_FINISH_REMOTE_POLL_INITIAL_MS).toBe(30_000);
    expect(THREAD_FINISH_REMOTE_POLL_MAX_MS).toBe(15 * 60_000);
    const delays: number[] = [];
    let poll = nextRemoteFinishWaitPoll({ nowMs: 1_000, observedKey: "working" });
    delays.push(poll.nextPollAtMs - 1_000);
    for (let i = 0; i < 6; i += 1) {
      const nowMs = poll.nextPollAtMs;
      poll = nextRemoteFinishWaitPoll({ nowMs, observedKey: "working", previous: poll });
      delays.push(poll.nextPollAtMs - nowMs);
    }
    expect(delays).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000]);

    // A state transition resets backoff to 30 seconds.
    const reset = nextRemoteFinishWaitPoll({
      nowMs: poll.nextPollAtMs,
      observedKey: "waiting",
      previous: poll,
    });
    expect(reset.attempts).toBe(1);
    expect(reset.nextPollAtMs - poll.nextPollAtMs).toBe(30_000);
  });

  it("evaluates cross-host turn-finished and done waits against baseline without clock-skew false negatives", () => {
    const memberId = "77777777-7777-4777-8777-777777777777" as never;
    const waitId = "88888888-8888-4888-8888-888888888888" as never;
    const remoteTurnWait = {
      waitId,
      targetThreadId: TARGET_ID,
      targetMode: "code" as const,
      targetProjectId: PROJECT_ID,
      targetMemberId: memberId,
      condition: "turn-finished" as const,
      armedAt: "2026-11-28T10:00:05.000Z" as UtcTimestamp,
      expiresAt: EXPIRES_AT,
      baselineTurnId: "turn-1" as AutomationOpaqueReference,
      baselineTurnAt: "2026-11-28T09:59:50.000Z" as UtcTimestamp,
      state: "armed" as const,
    };

    // Remote clock 3s behind waiting host: turn-2 finishes at 10:00:02Z (>= baselineTurnAt 09:59:50Z) -> fires.
    expect(
      evaluateThreadFinishWait({
        wait: remoteTurnWait,
        target: presentTarget({
          latestCompletedTurn: {
            turnId: "turn-2",
            completedAt: "2026-11-28T10:00:02.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-28T10:00:35.000Z" as UtcTimestamp,
      }),
    ).toEqual({
      kind: "fire",
      attestedTurnId: "turn-2",
      finishedAt: "2026-11-28T10:00:02.000Z",
    });

    // Stale turn older than baselineTurnAt never fires.
    expect(
      evaluateThreadFinishWait({
        wait: remoteTurnWait,
        target: presentTarget({
          latestCompletedTurn: {
            turnId: "turn-0",
            completedAt: "2026-11-28T09:59:00.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-28T10:00:35.000Z" as UtcTimestamp,
      }),
    ).toEqual({ kind: "waiting" });

    // Remote done wait armed while NOT done: marking done without a new turn fires once with deterministic id.
    const remoteDoneWait = {
      ...remoteTurnWait,
      condition: "done" as const,
      baselineDone: false,
    };
    expect(
      evaluateThreadFinishWait({
        wait: remoteDoneWait,
        target: presentTarget({
          done: true,
          latestCompletedTurn: {
            turnId: "turn-1",
            completedAt: "2026-11-28T09:59:50.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-28T10:05:00.000Z" as UtcTimestamp,
      }),
    ).toEqual({
      kind: "fire",
      attestedTurnId: `done:${String(waitId)}`,
      finishedAt: "2026-11-28T10:05:00.000Z",
    });

    // Remote done wait armed while ALREADY done does not fire retroactively on the same turn.
    expect(
      evaluateThreadFinishWait({
        wait: { ...remoteDoneWait, baselineDone: true },
        target: presentTarget({
          done: true,
          latestCompletedTurn: {
            turnId: "turn-1",
            completedAt: "2026-11-28T09:59:50.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-28T10:05:00.000Z" as UtcTimestamp,
      }),
    ).toEqual({ kind: "waiting" });

    // Offline remote stays armed until expiry; revoked grant becomes unavailable.
    expect(
      evaluateThreadFinishWait({
        wait: remoteTurnWait,
        target: { kind: "offline" },
        now: "2026-11-28T10:05:00.000Z" as UtcTimestamp,
      }),
    ).toEqual({ kind: "waiting" });
    expect(
      evaluateThreadFinishWait({
        wait: remoteTurnWait,
        target: { kind: "unavailable", reason: "grant-removed" },
        now: "2026-11-28T10:05:00.000Z" as UtcTimestamp,
      }),
    ).toMatchObject({ kind: "unavailable", reason: "grant-removed" });
  });

  it("evaluates remote done waits against doneAt rather than an older turn timestamp", () => {
    const memberId = "77777777-7777-4777-8777-777777777777" as never;
    const waitId = "88888888-8888-4888-8888-888888888889" as never;
    const remoteDoneWait = {
      waitId,
      targetThreadId: TARGET_ID,
      targetMode: "code" as const,
      targetProjectId: PROJECT_ID,
      targetMemberId: memberId,
      condition: "done" as const,
      armedAt: "2026-11-28T10:00:00.000Z" as UtcTimestamp,
      expiresAt: "2026-12-05T10:00:00.000Z" as UtcTimestamp,
      baselineTurnId: "turn-1" as AutomationOpaqueReference,
      baselineTurnAt: "2026-11-28T09:50:00.000Z" as UtcTimestamp,
      baselineDone: false,
      state: "armed" as const,
    };

    // Turn finished 2 days ago, person marks the remote thread done just now -> fires cleanly (not missed!).
    expect(
      evaluateThreadFinishWait({
        wait: remoteDoneWait,
        target: presentTarget({
          done: true,
          doneAt: "2026-11-30T10:19:30.000Z" as UtcTimestamp,
          latestCompletedTurn: {
            turnId: "turn-2",
            completedAt: "2026-11-28T10:15:00.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-30T10:20:00.000Z" as UtcTimestamp,
      }),
    ).toEqual({
      kind: "fire",
      attestedTurnId: "turn-2",
      finishedAt: "2026-11-30T10:19:30.000Z",
    });

    // If doneAt itself is >24h old when observed after being offline -> held as missed.
    expect(
      evaluateThreadFinishWait({
        wait: remoteDoneWait,
        target: presentTarget({
          done: true,
          doneAt: "2026-11-28T10:16:00.000Z" as UtcTimestamp,
          latestCompletedTurn: {
            turnId: "turn-2",
            completedAt: "2026-11-28T10:15:00.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-30T10:20:00.000Z" as UtcTimestamp,
      }),
    ).toMatchObject({
      kind: "missed",
      attestedTurnId: "turn-2",
      finishedAt: "2026-11-28T10:16:00.000Z",
    });
  });

  it("fires a cross-host wait with no baseline turn even when the remote clock lags behind local armedAt", () => {
    const memberId = "77777777-7777-4777-8777-777777777777" as never;
    const waitId = "88888888-8888-4888-8888-888888888890" as never;
    const noBaselineWait = {
      waitId,
      targetThreadId: TARGET_ID,
      targetMode: "code" as const,
      targetProjectId: PROJECT_ID,
      targetMemberId: memberId,
      condition: "turn-finished" as const,
      armedAt: "2026-11-28T10:00:05.000Z" as UtcTimestamp,
      expiresAt: EXPIRES_AT,
      baselineDone: false,
      state: "armed" as const,
    };

    // Remote clock is 5s behind local armedAt: first turn completes 2s after arming at 10:00:02Z.
    expect(
      evaluateThreadFinishWait({
        wait: noBaselineWait,
        target: presentTarget({
          latestCompletedTurn: {
            turnId: "turn-first",
            completedAt: "2026-11-28T10:00:02.000Z" as UtcTimestamp,
          },
        }),
        now: "2026-11-28T10:00:35.000Z" as UtcTimestamp,
      }),
    ).toEqual({
      kind: "fire",
      attestedTurnId: "turn-first",
      finishedAt: "2026-11-28T10:00:02.000Z",
    });
  });
});
