import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import {
  decodeNativeHarnessRoutingConfiguration,
  type NativeHarnessRoutingSettings,
  type ThreadHelperModel,
} from "@octant/contracts";
import {
  decodeReviewFlowsDocument,
  type ReviewFlowsByProject,
  type ReviewFlowsDocument,
} from "@octant/contracts/review-flows";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { reviewFlowsBlockFor, type ReviewFlowsBlockSources } from "./reviewFlowsBlock";

const SOURCE_ROOT = join(import.meta.dirname, "..");

function sourceModules(directory: string): ReadonlyArray<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceModules(path);
    return entry.name.endsWith(".ts") && !/\.(test|smoke|benchmark)\.ts$/.test(entry.name)
      ? [path]
      : [];
  });
}

const PROJECT = "40000000-0000-4000-8000-000000000001";
const OTHER_PROJECT = "40000000-0000-4000-8000-000000000002";
const HOST = "00000000-0000-4000-8000-0000000000aa";
const PROVIDER = "60000000-0000-4000-8000-000000000001";

const modelRoles = decodeNativeHarnessRoutingConfiguration({
  slots: [
    { id: "default", candidates: [{ hostId: HOST, providerInstanceId: PROVIDER, modelId: "a" }] },
    { id: "slow", candidates: [{ hostId: HOST, providerInstanceId: PROVIDER, modelId: "b" }] },
  ],
  jobSlots: [],
});

const flowsIn = (
  useFlowsIn: "coordinator-threads" | typeof THREAD_PROTOCOL.everyCheckoutThread | undefined,
) =>
  decodeReviewFlowsDocument({
    flows: [
      {
        name: "Normal",
        when: "Most changes.",
        default: true,
        steps: [
          [{ kind: "build", modelRole: "default" }],
          [{ kind: "role-check", name: "Diff review", modelRole: "slow" }],
          [{ kind: "lead-check", name: "Sign off" }],
        ],
      },
    ],
    otherChecks: [],
    ...(useFlowsIn === undefined ? {} : { useFlowsIn }),
  });

type HelperModels = Pick<
  NativeHarnessRoutingSettings,
  "helpersOfStartedThreads" | "helperModelsPerThread"
>;

function sources(input: {
  readonly document?: ReviewFlowsDocument;
  readonly helperModels?: HelperModels;
  readonly byProject?: ReviewFlowsByProject;
}): ReviewFlowsBlockSources {
  return {
    document: () => input.document ?? flowsIn(THREAD_PROTOCOL.everyCheckoutThread),
    modelRoles: () => modelRoles,
    helperAgents: () => true,
    byProject: () => input.byProject,
    ...(input.helperModels === undefined
      ? {}
      : { helperModels: () => input.helperModels as HelperModels }),
  };
}

const settingsRoles: HelperModels = { helpersOfStartedThreads: "model-roles" };
const settingsThreadModel: HelperModels = { helpersOfStartedThreads: "thread-model" };
const perThread = (settings: HelperModels): HelperModels => ({
  ...settings,
  helperModelsPerThread: true,
});
const started = (helperModel?: ThreadHelperModel) => ({
  projectId: PROJECT,
  worker: false,
  ...(helperModel === undefined ? {} : { helperModel }),
});
const pickedModel: ThreadHelperModel = {
  kind: "model",
  providerInstanceId: PROVIDER as never,
  modelId: "b" as never,
};

describe("the review flows block for a checkout thread a person started", () => {
  it("sends the ordinary block where flows are for every checkout thread and Settings routes agents by model roles", () => {
    const block = reviewFlowsBlockFor(sources({ helperModels: settingsRoles }), started(), false);
    expect(block?.kind).toBe("review-flows");
    expect(block?.text).toContain("Say which flow you chose.");
    expect(block?.text).toContain("Build is your own work in this thread.");
    expect(block?.text).toContain('A stage marked "you" is your own check.');
    expect(block?.text).toContain("Normal (default): Most changes.");
    expect(block?.text).toContain("1. Build\n");
    expect(block?.text).toContain("Diff review [Reviewer, modelRole slow]");
    expect(block?.text).toContain("Sign off [you]");
    expect(block?.text).not.toContain("octant_threads start");
    expect(block?.text).not.toContain("Your coordinator chose");
  });

  it("sends none where flows are for coordinator threads, whatever the thread's agents run on", () => {
    for (const document of [flowsIn(undefined), flowsIn("coordinator-threads")]) {
      expect(
        reviewFlowsBlockFor(sources({ document, helperModels: settingsRoles }), started(), false),
      ).toBeUndefined();
      expect(
        reviewFlowsBlockFor(
          sources({ document, helperModels: perThread(settingsThreadModel) }),
          started({ kind: "model-roles" }),
          false,
        ),
      ).toBeUndefined();
    }
  });

  it("sends none while the thread's agents run on the thread's model", () => {
    expect(
      reviewFlowsBlockFor(sources({ helperModels: settingsThreadModel }), started(), false),
    ).toBeUndefined();
    expect(reviewFlowsBlockFor(sources({ helperModels: {} }), started(), false)).toBeUndefined();
  });

  it("follows the thread's own choice while the switch is on", () => {
    const on = sources({ helperModels: perThread(settingsThreadModel) });
    expect(reviewFlowsBlockFor(on, started({ kind: "model-roles" }), false)).toBeDefined();
    expect(reviewFlowsBlockFor(on, started({ kind: "thread-model" }), false)).toBeUndefined();
    expect(reviewFlowsBlockFor(on, started(pickedModel), false)).toBeUndefined();
    expect(reviewFlowsBlockFor(on, started(), false)).toBeUndefined();

    const overRoles = sources({ helperModels: perThread(settingsRoles) });
    expect(reviewFlowsBlockFor(overRoles, started(), false)).toBeDefined();
    expect(
      reviewFlowsBlockFor(overRoles, started({ kind: "thread-model" }), false),
    ).toBeUndefined();
    expect(reviewFlowsBlockFor(overRoles, started(pickedModel), false)).toBeUndefined();
  });

  it("does not read a stored choice while the switch is off", () => {
    expect(
      reviewFlowsBlockFor(
        sources({ helperModels: settingsThreadModel }),
        started({ kind: "model-roles" }),
        false,
      ),
    ).toBeUndefined();
    expect(
      reviewFlowsBlockFor(
        sources({ helperModels: settingsRoles }),
        started({ kind: "thread-model" }),
        false,
      ),
    ).toBeDefined();
  });

  it("sends none in a Project whose Review flows is Off, and leaves other Projects theirs", () => {
    const off = sources({
      helperModels: settingsRoles,
      byProject: { [PROJECT]: "off" } as ReviewFlowsByProject,
    });
    expect(reviewFlowsBlockFor(off, started(), false)).toBeUndefined();
    expect(
      reviewFlowsBlockFor(off, { projectId: OTHER_PROJECT, worker: false }, false),
    ).toBeDefined();
  });

  it("sends none where the person's choices in Model roles are not known", () => {
    expect(reviewFlowsBlockFor(sources({}), started(), false)).toBeUndefined();
  });

  it("keeps a coordinator's block and a worker's, and gives a worker with no flow none", () => {
    const every = sources({ helperModels: settingsRoles });
    const coordinator = reviewFlowsBlockFor(every, { projectId: PROJECT }, true);
    expect(coordinator?.text).toContain("Pass the flow's name to octant_threads start as flow");
    expect(coordinator?.text).not.toContain("Say which flow you chose.");

    const worker = reviewFlowsBlockFor(
      every,
      { projectId: PROJECT, worker: true, coordinatorFlow: "Normal" },
      false,
    );
    expect(worker?.text).toContain('Your coordinator chose the flow "Normal" for this task.');
    expect(worker?.text).not.toContain("Say which flow you chose.");

    expect(reviewFlowsBlockFor(every, { projectId: PROJECT, worker: true }, false)).toBeUndefined();
    expect(
      reviewFlowsBlockFor(
        sources({ helperModels: perThread(settingsRoles) }),
        { projectId: PROJECT, worker: true, helperModel: { kind: "model-roles" } },
        false,
      ),
    ).toBeUndefined();
  });
});

describe("the turns a review flows block is built for", () => {
  const named = (path: string) => relative(SOURCE_ROOT, path).replaceAll("\\", "/");

  it("is built by the checkout runtime alone", () => {
    const builders = sourceModules(SOURCE_ROOT)
      .filter((path) => /\breviewFlowsBlockFor\(/.test(readFileSync(path, "utf8")))
      .map(named)
      .sort();
    expect(builders).toEqual(["reviewFlows/reviewFlowsBlock.ts", "wiring/checkoutRuntime.ts"]);
  });

  it("is never read by a turn without checkout access", () => {
    const withoutCheckout = sourceModules(SOURCE_ROOT).filter((path) =>
      /^folder(?:less)?\/|^(?:wiring\/)?folder(?:less)?[A-Z.]/.test(named(path)),
    );
    expect(withoutCheckout.length).toBeGreaterThan(50);
    expect(
      withoutCheckout
        .filter((path) => /reviewFlows|review-flows/i.test(readFileSync(path, "utf8")))
        .map(named),
    ).toEqual([]);
  });
});
