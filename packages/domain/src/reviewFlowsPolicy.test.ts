import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import {
  decodeChangeReviewFlows,
  decodeReviewFlowsDocument,
  type ReviewFlowsDocument,
} from "@octant/contracts/review-flows";
import { describe, expect, it } from "vitest";
import { builtInModelRoleName, type ModelRoleNames } from "./modelRoleNames";
import {
  checkReviewFlowsSave,
  defaultReviewFlow,
  findReviewFlow,
  REVIEW_FLOW_START_UNAVAILABLE_MESSAGES,
  reviewFlowBuildRole,
  reviewFlowsBlockLength,
  reviewFlowsBlockText,
  reviewFlowsBounds,
  reviewFlowsFramingFor,
  reviewFlowsOffForProject,
  reviewFlowStartUnavailable,
  reviewFlowsUseIn,
  type ReviewFlowsFraming,
} from "./reviewFlowsPolicy";

/** A document as a save carries it: its text and Build roles are not yet checked. */
const sent = (document: unknown): ReviewFlowsDocument =>
  decodeChangeReviewFlows({ expectedVersion: 0, document }).document;

const build = (modelRole = "default") => ({ kind: "build", modelRole });
const check = (name: string, modelRole = "slow", note?: string) => ({
  kind: "role-check",
  name,
  modelRole,
  ...(note === undefined ? {} : { note }),
});
const lead = (name: string, note?: string) => ({
  kind: "lead-check",
  name,
  ...(note === undefined ? {} : { note }),
});
const flow = (name: string, steps: ReadonlyArray<ReadonlyArray<unknown>> = [[build()]]) => ({
  name,
  when: "",
  steps,
});

const normal = {
  name: "Normal",
  when: "Most changes.",
  steps: [[build()], [check("Diff review")]],
};
const security = {
  name: "Security",
  when: "For rights, money or data.",
  steps: [
    [check("Design review", "design-review")],
    [build()],
    [check("Diff review"), check("Second review", "second-review")],
    [lead("Fact check")],
    [check("Live QA", "live-qa")],
  ],
};
const needCheck = {
  name: "Need check",
  when: "When it is unclear whether something is needed at all.",
  modelRole: "need-check",
};
const example = sent({ flows: [normal, security], otherChecks: [needCheck] });
const empty = sent({ flows: [], otherChecks: [] });

const personRoles = new Map([
  ["design-review", "Design review"],
  ["second-review", "Second review"],
  ["live-qa", "Live QA"],
  ["need-check", "Need check"],
]);
const roleNames: ModelRoleNames = (modelRole) =>
  builtInModelRoleName(modelRole) ?? personRoles.get(modelRole);

const save = (next: unknown, before: ReviewFlowsDocument = empty) =>
  checkReviewFlowsSave({ stored: before, next: sent(next), roleNames });
/** What an accepted save stores, so one save can follow another. */
const stored = (next: unknown, before: ReviewFlowsDocument = empty): ReviewFlowsDocument => {
  const verdict = save(next, before);
  if (verdict.kind !== "accepted") throw new Error(`Refused: ${verdict.reason}`);
  return decodeReviewFlowsDocument(verdict.document);
};
const flowsNamed = (count: number) =>
  Array.from({ length: count }, (_, index) => flow(`Flow ${index + 1}`));

describe("what a review flows document reads as", () => {
  it("reads an absent bound as its default and a set one as set", () => {
    expect(reviewFlowsBounds(empty)).toEqual({
      flows: 12,
      stepsPerFlow: 8,
      stagesPerStep: 3,
      otherChecks: 8,
      blockCharacters: 6_000,
      fixesAfterFailedCheck: 1,
    });
    expect(
      reviewFlowsBounds(sent({ ...empty, bounds: { flows: 40, fixesAfterFailedCheck: 0 } })),
    ).toMatchObject({ flows: 40, stepsPerFlow: 8, fixesAfterFailedCheck: 0 });
  });

  it("uses flows in coordinator threads until the person chooses every checkout thread", () => {
    expect(reviewFlowsUseIn(empty)).toBe("coordinator-threads");
    expect(
      reviewFlowsUseIn(sent({ ...empty, useFlowsIn: THREAD_PROTOCOL.everyCheckoutThread })),
    ).toBe(THREAD_PROTOCOL.everyCheckoutThread);
  });

  it("takes the marked flow as the default, the first where none is marked, and none without flows", () => {
    expect(defaultReviewFlow(example)?.name).toBe("Normal");
    expect(
      defaultReviewFlow(sent({ flows: [normal, { ...security, default: true }], otherChecks: [] }))
        ?.name,
    ).toBe("Security");
    expect(defaultReviewFlow(empty)).toBeUndefined();
  });

  it("finds a flow by its name without regard to case", () => {
    expect(findReviewFlow(example, "security")?.name).toBe("Security");
    expect(findReviewFlow(example, " SECURITY ")?.name).toBe("Security");
    expect(findReviewFlow(example, "Secure")).toBeUndefined();
  });
});

describe("saving review flows", () => {
  it("accepts the flows and marks the first one made as the default", () => {
    expect(save(example)).toEqual({
      kind: "accepted",
      document: { ...example, flows: [{ ...example.flows[0], default: true }, example.flows[1]] },
    });
    expect(save(empty)).toEqual({ kind: "accepted", document: empty });
  });

  it("keeps the default through a move, moves it when the person marks another, and hands it to the first remaining flow when it is deleted", () => {
    const first = stored(example);
    const moved = stored({ ...first, flows: [first.flows[1], first.flows[0]] }, first);
    expect(defaultReviewFlow(moved)?.name).toBe("Normal");

    const marked = stored({ ...first, flows: [normal, { ...security, default: true }] }, first);
    expect(marked.flows.map((entry) => entry.default)).toEqual([undefined, true]);

    const deleted = stored({ ...marked, flows: [normal, flow("UI")] }, marked);
    expect(deleted.flows.map((entry) => entry.default)).toEqual([true, undefined]);
  });

  it("stores one default where a save marks two", () => {
    const both = stored({
      flows: [normal, { ...security, default: true }, { ...flow("UI"), default: true }],
      otherChecks: [],
    });
    expect(both.flows.map((entry) => entry.default)).toEqual([undefined, true, undefined]);
  });

  it("refuses a second flow or a second check of the same name, whatever its case", () => {
    expect(save({ flows: [normal, security, flow("security")], otherChecks: [] })).toMatchObject({
      kind: "refused",
      reason: "name-taken",
      message: 'Another flow is named "security".',
      at: { kind: "flow", flow: 2, field: "name" },
    });
    expect(
      save({ flows: [normal], otherChecks: [needCheck, { ...needCheck, name: "NEED CHECK" }] }),
    ).toMatchObject({
      reason: "name-taken",
      at: { kind: "other-check", otherCheck: 1, field: "name" },
    });
    // A flow and a check are named apart, and so are the stages of different flows.
    expect(
      save({ flows: [normal], otherChecks: [{ ...needCheck, name: "Normal" }] }),
    ).toMatchObject({ kind: "accepted" });
  });

  it("refuses a flow with no Build, with a second Build, or with Build beside another stage", () => {
    expect(
      save({ flows: [normal, flow("Checks only", [[check("Diff review")]])], otherChecks: [] }),
    ).toMatchObject({ reason: "build-missing", at: { kind: "flow", flow: 1 } });
    expect(save({ flows: [flow("No steps", [])], otherChecks: [] })).toMatchObject({
      reason: "build-missing",
      at: { kind: "flow", flow: 0 },
    });
    expect(
      save({
        flows: [flow("Twice", [[build()], [check("Diff review")], [build("deep")]])],
        otherChecks: [],
      }),
    ).toMatchObject({
      reason: "build-repeated",
      at: { kind: "stage", flow: 0, step: 2, stage: 0 },
    });
    expect(
      save({ flows: [flow("Beside", [[build(), check("Diff review")]])], otherChecks: [] }),
    ).toMatchObject({ reason: "build-shares-step", at: { kind: "step", flow: 0, step: 0 } });
  });

  it("refuses an empty step", () => {
    expect(save({ flows: [flow("Gap", [[build()], []])], otherChecks: [] })).toMatchObject({
      reason: "step-empty",
      at: { kind: "step", flow: 0, step: 1 },
    });
  });

  it("lets Build name only Quick edit, Builder or Hard problems", () => {
    for (const modelRole of ["quick", "default", "deep"]) {
      expect(save({ flows: [flow("Built", [[build(modelRole)]])], otherChecks: [] })).toMatchObject(
        {
          kind: "accepted",
        },
      );
    }
    for (const modelRole of ["slow", "task", "live-qa"]) {
      expect(save({ flows: [flow("Built", [[build(modelRole)]])], otherChecks: [] })).toMatchObject(
        {
          reason: "build-role-not-allowed",
          message: "Build names Quick edit, Builder or Hard problems.",
          at: { kind: "stage", flow: 0, step: 0, stage: 0, field: "modelRole" },
        },
      );
    }
  });

  it("lets a check name any role but Sees images, Advisor, Planner and Small jobs, whether or not the role exists", () => {
    for (const modelRole of ["task", "quick", "default", "deep", "slow", "removed-since"]) {
      expect(
        save({
          flows: [flow("Checked", [[build()], [check("Look", modelRole)]])],
          otherChecks: [{ ...needCheck, modelRole }],
        }),
      ).toMatchObject({ kind: "accepted" });
    }
    for (const modelRole of ["vision", "advisor", "plan", "smol"]) {
      expect(
        save({
          flows: [flow("Checked", [[build()], [check("Look", modelRole)]])],
          otherChecks: [],
        }),
      ).toMatchObject({
        reason: "role-not-offered",
        at: { kind: "stage", flow: 0, step: 1, stage: 0, field: "modelRole" },
      });
      expect(save({ flows: [normal], otherChecks: [{ ...needCheck, modelRole }] })).toMatchObject({
        reason: "role-not-offered",
        at: { kind: "other-check", otherCheck: 0, field: "modelRole" },
      });
    }
  });

  it("refuses a field past its fixed size and says which field", () => {
    const long = (length: number) => "a".repeat(length);
    expect(save({ flows: [flow(long(40))], otherChecks: [] })).toMatchObject({ kind: "accepted" });
    expect(save({ flows: [normal, flow(long(41))], otherChecks: [] })).toMatchObject({
      reason: "text-too-long",
      message: "A name is at most 40 characters.",
      at: { kind: "flow", flow: 1, field: "name" },
    });
    expect(save({ flows: [{ ...normal, when: long(120) }], otherChecks: [] })).toMatchObject({
      kind: "accepted",
    });
    expect(save({ flows: [{ ...normal, when: long(121) }], otherChecks: [] })).toMatchObject({
      reason: "text-too-long",
      message: 'A "when" line is at most 120 characters.',
      at: { kind: "flow", flow: 0, field: "when" },
    });
    expect(
      save({ flows: [flow("Named", [[build()], [check(long(41))]])], otherChecks: [] }),
    ).toMatchObject({
      reason: "text-too-long",
      at: { kind: "stage", flow: 0, step: 1, stage: 0, field: "name" },
    });
    expect(
      save({
        flows: [flow("Noted", [[build()], [lead("Fact check", long(160))]])],
        otherChecks: [],
      }),
    ).toMatchObject({ kind: "accepted" });
    expect(
      save({
        flows: [flow("Noted", [[build()], [check("Diff review"), lead("Fact check", long(161))]])],
        otherChecks: [],
      }),
    ).toMatchObject({
      reason: "text-too-long",
      message: "A note is at most 160 characters.",
      at: { kind: "stage", flow: 0, step: 1, stage: 1, field: "note" },
    });
    expect(
      save({ flows: [normal], otherChecks: [needCheck, { ...needCheck, name: long(41) }] }),
    ).toMatchObject({
      reason: "text-too-long",
      at: { kind: "other-check", otherCheck: 1, field: "name" },
    });
    expect(
      save({ flows: [normal], otherChecks: [{ ...needCheck, when: long(121) }] }),
    ).toMatchObject({
      reason: "text-too-long",
      at: { kind: "other-check", otherCheck: 0, field: "when" },
    });
  });

  it("refuses a missing name, and text a one-line field could not have sent", () => {
    expect(save({ flows: [flow("  ")], otherChecks: [] })).toMatchObject({
      reason: "name-empty",
      at: { kind: "flow", flow: 0, field: "name" },
    });
    expect(
      save({ flows: [flow("Named", [[build()], [lead("")]])], otherChecks: [] }),
    ).toMatchObject({
      reason: "name-empty",
      at: { kind: "stage", flow: 0, step: 1, stage: 0, field: "name" },
    });
    expect(save({ flows: [flow(" Padded")], otherChecks: [] })).toMatchObject({
      reason: "malformed",
      at: { kind: "flow", flow: 0, field: "name" },
    });
    expect(
      save({ flows: [{ ...normal, when: "Most changes.\nAnd the rest." }], otherChecks: [] }),
    ).toMatchObject({ reason: "malformed", at: { kind: "flow", flow: 0, field: "when" } });
  });

  it("stores only what the stored document's own decoder accepts", () => {
    for (const next of [example, { flows: [flow("a".repeat(40))], otherChecks: [needCheck] }]) {
      expect(() => stored(next)).not.toThrow();
    }
  });
});

describe("the bounds on a save", () => {
  const steps = (count: number) => [
    [build()],
    ...Array.from({ length: count - 1 }, (_, index) => [check(`Check ${index + 1}`)]),
  ];
  const stages = (count: number) => [
    [build()],
    Array.from({ length: count }, (_, index) => check(`Check ${index + 1}`)),
  ];
  const checks = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ ...needCheck, name: `Check ${index + 1}` }));
  /** Within every count at its default, and far past 6,000 characters. */
  const wordy = flowsNamed(12).map((entry) => ({
    ...entry,
    steps: [
      [build()],
      ...Array.from({ length: 7 }, (_, index) => [lead(`Check ${index + 1}`, "n".repeat(160))]),
    ],
  }));

  it("refuses a save past each bound at its default and names the bound", () => {
    expect(save({ flows: flowsNamed(12), otherChecks: [] })).toMatchObject({ kind: "accepted" });
    expect(save({ flows: flowsNamed(13), otherChecks: [] })).toEqual({
      kind: "refused",
      reason: "bound-exceeded",
      message: "The limit is 12 flows.",
      bound: "flows",
    });

    expect(save({ flows: [flow("Long", steps(8))], otherChecks: [] })).toMatchObject({
      kind: "accepted",
    });
    expect(save({ flows: [normal, flow("Long", steps(9))], otherChecks: [] })).toEqual({
      kind: "refused",
      reason: "bound-exceeded",
      message: "The limit is 8 steps in a flow.",
      bound: "stepsPerFlow",
      at: { kind: "flow", flow: 1 },
    });

    expect(save({ flows: [flow("Wide", stages(3))], otherChecks: [] })).toMatchObject({
      kind: "accepted",
    });
    expect(save({ flows: [normal, flow("Wide", stages(4))], otherChecks: [] })).toEqual({
      kind: "refused",
      reason: "bound-exceeded",
      message: "The limit is 3 stages in a step.",
      bound: "stagesPerStep",
      at: { kind: "step", flow: 1, step: 1 },
    });

    expect(save({ flows: [normal], otherChecks: checks(8) })).toMatchObject({ kind: "accepted" });
    expect(save({ flows: [normal], otherChecks: checks(9) })).toEqual({
      kind: "refused",
      reason: "bound-exceeded",
      message: "The limit is 8 other checks.",
      bound: "otherChecks",
    });

    const length = reviewFlowsBlockLength(sent({ flows: wordy, otherChecks: [] }), roleNames);
    expect(length).toBeGreaterThan(6_000);
    expect(save({ flows: wordy, otherChecks: [] })).toEqual({
      kind: "refused",
      reason: "bound-exceeded",
      message: `The flows are ${length} characters as a thread receives them. The limit is 6000.`,
      bound: "blockCharacters",
    });
  });

  it("checks a save against the bounds it carries, raised or lowered", () => {
    expect(save({ flows: flowsNamed(13), otherChecks: [], bounds: { flows: 13 } })).toMatchObject({
      kind: "accepted",
    });
    expect(save({ flows: flowsNamed(2), otherChecks: [], bounds: { flows: 1 } })).toMatchObject({
      bound: "flows",
      message: "The limit is 1 flow.",
    });

    expect(
      save({ flows: [flow("Long", steps(9))], otherChecks: [], bounds: { stepsPerFlow: 9 } }),
    ).toMatchObject({ kind: "accepted" });
    expect(
      save({ flows: [flow("Long", steps(3))], otherChecks: [], bounds: { stepsPerFlow: 2 } }),
    ).toMatchObject({ bound: "stepsPerFlow", at: { kind: "flow", flow: 0 } });

    expect(
      save({ flows: [flow("Wide", stages(4))], otherChecks: [], bounds: { stagesPerStep: 4 } }),
    ).toMatchObject({ kind: "accepted" });
    expect(
      save({ flows: [flow("Wide", stages(2))], otherChecks: [], bounds: { stagesPerStep: 1 } }),
    ).toMatchObject({ bound: "stagesPerStep", at: { kind: "step", flow: 0, step: 1 } });

    expect(
      save({ flows: [normal], otherChecks: checks(9), bounds: { otherChecks: 9 } }),
    ).toMatchObject({ kind: "accepted" });
    expect(
      save({ flows: [normal], otherChecks: checks(2), bounds: { otherChecks: 1 } }),
    ).toMatchObject({ bound: "otherChecks", message: "The limit is 1 other check." });

    expect(
      save({ flows: wordy, otherChecks: [], bounds: { blockCharacters: 60_000 } }),
    ).toMatchObject({ kind: "accepted" });
    expect(
      save({ flows: [normal], otherChecks: [], bounds: { blockCharacters: 200 } }),
    ).toMatchObject({ bound: "blockCharacters" });
  });

  it("keeps the flows stored over a lowered bound, and lets their number shrink but not grow", () => {
    const three = stored({ flows: flowsNamed(3), otherChecks: [] });
    const lowered = stored({ ...three, bounds: { flows: 2 } }, three);
    expect(lowered.flows).toHaveLength(3);

    const renamed = { ...lowered, flows: [flow("Renamed"), ...lowered.flows.slice(1)] };
    expect(save(renamed, lowered)).toMatchObject({ kind: "accepted" });
    expect(save({ ...lowered, flows: lowered.flows.slice(0, 2) }, lowered)).toMatchObject({
      kind: "accepted",
    });
    expect(save({ ...lowered, flows: [...lowered.flows, flow("Fourth")] }, lowered)).toMatchObject({
      reason: "bound-exceeded",
      bound: "flows",
    });
  });

  it("keeps a flow stored over a lowered step bound, renamed or shortened, and lets no flow grow past it", () => {
    const before = stored({
      flows: [flow("Long", steps(5)), flow("Short", steps(2))],
      otherChecks: [],
    });
    const lowered = stored({ ...before, bounds: { stepsPerFlow: 3 } }, before);
    expect(lowered.flows[0]?.steps).toHaveLength(5);
    const withFlows = (...flows: ReadonlyArray<unknown>) => ({ ...lowered, flows });

    expect(
      save(withFlows(flow("Renamed", steps(5)), flow("Short", steps(2))), lowered),
    ).toMatchObject({ kind: "accepted" });
    expect(save(withFlows(flow("Short", steps(2)), flow("Long", steps(4))), lowered)).toMatchObject(
      { kind: "accepted" },
    );
    expect(save(withFlows(flow("Long", steps(6)), flow("Short", steps(2))), lowered)).toMatchObject(
      { bound: "stepsPerFlow", at: { kind: "flow", flow: 0 } },
    );
    expect(save(withFlows(flow("Long", steps(5)), flow("Short", steps(4))), lowered)).toMatchObject(
      { bound: "stepsPerFlow", at: { kind: "flow", flow: 1 } },
    );
  });

  it("keeps a step stored over a lowered stage bound where a step is added before it, and lets no step grow past it", () => {
    const before = stored({ flows: [flow("Wide", stages(3))], otherChecks: [] });
    const lowered = stored({ ...before, bounds: { stagesPerStep: 2 } }, before);
    expect(lowered.flows[0]?.steps[1]).toHaveLength(3);
    const wide = stages(3)[1] ?? [];
    const withSteps = (...flowSteps: ReadonlyArray<ReadonlyArray<unknown>>) => ({
      ...lowered,
      flows: [flow("Wide", flowSteps)],
    });

    expect(save(withSteps([lead("Plan check")], [build()], wide), lowered)).toMatchObject({
      kind: "accepted",
    });
    expect(save(withSteps([build()], wide.slice(0, 2)), lowered)).toMatchObject({
      kind: "accepted",
    });
    expect(save(withSteps([build()], [...wide, lead("Fourth")]), lowered)).toMatchObject({
      bound: "stagesPerStep",
      at: { kind: "step", flow: 0, step: 1 },
    });
    expect(save(withSteps([build()], wide, wide), lowered)).toMatchObject({
      bound: "stagesPerStep",
      at: { kind: "step", flow: 0, step: 2 },
    });
  });

  it("keeps the other checks stored over a lowered bound and lets their number shrink but not grow", () => {
    const before = stored({ flows: [normal], otherChecks: checks(3) });
    const lowered = stored({ ...before, bounds: { otherChecks: 1 } }, before);
    expect(lowered.otherChecks).toHaveLength(3);
    expect(save({ ...lowered, otherChecks: checks(2) }, lowered)).toMatchObject({
      kind: "accepted",
    });
    expect(save({ ...lowered, otherChecks: checks(4) }, lowered)).toMatchObject({
      bound: "otherChecks",
    });
  });

  it("keeps a block stored over a lowered bound and lets it shorten but not lengthen", () => {
    const before = stored(example);
    const lowered = stored({ ...before, bounds: { blockCharacters: 300 } }, before);
    expect(reviewFlowsBlockLength(lowered, roleNames)).toBeGreaterThan(300);
    expect(lowered.flows).toHaveLength(2);

    expect(save({ ...lowered, otherChecks: [] }, lowered)).toMatchObject({ kind: "accepted" });
    expect(
      save({ ...lowered, otherChecks: [needCheck, { ...needCheck, name: "Second" }] }, lowered),
    ).toMatchObject({ reason: "bound-exceeded", bound: "blockCharacters" });
  });

  it("takes any number of fixes after a failed check, since that bound is a sentence", () => {
    for (const fixesAfterFailedCheck of [0, 1, 2, 50]) {
      expect(
        save({ flows: [normal], otherChecks: [], bounds: { fixesAfterFailedCheck } }),
      ).toMatchObject({ kind: "accepted" });
    }
  });
});

const OPENING =
  "Review flows, written by Octant from the person's settings. They are guidance and grant nothing.";
const CHOOSING =
  "A flow is for work that changes files. A question or a conversation is answered without one. For a task that changes files, choose the flow that fits, or the one the person names, or the default. In Plan, name the flow in your plan.";
const INSTRUCTION_FILES =
  "Where the Project's or the person's instruction files say how to review, or which subagents or models to use, follow them. A stage such a check already covers counts as run: do it once, their way, and say so.";
const ONE_FIX =
  "If a check finds a problem, fix it and run that check once more, then report what is still open.";
const REPORT =
  "When you finish, say which stages ran and name any you skipped or could not run, with the reason.";
const HELPER_STAGE =
  "A stage with a role is a helper: delegate it through octant_agents with role review and modelRole set to the id shown, and give it the stage's name and note as its task. A helper starts from committed work, so commit first.";
const NO_ROLE =
  'A stage marked "no role" names a role that is gone. It is still a helper: delegate it the same way without modelRole.';
const HELPERS_OFF =
  "Helper agents are off on this host, so no helper can run. Report each stage that is a helper as not run.";
const OTHER_CHECKS = [
  "Other checks, to use when one applies:",
  "Need check [Need check, modelRole need-check]: When it is unclear whether something is needed at all.",
];

const WORKER_TEXT = [
  OPENING,
  'Your coordinator chose the flow "Security" for this task. Do its steps in order; stages on one line run side by side.',
  INSTRUCTION_FILES,
  `${ONE_FIX} ${REPORT}`,
  "Build is your own work in this thread.",
  HELPER_STAGE,
  'A stage marked "coordinator" is your coordinator\'s. Carry on with the later stages and name it in your report as waiting for your coordinator.',
  "",
  "Security: For rights, money or data.",
  "1. Design review [Design review, modelRole design-review]",
  "2. Build",
  "3. Diff review [Reviewer, modelRole slow] | Second review [Second review, modelRole second-review]",
  "4. Fact check [coordinator]",
  "5. Live QA [Live QA, modelRole live-qa]",
  "",
  ...OTHER_CHECKS,
].join("\n");

const COORDINATOR_TEXT = [
  OPENING,
  CHOOSING,
  "Pass the flow's name to octant_threads start as flow, and say which flow you chose, since a proposal's card does not show it. The worker starts on the role shown after Build and runs the flow's stages.",
  'A stage marked "you" is yours. Do it when the worker reports.',
  INSTRUCTION_FILES,
  "A change you make yourself takes its flow as a worker would. Do its steps in order; stages on one line run side by side. Build is then your own work in this thread.",
  `${ONE_FIX} ${REPORT}`,
  HELPER_STAGE,
  "",
  "Normal (default): Most changes.",
  "1. Build [Builder]",
  "2. Diff review [Reviewer, modelRole slow]",
  "",
  "Security: For rights, money or data.",
  "1. Design review [Design review, modelRole design-review]",
  "2. Build [Builder]",
  "3. Diff review [Reviewer, modelRole slow] | Second review [Second review, modelRole second-review]",
  "4. Fact check [you]",
  "5. Live QA [Live QA, modelRole live-qa]",
  "",
  ...OTHER_CHECKS,
].join("\n");

const ORDINARY_THREAD_TEXT = [
  OPENING,
  CHOOSING,
  "Say which flow you chose. Do its steps in order; stages on one line run side by side.",
  INSTRUCTION_FILES,
  `${ONE_FIX} ${REPORT}`,
  "Build is your own work in this thread.",
  HELPER_STAGE,
  'A stage marked "you" is your own check. Do it yourself in this thread.',
  "",
  "Normal (default): Most changes.",
  "1. Build",
  "2. Diff review [Reviewer, modelRole slow]",
  "",
  "Security: For rights, money or data.",
  "1. Design review [Design review, modelRole design-review]",
  "2. Build",
  "3. Diff review [Reviewer, modelRole slow] | Second review [Second review, modelRole second-review]",
  "4. Fact check [you]",
  "5. Live QA [Live QA, modelRole live-qa]",
  "",
  ...OTHER_CHECKS,
].join("\n");

const worker: ReviewFlowsFraming = { kind: "worker", flow: "Security" };
const coordinator: ReviewFlowsFraming = { kind: "coordinator" };
const ordinaryThread: ReviewFlowsFraming = { kind: "ordinary-thread" };
const framings = [worker, coordinator, ordinaryThread];
/** The whole text each framing is told about the example, with helper agents on. */
const texts = new Map<ReviewFlowsFraming, string>([
  [worker, WORKER_TEXT],
  [coordinator, COORDINATOR_TEXT],
  [ordinaryThread, ORDINARY_THREAD_TEXT],
]);

const told = (
  framing: ReviewFlowsFraming,
  options: {
    readonly document?: ReviewFlowsDocument;
    readonly helperAgents?: boolean;
    readonly roleNames?: ModelRoleNames;
  } = {},
) =>
  reviewFlowsBlockText({
    document: options.document ?? example,
    framing,
    roleNames: options.roleNames ?? roleNames,
    helperAgents: options.helperAgents ?? true,
  });
/** The text with one line added after another, as a host that adds a sentence writes it. */
const withLineAfter = (text: string, after: string, line: string) =>
  text.replace(`${after}\n`, `${after}\n${line}\n`);

describe("what a thread is told about review flows", () => {
  it("tells a worker the flow it was started with, and the other checks", () => {
    expect(told(worker)).toBe(WORKER_TEXT);
  });

  it("tells a coordinator every flow with its Build role and the default, and how to choose one", () => {
    expect(told(coordinator)).toBe(COORDINATOR_TEXT);
  });

  it("tells an ordinary thread every flow to choose from and run itself, with the lead's checks its own", () => {
    expect(told(ordinaryThread)).toBe(ORDINARY_THREAD_TEXT);
  });

  it("leaves out the space a person left around a when line or a note, so no line ends in whitespace", () => {
    const spaced = sent({
      flows: [
        {
          name: "Normal",
          when: "  Most changes. ",
          steps: [[build()], [check("Diff review", "slow", " Read the whole diff.  ")]],
        },
      ],
      otherChecks: [{ name: "Need check", when: "A new dependency. ", modelRole: "slow" }],
    });
    for (const framing of [{ kind: "worker", flow: "Normal" } as const, coordinator]) {
      const text = told(framing, { document: spaced }) ?? "";
      expect(text).toContain(": Most changes.\n");
      expect(text).toContain(": Read the whole diff.");
      expect(text.endsWith("A new dependency.")).toBe(true);
      expect(text.split("\n").filter((line) => line !== line.trimEnd())).toEqual([]);
    }
  });

  it("adds one line while helper agents are off, and asks nobody to stand in for a check", () => {
    for (const framing of framings) {
      expect(told(framing, { helperAgents: false })).toBe(
        withLineAfter(texts.get(framing) ?? "", HELPER_STAGE, HELPERS_OFF),
      );
    }
  });

  it("lists a stage whose role is gone as a check with no role, to delegate without one", () => {
    const withoutSecondReview: ModelRoleNames = (modelRole) =>
      modelRole === "second-review" ? undefined : roleNames(modelRole);
    const gone = (text: string) =>
      withLineAfter(text, HELPER_STAGE, NO_ROLE).replace(
        "Second review [Second review, modelRole second-review]",
        "Second review [no role]",
      );

    expect(told(worker, { roleNames: withoutSecondReview })).toBe(gone(WORKER_TEXT));
    expect(told(coordinator, { roleNames: withoutSecondReview })).toBe(gone(COORDINATOR_TEXT));
    expect(told(ordinaryThread, { roleNames: withoutSecondReview })).toBe(
      gone(ORDINARY_THREAD_TEXT),
    );
    // With helper agents off as well, both lines are there and neither undoes the other.
    expect(told(worker, { roleNames: withoutSecondReview, helperAgents: false })).toBe(
      withLineAfter(gone(WORKER_TEXT), NO_ROLE, HELPERS_OFF),
    );
  });

  it("reads another check whose role is gone the same way, and only the person's own roles go", () => {
    const builtInOnly: ModelRoleNames = (modelRole) => builtInModelRoleName(modelRole);
    const text = told(worker, { roleNames: builtInOnly }) ?? "";
    expect(text).toContain(
      "Need check [no role]: When it is unclear whether something is needed at all.",
    );
    expect(text).toContain("3. Diff review [Reviewer, modelRole slow] | Second review [no role]");
    expect(text).toContain(NO_ROLE);
  });

  it("carries the number of fixes after a failed check, and at none says to report without fixing", () => {
    const sentence = new Map([
      [0, "If a check finds a problem, report it without fixing it."],
      [1, ONE_FIX],
      [
        2,
        "If a check finds a problem, fix it and run that check again, up to 2 times, then report what is still open.",
      ],
    ]);
    for (const [fixesAfterFailedCheck, expected] of sentence) {
      const document = sent({ ...example, bounds: { fixesAfterFailedCheck } });
      for (const framing of framings) {
        expect(told(framing, { document })).toBe(
          (texts.get(framing) ?? "").replace(ONE_FIX, expected),
        );
      }
    }
  });

  it("writes a stage's note after it, and leaves out a when line the person left empty", () => {
    const document = sent({
      flows: [
        {
          name: "Noted",
          when: "",
          steps: [
            [build("quick")],
            [
              check("Diff review", "slow", "Read the whole diff."),
              lead("Fact check", "Check claims."),
            ],
          ],
        },
      ],
      otherChecks: [{ ...needCheck, when: "" }],
    });
    const lines = (told(coordinator, { document }) ?? "").split("\n");
    expect(lines.slice(-6)).toEqual([
      "Noted (default)",
      "1. Build [Quick edit]",
      "2. Diff review [Reviewer, modelRole slow]: Read the whole diff. | Fact check [you]: Check claims.",
      "",
      "Other checks, to use when one applies:",
      "Need check [Need check, modelRole need-check]",
    ]);
  });

  it("tells a thread nothing while there is no flow, even with other checks", () => {
    const checksOnly = sent({ flows: [], otherChecks: [needCheck] });
    for (const framing of framings) {
      expect(told(framing, { document: empty })).toBeUndefined();
      expect(told(framing, { document: checksOnly })).toBeUndefined();
    }
  });

  it("tells a worker nothing once no flow has the name it was started with, and matches the name without regard to case", () => {
    expect(told({ kind: "worker", flow: "Renamed since" })).toBeUndefined();
    expect(told({ kind: "worker", flow: "security" })).toBe(WORKER_TEXT);
  });

  it("leaves out the other checks where there are none", () => {
    const document = sent({ ...example, otherChecks: [] });
    expect(told(worker, { document })).toBe(
      WORKER_TEXT.slice(0, WORKER_TEXT.indexOf("\n\nOther checks")),
    );
  });

  it("measures the block in its longest framing, with the line a host with helper agents off adds", () => {
    const lengths = [
      ...framings,
      { kind: "worker", flow: "Normal" } satisfies ReviewFlowsFraming,
    ].map((framing) => told(framing, { helperAgents: false })?.length ?? 0);
    expect(reviewFlowsBlockLength(example, roleNames)).toBe(Math.max(...lengths));
    expect(reviewFlowsBlockLength(example, roleNames)).toBeGreaterThan(COORDINATOR_TEXT.length);
    expect(reviewFlowsBlockLength(empty, roleNames)).toBe(0);
  });
});

describe("who reads review flows", () => {
  const nobody = { projectOff: false, coordinates: false, workerFlow: undefined };

  it("gives a coordinator every flow and a worker the one it was started with", () => {
    expect(reviewFlowsFramingFor({ ...nobody, coordinates: true })).toEqual({
      kind: "coordinator",
    });
    expect(reviewFlowsFramingFor({ ...nobody, workerFlow: "Security" })).toEqual({
      kind: "worker",
      flow: "Security",
    });
  });

  it("gives none to a worker started without a flow and to every other thread", () => {
    expect(reviewFlowsFramingFor(nobody)).toBeUndefined();
  });

  it("gives none to any thread of a Project whose choice is Off", () => {
    expect(
      reviewFlowsFramingFor({ projectOff: true, coordinates: true, workerFlow: undefined }),
    ).toBeUndefined();
    expect(
      reviewFlowsFramingFor({ projectOff: true, coordinates: false, workerFlow: "Security" }),
    ).toBeUndefined();
  });

  it("reads a Project as Off only where its own choice is stored", () => {
    const byProject = { "project-a": "off" } as const;
    expect(reviewFlowsOffForProject(byProject, "project-a")).toBe(true);
    expect(reviewFlowsOffForProject(byProject, "project-b")).toBe(false);
    expect(reviewFlowsOffForProject(undefined, "project-a")).toBe(false);
    // A name every object carries is not a Project's choice.
    expect(reviewFlowsOffForProject(byProject, "toString")).toBe(false);
  });
});

describe("a flow named on a start", () => {
  it("reads a flow's Build role from its Build stage", () => {
    const document = stored({
      flows: [
        flow("Quick", [[build("quick")], [check("Diff review")]]),
        flow("Careful", [[check("Design review")], [build("deep")]]),
        flow("Plain"),
      ],
      otherChecks: [],
    });
    expect(document.flows.map(reviewFlowBuildRole)).toEqual(["quick", "deep", "default"]);
  });

  it("is unavailable for a linked worker, for a review and where the Project's choice is Off, each with its own words", () => {
    const local = { projectOff: false, task: "feature", linked: false };
    expect(reviewFlowStartUnavailable(local)).toBeUndefined();
    expect(reviewFlowStartUnavailable({ ...local, task: undefined })).toBeUndefined();
    expect(reviewFlowStartUnavailable({ ...local, projectOff: true })).toBe("project-off");
    expect(reviewFlowStartUnavailable({ ...local, task: "review" })).toBe("review");
    expect(reviewFlowStartUnavailable({ ...local, linked: true })).toBe("linked-worker");
    expect(REVIEW_FLOW_START_UNAVAILABLE_MESSAGES["project-off"]).toContain("off for this Project");
    expect(REVIEW_FLOW_START_UNAVAILABLE_MESSAGES.review).toContain("review is itself a check");
    expect(REVIEW_FLOW_START_UNAVAILABLE_MESSAGES["linked-worker"]).toContain(
      "flows are kept on this host",
    );
  });
});
