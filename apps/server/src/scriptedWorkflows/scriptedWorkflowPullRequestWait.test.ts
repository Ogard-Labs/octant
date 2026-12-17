import { describe, expect, it } from "vitest";
import { MAX_SCRIPTED_WORKFLOW_EVENT_BYTES } from "@octant/contracts/scripted-workflows";
import type {
  ForgePullRequestActivity,
  ForgePullRequestObservationEvidence,
  ForgePullRequestSwitchObservation,
} from "../code/forgePullRequestPorts";
import {
  evaluateScriptedWorkflowPullRequestObservation,
  readScriptedWorkflowPullRequestWaitEvidence,
  settleScriptedWorkflowPullRequestWait,
  type ScriptedWorkflowPullRequestCondition,
  type ScriptedWorkflowPullRequestWaitEvidence,
} from "./scriptedWorkflowPullRequestWait";

const armedAt = "2026-12-17T09:00:00.000Z";
const observedAt = "2026-12-17T09:01:00.000Z";
const later = "2026-12-17T09:02:00.000Z";
const old = "2026-12-17T08:59:00Z";
const newReviewAt = "2026-12-17T09:00:30Z";

function observed(
  activity?: Partial<ForgePullRequestActivity>,
  observation: Partial<Extract<ForgePullRequestSwitchObservation, { status: "observed" }>> = {},
): ForgePullRequestSwitchObservation {
  return {
    status: "observed",
    state: "open",
    headSha: "a".repeat(40),
    headBranch: "work",
    baseBranch: "main",
    autoMergeEnabled: false,
    waitingOn: [],
    failures: [],
    ...(activity === undefined
      ? {}
      : {
          activity: {
            checks: "none",
            failedChecks: [],
            conflicting: false,
            reviews: [],
            comments: [],
            ...activity,
          },
        }),
    ...observation,
  };
}

function review(id: string, at: string) {
  return { id, at, author: "reviewer", state: "approved", body: "outside review text" };
}

function removal(id: string, at: string) {
  return { id, at, reason: "outside removal reason" };
}

function withEvidence(
  activity: Partial<ForgePullRequestActivity>,
  evidence: ForgePullRequestObservationEvidence,
  headSha = "a".repeat(40),
) {
  return observed(activity, { evidence, headSha });
}

function evaluate(
  until: ScriptedWorkflowPullRequestCondition,
  observation: ForgePullRequestSwitchObservation,
  at = observedAt,
  previous?: ScriptedWorkflowPullRequestWaitEvidence,
  deadline?: string,
) {
  return evaluateScriptedWorkflowPullRequestObservation({
    until,
    observation,
    observedAt: at,
    previous,
    deadline,
  });
}

function restarted(evidence: ScriptedWorkflowPullRequestWaitEvidence | undefined) {
  const decoded = readScriptedWorkflowPullRequestWaitEvidence(JSON.parse(JSON.stringify(evidence)));
  expect(decoded).toEqual(evidence);
  return decoded;
}

describe("pull request wait conditions", () => {
  it("settles current state immediately and keeps the forge's transition time", () => {
    expect(evaluate("merged", observed(undefined, { state: "merged", stateAt: old }))).toEqual({
      kind: "matched",
      until: "merged",
      observedAt,
      at: "2026-12-17T08:59:00.000Z",
    });
    expect(evaluate("merged", observed(undefined, { state: "closed" }))).toBeUndefined();
    expect(evaluate("closed", observed(undefined, { state: "closed" }))).toMatchObject({
      at: observedAt,
    });
    expect(evaluate("behind", observed({ behind: true }))).toMatchObject({ at: observedAt });
    expect(evaluate("conflict", observed({ conflicting: true }))).toMatchObject({ at: observedAt });
  });

  it("waits for a nonempty settled check rollup on the current head", () => {
    for (const until of ["checks-passed", "checks-failed", "checks-settled"] as const) {
      expect(evaluate(until, observed())).toBeUndefined();
      expect(evaluate(until, observed({ checks: "none" }))).toBeUndefined();
      expect(
        evaluate(until, observed({ checks: "pending", failedChecks: ["lint"] })),
      ).toBeUndefined();
    }
    const newHead = { headSha: "b".repeat(40) };
    expect(evaluate("checks-passed", observed({ checks: "passed" }, newHead))).toMatchObject({
      until: "checks-passed",
    });
    expect(evaluate("checks-failed", observed({ checks: "passed" }, newHead))).toBeUndefined();
    expect(evaluate("checks-failed", observed({ checks: "failed" }, newHead))).toMatchObject({
      until: "checks-failed",
    });
    expect(evaluate("checks-settled", observed({ checks: "failed" }, newHead))).toMatchObject({
      until: "checks-settled",
    });
  });

  it("recovers a new submitted review from a shared history window after restart", () => {
    const baseline = withEvidence(
      { reviews: [review("old-review", old)] },
      {
        reviews: { ids: ["old-review", "draft-review"], totalCount: 52 },
      },
    );
    const cursor = restarted(evaluate("review", baseline, armedAt));
    expect(cursor?.kind).toBe("history");
    expect(
      evaluate("review", observed({ reviewDecision: "changes-requested" }), observedAt, cursor),
    ).toBeUndefined();
    const next = withEvidence(
      { reviews: [review("draft-review", newReviewAt)] },
      {
        reviews: { ids: ["draft-review", "another-draft"], totalCount: 53 },
      },
    );
    expect(evaluate("review", next, observedAt, cursor)).toEqual({
      kind: "matched",
      until: "review",
      observedAt,
      at: "2026-12-17T09:00:30.000Z",
    });
    expect(JSON.stringify(cursor)).not.toContain("outside review text");
  });

  it("keeps a full review window small and rejects damaged history on replay", () => {
    const reviews = Array.from({ length: 50 }, (_, index) => review(`review-${index}`, old));
    const observation = withEvidence(
      { reviews },
      {
        reviews: { ids: reviews.map(({ id }) => id), totalCount: 1_000 },
      },
    );
    const cursor = restarted(evaluate("review", observation, armedAt));
    if (cursor?.kind !== "history") throw new Error("Expected a review cursor");
    expect(evaluate("review", observation, observedAt, cursor)).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(cursor), "utf8")).toBeLessThan(
      MAX_SCRIPTED_WORKFLOW_EVENT_BYTES,
    );
    expect(readScriptedWorkflowPullRequestWaitEvidence({ ...cursor, ids: [] })).toBeUndefined();
    expect(readScriptedWorkflowPullRequestWaitEvidence({ ...cursor, reviews })).toBeUndefined();
  });

  it("leaves an ambiguous filtered rollover pending and fails only when a later window proves loss", () => {
    const queue = (ids: ReadonlyArray<string>, totalCount: number) =>
      withEvidence({ queueRemovals: [] }, { queueRemovals: { ids, totalCount } });
    const armed = restarted(
      evaluate("merge-queue-removed", queue(["before-1", "before-2"], 20), armedAt),
    );
    expect(
      evaluate("merge-queue-removed", observed({ queueRemovals: [] }), observedAt, armed),
    ).toBeUndefined();
    const rollover = restarted(
      evaluate("merge-queue-removed", queue(["after-1", "after-2"], 22), observedAt, armed),
    );
    expect(rollover?.kind).toBe("history");
    const loss = restarted(
      evaluate("merge-queue-removed", queue(["latest-1", "latest-2"], 25), later, rollover),
    );
    expect(settleScriptedWorkflowPullRequestWait({ evidence: loss, now: later })).toEqual({
      outcome: "failed",
      reason: expect.stringMatching(/^observation-gap:/),
    });
  });

  it("distinguishes an unreadable queue from an empty one and recovers a later removal by identity", () => {
    expect(evaluate("merge-queue-removed", observed({}), armedAt)).toBeUndefined();
    const empty = withEvidence(
      { queueRemovals: [] },
      { queueRemovals: { ids: [], totalCount: 0 } },
    );
    const cursor = restarted(evaluate("merge-queue-removed", empty, armedAt));
    const next = withEvidence(
      { queueRemovals: [removal("queue-1", newReviewAt)] },
      {
        queueRemovals: { ids: ["own-removal", "queue-1"], totalCount: 2 },
      },
    );
    expect(evaluate("merge-queue-removed", next, observedAt, cursor)).toEqual({
      kind: "matched",
      until: "merge-queue-removed",
      observedAt,
      at: "2026-12-17T09:00:30.000Z",
    });
    expect(JSON.stringify(cursor)).not.toContain("outside removal reason");
  });

  it("keeps names private and recognises requests only against a complete baseline for the current head", () => {
    const approvals = (
      names: ReadonlyArray<string>,
      coverage: "complete" | "partial",
      head?: string,
    ) => withEvidence({ awaitingApproval: names }, { workflowApprovals: coverage }, head);
    const name = "Outside workflow name";
    expect(evaluate("workflow-approval", approvals([name], "partial"), armedAt)).toBeUndefined();
    const baseline = restarted(
      evaluate("workflow-approval", approvals([name], "complete"), armedAt),
    );
    expect(JSON.stringify(baseline)).not.toContain(name);
    expect(
      evaluate("workflow-approval", observed({ awaitingApproval: [] }), observedAt, baseline),
    ).toBeUndefined();
    expect(
      evaluate("workflow-approval", approvals([], "partial"), observedAt, baseline),
    ).toBeUndefined();
    expect(
      evaluate("workflow-approval", approvals([name], "complete"), observedAt, baseline),
    ).toBeUndefined();
    const newHead = "b".repeat(40);
    const next = restarted(
      evaluate("workflow-approval", approvals([name], "complete", newHead), observedAt, baseline),
    );
    expect(next?.kind).toBe("approvals");
    expect(
      evaluate(
        "workflow-approval",
        approvals([name, "New request"], "partial", newHead),
        later,
        next,
      ),
    ).toEqual({
      kind: "matched",
      until: "workflow-approval",
      observedAt: later,
      at: later,
    });
    const cleared = restarted(
      evaluate("workflow-approval", approvals([], "complete"), observedAt, baseline),
    );
    expect(
      evaluate("workflow-approval", approvals([name], "complete"), later, cleared),
    ).toMatchObject({ kind: "matched" });
  });

  it("uses durable observation time to decide the deadline, including after a restart", () => {
    const merged = observed(undefined, { state: "merged", stateAt: old });
    const onDeadline = restarted(evaluate("merged", merged, observedAt, undefined, observedAt));
    expect(
      settleScriptedWorkflowPullRequestWait({
        evidence: onDeadline,
        now: later,
        deadline: observedAt,
      }),
    ).toEqual({
      outcome: "done",
      value: { signal: "merged", at: "2026-12-17T08:59:00.000Z" },
    });
    expect(evaluate("merged", merged, later, undefined, observedAt)).toBeUndefined();
    const tooLate = restarted(evaluate("merged", merged, later));
    expect(
      settleScriptedWorkflowPullRequestWait({
        evidence: tooLate,
        now: later,
        deadline: observedAt,
      }),
    ).toEqual({ outcome: "timed-out" });
    expect(
      settleScriptedWorkflowPullRequestWait({ now: observedAt, deadline: observedAt }),
    ).toEqual({ outcome: "waiting" });
  });
});
