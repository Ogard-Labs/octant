import type { UtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { threadRowState, threadRowTime, threadStatusCount } from "./threadRowState";

const now = Date.parse("2026-07-19T11:00:00.000Z");
const row = { activity: "idle" as const, unread: false, woke: false, now };

describe("a sidebar row stopped on a usage limit", () => {
  it("reads Limited 2h while a known reset is two hours away", () => {
    const { state, label } = threadRowState({
      ...row,
      limited: { resetsAt: "2026-07-19T13:00:00.000Z" as never },
    });
    expect(state).toMatchObject({ status: "limited", text: "Limited 2h" });
    expect(state).toMatchObject({ tone: "held", glyph: "alert" });
    expect(label).toBe("Limited, resets in 2 hours");
  });

  it("reads Limited with no reset", () => {
    expect(threadRowState({ ...row, limited: {} }).state?.text).toBe("Limited");
  });

  it("says nothing of the limit once the reset has passed", () => {
    expect(
      threadRowState({ ...row, limited: { resetsAt: "2026-07-19T10:59:00.000Z" as never } }),
    ).toEqual({});
  });

  it("keeps an unread stop out of Finished across the exact reset and until a new result", () => {
    const unread = { ...row, unread: true };
    const stopped = {
      ...unread,
      limited: { resetsAt: "2026-07-19T11:00:00.000Z" as UtcTimestamp },
    };
    expect(threadRowState({ ...stopped, now: now - 60_000 }).label).toBe(
      "Limited, resets in 1 minute, Unread",
    );
    expect(threadRowState(stopped)).toEqual({ label: "Unread" });
    expect(threadRowState({ ...stopped, now: now + 60_000 })).toEqual({ label: "Unread" });
    expect(threadRowState(unread).label).toBe("Finished");
  });

  it("says Needs you for a waiting thread with one mark, and the kind in its tooltip", () => {
    const input = threadRowState({ ...row, activity: "attention", awaitingKind: "user-input" });
    expect(input.state).toMatchObject({
      status: "attention",
      text: "Needs you: input",
      word: "Needs you",
      tone: "held",
      glyph: "needs-you",
    });
    expect(
      threadRowState({ ...row, activity: "attention", awaitingKind: "approval" }).state,
    ).toMatchObject({
      text: "Needs you: permission",
      word: "Needs you",
      tone: "held",
      glyph: "needs-you",
    });
  });

  it("names the permission when the host gave no kind and the thread also has a limit", () => {
    expect(threadRowState({ ...row, activity: "attention", limited: {} }).state?.text).toBe(
      "Needs you: permission",
    );
  });

  it("says Finished, with a check mark, for a finished turn nobody has looked at", () => {
    const reading = threadRowState({ ...row, activity: "unread", unread: true });
    expect(reading.state).toMatchObject({
      status: "unread",
      text: "Finished",
      word: "Finished",
      tone: "positive",
      glyph: "check-circle",
    });
    expect(reading.state?.age).toBeUndefined();
    expect(reading.label).toBe("Finished");
  });
});

describe("a sidebar row's short age beside its status mark", () => {
  it("reads a waiting-on-you row's age from when the thread last moved", () => {
    const { state } = threadRowState({
      ...row,
      activity: "attention",
      updatedAt: "2026-07-19T10:55:00.000Z",
    });
    expect(state).toMatchObject({ status: "attention", text: "Needs you: permission", age: "5m" });
    expect(state?.glyph).toBe("needs-you");
  });

  it("keeps the wake label while a snoozed thread is still running", () => {
    const reading = threadRowState({
      ...row,
      shelf: "snoozed",
      activity: "working",
      startedAt: "2026-07-19T10:46:00.000Z",
    });
    const wake = { label: "Indefinitely", wakes: true } as const;
    expect(threadRowTime(reading.state, wake, true)).toEqual(wake);
    expect(threadRowTime(reading.state, wake, false)).toEqual(wake);
  });

  it("gives a running row the time its turn has run, and none in its first minute", () => {
    expect(
      threadRowState({ ...row, activity: "working", startedAt: "2026-07-19T10:46:00.000Z" }).state,
    ).toMatchObject({ status: "working", text: "Working 14m", age: "14m" });
    expect(
      threadRowState({ ...row, activity: "working", startedAt: "2026-07-19T10:59:40.000Z" }).state
        ?.age,
    ).toBeUndefined();
  });

  it("says the minutes past the hour of a long turn, in words for a screen reader", () => {
    const running = (startedAt: string) => {
      const { state, label } = threadRowState({ ...row, activity: "working", startedAt });
      return [state?.age, label];
    };
    expect(running("2026-07-19T09:33:00.000Z")).toEqual(["1h 27m", "Working, 1 hour 27 minutes"]);
    expect(running("2026-07-19T09:00:00.000Z")).toEqual(["2h", "Working, 2 hours"]);
    expect(running("2026-07-17T09:33:00.000Z")).toEqual(["2d", "Working, 2 days"]);
  });

  it("counts a limited row down to its reset and keeps the alert mark", () => {
    const { state } = threadRowState({
      ...row,
      limited: { resetsAt: "2026-07-19T13:00:00.000Z" as never },
    });
    expect(state).toMatchObject({ text: "Limited 2h", age: "2h" });
    expect(state?.glyph).toBe("alert");
  });
});

describe("a sidebar row's accessible name", () => {
  it("says the status mark's age in words beside the status", () => {
    expect(
      threadRowState({ ...row, activity: "working", startedAt: "2026-07-19T10:55:00.000Z" }).label,
    ).toBe("Working, 5 minutes");
    expect(
      threadRowState({ ...row, activity: "attention", updatedAt: "2026-07-19T09:00:00.000Z" })
        .label,
    ).toBe("Needs you: permission, 2 hours");
    expect(
      threadRowState({ ...row, activity: "working", startedAt: "2026-07-18T11:00:00.000Z" }).label,
    ).toBe("Working, 1 day");
  });

  it.each(["working", "attention"] as const)(
    "names unread activity during %s without claiming completion",
    (activity) => {
      const reading = threadRowState({ ...row, activity, unread: true });
      expect(reading.label).toContain("Unread");
      expect(reading.label).not.toContain("Finished");
    },
  );

  it("keeps the other statuses after the strongest one's age", () => {
    expect(
      threadRowState({
        ...row,
        activity: "attention",
        unread: true,
        updatedAt: "2026-07-19T10:59:00.000Z",
        limited: {},
      }).label,
    ).toBe("Needs you: permission, 1 minute, Limited, Unread");
  });
});

describe("a sidebar row whose latest turn failed", () => {
  it("reads Failed with its mark, and names it the same way", () => {
    const { state, label } = threadRowState({ ...row, failed: true });
    expect(state).toMatchObject({ status: "failed", text: "Failed", word: "Failed" });
    expect(state).toMatchObject({ tone: "negative", glyph: "x-circle" });
    expect(label).toBe("Failed");
  });

  it("reads Working while a later turn runs, and Limited while a limit holds it", () => {
    expect(threadRowState({ ...row, failed: true, activity: "working" }).state?.status).toBe(
      "working",
    );
    expect(threadRowState({ ...row, failed: true, limited: {} }).state?.status).toBe("limited");
  });

  it("keeps the row's plain age beside Failed, as Finished does, so the row still says when it moved", () => {
    const { state } = threadRowState({ ...row, failed: true });
    expect(threadRowTime(state, { label: "3h" }, true)).toEqual({ label: "3h" });
  });

  it("says nothing of the failure on a thread that rests", () => {
    expect(threadRowState({ ...row, failed: true, shelf: "completed" })).toEqual({});
  });
});

describe("a count of threads that wait for the person", () => {
  it("says they need you, in the one name the rows use", () => {
    expect(threadStatusCount("attention", 1)).toBe("1 needs you");
    expect(threadStatusCount("attention", 2)).toBe("2 need you");
    expect(threadStatusCount("working", 3)).toBe("3 working");
  });
});
