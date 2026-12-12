import { describe, expect, it } from "vitest";
import { decodePlaybookLimits } from "./playbook";

describe("playbook limits", () => {
  it("keeps a raised limit with no ceiling, and refuses one below one", () => {
    expect(
      decodePlaybookLimits({
        stepsPerPlaybook: 500,
        playbooksPerProject: 10_000,
        resultBytes: 1_000_000,
      }).stepsPerPlaybook,
    ).toBe(500);
    expect(() =>
      decodePlaybookLimits({ stepsPerPlaybook: 0, playbooksPerProject: 1, resultBytes: 1 }),
    ).toThrow();
  });
});
