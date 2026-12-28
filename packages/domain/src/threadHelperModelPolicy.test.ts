import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { describe, expect, it } from "vitest";
import type { NativeHarnessRoutingConfiguration, ThreadHelperModel } from "@octant/contracts";
import { MODEL_ROLES_NOT_FOR_HELPERS, modelRolesForHelpers } from "./modelRoleNames";
import { reviewFlowsFramingFor } from "./reviewFlowsPolicy";
import {
  helperModelRolesSetUp,
  helperModelSource,
  sameThreadHelperModel,
  THREAD_HELPER_MODEL_REFUSALS,
  threadHelperModelInForce,
  threadHelperModelOptions,
  threadHelperModelRefusal,
  unnamedHelperModel,
  type HelperModelFacts,
} from "./threadHelperModelPolicy";

const picked = {
  kind: "model",
  providerInstanceId: "60000000-0000-4000-8000-000000000001",
  modelId: "model-b",
  reasoning: "high",
} as ThreadHelperModel & { kind: "model" };

const started: HelperModelFacts = {
  coordinatorSide: false,
  helpersOfStartedThreads: undefined,
  helperModelsPerThread: true,
  threadChoice: undefined,
};

describe("what picks the model of a thread's agent", () => {
  it("puts a named model first, then a named role, then the thread's choice, then Settings", () => {
    const facts: HelperModelFacts = {
      ...started,
      threadChoice: picked,
      helpersOfStartedThreads: "model-roles",
    };
    expect(helperModelSource({ ...facts, named: "model" })).toEqual({ kind: "named-model" });
    expect(helperModelSource({ ...facts, named: "role" })).toEqual({ kind: "named-role" });
    expect(helperModelSource(facts)).toEqual({ kind: "picked-model", model: picked });
    expect(helperModelSource({ ...facts, threadChoice: undefined })).toEqual({
      kind: "model-roles",
    });
    expect(helperModelSource(started)).toEqual({ kind: "thread-model" });
  });

  it("lets each of a thread's choices decide over Settings while the switch is on", () => {
    for (const settings of ["thread-model", "model-roles", undefined] as const) {
      const facts = { ...started, helpersOfStartedThreads: settings };
      expect(unnamedHelperModel({ ...facts, threadChoice: { kind: "thread-model" } })).toEqual({
        kind: "thread-model",
      });
      expect(unnamedHelperModel({ ...facts, threadChoice: { kind: "model-roles" } })).toEqual({
        kind: "model-roles",
      });
      expect(unnamedHelperModel({ ...facts, threadChoice: picked })).toEqual({
        kind: "picked-model",
        model: picked,
      });
    }
  });

  it("keeps a stored choice and does not read it while the switch is off", () => {
    for (const helperModelsPerThread of [false, undefined]) {
      const facts = { ...started, helperModelsPerThread, threadChoice: picked };
      expect(threadHelperModelInForce(facts)).toBeUndefined();
      expect(unnamedHelperModel(facts)).toEqual({ kind: "thread-model" });
      expect(unnamedHelperModel({ ...facts, helpersOfStartedThreads: "model-roles" })).toEqual({
        kind: "model-roles",
      });
    }
    expect(threadHelperModelInForce({ ...started, threadChoice: picked })).toEqual(picked);
  });

  it("never reads a choice on a coordinator or a worker, whose agents follow model roles", () => {
    const facts = { ...started, coordinatorSide: true, threadChoice: picked };
    expect(threadHelperModelInForce(facts)).toBeUndefined();
    expect(unnamedHelperModel(facts)).toEqual({ kind: "model-roles" });
    expect(unnamedHelperModel({ ...facts, threadChoice: { kind: "thread-model" } })).toEqual({
      kind: "model-roles",
    });
  });
});

describe("the choices a thread is offered", () => {
  const slot = (id: string, candidates: number) => ({
    id,
    candidates: Array.from({ length: candidates }, (_, index) => ({
      hostId: "local",
      providerInstanceId: "60000000-0000-4000-8000-000000000001",
      modelId: `model-${String(index)}`,
    })),
  });

  it("offers model roles only once roles are set up", () => {
    expect(threadHelperModelOptions({ rolesSetUp: false })).toEqual([
      "settings",
      "thread-model",
      "model",
    ]);
    expect(threadHelperModelOptions({ rolesSetUp: true })).toEqual([
      "settings",
      "thread-model",
      "model-roles",
      "model",
    ]);
  });

  it("reads roles as set up once a role an agent may name holds a model", () => {
    const none = { slots: [], jobSlots: [] } as unknown as NativeHarnessRoutingConfiguration;
    expect(helperModelRolesSetUp(none)).toBe(false);
    const empty = {
      slots: [slot("default", 0)],
      jobSlots: [],
    } as unknown as NativeHarnessRoutingConfiguration;
    expect(helperModelRolesSetUp(empty)).toBe(false);
    const builder = {
      slots: [slot("default", 1)],
      jobSlots: [],
    } as unknown as NativeHarnessRoutingConfiguration;
    expect(helperModelRolesSetUp(builder)).toBe(true);
  });

  it("counts exactly the roles an agent may name: the person's own, and no role kept for another job", () => {
    const configured = (ids: ReadonlyArray<string>) =>
      ({
        slots: ids.map((id) => slot(id, 1)),
        jobSlots: [],
      }) as unknown as NativeHarnessRoutingConfiguration;
    for (const id of ["task", "quick", "default", "deep", "slow", "security-review"]) {
      expect(modelRolesForHelpers(configured([id])).map((role) => String(role.id))).toContain(id);
      expect(helperModelRolesSetUp(configured([id]))).toBe(true);
    }
    for (const id of MODEL_ROLES_NOT_FOR_HELPERS) {
      expect(modelRolesForHelpers(configured([id])).map((role) => role.id)).not.toContain(id);
      expect(helperModelRolesSetUp(configured([id]))).toBe(false);
    }
    expect(helperModelRolesSetUp(configured(["advisor", "vision", "plan", "smol"]))).toBe(false);
  });
});

describe("who may give a thread a choice", () => {
  const allowed = {
    fromPerson: true,
    coordinator: false,
    worker: false,
    choice: picked as ThreadHelperModel | undefined,
    rolesSetUp: true,
    providerKnown: () => true,
  };

  it("lets a person set each choice and clear it", () => {
    expect(threadHelperModelRefusal(allowed)).toBeUndefined();
    expect(threadHelperModelRefusal({ ...allowed, choice: undefined })).toBeUndefined();
    expect(threadHelperModelRefusal({ ...allowed, choice: { kind: "model-roles" } })).toBe(
      undefined,
    );
  });

  it("refuses anyone but the person, then a coordinator, then a worker", () => {
    expect(threadHelperModelRefusal({ ...allowed, fromPerson: false, coordinator: true })).toBe(
      "not-a-person",
    );
    expect(threadHelperModelRefusal({ ...allowed, coordinator: true, worker: true })).toBe(
      "coordinator",
    );
    expect(threadHelperModelRefusal({ ...allowed, worker: true })).toBe("worker");
    // A coordinator and a worker are refused a clear too: they keep no field.
    expect(threadHelperModelRefusal({ ...allowed, worker: true, choice: undefined })).toBe(
      "worker",
    );
  });

  it("refuses model roles with none set up and a model on an account this computer lacks", () => {
    expect(
      threadHelperModelRefusal({ ...allowed, rolesSetUp: false, choice: { kind: "model-roles" } }),
    ).toBe("roles-not-set-up");
    expect(threadHelperModelRefusal({ ...allowed, providerKnown: () => false })).toBe(
      "provider-unknown",
    );
    for (const message of Object.values(THREAD_HELPER_MODEL_REFUSALS))
      expect(message).toMatch(/\.$/);
  });

  it("reads two choices as the same only when every part matches", () => {
    expect(sameThreadHelperModel(undefined, undefined)).toBe(true);
    expect(sameThreadHelperModel(picked, { ...picked })).toBe(true);
    expect(sameThreadHelperModel(picked, { ...picked, reasoning: "low" })).toBe(false);
    expect(sameThreadHelperModel(picked, undefined)).toBe(false);
    expect(sameThreadHelperModel({ kind: "thread-model" }, { kind: "model-roles" })).toBe(false);
  });
});

describe("which thread reads review flows", () => {
  const ordinary = {
    projectOff: false,
    coordinates: false,
    workerFlow: undefined,
    worker: false,
    useFlowsIn: THREAD_PROTOCOL.everyCheckoutThread,
    helperModels: {
      helpersOfStartedThreads: "model-roles",
      helperModelsPerThread: false,
      threadChoice: undefined,
    },
  } as const;

  it("gives an ordinary checkout thread its block under Every checkout thread while its agents use model roles by Settings", () => {
    expect(reviewFlowsFramingFor(ordinary)).toEqual({ kind: "ordinary-thread" });
  });

  it("gives it the block by its own choice of model roles, with the switch on", () => {
    expect(
      reviewFlowsFramingFor({
        ...ordinary,
        helperModels: {
          helpersOfStartedThreads: "thread-model",
          helperModelsPerThread: true,
          threadChoice: { kind: "model-roles" },
        },
      }),
    ).toEqual({ kind: "ordinary-thread" });
  });

  it("gives it none while its agents use the thread's model or a picked model", () => {
    for (const helperModels of [
      { helpersOfStartedThreads: "thread-model", helperModelsPerThread: false },
      { helpersOfStartedThreads: undefined, helperModelsPerThread: undefined },
      {
        helpersOfStartedThreads: "model-roles",
        helperModelsPerThread: true,
        threadChoice: { kind: "thread-model" },
      },
      { helpersOfStartedThreads: "model-roles", helperModelsPerThread: true, threadChoice: picked },
      // The switch is off, so the thread's own choice of model roles is not read.
      {
        helpersOfStartedThreads: "thread-model",
        helperModelsPerThread: false,
        threadChoice: { kind: "model-roles" },
      },
    ] as const)
      expect(
        reviewFlowsFramingFor({
          ...ordinary,
          helperModels: { threadChoice: undefined, ...helperModels },
        }),
      ).toBeUndefined();
  });

  it("gives it none under Coordinator threads, with the Project's Off, or with nothing known of its agents", () => {
    expect(
      reviewFlowsFramingFor({ ...ordinary, useFlowsIn: "coordinator-threads" }),
    ).toBeUndefined();
    expect(reviewFlowsFramingFor({ ...ordinary, useFlowsIn: undefined })).toBeUndefined();
    expect(reviewFlowsFramingFor({ ...ordinary, projectOff: true })).toBeUndefined();
    expect(reviewFlowsFramingFor({ ...ordinary, helperModels: undefined })).toBeUndefined();
  });

  it("keeps a coordinator's and a worker's own blocks, and gives a worker without a flow none", () => {
    expect(reviewFlowsFramingFor({ ...ordinary, coordinates: true })).toEqual({
      kind: "coordinator",
    });
    expect(reviewFlowsFramingFor({ ...ordinary, worker: true, workerFlow: "Normal" })).toEqual({
      kind: "worker",
      flow: "Normal",
    });
    expect(reviewFlowsFramingFor({ ...ordinary, worker: true })).toBeUndefined();
    // A thread with no ordinary facts reads as before: a coordinator, a worker or nothing.
    expect(
      reviewFlowsFramingFor({ projectOff: false, coordinates: false, workerFlow: undefined }),
    ).toBeUndefined();
  });
});
