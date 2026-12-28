import {
  decodeProviderUsageLimitsSnapshot,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type ProviderUsageLimitsEntry,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  chooseWorkerModel,
  nextWorkerFallback,
  requestedWorkerRole,
  workerModelHandles,
  workerRolesConfigured,
  type WorkerCandidateFacts,
  type WorkerChoiceFacts,
  type WorkerChoiceRequest,
  type WorkerRoles,
} from "./coordinatorWorkerChoicePolicy";
import { builderRoleSetUp } from "./helperModelRoles";
import {
  providerAvailabilityFromFailure,
  usageLimitFromReading,
} from "./providerAvailabilityPolicy";

const host = "00000000-0000-4000-8000-0000000000aa";

function model(provider: string, id: string): NativeHarnessSlotCandidate {
  return { hostId: host, providerInstanceId: provider, modelId: id } as never;
}

const sonnet = model("anthropic", "sonnet");
const opus = model("anthropic", "opus");
const haiku = model("anthropic", "haiku");
const astra = model("openai", "astra");
const glm = model("opencode", "glm");

function slot(
  id: string,
  candidates: ReadonlyArray<NativeHarnessSlotCandidate>,
  flags: Partial<Pick<NativeHarnessSlot, "askBeforeUsing">> = {},
): NativeHarnessSlot {
  return { id: id as never, candidates, ...flags } as NativeHarnessSlot;
}

function roles(
  slots: ReadonlyArray<NativeHarnessSlot>,
  project?: ReadonlyArray<NativeHarnessSlot>,
): WorkerRoles {
  return {
    host: { slots, jobSlots: [] },
    ...(project === undefined ? {} : { project: { slots: project, jobSlots: [] } }),
  };
}

const standard = roles([
  slot("quick", [haiku, glm]),
  slot("default", [sonnet, astra]),
  slot("deep", [opus, astra]),
  slot("slow", [sonnet, astra]),
]);

function facts(
  overrides: Record<string, Partial<WorkerCandidateFacts>> = {},
  seesImagesAvailable = false,
): WorkerChoiceFacts {
  return {
    seesImagesAvailable,
    candidate: (candidate) => ({
      label: String(candidate.modelId),
      providerKind: String(candidate.providerInstanceId),
      allowed: true,
      toolsVerified: true,
      readsImages: true,
      ...overrides[String(candidate.modelId)],
    }),
  };
}

function request(overrides: Partial<WorkerChoiceRequest> = {}): WorkerChoiceRequest {
  return { task: "feature", size: "normal", ...overrides };
}

function picked(choice: ReturnType<typeof chooseWorkerModel>) {
  if (choice.kind === "refused") throw new Error(`refused: ${choice.message}`);
  return choice;
}

describe("nextWorkerFallback", () => {
  const four = roles([
    slot("default", [sonnet, astra, glm]),
    slot("deep", [opus, astra]),
    slot("quick", [haiku]),
  ]);

  function moved(result: ReturnType<typeof nextWorkerFallback>) {
    if (result.kind !== "continue") throw new Error(`stays: ${result.reason}`);
    return result;
  }

  it("moves a worker on its main model to the role's next model", () => {
    const next = moved(
      nextWorkerFallback(four, facts(), {
        current: sonnet,
        choice: { role: "default", rank: "main" },
      }),
    );
    expect(next.candidate).toBe(astra);
    expect(next.rank).toEqual({ fallback: 1 });
  });

  it("walks on from a fallback and passes over models that cannot take the work", () => {
    const next = moved(
      nextWorkerFallback(four, facts({ glm: { toolsVerified: false } }), {
        current: astra,
        choice: { role: "default", rank: { fallback: 1 } },
      }),
    );
    // Builder's list is used up, so it borrows Hard problems, skipping astra it already ran on.
    expect(next.candidate).toBe(opus);
    expect(next.rank).toEqual({ borrowed: "deep" });
    expect(next.passedOver.map((verdict) => verdict.candidate)).toEqual([glm]);
  });

  it("keeps the start's filters: images, and a review's other provider", () => {
    const imageless = moved(
      nextWorkerFallback(four, facts({ astra: { readsImages: false } }), {
        current: sonnet,
        choice: { role: "default", rank: "main", needsImages: true },
      }),
    );
    expect(imageless.candidate).toBe(glm);
    const review = roles([slot("slow", [opus, sonnet, astra]), slot("default", [sonnet])]);
    const independent = moved(
      nextWorkerFallback(review, facts({}), {
        current: opus,
        choice: { role: "slow", rank: "main", reviewedProviderKind: "anthropic" },
      }),
    );
    expect(independent.candidate).toBe(astra);
  });

  it("stays when every model left is unavailable, so the worker pauses as before", () => {
    const result = nextWorkerFallback(
      four,
      facts({
        astra: { notReady: "provider-down" },
        glm: { usageLimit: {} },
        opus: { allowed: false },
      }),
      { current: sonnet, choice: { role: "default", rank: "main" } },
    );
    expect(result).toMatchObject({ kind: "stays", reason: "none-left" });
  });

  it("stays at the end of the walk and never goes back to an earlier model", () => {
    const result = nextWorkerFallback(four, facts(), {
      current: astra,
      choice: { role: "default", rank: { borrowed: "deep" } },
    });
    expect(result).toMatchObject({ kind: "stays", reason: "none-left" });
  });

  it("never moves a worker whose model a person picked, or whose role has the box off", () => {
    expect(
      nextWorkerFallback(four, facts(), {
        current: sonnet,
        choice: { role: "default", rank: "person" },
      }),
    ).toMatchObject({ kind: "stays", reason: "taken-over" });
    const off = roles([
      { ...slot("default", [sonnet, astra]), continueOnFallback: false } as NativeHarnessSlot,
    ]);
    expect(
      nextWorkerFallback(off, facts(), {
        current: sonnet,
        choice: { role: "default", rank: "main" },
      }),
    ).toMatchObject({ kind: "stays", reason: "box-off" });
  });

  it("stays rather than move onto a model of a role that asks a person first", () => {
    const asks = roles([slot("default", [sonnet]), slot("deep", [opus], { askBeforeUsing: true })]);
    // Builder's list is used up and the list it borrows asks first.
    expect(
      nextWorkerFallback(asks, facts(), {
        current: sonnet,
        choice: { role: "default", rank: "main" },
      }),
    ).toMatchObject({ kind: "stays", reason: "asks-first" });
    // A worker a person approved in an ask-first role keeps that one model.
    const approved = roles([slot("deep", [opus, astra], { askBeforeUsing: true })]);
    expect(
      nextWorkerFallback(approved, facts(), {
        current: opus,
        choice: { role: "deep", rank: "main" },
      }),
    ).toMatchObject({ kind: "stays", reason: "asks-first" });
  });

  it("reads the box from the Project's choice for the role before Settings", () => {
    const projectOff = roles(
      [slot("default", [sonnet, astra])],
      [{ ...slot("default", [sonnet, astra]), continueOnFallback: false } as NativeHarnessSlot],
    );
    expect(
      nextWorkerFallback(projectOff, facts(), {
        current: sonnet,
        choice: { role: "default", rank: "main" },
      }),
    ).toMatchObject({ kind: "stays", reason: "box-off" });
  });

  it("never returns a model outside the roles, and stays for a model the roles no longer list", () => {
    const result = nextWorkerFallback(four, facts(), {
      current: model("elsewhere", "x"),
      choice: { role: "default", rank: "main" },
    });
    expect(result).toMatchObject({ kind: "stays", reason: "not-in-roles" });
  });
});

describe("chooseWorkerModel", () => {
  it("maps size to Quick edit, Builder and Hard problems, and a review to Reviewer", () => {
    expect(picked(chooseWorkerModel(standard, facts(), request({ size: "quick" })))).toMatchObject({
      kind: "start",
      role: "quick",
      candidate: haiku,
      rank: "main",
    });
    expect(picked(chooseWorkerModel(standard, facts(), request()))).toMatchObject({
      role: "default",
      candidate: sonnet,
    });
    expect(picked(chooseWorkerModel(standard, facts(), request({ size: "hard" })))).toMatchObject({
      role: "deep",
      candidate: opus,
    });
    expect(
      picked(chooseWorkerModel(standard, facts(), request({ task: "review", size: "quick" }))),
    ).toMatchObject({ role: "slow", candidate: sonnet });
  });

  it("sends a high-risk review to Hard problems", () => {
    expect(
      picked(chooseWorkerModel(standard, facts(), request({ task: "review", risk: "high" }))),
    ).toMatchObject({ role: "deep", candidate: opus });
  });

  it("uses Builder's list when the asked role is empty, and says so", () => {
    const choice = picked(
      chooseWorkerModel(roles([slot("default", [sonnet])]), facts(), request({ size: "hard" })),
    );
    expect(choice).toMatchObject({ role: "default", candidate: sonnet, rank: "main" });
    expect(choice.reason).toContain("Hard problems has no models");
  });

  it("lets a Project's role choice win over Settings", () => {
    const choice = picked(
      chooseWorkerModel(
        roles([slot("default", [sonnet, astra])], [slot("default", [astra])]),
        facts(),
        request(),
      ),
    );
    expect(choice.candidate).toEqual(astra);
    expect(choice.rank).toBe("main");
  });

  it("starts the first ready fallback when the main model is at its usage limit and records why", () => {
    const choice = picked(
      chooseWorkerModel(
        standard,
        facts({ sonnet: { usageLimit: { until: "2026-11-15T14:00:00.000Z" } } }),
        request(),
      ),
    );
    expect(choice).toMatchObject({ candidate: astra, rank: { fallback: 1 } });
    expect(choice.reason).toBe("main sonnet at usage limit until 14:00 UTC");
  });

  it("filters every hard rule: signed out, down, not offered, not allowed, unverified tools", () => {
    const blocked: ReadonlyArray<[Partial<WorkerCandidateFacts>, string]> = [
      [{ notReady: "not-signed-in" }, "not-signed-in"],
      [{ notReady: "provider-down" }, "provider-down"],
      [{ notReady: "model-not-offered" }, "model-not-offered"],
      [{ allowed: false }, "not-allowed"],
      [{ toolsVerified: false }, "tools-not-verified"],
    ];
    for (const [fact, reason] of blocked) {
      const choice = picked(chooseWorkerModel(standard, facts({ sonnet: fact }), request()));
      expect(choice.candidate).toEqual(astra);
      expect(choice.passedOver).toEqual([
        { candidate: sonnet, role: "default", reasons: [reason] },
      ]);
    }
  });

  it("drops a model that cannot read images when images are needed and Sees images is empty", () => {
    const blind = facts({ sonnet: { readsImages: false } });
    expect(
      picked(chooseWorkerModel(standard, blind, request({ needsImages: true }))).candidate,
    ).toEqual(astra);
    expect(picked(chooseWorkerModel(standard, blind, request())).candidate).toEqual(sonnet);
    const withSeesImages = facts({ sonnet: { readsImages: false } }, true);
    expect(
      picked(chooseWorkerModel(standard, withSeesImages, request({ needsImages: true }))).candidate,
    ).toEqual(sonnet);
  });

  it("keeps a review off the reviewed worker's provider while another provider is left", () => {
    const choice = picked(
      chooseWorkerModel(
        standard,
        facts(),
        request({ task: "review", reviewedProviderKind: "anthropic" }),
      ),
    );
    expect(choice.candidate).toEqual(astra);
    expect(choice.passedOver[0]?.reasons).toEqual(["same-provider-as-reviewed"]);
    const onlySame = picked(
      chooseWorkerModel(
        standard,
        facts({ astra: { notReady: "provider-down" } }),
        request({ task: "review", reviewedProviderKind: "anthropic" }),
      ),
    );
    expect(onlySame.candidate).toEqual(sonnet);
  });

  it("climbs one tier for a retry and never goes down", () => {
    expect(
      picked(
        chooseWorkerModel(
          standard,
          facts(),
          request({ size: "quick", retries: { role: "quick" } }),
        ),
      ).role,
    ).toBe("default");
    expect(
      picked(
        chooseWorkerModel(
          standard,
          facts(),
          request({ size: "quick", retries: { role: "default" } }),
        ),
      ).role,
    ).toBe("deep");
    expect(
      picked(
        chooseWorkerModel(standard, facts(), request({ size: "quick", retries: { role: "deep" } })),
      ).role,
    ).toBe("deep");
    expect(
      picked(chooseWorkerModel(standard, facts(), request({ size: "quick", retries: {} }))).role,
    ).toBe("deep");
    const down = chooseWorkerModel(
      standard,
      facts(),
      request({ retries: { role: "default" }, role: "quick-edit", why: "cheap" }),
    );
    expect(down).toMatchObject({ kind: "refused", reason: "policy" });
  });

  it("starts in a flow's Build role in place of the role size picks, with no why", () => {
    for (const [size, flowBuildRole] of [
      ["quick", "deep"],
      ["hard", "quick"],
      ["normal", "default"],
    ] as const) {
      const choice = picked(chooseWorkerModel(standard, facts(), request({ size, flowBuildRole })));
      expect(choice.kind).toBe("start");
      expect(choice.role).toBe(flowBuildRole);
      expect(choice.rank).toBe("main");
    }
    expect(requestedWorkerRole({ task: "feature", size: "quick", flowBuildRole: "deep" })).toBe(
      "deep",
    );
  });

  it("starts a retry one tier above the worker it retries and never below the flow's Build role", () => {
    const retry = (flowBuildRole: "quick" | "default" | "deep", role: "quick" | "default") =>
      picked(
        chooseWorkerModel(
          standard,
          facts(),
          request({ size: "quick", flowBuildRole, retries: { role } }),
        ),
      ).role;
    // One tier above the retried worker where that is higher than the Build role.
    expect(retry("quick", "quick")).toBe("default");
    expect(retry("quick", "default")).toBe("deep");
    expect(retry("default", "default")).toBe("deep");
    // The Build role where it is higher: the retry never starts below it.
    expect(retry("deep", "quick")).toBe("deep");
    expect(retry("default", "quick")).toBe("default");
  });

  it("lets an explicit role or model override a flow's Build role, with its why", () => {
    const refused = chooseWorkerModel(
      standard,
      facts(),
      request({ flowBuildRole: "deep", role: "quick-edit" }),
    );
    expect(refused).toMatchObject({ kind: "refused", reason: "policy" });
    expect(
      picked(
        chooseWorkerModel(
          standard,
          facts(),
          request({ flowBuildRole: "deep", role: "quick-edit", why: "a one-line change" }),
        ),
      ).role,
    ).toBe("quick");
  });

  it("turns a start whose flow's Build role asks first into a proposal", () => {
    const asking = roles([
      slot("quick", [haiku]),
      slot("default", [sonnet]),
      slot("deep", [opus], { askBeforeUsing: true }),
    ]);
    expect(
      chooseWorkerModel(asking, facts(), request({ size: "quick", flowBuildRole: "deep" })).kind,
    ).toBe("propose");
  });

  it("borrows the next tier when the whole list is unavailable", () => {
    const choice = picked(
      chooseWorkerModel(
        standard,
        facts({ haiku: { notReady: "provider-down" }, glm: { usageLimit: {} } }),
        request({ size: "quick" }),
      ),
    );
    expect(choice).toMatchObject({
      role: "quick",
      candidate: sonnet,
      rank: { borrowed: "default" },
    });
    expect(choice.passedOver.map((verdict) => verdict.candidate)).toEqual([haiku, glm]);
  });

  it("borrows Builder for Hard problems and flags the lower tier", () => {
    const choice = picked(
      chooseWorkerModel(
        roles([slot("default", [sonnet]), slot("deep", [opus])]),
        facts({ opus: { usageLimit: {} } }),
        request({ size: "hard" }),
      ),
    );
    expect(choice).toMatchObject({
      role: "deep",
      candidate: sonnet,
      rank: { borrowed: "default", lowerTier: true },
    });
    expect(choice.reason).toContain("lower tier: all Hard problems models unavailable");
  });

  it("refuses with every reason when nothing is left anywhere", () => {
    const down = Object.fromEntries(
      ["sonnet", "astra", "opus"].map((id) => [id, { notReady: "provider-down" as const }]),
    );
    const choice = chooseWorkerModel(standard, facts(down), request());
    expect(choice.kind).toBe("refused");
    if (choice.kind !== "refused") return;
    expect(choice.reason).toBe("no-eligible-model");
    expect(choice.perCandidate.map((verdict) => verdict.candidate)).toEqual([
      sonnet,
      astra,
      opus,
      astra,
    ]);
  });

  it("refuses any override without a why", () => {
    expect(chooseWorkerModel(standard, facts(), request({ role: "hard-problems" }))).toMatchObject({
      kind: "refused",
      reason: "policy",
    });
    expect(chooseWorkerModel(standard, facts(), request({ model: "b1" }))).toMatchObject({
      kind: "refused",
      reason: "policy",
    });
  });

  it("starts an explicit role with its why", () => {
    expect(
      picked(
        chooseWorkerModel(
          standard,
          facts(),
          request({ role: "hard-problems", why: "cross-package" }),
        ),
      ),
    ).toMatchObject({ role: "deep", candidate: opus });
  });

  it("starts a named model only when it passes the filter, and refuses it with its reasons", () => {
    const handles = workerModelHandles(standard);
    expect(handles.map((entry) => entry.handle)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
    const astraHandle = handles.find((entry) => entry.candidate === astra)?.handle;
    expect(
      picked(
        chooseWorkerModel(standard, facts(), request({ model: astraHandle, why: "long context" })),
      ),
    ).toMatchObject({ candidate: astra, rank: "chosen" });
    const refused = chooseWorkerModel(
      standard,
      facts({ astra: { usageLimit: {} } }),
      request({ model: astraHandle, why: "long context" }),
    );
    expect(refused).toMatchObject({
      kind: "refused",
      reason: "model-not-eligible",
      perCandidate: [{ candidate: astra, reasons: ["at-usage-limit"] }],
    });
    expect(chooseWorkerModel(standard, facts(), request({ model: "b99", why: "x" }))).toMatchObject(
      { kind: "refused", reason: "model-not-eligible" },
    );
  });

  it("holds a named model on a retry to the retry's tier floor", () => {
    const tiered = roles([slot("quick", [haiku]), slot("default", [sonnet]), slot("deep", [opus])]);
    const handles = workerModelHandles(tiered);
    const handleOf = (candidate: NativeHarnessSlotCandidate) =>
      handles.find((entry) => entry.candidate === candidate)?.handle;
    const below = chooseWorkerModel(
      tiered,
      facts(),
      request({ retries: { role: "default" }, model: handleOf(sonnet), why: "it knows the code" }),
    );
    expect(below).toMatchObject({ kind: "refused", reason: "policy" });
    if (below.kind === "refused") expect(below.message).toContain("never goes down a tier");
    expect(
      picked(
        chooseWorkerModel(
          tiered,
          facts(),
          request({ retries: { role: "default" }, model: handleOf(opus), why: "top tier" }),
        ),
      ),
    ).toMatchObject({ candidate: opus, rank: "chosen" });
    expect(
      picked(
        chooseWorkerModel(
          tiered,
          facts(),
          request({ retries: { role: "quick" }, model: handleOf(sonnet), why: "one tier up" }),
        ),
      ).candidate,
    ).toEqual(sonnet);
  });

  it("lets a named model on a retry start in Builder when the floor role is empty, as an unnamed retry does", () => {
    const noDeep = roles([slot("quick", [haiku]), slot("default", [sonnet])]);
    const sonnetHandle = workerModelHandles(noDeep).find(
      (entry) => entry.candidate === sonnet,
    )?.handle;
    expect(
      picked(
        chooseWorkerModel(
          noDeep,
          facts(),
          request({
            retries: { role: "default" },
            model: sonnetHandle,
            why: "only Builder is set",
          }),
        ),
      ).candidate,
    ).toEqual(sonnet);
    expect(
      picked(chooseWorkerModel(noDeep, facts(), request({ retries: { role: "default" } })))
        .candidate,
    ).toEqual(sonnet);
  });

  it("keeps a review independent for a named model on the reviewed provider", () => {
    const sonnetHandle = workerModelHandles(standard).find(
      (entry) => entry.candidate === sonnet,
    )?.handle;
    const review = request({
      task: "review",
      reviewedProviderKind: "anthropic",
      model: sonnetHandle,
      why: "it knows this code",
    });
    expect(chooseWorkerModel(standard, facts(), review)).toMatchObject({
      kind: "refused",
      reason: "model-not-eligible",
      perCandidate: [{ candidate: sonnet, reasons: ["same-provider-as-reviewed"] }],
    });
    expect(
      picked(chooseWorkerModel(standard, facts({ astra: { notReady: "provider-down" } }), review))
        .candidate,
    ).toEqual(sonnet);
  });

  it("turns a start in an ask-first role into a proposal, a retry that climbs into one included", () => {
    const asking = roles([
      slot("quick", [haiku]),
      slot("default", [sonnet]),
      slot("deep", [opus], { askBeforeUsing: true }),
    ]);
    expect(chooseWorkerModel(asking, facts(), request({ size: "hard" })).kind).toBe("propose");
    expect(chooseWorkerModel(asking, facts(), request()).kind).toBe("start");
    expect(chooseWorkerModel(asking, facts(), request({ retries: { role: "default" } })).kind).toBe(
      "propose",
    );
  });

  it("never returns a model outside the roles", () => {
    const listed = new Set(
      standard.host.slots.flatMap((entry) => entry.candidates.map((c) => String(c.modelId))),
    );
    const sizes = ["quick", "normal", "hard"] as const;
    const tasks = ["small-fix", "feature", "ui", "tests", "docs", "review"] as const;
    for (const size of sizes) {
      for (const task of tasks) {
        for (const down of [{}, { sonnet: { notReady: "provider-down" as const } }]) {
          const choice = chooseWorkerModel(standard, facts(down), request({ size, task }));
          if (choice.kind !== "refused")
            expect(listed.has(String(choice.candidate.modelId))).toBe(true);
        }
      }
    }
  });

  it("reads roles as configured only when Builder has a model", () => {
    expect(workerRolesConfigured(standard)).toBe(true);
    expect(workerRolesConfigured(roles([slot("deep", [opus])]))).toBe(false);
    expect(workerRolesConfigured(roles([], [slot("default", [sonnet])]))).toBe(true);
  });

  it("finds a Builder in Settings as the start-up reading of the roles does", () => {
    const cases: ReadonlyArray<ReadonlyArray<NativeHarnessSlot>> = [
      [],
      [slot("slow", [astra])],
      [slot("default", []), slot("slow", [astra])],
      [slot("default", [sonnet])],
    ];
    expect(cases.map((slots) => builderRoleSetUp({ slots }))).toEqual([false, false, false, true]);
    expect(cases.map((slots) => workerRolesConfigured(roles(slots)))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});

describe("providerAvailabilityFromFailure", () => {
  it("reads a usage limit until its reset and an unavailable or overloaded provider as down", () => {
    expect(
      providerAvailabilityFromFailure({
        category: "rate-limited",
        usageLimit: { kind: "exhausted", resetsAt: "2026-11-15T14:00:00.000Z" as never },
      }),
    ).toEqual({ kind: "usage-limit", until: "2026-11-15T14:00:00.000Z" });
    expect(providerAvailabilityFromFailure({ category: "unavailable" })).toEqual({ kind: "down" });
    expect(providerAvailabilityFromFailure({ category: "rate-limited" })).toEqual({ kind: "down" });
    expect(providerAvailabilityFromFailure({ category: "unauthenticated" })).toBeUndefined();
    expect(providerAvailabilityFromFailure({ category: "provider-failed" })).toBeUndefined();
  });
});

describe("usageLimitFromReading", () => {
  const now = Date.parse("2026-11-15T12:00:00.000Z");
  function reading(
    windows: ReadonlyArray<Record<string, unknown>>,
    status = "available",
    observedAt = "2026-11-15T12:00:00.000Z",
  ) {
    const limits = {
      rateLimitWindows: windows,
      quota: "available",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
    };
    return (
      status === "available"
        ? { status, providerInstanceId: "p", observedAt, limits }
        : {
            status,
            providerInstanceId: "p",
            observedAt,
            lastSuccessfulAt: observedAt,
            staleLimits: limits,
          }
    ) as never;
  }

  it("counts an account at its limit while a reading says the limit is reached, until its reset", () => {
    expect(
      usageLimitFromReading(
        reading([
          { window: "five-hour", status: "exhausted", resetsAt: "2026-11-15T14:00:00.000Z" },
          {
            window: "weekly",
            status: "allowed",
            utilization: 1,
            resetsAt: "2026-11-16T09:00:00.000Z",
          },
        ]),
        now,
      ),
    ).toEqual({ until: "2026-11-16T09:00:00.000Z" });
    expect(
      usageLimitFromReading(reading([{ window: "w", status: "exhausted" }], "failed"), now),
    ).toEqual({});
  });

  it("counts an exhausted quota with no window and an empty request or token bucket", () => {
    const quota = {
      status: "available",
      providerInstanceId: "p",
      observedAt: "2026-11-15T12:00:00.000Z",
      limits: {
        quota: "exhausted",
        requests: { status: "unavailable" },
        tokens: { status: "unavailable" },
      },
    } as never;
    expect(usageLimitFromReading(quota, now)).toEqual({});
    const bucket = {
      status: "available",
      providerInstanceId: "p",
      observedAt: "2026-11-15T12:00:00.000Z",
      limits: {
        quota: "available",
        requests: {
          status: "available",
          limit: 100,
          remaining: 0,
          resetsAt: "2026-11-15T12:05:00.000Z",
        },
        tokens: { status: "available", limit: 1000, remaining: 500 },
      },
    } as never;
    expect(usageLimitFromReading(bucket, now)).toEqual({ until: "2026-11-15T12:05:00.000Z" });
    expect(usageLimitFromReading(bucket, Date.parse("2026-11-15T12:06:00.000Z"))).toBeUndefined();
  });

  it("keeps a reached limit with no reset named for at most 5 minutes from the reading's own time", () => {
    const exhausted = reading(
      [{ window: "w", status: "exhausted" }],
      "available",
      "2026-11-15T12:00:00.000Z",
    );
    expect(usageLimitFromReading(exhausted, Date.parse("2026-11-15T12:04:59.000Z"))).toEqual({});
    expect(
      usageLimitFromReading(exhausted, Date.parse("2026-11-15T12:05:00.000Z")),
    ).toBeUndefined();
    // A reset the reading names still holds past the 5 minutes.
    const named = reading(
      [
        { window: "w", status: "exhausted" },
        { window: "weekly", status: "exhausted", resetsAt: "2026-11-15T14:00:00.000Z" },
      ],
      "available",
      "2026-11-15T12:00:00.000Z",
    );
    expect(usageLimitFromReading(named, Date.parse("2026-11-15T12:30:00.000Z"))).toEqual({
      until: "2026-11-15T14:00:00.000Z",
    });
  });

  it("times a failed refresh's kept limits from the reading they came from, not the failed refresh", () => {
    const limits = {
      rateLimitWindows: [{ window: "w", status: "exhausted" }],
      quota: "available",
      requests: { status: "unavailable" },
      tokens: { status: "unavailable" },
    };
    const failed = (lastSuccessfulAt?: string) =>
      ({
        status: "failed",
        providerInstanceId: "p",
        observedAt: "2026-11-15T12:59:00.000Z",
        failure: { category: "unavailable", message: "refresh failed" },
        staleLimits: limits,
        ...(lastSuccessfulAt === undefined ? {} : { lastSuccessfulAt }),
      }) as never;
    const at = Date.parse("2026-11-15T13:00:00.000Z");
    expect(usageLimitFromReading(failed("2026-11-15T12:00:00.000Z"), at)).toBeUndefined();
    expect(usageLimitFromReading(failed("2026-11-15T12:58:00.000Z"), at)).toEqual({});
    expect(usageLimitFromReading(failed(), at)).toBeUndefined();
  });

  it("does not count a spent included window when extra usage is still allowed", () => {
    expect(
      usageLimitFromReading(
        reading([
          {
            window: "monthly",
            status: "exhausted",
            utilization: 1,
            resetsAt: "2026-12-01T00:00:00.000Z",
            overage: { status: "allowed" },
          },
        ]),
        now,
      ),
    ).toBeUndefined();
    expect(
      usageLimitFromReading(
        reading([
          {
            window: "monthly",
            status: "exhausted",
            utilization: 1,
            resetsAt: "2026-12-01T00:00:00.000Z",
            overage: { status: "allowed", disabledReason: "Pay as you go on" },
          },
        ]),
        now,
      ),
    ).toBeUndefined();
  });

  it("still counts a spent included window when extra usage is off or exhausted", () => {
    expect(
      usageLimitFromReading(
        reading([
          {
            window: "monthly",
            status: "exhausted",
            utilization: 1,
            resetsAt: "2026-12-01T00:00:00.000Z",
            overage: { status: "allowed", disabledReason: "Pay as you go off" },
          },
        ]),
        now,
      ),
    ).toEqual({ until: "2026-12-01T00:00:00.000Z" });
    expect(
      usageLimitFromReading(
        reading([
          {
            window: "monthly",
            status: "exhausted",
            utilization: 1,
            resetsAt: "2026-12-01T00:00:00.000Z",
            overage: { status: "exhausted" },
          },
        ]),
        now,
      ),
    ).toEqual({ until: "2026-12-01T00:00:00.000Z" });
  });

  it("never counts a reading below its limit, or one whose reset has passed", () => {
    expect(
      usageLimitFromReading(
        reading([
          {
            window: "w",
            status: "warning",
            utilization: 0.99,
            resetsAt: "2026-11-15T14:00:00.000Z",
          },
        ]),
        now,
      ),
    ).toBeUndefined();
    expect(
      usageLimitFromReading(
        reading([{ window: "w", status: "exhausted", resetsAt: "2026-11-15T11:00:00.000Z" }]),
        now,
      ),
    ).toBeUndefined();
    expect(usageLimitFromReading(undefined, now)).toBeUndefined();
  });

  it("does not turn one exhausted family window in a model-scoped reading into an account-wide limit", () => {
    const decodeEntry = (
      quota: "unknown" | "exhausted",
      rateLimitWindows: ReadonlyArray<Record<string, unknown>>,
    ): ProviderUsageLimitsEntry => {
      const snapshot = decodeProviderUsageLimitsSnapshot({
        version: 1,
        refreshedAt: "2026-11-15T12:00:00.000Z",
        entries: [
          {
            providerInstanceId: "00000000-0000-4000-8000-0000000000bb",
            source: "provider-runtime",
            observedAt: "2026-11-15T12:00:00.000Z",
            status: "available",
            limits: {
              providerInstanceId: "00000000-0000-4000-8000-0000000000bb",
              scope: "model",
              requests: { status: "unavailable" },
              tokens: { status: "unavailable" },
              concurrency: { status: "unavailable" },
              retry: { status: "inactive" },
              quota,
              source: "runtime-reported",
              confidence: "high",
              updatedAt: "2026-11-15T12:00:00.000Z",
              rateLimitWindows,
            },
          },
        ],
      });
      return snapshot.entries[0]!;
    };

    const modelScoped = decodeEntry("unknown", [
      {
        window: "gemini:five_hour",
        status: "allowed",
        utilization: 0.2,
        resetsAt: "2026-11-15T14:00:00.000Z",
        observedAt: "2026-11-15T12:00:00.000Z",
      },
      {
        window: "claude_gpt:five_hour",
        status: "exhausted",
        utilization: 1,
        resetsAt: "2026-11-15T14:00:00.000Z",
        observedAt: "2026-11-15T12:00:00.000Z",
      },
    ]);
    expect(usageLimitFromReading(modelScoped, now)).toBeUndefined();

    const modelScopedExplicitExhausted = decodeEntry("exhausted", [
      {
        window: "claude_gpt:five_hour",
        status: "exhausted",
        utilization: 1,
        resetsAt: "2026-11-15T14:00:00.000Z",
        observedAt: "2026-11-15T12:00:00.000Z",
      },
    ]);
    expect(usageLimitFromReading(modelScopedExplicitExhausted, now)).toEqual({});
  });
});
