import type {
  AutomationEventSourceCheckpoint,
  AutomationRun,
  AutomationWebhookDeliveryResult,
  UtcTimestamp,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import type { AutomationUnstartedEvent } from "./automationProjection";
import { webhookDeliveryResults, type WebhookDeliveryRow } from "./webhookDeliveryResults";

const START = Date.parse("2026-12-01T10:00:00.000Z");
const at = (minute: number) => new Date(START + minute * 60_000).toISOString() as UtcTimestamp;
const row = (minute: number, id: string): WebhookDeliveryRow => ({
  at: START + minute * 60_000,
  outcome: "accepted",
  deliveryId: id,
  eventId: id,
});
const run = (minute: number, id: string) =>
  ({
    createdAt: at(minute),
    occurrence: { kind: "integration-event", source: { event: { id } } },
  }) as unknown as AutomationRun;
const unstarted = (
  minute: number,
  id: string,
  why: AutomationUnstartedEvent["why"],
): AutomationUnstartedEvent => ({ id, at: at(minute), why });
const checkpoint = (input: Partial<AutomationEventSourceCheckpoint>) =>
  ({
    baselineReady: true,
    phase: "watching",
    seen: [],
    pending: [],
    ...input,
  }) as unknown as AutomationEventSourceCheckpoint;
const pending = (id: string) => ({ id }) as AutomationEventSourceCheckpoint["pending"][number];

/** What came of each row, by its delivery; the rows are given newest first. */
async function results(input: {
  readonly rows: ReadonlyArray<WebhookDeliveryRow>;
  readonly runs?: ReadonlyArray<AutomationRun>;
  readonly checkpoint?: AutomationEventSourceCheckpoint;
  readonly unstarted?: ReadonlyArray<AutomationUnstartedEvent>;
  readonly reasons?: Parameters<typeof webhookDeliveryResults>[0]["leftOutReasons"];
}): Promise<ReadonlyArray<AutomationWebhookDeliveryResult | undefined>> {
  return webhookDeliveryResults({
    rows: input.rows,
    createdAt: at(0),
    runs: input.runs ?? [],
    checkpoint: input.checkpoint ?? checkpoint({}),
    unstarted: input.unstarted ?? [],
    leftOutReasons: input.reasons ?? (async () => new Map()),
  });
}

describe("what came of each webhook delivery", () => {
  it("names a run, a wait, a rule and the first look, and nothing for one not looked at", async () => {
    expect(
      await results({
        rows: [
          row(9, "new"),
          row(8, "waits"),
          row(7, "closed"),
          row(6, "unsure"),
          row(5, "skipped"),
          row(4, "ran"),
          row(1, "early"),
          row(-1, "before-the-routine"),
          { at: START, outcome: "bad-signature" },
          { at: START, outcome: "accepted" },
        ],
        runs: [run(5, "ran")],
        checkpoint: checkpoint({ pending: [pending("waits")], observedWindow: ["waits"] }),
        unstarted: [
          unstarted(2, "early", "first-check"),
          unstarted(6, "skipped", "other"),
          unstarted(8, "closed", "rules"),
          unstarted(8, "unsure", "rules"),
        ],
        reasons: async (events) => {
          expect(events.map((event) => event.id)).toEqual(["closed", "unsure"]);
          return new Map([["closed", "conditions" as const]]);
        },
      }),
    ).toEqual([
      undefined,
      "waiting",
      "conditions",
      "left-out",
      "left-out",
      "started",
      "before-first-check",
      "before-first-check",
      undefined,
      undefined,
    ]);
  });

  it.each(["held", "needs-rearm"] as const)(
    "says a delivery waits for a review while the routine is %s",
    async (phase) => {
      expect(
        await results({
          rows: [row(4, "since"), row(3, "waits"), row(2, "stopped-on"), row(1, "read")],
          checkpoint: checkpoint({
            phase,
            pending: [pending("waits")],
            observedWindow: ["read", "stopped-on", "waits"],
            seen: ["read", "waits"],
          }),
        }),
      ).toEqual([undefined, "held", "held", undefined]);
    },
  );

  it("puts a run and a wait before an older answer about the same delivery", async () => {
    expect(
      await results({
        rows: [row(2, "waits"), row(1, "ran")],
        runs: [run(5, "ran")],
        checkpoint: checkpoint({ pending: [pending("waits")] }),
        unstarted: [unstarted(3, "waits", "other"), unstarted(3, "ran", "rules")],
      }),
    ).toEqual(["waiting", "started"]);
  });

  it("asks nothing of the kept copies when no rule left a delivery out", async () => {
    const reasons = vi.fn(async () => new Map());
    await results({ rows: [row(1, "a")], unstarted: [unstarted(2, "a", "other")], reasons });
    expect(reasons).not.toHaveBeenCalled();
  });

  it("says nothing about deliveries before a first look that has not been", async () => {
    expect(
      await results({
        rows: [row(-1, "a")],
        checkpoint: checkpoint({ baselineReady: false, phase: "arming" }),
      }),
    ).toEqual([undefined]);
  });

  it("keeps an id its sender used twice apart", async () => {
    // The first delivery ran; the second, a week on, has not been looked at.
    expect(
      await results({
        rows: [row(20_000, "again"), row(1, "again")],
        runs: [run(2, "again")],
        unstarted: [unstarted(2, "again", "rules")],
      }),
    ).toEqual([undefined, "started"]);
    // The kept copy is the second one's, so it cannot say why the first was left out.
    expect(
      await results({
        rows: [row(20_000, "again"), row(1, "again")],
        unstarted: [unstarted(2, "again", "rules")],
        reasons: async () => new Map([["again", "conditions" as const]]),
      }),
    ).toEqual([undefined, "left-out"]);
  });
});
