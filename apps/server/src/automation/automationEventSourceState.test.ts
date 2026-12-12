import { describe, expect, it } from "vitest";
import type {
  AutomationIntegrationEvent,
  AutomationIntegrationEventTrigger,
  UtcTimestamp,
} from "@octant/contracts";
import {
  initialAutomationEventCheckpoint,
  reconcileAutomationEventObservation,
} from "./automationEventSourceState";
const at = "2026-11-06T12:00:00.000Z" as UtcTimestamp;
const trigger: AutomationIntegrationEventTrigger = {
  kind: "integration-event",
  integrationId: "example",
  sourceId: "completed",
  filters: {},
  pollMinutes: 1,
  automaticStartLimit: 8,
};
const event = (id: string): AutomationIntegrationEvent => ({
  id,
  label: id,
  occurredAt: at,
  data: "{}",
  routineOutput: false,
});
const initial = initialAutomationEventCheckpoint("a".repeat(64), at);
function observe(
  previous = initial,
  events: ReadonlyArray<AutomationIntegrationEvent> = [],
  overrides: Partial<Parameters<typeof reconcileAutomationEventObservation>[0]> = {},
) {
  return reconcileAutomationEventObservation({
    previous,
    trigger,
    events,
    semantics: "append",
    observedAt: at,
    coverageGap: false,
    missedRunPolicy: "run-once",
    busy: false,
    ...overrides,
  });
}
function state(result: ReturnType<typeof observe>) {
  return result.kind === "claim" ? result.receipt.checkpoint : result.checkpoint;
}
describe("routine integration observations", () => {
  it("baselines existing history and distinguishes later run attempts without duplicates", () => {
    const baseline = state(observe(initial, [event("run:1:attempt:1")]));
    expect(observe(baseline, [event("run:1:attempt:1")]).kind).toBe("checkpoint");
    const next = observe(baseline, [event("run:1:attempt:1"), event("run:1:attempt:2")]);
    expect(next).toMatchObject({
      kind: "claim",
      receipt: { event: { id: "run:1:attempt:2" }, checkpoint: { automaticStarts: 1 } },
    });
    expect(observe(state(next), [event("run:1:attempt:2")]).kind).toBe("checkpoint");
  });
  it("detects loss of a full source window before conclusion filters hide its unseen entries", () => {
    const baseline = state(
      observe(initial, [], { window: { ids: ["old-success"], atLimit: false } }),
    );
    const ids = Array.from({ length: 100 }, (_, index) => `run-${index}`);
    const lost = observe(baseline, [event("run-0")], { window: { ids, atLimit: true } });
    expect(lost).toMatchObject({
      kind: "checkpoint",
      checkpoint: { phase: "needs-rearm", reason: "source-limit", automaticStarts: 0 },
    });
    expect(
      observe(baseline, [event("run-0")], {
        window: { ids: [...ids.slice(0, 99), "old-success"], atLimit: true },
      }).kind,
    ).toBe("claim");
  });

  it("observes assignment transitions rather than ordinary updates of an assigned issue", () => {
    const baseline = state(observe(initial, [event("issue:1")], { semantics: "assignment-set" }));
    expect(observe(baseline, [event("issue:1")], { semantics: "assignment-set" }).kind).toBe(
      "checkpoint",
    );
    const absent = state(observe(baseline, [], { semantics: "assignment-set" }));
    expect(observe(absent, [event("issue:1")], { semantics: "assignment-set" }).kind).toBe("claim");
  });
  it("counts what the source holds back at the first look as already there, so it never starts a run", () => {
    const set = { semantics: "assignment-set" as const };
    // The first look: one delivery is shown, one is held back in an open fold.
    const baseline = state(
      observe(initial, [event("shown")], {
        ...set,
        window: { ids: ["shown"], atLimit: false },
        held: ["folded"],
      }),
    );
    expect(baseline.seen).toEqual(["shown", "folded"]);
    // While it is still held it stays seen.
    const holding = state(
      observe(baseline, [], { ...set, window: { ids: [], atLimit: false }, held: ["folded"] }),
    );
    expect(holding.seen).toEqual(["folded"]);
    // Shown once its fold closes, it is no new event and starts nothing.
    const released = observe(holding, [event("folded")], {
      ...set,
      window: { ids: ["folded"], atLimit: false },
    });
    expect(released).toMatchObject({ kind: "checkpoint", checkpoint: { pending: [] } });
    // One held back only after the first look still runs when it is shown.
    const later = state(
      observe(baseline, [], { ...set, window: { ids: [], atLimit: false }, held: ["new"] }),
    );
    expect(later.seen).toEqual([]);
    expect(
      observe(later, [event("new")], { ...set, window: { ids: ["new"], atLimit: false } }),
    ).toMatchObject({ kind: "claim", receipt: { event: { id: "new" } } });
  });

  it("keeps every waiting event of a windowed source that does not judge waiting events again", () => {
    const set = { semantics: "assignment-set" as const };
    const baseline = state(observe(initial, [], { ...set, window: { ids: [], atLimit: false } }));
    const claimed = observe(baseline, [event("a"), event("b"), event("c")], {
      ...set,
      window: { ids: ["a", "b", "c"], atLimit: false },
    });
    // "b" is covered but not offered this look; the source never said an edit can leave it out.
    const later = state(
      observe(state(claimed), [event("a")], {
        ...set,
        window: { ids: ["a", "b", "c"], atLimit: false },
        busy: true,
      }),
    );
    expect(later.pending.map((entry) => entry.id)).toEqual(["b", "c"]);
  });

  it("drops a waiting event the source still covers but no longer offers, and keeps one it no longer covers", () => {
    const set = { semantics: "assignment-set" as const, judgesWaitingAgain: true };
    const baseline = state(observe(initial, [], { ...set, window: { ids: [], atLimit: false } }));
    const claimed = observe(baseline, [event("a"), event("b"), event("c"), event("d")], {
      ...set,
      window: { ids: ["a", "b", "c", "d"], atLimit: false },
    });
    expect(claimed).toMatchObject({ kind: "claim", receipt: { event: { id: "a" } } });
    expect(state(claimed).pending.map((entry) => entry.id)).toEqual(["b", "c", "d"]);
    // An edit of the routine's conditions now leaves "b" out; "d" has left the source.
    const judged = observe(state(claimed), [event("a"), event("c")], {
      ...set,
      window: { ids: ["a", "b", "c"], atLimit: false },
    });
    expect(judged).toMatchObject({ kind: "claim", receipt: { event: { id: "c" } } });
    const after = state(judged);
    expect(after.pending.map((entry) => entry.id)).toEqual(["d"]);
    expect(after.seen).not.toContain("b");
  });

  it("catches up once or skips surviving offline events without an offline burst", () => {
    const baseline = state(observe());
    expect(observe(baseline, [event("1"), event("2")], { coverageGap: true })).toMatchObject({
      kind: "claim",
      receipt: { event: { id: "2" }, checkpoint: { pending: [], coverageGap: true } },
    });
    expect(
      observe(baseline, [event("1")], { coverageGap: true, missedRunPolicy: "skip" }),
    ).toMatchObject({ kind: "checkpoint", checkpoint: { pending: [], automaticStarts: 0 } });
  });
  it("retains a busy or routine-produced event for explicit review and preserves the finite limit", () => {
    const baseline = state(observe());
    const held = state(observe(baseline, [event("1")], { busy: true }));
    expect(held).toMatchObject({ phase: "held", reason: "busy-input", pending: [{ id: "1" }] });
    expect(observe(held, []).kind).toBe("checkpoint");
    expect(state(observe(baseline, [{ ...event("2"), routineOutput: true }]))).toMatchObject({
      phase: "held",
      reason: "routine-output",
    });
    expect(state(observe({ ...baseline, automaticStarts: 8 }, [event("3")]))).toMatchObject({
      phase: "needs-rearm",
      reason: "automatic-start-limit",
      automaticStarts: 8,
    });
  });

  it("keeps claiming events with no allowance set, and stops at an allowance the person set", () => {
    const { automaticStartLimit: _limit, ...unlimited } = trigger;
    const baseline = state(observe());
    const many = { ...baseline, automaticStarts: 40 };
    expect(observe(many, [event("41")], { trigger: unlimited })).toMatchObject({
      kind: "claim",
      receipt: { event: { id: "41" }, checkpoint: { automaticStarts: 41 } },
    });
    expect(
      state(observe(many, [event("41")], { trigger: { ...trigger, automaticStartLimit: 40 } })),
    ).toMatchObject({ phase: "needs-rearm", reason: "automatic-start-limit" });
  });

  it("forgets seen ids that left the source's window, so a long-lived routine never needs review for them", () => {
    const { automaticStartLimit: _limit, ...unlimited } = trigger;
    let checkpoint = state(
      observe(initial, [], { readsBack: true, window: { ids: [], atLimit: false } }),
    );
    // Three hundred items, one a look, each claimed: far past 256 seen ids.
    for (let number = 1; number <= 300; number += 1) {
      const ids = Array.from({ length: Math.min(number, 100) }, (_, index) => `${number - index}`);
      const result = observe(checkpoint, [event(String(number))], {
        trigger: unlimited,
        readsBack: true,
        window: { ids, atLimit: false },
      });
      expect(result.kind).toBe("claim");
      checkpoint = state(result);
    }
    expect(checkpoint.seen.length).toBeLessThanOrEqual(100);
    expect(checkpoint.automaticStarts).toBe(300);
    // A source that does not read back keeps every id until Re-arm, as before.
    expect(
      state(
        observe({ ...state(observe()), seen: Array.from({ length: 256 }, (_, i) => `s${i}`) }, [
          event("new"),
        ]),
      ),
    ).toMatchObject({ phase: "needs-rearm", reason: "source-limit" });
  });

  it("keeps more than thirty-two waiting events when no limit is set, and asks for review above a limit the person set", () => {
    const baseline = state(
      observe(initial, [], { readsBack: true, window: { ids: [], atLimit: false } }),
    );
    const burst = Array.from({ length: 40 }, (_, index) => event(`item-${index}`));
    const window = { ids: burst.map((item) => item.id), atLimit: false };
    // Forty items in one look: the oldest starts, the rest wait.
    const burstLook = observe(baseline, burst, { readsBack: true, window });
    expect(burstLook).toMatchObject({
      kind: "claim",
      receipt: { event: { id: "item-0" }, checkpoint: { phase: "watching" } },
    });
    expect(state(burstLook).pending).toHaveLength(39);
    // While that run is active they keep waiting, and the next free look
    // claims the next one.
    expect(observe(state(burstLook), burst, { readsBack: true, window, busy: true })).toMatchObject(
      { kind: "checkpoint", checkpoint: { phase: "watching" } },
    );
    expect(observe(state(burstLook), burst, { readsBack: true, window })).toMatchObject({
      kind: "claim",
      receipt: { event: { id: "item-1" } },
    });
    // A new item during a run is held for Review, as on any source: that hold
    // is what stops an issue routine whose runs open issues from starting
    // itself again.
    expect(
      state(
        observe(state(burstLook), [...burst, event("item-40")], {
          readsBack: true,
          window: { ids: [...window.ids, "item-40"], atLimit: false },
          busy: true,
        }),
      ),
    ).toMatchObject({ phase: "held", reason: "busy-input" });
    expect(
      state(
        observe(baseline, burst, {
          readsBack: true,
          window,
          trigger: { ...trigger, pendingLimit: 32 },
        }),
      ),
    ).toMatchObject({ phase: "needs-rearm", reason: "source-limit" });
    // A source that does not read back keeps its bound of thirty-two.
    expect(state(observe(state(observe()), burst))).toMatchObject({
      phase: "needs-rearm",
      reason: "source-limit",
    });
  });

  it("stays healthy with more than 256 waiting events, as waiting ids are kept out of seen", () => {
    const { automaticStartLimit: _limit, ...unlimited } = trigger;
    const look = (checkpoint: Parameters<typeof observe>[0], ids: ReadonlyArray<string>) =>
      observe(checkpoint, ids.map(event), {
        trigger: unlimited,
        readsBack: true,
        window: { ids, atLimit: false },
      });
    const baseline = state(
      observe(initial, [], { readsBack: true, window: { ids: [], atLimit: false } }),
    );
    const first = Array.from({ length: 200 }, (_, index) => `a${String(index).padStart(3, "0")}`);
    const second = Array.from({ length: 250 }, (_, index) => `b${String(index).padStart(3, "0")}`);
    const afterFirst = state(look(baseline, first));
    const afterSecond = look(afterFirst, second);
    expect(afterSecond.kind).toBe("claim");
    expect(state(afterSecond).pending.length).toBeGreaterThan(256);
    expect(state(afterSecond).seen.length).toBeLessThanOrEqual(256);
    const third = look(state(afterSecond), ["c000", ...second.slice(0, 200)]);
    expect(third).toMatchObject({ kind: "claim", receipt: { checkpoint: { phase: "watching" } } });
    expect(state(third).pending).toHaveLength(state(afterSecond).pending.length);
  });

  it("does not queue a waiting event twice when it leaves the window and is offered again", () => {
    const { automaticStartLimit: _limit, ...unlimited } = trigger;
    const look = (
      checkpoint: Parameters<typeof observe>[0],
      ids: ReadonlyArray<string>,
      busy = false,
    ) =>
      observe(checkpoint, ids.map(event), {
        trigger: unlimited,
        readsBack: true,
        window: { ids, atLimit: false },
        busy,
      });
    const baseline = state(
      observe(initial, [], { readsBack: true, window: { ids: [], atLimit: false } }),
    );
    const claimedA = state(look(baseline, ["a", "b"]));
    expect(claimedA.pending.map((item) => item.id)).toEqual(["b"]);
    const away = state(look(claimedA, [], true));
    expect(away.pending.map((item) => item.id)).toEqual(["b"]);
    const back = look(away, ["b"], true);
    expect(back).toMatchObject({ kind: "checkpoint", checkpoint: { phase: "watching" } });
    expect(state(back).pending.map((item) => item.id)).toEqual(["b"]);
    const claimedB = look(state(back), ["b"]);
    expect(claimedB).toMatchObject({ kind: "claim", receipt: { event: { id: "b" } } });
    expect(state(claimedB).pending).toEqual([]);
    expect(look(state(claimedB), ["b"])).toMatchObject({
      kind: "checkpoint",
      checkpoint: { phase: "watching", pending: [] },
    });
  });

  it("reports acknowledged event ids only for baselined, claimed, or dropped events and never while busy", () => {
    const baselined = observe(initial, [event("base-1"), event("base-2")]);
    expect(baselined.acknowledgedEventIds).toEqual(["base-1", "base-2"]);

    const baseline = state(baselined);
    const claimed = observe(baseline, [event("base-1"), event("base-2"), event("a"), event("b")]);
    expect(claimed.kind).toBe("claim");
    expect(claimed.acknowledgedEventIds).toEqual(["a"]);

    // While busy, neither pending events nor fresh arrivals are acknowledged.
    const whileBusy = observe(
      state(claimed),
      [event("base-1"), event("base-2"), event("a"), event("b")],
      {
        busy: true,
      },
    );
    expect(whileBusy.acknowledgedEventIds).toBeUndefined();
    const busyFresh = observe(
      state(claimed),
      [event("base-1"), event("base-2"), event("a"), event("b"), event("c")],
      {
        busy: true,
      },
    );
    expect(busyFresh.acknowledgedEventIds).toBeUndefined();

    // Coverage gaps acknowledge every dropped event plus any claimed event.
    const skipped = observe(baseline, [event("g-1"), event("g-2")], {
      coverageGap: true,
      missedRunPolicy: "skip",
    });
    expect(skipped.acknowledgedEventIds).toEqual(["g-1", "g-2"]);
    const runOnce = observe(baseline, [event("g-1"), event("g-2"), event("g-3")], {
      coverageGap: true,
      missedRunPolicy: "run-once",
    });
    expect(runOnce.kind).toBe("claim");
    expect(runOnce.acknowledgedEventIds).toEqual(["g-1", "g-2", "g-3"]);
  });
});
