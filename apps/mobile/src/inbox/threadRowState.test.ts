import type { MobileInboxRow } from "@octant/client-runtime";
import { contrastRatio } from "@octant/theme";
import { describe, expect, it } from "vitest";
import { darkColors, lightColors } from "../../design-system/tokens";
import { rowNamesProvider, rowStepsBack, threadRowInk } from "./threadRowPresentation";
import {
  compactAge,
  projectMonogram,
  pullRequestChip,
  threadRowState,
  threadPullRequestStatus,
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
    ).toMatchObject({ kind: "waiting", word: "Approval" });
    expect(threadRowState(row({ live: "needs-input" }), now)).toMatchObject({
      kind: "waiting",
      word: "Needs you",
    });
  });

  it("says Input when the thread waits on a question, its own or a subagent's", () => {
    for (const label of ["Question", "Subagent question"]) {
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
    ).toMatchObject({ kind: "waiting", word: "Decision" });
  });

  it("names a failure, a requested change and a review in words", () => {
    expect(threadRowState(row({ status: "failed" }), now)).toMatchObject({ word: "Failed" });
    expect(threadRowState(row({ reviewState: "changes-requested" }), now)).toMatchObject({
      word: "Changes requested",
    });
    expect(threadRowState(row({ reviewState: "pending" }), now)).toMatchObject({
      kind: "review",
      word: "In review",
    });
  });

  it("says a turn finished until it is opened, unless the thread still waits or runs", () => {
    expect(threadRowState(row({ unread: true, reviewState: "pending" }), now)).toMatchObject({
      kind: "finished",
      word: "Finished",
    });
    expect(threadRowState(row({ unread: true, live: "working" }), now).kind).toBe("working");
    expect(threadRowState(row({ unread: true, live: "needs-input" }), now).kind).toBe("waiting");
    expect(threadRowState(row({ unread: true, status: "failed" }), now).word).toBe("Failed");
  });

  it("says Working while a turn runs, and is spoken with how long it has run", () => {
    expect(threadRowState(row({ live: "working" }), now)).toEqual({
      kind: "working",
      word: "Working",
      spoken: "Working, 11m",
      age: "11m",
    });
  });

  it("shows a quiet thread's age", () => {
    expect(threadRowState(row(), now)).toMatchObject({ kind: "idle", word: "11m" });
  });

  it("keeps a thread's age beside the state it names", () => {
    expect(threadRowState(row({ live: "needs-input" }), now)).toMatchObject({
      word: "Needs you",
      age: "11m",
    });
    expect(threadRowState(row({ status: "failed" }), now).age).toBe("11m");
  });

  it("shows how long ago a settled thread settled, whatever its last turn left", () => {
    expect(
      threadRowState(row({ status: "failed", completedAt: "2026-11-23T12:00:00.000Z" }), now),
    ).toEqual({ kind: "settled", word: "2d", spoken: "Settled 2d ago", age: "2d" });
  });
});

describe("how a row stands out", () => {
  it("keeps a working row at full contrast, and lets only a settled one step back", () => {
    expect(rowStepsBack("working")).toBe(false);
    expect(rowStepsBack("settled")).toBe(true);
    for (const colors of [lightColors, darkColors])
      for (const ground of [colors.canvas, colors.surfaceElevatedSolid])
        expect(contrastRatio(threadRowInk("working", colors), ground)).toBeGreaterThanOrEqual(4.5);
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
  it("shortens an age", () => {
    expect(compactAge("2026-11-25T11:59:21.000Z", now)).toBe("39s");
    expect(compactAge("2026-11-25T11:16:00.000Z", now)).toBe("44m");
    expect(compactAge("2026-11-25T09:00:00.000Z", now)).toBe("3h");
    expect(compactAge("2026-11-11T12:00:00.000Z", now)).toBe("14d");
    expect(compactAge("not a time", now)).toBe("");
    // A computer whose clock runs ahead never shows a negative age.
    expect(compactAge("2026-11-25T12:00:30.000Z", now)).toBe("0s");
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
});

describe("a thread's pull request on its bar", () => {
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
  });
});
