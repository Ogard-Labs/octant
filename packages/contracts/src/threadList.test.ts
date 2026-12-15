import { describe, expect, it } from "vitest";
import { decodeHostAnswer } from "./hostAnswer";
import { ThreadListPage, decodeThreadListPage } from "./threadList";

const row = {
  mode: "code",
  threadId: "44444444-4444-4444-8444-444444444444",
  title: "Fix the parser",
  lifecycle: "active",
  updatedAt: "2026-12-13T10:00:00.000Z",
  version: 3,
} as const;

describe("thread list contract", () => {
  it("decodes a current page that says what it holds back", () => {
    const page = decodeThreadListPage({
      version: 1,
      shelf: "current",
      rows: [{ ...row, executing: true, latestTurnFailed: true }],
      olderSettled: { count: 12, before: "MjAyNg" },
    });
    expect(page.rows[0]?.executing).toBe(true);
    expect(page.olderSettled?.count).toBe(12);
  });

  it("refuses a cursor that is not base64url text", () => {
    expect(() =>
      decodeThreadListPage({
        version: 1,
        shelf: "settled",
        rows: [],
        next: { before: "not a cursor!" },
      }),
    ).toThrow();
  });

  it("refuses a completed count above the number of tasks", () => {
    expect(() =>
      decodeThreadListPage({
        version: 1,
        shelf: "current",
        rows: [{ ...row, turnProgress: { completed: 3, total: 2 } }],
      }),
    ).toThrow();
  });

  it("lets a phone ignore fields a newer host adds", () => {
    const answer = decodeHostAnswer(ThreadListPage)({
      version: 1,
      shelf: "archived",
      rows: [{ ...row, lifecycle: "archived", addedLater: 1 }],
      alsoLater: true,
    });
    expect(answer.rows).toHaveLength(1);
  });
});
