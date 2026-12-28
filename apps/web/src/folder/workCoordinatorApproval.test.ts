import { describe, expect, it } from "vitest";
import { allowedApprovalLevels, chosenApprovalLevel } from "./workCoordinatorApproval";
import type { WorkCoordinatorProposalEntry } from "./workCoordinatorProposalAttempt";

const proposedAt = (access: string) =>
  ({ proposal: { workerOptions: { access } } }) as unknown as WorkCoordinatorProposalEntry;

describe("the level a proposed worker is approved at", () => {
  it("offers nothing above what was proposed or above the Project's highest", () => {
    const offered = (...input: Parameters<typeof allowedApprovalLevels>) =>
      allowedApprovalLevels(...input).map(({ id }) => id);
    expect(offered("auto")).toEqual(["ask-first", "auto-accept-edits", "auto"]);
    expect(offered("full-access", "no-full-access")).toEqual([
      "ask-first",
      "auto-accept-edits",
      "auto",
    ]);
    expect(offered("full-access", "ask-first")).toEqual(["ask-first"]);
  });

  it("starts at the pick, else the proposed level, else Ask first where the Project allows neither", () => {
    const full = proposedAt("full-access");
    expect(chosenApprovalLevel(full, undefined, undefined)).toBe("full-access");
    expect(chosenApprovalLevel(full, "auto", undefined)).toBe("auto");
    expect(chosenApprovalLevel(full, undefined, "no-full-access")).toBe("ask-first");
    expect(chosenApprovalLevel(full, "auto", "no-full-access")).toBe("auto");
    expect(chosenApprovalLevel(full, "auto", "ask-first")).toBe("ask-first");
    // A pick above what was proposed is not taken.
    expect(chosenApprovalLevel(proposedAt("ask-first"), "auto", undefined)).toBe("ask-first");
  });
});
