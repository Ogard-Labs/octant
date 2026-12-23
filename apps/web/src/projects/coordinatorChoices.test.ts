import { describe, expect, it } from "vitest";
import { COORDINATOR_WORKER_LEVELS } from "./coordinatorChoices";

describe("coordinator worker levels", () => {
  it("names each fixed level as the Access menu does, and the summary says what it does", () => {
    expect(
      COORDINATOR_WORKER_LEVELS.filter((choice) => choice.level !== undefined).map((choice) => [
        choice.id,
        choice.menuLabel,
        choice.label,
        choice.summary,
      ]),
    ).toEqual([
      [
        "approval-gated",
        "Ask first",
        "Workers always start at Ask first",
        "Workers always ask first",
      ],
      [
        "auto-accept-edits",
        "Accept edits",
        "Workers always start at Accept edits",
        "Workers accept edits on their own",
      ],
      [
        "full-access",
        "Full access",
        "Workers always start at Full access",
        "Workers always at Full access",
      ],
    ]);
  });
});
