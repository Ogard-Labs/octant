import { describe, expect, it } from "vitest";
import {
  completedThreadArchiveDue,
  codeCheckOutcome,
  decideCompleteThread,
  restAfterReport,
  restAfterReportFailure,
  unfinishedWorkRefusal,
  type ThreadRestLike,
  type ThreadUnfinishedWork,
  decideSnoozeThread,
  resolveSnoozePresets,
  snoozeWakeLabel,
  threadSnoozeChoices,
  threadShelf,
  threadWoke,
  finishedReportStillStands,
  holdsHostSettle,
  effectiveThreadSettleRules,
  settledCauseText,
  inactiveSettleDue,
  effectiveInactiveSettleDays,
  DEFAULT_SETTLE_AFTER_INACTIVE_DAYS,
  withThreadPin,
  withoutThreadPin,
  threadActivityTime,
  lastTurnTimes,
  threadSettledFrom,
  settleUndoActivityTime,
  reopenMayMarkSettleUndo,
} from "./threadCompletionPolicy";

const now = "2026-09-07T10:00:00.000Z";
const later = "2026-09-08T09:00:00.000Z";
const earlier = "2026-09-07T09:00:00.000Z";
const idle = { executing: false, awaitingInput: false };

describe("threadShelf", () => {
  it("files a thread in play as active and a completed one under Completed", () => {
    expect(threadShelf({}, { ...idle, now })).toBe("active");
    expect(threadShelf({ completedAt: earlier }, { ...idle, now })).toBe("completed");
  });

  it("hides a snoozed thread until its wake time passes", () => {
    const snooze = { until: later, at: earlier };
    expect(threadShelf({ snooze }, { ...idle, now })).toBe("snoozed");
    expect(threadShelf({ snooze }, { ...idle, now: later })).toBe("active");
    expect(threadWoke({ snooze }, { ...idle, now: later })).toBe(true);
    expect(threadWoke({ snooze }, { ...idle, now })).toBe(false);
  });

  it("wakes a snoozed thread early when the agent is waiting on the person", () => {
    const snooze = { until: later, at: earlier };
    expect(threadShelf({ snooze }, { executing: false, awaitingInput: true, now })).toBe("active");
    expect(threadWoke({ snooze }, { executing: false, awaitingInput: true, now })).toBe(true);
  });

  it("wakes a thread snoozed mid-turn when that turn ends, but not one snoozed while idle", () => {
    const duringTurn = { until: later, at: earlier, duringTurn: true };
    expect(
      threadShelf({ snooze: duringTurn }, { executing: true, awaitingInput: false, now }),
    ).toBe("snoozed");
    expect(threadShelf({ snooze: duringTurn }, { ...idle, now })).toBe("active");
    expect(threadShelf({ snooze: { until: later, at: earlier } }, { ...idle, now })).toBe(
      "snoozed",
    );
  });

  it("never hides a thread behind a wake time it cannot read", () => {
    expect(threadShelf({ snooze: { until: "not a time", at: earlier } }, { ...idle, now })).toBe(
      "active",
    );
  });
});

describe("decideCompleteThread", () => {
  it("refuses to settle a thread whose side task or child run is not done, before it says anything of the thread's own turn", () => {
    const unfinishedWork = { kind: "side-task-working", title: "Fix the docs" } as const;
    expect(decideCompleteThread({ ...idle, lifecycle: "active", unfinishedWork })).toEqual({
      status: "refused",
      reason: "unfinished-work",
      work: unfinishedWork,
    });
    expect(
      decideCompleteThread({
        executing: true,
        awaitingInput: false,
        lifecycle: "active",
        unfinishedWork,
      }),
    ).toMatchObject({ reason: "unfinished-work" });
    expect(decideCompleteThread({ ...idle, lifecycle: "archived", unfinishedWork })).toEqual({
      status: "refused",
      reason: "archived",
    });
  });

  it("names the work that is not done in the sentence a person reads", () => {
    const sentence = (kind: ThreadUnfinishedWork["kind"], title = "Fix the docs") =>
      unfinishedWorkRefusal({ kind, title });
    expect(sentence("side-task-working")).toBe(
      "The side task “Fix the docs” is still working. Settle this thread once it is done.",
    );
    expect(sentence("side-task-attention")).toBe(
      "The side task “Fix the docs” needs you. Answer it before settling this thread.",
    );
    expect(sentence("side-task-report")).toBe(
      "The side task “Fix the docs” has a report on its way here. Settle this thread once it arrives.",
    );
    expect(sentence("child-run")).toBe(
      "The child run “Fix the docs” is still running. Settle this thread once it is done.",
    );
    // A run's task can be a whole prompt; the sentence keeps one short line of it.
    expect(sentence("child-run", `First line\n${"x".repeat(200)}`).length).toBeLessThan(200);
    expect(sentence("child-run", `First line\n${"x".repeat(200)}`)).not.toContain("\n");
  });

  it("refuses while a turn runs or the thread waits on the person, and on an archived thread", () => {
    expect(decideCompleteThread({ ...idle, lifecycle: "active" })).toEqual({ status: "ok" });
    expect(
      decideCompleteThread({ executing: true, awaitingInput: false, lifecycle: "active" }),
    ).toEqual({ status: "refused", reason: "executing" });
    expect(
      decideCompleteThread({ executing: false, awaitingInput: true, lifecycle: "active" }),
    ).toEqual({ status: "refused", reason: "awaiting-input" });
    expect(decideCompleteThread({ ...idle, lifecycle: "archived" })).toEqual({
      status: "refused",
      reason: "archived",
    });
  });
});

describe("decideSnoozeThread", () => {
  it("allows a running thread but refuses one waiting on the person", () => {
    expect(
      decideSnoozeThread({ lifecycle: "active", awaitingInput: false, until: later, now }),
    ).toEqual({ status: "ok" });
    expect(
      decideSnoozeThread({ lifecycle: "active", awaitingInput: true, until: later, now }),
    ).toEqual({ status: "refused", reason: "awaiting-input" });
  });

  it("refuses a wake time that is not in the future", () => {
    expect(
      decideSnoozeThread({ lifecycle: "active", awaitingInput: false, until: earlier, now }),
    ).toEqual({ status: "refused", reason: "wake-time-not-in-future" });
    expect(
      decideSnoozeThread({ lifecycle: "active", awaitingInput: false, until: now, now }),
    ).toEqual({ status: "refused", reason: "wake-time-not-in-future" });
    expect(
      decideSnoozeThread({ lifecycle: "active", awaitingInput: false, until: "soon", now }),
    ).toEqual({ status: "refused", reason: "wake-time-not-in-future" });
  });
});

describe("completedThreadArchiveDue", () => {
  it("is due once the completion is as old as the window, and never when the timer is off", () => {
    const completedAt = "2026-09-01T10:00:00.000Z";
    expect(
      completedThreadArchiveDue({
        lifecycle: "active",
        completedAt,
        afterDays: 7,
        now: "2026-09-08T10:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      completedThreadArchiveDue({
        lifecycle: "active",
        completedAt,
        afterDays: 7,
        now: "2026-09-08T09:59:59.000Z",
      }),
    ).toBe(false);
    expect(
      completedThreadArchiveDue({
        lifecycle: "active",
        completedAt,
        afterDays: null,
        now: "2027-01-01T00:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("skips threads that are not completed, already archived, or carry an unreadable time", () => {
    expect(
      completedThreadArchiveDue({ lifecycle: "active", completedAt: undefined, afterDays: 1, now }),
    ).toBe(false);
    expect(
      completedThreadArchiveDue({
        lifecycle: "archived",
        completedAt: earlier,
        afterDays: 0.5,
        now,
      }),
    ).toBe(false);
    expect(
      completedThreadArchiveDue({
        lifecycle: "active",
        completedAt: "yesterday",
        afterDays: 1,
        now,
      }),
    ).toBe(false);
  });
});

describe("resolveSnoozePresets", () => {
  it("pads 24-hour times through midnight and keeps the local 12-hour clock", () => {
    const now = new Date(2026, 11, 14, 23, 36);
    const choices = threadSnoozeChoices(now, false);
    const tomorrow = choices.find((p) => p.id === "tomorrow");
    expect(choices[0]?.whenLabel).toContain("00:36");
    expect(tomorrow?.whenLabel).toBe("09:00");
    const morning = threadSnoozeChoices(now, true).find((p) => p.id === "tomorrow");
    expect(morning?.whenLabel).toBe(
      new Intl.DateTimeFormat(undefined, {
        hour12: true,
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(2026, 11, 15, 9)),
    );
    expect(morning?.until).toBe(tomorrow?.until);
  });

  it("sorts by wake time and shows each local minute once, including the seconds after three", () => {
    expect(threadSnoozeChoices(new Date(2026, 8, 9, 15, 0, 37)).map((p) => p.id)).toEqual([
      "hour",
      "three-hours",
      "tomorrow",
      "next-week",
      "indefinite",
    ]);
    expect(threadSnoozeChoices(new Date(2026, 8, 9, 16, 30)).map((p) => p.id)).toEqual([
      "hour",
      "evening",
      "three-hours",
      "tomorrow",
      "next-week",
      "indefinite",
    ]);
  });

  it("includes the local weekday only for relative choices that cross midnight", () => {
    const presets = resolveSnoozePresets(new Date(2026, 11, 14, 22, 36));
    const weekday = new Date(2026, 11, 15).toLocaleDateString(undefined, { weekday: "short" });
    expect(presets[0]?.whenLabel).not.toContain(weekday);
    expect(presets[1]?.whenLabel).toContain(weekday);
  });

  it("offers the evening only while it is more than an hour away", () => {
    const morning = new Date(2026, 8, 9, 10, 0, 0); // Wednesday
    const ids = resolveSnoozePresets(morning).map((preset) => preset.id);
    expect(ids).toEqual(["hour", "three-hours", "evening", "tomorrow", "next-week"]);
    const lateAfternoon = new Date(2026, 8, 9, 17, 30, 0);
    expect(resolveSnoozePresets(lateAfternoon).map((preset) => preset.id)).toEqual([
      "hour",
      "three-hours",
      "tomorrow",
      "next-week",
    ]);
  });

  it("lands tomorrow and next week on nine in the morning and folds them on a Sunday", () => {
    const sunday = new Date(2026, 8, 13, 20, 0, 0);
    const presets = resolveSnoozePresets(sunday);
    expect(presets.map((preset) => preset.id)).toEqual(["hour", "three-hours", "tomorrow"]);
    const tomorrow = presets.find((preset) => preset.id === "tomorrow");
    expect(new Date(tomorrow!.until).getHours()).toBe(9);
    expect(new Date(tomorrow!.until).getDay()).toBe(1);
  });
});

describe("snoozeWakeLabel", () => {
  it("reads in the coarsest true unit and never says zero", () => {
    expect(snoozeWakeLabel("2026-09-07T10:00:30.000Z", now)).toBe("1m");
    expect(snoozeWakeLabel("2026-09-07T10:45:00.000Z", now)).toBe("45m");
    expect(snoozeWakeLabel("2026-09-07T12:30:00.000Z", now)).toBe("3h");
    expect(snoozeWakeLabel("2026-09-07T11:02:00.000Z", now)).toBe("1h");
    expect(snoozeWakeLabel("2026-09-09T09:00:00.000Z", now)).toBe("2d");
    // Twenty-three and a half hours rounds to a day, never to "24h".
    expect(snoozeWakeLabel("2026-09-08T09:30:00.000Z", now)).toBe("1d");
    expect(snoozeWakeLabel("2026-09-10T10:00:00.000Z", now)).toBe("3d");
    expect(snoozeWakeLabel(earlier, now)).toBe("now");
  });
});

describe("restAfterReportFailure", () => {
  const snooze = { until: "2026-08-01T08:00:00.000Z", at: "2026-07-31T08:00:00.000Z" };

  it("ends a person's snooze so the failure shows, and leaves a usage limit's own and a settle alone", () => {
    const limited = { id: "t", snooze: { ...snooze, origin: "usage-limit" } };
    expect(restAfterReportFailure({ id: "t", completedAt: now, snooze })).toEqual({
      id: "t",
      completedAt: now,
    });
    expect(restAfterReportFailure(limited)).toBe(limited);
  });
});

describe("restAfterReport", () => {
  const snooze = { until: "2026-08-01T08:00:00.000Z", at: "2026-07-31T08:00:00.000Z" };

  it("brings a settled thread back and leaves a person's snooze holding", () => {
    const never: ThreadRestLike & { readonly id: string } = { id: "t" };
    expect(restAfterReport({ id: "t", completedAt: now, snooze })).toEqual({ id: "t", snooze });
    expect(
      restAfterReport({
        id: "t",
        completedAt: now,
        settledFrom: { at: now, activityAt: earlier },
      }),
    ).toEqual({ id: "t" });
    expect(restAfterReport(never)).toEqual({ id: "t" });
  });

  it("keeps the thread hidden while the report's turn runs, and shows it once that turn needs the person", () => {
    const kept = restAfterReport({ id: "t", snooze });
    const at = "2026-07-31T09:00:00.000Z";
    expect(threadShelf(kept, { executing: true, awaitingInput: false, now: at })).toBe("snoozed");
    expect(threadShelf(kept, { executing: false, awaitingInput: false, now: at })).toBe("snoozed");
    expect(threadShelf(kept, { executing: false, awaitingInput: true, now: at })).toBe("active");
  });

  it("drops a snooze that already ended with the turn it was set during, so the report's turn does not hide the thread again", () => {
    expect(restAfterReport({ id: "t", snooze: { ...snooze, duringTurn: true } })).toEqual({
      id: "t",
    });
  });
});

describe("follow-up suggestions and the host's own settle", () => {
  const offer = (activated: ReadonlyArray<string>, dismissed?: boolean) => ({
    followUps: { suggestions: [{ id: "first" }, { id: "second" }] },
    activatedFollowUpIds: activated,
    ...(dismissed === undefined ? {} : { dismissed }),
  });

  it("holds the settle while one suggestion is neither acted on nor dismissed", () => {
    expect(holdsHostSettle(offer([]))).toBe(true);
    expect(holdsHostSettle(offer(["first"]))).toBe(true);
    expect(holdsHostSettle(offer(["first", "second"]))).toBe(false);
    expect(holdsHostSettle(offer([], true))).toBe(false);
    expect(holdsHostSettle(undefined)).toBe(false);
    expect(holdsHostSettle({ followUps: { suggestions: [] }, activatedFollowUpIds: [] })).toBe(
      false,
    );
  });

  it("lets an earlier finished report settle a thread only while nothing has happened since", () => {
    const standing = {
      reportTurnId: "turn-2",
      latestTurn: { turnId: "turn-2", completed: true },
      settledSinceReport: false,
    };
    expect(finishedReportStillStands(standing)).toBe(true);
    expect(finishedReportStillStands({ ...standing, settledSinceReport: true })).toBe(false);
    expect(
      finishedReportStillStands({
        ...standing,
        latestTurn: { turnId: "turn-3", completed: true },
      }),
    ).toBe(false);
    expect(
      finishedReportStillStands({
        ...standing,
        latestTurn: { turnId: "turn-2", completed: false },
      }),
    ).toBe(false);
    expect(finishedReportStillStands({ ...standing, latestTurn: undefined })).toBe(false);
  });
});

describe("settledCauseText", () => {
  it("names the rule that settled a thread, and nothing for a person's own Settle", () => {
    expect(settledCauseText("pull-request-merged")).toBe("its pull request merged");
    expect(settledCauseText("finished-report")).toBe("its agent reported it finished");
    expect(settledCauseText("person")).toBeUndefined();
    expect(settledCauseText(undefined)).toBeUndefined();
  });
});

describe("effectiveThreadSettleRules", () => {
  it("settles on Mark done, a finished report and a merge for a store saved before the rules existed", () => {
    expect(effectiveThreadSettleRules({ putAwayThreadsWhenDone: true })).toEqual({
      markedDone: true,
      finishedReport: true,
      merge: true,
      closed: false,
      keepOpen: false,
    });
  });

  it("settles nothing automatically while the main switch is off, whatever the rules say", () => {
    expect(
      effectiveThreadSettleRules({
        putAwayThreadsWhenDone: false,
        threadSettleRules: { whenPullRequestMerges: true, whenPullRequestClosesUnmerged: true },
      }),
    ).toEqual({
      markedDone: false,
      finishedReport: false,
      merge: false,
      closed: false,
      keepOpen: false,
    });
  });

  it("leaves a finished report from settling a thread once that rule is off, while Mark done and a merge still do", () => {
    expect(
      effectiveThreadSettleRules({
        putAwayThreadsWhenDone: true,
        threadSettleRules: { whenFinishedReport: false },
      }),
    ).toMatchObject({ markedDone: true, finishedReport: false, merge: true });
  });

  it("lets one rule be turned off without changing the others", () => {
    const rules = effectiveThreadSettleRules({
      putAwayThreadsWhenDone: true,
      threadSettleRules: { whenPullRequestMerges: false, keepWithOpenPullRequest: true },
    });
    expect(rules).toMatchObject({ markedDone: true, finishedReport: true, merge: false });
    expect(rules.keepOpen).toBe(true);
  });
});

describe("inactiveSettleDue", () => {
  const quiet = {
    lifecycle: "active",
    completedAt: undefined,
    snooze: undefined,
    pinned: false,
    autoSettle: undefined,
    lastActivityAt: "2026-09-01T10:00:00.000Z",
    unsettledAt: undefined,
    afterDays: 7,
    now,
  } as const;

  it("is due once the thread has been quiet for the whole window, and not before", () => {
    expect(inactiveSettleDue({ ...quiet, now: "2026-09-08T10:00:00.000Z" })).toBe(true);
    expect(inactiveSettleDue({ ...quiet, now: "2026-09-08T09:59:00.000Z" })).toBe(false);
  });

  it("is never due while the rule is off, or for a thread that is settled, snoozed, pinned or set to Never", () => {
    const later = { ...quiet, now: "2026-10-01T00:00:00.000Z" } as const;
    expect(inactiveSettleDue({ ...later, afterDays: null })).toBe(false);
    expect(inactiveSettleDue({ ...later, completedAt: "2026-09-02T00:00:00.000Z" })).toBe(false);
    expect(
      inactiveSettleDue({
        ...later,
        snooze: { until: "2026-10-05T00:00:00.000Z", at: "2026-09-02T00:00:00.000Z" },
      }),
    ).toBe(false);
    expect(inactiveSettleDue({ ...later, pinned: true })).toBe(false);
    expect(inactiveSettleDue({ ...later, autoSettle: "never" })).toBe(false);
    expect(inactiveSettleDue({ ...later, lifecycle: "archived" })).toBe(false);
  });

  it("counts a thread the person brought back from that moment, so Un-settle is not undone at once", () => {
    const later = { ...quiet, now: "2026-10-01T00:00:00.000Z" } as const;
    expect(inactiveSettleDue({ ...later, unsettledAt: "2026-09-30T00:00:00.000Z" })).toBe(false);
    expect(inactiveSettleDue({ ...later, unsettledAt: "2026-09-20T00:00:00.000Z" })).toBe(true);
  });

  it("reads activity only from the turns and messages passed in, so a rename does not reset the clock", () => {
    // Renames, pins, snoozes and pull-request link changes move `updatedAt`
    // on the record; the rule never takes that value, only `lastActivityAt`.
    expect(inactiveSettleDue({ ...quiet, now: "2026-09-08T10:00:00.000Z" })).toBe(true);
    expect(inactiveSettleDue({ ...quiet, lastActivityAt: undefined })).toBe(false);
    expect(inactiveSettleDue({ ...quiet, lastActivityAt: "not a time" })).toBe(false);
  });
});

describe("effectiveInactiveSettleDays", () => {
  const stored = { putAwayThreadsWhenDone: true };

  it("settles nothing for being quiet in a store saved before the rule, and follows a stored choice", () => {
    expect(effectiveInactiveSettleDays(stored)).toBeNull();
    expect(
      effectiveInactiveSettleDays({ ...stored, threadSettleRules: { afterInactiveDays: 14 } }),
    ).toBe(14);
  });

  it("gives a store that has saved nothing the default week", () => {
    expect(DEFAULT_SETTLE_AFTER_INACTIVE_DAYS).toBe(7);
    expect(effectiveInactiveSettleDays(undefined)).toBe(7);
  });

  it("settles nothing while the main switch is off, whatever the rule says", () => {
    expect(
      effectiveInactiveSettleDays({
        putAwayThreadsWhenDone: false,
        threadSettleRules: { afterInactiveDays: 7 },
      }),
    ).toBeNull();
  });
});

describe("the sidebar pin on a thread record", () => {
  const thread: { readonly title: string; readonly pinned?: boolean } = {
    title: "Quarterly plan",
  };

  it("stores a pin as true and keeps everything else on the record", () => {
    expect(withThreadPin(thread, true)).toEqual({ ...thread, pinned: true });
    expect(withThreadPin({ ...thread, pinned: false }, true)).toEqual({ ...thread, pinned: true });
  });

  it("drops the field on unpin, so an unpinned thread and one never pinned are the same record", () => {
    expect(withThreadPin({ ...thread, pinned: true }, false)).toEqual(thread);
    expect("pinned" in withThreadPin({ ...thread, pinned: true }, false)).toBe(false);
    expect("pinned" in withThreadPin(thread, false)).toBe(false);
  });

  it("drops the pin when a thread settles, and leaves a thread without one as it was", () => {
    expect(withoutThreadPin({ ...thread, pinned: true })).toEqual(thread);
    expect("pinned" in withoutThreadPin({ ...thread, pinned: true })).toBe(false);
    expect(withoutThreadPin(thread)).toEqual(thread);
  });
});

describe("threadActivityTime", () => {
  it("is the update time of a thread no pin, rename or snooze has touched", () => {
    expect(threadActivityTime({ updatedAt: now })).toBe(now);
    expect(threadActivityTime({ updatedAt: now, quietUpdate: undefined })).toBe(now);
  });

  it("stays where it was when a pin, a rename or a snooze stamped the update time", () => {
    const pinned = { updatedAt: now, quietUpdate: { at: now, activityAt: earlier } };
    expect(threadActivityTime(pinned)).toBe(earlier);
  });

  it("follows the update time again once a later command has stamped a new one", () => {
    const answered = { updatedAt: later, quietUpdate: { at: now, activityAt: earlier } };
    expect(threadActivityTime(answered)).toBe(later);
  });

  it("keeps the first activity time through two quiet updates in a row", () => {
    const pinned = { updatedAt: now, quietUpdate: { at: now, activityAt: earlier } };
    const renamed = {
      updatedAt: later,
      quietUpdate: { at: later, activityAt: threadActivityTime(pinned) },
    };
    expect(threadActivityTime(renamed)).toBe(earlier);
  });

  it("follows a Code thread's last turn, which its record stands still through", () => {
    // Three turns after the thread was made: the record still says when.
    expect(threadActivityTime({ updatedAt: earlier, lastTurnAt: later })).toBe(later);
    // A pin after the last turn leaves the row at that turn.
    const pinned = {
      updatedAt: later,
      quietUpdate: { at: later, activityAt: earlier },
      lastTurnAt: now,
    };
    expect(threadActivityTime(pinned)).toBe(now);
  });

  it("keeps the record's time when the thread moved after its last turn, or never ran one", () => {
    // A wake, a move or a Settle stamps the record after the turn.
    expect(threadActivityTime({ updatedAt: later, lastTurnAt: now })).toBe(later);
    expect(threadActivityTime({ updatedAt: now, lastTurnAt: undefined })).toBe(now);
  });
});

describe("lastTurnTimes", () => {
  it("lists the threads that ran a turn, and no others", () => {
    const times = lastTurnTimes([
      { threadId: "ran", lastTurnAt: now },
      { threadId: "only-read" },
      { threadId: "older-host", lastTurnAt: undefined },
    ]);
    expect([...times]).toEqual([["ran", now]]);
  });
});

describe("an Undo of a Settle", () => {
  const before = { updatedAt: earlier, quietUpdate: undefined };
  const settled = {
    updatedAt: now,
    completedAt: now,
    settledFrom: threadSettledFrom(before, now),
  };

  it("keeps the activity time from before the Settle, through a pin before it", () => {
    expect(settled.settledFrom).toEqual({ at: now, activityAt: earlier });
    const pinned = { updatedAt: now, quietUpdate: { at: now, activityAt: earlier } };
    expect(threadSettledFrom(pinned, later)).toEqual({ at: later, activityAt: earlier });
  });

  it("puts the row back where it was when nothing happened since the Settle", () => {
    expect(settleUndoActivityTime(settled, { undoesSettle: true })).toBe(earlier);
  });

  it("lets a client mark its Undo only for a thread whose host recorded the Settle for it", () => {
    expect(reopenMayMarkSettleUndo(settled)).toBe(true);
    // A host that predates the mark records nothing, and refuses a field it does not know.
    const unrecorded = { updatedAt: now, completedAt: now, settledFrom: undefined };
    expect(reopenMayMarkSettleUndo(unrecorded)).toBe(false);
  });

  it("counts a deliberate Un-settle and a reopen without the marker as activity", () => {
    expect(settleUndoActivityTime(settled, { undoesSettle: false })).toBeUndefined();
  });

  it("counts the Undo as activity once a message, a turn or another command changed the thread", () => {
    expect(
      settleUndoActivityTime({ ...settled, updatedAt: later }, { undoesSettle: true }),
    ).toBeUndefined();
    expect(
      settleUndoActivityTime(
        { updatedAt: now, settledFrom: settled.settledFrom },
        { undoesSettle: true },
      ),
    ).toBeUndefined();
    expect(
      settleUndoActivityTime({ updatedAt: now, completedAt: now }, { undoesSettle: true }),
    ).toBeUndefined();
  });
});

describe("a Code snooze waiting for checks", () => {
  const sha = "a".repeat(40);
  it("requires an observed completion on the chosen head and request", () => {
    const wait = { requestId: "PR_1", headSha: sha };
    const read = { state: "open", headSha: sha, requestId: "PR_1" } as const;
    expect(codeCheckOutcome(wait, read)).toBeUndefined();
    expect(codeCheckOutcome(wait, { ...read, checks: "pending" })).toBeUndefined();
    expect(
      codeCheckOutcome(wait, { ...read, checks: "passed", requestId: undefined }),
    ).toBeUndefined();
    expect(codeCheckOutcome(wait, { ...read, checks: "passed", headSha: "" })).toBeUndefined();
    expect(codeCheckOutcome(wait, { ...read, checks: "passed" })).toBe("passed");
    expect(codeCheckOutcome(wait, { ...read, checks: "failed" })).toBe("failed");
    expect(codeCheckOutcome(wait, { ...read, checks: "passed", headSha: "b".repeat(40) })).toBe(
      "head-changed",
    );
    expect(codeCheckOutcome(wait, { ...read, checks: "passed", requestId: "PR_2" })).toBe(
      "link-lost",
    );
    for (const state of ["merged", "closed"] as const) {
      expect(codeCheckOutcome(wait, { ...read, state, checks: "passed" })).toBe("closed");
    }
  });
});
