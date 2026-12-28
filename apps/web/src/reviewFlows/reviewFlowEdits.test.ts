import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { describe, expect, it } from "vitest";
import { NATIVE_HARNESS_BUILT_IN_SLOTS } from "@octant/contracts";
import {
  DEFAULT_REVIEW_FLOWS_BOUNDS,
  type ReviewFlowsDocument,
} from "@octant/contracts/review-flows";
import { modelRoleNamesFor } from "@octant/domain/model-role-names";
import { checkReviewFlowsSave, defaultReviewFlow } from "@octant/domain/review-flows-policy";
import {
  BUILD_ROLE_OPTIONS,
  EXAMPLE_REVIEW_FLOWS,
  addFlow,
  addOtherCheck,
  addStageBeside,
  addStep,
  canMoveStage,
  changedBounds,
  checkRoleOptions,
  deleteFlow,
  makeDefaultFlow,
  moveFlow,
  moveOtherCheck,
  moveStage,
  removeOtherCheck,
  removeStage,
  renameFlow,
  roleUse,
  stageDoneBy,
  stageWithName,
  stageWithNote,
  withBound,
  withExampleFlows,
  withUseFlowsIn,
} from "./reviewFlowEdits";

const { quick, default: builder, deep, slow: reviewer } = NATIVE_HARNESS_BUILT_IN_SLOTS;
const empty: ReviewFlowsDocument = { flows: [], otherChecks: [] };
const examples = withExampleFlows(empty);
const names = (document: ReviewFlowsDocument) => document.flows.map((flow) => flow.name);
const stages = (document: ReviewFlowsDocument, flow: number) =>
  document.flows[flow]?.steps.map((step) =>
    step.map((stage) => (stage.kind === "build" ? "Build" : stage.name)),
  );

describe("the example flows", () => {
  it("are four flows a host accepts, naming built-in roles only, with Normal the default", () => {
    expect(names(examples)).toEqual(["Trivial", "Normal", "Security", "UI"]);
    expect(defaultReviewFlow(examples)?.name).toBe("Normal");
    const builtIn = new Set<string>([quick, builder, deep, reviewer]);
    for (const flow of EXAMPLE_REVIEW_FLOWS) {
      for (const stage of flow.steps.flat()) {
        if (stage.kind !== "lead-check") expect(builtIn.has(stage.modelRole)).toBe(true);
      }
    }
    expect(
      checkReviewFlowsSave({
        stored: empty,
        next: examples,
        roleNames: modelRoleNamesFor({ slots: [] }),
      }),
    ).toEqual({ kind: "accepted", document: examples });
  });

  it("keep the checks outside the flows and the limits the person already had", () => {
    const before: ReviewFlowsDocument = {
      flows: [],
      otherChecks: [{ name: "Licence check", when: "A dependency changes.", modelRole: reviewer }],
      bounds: { flows: 3 },
    };
    const after = withExampleFlows(before);
    expect(after.otherChecks).toEqual(before.otherChecks);
    expect(after.bounds).toEqual({ flows: 3 });
  });
});

describe("the roles a stage may name", () => {
  it("offers Build the three roles that may hold the work", () => {
    expect(BUILD_ROLE_OPTIONS.map((role) => role.label)).toEqual([
      "Quick edit",
      "Builder",
      "Hard problems",
    ]);
  });

  it("offers a check the built-in roles and then the person's own by its name", () => {
    expect(
      checkRoleOptions({
        slots: [{ id: "live-qa" as never, label: "Browser checks", candidates: [] }],
      }).map((role) => role.label),
    ).toEqual(["Builder", "Reviewer", "Scout", "Quick edit", "Hard problems", "Browser checks"]);
  });
});

describe("edits to a flow", () => {
  it("adds a flow that holds the work alone", () => {
    const after = addFlow(examples, { name: "Docs", when: "Words only." });
    expect(names(after)).toEqual(["Trivial", "Normal", "Security", "UI", "Docs"]);
    expect(after.flows[4]?.steps).toEqual([[{ kind: "build", modelRole: builder }]]);
  });

  it("renames a flow and its when line and leaves its stages alone", () => {
    const after = renameFlow(examples, 3, { name: "Interface", when: "Seen in a browser." });
    expect(after.flows[3]).toEqual({
      ...examples.flows[3],
      name: "Interface",
      when: "Seen in a browser.",
    });
  });

  it("moves the default to another flow and marks no other", () => {
    const after = makeDefaultFlow(examples, 2);
    expect(after.flows.map((flow) => flow.default)).toEqual([
      undefined,
      undefined,
      true,
      undefined,
    ]);
    expect(defaultReviewFlow(after)?.name).toBe("Security");
  });

  it("moves a flow one place and stops at either end", () => {
    expect(names(moveFlow(examples, 3, -1))).toEqual(["Trivial", "Normal", "UI", "Security"]);
    expect(names(moveFlow(examples, 0, 1))).toEqual(["Normal", "Trivial", "Security", "UI"]);
    expect(moveFlow(examples, 0, -1).flows).toBe(examples.flows);
    expect(moveFlow(examples, 3, 1).flows).toBe(examples.flows);
  });

  it("hands the default to the first flow left once the default one is deleted", () => {
    const after = deleteFlow(examples, 1);
    expect(names(after)).toEqual(["Trivial", "Security", "UI"]);
    expect(defaultReviewFlow(after)?.name).toBe("Trivial");
  });
});

describe("edits to a flow's stages", () => {
  it("adds a step after the last one, or after the step named, and says where", () => {
    const last = addStep(examples, 1);
    expect(stages(last.document, 1)).toEqual([["Build"], ["Diff review"], ["New check"]]);
    expect(last.place).toEqual({ kind: "stage", flow: 1, step: 2, stage: 0 });
    const middle = addStep(examples, 2, 0);
    expect(stages(middle.document, 2)).toEqual([
      ["Design review"],
      ["New check"],
      ["Build"],
      ["Diff review", "Second review"],
      ["Fact check"],
    ]);
    expect(middle.place).toEqual({ kind: "stage", flow: 2, step: 1, stage: 0 });
  });

  it("adds a stage beside another in the same step", () => {
    const after = addStageBeside(examples, { kind: "stage", flow: 1, step: 1, stage: 0 });
    expect(stages(after.document, 1)).toEqual([["Build"], ["Diff review", "New check"]]);
    expect(after.place).toEqual({ kind: "stage", flow: 1, step: 1, stage: 1 });
  });

  it("removes a stage, and its step with it once the step is empty", () => {
    const beside = removeStage(examples, { kind: "stage", flow: 2, step: 2, stage: 1 });
    expect(stages(beside, 2)).toEqual([
      ["Design review"],
      ["Build"],
      ["Diff review"],
      ["Fact check"],
    ]);
    const alone = removeStage(examples, { kind: "stage", flow: 2, step: 3, stage: 0 });
    expect(stages(alone, 2)).toEqual([
      ["Design review"],
      ["Build"],
      ["Diff review", "Second review"],
    ]);
  });

  it("moves a stage that is alone in its step past the step beside it, Build like any other", () => {
    const build = { kind: "stage", flow: 2, step: 1, stage: 0 } as const;
    const earlier = moveStage(examples, build, -1);
    expect(stages(earlier.document, 2)?.slice(0, 2)).toEqual([["Build"], ["Design review"]]);
    expect(earlier.place).toEqual({ kind: "stage", flow: 2, step: 0, stage: 0 });
    const later = moveStage(examples, build, 1);
    expect(stages(later.document, 2)?.slice(1, 3)).toEqual([
      ["Diff review", "Second review"],
      ["Build"],
    ]);
    expect(canMoveStage(examples, { kind: "stage", flow: 2, step: 0, stage: 0 }, -1)).toBe(false);
    expect(canMoveStage(examples, { kind: "stage", flow: 2, step: 3, stage: 0 }, 1)).toBe(false);
    expect(moveStage(examples, { kind: "stage", flow: 2, step: 0, stage: 0 }, -1).document).toBe(
      examples,
    );
  });

  it("gives a stage that shares its step a step of its own, before or after it", () => {
    const second = { kind: "stage", flow: 2, step: 2, stage: 1 } as const;
    expect(canMoveStage(examples, second, -1)).toBe(true);
    const earlier = moveStage(examples, second, -1);
    expect(stages(earlier.document, 2)).toEqual([
      ["Design review"],
      ["Build"],
      ["Second review"],
      ["Diff review"],
      ["Fact check"],
    ]);
    expect(earlier.place).toEqual({ kind: "stage", flow: 2, step: 2, stage: 0 });
    const later = moveStage(examples, second, 1);
    expect(stages(later.document, 2)).toEqual([
      ["Design review"],
      ["Build"],
      ["Diff review"],
      ["Second review"],
      ["Fact check"],
    ]);
    expect(later.place).toEqual({ kind: "stage", flow: 2, step: 3, stage: 0 });
  });

  it("hands a check to the lead thread and back, keeping its name and note", () => {
    const check = {
      kind: "role-check",
      name: "Diff review",
      note: "Read the tests first.",
      modelRole: reviewer,
    } as const;
    const lead = stageDoneBy(check, { kind: "lead" });
    expect(lead).toEqual({
      kind: "lead-check",
      name: "Diff review",
      note: "Read the tests first.",
    });
    expect(stageDoneBy(lead, { kind: "role", modelRole: deep })).toEqual({
      ...check,
      modelRole: deep,
    });
  });

  it("gives Build another role and never the lead thread, a name or a note", () => {
    const build = { kind: "build", modelRole: builder } as const;
    expect(stageDoneBy(build, { kind: "role", modelRole: quick })).toEqual({
      kind: "build",
      modelRole: quick,
    });
    expect(stageDoneBy(build, { kind: "lead" })).toBe(build);
    expect(stageWithName(build, "Work")).toBe(build);
    expect(stageWithNote(build, "Carefully.")).toBe(build);
  });

  it("stores an emptied note as no note", () => {
    const check = { kind: "lead-check", name: "Fact check", note: "Check the dates." } as const;
    expect(stageWithNote(check, "")).toEqual({ kind: "lead-check", name: "Fact check" });
    expect(stageWithNote(check, "Check the names.")).toEqual({
      ...check,
      note: "Check the names.",
    });
  });
});

describe("the checks outside the flows", () => {
  it("adds a check under a name no other has, and moves and removes them", () => {
    const first = addOtherCheck(examples);
    expect(first.place).toEqual({ kind: "other-check", otherCheck: 0 });
    const second = addOtherCheck(first.document);
    expect(second.document.otherChecks.map((check) => check.name)).toEqual([
      "New check",
      "New check 2",
    ]);
    expect(moveOtherCheck(second.document, 1, -1).otherChecks.map((check) => check.name)).toEqual([
      "New check 2",
      "New check",
    ]);
    expect(removeOtherCheck(second.document, 0).otherChecks.map((check) => check.name)).toEqual([
      "New check 2",
    ]);
  });
});

describe("the limits and where flows are used", () => {
  it("stores only the bounds the person changed", () => {
    const changed = withBound(examples, "flows", DEFAULT_REVIEW_FLOWS_BOUNDS.flows + 2);
    expect(changed.bounds).toEqual({ flows: DEFAULT_REVIEW_FLOWS_BOUNDS.flows + 2 });
    expect(changedBounds(changed)).toEqual(["flows"]);
    const two = withBound(changed, "fixesAfterFailedCheck", 0);
    expect(changedBounds(two)).toEqual(["flows", "fixesAfterFailedCheck"]);
    const back = withBound(
      withBound(two, "flows", DEFAULT_REVIEW_FLOWS_BOUNDS.flows),
      "fixesAfterFailedCheck",
      DEFAULT_REVIEW_FLOWS_BOUNDS.fixesAfterFailedCheck,
    );
    expect(back).not.toHaveProperty("bounds");
    expect(changedBounds(back)).toEqual([]);
  });

  it("stores where flows are used only once it is not the default", () => {
    const every = withUseFlowsIn(examples, THREAD_PROTOCOL.everyCheckoutThread);
    expect(every.useFlowsIn).toBe(THREAD_PROTOCOL.everyCheckoutThread);
    expect(withUseFlowsIn(every, "coordinator-threads")).not.toHaveProperty("useFlowsIn");
  });
});

describe("where a role is named", () => {
  it("lists the flows in order and says whether a check outside them names it too", () => {
    expect(roleUse(examples, builder)).toEqual({
      flows: ["Normal", "Security", "UI"],
      otherChecks: false,
    });
    expect(roleUse(examples, deep)).toEqual({ flows: ["Security"], otherChecks: false });
    const outside = addOtherCheck(examples).document;
    expect(roleUse(outside, reviewer)).toEqual({
      flows: ["Normal", "Security", "UI"],
      otherChecks: true,
    });
    expect(roleUse(examples, "live-qa")).toEqual({ flows: [], otherChecks: false });
  });
});
