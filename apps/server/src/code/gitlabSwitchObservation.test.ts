import { describe, expect, it } from "vitest";
import type { ForgeObservation } from "@octant/plugin-host/ports/forge";
import { gitlabSwitchObservation } from "./gitlabSwitchObservation";

const reads = {
  failures: true,
  activity: true,
  babysit: { checks: "all", requiredLabel: "ready" },
} as const;
const ready = {
  status: "observed",
  changeRequest: {
    number: 12,
    forgeId: "712",
    url: "https://gitlab.example/group/app/-/merge_requests/12",
    title: "Review",
    state: "open",
    draft: false,
    author: "owner",
    baseBranch: "main",
    headBranch: "feature",
    headSha: "a".repeat(40),
    updatedAt: "2026-12-17T09:00:00Z",
    mergeability: "mergeable",
    checks: "passing",
    review: "approved",
    labels: ["ready"],
  },
  checks: [{ name: "lint", kind: "job", state: "passed", required: true }],
  unresolvedThreads: [],
  reviewDecision: "approved",
  autoMerge: false,
  activity: {
    comments: [],
    queueRemovals: [],
    behind: false,
    mergeBlockers: [],
    complete: true,
    checksComplete: true,
    reviewComplete: true,
    discussionsComplete: true,
    workflowApproval: false,
  },
} as const satisfies ForgeObservation;
describe("GitLab head activity", () => {
  it("uses the completed head pipeline for a check snooze and holds incomplete evidence", () => {
    const reads = { activity: false, failures: false, checkSnooze: true } as const;
    expect(gitlabSwitchObservation(ready, reads)).toMatchObject({ checkSnooze: "passed" });
    expect(
      gitlabSwitchObservation(
        {
          ...ready,
          changeRequest: { ...ready.changeRequest, checks: "pending" },
          checks: [{ ...ready.checks[0], state: "pending" }],
          activity: { ...ready.activity, checksComplete: false },
        },
        reads,
      ),
    ).not.toHaveProperty("checkSnooze");
    expect(
      gitlabSwitchObservation(
        { ...ready, changeRequest: { ...ready.changeRequest, checks: "failing" } },
        reads,
      ),
    ).toMatchObject({ checkSnooze: "failed" });
    expect(
      gitlabSwitchObservation(
        { ...ready, activity: { ...ready.activity, checksComplete: false } },
        reads,
      ),
    ).not.toHaveProperty("checkSnooze");
    expect(gitlabSwitchObservation({ ...ready, checks: [] }, reads)).not.toHaveProperty(
      "checkSnooze",
    );
    expect(
      gitlabSwitchObservation(
        { ...ready, checks: [{ ...ready.checks[0], state: "pending" }] },
        reads,
      ),
    ).toMatchObject({ checkSnooze: "pending" });
  });
  it("requires positive review, selected checks, labels and a complete mergeable observation for Babysit", () => {
    expect(gitlabSwitchObservation(ready, reads)).toMatchObject({ babysitReady: true });
    const { labels: _labels, ...withoutLabels } = ready.changeRequest;
    const { activity, ...withoutActivity } = ready;
    for (const result of [
      withoutActivity,
      { ...ready, changeRequest: withoutLabels },
      { ...ready, checks: [] },
      { ...ready, activity: { ...activity, complete: false } },
      { ...ready, activity: { ...activity, mergeBlockers: ["other"] } },
      { ...ready, reviewDecision: "pending" },
      { ...ready, changeRequest: { ...ready.changeRequest, draft: true } },
      { ...ready, changeRequest: { ...ready.changeRequest, mergeability: "unknown" } },
    ] as const) {
      expect(gitlabSwitchObservation(result, reads)).not.toMatchObject({ babysitReady: true });
    }
  });
  it("only triages verified feedback and distinguishes blocking manual jobs from optional ones", () => {
    const comment = {
      author: "someone",
      id: "23",
      body: "review",
      at: "2026-12-17T09:00:00Z",
      authorRole: "outside",
    } as const;
    const result = gitlabSwitchObservation(
      {
        ...ready,
        checks: [
          { kind: "job", name: "deploy", state: "awaiting-approval", required: true },
          { kind: "job", name: "optional", state: "skipped", required: false },
        ],
        unresolvedThreads: [
          {
            id: "42",
            resolved: false,
            outdated: false,
            author: "someone",
            excerpt: "edit this",
            authorRole: "outside",
          },
        ],
        activity: {
          ...ready.activity,
          workflowApproval: true,
          comments: [comment, { ...comment, id: "24", authorRole: "bot" }],
        },
      },
      reads,
    );
    expect(result).toMatchObject({
      status: "observed",
      babysitReady: false,
      failures: [],
      activity: { checks: "pending", awaitingApproval: ["deploy"] },
    });
    if (result.status !== "observed") throw new Error("Missing activity");
    expect(result.activity?.comments.map((note) => note.trustedFeedback)).toEqual([
      undefined,
      true,
    ]);
  });
});
