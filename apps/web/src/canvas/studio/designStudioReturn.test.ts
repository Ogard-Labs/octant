import { describe, expect, it } from "vitest";

import {
  designStudioVisitToReturnTo,
  openDesignStudioThreadByName,
  readDesignStudioVisit,
  rememberDesignStudioVisit,
} from "./designStudioReturn";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const visit = { threadId: "thread-1", canvasId: "canvas-1", title: "Untitled design" };

describe("Design Studio return", () => {
  it("returns to the last Design Studio thread while it is still open", () => {
    const storage = memoryStorage();
    rememberDesignStudioVisit(visit, storage);
    const target = designStudioVisitToReturnTo(readDesignStudioVisit(storage), [
      { threadId: "other" },
      { threadId: "thread-1" },
    ]);
    expect(target?.visit.canvasId).toBe("canvas-1");
    expect(target?.thread.threadId).toBe("thread-1");
  });

  it("makes a new thread when the last one is settled, snoozed or gone", () => {
    expect(
      designStudioVisitToReturnTo(visit, [
        { threadId: "thread-1", completedAt: "2026-12-18T00:00:00Z" },
      ]),
    ).toBeUndefined();
    expect(
      designStudioVisitToReturnTo(visit, [{ threadId: "thread-1", snooze: { until: "later" } }]),
    ).toBeUndefined();
    expect(designStudioVisitToReturnTo(visit, [{ threadId: "thread-2" }])).toBeUndefined();
    expect(designStudioVisitToReturnTo(undefined, [{ threadId: "thread-1" }])).toBeUndefined();
  });

  it("ignores a stored value it cannot read", () => {
    const storage = memoryStorage();
    storage.setItem("octant.design-studio.last.v1", "{not json");
    expect(readDesignStudioVisit(storage)).toBeUndefined();
  });
});

describe("returning to Design Studio without a remembered visit", () => {
  it("finds the newest open thread the studio named and passes over settled ones", () => {
    const threads = [
      { threadId: "a", title: "Why does the sidebar jump" },
      { threadId: "b", title: "Design Studio", completedAt: "2026-12-17T10:00:00.000Z" },
      { threadId: "c", title: "Design Studio" },
      { threadId: "d", title: "Design Studio" },
    ];
    expect(openDesignStudioThreadByName(threads)?.threadId).toBe("c");
    expect(openDesignStudioThreadByName(threads.slice(0, 2))).toBeUndefined();
  });
});
