import { describe, expect, it } from "vitest";
import { samePollingData } from "./samePollingData";

describe("samePollingData", () => {
  it("keeps object identity when two decoded snapshots describe the same data", () => {
    const left = {
      threads: [{ id: "a", title: "Notes", activity: 3 }],
      activity: [{ threadId: "a", lastSequence: 3 }],
    };
    const right = {
      threads: [{ id: "a", title: "Notes", activity: 3 }],
      activity: [{ threadId: "a", lastSequence: 3 }],
    };
    expect(samePollingData(left, right)).toBe(true);
    expect(
      samePollingData(left, { ...right, activity: [{ threadId: "a", lastSequence: 4 }] }),
    ).toBe(false);
  });

  it("treats equal arrays as the same regardless of allocation", () => {
    expect(samePollingData(["ready", "waiting"], ["ready", "waiting"])).toBe(true);
    expect(samePollingData(["ready"], ["waiting"])).toBe(false);
  });

  it("distinguishes Date, Set, and Map values by their contents", () => {
    expect(samePollingData(new Date(1000), new Date(1000))).toBe(true);
    expect(samePollingData(new Date(1000), new Date(2000))).toBe(false);
    expect(samePollingData(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(true);
    expect(samePollingData(new Set(["a"]), new Set(["b"]))).toBe(false);
    expect(samePollingData(new Map([["a", 1]]), new Map([["a", 1]]))).toBe(true);
    expect(samePollingData(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false);
  });
});
