import { describe, expect, it } from "vitest";
import {
  decodeNativeHarnessSlotCandidate,
  decodeUtcTimestamp,
  type NativeHarnessRoutingConfiguration,
} from "@octant/contracts";
import {
  modelRolesRouteHelpers,
  nativeHarnessJobForRole,
  nativeHarnessSlotIdForJob,
  resolveNativeHarnessRoute,
} from "./nativeHarnessRoutingPolicy";

const host = "00000000-0000-4000-8000-0000000000aa";
const now = decodeUtcTimestamp("2026-09-05T12:00:00.000Z");
const later = decodeUtcTimestamp("2026-09-05T12:05:00.000Z");
const big = decodeNativeHarnessSlotCandidate({
  hostId: host,
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "big",
});
const small = decodeNativeHarnessSlotCandidate({
  hostId: host,
  providerInstanceId: "00000000-0000-4000-8000-000000000002",
  modelId: "small",
});
const spare = decodeNativeHarnessSlotCandidate({
  hostId: host,
  providerInstanceId: "00000000-0000-4000-8000-000000000003",
  modelId: "spare",
});

const configured: NativeHarnessRoutingConfiguration = {
  slots: [
    { id: "default" as never, candidates: [big, spare] },
    { id: "task" as never, candidates: [small] },
  ],
  jobSlots: [],
};
const allReady = () => ({ ready: true });

describe("native harness route resolution", () => {
  it("maps a child's role onto the job the harness routes", () => {
    expect(nativeHarnessJobForRole("research")).toBe("researcher");
    expect(nativeHarnessJobForRole("implementation")).toBe("implementer");
    expect(nativeHarnessJobForRole("review")).toBe("reviewer");
  });

  it("routes a helper by model roles on the coordinator side always, and in a thread a person starts only when they chose that", () => {
    for (const helpersOfStartedThreads of [undefined, "thread-model", "model-roles"] as const)
      expect(modelRolesRouteHelpers({ coordinatorSide: true, helpersOfStartedThreads })).toBe(true);
    expect(
      modelRolesRouteHelpers({ coordinatorSide: false, helpersOfStartedThreads: undefined }),
    ).toBe(false);
    expect(
      modelRolesRouteHelpers({ coordinatorSide: false, helpersOfStartedThreads: "thread-model" }),
    ).toBe(false);
    expect(
      modelRolesRouteHelpers({ coordinatorSide: false, helpersOfStartedThreads: "model-roles" }),
    ).toBe(true);
  });

  it("names the role a job is bound to: the Project's binding, else the host's, else the default", () => {
    expect(nativeHarnessSlotIdForJob({ job: "researcher", host: configured })).toBe("task");
    expect(
      nativeHarnessSlotIdForJob({
        job: "researcher",
        host: { slots: [], jobSlots: [{ job: "researcher", slotId: "slow" as never }] },
      }),
    ).toBe("slow");
    expect(
      nativeHarnessSlotIdForJob({
        job: "researcher",
        host: { slots: [], jobSlots: [{ job: "researcher", slotId: "slow" as never }] },
        project: { slots: [], jobSlots: [{ job: "researcher", slotId: "deep" as never }] },
      }),
    ).toBe("deep");
    expect(nativeHarnessSlotIdForJob({ job: "advisor", host: configured })).toBe("advisor");
  });

  it("sends a researcher to the task slot's primary and the lead to default", () => {
    const researcher = resolveNativeHarnessRoute({
      job: "researcher",
      host: configured,
      facts: allReady,
      now,
    });
    expect(researcher).toMatchObject({ kind: "primary", slotId: "task", candidate: small });
    const lead = resolveNativeHarnessRoute({ job: "lead", host: configured, facts: allReady, now });
    expect(lead).toMatchObject({ kind: "primary", slotId: "default", candidate: big });
  });

  it("warns and routes to default when a job's slot is not configured", () => {
    const decision = resolveNativeHarnessRoute({
      job: "reviewer",
      host: configured,
      facts: allReady,
      now,
    });
    expect(decision).toMatchObject({
      kind: "unconfigured-slot",
      requestedSlotId: "slow",
      slotId: "default",
      candidate: big,
    });
  });

  it("leaves the advisor off until a model is chosen for it, even with a main model set", () => {
    const decision = resolveNativeHarnessRoute({
      job: "advisor",
      host: configured,
      facts: allReady,
      now,
    });
    expect(decision).toMatchObject({
      kind: "unroutable",
      slotId: "advisor",
      reason: "slot-empty",
      rejected: [],
    });
    const chosen = resolveNativeHarnessRoute({
      job: "advisor",
      host: {
        ...configured,
        slots: [...configured.slots, { id: "advisor" as never, candidates: [small] }],
      },
      facts: allReady,
      now,
    });
    expect(chosen).toMatchObject({ kind: "primary", slotId: "advisor", candidate: small });
  });

  it("reads no image on the Builder's model when Sees images has no model", () => {
    const decision = resolveNativeHarnessRoute({
      job: "image-understanding",
      host: configured,
      facts: allReady,
      now,
    });
    expect(decision).toMatchObject({ kind: "unroutable", slotId: "vision", reason: "slot-empty" });
  });

  it("lets a Project's Sees images list beat Settings and walks past a refused model with its reason", () => {
    const vision = {
      slots: [...configured.slots, { id: "vision" as never, candidates: [big] }],
      jobSlots: [],
    };
    const project = {
      slots: [{ id: "vision" as never, candidates: [small, spare] }],
      jobSlots: [],
    };
    const decision = resolveNativeHarnessRoute({
      job: "image-understanding",
      host: vision,
      project,
      facts: (candidate) =>
        candidate === small ? { ready: true, refusals: ["project-incompatible"] } : { ready: true },
      now,
    });
    expect(decision).toMatchObject({
      kind: "failure-fallback",
      slotId: "vision",
      candidate: spare,
      rejected: [{ candidate: small, reasons: ["project-incompatible"] }],
    });
    const none = resolveNativeHarnessRoute({
      job: "image-understanding",
      host: vision,
      project,
      facts: () => ({ ready: true, refusals: ["capability-incompatible"] }),
      now,
    });
    expect(none).toMatchObject({ kind: "unroutable", reason: "no-eligible-candidate" });
    expect(none.rejected.map((entry) => entry.reasons)).toEqual([
      ["capability-incompatible"],
      ["capability-incompatible"],
    ]);
  });

  it("steps to the next ready candidate while the primary cools down, and says why", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: configured,
      facts: (candidate) =>
        candidate.modelId === "big"
          ? { ready: true, coolingDown: { reason: "rate-limited", until: later } }
          : { ready: true },
      now,
    });
    expect(decision).toMatchObject({
      kind: "failure-fallback",
      candidate: spare,
      from: big,
      reason: "rate-limited",
      cooldownUntil: later,
    });
    expect(decision.rejected).toEqual([{ candidate: big, reasons: ["provider-not-ready"] }]);
  });

  it("prefers a Project's own slot over the host's", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: configured,
      project: { slots: [{ id: "default" as never, candidates: [small] }], jobSlots: [] },
      facts: allReady,
      now,
    });
    expect(decision).toMatchObject({ kind: "primary", candidate: small });
  });

  it("uses a Project's model for the role it chose and Settings for every other role", () => {
    const project: NativeHarnessRoutingConfiguration = {
      slots: [{ id: "task" as never, candidates: [spare] }],
      jobSlots: [],
    };
    const resolve = (job: "lead" | "researcher") =>
      resolveNativeHarnessRoute({ job, host: configured, project, facts: allReady, now });
    // Scout (task) is the Project's own; Builder (default) is still Settings'.
    expect(resolve("researcher")).toMatchObject({ kind: "primary", candidate: spare });
    expect(resolve("lead")).toMatchObject({ kind: "primary", candidate: big });
  });

  it("walks a role a helper named in place of the role its job is bound to, the Project's list for it first, and names it in the decision", () => {
    const reviewerRoles: NativeHarnessRoutingConfiguration = {
      slots: [...configured.slots, { id: "slow" as never, candidates: [spare, big] }],
      jobSlots: [],
    };
    const named = (project?: NativeHarnessRoutingConfiguration, spareReady = true) =>
      resolveNativeHarnessRoute({
        // A research helper's job is bound to Scout (task), which holds `small`.
        job: "researcher",
        modelRole: "slow" as never,
        host: reviewerRoles,
        ...(project === undefined ? {} : { project }),
        facts: (candidate) => ({ ready: spareReady || candidate !== spare }),
        now,
      });
    expect(named()).toMatchObject({
      kind: "primary",
      job: "researcher",
      slotId: "slow",
      candidate: spare,
    });
    expect(
      named({ slots: [{ id: "slow" as never, candidates: [small] }], jobSlots: [] }),
    ).toMatchObject({ kind: "primary", slotId: "slow", candidate: small });
    expect(named(undefined, false)).toMatchObject({
      kind: "failure-fallback",
      slotId: "slow",
      from: spare,
      candidate: big,
    });
  });

  it("resolves a named role with no models as an unconfigured role, and keeps its Ask before using", () => {
    expect(
      resolveNativeHarnessRoute({
        job: "researcher",
        modelRole: "deep" as never,
        host: configured,
        facts: allReady,
        now,
      }),
    ).toMatchObject({
      kind: "unconfigured-slot",
      requestedSlotId: "deep",
      slotId: "default",
      candidate: big,
    });
    expect(
      resolveNativeHarnessRoute({
        job: "researcher",
        modelRole: "slow" as never,
        host: {
          slots: [{ id: "slow" as never, candidates: [big], askBeforeUsing: true }],
          jobSlots: [],
        },
        facts: allReady,
        now,
      }),
    ).toMatchObject({ kind: "unroutable", slotId: "slow", reason: "approval-required" });
  });

  it("refuses with every rejection listed when no candidate is ready", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: configured,
      facts: () => ({ ready: false }),
      now,
    });
    expect(decision.kind).toBe("unroutable");
    expect(decision.rejected).toHaveLength(2);
  });

  it("refuses the whole slot while its circuit breaker is open", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: configured,
      facts: allReady,
      circuitOpen: () => true,
      now,
    });
    expect(decision).toMatchObject({ kind: "unroutable", reason: "circuit-open" });
  });

  it("reports an empty configuration as unroutable rather than inventing a vendor", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: { slots: [], jobSlots: [] },
      facts: allReady,
      now,
    });
    expect(decision).toMatchObject({ kind: "unroutable", reason: "slot-empty" });
  });

  it("steps past a model the harness cannot run and records why", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: configured,
      facts: (candidate) => ({ ready: true, harnessRunnable: candidate !== big }),
      now,
    });
    expect(decision).toMatchObject({ kind: "failure-fallback", candidate: spare });
    expect(decision.rejected).toEqual([{ candidate: big, reasons: ["not-harness-runnable"] }]);
  });

  it("never runs a role whose every model is outside the harness", () => {
    const decision = resolveNativeHarnessRoute({
      job: "lead",
      host: configured,
      facts: () => ({ ready: true, harnessRunnable: false }),
      now,
    });
    expect(decision).toMatchObject({ kind: "unroutable", reason: "no-eligible-candidate" });
    expect(decision.rejected.every((entry) => entry.reasons.includes("not-harness-runnable"))).toBe(
      true,
    );
  });

  it("refuses a role marked askBeforeUsing until confirmed, and admits it once confirmed", () => {
    const gated = {
      slots: [{ id: "default" as never, candidates: [big, spare], askBeforeUsing: true }],
      jobSlots: [],
    };
    expect(
      resolveNativeHarnessRoute({
        job: "lead",
        host: gated,
        facts: allReady,
        now,
      }),
    ).toMatchObject({ kind: "unroutable", slotId: "default", reason: "approval-required" });
    expect(
      resolveNativeHarnessRoute({
        job: "lead",
        host: gated,
        facts: allReady,
        approved: true,
        now,
      }),
    ).toMatchObject({ kind: "primary", slotId: "default", candidate: big });
  });

  it("does not walk onto fallback models when continueOnFallback is off", () => {
    const noFallback = {
      slots: [{ id: "default" as never, candidates: [big, spare], continueOnFallback: false }],
      jobSlots: [],
    };
    // Primary ready still runs normally.
    expect(
      resolveNativeHarnessRoute({
        job: "lead",
        host: noFallback,
        facts: allReady,
        now,
      }),
    ).toMatchObject({ kind: "primary", slotId: "default", candidate: big });
    // Primary unavailable refuses with fallback-disabled rather than stepping to spare.
    const refused = resolveNativeHarnessRoute({
      job: "lead",
      host: noFallback,
      facts: (candidate) => ({ ready: candidate !== big }),
      now,
    });
    expect(refused).toMatchObject({
      kind: "unroutable",
      slotId: "default",
      reason: "fallback-disabled",
    });
    expect(refused.rejected).toEqual([{ candidate: big, reasons: ["provider-not-ready"] }]);
    // Explicit fallback-only resolution also refuses when continueOnFallback is off.
    expect(
      resolveNativeHarnessRoute({
        job: "lead",
        host: noFallback,
        facts: allReady,
        fallbackOnly: true,
        now,
      }),
    ).toMatchObject({
      kind: "unroutable",
      slotId: "default",
      reason: "fallback-disabled",
    });
  });
});
