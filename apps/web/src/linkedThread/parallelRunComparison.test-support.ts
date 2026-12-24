import { decodeCodeRunOutcome } from "@octant/contracts/code-operations";
import { compareParallelRuns } from "@octant/domain";

export const reviewedRun = decodeCodeRunOutcome({
  branch: "feature/notes",
  baseRef: "origin/main",
  head: "a".repeat(40),
  base: "b".repeat(40),
  ahead: 3,
  behind: 0,
  changedPaths: ["src/app.ts", "src/notes.ts"],
  diff: {
    contentId: "11111111-1111-4111-8111-111111111111",
    digest: "c".repeat(64),
    byteLength: 20,
  },
  uncommittedPaths: [],
  mergeability: "clean",
});

export const editedAgain = "src/releases/PreviousReleaseAndDownloadHistoryPanel.tsx";
export const reviewedAttempts = compareParallelRuns([
  { threadId: "thread-a", label: "Attempt A", outcome: reviewedRun },
  {
    threadId: "thread-b",
    label: "Attempt B",
    outcome: decodeCodeRunOutcome({
      ...reviewedRun,
      branch: "feature/history",
      ahead: 1,
      changedPaths: [editedAgain, "src/history.ts"],
      uncommittedPaths: ["src/app.ts", editedAgain],
    }),
  },
  {
    threadId: "thread-c",
    label: "Attempt C",
    outcome: decodeCodeRunOutcome({
      ...reviewedRun,
      branch: "feature/downloads",
      changedPaths: ["src/downloads.ts"],
      mergeability: "unknown",
    }),
  },
]);
