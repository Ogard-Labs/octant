import { describe, expect, it } from "vitest";
import type {
  AutomationOpaqueReference,
  AutomationThreadId,
  ProjectId,
  UtcTimestamp,
} from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_FENCE_CAUSES,
  SCRIPTED_WORKFLOW_PAUSE_REASONS,
  SCRIPTED_WORKFLOW_REFUSAL_REASONS,
  SCRIPTED_WORKFLOW_RUN_EVENT_SHORT_NAMES,
  decodeScriptedWorkflowRunEvent,
  type ScriptedWorkflowRunEvent,
} from "@octant/contracts/scripted-workflows";
import {
  SCRIPTED_WORKFLOW_RECEIVER_ANSWERS,
  SCRIPTED_WORKFLOW_REFUSAL_ACTIONS,
  canonicalizeScriptedWorkflowJson,
  answerScriptedWorkflowCall,
  checkScriptedWorkflowNewCall,
  classifyScriptedWorkflowClaim,
  compareScriptedWorkflowLevels,
  foldScriptedWorkflowRun,
  isScriptedWorkflowDrainObligation,
  isScriptedWorkflowRefIssued,
  isScriptedWorkflowRevoked,
  judgeScriptedWorkflowIdle,
  judgeScriptedWorkflowThreadWait,
  lowerScriptedWorkflowLevel,
  readScriptedWorkflowDuration,
  scriptedWorkflowCommandsAdmitted,
  scriptedWorkflowLimitOfPause,
  scriptedWorkflowPauseButtons,
  scriptedWorkflowPredecessorHolds,
  scriptedWorkflowRecordedResult,
  scriptedWorkflowRefusalReason,
  scriptedWorkflowWaitId,
  scriptedWorkflowTurnEndOutcome,
  readScriptedWorkflowThreadRef,
  settleScriptedWorkflowAgentStep,
  type ScriptedWorkflowAgentSettlementInput,
  type ScriptedWorkflowFoldedRun,
} from "./scriptedWorkflowPolicy";
import {
  evaluateThreadFinishWait,
  type ThreadFinishTargetFacts,
} from "./automationThreadFinishPolicy";

const RUN_ID = "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e";
const PROJECT_ID = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
const DEFINITION_ID = "2d8b5c74-7f20-4ea0-9f70-3b4c5d6e7f80";
const REVISION_ID = "3e9c6d85-8031-4fb1-a081-4c5d6e7f8091";
const DIGEST = `sha256:${"a".repeat(64)}`;
const T0 = "2026-12-14T10:00:00.000Z" as UtcTimestamp;
const at = (seconds: number) =>
  new Date(Date.parse(T0) + seconds * 1_000).toISOString() as UtcTimestamp;

const FULL_NAME_OF = new Map(
  Object.entries(SCRIPTED_WORKFLOW_RUN_EVENT_SHORT_NAMES).map(([full, short]) => [short, full]),
);

function history(
  ...entries: ReadonlyArray<
    readonly [ScriptedWorkflowRunEvent["name"], Record<string, unknown>, UtcTimestamp?]
  >
): ReadonlyArray<ScriptedWorkflowRunEvent> {
  return entries.map(([name, payload, occurredAt], index) => {
    const event = decodeScriptedWorkflowRunEvent({
      eventName: FULL_NAME_OF.get(name) ?? "",
      payload: { runId: RUN_ID, ...payload },
      aggregateVersion: index + 1,
      occurredAt: occurredAt ?? T0,
    });
    if (event === undefined) throw new Error(`unknown event ${name}`);
    return event;
  });
}

const started = [
  "run-started",
  {
    projectId: PROJECT_ID,
    definitionId: DEFINITION_ID,
    revisionId: REVISION_ID,
    authorizationEpoch: 1,
    approvalDigest: DIGEST,
    workflow: "triage",
    runLevel: "auto",
    rootRunId: RUN_ID,
    ancestors: [],
    origin: "person",
    input: {},
    requestDigest: DIGEST,
  },
] as const;

const agentStep = (seq: number, name: string) =>
  [
    "step-requested",
    {
      seq,
      attempt: 1,
      kind: "agent",
      form: "call",
      name,
      argsDigest: DIGEST,
      request: { brief: "Triage the issue.", corrections: 2, timeoutMs: 7_200_000 },
      deadline: at(7_200),
    },
  ] as const;

const claimFields = { seq: 1, attempt: 1, slot: "first", claim: 1 } as const;
const workIdentity = {
  mode: "work",
  requestId: "4fad7e96-9142-4ac2-b192-5d6e7f8091a2",
  turnId: "5abe8fa7-a253-4bd3-8203-6e7f8091a2b3",
} as const;

function fold(events: ReadonlyArray<ScriptedWorkflowRunEvent>): ScriptedWorkflowFoldedRun {
  const run = foldScriptedWorkflowRun(events);
  if (run === undefined) throw new Error("no run");
  return run;
}

function onlyClaim(run: ScriptedWorkflowFoldedRun) {
  const claim = run.steps[0]?.attempts[0]?.claims[0];
  if (claim === undefined) throw new Error("no claim");
  return claim;
}

const settlement = (
  overrides: Partial<ScriptedWorkflowAgentSettlementInput>,
): ScriptedWorkflowAgentSettlementInput => ({
  cancelRequested: false,
  now: at(10),
  deadline: at(100),
  hasSchema: false,
  corrections: 2,
  correctionsUsed: 0,
  resumeAtResetByDefault: false,
  ...overrides,
});

describe("scripted workflow policy", () => {
  it("orders levels from ask first to full access", () => {
    expect(compareScriptedWorkflowLevels("ask-first", "auto-accept-edits")).toBeLessThan(0);
    expect(compareScriptedWorkflowLevels("auto-accept-edits", "auto")).toBeLessThan(0);
    expect(compareScriptedWorkflowLevels("auto", "full-access")).toBeLessThan(0);
    expect(compareScriptedWorkflowLevels("full-access", "full-access")).toBe(0);
    expect(lowerScriptedWorkflowLevel("full-access", "auto-accept-edits")).toBe(
      "auto-accept-edits",
    );
    expect(lowerScriptedWorkflowLevel("ask-first", "auto")).toBe("ask-first");
  });

  it("refuses a step name used twice in one run", () => {
    const run = fold(history(started, ["run-admitted", {}], agentStep(1, "check-1")));
    const call = (name: string) => ({
      seq: 2,
      kind: "step" as const,
      form: "call" as const,
      name,
      argsDigest: DIGEST,
    });

    expect(checkScriptedWorkflowNewCall(run, call("check-1"), 200)).toEqual({
      status: "refused",
      failure: "invalid-arguments",
      message: 'Step name "check-1" is used twice in this run.',
    });
    expect(checkScriptedWorkflowNewCall(run, call("check-2"), 200)).toEqual({ status: "allowed" });
    expect(checkScriptedWorkflowNewCall(run, call("-bad"), 200).status).toBe("refused");
    expect(checkScriptedWorkflowNewCall(run, call("Read the files"), 200)).toMatchObject({
      status: "refused",
      message: expect.stringMatching(/^Step name "Read the files" is not allowed\. .*no spaces/),
    });
    expect(checkScriptedWorkflowNewCall(run, call("check-2"), 1)).toEqual({ status: "limit" });
  });

  it("parses singular and plural durations up to a hundred years", () => {
    expect(readScriptedWorkflowDuration("1 second")).toEqual({ status: "read", ms: 1_000 });
    expect(readScriptedWorkflowDuration("30 seconds")).toEqual({ status: "read", ms: 30_000 });
    expect(readScriptedWorkflowDuration("1 minute")).toEqual({ status: "read", ms: 60_000 });
    expect(readScriptedWorkflowDuration("90 minutes")).toEqual({ status: "read", ms: 5_400_000 });
    expect(readScriptedWorkflowDuration("2.5 hours")).toEqual({ status: "read", ms: 9_000_000 });
    expect(readScriptedWorkflowDuration("1 day")).toEqual({ status: "read", ms: 86_400_000 });
    expect(readScriptedWorkflowDuration("36500 days")).toEqual({
      status: "read",
      ms: 36_500 * 86_400_000,
    });
    expect(readScriptedWorkflowDuration("36501 days")).toEqual({
      status: "refused",
      reason: "too-long",
    });
    expect(readScriptedWorkflowDuration("0 seconds")).toEqual({
      status: "refused",
      reason: "not-positive",
    });
    expect(readScriptedWorkflowDuration("2 weeks")).toEqual({
      status: "refused",
      reason: "format",
    });
    expect(readScriptedWorkflowDuration("minute")).toEqual({ status: "refused", reason: "format" });
  });

  it("maps each pause reason to its buttons", () => {
    const expected = {
      "step-failed": ["retry", "cancel"],
      "unknown-outcome": ["run-again", "cancel"],
      "cut-off": ["continue", "retry", "cancel"],
      "usage-limited": ["continue", "retry", "cancel"],
      diverged: ["cancel"],
      "authority-changed": ["continue", "reauthorize", "cancel"],
      "thread-changed": ["continue", "cancel"],
      "plan-mode": ["continue", "cancel"],
      "spend-ceiling": ["continue", "cancel"],
      limit: ["continue", "cancel"],
      "harness-paused": ["continue", "cancel"],
      "turn-refused": ["continue", "retry", "cancel"],
      "checkout-pending": ["continue", "retry", "cancel"],
      "continuation-superseded": ["retry", "cancel"],
      "worker-failed": ["continue", "cancel"],
    } as const;
    for (const reason of SCRIPTED_WORKFLOW_PAUSE_REASONS) {
      expect(scriptedWorkflowPauseButtons(reason), reason).toEqual(expected[reason]);
    }
    expect(scriptedWorkflowPauseButtons("usage-limited", { validReset: true })).toEqual([
      "continue",
      "continue-at-reset",
      "retry",
      "cancel",
    ]);
    expect(scriptedWorkflowPauseButtons("limit", { limitAtMaximum: true })).toEqual(["cancel"]);
  });

  it("gives every receiver answer exactly one refusal reason", () => {
    const sources = [
      ...SCRIPTED_WORKFLOW_FENCE_CAUSES.map((cause) => ({ from: "fence" as const, cause })),
      { from: "fence" as const, cause: "spend-ceiling" as const },
      ...SCRIPTED_WORKFLOW_RECEIVER_ANSWERS.map((answer) => ({
        from: "receiver" as const,
        answer,
      })),
    ];
    const reached = new Set<string>();
    for (const source of sources) {
      const reason = scriptedWorkflowRefusalReason(source);
      expect(SCRIPTED_WORKFLOW_REFUSAL_REASONS, JSON.stringify(source)).toContain(reason);
      expect(SCRIPTED_WORKFLOW_REFUSAL_ACTIONS[reason], reason).toBeDefined();
      reached.add(reason);
    }
    // Every reason is the answer to something, and has exactly one next action.
    expect([...reached].sort()).toEqual([...SCRIPTED_WORKFLOW_REFUSAL_REASONS].sort());
    expect(Object.keys(SCRIPTED_WORKFLOW_REFUSAL_ACTIONS).sort()).toEqual(
      [...SCRIPTED_WORKFLOW_REFUSAL_REASONS].sort(),
    );
    expect(scriptedWorkflowRefusalReason({ from: "fence", cause: "erasing" })).toBe("cancelled");
    expect(scriptedWorkflowRefusalReason({ from: "receiver", answer: "thread-done" })).toBe(
      "thread-changed",
    );
    expect(scriptedWorkflowRefusalReason({ from: "receiver", answer: "nothing-journaled" })).toBe(
      "unknown",
    );
  });

  it("a receiver that answers stopped fails the step as stopped and is never claimed again", () => {
    const reason = scriptedWorkflowRefusalReason({ from: "receiver", answer: "stopped" });
    expect(reason).toBe("stopped");
    expect(SCRIPTED_WORKFLOW_REFUSAL_ACTIONS[reason]).toEqual({
      action: "fail-step",
      failure: "stopped",
    });
    expect(
      scriptedWorkflowRefusalReason({ from: "receiver", answer: "ingestion-unrecorded" }),
    ).toBe("ingestion-unrecorded");
  });

  it("a checkout-pending pause offers Retry beside Continue and Cancel", () => {
    expect(scriptedWorkflowPauseButtons("checkout-pending")).toEqual([
      "continue",
      "retry",
      "cancel",
    ]);
  });

  it("settles cancel before output, and output before timeout", () => {
    const output = { occurredAt: at(50) };
    const completed = { outcome: "completed" as const, endedAt: at(60) };
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ cancelRequested: true, output, lastTurn: completed }),
      ),
    ).toEqual({ decision: "settle", outcome: "cancelled" });
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ now: at(500), output, lastTurn: completed, hasSchema: true }),
      ),
    ).toEqual({ decision: "settle", outcome: "done", from: "output" });
    expect(settleScriptedWorkflowAgentStep(settlement({ now: at(500) }))).toEqual({
      decision: "settle",
      outcome: "timed-out",
    });
  });

  it("a record at or before the deadline wins, also when settlement runs after the deadline", () => {
    const late = at(10_000);
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ now: late, output: { occurredAt: at(100) }, hasSchema: true }),
      ),
    ).toEqual({ decision: "settle", outcome: "done", from: "output" });
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ now: late, lastTurn: { outcome: "completed", endedAt: at(100) } }),
      ),
    ).toEqual({ decision: "settle", outcome: "done", from: "reply" });
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ now: late, lastTurn: { outcome: "failed", endedAt: at(99) } }),
      ),
    ).toEqual({ decision: "settle", outcome: "failed", failure: "failed" });
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ now: late, lastTurn: { outcome: "completed", endedAt: at(100.001) } }),
      ),
    ).toEqual({ decision: "settle", outcome: "timed-out" });
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({
          now: late,
          output: { occurredAt: at(101) },
          lastTurn: { outcome: "completed", endedAt: at(99) },
        }),
      ),
    ).toEqual({ decision: "settle", outcome: "done", from: "reply" });
  });

  it("a correction called for after the deadline settles timed out", () => {
    const lastTurn = { outcome: "completed" as const, endedAt: at(90) };
    expect(
      settleScriptedWorkflowAgentStep(settlement({ hasSchema: true, lastTurn, now: at(95) })),
    ).toEqual({
      decision: "claim-correction",
      slot: "correction-1",
    });
    expect(
      settleScriptedWorkflowAgentStep(settlement({ hasSchema: true, lastTurn, now: at(101) })),
    ).toEqual({
      decision: "settle",
      outcome: "timed-out",
    });
    expect(
      settleScriptedWorkflowAgentStep(
        settlement({ hasSchema: true, lastTurn, correctionsUsed: 2, now: at(101) }),
      ),
    ).toEqual({ decision: "settle", outcome: "failed", failure: "no-output" });
  });

  it("an idle report with a host call open parks, and with none, or with only a stuck callback, fails as stalled", () => {
    expect(
      judgeScriptedWorkflowIdle({ answered: 4, latestHostAnswer: 4, openHostCallSeq: 3 }),
    ).toEqual({
      status: "park",
    });
    expect(
      judgeScriptedWorkflowIdle({ answered: 4, latestHostAnswer: 4, pendingCallbackSeq: 2 }),
    ).toEqual({
      status: "stalled",
      seq: 2,
    });
    expect(judgeScriptedWorkflowIdle({ answered: 4, latestHostAnswer: 4 })).toEqual({
      status: "stalled",
    });
  });

  it("the predecessor rule accepts the continuation's own turn and refuses any other turn after the stopped one", () => {
    const base = { continuationTurnId: "B", threadDone: false, sameProviderAndAccount: true };
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "before-acceptance",
        turnsAfterStopped: [],
      }),
    ).toBe(true);
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "before-acceptance",
        turnsAfterStopped: ["X"],
      }),
    ).toBe(false);
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "after-acceptance",
        turnsAfterStopped: ["B"],
      }),
    ).toBe(true);
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "after-acceptance",
        turnsAfterStopped: ["X", "B"],
      }),
    ).toBe(false);
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "after-acceptance",
        turnsAfterStopped: ["B", "X"],
      }),
    ).toBe(false);
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "before-acceptance",
        turnsAfterStopped: [],
        threadDone: true,
      }),
    ).toBe(false);
    expect(
      scriptedWorkflowPredecessorHolds({
        ...base,
        phase: "after-acceptance",
        turnsAfterStopped: ["B"],
        sameProviderAndAccount: false,
      }),
    ).toBe(false);
  });

  it("a refusal in preparation after acceptance reads refused once, with or without Work's terminal record, and never uncertain", () => {
    const claimed = ["launch-claimed", { ...claimFields, identity: workIdentity }] as const;
    const accepted = [
      "launch-accepted",
      { ...claimFields, receipt: { mode: "work", turnId: workIdentity.turnId }, acceptedAt: at(1) },
    ] as const;
    const withdrawn = [
      "launch-refused",
      { ...claimFields, cause: "authority", phase: "preparation", by: "fence" },
    ] as const;
    const prefix = [started, ["run-admitted", {}], agentStep(1, "triage"), claimed] as const;

    for (const order of [[accepted, withdrawn], [withdrawn, accepted], [withdrawn]] as const) {
      const run = fold(history(...prefix, ...order));
      const evidence = classifyScriptedWorkflowClaim(onlyClaim(run));
      expect(evidence.kind).toBe("accepted");
      if (evidence.kind !== "accepted") continue;
      expect(evidence.withdrawnBecause).toBe("authority");
      expect(isScriptedWorkflowDrainObligation(onlyClaim(run))).toBe(true);
      for (const end of [
        { kind: "withdrawn", endedAt: at(2) },
        { kind: "restart-interrupted", endedAt: at(2) },
        { kind: "completed", endedAt: at(2) },
      ] as const) {
        expect(scriptedWorkflowTurnEndOutcome(onlyClaim(run), end)).toEqual({
          outcome: "refused",
          refusedBecause: "authority",
          endedAt: at(2),
        });
      }
    }

    const ended = fold(
      history(...prefix, accepted, withdrawn, [
        "turn-ended",
        { ...claimFields, outcome: "refused", refusedBecause: "authority", endedAt: at(2) },
      ]),
    );
    expect(isScriptedWorkflowDrainObligation(onlyClaim(ended))).toBe(false);
    expect(ended.agentTurnsReserved).toBe(0);
  });

  it("an idle older than the host's latest answer is ignored", () => {
    expect(judgeScriptedWorkflowIdle({ answered: 3, latestHostAnswer: 4 })).toEqual({
      status: "ignored",
    });
    expect(
      judgeScriptedWorkflowIdle({ answered: 3, latestHostAnswer: 4, openHostCallSeq: 2 }),
    ).toEqual({
      status: "ignored",
    });
  });

  it("canonicalizes arguments with sorted keys and refuses anything but JSON data", () => {
    expect(
      canonicalizeScriptedWorkflowJson({
        b: [1, "x", null],
        a: { d: true, c: -0 },
        skip: undefined,
      }),
    ).toEqual({
      status: "canonical",
      text: '{"a":{"c":0,"d":true},"b":[1,"x",null]}',
    });
    expect(canonicalizeScriptedWorkflowJson({ a: () => 1 })).toMatchObject({
      status: "refused",
      path: "$.a",
    });
    expect(canonicalizeScriptedWorkflowJson([1, Number.NaN])).toMatchObject({
      status: "refused",
      path: "$[1]",
    });
    expect(canonicalizeScriptedWorkflowJson({ at: new Date(0) })).toMatchObject({
      status: "refused",
      path: "$.at",
    });
    const cycle: Record<string, unknown> = {};
    cycle["self"] = cycle;
    expect(canonicalizeScriptedWorkflowJson(cycle)).toMatchObject({
      status: "refused",
      reason: "a cycle",
    });
    // The event names this module folds are the ones the contracts register.
    expect(FULL_NAME_OF.get("step-requested")).toBe(SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested);
  });

  describe("damaged histories", () => {
    const claimed = ["launch-claimed", { ...claimFields, identity: workIdentity }] as const;
    const accepted = [
      "launch-accepted",
      { ...claimFields, receipt: { mode: "work", turnId: workIdentity.turnId }, acceptedAt: at(1) },
    ] as const;
    const prefix = [started, ["run-admitted", {}], agentStep(1, "triage")] as const;

    it("a claim number used twice marks the first claim and reserves one turn", () => {
      const run = fold(
        history(
          ...prefix,
          claimed,
          [
            "launch-claimed",
            {
              ...claimFields,
              identity: { ...workIdentity, turnId: "6bcf9ab8-b364-4ce4-9314-7f8091a2b3c4" },
            },
          ],
          accepted,
        ),
      );
      const attempt = run.steps[0]?.attempts[0];
      expect(attempt?.claims).toHaveLength(1);
      const claim = onlyClaim(run);
      expect(claim.conflict).toBeDefined();
      expect(claim.identity).toEqual(workIdentity);
      expect(claim.accepted).toBeDefined();
      expect(classifyScriptedWorkflowClaim(claim).kind).toBe("uncertain");
      expect(run.agentTurnsReserved).toBe(1);
    });

    it("an event naming a step, attempt or claim that does not exist marks the run as damaged without throwing", () => {
      const missing = { seq: 9, attempt: 1, slot: "first", claim: 1 } as const;
      const events = {
        "a claim for an attempt that does not exist": [
          "launch-claimed",
          { ...claimFields, attempt: 2, identity: workIdentity },
        ],
        "an event for a claim that does not exist": [
          "launch-accepted",
          { ...claimFields, claim: 7, receipt: accepted[1].receipt, acceptedAt: at(1) },
        ],
        "a settlement of no attempt": ["step-settled", { seq: 9, attempt: 1, outcome: "done" }],
        "an attempt authorized for no step": [
          "attempt-authorized",
          { pausedAt: 4, commandId: "retry-1", seq: 9, attempt: 2, kind: "retry" },
        ],
        "a claim of a step that does not exist": [
          "launch-claimed",
          { ...missing, identity: workIdentity },
        ],
      } as const;
      for (const [why, event] of Object.entries(events)) {
        const run = fold(history(...prefix, event));
        expect(run.conflict, why).toBeDefined();
        expect(run.steps).toHaveLength(1);
      }
    });

    it("a step out of order or a second settlement marks the run as damaged, and a damaged run admits only Cancel", () => {
      const paused = ["paused", { reason: "step-failed", message: "The step failed." }] as const;
      const settled = ["step-settled", { seq: 1, attempt: 1, outcome: "failed" }] as const;
      const healthy = fold(history(...prefix, settled, paused));
      expect(healthy.conflict).toBeUndefined();
      expect(scriptedWorkflowCommandsAdmitted(healthy, "none")).toEqual(["retry", "cancel"]);

      const damaged = {
        "a step requested out of order": [agentStep(3, "later")],
        "a step requested again at attempt 2": [
          ["step-requested", { ...agentStep(2, "again")[1], attempt: 2 }],
        ],
        "an attempt authorized out of order": [
          settled,
          [
            "attempt-authorized",
            { pausedAt: 4, commandId: "r", seq: 1, attempt: 3, kind: "retry" },
          ],
        ],
        "a second settlement": [settled, settled],
      } as const;
      for (const [why, events] of Object.entries(damaged)) {
        const run = fold(history(...prefix, ...events, paused));
        expect(run.conflict, why).toBeDefined();
        expect(scriptedWorkflowCommandsAdmitted(run, "none"), why).toEqual(["cancel"]);
        expect(scriptedWorkflowCommandsAdmitted(run, "revoked"), why).toEqual(["cancel"]);
      }
    });
  });

  it("an acceptance or output after a refusal at the creation phase is an impossible history", () => {
    const claimed = ["launch-claimed", { ...claimFields, identity: workIdentity }] as const;
    const prefix = [started, ["run-admitted", {}], agentStep(1, "triage"), claimed] as const;
    const refused = [
      "launch-refused",
      { ...claimFields, cause: "revoked", phase: "creation", by: "fence" },
    ] as const;
    const later = {
      "an acceptance": [
        "launch-accepted",
        {
          ...claimFields,
          receipt: { mode: "work", turnId: workIdentity.turnId },
          acceptedAt: at(1),
        },
      ],
      "an output": [
        "output-accepted",
        { ...claimFields, value: { ok: true }, outsideContent: false },
      ],
    } as const;
    for (const [why, event] of Object.entries(later)) {
      const claim = onlyClaim(fold(history(...prefix, refused, event)));
      expect(claim.conflict, why).toBeDefined();
      expect(classifyScriptedWorkflowClaim(claim).kind, why).toBe("uncertain");
    }
    // The reverse order is just as impossible: a refusal at creation after acceptance.
    const refusedAfterAcceptance = onlyClaim(
      fold(history(...prefix, later["an acceptance"], refused)),
    );
    expect(refusedAfterAcceptance.conflict).toBeDefined();
  });

  it("the fold records the version of the first outside-content mark and keeps it, and each claim keeps the time it was claimed", () => {
    const claimed = ["launch-claimed", { ...claimFields, identity: workIdentity }, at(5)] as const;
    const prefix = [started, ["run-admitted", {}], agentStep(1, "triage"), claimed] as const;
    const unmarked = fold(history(...prefix));
    expect(unmarked.outsideContentVersion).toBeUndefined();
    expect(onlyClaim(unmarked).claimedAt).toBe(at(5));

    // An unmarked output does not mark; the first mark's version stays through later marks.
    const marked = fold(
      history(
        ...prefix,
        ["output-accepted", { ...claimFields, value: { ok: true }, outsideContent: false }],
        ["outside-content", { source: "agent-settlement" }],
        ["outside-content", { source: "signal" }],
      ),
    );
    expect(marked.outsideContent).toBe(true);
    expect(marked.outsideContentVersion).toBe(6);

    const byOutput = fold(
      history(
        ...prefix,
        ["output-accepted", { ...claimFields, value: { ok: true }, outsideContent: true }],
        ["outside-content", { source: "agent-settlement" }],
      ),
    );
    expect(byOutput.outsideContentVersion).toBe(5);

    const [name, payload] = started;
    const startedMarked = fold(
      history([name, { ...payload, outsideContent: "start-input" }], ["run-admitted", {}]),
    );
    expect(startedMarked.outsideContentVersion).toBe(startedMarked.startedVersion);
  });

  it("an uncertain record after an unsent one, or a refused turn end after output, keeps the claim's turn", () => {
    const claimed = ["launch-claimed", { ...claimFields, identity: workIdentity }] as const;
    const prefix = [started, ["run-admitted", {}], agentStep(1, "triage"), claimed] as const;
    const unsent = [
      "launch-unsent",
      { ...claimFields, proof: "answer", reason: "capacity" },
    ] as const;

    expect(fold(history(...prefix, unsent)).agentTurnsReserved).toBe(0);
    const uncertainAfterUnsent = fold(
      history(...prefix, unsent, ["launch-uncertain", { ...claimFields, message: "No answer." }]),
    );
    expect(onlyClaim(uncertainAfterUnsent).conflict).toBeDefined();
    expect(uncertainAfterUnsent.agentTurnsReserved).toBe(1);

    const refusedAfterOutput = fold(
      history(
        ...prefix,
        [
          "launch-accepted",
          {
            ...claimFields,
            receipt: { mode: "work", turnId: workIdentity.turnId },
            acceptedAt: at(1),
          },
        ],
        ["output-accepted", { ...claimFields, value: { ok: true }, outsideContent: false }],
        ["turn-ended", { ...claimFields, outcome: "refused", endedAt: at(2) }],
      ),
    );
    expect(onlyClaim(refusedAfterOutput).conflict).toBeDefined();
    expect(refusedAfterOutput.agentTurnsReserved).toBe(1);
  });

  it("a cancelling run admits only Cancel, also while Revoked", () => {
    const paused = [
      "paused",
      { reason: "authority-changed", message: "Authority changed." },
    ] as const;
    const run = fold(
      history(started, ["run-admitted", {}], paused, ["cancel-requested", { cause: "person" }]),
    );
    for (const overlay of ["none", "revoked", "suspended"] as const) {
      expect(scriptedWorkflowCommandsAdmitted(run, overlay), overlay).toEqual(["cancel"]);
    }
  });

  it("a thread ref in any form but the one the host issues is never issued", () => {
    const run = fold(
      history(started, ["run-admitted", {}], agentStep(1, "triage"), [
        "step-settled",
        { seq: 1, attempt: 1, outcome: "done", reply: "Done." },
      ]),
    );
    expect(isScriptedWorkflowRefIssued(run, { octantWorkflowThread: `${RUN_ID}:1:1` })).toBe(true);
    for (const token of [
      `${RUN_ID}:01:1`,
      `${RUN_ID}:1:01`,
      `${RUN_ID}:1:1.0`,
      `${RUN_ID}:1:1:x`,
      `${RUN_ID}:+1:1`,
      ` ${RUN_ID}:1:1`,
      `${RUN_ID}:1:1\n`,
      `${RUN_ID.toUpperCase()}:1:1`,
    ]) {
      const ref = { octantWorkflowThread: token };
      expect(readScriptedWorkflowThreadRef(ref), token).toEqual({ runId: "", seq: 0, attempt: 0 });
      expect(isScriptedWorkflowRefIssued(run, ref), token).toBe(false);
    }
  });

  describe("questions, waits and child runs", () => {
    const stepOf = (
      kind: "ask" | "wait" | "start",
      form: "call" | "try",
      extra: Record<string, unknown> = {},
    ) =>
      [
        "step-requested",
        {
          seq: 1,
          attempt: 1,
          kind,
          form,
          name: "the-step",
          argsDigest: DIGEST,
          request: {},
          ...extra,
        },
      ] as const;
    const settled = (payload: Record<string, unknown>) =>
      ["step-settled", { seq: 1, attempt: 1, ...payload }] as const;
    const recorded = (events: ReadonlyArray<ScriptedWorkflowRunEvent>, childEnded?: unknown) => {
      const run = fold(events);
      const step = run.steps[0];
      if (step === undefined) throw new Error("no step");
      return scriptedWorkflowRecordedResult(
        run,
        step,
        childEnded as Parameters<typeof scriptedWorkflowRecordedResult>[2],
      );
    };

    it("names a wait by its step and attempt", () => {
      expect(scriptedWorkflowWaitId(3, 2)).toBe("3:2");
    });

    it.each([
      { form: "call", result: { finishedAt: at(20) } },
      { form: "try", result: { ok: true, value: { finishedAt: at(20) } } },
    ] as const)("gives the script the thread finish time in the $form form", ({ form, result }) => {
      const done = settled({ outcome: "done", finishedAt: at(20) });
      expect(recorded(history(started, stepOf("wait", form), done))).toEqual(result);
    });

    it("gives the script null for a question or a wait that timed out, and an ok null from a try wait", () => {
      const timedOut = settled({ outcome: "timed-out", closedBy: "deadline" });
      expect(recorded(history(started, stepOf("ask", "call"), timedOut))).toBeNull();
      expect(recorded(history(started, stepOf("wait", "call"), timedOut))).toBeNull();
      expect(recorded(history(started, stepOf("wait", "try"), timedOut))).toEqual({
        ok: true,
        value: null,
      });
    });

    it("still returns a failure for a try step that timed out where a timeout is a failure", () => {
      const run = history(
        started,
        ["step-requested", { ...agentStep(1, "triage")[1], form: "try" }],
        settled({ outcome: "timed-out", reason: "Too slow." }),
      );
      expect(recorded(run)).toEqual({ ok: false, outcome: "timed-out", reason: "Too slow." });
    });

    it("builds a start step's result from the child's end, not from the step's own value", () => {
      const done = settled({ outcome: "done", value: { copied: "from the step" } });
      const events = history(started, stepOf("start", "call"), done);
      expect(recorded(events, { runId: RUN_ID, outcome: "completed", value: { n: 1 } })).toEqual({
        outcome: "completed",
        value: { n: 1 },
      });
      expect(recorded(events, { runId: RUN_ID, outcome: "completed" })).toEqual({
        outcome: "completed",
        value: null,
      });
      expect(recorded(events, { runId: RUN_ID, outcome: "stopped", reason: "No need." })).toEqual({
        outcome: "stopped",
        reason: "No need.",
      });
      expect(recorded(events, { runId: RUN_ID, outcome: "failed" })).toEqual({
        outcome: "failed",
        reason: "",
      });
      expect(
        recorded(history(started, stepOf("start", "try"), done), {
          runId: RUN_ID,
          outcome: "cancelled",
          reason: "Parent cancelled.",
        }),
      ).toEqual({ ok: true, value: { outcome: "cancelled", reason: "Parent cancelled." } });
    });

    it("answers a replayed start with the child's own end", () => {
      const events = history(started, stepOf("start", "call"), settled({ outcome: "done" }));
      const run = fold(events);
      const call = {
        seq: 1,
        kind: "start",
        form: "call",
        name: "the-step",
        argsDigest: DIGEST,
      } as const;
      expect(
        answerScriptedWorkflowCall(run, call, 1, {
          runId: RUN_ID,
          outcome: "completed",
          value: { n: 2 },
        } as Parameters<typeof answerScriptedWorkflowCall>[3]),
      ).toEqual({
        answer: "recorded",
        seq: 1,
        result: { outcome: "completed", value: { n: 2 } },
      });
    });

    it("a wait on a permanently erased ref offers Cancel only", () => {
      expect(scriptedWorkflowPauseButtons("step-failed")).toEqual(["retry", "cancel"]);
      expect(scriptedWorkflowPauseButtons("step-failed", { refErased: true })).toEqual(["cancel"]);
    });

    it("a newly armed thread-wait attempt keeps its own baseline", () => {
      const first = { latestFinishedTurnId: "turn-1", armedAt: at(1) };
      const second = { latestFinishedTurnId: "turn-2", armedAt: at(50) };
      const run = fold(
        history(
          started,
          ["run-admitted", {}],
          stepOf("wait", "call", { baseline: first, deadline: at(100) }),
          settled({ outcome: "failed", reason: "The thread was archived." }),
          ["paused", { reason: "step-failed", message: "The wait failed." }],
          [
            "attempt-authorized",
            {
              pausedAt: 5,
              commandId: "retry-1",
              seq: 1,
              attempt: 2,
              kind: "retry",
              baseline: second,
            },
          ],
        ),
      );
      const attempts = run.steps[0]?.attempts ?? [];
      expect(attempts.map((attempt) => attempt.baseline)).toEqual([first, second]);
    });

    it("runs a child under the attenuated approval it started with, until a reauthorization replaces it", () => {
      const attenuated = {
        level: "ask-first",
        defaultModel: { providerInstanceId: "p", model: "m" },
        models: {},
        facts: {},
      };
      const child = fold(
        history([
          started[0],
          {
            ...started[1],
            origin: "parent",
            attenuated: { snapshot: attenuated, factsDigest: DIGEST },
          },
        ]),
      );
      expect(child.approved.snapshot).toEqual(attenuated);
      expect(child.approved.revisionId).toBe(REVISION_ID);
      expect(fold(history(started)).approved.snapshot).toBeUndefined();
    });

    describe("a thread wait", () => {
      const baseline = { latestFinishedTurnId: "turn-1", armedAt: at(10) };
      const judge = (
        facts: Parameters<typeof judgeScriptedWorkflowThreadWait>[0]["facts"],
        extra: {
          until?: "turn-finished" | "done";
          deadline?: UtcTimestamp;
          now?: UtcTimestamp;
        } = {},
      ) =>
        judgeScriptedWorkflowThreadWait({
          baseline,
          until: extra.until ?? "turn-finished",
          facts,
          deadline: extra.deadline,
          now: extra.now ?? at(60),
        });
      const present = (
        latest?: { turnId: string; completedAt: UtcTimestamp },
        done: { done: boolean; doneAt?: UtcTimestamp } = { done: false },
      ) =>
        ({
          kind: "present",
          done: done.done,
          ...(done.doneAt === undefined ? {} : { doneAt: done.doneAt }),
          ...(latest === undefined ? {} : { latestCompletedTurn: latest }),
        }) as const;

      it("counts only completed turns, and one finished at its arming time, as the thread-finish policy does", () => {
        const cases: ReadonlyArray<{
          readonly why: string;
          readonly latest?: { turnId: string; completedAt: UtcTimestamp };
          readonly settles: boolean;
        }> = [
          { why: "no completed turn yet", settles: false },
          {
            why: "the baseline turn",
            latest: { turnId: "turn-1", completedAt: at(30) },
            settles: false,
          },
          {
            why: "a turn finished before arming",
            latest: { turnId: "turn-0", completedAt: at(9) },
            settles: false,
          },
          {
            why: "a turn finished at the arming time",
            latest: { turnId: "turn-2", completedAt: at(10) },
            settles: true,
          },
          {
            why: "a turn finished after arming",
            latest: { turnId: "turn-3", completedAt: at(30) },
            settles: true,
          },
        ];
        for (const { why, latest, settles } of cases) {
          const facts = present(latest);
          const policyFacts: ThreadFinishTargetFacts = {
            kind: "present",
            threadId: "thread",
            mode: "work",
            projectId: "project",
            working: false,
            hasOpenRequest: false,
            hasPendingDecision: false,
            hasQueuedMessage: false,
            done: false,
            ...(latest === undefined ? {} : { latestCompletedTurn: latest }),
          };
          const precedent = evaluateThreadFinishWait({
            wait: {
              condition: "turn-finished",
              armedAt: baseline.armedAt,
              expiresAt: at(1_000),
              baselineTurnId: baseline.latestFinishedTurnId as AutomationOpaqueReference,
              targetThreadId: "thread" as AutomationThreadId,
              targetMode: "work",
              targetProjectId: "project" as ProjectId,
            },
            target: policyFacts,
            now: at(60),
          });
          expect(precedent.kind === "fire", `precedent: ${why}`).toBe(settles);
          const judged = judge(facts);
          expect(judged.status === "settled", why).toBe(settles);
          if (judged.status === "settled" && latest !== undefined) {
            expect(judged.at).toBe(latest.completedAt);
          }
        }
      });

      it("settles on Done recorded at or after arming, and not on one recorded before it", () => {
        expect(judge(present(undefined, { done: true, doneAt: at(9) }), { until: "done" })).toEqual(
          {
            status: "waiting",
          },
        );
        expect(
          judge(present(undefined, { done: true, doneAt: at(20) }), { until: "done" }),
        ).toEqual({
          status: "settled",
          at: at(20),
        });
        expect(judge(present(undefined, { done: false }), { until: "done" }).status).toBe(
          "waiting",
        );
      });

      it("lets a finish at or before the deadline win and times out otherwise", () => {
        const deadline = at(40);
        const early = present({ turnId: "turn-2", completedAt: at(40) });
        const late = present({ turnId: "turn-2", completedAt: at(41) });
        expect(judge(early, { deadline, now: at(90) }).status).toBe("settled");
        expect(judge(late, { deadline, now: at(90) })).toEqual({ status: "timed-out" });
        expect(judge(present(), { deadline, now: at(40) }).status).toBe("waiting");
        expect(judge(present(), { deadline, now: at(41) })).toEqual({ status: "timed-out" });
      });

      it("times out rather than fails when the deadline passed and the thread is gone", () => {
        const deadline = at(40);
        expect(judge({ kind: "purged" }, { deadline, now: at(41) })).toEqual({
          status: "timed-out",
        });
        expect(
          judge({ kind: "unavailable", reason: "archived" }, { deadline, now: at(41) }),
        ).toEqual({ status: "timed-out" });
        expect(judge({ kind: "purged" }, { deadline, now: at(40) }).status).toBe("failed");
      });

      it("fails with Retry offered when the thread was archived, moved or deleted, and with Cancel only when it was purged", () => {
        for (const reason of ["archived", "moved", "deleted"] as const) {
          expect(judge({ kind: "unavailable", reason }), reason).toMatchObject({
            status: "failed",
            outcome: "failed",
            refErased: false,
          });
        }
        expect(judge({ kind: "purged" })).toMatchObject({
          status: "failed",
          outcome: "thread-purged",
          refErased: true,
        });
      });
    });
  });
});

describe("revocation by epoch age", () => {
  it("revokes a run whose definition is gone or whose epoch is older than the definition's", () => {
    expect(isScriptedWorkflowRevoked(1, undefined)).toBe(true);
    expect(isScriptedWorkflowRevoked(1, 2)).toBe(true);
    expect(isScriptedWorkflowRevoked(2, 2)).toBe(false);
    expect(isScriptedWorkflowRevoked(3, 2)).toBe(false);
  });

  it("approves a run with its own revision until a reauthorization replaces the approval", () => {
    const run = fold(history(started));
    expect(run.approved).toEqual({ revisionId: REVISION_ID });
    const snapshot = {
      level: "auto",
      defaultModel: { providerInstanceId: "provider", model: "model" },
      models: {},
      facts: {},
    };
    const reauthorized = fold(
      history(started, [
        "reauthorized",
        {
          answers: { definitionEpoch: 2 },
          commandId: "reauthorize-1",
          principal: { kind: "local-user" },
          revisionId: REVISION_ID,
          authorizationEpoch: 2,
          snapshot,
          factsDigest: DIGEST,
          approvalDigest: DIGEST,
        },
      ]),
    );
    expect(reauthorized.authorizationEpoch).toBe(2);
    expect(reauthorized.approved).toMatchObject({
      revisionId: REVISION_ID,
      snapshot,
      principal: { kind: "local-user" },
    });
  });

  it("admits a suspended run's pause commands with Cancel, and a revoked run's Reauthorize and Cancel", () => {
    const run = fold(
      history(started, ["paused", { reason: "authority-changed", message: "A fact changed." }]),
    );
    expect(scriptedWorkflowCommandsAdmitted(run, "suspended")).toEqual([
      "continue",
      "reauthorize",
      "cancel",
    ]);
    expect(scriptedWorkflowCommandsAdmitted(run, "revoked")).toEqual(["reauthorize", "cancel"]);
    // Only reauthorizing the parent lifts a revocation that came through an ancestor.
    expect(
      scriptedWorkflowCommandsAdmitted(run, "revoked", { revokedThroughAncestorOnly: true }),
    ).toEqual(["cancel"]);
    expect(scriptedWorkflowCommandsAdmitted(fold(history(started)), "suspended")).toEqual([
      "cancel",
    ]);
  });

  it("tells the step limit from the agent-turn limit by the claim the pause names", () => {
    const pause = (extra: { readonly slot?: string }) => extra;
    expect(scriptedWorkflowLimitOfPause(pause({}))).toBe("steps");
    expect(scriptedWorkflowLimitOfPause(pause({ slot: "first" }))).toBe("agent-turns");
  });
});
