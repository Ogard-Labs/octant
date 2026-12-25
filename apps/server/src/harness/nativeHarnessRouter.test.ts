import { describe, expect, it } from "vitest";
import {
  decodeNativeHarnessSlotCandidate,
  decodeUtcTimestamp,
  DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessRoutingSettings,
} from "@octant/contracts";
import { NativeHarnessRouter } from "./nativeHarnessRouter";

const host = "00000000-0000-4000-8000-0000000000aa";
const big = decodeNativeHarnessSlotCandidate({
  hostId: host,
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "big",
});
const spare = decodeNativeHarnessSlotCandidate({
  hostId: host,
  providerInstanceId: "00000000-0000-4000-8000-000000000002",
  modelId: "spare",
});

function router(now: () => number) {
  const settings: NativeHarnessRoutingSettings = {
    configuration: {
      slots: [{ id: "default" as never, candidates: [big, spare] }],
      jobSlots: [],
    },
    version: 1 as never,
    updatedAt: "2026-09-05T12:00:00.000Z" as never,
  };
  return new NativeHarnessRouter({
    store: { host: () => settings, projectOverride: () => undefined },
    isReady: () => true,
    now,
  });
}

describe("native harness router", () => {
  it("skips a model outside the harness, journals why, and never routes to it", () => {
    const settings: NativeHarnessRoutingSettings = {
      configuration: {
        slots: [{ id: "default" as never, candidates: [big, spare] }],
        jobSlots: [],
      },
      version: 1 as never,
      updatedAt: "2026-09-05T12:00:00.000Z" as never,
    };
    const subject = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => true,
      canRunInHarness: (candidate) => candidate.modelId === spare.modelId,
    });
    const decision = subject.resolve({ job: "implementer" });
    expect(decision).toMatchObject({ kind: "failure-fallback", candidate: spare });
    expect(decision.rejected).toEqual([{ candidate: big, reasons: ["not-harness-runnable"] }]);
    const none = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => true,
      canRunInHarness: () => false,
    });
    expect(none.resolve({ job: "implementer" })).toMatchObject({ kind: "unroutable" });
  });

  it("only inherits an offered parent while its cooldown and the empty slot's breaker allow it", () => {
    let clock = 1_000_000;
    const subject = new NativeHarnessRouter({
      store: {
        host: () => ({
          ...DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
          updatedAt: decodeUtcTimestamp("2026-10-03T10:00:00.000Z"),
        }),
        projectOverride: () => undefined,
      },
      isReady: () => true,
      now: () => clock,
    });
    expect(subject.resolve({ job: "researcher" })).toMatchObject({
      kind: "unroutable",
      reason: "slot-empty",
    });
    const input = { job: "researcher", inheritParent: big } as const;
    expect(subject.resolve(input)).toMatchObject({ kind: "inherited-parent", candidate: big });
    subject.reportFailure({
      slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
      candidate: big,
      reason: "rate-limited",
      retryAfterMs: 1_000,
    });
    expect(subject.resolve(input)).toMatchObject({
      kind: "unroutable",
      reason: "no-eligible-candidate",
      rejected: [{ candidate: big }],
    });
    clock += 1_001;
    expect(subject.resolve(input)).toMatchObject({ kind: "inherited-parent", candidate: big });
    for (let index = 0; index < 4; index += 1)
      subject.reportFailure({
        slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
        candidate: big,
        reason: "server-error",
      });
    expect(subject.resolve(input)).toMatchObject({ kind: "unroutable", reason: "circuit-open" });
  });

  it("refuses to inherit a parent model that cannot run in the harness", () => {
    const subject = new NativeHarnessRouter({
      store: {
        host: () => ({
          ...DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
          updatedAt: decodeUtcTimestamp("2026-10-03T10:00:00.000Z"),
        }),
        projectOverride: () => undefined,
      },
      isReady: () => true,
      canRunInHarness: () => false,
    });
    expect(subject.resolve({ job: "researcher", inheritParent: big })).toMatchObject({
      kind: "unroutable",
      reason: "no-eligible-candidate",
      rejected: [{ candidate: big, reasons: ["not-harness-runnable"] }],
    });
  });

  it("routes a caller that runs the model on its own runtime to any provider's model, by that caller's judgment", () => {
    const settings: NativeHarnessRoutingSettings = {
      configuration: {
        slots: [{ id: "default" as never, candidates: [big, spare] }],
        jobSlots: [],
      },
      version: 1 as never,
      updatedAt: "2026-09-05T12:00:00.000Z" as never,
    };
    // Nothing here is a model the harness could run or call itself.
    const subject = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => false,
      canRunInHarness: () => false,
      now: () => 1_000_000,
    });
    expect(
      subject.resolve({ job: "implementer", ownRuntime: { refusals: () => [] } }),
    ).toMatchObject({ kind: "primary", candidate: big, rejected: [] });
    const decision = subject.resolve({
      job: "implementer",
      ownRuntime: {
        refusals: (candidate) =>
          candidate.modelId === big.modelId ? ["project-incompatible"] : [],
      },
    });
    expect(decision).toMatchObject({ kind: "failure-fallback", candidate: spare, from: big });
    expect(decision.rejected).toEqual([{ candidate: big, reasons: ["project-incompatible"] }]);
    // A recent failure still keeps a model out of that caller's walk.
    subject.reportFailure({ slotId: "default" as never, candidate: big, reason: "rate-limited" });
    expect(
      subject.resolve({ job: "implementer", ownRuntime: { refusals: () => [] } }),
    ).toMatchObject({
      kind: "failure-fallback",
      candidate: spare,
      rejected: [{ candidate: big, reasons: ["provider-not-ready"] }],
    });
    expect(subject.resolve({ job: "implementer" })).toMatchObject({ kind: "unroutable" });
  });

  it("walks the role a caller names in place of its job's role, with that role's own cooldowns and breaker, and its parent only where neither it nor Builder has models", () => {
    let clock = 1_000_000;
    const settings: NativeHarnessRoutingSettings = {
      configuration: {
        slots: [
          { id: "default" as never, candidates: [big] },
          { id: "slow" as never, candidates: [spare, big] },
        ],
        jobSlots: [],
      },
      version: 1 as never,
      updatedAt: "2026-09-05T12:00:00.000Z" as never,
    };
    const subject = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => false,
      canRunInHarness: () => false,
      now: () => clock,
    });
    const reviewer = NATIVE_HARNESS_BUILT_IN_SLOTS.slow;
    const named = {
      job: "implementer",
      modelRole: reviewer,
      inheritParent: big,
      ownRuntime: { refusals: () => [] },
    } as const;
    // An implementer's own role is Builder, whose main model is `big`.
    expect(subject.resolve(named)).toMatchObject({
      kind: "primary",
      job: "implementer",
      slotId: "slow",
      candidate: spare,
    });
    subject.reportFailure({ slotId: reviewer, candidate: spare, reason: "rate-limited" });
    expect(subject.resolve(named)).toMatchObject({
      kind: "failure-fallback",
      slotId: "slow",
      from: spare,
      candidate: big,
    });
    for (let index = 0; index < 4; index += 1)
      subject.reportFailure({ slotId: reviewer, candidate: spare, reason: "server-error" });
    // The named role's breaker is open: its parent is no way around it.
    expect(subject.resolve(named)).toMatchObject({
      kind: "unroutable",
      slotId: "slow",
      reason: "circuit-open",
    });
    // Builder's own breaker is untouched.
    expect(
      subject.resolve({ ...named, modelRole: NATIVE_HARNESS_BUILT_IN_SLOTS.default }),
    ).toMatchObject({ kind: "primary", slotId: "default", candidate: big });
    clock += 120_000;
    // A named role with no models of its own uses Builder's list.
    expect(
      subject.resolve({ ...named, modelRole: NATIVE_HARNESS_BUILT_IN_SLOTS.deep }),
    ).toMatchObject({ kind: "unconfigured-slot", requestedSlotId: "deep", slotId: "default" });

    const empty = new NativeHarnessRouter({
      store: {
        host: () => ({
          ...DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
          updatedAt: decodeUtcTimestamp("2026-10-03T10:00:00.000Z"),
        }),
        projectOverride: () => undefined,
      },
      isReady: () => false,
    });
    expect(empty.resolve(named)).toMatchObject({
      kind: "inherited-parent",
      requestedSlotId: "slow",
      candidate: big,
    });
  });

  it("lets a caller that runs the model on its own runtime inherit a parent on any provider, or refuses it with that caller's reason", () => {
    const subject = new NativeHarnessRouter({
      store: {
        host: () => ({
          ...DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
          updatedAt: decodeUtcTimestamp("2026-10-03T10:00:00.000Z"),
        }),
        projectOverride: () => undefined,
      },
      isReady: () => false,
      canRunInHarness: () => false,
    });
    expect(
      subject.resolve({
        job: "researcher",
        inheritParent: big,
        ownRuntime: { refusals: () => [] },
      }),
    ).toMatchObject({ kind: "inherited-parent", candidate: big, rejected: [] });
    expect(
      subject.resolve({
        job: "researcher",
        inheritParent: big,
        ownRuntime: { refusals: () => ["capability-incompatible"] },
      }),
    ).toMatchObject({
      kind: "unroutable",
      reason: "no-eligible-candidate",
      rejected: [{ candidate: big, reasons: ["capability-incompatible"] }],
    });
  });

  it("gives a caller that asks for its parent alone that parent, whatever the role lists, asks or has tripped", () => {
    let clock = 1_000_000;
    const thread = decodeNativeHarnessSlotCandidate({
      hostId: host,
      providerInstanceId: "00000000-0000-4000-8000-000000000003",
      modelId: "thread",
    });
    const settings: NativeHarnessRoutingSettings = {
      configuration: {
        slots: [
          {
            id: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
            candidates: [big, spare],
            askBeforeUsing: true,
          },
        ],
        jobSlots: DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS.configuration.jobSlots,
      },
      version: 1 as never,
      updatedAt: "2026-09-05T12:00:00.000Z" as never,
    };
    const subject = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => false,
      canRunInHarness: () => false,
      now: () => clock,
    });
    const input = {
      job: "researcher",
      inheritParent: thread,
      parentOnly: true,
      ownRuntime: { refusals: () => [] },
    } as const;
    expect(subject.resolve(input)).toEqual({
      kind: "inherited-parent",
      job: "researcher",
      requestedSlotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
      candidate: thread,
      rejected: [],
      decidedAt: decodeUtcTimestamp(new Date(clock).toISOString()),
    });
    // The role's breaker is the role's: it chose nothing here.
    for (let index = 0; index < 5; index += 1)
      subject.reportFailure({
        slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
        candidate: big,
        reason: "server-error",
      });
    expect(subject.resolve({ job: "researcher", approved: true })).toMatchObject({
      kind: "unroutable",
      reason: "circuit-open",
    });
    expect(subject.resolve(input)).toMatchObject({ kind: "inherited-parent", candidate: thread });
    // The parent is still judged as that caller judges a named model.
    expect(
      subject.resolve({ ...input, ownRuntime: { refusals: () => ["project-incompatible"] } }),
    ).toEqual({
      kind: "unroutable",
      job: "researcher",
      slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
      reason: "no-eligible-candidate",
      rejected: [{ candidate: thread, reasons: ["project-incompatible"] }],
      decidedAt: decodeUtcTimestamp(new Date(clock).toISOString()),
    });
    // Its own recent failure keeps it out until the cooldown ends.
    subject.reportFailure({
      slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.default,
      candidate: thread,
      reason: "rate-limited",
      retryAfterMs: 1_000,
    });
    expect(subject.resolve(input)).toMatchObject({
      kind: "unroutable",
      reason: "no-eligible-candidate",
      rejected: [{ candidate: thread, reasons: ["provider-not-ready"] }],
    });
    clock += 1_001;
    expect(subject.resolve(input)).toMatchObject({ kind: "inherited-parent", candidate: thread });
    // With no parent offered, nothing can run the call: no role stands in.
    expect(subject.resolve({ job: "researcher", parentOnly: true })).toMatchObject({
      kind: "unroutable",
      slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.task,
      reason: "slot-empty",
      rejected: [],
    });
  });

  it("keeps the Advisor and a summary on their roles whatever the person chose for helpers of the threads they start", () => {
    for (const helpersOfStartedThreads of [undefined, "thread-model", "model-roles"] as const) {
      const settings: NativeHarnessRoutingSettings = {
        configuration: {
          slots: [
            { id: NATIVE_HARNESS_BUILT_IN_SLOTS.advisor, candidates: [big] },
            { id: NATIVE_HARNESS_BUILT_IN_SLOTS.smol, candidates: [spare] },
          ],
          jobSlots: DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS.configuration.jobSlots,
        },
        ...(helpersOfStartedThreads === undefined ? {} : { helpersOfStartedThreads }),
        version: 1 as never,
        updatedAt: "2026-09-05T12:00:00.000Z" as never,
      };
      const subject = new NativeHarnessRouter({
        store: { host: () => settings, projectOverride: () => undefined },
        isReady: () => true,
      });
      expect(subject.resolve({ job: "advisor" })).toMatchObject({
        kind: "primary",
        slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.advisor,
        candidate: big,
      });
      expect(subject.resolve({ job: "summary" })).toMatchObject({
        kind: "primary",
        slotId: NATIVE_HARNESS_BUILT_IN_SLOTS.smol,
        candidate: spare,
      });
    }
  });

  it("keeps stepping past a model the harness cannot run for the Advisor and for a thread continuing on a fallback", () => {
    const settings: NativeHarnessRoutingSettings = {
      configuration: {
        slots: [
          { id: "default" as never, candidates: [big, spare] },
          { id: "advisor" as never, candidates: [big, spare] },
        ],
        jobSlots: [],
      },
      version: 1 as never,
      updatedAt: "2026-09-05T12:00:00.000Z" as never,
    };
    const subject = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => true,
      canRunInHarness: (candidate) => candidate.modelId === spare.modelId,
    });
    for (const input of [{ job: "advisor" }, { job: "lead", fallbackOnly: true }] as const) {
      const decision = subject.resolve(input);
      expect(decision).toMatchObject({ kind: "failure-fallback", candidate: spare });
      expect(decision.rejected).toEqual([{ candidate: big, reasons: ["not-harness-runnable"] }]);
    }
  });

  it("steps around a candidate that just failed and reverts once its cooldown expires", () => {
    let clock = 1_000_000;
    const subject = router(() => clock);
    expect(subject.resolve({ job: "lead" })).toMatchObject({ kind: "primary", candidate: big });
    subject.reportFailure({
      slotId: "default" as never,
      candidate: big,
      reason: "rate-limited",
      retryAfterMs: 30_000,
    });
    expect(subject.resolve({ job: "lead" })).toMatchObject({
      kind: "failure-fallback",
      candidate: spare,
      from: big,
      reason: "rate-limited",
    });
    clock += 31_000;
    expect(subject.resolve({ job: "lead" })).toMatchObject({ kind: "primary", candidate: big });
  });

  it("uses only configured fallbacks allowed by the calling parent's policy", () => {
    const subject = router(() => 1_000_000);
    expect(
      subject.resolve({
        job: "implementer",
        ownRuntime: {
          refusals: (candidate) =>
            candidate.modelId === spare.modelId ? [] : ["project-incompatible"],
        },
      }),
    ).toMatchObject({ kind: "failure-fallback", candidate: spare });
    expect(
      subject.resolve({
        job: "implementer",
        ownRuntime: { refusals: () => ["project-incompatible"] },
      }),
    ).toMatchObject({ kind: "unroutable", reason: "no-eligible-candidate" });
    expect(subject.resolve({ job: "implementer" })).toMatchObject({
      kind: "primary",
      candidate: big,
    });
  });

  it("opens the slot's breaker after repeated failures so a tight loop cannot burn the chain", () => {
    let clock = 1_000_000;
    const subject = router(() => clock);
    for (let index = 0; index < 5; index += 1) {
      subject.reportFailure({
        slotId: "default" as never,
        candidate: index % 2 === 0 ? big : spare,
        reason: "server-error",
      });
      clock += 100;
    }
    expect(subject.resolve({ job: "lead" })).toMatchObject({
      kind: "unroutable",
      reason: "circuit-open",
    });
    clock += 61_000;
    expect(subject.resolve({ job: "lead" }).kind).not.toBe("unroutable");
  });

  it("honors askBeforeUsing without escaping to parent and stops at the primary when continueOnFallback is off", () => {
    const settings: NativeHarnessRoutingSettings = {
      configuration: {
        slots: [
          {
            id: "default" as never,
            candidates: [big, spare],
            askBeforeUsing: true,
            continueOnFallback: false,
          },
        ],
        jobSlots: [],
      },
      version: 1 as never,
      updatedAt: "2026-09-05T12:00:00.000Z" as never,
    };
    const subject = new NativeHarnessRouter({
      store: { host: () => settings, projectOverride: () => undefined },
      isReady: () => true,
      now: () => 1_000_000,
    });
    expect(subject.resolve({ job: "implementer", inheritParent: spare })).toMatchObject({
      kind: "unroutable",
      reason: "approval-required",
    });
    expect(subject.resolve({ job: "implementer", approved: true })).toMatchObject({
      kind: "primary",
      candidate: big,
    });
    subject.reportFailure({
      slotId: "default" as never,
      candidate: big,
      reason: "rate-limited",
    });
    expect(subject.resolve({ job: "implementer", approved: true })).toMatchObject({
      kind: "unroutable",
      reason: "fallback-disabled",
    });
  });
});
