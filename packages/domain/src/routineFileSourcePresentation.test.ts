import type { AutomationFileSourceSummary } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  routineFileSourceAfterClear,
  routineFileSourceAwaitsReview,
  routineFileSourceLabel,
  routineFileSourceReason,
  routineFileSourceUnreadable,
} from "./routineFileSourcePresentation";

function source(change: Partial<AutomationFileSourceSummary>): AutomationFileSourceSummary {
  return {
    phase: "watching",
    observationRevision: 1,
    remainingStarts: 7,
    coverageGap: false,
    heldFiles: [],
    ...change,
  };
}

describe("a file automation's input in words", () => {
  it.each<
    [AutomationFileSourceSummary["phase"], AutomationFileSourceSummary["reason"] | "none", boolean]
  >([
    ["held", "input-changed-while-running", true],
    ["needs-rearm", "automatic-start-limit", true],
    ["needs-rearm", "known-activity", false],
    ["needs-rearm", "definition-changed", false],
    ["watching", "none", false],
    ["paused", "automatic-start-limit", false],
  ])("%s for %s waits for the person's review: %s", (phase, reason, awaits) => {
    const source = { phase, ...(reason === "none" ? {} : { reason }) };
    expect(routineFileSourceAwaitsReview(source)).toBe(awaits);
  });

  it.each<[AutomationFileSourceSummary["phase"], string]>([
    ["arming", "Noting what is there"],
    ["held", "Input held for review"],
    ["needs-rearm", "Stopped until you turn it on again"],
  ])(
    "says where a folder that is %s stands, in the words of the buttons beside it",
    (phase, words) => {
      expect(routineFileSourceLabel(source({ phase }))).toBe(words);
    },
  );

  it.each<[AutomationFileSourceSummary["phase"], AutomationFileSourceSummary["reason"]]>([
    ["unavailable", "source-unavailable"],
    ["unavailable", "source-limit"],
    ["unavailable", "definition-changed"],
    ["arming", "source-unavailable"],
    ["arming", "source-limit"],
  ])("says that it cannot read a folder that is %s because of %s", (phase, reason) => {
    const unread = source({ phase, ...(reason === undefined ? {} : { reason }) });
    expect(routineFileSourceLabel(unread)).toBe("Input unavailable");
    expect(routineFileSourceUnreadable(unread)).toBe(true);
    expect(routineFileSourceLabel({ ...unread, phase: "paused" })).toBe("Paused");
  });

  it.each<[AutomationFileSourceSummary["reason"], string]>([
    ["input-changed-while-running", "held files"],
    ["automatic-start-limit", "a used-up count of runs"],
    ["definition-changed", "an edit"],
  ])("says only that it is paused while it is, whatever waits (%s: %s)", (reason) => {
    const paused = source({ phase: "paused", ...(reason === undefined ? {} : { reason }) });
    expect(routineFileSourceLabel(paused)).toBe("Paused");
    expect(routineFileSourceAwaitsReview(paused)).toBe(false);
  });

  it("does not ask for quiet Project work while paused, since nobody looks at the folder", () => {
    for (const reason of ["known-activity", "activity-unknown"] as const) {
      expect(routineFileSourceReason(source({ phase: "paused", reason }))).toBeUndefined();
      expect(routineFileSourceReason(source({ phase: "needs-rearm", reason }))).toBe(reason);
    }
    expect(routineFileSourceReason(source({ phase: "paused", reason: "source-limit" }))).toBe(
      "source-limit",
    );
    expect(routineFileSourceReason(undefined)).toBeUndefined();
  });

  it.each<
    [string, Partial<AutomationFileSourceSummary>, ReturnType<typeof routineFileSourceAfterClear>]
  >([
    ["watching with runs left", {}, "watches"],
    [
      "a history that is full with runs left",
      { phase: "needs-rearm", reason: "activity-history-limit" },
      "watches",
    ],
    [
      "a history that is full with an edit behind it",
      {
        phase: "needs-rearm",
        reason: "activity-history-limit",
        heldDigest: "b".repeat(64) as never,
      },
      "needs-review",
    ],
    [
      "a run that has not moved a file",
      { phase: "needs-rearm", reason: "known-activity" },
      "watches",
    ],
    ["held files", { phase: "held", reason: "input-changed-while-running" }, "needs-review"],
    [
      "a file that changed during a run",
      { phase: "needs-rearm", reason: "known-activity", heldDigest: "b".repeat(64) as never },
      "needs-review",
    ],
    [
      "no runs left",
      { phase: "needs-rearm", reason: "automatic-start-limit", remainingStarts: 0 },
      "needs-review",
    ],
    [
      "a full history and no runs left",
      { phase: "needs-rearm", reason: "activity-history-limit", remainingStarts: 0 },
      "needs-review",
    ],
    ["an edit", { phase: "needs-rearm", reason: "definition-changed" }, "needs-review"],
    ["a folder that changed", { phase: "needs-rearm", reason: "source-changed" }, "needs-review"],
    [
      "an access that changed",
      { phase: "needs-rearm", reason: "authority-changed" },
      "needs-review",
    ],
    ["a pause with held files", { phase: "paused", heldDigest: "b".repeat(64) as never }, "paused"],
    ["a pause with no runs left", { phase: "paused", remainingStarts: 0 }, "paused"],
  ])("knows what follows a cleared activity history after %s", (_state, change, follows) => {
    expect(routineFileSourceAfterClear(source(change))).toBe(follows);
  });
});
