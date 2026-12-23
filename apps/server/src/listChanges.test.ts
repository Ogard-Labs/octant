import { immutableProjection } from "./persistence/immutableProjection";
import { describe, expect, it } from "vitest";
import { ListChanges } from "./listChanges";

const reader = { kind: "local-window", windowId: "window", capabilityGeneration: 1 } as const;
const a = { id: "a", title: "A" };
const b = { id: "b", title: "B" };
const c = { id: "c", title: "C" };

function begin(cache: ListChanges) {
  const answer = cache.answer("start", reader, { threads: [a, b] });
  if (!("cursor" in answer)) throw new Error("Expected a negotiated answer.");
  return answer.cursor;
}

describe("navigation baselines", () => {
  it("sends an order only when the surviving keys and appended rows cannot reconstruct it", () => {
    const cache = new ListChanges();
    expect(cache.answer(begin(cache), reader, { threads: [a, b, c] })).toMatchObject({
      kind: "delta",
      value: { threads: [c] },
      order: {},
      removed: {},
    });
    expect(cache.answer(begin(cache), reader, { threads: [c, b] })).toMatchObject({
      kind: "delta",
      value: { threads: [c] },
      order: { threads: ["c", "b"] },
      removed: { threads: ["a"] },
    });
    expect(cache.answer(begin(cache), reader, { threads: [b, a] })).toMatchObject({
      kind: "delta",
      value: { threads: [] },
      order: { threads: ["b", "a"] },
    });
  });

  it("keeps live updates, session overrides and removals exact across shared thread rows", () => {
    const cache = new ListChanges();
    const first = immutableProjection({ ...a, version: 1 });
    const second = immutableProjection({ ...b, version: 1 });
    const page = { threads: [first, second], runtime: [{ threadId: "a", executing: false }] };
    const initial = cache.answer("start", reader, page);
    if (!("cursor" in initial)) throw new Error("Expected a negotiated answer.");
    const runtime = [{ threadId: "a", executing: true }];
    const live = cache.answer(initial.cursor, reader, { ...page, runtime });
    expect(live).toMatchObject({ kind: "delta", value: { threads: [], runtime } });
    if (!("cursor" in live)) throw new Error("Expected a negotiated answer.");
    const override = { ...first, executionPolicy: "full-access" };
    const moved = cache.answer(live.cursor, reader, { threads: [second, override], runtime });
    expect(moved).toMatchObject({
      kind: "delta",
      value: { threads: [override], runtime: [] },
      order: { threads: ["b", "a"] },
    });
    if (!("cursor" in moved)) throw new Error("Expected a negotiated answer.");
    expect(cache.answer(moved.cursor, reader, { threads: [first], runtime })).toMatchObject({
      kind: "delta",
      value: { threads: [first] },
      removed: { threads: ["b"] },
    });
  });

  it("preserves the cursor if a later table makes a live update too large", () => {
    const cache = new ListChanges();
    const runtime = [{ threadId: "a", executing: false }];
    const first = cache.answer("start", reader, { runtime });
    if (!("cursor" in first)) throw new Error("Expected a negotiated answer.");
    const changed = [{ threadId: "a", executing: true }];
    const oversized = {
      runtime: changed,
      activity: [{ threadId: "b", text: "x".repeat(8_000_000) }],
    };
    expect(cache.answer(first.cursor, reader, oversized)).toBe(oversized);
    const next = cache.answer(first.cursor, reader, { runtime: changed });
    expect(next).toMatchObject({ kind: "delta", value: { runtime: changed } });
    if (!("cursor" in next)) throw new Error("Expected a negotiated answer.");
    expect(cache.answer(next.cursor, reader, { runtime: changed })).toMatchObject({
      kind: "delta",
      value: { runtime: [] },
    });
  });

  it("compares nested changes even on the same shallow-frozen row and version", () => {
    const cache = new ListChanges();
    const delivery = { branch: "main" };
    const row = Object.freeze({ id: "a", version: 1, delivery });
    const answer = cache.answer("start", reader, { threads: [row] });
    if (!("cursor" in answer)) throw new Error("Expected a negotiated answer.");
    delivery.branch = "topic";
    expect(cache.answer(answer.cursor, reader, { threads: [row] })).toMatchObject({
      kind: "delta",
      value: { threads: [row] },
    });
  });

  it("replaces on expiry, consumption, capability rotation, eviction and large changes", () => {
    let now = 0;
    const cache = new ListChanges(() => now);
    const cursor = begin(cache);
    const page = { threads: [a, b] };
    expect(cache.answer(cursor, { ...reader, capabilityGeneration: 2 }, page)).toMatchObject({
      kind: "full",
      value: page,
    });
    expect(cache.answer(cursor, reader, page)).toMatchObject({ kind: "delta" });
    expect(cache.answer(cursor, reader, page)).toMatchObject({ kind: "full", value: page });
    const expired = begin(cache);
    now += 60_001;
    expect(cache.answer(expired, reader, page)).toMatchObject({ kind: "full", value: page });
    const evicted = begin(cache);
    for (let i = 0; i < 32; i++) begin(cache);
    expect(cache.answer(evicted, reader, page)).toMatchObject({ kind: "full", value: page });
    const many = { threads: Array.from({ length: 513 }, (_, i) => ({ id: String(i) })) };
    expect(cache.answer(begin(cache), reader, many)).toMatchObject({ kind: "full", value: many });
  });
});
