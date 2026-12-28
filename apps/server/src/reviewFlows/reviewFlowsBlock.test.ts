import { decodeNativeHarnessRoutingConfiguration } from "@octant/contracts";
import {
  decodeReviewFlowsDocument,
  type ReviewFlowsByProject,
  type ReviewFlowsDocument,
} from "@octant/contracts/review-flows";
import { describe, expect, it } from "vitest";
import {
  REVIEW_FLOWS_CONTEXT_KEY,
  reviewFlowsBlockFor,
  reviewFlowsRoleNames,
  type ReviewFlowsBlockSources,
} from "./reviewFlowsBlock";

const PROJECT = "40000000-0000-4000-8000-000000000001";
const OTHER_PROJECT = "40000000-0000-4000-8000-000000000002";
const HOST = "00000000-0000-4000-8000-0000000000aa";
const PROVIDER = "60000000-0000-4000-8000-000000000001";

const candidate = (modelId: string) => ({ hostId: HOST, providerInstanceId: PROVIDER, modelId });
const roles = (slots: ReadonlyArray<{ id: string; models: ReadonlyArray<string> }>) =>
  decodeNativeHarnessRoutingConfiguration({
    slots: slots.map((slot) => ({ id: slot.id, candidates: slot.models.map(candidate) })),
    jobSlots: [],
  });

const flows = decodeReviewFlowsDocument({
  flows: [
    {
      name: "Normal",
      when: "Most changes.",
      default: true,
      steps: [
        [{ kind: "build", modelRole: "default" }],
        [{ kind: "role-check", name: "Diff review", modelRole: "slow" }],
      ],
    },
    {
      name: "Security",
      when: "Rights, money or data.",
      steps: [
        [{ kind: "build", modelRole: "deep" }],
        [
          {
            kind: "role-check",
            name: "Threat read",
            modelRole: "auditor",
            note: "Read as an attacker.",
          },
        ],
        [{ kind: "lead-check", name: "Sign off" }],
      ],
    },
  ],
  otherChecks: [],
});

interface World {
  document: ReviewFlowsDocument;
  modelRoles: ReturnType<typeof roles>;
  helperAgents: boolean;
  byProject: ReviewFlowsByProject | undefined;
}

function world(overrides: Partial<World> = {}): { state: World; sources: ReviewFlowsBlockSources } {
  const state: World = {
    document: flows,
    modelRoles: roles([
      { id: "default", models: ["sonnet"] },
      { id: "slow", models: ["opus"] },
      { id: "auditor", models: ["opus"] },
    ]),
    helperAgents: true,
    byProject: undefined,
    ...overrides,
  };
  return {
    state,
    sources: {
      document: () => state.document,
      modelRoles: () => state.modelRoles,
      helperAgents: () => state.helperAgents,
      byProject: () => state.byProject,
    },
  };
}

const coordinator = { projectId: PROJECT };
const workerWith = (flow: string) => ({ projectId: PROJECT, coordinatorFlow: flow });

describe("the review flows block for a checkout thread's turn", () => {
  it("gives a coordinator every flow under one fixed key, with the role each worker starts on", () => {
    const block = reviewFlowsBlockFor(world().sources, coordinator, true);
    expect(block).toMatchObject({ kind: "review-flows", key: REVIEW_FLOWS_CONTEXT_KEY });
    expect(REVIEW_FLOWS_CONTEXT_KEY).toBe("octant-review-flows");
    expect(block?.text).toContain("Pass the flow's name to octant_threads start as flow");
    expect(block?.text).toContain("Normal (default): Most changes.");
    expect(block?.text).toContain("1. Build [Builder]");
    expect(block?.text).toContain("Security: Rights, money or data.");
    expect(block?.text).toContain("1. Build [Hard problems]");
  });

  it("gives a worker only the flow it was started with, as Settings has it now, under the same key", () => {
    const block = reviewFlowsBlockFor(world().sources, workerWith("Security"), false);
    expect(block).toMatchObject({ kind: "review-flows", key: REVIEW_FLOWS_CONTEXT_KEY });
    expect(block?.text).toContain('Your coordinator chose the flow "Security" for this task.');
    expect(block?.text).toContain("Threat read [auditor, modelRole auditor]: Read as an attacker.");
    expect(block?.text).toContain("Sign off [coordinator]");
    expect(block?.text).not.toContain("Normal");
    expect(block?.text).not.toContain("octant_threads start");
  });

  it("reads a worker that coordinates as a coordinator", () => {
    const block = reviewFlowsBlockFor(world().sources, workerWith("Security"), true);
    expect(block?.text).toContain("Normal (default)");
  });

  it("gives a thread that neither coordinates nor was started with a flow none", () => {
    expect(reviewFlowsBlockFor(world().sources, coordinator, false)).toBeUndefined();
    expect(
      reviewFlowsBlockFor(
        world().sources,
        { projectId: PROJECT, coordinatorFlow: undefined },
        false,
      ),
    ).toBeUndefined();
  });

  it("gives none on a host with no flow, and none to a worker whose flow is gone", () => {
    const empty = world({ document: decodeReviewFlowsDocument({ flows: [], otherChecks: [] }) });
    expect(reviewFlowsBlockFor(empty.sources, coordinator, true)).toBeUndefined();
    const live = world();
    expect(reviewFlowsBlockFor(live.sources, workerWith("Security"), false)).toBeDefined();
    live.state.document = decodeReviewFlowsDocument({
      flows: flows.flows.filter((flow) => flow.name !== "Security"),
      otherChecks: [],
    });
    expect(reviewFlowsBlockFor(live.sources, workerWith("Security"), false)).toBeUndefined();
    expect(reviewFlowsBlockFor(live.sources, coordinator, true)).toBeDefined();
  });

  it("gives a Project whose Review flows is Off none, and leaves other Projects theirs", () => {
    const off = world({ byProject: { [PROJECT]: "off" } as ReviewFlowsByProject });
    expect(reviewFlowsBlockFor(off.sources, coordinator, true)).toBeUndefined();
    expect(reviewFlowsBlockFor(off.sources, workerWith("Security"), false)).toBeUndefined();
    expect(reviewFlowsBlockFor(off.sources, { projectId: OTHER_PROJECT }, true)).toBeDefined();
    off.state.byProject = undefined;
    expect(reviewFlowsBlockFor(off.sources, coordinator, true)).toBeDefined();
  });

  it("names a built-in role by its name, a custom role by its id and a role that is gone as no role", () => {
    const names = reviewFlowsRoleNames(roles([{ id: "auditor", models: ["opus"] }]));
    expect(names("default")).toBe("Builder");
    expect(names("auditor")).toBe("auditor");
    expect(names("retired")).toBeUndefined();

    const gone = world({ modelRoles: roles([{ id: "default", models: ["sonnet"] }]) });
    const text = reviewFlowsBlockFor(gone.sources, workerWith("Security"), false)?.text;
    expect(text).toContain("Threat read [no role]: Read as an attacker.");
    expect(text).toContain('A stage marked "no role" names a role that is gone.');
  });

  it("says helpers cannot run where helper agents are off", () => {
    const off = world({ helperAgents: false });
    const line = "Helper agents are off on this host, so no helper can run.";
    expect(reviewFlowsBlockFor(off.sources, coordinator, true)?.text).toContain(line);
    expect(reviewFlowsBlockFor(world().sources, coordinator, true)?.text).not.toContain(line);
  });

  it("keeps its text when only a role's models change, and names no model", () => {
    const live = world();
    const before = [
      reviewFlowsBlockFor(live.sources, coordinator, true)?.text,
      reviewFlowsBlockFor(live.sources, workerWith("Security"), false)?.text,
    ];
    live.state.modelRoles = roles([
      { id: "default", models: ["haiku", "sonnet"] },
      { id: "slow", models: ["astra"] },
      { id: "auditor", models: ["astra", "opus"] },
    ]);
    expect([
      reviewFlowsBlockFor(live.sources, coordinator, true)?.text,
      reviewFlowsBlockFor(live.sources, workerWith("Security"), false)?.text,
    ]).toEqual(before);
    for (const text of before) {
      for (const model of ["sonnet", "opus", "haiku", "astra"]) expect(text).not.toContain(model);
    }
  });
});
