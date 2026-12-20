import { describe, expect, it } from "vitest";

import {
  designStudioVisitToReturnTo,
  openDesignStudio,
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

describe("opening Design Studio", () => {
  function opening(
    threads: ReadonlyArray<{ readonly threadId: string; readonly title: string }>,
    design:
      | { readonly threadId: string; readonly canvasId: string; readonly title: string }
      | undefined,
    visit?: { readonly threadId: string; readonly canvasId: string; readonly title: string },
  ) {
    const calls: Array<string> = [];
    let open: string | undefined;
    return {
      calls,
      steps: {
        visit,
        threads,
        openThread: async (thread: { readonly threadId: string }) => {
          calls.push(`open ${thread.threadId}`);
          open = thread.threadId;
          return true;
        },
        // The design is only found once its thread is open, as from Code mode.
        readDesign: async (thread: { readonly threadId: string }) =>
          open === thread.threadId ? design : undefined,
        showDesign: (shown: { readonly canvasId: string }) => {
          calls.push(`show ${shown.canvasId}`);
        },
        createDesign: async (thread: { readonly threadId: string }) => {
          calls.push(`design beside ${thread.threadId}`);
        },
        createThread: async () => {
          calls.push("new thread");
        },
      },
    };
  }

  it("opens the studio's thread before reading its design, so no second thread is made", async () => {
    const run = opening([{ threadId: "c", title: "Design Studio" }], {
      threadId: "c",
      canvasId: "canvas-c",
      title: "Untitled design",
    });
    await openDesignStudio(run.steps);
    expect(run.calls).toEqual(["open c", "show canvas-c"]);
  });

  it("draws a blank design beside the studio's thread when it has none", async () => {
    const run = opening([{ threadId: "c", title: "Design Studio" }], undefined);
    await openDesignStudio(run.steps);
    expect(run.calls).toEqual(["open c", "design beside c"]);
  });

  it("makes a new thread only when no open thread is the studio's", async () => {
    const run = opening([{ threadId: "a", title: "Why does the sidebar jump" }], undefined);
    await openDesignStudio(run.steps);
    expect(run.calls).toEqual(["new thread"]);
  });

  it("returns to the remembered design", async () => {
    const run = opening(
      [
        { threadId: "a", title: "Design Studio" },
        { threadId: "thread-1", title: "Design Studio" },
      ],
      undefined,
      visit,
    );
    await openDesignStudio(run.steps);
    expect(run.calls).toEqual(["open thread-1", "show canvas-1"]);
  });

  it("makes a new thread when the studio's thread will not open", async () => {
    const run = opening([{ threadId: "thread-1", title: "Design Studio" }], undefined, visit);
    const refused = {
      ...run.steps,
      openThread: async (thread: { readonly threadId: string }) => {
        run.calls.push(`open ${thread.threadId}`);
        return false;
      },
    };
    await openDesignStudio(refused);
    // Remembered and named are the same thread here: it is asked once.
    expect(run.calls).toEqual(["open thread-1", "new thread"]);
  });

  it("turns to the studio's next thread when the remembered one will not open", async () => {
    const design = { threadId: "b", canvasId: "canvas-b", title: "Untitled design" };
    const run = opening(
      [
        { threadId: "thread-1", title: "Design Studio" },
        { threadId: "b", title: "Design Studio" },
      ],
      design,
      visit,
    );
    const steps = {
      ...run.steps,
      openThread: async (thread: { readonly threadId: string }) => {
        run.calls.push(`open ${thread.threadId}`);
        return thread.threadId !== "thread-1";
      },
      readDesign: async () => design,
    };
    await openDesignStudio(steps);
    expect(run.calls).toEqual(["open thread-1", "open b", "show canvas-b"]);
  });
});
