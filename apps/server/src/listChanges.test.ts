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
