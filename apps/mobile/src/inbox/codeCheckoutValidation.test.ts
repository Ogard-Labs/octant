import { describe, expect, it } from "vitest";
import { validateCodeCheckoutFields } from "./codeCheckoutValidation";

const valid = {
  branchIntent: "feature/mobile-code",
  remoteName: "origin",
  proposedBaseRepository: "owner/repository",
  proposedBaseBranch: "main",
};

describe("Code checkout validation", () => {
  it("names the missing or malformed field before starting", () => {
    expect(validateCodeCheckoutFields({ ...valid, proposedBaseBranch: "  " })).toBe(
      "Base branch is required.",
    );
    expect(validateCodeCheckoutFields({ ...valid, remoteName: " origin " })).toBe(
      "Remove spaces around the remote name.",
    );
  });

  it("reports an actionable branch length error before contract decoding", () => {
    expect(validateCodeCheckoutFields({ ...valid, branchIntent: "b".repeat(256) })).toBe(
      "Branch must be 255 characters or fewer.",
    );
  });

  it("reports an actionable remote length error before contract decoding", () => {
    expect(validateCodeCheckoutFields({ ...valid, remoteName: "r".repeat(256) })).toBe(
      "Remote name must be 255 characters or fewer.",
    );
  });

  it("reports an actionable base repository length error before contract decoding", () => {
    expect(
      validateCodeCheckoutFields({
        ...valid,
        proposedBaseRepository: "r".repeat(513),
      }),
    ).toBe("Base repository must be 512 characters or fewer.");
  });

  it("accepts fields at the contract limits", () => {
    expect(
      validateCodeCheckoutFields({
        branchIntent: "b".repeat(255),
        remoteName: "r".repeat(255),
        proposedBaseRepository: "o".repeat(512),
        proposedBaseBranch: "m".repeat(255),
      }),
    ).toBeUndefined();
  });
});
