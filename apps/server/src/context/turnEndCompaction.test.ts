import {
  decodeContextCompactionId,
  decodeContextCompactionReceipt,
  decodeContextSubjectRef,
  decodeProviderInstanceId,
  decodeUtcTimestamp,
  decodeWindowId,
  type ContextCompactionRecord,
  type ProviderRateLimitWindow,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { SessionCompactionService } from "./sessionCompaction";
import { TurnEndCompactions, type TurnEndRules } from "./turnEndCompaction";

const subject = decodeContextSubjectRef({
  aggregateType: "thread.checkout",
  aggregateId: "11111111-1111-4111-8111-111111111111",
});
const windowId = decodeWindowId("82000000-0000-4000-8000-000000000001");
const providerInstanceId = decodeProviderInstanceId("81000000-0000-4000-8000-000000000001");

type Start = Parameters<SessionCompactionService["start"]>;
type Prepare = Parameters<SessionCompactionService["prepare"]>;
type Preparation = ReturnType<SessionCompactionService["prepare"]>;
const chatSubject = decodeContextSubjectRef({
  aggregateType: "thread.text",
  aggregateId: "22222222-2222-4222-8222-222222222222",
});
type Fill = ReturnType<SessionCompactionService["windowFill"]>;

function harness(input: {
  readonly fill: Fill;
  readonly nextRun?: number;
  readonly rules?: Partial<TurnEndRules>;
  readonly windows?: ReadonlyArray<ProviderRateLimitWindow>;
  readonly existing?: ReadonlyArray<string>;
  readonly latest?: ContextCompactionRecord;
  readonly refusals?: ReadonlyArray<"turn-running" | "spend-ceiling-reached">;
  readonly background?: boolean;
  /** Accounts whose own choice turned background compaction on. */
  readonly backgroundAccounts?: ReadonlyArray<string>;
  readonly preparation?: Preparation;
}) {
  const starts: Array<Start> = [];
  const prepares: Array<Prepare> = [];
  const refusals = [...(input.refusals ?? [])];
  const pending: Array<() => void> = [];
  const rules = { octant: 85, runtime: null, limit: null, ...input.rules };
  const compactions = new TurnEndCompactions({
    compactions: {
      windowFill: () => input.fill,
      prepare: (...args: Prepare) => {
        prepares.push(args);
        return input.preparation ?? { kind: "preparing" };
      },
      start: (...args: Start) => {
        starts.push(args);
        const reason = refusals.shift();
        return reason === undefined
          ? {
              kind: "compaction-started",
              compactionId: args[0].compactionId,
              executor: {
                kind: "runtime",
                driverKind: "openai-compatible",
                providerInstanceId: decodeProviderInstanceId(
                  "81000000-0000-4000-8000-000000000001",
                ),
              },
            }
          : { kind: "compaction-refused", reason };
      },
    },
    latestCompaction: () => input.latest,
    compactionExists: (_subject, compactionId) =>
      (input.existing ?? []).includes(String(compactionId)) ||
      starts.some(([command]) => String(command.compactionId) === String(compactionId)),
    rules: () => rules,
    background: (instance) =>
      input.background === true || (input.backgroundAccounts ?? []).includes(String(instance)),
    nextRun: () => input.nextRun,
    accountWindows: () => input.windows ?? [],
    clock: () => Date.parse("2026-11-07T10:00:00.000Z"),
    schedule: (run) => {
      pending.push(run);
    },
  });
  const drain = () => {
    while (pending.length > 0) pending.shift()?.();
  };
  return { compactions, starts, prepares, drain };
}

describe("compacting a thread after its turn ends", () => {
  it("compacts warm scheduled threads only if the next run is past the cache deadline", () => {
    const turnKey = "2026-11-07T10:00:00.000Z";
    for (const [delay, minutes, expected] of [
      [4, 5, false],
      [8, 5, true],
      [8, 60, false],
      [90, 60, true],
    ] as const) {
      const { compactions, starts, drain } = harness({
        fill: { tokens: 30_000, contextWindow: 100_000, keeper: "runtime", providerInstanceId },
        nextRun: Date.parse(turnKey) + delay * 60_000,
      });
      compactions.turnEnded({ subject, turnKey, windowId, cache: { providerInstanceId, minutes } });
      drain();
      expect(starts.map((start) => start[3])).toEqual(
        expected ? [{ kind: "prompt-cache", reason: "schedule", minutes }] : [],
      );
    }
  });

  it("compacts an Octant Harness thread past the share the person set, under the turn's window", () => {
    const { compactions, starts, drain } = harness({
      fill: { tokens: 90_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
    });
    compactions.turnEnded({ subject, turnKey: "2026-11-07T10:00:00.000Z", windowId });
    drain();
    expect(starts).toHaveLength(1);
    const [command, principal, window, cause] = starts[0] ?? [];
    expect(command?.subject).toEqual(subject);
    expect(principal).toBe("host-policy");
    expect(window).toBe(windowId);
    expect(cause).toEqual({ kind: "window-fill", filledPercent: 90, thresholdPercent: 85 });
  });

  it("gives the same turn's end announced twice the same compaction id", () => {
    const { compactions, starts, drain } = harness({
      fill: { tokens: 90_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
    });
    compactions.turnEnded({ subject, turnKey: "turn-a", windowId });
    compactions.turnEnded({ subject, turnKey: "turn-a", windowId });
    compactions.turnEnded({ subject, turnKey: "turn-b", windowId });
    drain();
    const ids = starts.map(([command]) => String(command.compactionId));
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(() => decodeContextCompactionId(ids[0])).not.toThrow();
  });

  it("leaves a runtime's thread to the runtime unless the person set a share for runtimes", () => {
    const fill = {
      tokens: 90_000,
      contextWindow: 100_000,
      keeper: "runtime",
      providerInstanceId,
    } as const;
    const left = harness({ fill });
    left.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    left.drain();
    expect(left.starts).toHaveLength(0);

    const ruled = harness({ fill, rules: { octant: null, runtime: 80 } });
    ruled.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    ruled.drain();
    expect(ruled.starts[0]?.[3]).toEqual({
      kind: "window-fill",
      filledPercent: 90,
      thresholdPercent: 80,
    });
  });

  it("does nothing below the share, or for a thread that has reported nothing", () => {
    const below = harness({
      fill: { tokens: 50_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
    });
    below.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    below.drain();
    const silent = harness({ fill: undefined });
    silent.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    silent.drain();
    expect(below.starts).toHaveLength(0);
    expect(silent.starts).toHaveLength(0);
  });

  it("asks again while the turn that crossed the rule is still letting go of the thread", () => {
    const { compactions, starts, drain } = harness({
      fill: { tokens: 90_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
      refusals: ["turn-running", "turn-running"],
    });
    compactions.turnEnded({ subject, turnKey: "turn", windowId });
    drain();
    expect(starts).toHaveLength(3);
  });

  it("stops after any other refusal, which leaves nothing behind", () => {
    const { compactions, starts, drain } = harness({
      fill: { tokens: 90_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
      refusals: ["spend-ceiling-reached"],
    });
    compactions.turnEnded({ subject, turnKey: "turn", windowId });
    drain();
    expect(starts).toHaveLength(1);
  });

  it("does not retry a failed rule until the window has grown past it", () => {
    const failed: ContextCompactionRecord = {
      status: "failed",
      compactionId: decodeContextCompactionId("22222222-2222-4222-8222-222222222222"),
      executor: {
        kind: "runtime",
        driverKind: "openai-compatible",
        providerInstanceId: decodeProviderInstanceId("81000000-0000-4000-8000-000000000001"),
      },
      cause: { kind: "window-fill", filledPercent: 88, thresholdPercent: 85 },
      reason: "summary-not-smaller",
      sessionMayHaveChanged: false,
      failedAt: decodeUtcTimestamp("2026-11-07T10:00:00.000Z"),
    };
    const same = harness({
      fill: { tokens: 90_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
      latest: failed,
    });
    same.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    same.drain();
    expect(same.starts).toHaveLength(0);
  });

  it("does not compact again after a rule's compaction that freed too little", () => {
    const completed: ContextCompactionRecord = {
      status: "completed",
      receipt: decodeContextCompactionReceipt({
        compactionId: "22222222-2222-4222-8222-222222222223",
        subject,
        executor: {
          kind: "runtime",
          driverKind: "codex",
          providerInstanceId: "81000000-0000-4000-8000-000000000001",
        },
        trigger: "requested",
        cause: { kind: "window-fill", filledPercent: 92, thresholdPercent: 85 },
        tokensBefore: { kind: "known", tokens: 92_000, accuracy: "provider-reported" },
        tokensAfter: { kind: "known", tokens: 88_000, accuracy: "provider-reported" },
        tokensFreed: { kind: "measured", tokens: 4_000, accuracy: "provider-reported" },
        summary: { visibility: "runtime-only" },
        usage: { kind: "unreported" },
        completedAt: "2026-11-07T10:00:00.000Z",
      }),
    };
    const fill = {
      tokens: 90_000,
      contextWindow: 100_000,
      keeper: "runtime",
      providerInstanceId,
    } as const;
    const held = harness({ fill, latest: completed, rules: { octant: null, runtime: 85 } });
    held.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    held.drain();
    expect(held.starts).toHaveLength(0);

    const grown = harness({
      fill: { ...fill, tokens: 94_000 },
      latest: completed,
      rules: { octant: null, runtime: 85 },
    });
    grown.compactions.turnEnded({ subject, turnKey: "turn", windowId });
    grown.drain();
    expect(grown.starts).toHaveLength(1);
  });

  it("compacts once per limit period when the provider's account window nears its limit", () => {
    const fiveHour: ProviderRateLimitWindow = {
      window: "five_hour",
      status: "warning",
      utilization: 0.91,
      resetsAt: decodeUtcTimestamp("2026-11-07T13:00:00.000Z"),
      observedAt: decodeUtcTimestamp("2026-11-07T10:00:00.000Z"),
    };
    const { compactions, starts, drain } = harness({
      fill: { tokens: 30_000, contextWindow: 200_000, keeper: "runtime", providerInstanceId },
      rules: { limit: 90 },
      windows: [fiveHour],
    });
    compactions.turnEnded({ subject, turnKey: "turn-a", windowId });
    drain();
    compactions.turnEnded({ subject, turnKey: "turn-b", windowId });
    drain();
    // Both turns fall in one period, so only the first compacts for the limit.
    expect(starts).toHaveLength(1);
    expect(starts[0]?.[3]).toEqual({
      kind: "limit-near",
      window: "five_hour",
      usedPercent: 91,
      thresholdPercent: 90,
    });
  });

  it("leaves a later turn in an answered limit period to the window-fill rule", () => {
    const { compactions, starts, drain } = harness({
      fill: { tokens: 95_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
      rules: { limit: 90 },
      windows: [
        {
          window: "five_hour",
          status: "warning",
          utilization: 0.92,
          resetsAt: decodeUtcTimestamp("2026-11-07T13:00:00.000Z"),
          observedAt: decodeUtcTimestamp("2026-11-07T10:00:00.000Z"),
        },
      ],
    });
    compactions.turnEnded({ subject, turnKey: "turn-a", windowId });
    drain();
    compactions.turnEnded({ subject, turnKey: "turn-b", windowId });
    drain();
    expect(starts.map(([, , , cause]) => cause?.kind)).toEqual(["limit-near", "window-fill"]);
  });

  it("lets the limit rule act for a turn that also crossed the window share", () => {
    const { compactions, starts, drain } = harness({
      fill: { tokens: 90_000, contextWindow: 100_000, keeper: "octant", providerInstanceId },
      rules: { limit: 90 },
      windows: [
        {
          window: "seven_day",
          status: "warning",
          utilization: 0.95,
          resetsAt: decodeUtcTimestamp("2026-11-10T00:00:00.000Z"),
          observedAt: decodeUtcTimestamp("2026-11-07T10:00:00.000Z"),
        },
      ],
    });
    compactions.turnEnded({ subject, turnKey: "turn", windowId });
    drain();
    expect(starts).toHaveLength(1);
    expect(starts[0]?.[3]).toMatchObject({ kind: "limit-near", window: "seven_day" });
  });
});

describe("compacting in the background after a turn ends", () => {
  const full = {
    tokens: 90_000,
    contextWindow: 100_000,
    keeper: "octant",
    providerInstanceId,
  } as const;

  it("leaves today's foreground compaction in place while background compaction is off", () => {
    const { compactions, starts, prepares, drain } = harness({ fill: full });
    compactions.turnEnded({ subject: chatSubject, turnKey: "turn-a", windowId });
    drain();
    expect(prepares).toEqual([]);
    expect(starts).toHaveLength(1);
  });

  it("prepares a host-planned thread's summary instead of compacting it in the foreground", () => {
    const { compactions, starts, prepares, drain } = harness({ fill: full, background: true });
    compactions.turnEnded({ subject: chatSubject, turnKey: "turn-a", windowId });
    drain();
    expect(starts).toEqual([]);
    expect(prepares).toHaveLength(1);
    const [command, cause] = prepares[0] ?? [];
    expect(command?.subject).toEqual(chatSubject);
    expect(cause).toEqual({ kind: "window-fill", filledPercent: 90, thresholdPercent: 85 });
  });

  it("prepares in the background only for a thread whose account turned it on", () => {
    const other = decodeProviderInstanceId("81000000-0000-4000-8000-000000000002");
    const own = harness({ fill: full, backgroundAccounts: [String(providerInstanceId)] });
    own.compactions.turnEnded({ subject: chatSubject, turnKey: "turn-a", windowId });
    own.drain();
    expect(own.prepares).toHaveLength(1);
    expect(own.starts).toEqual([]);

    const elsewhere = harness({
      fill: { ...full, providerInstanceId: other },
      backgroundAccounts: [String(providerInstanceId)],
    });
    elsewhere.compactions.turnEnded({ subject: chatSubject, turnKey: "turn-a", windowId });
    elsewhere.drain();
    expect(elsewhere.prepares).toEqual([]);
    expect(elsewhere.starts).toHaveLength(1);
  });

  it("runs today's path when the spend ceiling refuses the background summary", () => {
    const { compactions, starts, prepares, drain } = harness({
      fill: full,
      background: true,
      preparation: { kind: "compaction-refused", reason: "spend-ceiling-reached" },
    });
    compactions.turnEnded({ subject: chatSubject, turnKey: "turn-a", windowId });
    drain();
    expect(prepares).toHaveLength(1);
    expect(starts).toHaveLength(1);
    expect(String(starts[0]?.[0].compactionId)).toBe(String(prepares[0]?.[0].compactionId));
  });

  it("leaves an Octant Harness checkout thread to the summary its own session prepares", () => {
    const { compactions, starts, prepares, drain } = harness({ fill: full, background: true });
    compactions.turnEnded({ subject, turnKey: "turn-a", windowId });
    drain();
    expect(starts).toEqual([]);
    expect(prepares).toEqual([]);
  });

  it("keeps a runtime-kept thread on its foreground compaction", () => {
    const { compactions, starts, prepares, drain } = harness({
      fill: { ...full, keeper: "runtime" },
      rules: { runtime: 85 },
      background: true,
    });
    compactions.turnEnded({ subject: chatSubject, turnKey: "turn-a", windowId });
    drain();
    expect(prepares).toEqual([]);
    expect(starts).toHaveLength(1);
  });
});
