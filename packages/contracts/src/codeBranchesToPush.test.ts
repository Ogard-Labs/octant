import { describe, expect, it } from "vitest";
import {
  decodeCodeBranchesToPushView,
  decodeCodeBranchToPush,
  MAX_CODE_BRANCHES_TO_PUSH,
} from "./codeBranchesToPush";

const checkoutId = "10000000-0000-4000-8000-000000000010";
const projectId = "10000000-0000-4000-8000-000000000020";
const threadId = "10000000-0000-4000-8000-000000000030";
const observedAt = "2026-12-06T10:00:00.000Z";

const baseRow = {
  checkoutId,
  projectId,
  projectName: "Octant",
  branch: "feature/home-widgets",
  upstream: "origin/feature/home-widgets",
  commitsAhead: 2,
  observedAt,
} as const;

describe("Code branches-to-push contracts", () => {
  it("decodes both thread-owned and Project-owned branches ahead of upstream", () => {
    const view = decodeCodeBranchesToPushView({
      branches: [
        baseRow,
        {
          ...baseRow,
          checkoutId: "10000000-0000-4000-8000-000000000011",
          threadId,
          threadTitle: "Add Home widgets",
          commitsAhead: 4,
        },
      ],
      observedAt,
    });
    expect(view.branches).toHaveLength(2);
    expect(view.branches[0]?.threadId).toBeUndefined();
    expect(view.branches[1]?.threadId).toBe(threadId);
    expect(view.branches[1]?.threadTitle).toBe("Add Home widgets");
  });

  it("refuses zero or negative commit counts, invalid ref names, and unknown fields", () => {
    for (const invalid of [
      { ...baseRow, commitsAhead: 0 },
      { ...baseRow, commitsAhead: -1 },
      { ...baseRow, branch: "" },
      { ...baseRow, branch: "bad branch" },
      { ...baseRow, branch: "a..b" },
      { ...baseRow, upstream: "" },
      { ...baseRow, upstream: "origin/bad ref" },
      { ...baseRow, path: "/Users/ada/repo" },
    ]) {
      expect(() => decodeCodeBranchToPush(invalid)).toThrow();
    }
    expect(() =>
      decodeCodeBranchesToPushView({
        branches: Array.from({ length: MAX_CODE_BRANCHES_TO_PUSH + 1 }, () => baseRow),
        observedAt,
      }),
    ).toThrow();
  });
});
