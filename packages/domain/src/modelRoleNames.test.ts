import { decodeNativeHarnessRoutingConfiguration } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  builtInModelRoleName,
  modelRoleIdFromName,
  modelRoleNamesFor,
  newModelRole,
} from "./modelRoleNames";

const candidate = {
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "model-a",
};

const configuration = decodeNativeHarnessRoutingConfiguration({
  slots: [
    { id: "default", candidates: [candidate] },
    { id: "live-qa", label: "Live QA", candidates: [candidate] },
    { id: "second-review", candidates: [candidate] },
  ],
  jobSlots: [],
});

describe("model role names", () => {
  it("names a built-in role whether or not it has models", () => {
    const names = modelRoleNamesFor(configuration);
    expect(names("default")).toBe("Builder");
    expect(names("slow")).toBe("Reviewer");
    expect(builtInModelRoleName("deep")).toBe("Hard problems");
  });

  it("names a role of the person's own by its name, or by its id where it has none", () => {
    const names = modelRoleNamesFor(configuration);
    expect(names("live-qa")).toBe("Live QA");
    expect(names("second-review")).toBe("second-review");
  });

  it("has no name for a role the host no longer holds", () => {
    expect(modelRoleNamesFor(configuration)("design-review")).toBeUndefined();
  });

  it("keeps a built-in role's own name whatever its slot holds", () => {
    const renamed = decodeNativeHarnessRoutingConfiguration({
      slots: [{ id: "slow", label: "Second pair of eyes", candidates: [candidate] }],
      jobSlots: [],
    });
    expect(modelRoleNamesFor(renamed)("slow")).toBe("Reviewer");
  });
});

describe("a new role's id", () => {
  it("comes from its name", () => {
    expect(modelRoleIdFromName("Live QA")).toBe("live-qa");
    expect(modelRoleIdFromName("  Design   review! ")).toBe("design-review");
    expect(modelRoleIdFromName("Fact-check (2nd)")).toBe("fact-check-2nd");
  });

  it("is refused where the name leaves nothing that starts with a letter", () => {
    expect(modelRoleIdFromName("2nd review")).toBeUndefined();
    expect(modelRoleIdFromName("???")).toBeUndefined();
    expect(newModelRole("2nd review", configuration)).toEqual({
      status: "refused",
      reason: "no-id",
    });
  });

  it("is refused where a role already has it, a built-in one included", () => {
    expect(newModelRole("live qa", configuration)).toEqual({
      status: "refused",
      reason: "id-taken",
    });
    expect(newModelRole("Default", configuration)).toEqual({
      status: "refused",
      reason: "id-taken",
    });
    expect(newModelRole("Vision", configuration)).toEqual({
      status: "refused",
      reason: "id-taken",
    });
  });

  it("is refused for an empty or an over-long name", () => {
    expect(newModelRole("   ", configuration)).toEqual({ status: "refused", reason: "name-empty" });
    expect(newModelRole("a".repeat(41), configuration)).toEqual({
      status: "refused",
      reason: "name-too-long",
    });
  });

  it("keeps the name as typed, trimmed, beside its id", () => {
    expect(newModelRole("  Need check ", configuration)).toEqual({
      status: "ok",
      id: "need-check",
      label: "Need check",
    });
  });
});
