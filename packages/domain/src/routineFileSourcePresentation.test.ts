import type { AutomationFileSourceSummary } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  routineFileSourceAwaitsReview,
  routineFileSourceLabel,
} from "./routineFileSourcePresentation";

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
      const source = {
        observationRevision: 1,
        remainingStarts: 0,
        coverageGap: false,
        heldFiles: [],
      };
      expect(routineFileSourceLabel({ ...source, phase })).toBe(words);
    },
  );
});
