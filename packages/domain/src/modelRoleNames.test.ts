import { decodeNativeHarnessRoutingConfiguration } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  MODEL_ROLES_NOT_FOR_HELPERS,
  builtInModelRoleName,
  modelRoleIdFromName,
  modelRoleNamesFor,
  modelRolesForHelpers,
  newModelRole,
} from "./modelRoleNames";
import { REVIEW_FLOW_CHECK_MODEL_ROLES_NEVER_OFFERED } from "./reviewFlowsPolicy";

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

describe("the model roles a helper may name", () => {
  it("lists the built-in roles that run a helper's work, with or without models, then the person's own", () => {
    expect(modelRolesForHelpers(configuration)).toEqual([
      { id: "default", name: "Builder" },
      { id: "slow", name: "Reviewer" },
      { id: "task", name: "Scout" },
      { id: "quick", name: "Quick edit" },
      { id: "deep", name: "Hard problems" },
      { id: "live-qa", name: "Live QA" },
      { id: "second-review", name: "second-review" },
    ]);
  });

  it("leaves out Sees images, Advisor, Planner and Small jobs even where they hold models", () => {
    const withOtherJobs = decodeNativeHarnessRoutingConfiguration({
      slots: ["vision", "advisor", "plan", "smol"].map((id) => ({ id, candidates: [candidate] })),
      jobSlots: [],
    });
    expect(modelRolesForHelpers(withOtherJobs).map((role) => role.id)).toEqual([
      "default",
      "slow",
      "task",
      "quick",
      "deep",
    ]);
  });

  it("is one list with the roles a review flow's check is never offered", () => {
    expect(REVIEW_FLOW_CHECK_MODEL_ROLES_NEVER_OFFERED).toBe(MODEL_ROLES_NOT_FOR_HELPERS);
    expect([...MODEL_ROLES_NOT_FOR_HELPERS].sort()).toEqual(["advisor", "plan", "smol", "vision"]);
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
