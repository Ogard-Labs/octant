import {
  decodeCodeProjectPullRequestSwitchTarget,
  decodeThreadId,
  type CodeProjectPullRequestAutoFixFailure,
  type CodeProjectPullRequestWatchSignal,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  AUTO_FIX_OFFER,
  MERGE_WHEN_READY_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
  applyPullRequestSwitchEvent,
  autoFixOfferFor,
  decidePullRequestAutoFix,
  decidePullRequestWatch,
  emptyPullRequestSwitchFold,
  followUpAwaitsPerson,
  pullRequestHandoffHasNotice,
  pullRequestOfferTarget,
  pullRequestWatchBaseline,
  pullRequestWatchExpired,
  withPullRequestHandoffLine,
  withoutPullRequestHandoffLine,
  type PullRequestSwitchEvent,
  type PullRequestSwitchFold,
  type PullRequestWatchObservation,
} from "./codePullRequestSwitchPolicy";

const target = decodeCodeProjectPullRequestSwitchTarget({
  projectId: "00000000-0000-4000-8000-000000000001",
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 7,
});
const threadId = decodeThreadId("00000000-0000-4000-8000-0000000000aa");
const lint: CodeProjectPullRequestAutoFixFailure = { kind: "check", key: "lint" };
const review: CodeProjectPullRequestAutoFixFailure = { kind: "review-thread", key: "RT_1" };

describe("Pull request updates lines", () => {
  const ref = "octant/octant#7";
  const fix = `${ref} ${AUTO_FIX_OFFER}`;
  const merge = `${ref} ${MERGE_WHEN_READY_OFFER}`;
  const notice = `${ref} ready to merge at abc123`;
  const other = "octant/octant#71 needs attention";
  const reason = (...lines: string[]) => PULL_REQUEST_HANDOFF_HEADING + lines.join("\n");

  it("keeps both offers in either order without repeating them", () => {
    expect(withPullRequestHandoffLine(reason(fix), ref, merge)).toBe(reason(fix, merge));
    expect(withPullRequestHandoffLine(reason(merge), ref, fix)).toBe(reason(merge, fix));
    expect(withPullRequestHandoffLine(reason(fix, merge), ref, fix)).toBeUndefined();
  });

  it("retains a separate failing-check reminder when offering Auto-fix", () => {
    const reminder = "CI is failing on PR #1.";
    const next = withPullRequestHandoffLine(reminder, ref, fix);
    expect(next).toBe(reason(reminder, fix));
    expect(followUpAwaitsPerson({ state: "open", origin: "automatic", reason: next! })).toBe(true);
    expect(withoutPullRequestHandoffLine(next!, fix)).toBe(reason(reminder));
    expect(withPullRequestHandoffLine(reason(notice), ref, fix)).toBeUndefined();
  });

  it("replaces both offers with a notice only for the matching pull request", () => {
    expect(withPullRequestHandoffLine(reason(fix, other, merge), ref, notice)).toBe(
      reason(other, notice),
    );
  });

  it("distinguishes offers from notices for the same repository regardless of case", () => {
    expect(pullRequestHandoffHasNotice([fix, merge, other], ref)).toBe(false);
    expect(pullRequestHandoffHasNotice([notice], ref.toUpperCase())).toBe(true);
  });

  it("offers only on the active link to exactly this thread while Auto-fix is off", () => {
    const otherId = decodeThreadId("00000000-0000-4000-8000-0000000000bb");
    const link = { ...target, status: "active", threadIds: [threadId] } as const;
    const input = { threadId, link, autoFixOn: false };
    expect(autoFixOfferFor(input)).toEqual({ ref, line: fix });
    expect(autoFixOfferFor({ ...input, autoFixOn: true })).toBeUndefined();
    expect(autoFixOfferFor({ ...input, link: { ...link, status: "merged-into" } })).toBeUndefined();
    for (const threadIds of [[], [otherId], [threadId, otherId]]) {
      expect(autoFixOfferFor({ ...input, link: { ...link, threadIds } })).toBeUndefined();
    }
  });

  it("reads the pull request back from either offer, and from no other line", () => {
    const named = { repositoryOwner: "octant", repositoryName: "octant", number: 7 };
    expect(pullRequestOfferTarget(fix)).toEqual(named);
    expect(pullRequestOfferTarget(merge)).toEqual(named);
    expect(pullRequestOfferTarget(`acme/site.dev_2#12 ${AUTO_FIX_OFFER}`)).toEqual({
      repositoryOwner: "acme",
      repositoryName: "site.dev_2",
      number: 12,
    });
    for (const line of [notice, other, AUTO_FIX_OFFER, `acme/platform/app!12 ${AUTO_FIX_OFFER}`])
      expect(pullRequestOfferTarget(line)).toBeUndefined();
  });

  it("removes only the answered line, leaving nothing for the last one", () => {
    expect(withoutPullRequestHandoffLine(reason(fix, merge), fix)).toBe(reason(merge));
    expect(withoutPullRequestHandoffLine(reason(fix), fix)).toBeUndefined();
    expect(withoutPullRequestHandoffLine(reason(other), fix)).toBe(reason(other));
  });

  it("excludes only automatic follow-ups consisting entirely of Auto-fix offers from attention", () => {
    const open = { state: "open", origin: "automatic", reason: reason(fix) } as const;
    expect(followUpAwaitsPerson(undefined)).toBe(false);
    expect(followUpAwaitsPerson({ ...open, state: "completed", reason: notice })).toBe(false);
    expect(followUpAwaitsPerson(open)).toBe(false);
    expect(
      followUpAwaitsPerson({ ...open, reason: reason(fix, `org/app#9 ${AUTO_FIX_OFFER}`) }),
    ).toBe(false);
    expect(followUpAwaitsPerson({ ...open, origin: "manual" })).toBe(true);
    for (const text of [fix, reason(fix, merge), reason(merge), reason(fix, other), "CI failed"]) {
      expect(followUpAwaitsPerson({ ...open, reason: text })).toBe(true);
    }
  });
});

function replay(events: ReadonlyArray<PullRequestSwitchEvent>): PullRequestSwitchFold {
  return events.reduce(applyPullRequestSwitchEvent, emptyPullRequestSwitchFold(target));
}

const enabled: PullRequestSwitchEvent = {
  kind: "auto-fix",
  occurredAt: "2026-10-31T10:00:00.000Z",
  record: { target, threadId, change: { kind: "enabled" } },
};

function woke(
  headSha: string,
  failures: ReadonlyArray<CodeProjectPullRequestAutoFixFailure>,
  attempt: number,
  result: "started" | "refused" | "unmarked" = "started",
): PullRequestSwitchEvent {
  return {
    kind: "auto-fix",
    occurredAt: "2026-10-31T10:05:00.000Z",
    record: { target, threadId, change: { kind: "woke", headSha, failures, attempt, result } },
  };
}

const quiet = { turnActive: false, personTyping: false };

describe("pull-request Auto-fix policy", () => {
  const babysit: PullRequestSwitchEvent = {
    kind: "auto-fix",
    occurredAt: enabled.occurredAt,
    record: { target, threadId, change: { kind: "enabled", babysit: { checks: "required" } } },
  };
  it("hands back a green babysat head only after the repairing turn ends", () => {
    const observation = { state: "open", headSha: "a1", failures: [], babysitReady: true } as const;
    const fold = replay([babysit]).autoFix;
    expect(decidePullRequestAutoFix({ fold, observation, ...quiet, turnActive: true })).toEqual({
      kind: "idle",
    });
    expect(decidePullRequestAutoFix({ fold, observation, ...quiet })).toEqual({
      kind: "stop",
      reason: "ready",
    });
    expect(
      decidePullRequestAutoFix({ fold: replay([enabled]).autoFix, observation, ...quiet }),
    ).toEqual({ kind: "idle" });
  });

  it("bounds feedback turns across heads and fresh comment IDs, counting each started batch once", () => {
    const feedback = (key: string) => ({ kind: "feedback", key }) as const;
    const decide = (events: PullRequestSwitchEvent[], next: string) =>
      decidePullRequestAutoFix({
        fold: replay([babysit, ...events]).autoFix,
        observation: { state: "open", headSha: "c", failures: [feedback(next)] },
        ...quiet,
        maxFeedbackWakes: 2,
      });
    const first = woke("a", [feedback("one"), feedback("two")], 1);
    expect(decide([first, woke("b", [feedback("three")], 1, "refused")], "four").kind).toBe("wake");
    expect(decide([first, woke("b", [feedback("three")], 1)], "four")).toEqual({
      kind: "stop",
      reason: "feedback-limit",
    });
  });

  it("shares the feedback budget between inline threads and top-level comments while leaving CI repairs eligible", () => {
    const comment: CodeProjectPullRequestAutoFixFailure = { kind: "feedback", key: "comment" };
    const decide = (
      previous: CodeProjectPullRequestAutoFixFailure,
      next: CodeProjectPullRequestAutoFixFailure,
    ) =>
      decidePullRequestAutoFix({
        fold: replay([babysit, woke("old", [previous], 1)]).autoFix,
        observation: { state: "open", headSha: "new", failures: [next] },
        ...quiet,
        maxFeedbackWakes: 1,
      });
    expect(decide(review, comment)).toEqual({ kind: "stop", reason: "feedback-limit" });
    expect(decide(comment, review)).toEqual({ kind: "stop", reason: "feedback-limit" });
    expect(decide(review, lint)).toEqual({ kind: "wake", attempt: 1, failures: [lint] });
  });

  it("lets the last inline repair push and resolve the thread before handing off", () => {
    const fold = replay([babysit, woke("before", [review], 1)]).autoFix;
    const input = { fold, ...quiet, maxFeedbackWakes: 1 };
    const observation = { state: "open", headSha: "after", failures: [review] } as const;
    expect(decidePullRequestAutoFix({ ...input, observation, turnActive: true })).toEqual({
      kind: "paused",
      reason: "turn-active",
    });
    expect(
      decidePullRequestAutoFix({
        ...input,
        observation: { ...observation, failures: [], babysitReady: true },
      }),
    ).toEqual({ kind: "stop", reason: "ready" });
    expect(decidePullRequestAutoFix({ ...input, observation })).toEqual({
      kind: "stop",
      reason: "feedback-limit",
    });
  });

  it("hands back outstanding failures after a babysit turn finishes on the same head", () => {
    const fold = replay([babysit, woke("a1", [lint], 1)]).autoFix;
    const observation = { state: "open", headSha: "a1", failures: [lint] } as const;
    expect(decidePullRequestAutoFix({ fold, observation, ...quiet, turnActive: true }).kind).toBe(
      "idle",
    );
    const first = decidePullRequestAutoFix({ fold, observation, ...quiet });
    expect(first.kind).toBe("confirm-stall");
    if (first.kind !== "confirm-stall") throw new Error("Expected a second poll");
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { ...observation, headSha: "after-push", failures: [], babysitReady: true },
        ...quiet,
        priorStall: first.signature,
      }),
    ).toEqual({ kind: "stop", reason: "ready" });
    expect(
      decidePullRequestAutoFix({ fold, observation, ...quiet, priorStall: first.signature }),
    ).toEqual({
      kind: "stop",
      reason: "needs-help",
    });
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { ...observation, failures: [lint, review] },
        ...quiet,
      }),
    ).toMatchObject({ kind: "wake", failures: [review] });
    expect(
      decidePullRequestAutoFix({ fold, observation: { ...observation, headSha: "a2" }, ...quiet })
        .kind,
    ).toBe("wake");
  });
  it("wakes the thread for a new failure as its first attempt", () => {
    const decision = decidePullRequestAutoFix({
      fold: replay([enabled]).autoFix,
      observation: { state: "open", headSha: "a1", failures: [lint] },
      ...quiet,
    });
    expect(decision).toEqual({ kind: "wake", attempt: 1, failures: [lint] });
  });

  it("does not wake twice for the same failures on the same head", () => {
    const decision = decidePullRequestAutoFix({
      fold: replay([enabled, woke("a1", [lint], 1)]).autoFix,
      observation: { state: "open", headSha: "a1", failures: [lint] },
      ...quiet,
    });
    expect(decision).toEqual({ kind: "idle" });
  });

  it("stops after three started attempts on one failure instead of trying a fourth", () => {
    const fold = replay([
      enabled,
      woke("a1", [lint], 1),
      woke("a2", [lint], 2),
      woke("a3", [lint], 3),
    ]).autoFix;
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "open", headSha: "a4", failures: [lint] },
        ...quiet,
      }),
    ).toEqual({ kind: "stop", reason: "attempt-limit" });
  });

  it("keeps trying past three attempts when Settings allows more", () => {
    const fold = replay([
      enabled,
      woke("a1", [lint], 1),
      woke("a2", [lint], 2),
      woke("a3", [lint], 3),
    ]).autoFix;
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "open", headSha: "a4", failures: [lint] },
        ...quiet,
        maxAttempts: 5,
      }),
    ).toMatchObject({ kind: "wake", attempt: 4 });
  });

  it("counts attempts per distinct failure, so a new failure starts its own count", () => {
    const fold = replay([enabled, woke("a1", [lint], 1), woke("a2", [lint], 2)]).autoFix;
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "open", headSha: "a3", failures: [review] },
        ...quiet,
      }),
    ).toEqual({ kind: "wake", attempt: 1, failures: [review] });
  });

  it("does not spend an attempt on a wake that was refused", () => {
    const fold = replay([enabled, woke("a1", [lint], 1, "refused")]).autoFix;
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "open", headSha: "a2", failures: [lint] },
        ...quiet,
      }),
    ).toEqual({ kind: "wake", attempt: 1, failures: [lint] });
  });

  it("tries again on the same head when the previous wake never started a turn", () => {
    for (const result of ["refused", "unmarked"] as const) {
      const fold = replay([enabled, woke("a1", [lint], 1, result)]).autoFix;
      expect(
        decidePullRequestAutoFix({
          fold,
          observation: { state: "open", headSha: "a1", failures: [lint] },
          ...quiet,
        }),
      ).toEqual({ kind: "wake", attempt: 1, failures: [lint] });
    }
  });

  it("holds the wake while a turn runs or the person is typing", () => {
    const fold = replay([enabled]).autoFix;
    const observation = { state: "open" as const, headSha: "a1", failures: [lint] };
    expect(
      decidePullRequestAutoFix({ fold, observation, turnActive: true, personTyping: false }),
    ).toEqual({ kind: "paused", reason: "turn-active" });
    expect(
      decidePullRequestAutoFix({ fold, observation, turnActive: false, personTyping: true }),
    ).toEqual({ kind: "paused", reason: "person-typing" });
  });

  it("stops when the pull request is merged or closed", () => {
    const fold = replay([enabled]).autoFix;
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "merged", headSha: "a1", failures: [lint] },
        ...quiet,
      }),
    ).toEqual({ kind: "stop", reason: "merged" });
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "closed", headSha: "a1", failures: [] },
        ...quiet,
      }),
    ).toEqual({ kind: "stop", reason: "closed" });
  });

  it("does nothing while the switch is off or after it stopped", () => {
    const stopped = replay([
      enabled,
      {
        kind: "auto-fix",
        occurredAt: "2026-10-31T11:00:00.000Z",
        record: { target, threadId, change: { kind: "stopped", reason: "attempt-limit" } },
      },
    ]).autoFix;
    expect(stopped.status).toBe("stopped");
    expect(
      decidePullRequestAutoFix({
        fold: stopped,
        observation: { state: "open", headSha: "a9", failures: [review] },
        ...quiet,
      }),
    ).toEqual({ kind: "idle" });
  });

  it("gives a fresh attempt budget when the person turns Auto-fix on again", () => {
    const fold = replay([
      enabled,
      woke("a1", [lint], 1),
      woke("a2", [lint], 2),
      woke("a3", [lint], 3),
      enabled,
    ]).autoFix;
    expect(
      decidePullRequestAutoFix({
        fold,
        observation: { state: "open", headSha: "a4", failures: [lint] },
        ...quiet,
      }),
    ).toEqual({ kind: "wake", attempt: 1, failures: [lint] });
  });
});

describe("pull-request Merge when ready replay", () => {
  it("rebuilds on, merged, and turned off by the forge from journaled changes", () => {
    const on = replay([
      {
        kind: "merge-when-ready",
        occurredAt: "2026-10-31T10:00:00.000Z",
        record: { target, change: { kind: "enabled", method: "squash", headSha: "a1" } },
      },
    ]);
    expect(on.mergeWhenReady).toEqual({
      status: "on",
      method: "squash",
      headSha: "a1",
      enabledAt: "2026-10-31T10:00:00.000Z",
    });
    const forge = applyPullRequestSwitchEvent(on, {
      kind: "merge-when-ready",
      occurredAt: "2026-10-31T10:30:00.000Z",
      record: { target, change: { kind: "turned-off-by-forge" } },
    });
    expect(forge.mergeWhenReady.status).toBe("turned-off-by-forge");
  });
});

describe("pull-request watch policy", () => {
  const enabledAt = "2026-11-01T10:00:00.000Z";
  const now = "2026-11-01T12:00:00.000Z";

  function watchEnabled(
    baseline: ReadonlyArray<CodeProjectPullRequestWatchSignal> = [],
  ): PullRequestSwitchEvent {
    return {
      kind: "watch",
      occurredAt: enabledAt,
      record: { target, threadId, change: { kind: "enabled", baseline } },
    };
  }

  function watchWoke(
    headSha: string,
    signals: ReadonlyArray<CodeProjectPullRequestWatchSignal>,
    wake: number,
    result: "started" | "refused" | "unmarked" = "started",
  ): PullRequestSwitchEvent {
    return {
      kind: "watch",
      occurredAt: "2026-11-01T11:00:00.000Z",
      record: { target, threadId, change: { kind: "woke", headSha, signals, wake, result } },
    };
  }

  function observation(
    overrides: Partial<PullRequestWatchObservation> = {},
  ): PullRequestWatchObservation {
    return {
      state: "open",
      headSha: "a1",
      checks: "pending",
      conflicting: false,
      reviews: [],
      comments: [],
      ...overrides,
    };
  }

  function decide(
    events: ReadonlyArray<PullRequestSwitchEvent>,
    observed: PullRequestWatchObservation,
    overrides: {
      readonly now?: string;
      readonly turnActive?: boolean;
      readonly personTyping?: boolean;
    } = {},
  ) {
    return decidePullRequestWatch({
      fold: replay(events).watch,
      observation: observed,
      now: overrides.now ?? now,
      turnActive: overrides.turnActive ?? false,
      personTyping: overrides.personTyping ?? false,
    });
  }

  it("wakes once when the checks on the head settle, whether they passed or failed", () => {
    expect(decide([watchEnabled()], observation({ checks: "failed" }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "checks-failed", key: "a1" }],
    });
    const afterFailure = [
      watchEnabled(),
      watchWoke("a1", [{ kind: "checks-failed", key: "a1" }], 1),
    ];
    expect(decide(afterFailure, observation({ checks: "failed" }))).toEqual({ kind: "idle" });
    expect(decide(afterFailure, observation({ headSha: "a2", checks: "passed" }))).toEqual({
      kind: "wake",
      wake: 2,
      signals: [{ kind: "checks-passed", key: "a2" }],
    });
  });

  it("stays quiet while checks run and for what was already true when the watch began", () => {
    expect(decide([watchEnabled()], observation({ checks: "pending" }))).toEqual({ kind: "idle" });
    expect(
      decide(
        [
          watchEnabled([
            { kind: "checks-passed", key: "a1" },
            { kind: "review-decision", key: "review-required" },
            { kind: "conflict", key: "a1" },
          ]),
        ],
        observation({ checks: "passed", reviewDecision: "review-required", conflicting: true }),
      ),
    ).toEqual({ kind: "idle" });
  });

  it("wakes for a review or comment posted after the watch began, but not one from before", () => {
    const decision = decide(
      [watchEnabled()],
      observation({
        reviews: [
          { id: "PRR_old", at: "2026-11-01T09:00:00.000Z" },
          { id: "PRR_new", at: "2026-11-01T10:30:00.000Z" },
        ],
        comments: [{ id: "IC_new", at: "2026-11-01T10:40:00.000Z" }],
      }),
    );
    expect(decision).toEqual({
      kind: "wake",
      wake: 1,
      signals: [
        { kind: "review", key: "PRR_new" },
        { kind: "comment", key: "IC_new" },
      ],
    });
  });

  it("coalesces everything one observation found into a single wake", () => {
    const decision = decide(
      [watchEnabled([{ kind: "review-decision", key: "review-required" }])],
      observation({
        checks: "failed",
        reviewDecision: "changes-requested",
        conflicting: true,
        reviews: [{ id: "PRR_1", at: "2026-11-01T10:30:00.000Z" }],
      }),
    );
    expect(decision).toEqual({
      kind: "wake",
      wake: 1,
      signals: [
        { kind: "checks-failed", key: "a1" },
        { kind: "review-decision", key: "changes-requested" },
        { kind: "conflict", key: "a1" },
        { kind: "review", key: "PRR_1" },
      ],
    });
  });

  it("wakes when the review decision changes, and again when it changes back", () => {
    const events = [
      watchEnabled([{ kind: "review-decision", key: "approved" }]),
      watchWoke("a1", [{ kind: "review-decision", key: "changes-requested" }], 1),
    ];
    expect(decide(events, observation({ reviewDecision: "changes-requested" }))).toEqual({
      kind: "idle",
    });
    expect(decide(events, observation({ reviewDecision: "approved" }))).toEqual({
      kind: "wake",
      wake: 2,
      signals: [{ kind: "review-decision", key: "approved" }],
    });
  });

  it("wakes again for a conflict on a new head", () => {
    const events = [watchEnabled(), watchWoke("a1", [{ kind: "conflict", key: "a1" }], 1)];
    expect(decide(events, observation({ conflicting: true }))).toEqual({ kind: "idle" });
    expect(decide(events, observation({ headSha: "a2", conflicting: true }))).toEqual({
      kind: "wake",
      wake: 2,
      signals: [{ kind: "conflict", key: "a2" }],
    });
  });

  it("tries a wake that never started a turn again, without spending a wake", () => {
    const events = [
      watchEnabled(),
      watchWoke("a1", [{ kind: "checks-failed", key: "a1" }], 1, "refused"),
    ];
    expect(decide(events, observation({ checks: "failed" }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "checks-failed", key: "a1" }],
    });
  });

  it("holds a wake while a turn runs or the person is typing", () => {
    const failed = observation({ checks: "failed" });
    expect(decide([watchEnabled()], failed, { turnActive: true })).toEqual({
      kind: "paused",
      reason: "turn-active",
    });
    expect(decide([watchEnabled()], failed, { personTyping: true })).toEqual({
      kind: "paused",
      reason: "person-typing",
    });
  });

  it("wakes once per head when the branch falls behind, never while it conflicts or the state is unknown", () => {
    expect(decide([watchEnabled()], observation({ behind: true }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "behind", key: "a1" }],
    });
    const events = [watchEnabled(), watchWoke("a1", [{ kind: "behind", key: "a1" }], 1)];
    expect(decide(events, observation({ behind: true }))).toEqual({ kind: "idle" });
    expect(decide(events, observation({ headSha: "a2", behind: true }))).toEqual({
      kind: "wake",
      wake: 2,
      signals: [{ kind: "behind", key: "a2" }],
    });
    expect(decide([watchEnabled()], observation({ behind: true, conflicting: true }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "conflict", key: "a1" }],
    });
    expect(decide([watchEnabled()], observation({ behind: false }))).toEqual({ kind: "idle" });
    expect(decide([watchEnabled()], observation())).toEqual({ kind: "idle" });
  });

  it("wakes once per head when a workflow run awaits approval", () => {
    expect(decide([watchEnabled()], observation({ workflowApproval: true }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "workflow-approval", key: "a1" }],
    });
    const events = [watchEnabled(), watchWoke("a1", [{ kind: "workflow-approval", key: "a1" }], 1)];
    expect(decide(events, observation({ workflowApproval: true }))).toEqual({ kind: "idle" });
    expect(decide(events, observation({ headSha: "a2", workflowApproval: true }))).toEqual({
      kind: "wake",
      wake: 2,
      signals: [{ kind: "workflow-approval", key: "a2" }],
    });
  });

  it("wakes once for each queue removal after the watch began", () => {
    const removals = [
      { id: "RFMQE_old", at: "2026-11-01T09:00:00.000Z" },
      { id: "RFMQE_1", at: "2026-11-01T10:30:00.000Z" },
    ];
    expect(decide([watchEnabled()], observation({ queueRemovals: removals }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "merge-queue-removed", key: "RFMQE_1" }],
    });
    const events = [
      watchEnabled(),
      watchWoke("a1", [{ kind: "merge-queue-removed", key: "RFMQE_1" }], 1),
    ];
    expect(decide(events, observation({ queueRemovals: removals }))).toEqual({ kind: "idle" });
    expect(
      decide(
        events,
        observation({
          queueRemovals: [...removals, { id: "RFMQE_2", at: "2026-11-01T10:50:00.000Z" }],
        }),
      ),
    ).toEqual({
      kind: "wake",
      wake: 2,
      signals: [{ kind: "merge-queue-removed", key: "RFMQE_2" }],
    });
  });

  it("wakes once when a branch whose merge state was unknown as the watch began is then reported behind", () => {
    // The first read could not see the merge state, so it is not in the baseline.
    const baseline = pullRequestWatchBaseline(observation());
    expect(baseline).toEqual([]);
    expect(decide([watchEnabled(baseline)], observation({ behind: true }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "behind", key: "a1" }],
    });
    expect(
      decide(
        [watchEnabled(baseline), watchWoke("a1", [{ kind: "behind", key: "a1" }], 1)],
        observation({ behind: true }),
      ),
    ).toEqual({ kind: "idle" });
  });

  it("stays quiet for what was already behind or awaiting approval when the watch began", () => {
    const began = observation({ behind: true, workflowApproval: true });
    const baseline = pullRequestWatchBaseline(began);
    expect(baseline).toEqual([
      { kind: "behind", key: "a1" },
      { kind: "workflow-approval", key: "a1" },
    ]);
    expect(decide([watchEnabled(baseline)], began)).toEqual({ kind: "idle" });
    expect(pullRequestWatchBaseline(observation({ behind: true, conflicting: true }))).toEqual([
      { kind: "conflict", key: "a1" },
    ]);
  });

  it("wakes one last time when the pull request merges or closes, then ends", () => {
    const commit = "c".repeat(40);
    // Nothing else on a merged pull request is news any more.
    expect(
      decide(
        [watchEnabled()],
        observation({ state: "merged", mergeCommit: commit, checks: "failed", behind: true }),
      ),
    ).toEqual({ kind: "wake", wake: 1, signals: [{ kind: "merged", key: commit }] });
    expect(decide([watchEnabled()], observation({ state: "merged" }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "merged", key: "a1" }],
    });
    expect(decide([watchEnabled()], observation({ state: "closed" }))).toEqual({
      kind: "wake",
      wake: 1,
      signals: [{ kind: "closed", key: "a1" }],
    });
    expect(
      decide([watchEnabled()], observation({ state: "closed" }), { turnActive: true }),
    ).toEqual({ kind: "paused", reason: "turn-active" });
    expect(
      decide([watchEnabled()], observation({ state: "merged" }), { personTyping: true }),
    ).toEqual({ kind: "paused", reason: "person-typing" });
    // A final wake that started no turn is tried again on the next pass.
    expect(
      decide(
        [watchEnabled(), watchWoke("a1", [{ kind: "closed", key: "a1" }], 1, "refused")],
        observation({ state: "closed" }),
      ),
    ).toEqual({ kind: "wake", wake: 1, signals: [{ kind: "closed", key: "a1" }] });
  });

  it("ends without a wake when no wake is left, and never wakes twice for one merge", () => {
    const commit = "c".repeat(40);
    const wakes = Array.from({ length: 10 }, (_, index) =>
      watchWoke(`a${index}`, [{ kind: "checks-failed", key: `a${index}` }], index + 1),
    );
    expect(
      decide([watchEnabled(), ...wakes], observation({ state: "merged", mergeCommit: commit })),
    ).toEqual({ kind: "stop", reason: "merged" });
    expect(decide([watchEnabled(), ...wakes], observation({ state: "closed" }))).toEqual({
      kind: "stop",
      reason: "closed",
    });
    // A stop lost after the final wake started is repaired without a second turn.
    expect(
      decide(
        [watchEnabled(), watchWoke("a1", [{ kind: "merged", key: commit }], 1)],
        observation({ state: "merged", mergeCommit: commit }),
      ),
    ).toEqual({ kind: "stop", reason: "merged" });
    // Past its lifetime a watch ends as it always did, with no final wake.
    expect(
      decide([watchEnabled()], observation({ state: "merged", mergeCommit: commit }), {
        now: "2026-11-04T10:00:00.000Z",
      }),
    ).toEqual({ kind: "stop", reason: "merged" });
  });

  it("ends three days after it began, even with something new to report", () => {
    const failed = observation({ checks: "failed" });
    expect(decide([watchEnabled()], failed, { now: "2026-11-04T09:59:59.000Z" }).kind).toBe("wake");
    expect(decide([watchEnabled()], failed, { now: "2026-11-04T10:00:00.000Z" })).toEqual({
      kind: "stop",
      reason: "expired",
    });
    const fold = replay([watchEnabled()]).watch;
    expect(pullRequestWatchExpired(fold, "2026-11-04T10:00:00.000Z")).toBe(true);
    expect(pullRequestWatchExpired(fold, "2026-11-04T09:59:59.000Z")).toBe(false);
  });

  it("ends after ten started wakes instead of waking an eleventh time", () => {
    const wakes = Array.from({ length: 10 }, (_, index) =>
      watchWoke(`a${index}`, [{ kind: "checks-failed", key: `a${index}` }], index + 1),
    );
    expect(
      decide([watchEnabled(), ...wakes], observation({ headSha: "b1", checks: "failed" })),
    ).toEqual({ kind: "stop", reason: "wake-limit" });
  });

  it("follows the wake count and lifetime set in Settings", () => {
    const wakes = Array.from({ length: 10 }, (_, index) =>
      watchWoke(`a${index}`, [{ kind: "checks-failed", key: `a${index}` }], index + 1),
    );
    expect(
      decidePullRequestWatch({
        fold: replay([watchEnabled(), ...wakes]).watch,
        observation: observation({ headSha: "b1", checks: "failed" }),
        now,
        turnActive: false,
        personTyping: false,
        maxWakes: 20,
      }),
    ).toMatchObject({ kind: "wake", wake: 11 });
    const fold = replay([watchEnabled()]).watch;
    expect(pullRequestWatchExpired(fold, "2026-11-04T10:00:00.000Z", 7 * 86_400_000)).toBe(false);
  });

  it("starts with a fresh budget when the watch is turned on again, and does nothing once off", () => {
    const wakes = Array.from({ length: 10 }, (_, index) =>
      watchWoke(`a${index}`, [{ kind: "checks-failed", key: `a${index}` }], index + 1),
    );
    expect(
      decide([watchEnabled(), ...wakes, watchEnabled()], observation({ checks: "failed" })),
    ).toEqual({ kind: "wake", wake: 1, signals: [{ kind: "checks-failed", key: "a1" }] });
    const off: PullRequestSwitchEvent = {
      kind: "watch",
      occurredAt: now,
      record: { target, threadId, change: { kind: "disabled" } },
    };
    expect(decide([watchEnabled(), off], observation({ checks: "failed" }))).toEqual({
      kind: "idle",
    });
  });

  it("takes as its baseline only what is settled, decided, or conflicting on the head", () => {
    expect(pullRequestWatchBaseline(observation())).toEqual([]);
    expect(
      pullRequestWatchBaseline(
        observation({
          checks: "passed",
          reviewDecision: "approved",
          conflicting: true,
          comments: [{ id: "IC_1", at: enabledAt }],
        }),
      ),
    ).toEqual([
      { kind: "checks-passed", key: "a1" },
      { kind: "review-decision", key: "approved" },
      { kind: "conflict", key: "a1" },
    ]);
  });

  it("persists and updates the watch stop mode across replay and wakes", () => {
    const enabledChecks: PullRequestSwitchEvent = {
      kind: "watch",
      occurredAt: enabledAt,
      record: { target, threadId, change: { kind: "enabled", baseline: [], until: "checks" } },
    };
    const afterWake = replay([
      enabledChecks,
      watchWoke("a1", [{ kind: "review", key: "PRR_1" }], 1),
    ]);
    expect(afterWake.watch).toMatchObject({ status: "on", until: "checks", wakes: 1 });

    const widened = applyPullRequestSwitchEvent(afterWake, {
      kind: "watch",
      occurredAt: now,
      record: { target, threadId, change: { kind: "mode-updated", until: "merged" } },
    });
    expect(widened.watch).toMatchObject({ status: "on", until: "merged", wakes: 1 });
  });
});
