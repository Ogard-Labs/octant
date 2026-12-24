import { describe, expect, it } from "vitest";
import { decodeCodeRunOutcome, type CodeRunOutcome } from "@octant/contracts/code-operations";
import {
  compareParallelRuns,
  decideRunMerge,
  runMergeRefusalText,
  type RunMergeFacts,
} from "./parallelRunPolicy";

const outcome = decodeCodeRunOutcome({
  branch: "octant/attempt-a",
  baseRef: "origin/main",
  head: "a".repeat(40),
  base: "b".repeat(40),
  ahead: 3,
  behind: 0,
  changedPaths: ["src/app.ts", "src/theme.css"],
  diff: {
    contentId: "11111111-1111-4111-8111-111111111111",
    digest: "c".repeat(64),
    byteLength: 20,
  },
  uncommittedPaths: [],
  mergeability: "clean",
});

const facts: RunMergeFacts = {
  outcome,
  base: { status: "observed", branch: "main", clean: true },
  baseBranch: "main",
  confirmedHead: "a".repeat(40),
};

describe("bringing a run home", () => {
  it("allows a clean run into a clean base on the right branch", () => {
    expect(decideRunMerge(facts)).toEqual({ decision: "allow" });
  });

  it("refuses a checkout with uncommitted work rather than merging over it", () => {
    expect(
      decideRunMerge({ ...facts, base: { status: "observed", branch: "main", clean: false } }),
    ).toEqual({ decision: "refuse", reason: "base-dirty" });
  });

  it("refuses a checkout sitting on another branch", () => {
    expect(
      decideRunMerge({
        ...facts,
        base: { status: "observed", branch: "release", clean: true },
      }),
    ).toEqual({ decision: "refuse", reason: "base-not-on-branch" });
  });

  it("refuses a run that moved since it was reviewed", () => {
    expect(decideRunMerge({ ...facts, confirmedHead: "d".repeat(40) })).toEqual({
      decision: "refuse",
      reason: "head-moved",
    });
  });

  it("refuses a run whose own work is not committed, rather than leaving it behind", () => {
    expect(
      decideRunMerge({
        ...facts,
        outcome: {
          ...outcome,
          uncommittedPaths: ["src/app.ts"],
        } as unknown as CodeRunOutcome,
      }),
    ).toEqual({ decision: "refuse", reason: "run-uncommitted" });
  });

  it("refuses a run with nothing in it", () => {
    expect(
      decideRunMerge({ ...facts, outcome: { ...outcome, ahead: 0 } as CodeRunOutcome }),
    ).toEqual({ decision: "refuse", reason: "nothing-to-merge" });
  });

  it("refuses a conflicting run and an unknowable one alike", () => {
    expect(
      decideRunMerge({
        ...facts,
        outcome: { ...outcome, mergeability: "conflicts" } as CodeRunOutcome,
      }),
    ).toEqual({ decision: "refuse", reason: "conflicts" });
    expect(
      decideRunMerge({
        ...facts,
        outcome: { ...outcome, mergeability: "unknown" } as CodeRunOutcome,
      }),
    ).toEqual({ decision: "refuse", reason: "mergeability-unknown" });
  });

  it("says why in words the user can act on", () => {
    expect(runMergeRefusalText("base-dirty")).toContain("Commit or stash");
    expect(runMergeRefusalText("run-uncommitted")).toContain("leave them behind");
  });
});

describe("comparing the attempts on one task", () => {
  const attempts = [
    { threadId: "thread-a", label: "Attempt A", outcome },
    {
      threadId: "thread-b",
      label: "Attempt B",
      outcome: {
        ...outcome,
        branch: "octant/attempt-b",
        ahead: 1,
        changedPaths: ["src/app.ts", "src/router.ts"],
      } as unknown as CodeRunOutcome,
    },
    { threadId: "thread-c", label: "Attempt C" },
  ];

  it("names the paths more than one attempt touched", () => {
    expect(compareParallelRuns(attempts).contestedPaths).toEqual(["src/app.ts"]);
  });

  it("reports what each attempt did without ranking them", () => {
    const comparison = compareParallelRuns(attempts);
    expect(comparison.entries.map((entry) => entry.state)).toEqual([
      "ready",
      "ready",
      "no-outcome",
    ]);
    expect(comparison.entries[0]?.commits).toBe(3);
    expect(comparison.entries[0]?.overlappingPaths).toEqual(["src/app.ts"]);
    expect(comparison.entries[2]?.changedPaths).toBe(0);
  });

  it.each([
    [3, "clean", true, "uncommitted", "run-uncommitted"],
    [0, "nothing-to-merge", true, "uncommitted", "run-uncommitted"],
    [3, "conflicts", true, "uncommitted", "run-uncommitted"],
    [3, "unknown", true, "uncommitted", "run-uncommitted"],
    [0, "clean", false, "empty", "nothing-to-merge"],
    [0, "conflicts", false, "empty", "nothing-to-merge"],
    [3, "nothing-to-merge", false, "empty", "nothing-to-merge"],
    [3, "conflicts", false, "conflicts", "conflicts"],
    [3, "unknown", false, "unknown", "mergeability-unknown"],
  ] as const)(
    "matches the host for %i commits, %s, dirty %s",
    (ahead, mergeability, dirty, state, reason) => {
      const run = decodeCodeRunOutcome({
        ...outcome,
        ahead,
        mergeability,
        changedPaths: ahead === 0 ? [] : outcome.changedPaths,
        uncommittedPaths: dirty ? ["draft.ts"] : [],
      });
      const comparison = compareParallelRuns([{ threadId: "a", label: "A", outcome: run }]);
      expect(comparison.entries[0]?.state).toBe(state);
      expect(decideRunMerge({ ...facts, outcome: run })).toEqual({ decision: "refuse", reason });
    },
  );

  it("counts each file once per attempt and includes working changes in overlaps", () => {
    const comparison = compareParallelRuns([
      {
        threadId: "a",
        label: "A",
        outcome: decodeCodeRunOutcome({
          ...outcome,
          changedPaths: ["shared.ts", "both.ts", "both.ts"],
          uncommittedPaths: ["draft.ts", "both.ts", "draft.ts"],
        }),
      },
      {
        threadId: "b",
        label: "B",
        outcome: decodeCodeRunOutcome({
          ...outcome,
          ahead: 0,
          mergeability: "nothing-to-merge",
          changedPaths: [],
          uncommittedPaths: ["shared.ts", "draft.ts"],
        }),
      },
    ]);
    expect(comparison.contestedPaths).toEqual(["draft.ts", "shared.ts"]);
    expect(comparison.entries[0]).toMatchObject({
      commits: 3,
      changedPaths: 3,
      files: [
        { path: "both.ts", kind: "both" },
        { path: "draft.ts", kind: "uncommitted" },
        { path: "shared.ts", kind: "committed" },
      ],
      overlappingPaths: ["draft.ts", "shared.ts"],
    });
    expect(comparison.entries[1]).toMatchObject({
      commits: 0,
      changedPaths: 2,
      overlappingPaths: ["draft.ts", "shared.ts"],
    });
  });

  it("finds nothing contested when the attempts touched different files", () => {
    expect(
      compareParallelRuns([
        { threadId: "a", label: "A", outcome },
        {
          threadId: "b",
          label: "B",
          outcome: { ...outcome, changedPaths: ["docs/readme.md"] } as unknown as CodeRunOutcome,
        },
      ]).contestedPaths,
    ).toEqual([]);
  });
});
