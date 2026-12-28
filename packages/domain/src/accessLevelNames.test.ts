import { PermissionMode, ProviderExecutionPolicy, FolderThreadAccess } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { accessLevelName, accessLevelPhrase, accessLevelReceiptName } from "./accessLevelNames";
import { permissionModeOf, permissionModeOfFolderThreadAccess } from "./guardrailPolicy";

describe("access level names", () => {
  it("names the picker's five levels in the Access menu's words", () => {
    expect(PermissionMode.literals.map((mode) => [mode, accessLevelName(mode)])).toEqual([
      ["auto", "Auto"],
      ["ask-first", "Ask first"],
      ["accept-edits", "Accept edits"],
      ["plan", "Plan"],
      ["full-access", "Full access"],
    ]);
  });

  it.each([true, false])(
    "gives a stored level the name of the picker choice it stands for (reviewed: %s)",
    (reviewed) => {
      for (const access of FolderThreadAccess.literals) {
        expect(accessLevelName(access)).toBe(
          accessLevelName(permissionModeOfFolderThreadAccess(access)),
        );
      }
      for (const executionPolicy of ProviderExecutionPolicy.literals) {
        expect(accessLevelName(executionPolicy, reviewed)).toBe(
          accessLevelName(permissionModeOf({ executionPolicy, autoApprove: reviewed })),
        );
      }
    },
  );

  it("says on a receipt that Plan is read-only, and names every other level as the menu does", () => {
    expect(accessLevelReceiptName("plan")).toBe("Plan · read-only");
    expect(accessLevelReceiptName("approval-gated")).toBe("Ask first");
    expect(accessLevelReceiptName("approval-gated", true)).toBe("Auto");
    expect(accessLevelReceiptName("auto-accept-edits")).toBe("Accept edits");
  });

  it("puts a run's level into a sentence", () => {
    expect(
      FolderThreadAccess.literals.map((access) => accessLevelPhrase(access)).toSorted(),
    ).toEqual(["accepting edits", "asking first", "at Auto", "at Full access", "at Plan"]);
  });
});
