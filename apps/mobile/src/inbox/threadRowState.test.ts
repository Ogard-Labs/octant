import type { MobileInboxRow } from "@octant/client-runtime";
import { contrastRatio } from "@octant/theme";
import { INDEFINITE_SNOOZE_UNTIL } from "@octant/domain/thread-completion-policy";
import {
  ASK_PRESENTATION,
  REVIEW_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { describe, expect, it } from "vitest";
import { darkColors, lightColors } from "../../design-system/tokens";
import {
  rowNamesProvider,
  rowStepsBack,
  THREAD_ROW_PRESENTATION,
  threadRowInk,
} from "./threadRowPresentation";
import {
  compactAge,
  projectMonogram,
  pullRequestChip,
  pullRequestSpoken,
  settledThreadNoticeText,
  THREAD_ROW_KINDS,
  threadRowState,
  threadPullRequestStatus,
  threadPullRequestMarks,
  type ThreadRowKind,
} from "./threadRowState";

const now = new Date("2026-11-25T12:00:00.000Z");
const row = (fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "studio",
  mode: "code",
  threadId: "t",
  title: "t",
  status: "active",
  freshness: "2026-11-25T11:49:00.000Z",
  ...fields,
});

describe("a thread row's state", () => {
  it("says what it waits for before anything else", () => {
    expect(
      threadRowState(
        row({ live: "needs-input", waitingAsk: { label: "Approval", text: "Run npm test" } }),
        now,
      ),
    ).toMatchObject({ kind: "asking", word: "Approval" });
    expect(threadRowState(row({ live: "needs-input" }), now)).toMatchObject({
      kind: "asking",
      word: "Needs you",
    });
  });

  it("says Input when the thread waits on a question, its own or a subagent's", () => {
    for (const label of ["Question", "Agent question"]) {
      expect(
        threadRowState(
          row({
            live: "needs-input",
            waitingAsk: { label, text: "Which layout?", question: true },
          }),
          now,
        ),
      ).toEqual({ kind: "input", word: "Input", spoken: "Waiting for your input", age: "11m" });
    }
    expect(
      threadRowState(row({ waitingAsk: { label: "Decision", decision: true } }), now),
    ).toMatchObject({ kind: "asking", word: "Decision" });
  });

  it("names a requested change and a review in words", () => {
    expect(threadRowState(row({ reviewState: "changes-requested" }), now)).toMatchObject({
      word: "Changes requested",
    });
    expect(threadRowState(row({ reviewState: "pending" }), now)).toMatchObject({
      kind: "in-review",
      word: "In review",
    });
  });

  it("says a turn finished until it is opened, unless the thread still waits or runs", () => {
    expect(threadRowState(row({ unread: true, reviewState: "pending" }), now)).toMatchObject({
      kind: "finished",
      word: "Finished",
    });
    expect(threadRowState(row({ unread: true, live: "working" }), now).kind).toBe("working");
    expect(threadRowState(row({ unread: true, live: "needs-input" }), now).kind).toBe("asking");
  });

  it("reads Limited with its reset time until the reset passes, then falls through", () => {
    const limited = row({ limited: { resetsAt: "2026-11-25T14:00:00.000Z" } });
    expect(threadRowState(limited, now)).toEqual({
      kind: "limited",
      word: "Limited",
      spoken: "Limited, resets in 2 hours",
      age: "2h",
    });
    // While any of it remains the countdown has a figure, never "now".
    const nearly = threadRowState(limited, new Date("2026-11-25T13:59:40.000Z"));
    expect(nearly).toMatchObject({ spoken: "Limited, resets in 1 minute", age: "1m" });
    // The provider named no reset, or the stop is a billing one no clock clears.
    expect(threadRowState(row({ limited: {} }), now)).toMatchObject({
      kind: "limited",
      word: "Limited",
      spoken: "Limited",
      age: "11m",
    });
    const afterReset = new Date("2026-11-25T14:00:01.000Z");
    expect(threadRowState(limited, afterReset).kind).toBe("idle");
    // A question or approval is more urgent than a limit.
    expect(
      threadRowState(
        row({ limited: {}, waitingAsk: { label: "Approval", text: "Run npm test" } }),
        now,
      ).kind,
    ).toBe("asking");
  });

  it("reads Waiting from the host's waiting-since fact, only while nothing running or asking outranks it", () => {
    const waiting = row({ waitingSince: "2026-11-25T11:54:00.000Z" });
    expect(threadRowState(waiting, now)).toEqual({
      kind: "waiting",
      word: "Waiting",
      spoken: "Waiting, 6 minutes",
      age: "6m",
    });
    // A wait that has just begun has no figure to speak.
    expect(threadRowState(waiting, new Date("2026-11-25T11:54:20.000Z"))).toMatchObject({
      spoken: "Waiting",
      age: "now",
    });
    expect(threadRowState({ ...waiting, live: "working" }, now).kind).toBe("working");
    expect(threadRowState({ ...waiting, live: "needs-input" }, now).kind).toBe("asking");
    // It ranks last: a thread whose turn finished unread says so first.
    expect(threadRowState({ ...waiting, unread: true }, now).kind).toBe("finished");
    // Except a worker that asked its coordinator: its turn ended, its work did not.
    expect(
      threadRowState({ ...waiting, unread: true, waitingForCoordinator: true }, now).kind,
    ).toBe("waiting");
    // Nor has a thread whose own agents still work.
    expect(threadRowState({ ...waiting, unread: true, waitingForAgents: true }, now).kind).toBe(
      "waiting",
    );
  });

  it("never shows a status from the words in the lifecycle text", () => {
    for (const status of ["failed", "error", "waiting for approval", "interrupted by user"])
      expect(threadRowState(row({ status }), now)).toMatchObject({ kind: "idle", word: "11m" });
    expect(threadRowState(row({ status: "error", unread: true }), now).kind).toBe("finished");
  });

  it("says Needs you for a checkout thread the host records as waiting or interrupted, as the desktop does", () => {
    for (const status of ["waiting", "interrupted"])
      expect(threadRowState(row({ status }), now)).toMatchObject({
        kind: "asking",
        word: "Needs you",
      });
  });

  it("says Working while a turn runs, and is spoken with how long it has run", () => {
    expect(threadRowState(row({ live: "working" }), now)).toEqual({
      kind: "working",
      word: "Working",
      spoken: "Working, 11 minutes",
      age: "11m",
    });
  });

  it("counts a running turn from its own start, not from when the thread last moved", () => {
    const running = row({ live: "working", freshness: "2026-11-25T11:59:57.000Z" });
    const started = { ...running, turnStartedAt: "2026-11-25T11:39:00.000Z" };
    expect(threadRowState(started, now)).toMatchObject({
      spoken: "Working, 21 minutes",
      age: "21m",
    });
    expect(threadRowState(started, now, false)).toMatchObject({ spoken: "Working", age: "" });
    // An older computer sends no start, so the row falls back to what it has.
    expect(threadRowState(running, now)).toMatchObject({ spoken: "Working", age: "now" });
  });

  it("reads Failed when the host says the latest turn failed, and never from the status text", () => {
    expect(threadRowState(row({ latestTurnFailed: true }), now)).toMatchObject({
      kind: "failed",
      word: "Failed",
      spoken: "Turn failed",
    });
    expect(threadRowState(row({ status: "error: failed to run" }), now).kind).toBe("idle");
  });

  it("ranks Failed below Limited and Working, and above a finished turn", () => {
    const resets = "2026-11-25T14:00:00.000Z";
    expect(
      threadRowState(row({ latestTurnFailed: true, limited: { resetsAt: resets } }), now).kind,
    ).toBe("limited");
    expect(threadRowState(row({ latestTurnFailed: true, live: "working" }), now).kind).toBe(
      "working",
    );
    expect(threadRowState(row({ latestTurnFailed: true, unread: true }), now).kind).toBe("failed");
  });

  it("shows a quiet thread's age", () => {
    expect(threadRowState(row(), now)).toMatchObject({ kind: "idle", word: "11m" });
  });

  it("keeps a thread's age beside the state it names", () => {
    expect(threadRowState(row({ live: "needs-input" }), now)).toMatchObject({
      word: "Needs you",
      age: "11m",
    });
  });

  it("shows how long ago a settled thread settled, whatever its last turn left", () => {
    expect(
      threadRowState(row({ latestTurnFailed: true, completedAt: "2026-11-23T12:00:00.000Z" }), now),
    ).toEqual({ kind: "settled", word: "2d", spoken: "Settled 2 days ago", age: "2d" });
  });
});

describe("a snoozed thread's row", () => {
  const until = "2026-11-25T15:00:00.000Z";
  const snooze = { at: "2026-11-25T10:00:00.000Z", until };

  it("says when the thread wakes in place of when it last moved, even where ages are hidden", () => {
    for (const showAge of [true, false])
      expect(threadRowState(row({ snooze }), now, showAge)).toMatchObject({
        kind: "idle",
        spoken: "Wakes in 3 hours",
        age: "3h",
        wakes: true,
      });
    expect(
      threadRowState(row({ snooze: { ...snooze, until: INDEFINITE_SNOOZE_UNTIL } }), now),
    ).toMatchObject({ spoken: "Snoozed indefinitely", age: "", wakes: true });
  });

  it("keeps a running turn's word, and says nothing of a limit or a failure it rests on", () => {
    expect(threadRowState(row({ snooze, live: "working" }), now)).toMatchObject({
      kind: "working",
      word: "Working",
      spoken: "Working, Wakes in 3 hours",
      age: "3h",
    });
    for (const fields of [{ limited: {} }, { latestTurnFailed: true as const }])
      expect(threadRowState(row({ ...fields, snooze }), now).kind).toBe("idle");
  });

  it("says the snooze ended until the thread is opened, below a failure and above a finished turn", () => {
    const after = new Date("2026-11-25T15:00:00.000Z");
    const woken = row({ snooze, unread: true });
    expect(threadRowState(woken, after)).toEqual({
      kind: "woke",
      word: "Snooze ended",
      spoken: "Snooze ended",
      age: "3h",
    });
    expect(threadRowState({ ...woken, latestTurnFailed: true }, after).kind).toBe("failed");
    expect(threadRowState({ ...woken, live: "needs-input" }, now).kind).toBe("asking");
    // An interrupted checkout thread still asks for the person first.
    expect(threadRowState(row({ snooze, status: "interrupted" }), after).kind).toBe("asking");
    // The turn it was snoozed over has ended, which wakes it before its time.
    expect(threadRowState(row({ snooze: { ...snooze, duringTurn: true } }), now).kind).toBe("woke");
    // A thread settled underneath is what it was.
    expect(
      threadRowState(row({ snooze, completedAt: "2026-11-25T09:00:00.000Z" }), after).kind,
    ).toBe("settled");
  });
});

describe("a settled row's cause", () => {
  it("names the rule that settled the thread in its spoken text, and nothing for a person's own Settle", () => {
    const settled = { completedAt: "2026-11-23T12:00:00.000Z" } as const;
    expect(threadRowState(row({ ...settled, settledBy: "pull-request-merged" }), now).spoken).toBe(
      "Settled 2 days ago, its pull request merged",
    );
    expect(threadRowState(row({ ...settled, settledBy: "person" }), now).spoken).toBe(
      "Settled 2 days ago",
    );
  });
});

describe("a settled thread's notice", () => {
  it("says when the thread settled and why, as the desktop's notice does, and nothing for a thread still in play", () => {
    const settled = { completedAt: "2026-11-23T12:00:00.000Z" } as const;
    expect(
      settledThreadNoticeText(row({ ...settled, settledBy: "pull-request-merged" }), now),
    ).toBe("Settled 2d ago · its pull request merged");
    expect(settledThreadNoticeText(row({ ...settled, settledBy: "person" }), now)).toBe(
      "Settled 2d ago",
    );
    expect(settledThreadNoticeText(row(), now)).toBeUndefined();
    expect(settledThreadNoticeText(row({ completedAt: "2026-11-25T11:59:58.000Z" }), now)).toBe(
      "Settled just now",
    );
  });
});

describe("a row state's ink", () => {
  it("takes every row state's ink from the shared status table, amber only where it waits on the person", () => {
    const tableInk = (colors: typeof lightColors) =>
      ({
        input: colors.warning,
        asking: colors.warning,
        "changes-requested": colors.forgeClosed,
        failed: colors.danger,
        limited: colors.warning,
        waiting: colors.textTertiary,
        woke: colors.textTertiary,
        finished: colors.success,
        "in-review": colors.forgeMuted,
        approved: colors.forgeOpen,
        working: colors.paletteBlue,
        sending: colors.textTertiary,
        idle: colors.textTertiary,
        settled: colors.textTertiary,
      }) as const satisfies Record<ThreadRowKind, string>;
    for (const colors of [lightColors, darkColors]) {
      const expected = tableInk(colors);
      for (const kind of THREAD_ROW_KINDS) expect(threadRowInk(kind, colors)).toBe(expected[kind]);
    }
    expect(THREAD_ROW_PRESENTATION.input).toMatchObject(ASK_PRESENTATION["user-input"]);
    expect(THREAD_ROW_PRESENTATION.asking).toMatchObject(ASK_PRESENTATION.approval);
    expect(THREAD_ROW_PRESENTATION["changes-requested"]).toMatchObject(
      REVIEW_PRESENTATION["changes-requested"],
    );
    expect(THREAD_ROW_PRESENTATION["in-review"]).toMatchObject(REVIEW_PRESENTATION.pending);
    expect(THREAD_ROW_PRESENTATION.approved).toMatchObject(REVIEW_PRESENTATION.approved);
    expect(THREAD_ROW_PRESENTATION.working).toMatchObject(THREAD_STATUS_PRESENTATION.working);
    expect(THREAD_ROW_PRESENTATION.failed).toMatchObject(THREAD_STATUS_PRESENTATION.failed);
    expect(THREAD_ROW_PRESENTATION.finished).toMatchObject(THREAD_STATUS_PRESENTATION.unread);
    expect(THREAD_ROW_PRESENTATION.limited).toMatchObject(THREAD_STATUS_PRESENTATION.limited);
    expect(THREAD_ROW_PRESENTATION.waiting).toMatchObject(THREAD_STATUS_PRESENTATION.waiting);
    expect(THREAD_ROW_PRESENTATION.woke).toMatchObject(THREAD_STATUS_PRESENTATION.woke);
    expect(THREAD_ROW_PRESENTATION.sending).toMatchObject(THREAD_STATUS_PRESENTATION.waiting);
  });

  it("splits what the person must answer from a requested change, a review and a message still to send", () => {
    expect(threadRowState(row({ reviewState: "changes-requested" }), now).kind).toBe(
      "changes-requested",
    );
    expect(threadRowState(row({ reviewState: "approved" }), now)).toMatchObject({
      kind: "approved",
      word: "Approved",
    });
    expect(threadRowState(row({ reviewState: "pending" }), now).kind).toBe("in-review");
    expect(threadRowState(row({ live: "needs-input" }), now).kind).toBe("asking");
  });
});

describe("how a row stands out", () => {
  it("keeps turn states legible on both plain and selected rows and dims only settled rows", () => {
    expect(rowStepsBack("working")).toBe(false);
    expect(rowStepsBack("settled")).toBe(true);
    for (const colors of [lightColors, darkColors])
      for (const ground of [
        colors.canvas,
        colors.surfaceElevatedSolid,
        colors.sidebar,
        colors.selection,
      ])
        for (const kind of ["input", "working", "failed", "finished"] as const)
          expect(contrastRatio(threadRowInk(kind, colors), ground)).toBeGreaterThanOrEqual(4.5);
  });

  it("marks the provider only when the person's computers offer more than one", () => {
    expect(rowNamesProvider([])).toBe(false);
    expect(rowNamesProvider(["codex"])).toBe(false);
    // Two accounts of one provider draw the same mark, which tells nothing apart.
    expect(rowNamesProvider(["codex", "codex"])).toBe(false);
    expect(rowNamesProvider(["codex", "claude"])).toBe(true);
  });
});

describe("a row's small marks", () => {
  it("shortens an age to the desktop's scale", () => {
    expect(compactAge("2026-11-25T11:59:21.000Z", now)).toBe("now");
    expect(compactAge("2026-11-25T11:16:00.000Z", now)).toBe("44m");
    expect(compactAge("2026-11-25T09:00:00.000Z", now)).toBe("3h");
    expect(compactAge("2026-11-11T12:00:00.000Z", now)).toBe("2w");
    expect(compactAge("2025-10-21T12:00:00.000Z", now)).toBe("1y");
    expect(compactAge("not a time", now)).toBe("");
    // A computer whose clock runs ahead never shows a negative age.
    expect(compactAge("2026-11-25T12:00:30.000Z", now)).toBe("now");
  });

  it("gives a Project two letters", () => {
    expect(projectMonogram("octant")).toBe("OC");
    expect(projectMonogram("octant-site")).toBe("OS");
    expect(projectMonogram("Best Value")).toBe("BV");
    expect(projectMonogram("x")).toBe("X");
    expect(projectMonogram("  ")).toBe("");
  });

  it("shows one pull request's number, and only a count of several", () => {
    expect(pullRequestChip({ number: 2864, count: 1, state: "open" })).toBe("2864");
    expect(pullRequestChip({ number: 2864, count: 3, state: "open" })).toBe("+3");
  });

  it("says a draft and a closed pull request in a word, since neither has a glyph of its own", () => {
    expect(pullRequestChip({ number: 12, count: 1, state: "draft" })).toBe("12 draft");
    expect(pullRequestChip({ number: 12, count: 1, state: "closed" })).toBe("12 closed");
    // Merged draws the merge glyph, and several pull requests share no one state.
    expect(pullRequestChip({ number: 12, count: 1, state: "merged" })).toBe("12");
    expect(pullRequestChip({ number: 12, count: 2, state: "draft" })).toBe("+2");
  });

  it("reads a pull request's state aloud with its number", () => {
    expect(pullRequestSpoken({ number: 12, count: 1, state: "open" })).toBe(
      "Pull request 12, open",
    );
    expect(pullRequestSpoken({ number: 12, count: 1, state: "draft" })).toBe(
      "Pull request 12, draft",
    );
    expect(pullRequestSpoken({ number: 12, count: 1, state: "merged" })).toBe(
      "Pull request 12, merged",
    );
    expect(pullRequestSpoken({ number: 12, count: 1, state: "unknown" })).toBe("Pull request 12");
    expect(pullRequestSpoken({ number: 12, count: 3, state: "open" })).toBe("3 pull requests");
  });
});

describe("a thread's pull request on its bar", () => {
  it("keeps the reference colour while checks, conflicts and merge progress change", () => {
    const open = { number: 812, count: 1, state: "open" } as const;
    for (const colors of [lightColors, darkColors]) {
      for (const [change, ink] of [
        [{ checks: "failing" }, colors.forgeClosed],
        [{ mergeability: "conflicting" }, colors.forgeClosed],
        [{ checks: "pending" }, colors.forgeProgress],
        [{ merging: "queued" }, colors.forgeQueued],
        [{ readyToMerge: true }, colors.forgeOpen],
      ] as const) {
        const marks = threadPullRequestMarks({ ...open, ...change }, colors);
        expect(marks[0]).toEqual({ text: "#812", color: colors.forgeOpen });
        expect(marks[1]?.color).toBe(ink);
      }
      expect(
        threadPullRequestMarks({ ...open, state: "merged", checks: "failing" }, colors).map(
          (mark) => mark.color,
        ),
      ).toEqual([colors.forgeMerged, colors.forgeMerged]);
    }
  });

  it("names what blocks it first, then whether it is ready, and how many more the thread has", () => {
    const open = { number: 812, count: 1, state: "open" } as const;
    expect(threadPullRequestStatus({ ...open, checks: "failing", readyToMerge: false })).toBe(
      "#812 checks failing",
    );
    expect(
      threadPullRequestStatus({ ...open, checks: "passing", mergeability: "conflicting" }),
    ).toBe("#812 has conflicts");
    expect(
      threadPullRequestStatus({ ...open, checks: "passing", readyToMerge: true, count: 3 }),
    ).toBe("#812 ready to merge +2");
    expect(threadPullRequestStatus({ ...open, state: "merged" })).toBe("#812 merged");
    expect(threadPullRequestStatus(open)).toBe("#812 open");
    expect(threadPullRequestStatus({ ...open, state: "draft" })).toBe("#812 draft");
  });
});
