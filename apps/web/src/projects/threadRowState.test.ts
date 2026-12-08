import { describe, expect, it } from "vitest";
import { threadRowState } from "./threadRowState";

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

  it("says Input with its own mark when the thread waits on an answer, and Permission with a shield for an approval", () => {
    const input = threadRowState({ ...row, activity: "attention", awaitingKind: "user-input" });
    expect(input.state).toMatchObject({
      status: "attention",
      text: "Input",
      word: "Input",
      tone: "held",
      glyph: "question",
    });
    expect(
      threadRowState({ ...row, activity: "attention", awaitingKind: "approval" }).state,
    ).toMatchObject({ text: "Permission", word: "Permission", tone: "held", glyph: "shield" });
  });

  it("says Permission first when the thread also waits on the person, and when the host named no kind", () => {
    expect(threadRowState({ ...row, activity: "attention", limited: {} }).state?.word).toBe(
      "Permission",
    );
  });

  it("says Ready, with a check mark, for a finished turn nobody has looked at", () => {
    const reading = threadRowState({ ...row, activity: "unread", unread: true });
    expect(reading.state).toMatchObject({
      status: "unread",
      text: "Ready",
      word: "Ready",
      tone: "positive",
      glyph: "check-circle",
    });
    expect(reading.state?.age).toBeUndefined();
    expect(reading.label).toBe("Ready for review");
  });
});

describe("a sidebar row's short age beside its status mark", () => {
  it("reads a waiting-on-you row's age from when the thread last moved", () => {
    const { state } = threadRowState({
      ...row,
      activity: "attention",
      updatedAt: "2026-07-19T10:55:00.000Z",
    });
    expect(state).toMatchObject({ status: "attention", text: "Permission", age: "5m" });
    expect(state?.glyph).toBe("shield");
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
    ).toBe("Needs attention, Permission, 2 hours");
    expect(
      threadRowState({ ...row, activity: "working", startedAt: "2026-07-18T11:00:00.000Z" }).label,
    ).toBe("Working, 1 day");
  });

  it("keeps the other statuses after the strongest one's age", () => {
    expect(
      threadRowState({
        ...row,
        activity: "attention",
        unread: true,
        updatedAt: "2026-07-19T10:59:00.000Z",
        limited: {},
      }).label,
    ).toBe("Needs attention, Permission, 1 minute, Limited, Ready for review");
  });
});
