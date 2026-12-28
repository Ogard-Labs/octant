import type { AutomationFileSourceSummary } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { routineFileSourceAwaitsReview } from "./routineFileSourcePresentation";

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
});
