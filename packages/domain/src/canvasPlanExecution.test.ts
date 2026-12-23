import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasVersionId,
  type CanvasPlanBlock,
  type CanvasPlanTaskStatus,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { previewCanvasPlanExecution } from "./canvasPlanExecution";
import { validateCanvasPlanGraph } from "./canvasPolicy";

const version = {
  versionId: decodeCanvasVersionId("11111111-1111-4111-8111-111111111111"),
  sequence: 4,
};

function task(
  taskId: string,
  dependsOn: readonly string[] = [],
  status: CanvasPlanTaskStatus = "todo",
) {
  return { taskId, title: taskId, phaseId: "build", dependsOn, status };
}

function plan(...tasks: ReadonlyArray<ReturnType<typeof task>>): CanvasPlanBlock {
  const block = decodeCanvasBlock({
    kind: "plan",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "work",
    title: "Ranges",
    phases: [{ phaseId: "build", title: "Build" }],
    tasks,
  });
  if (block.kind !== "plan") throw new Error("Expected a plan");
  return block;
}

function preview(block: CanvasPlanBlock) {
  return previewCanvasPlanExecution(block, version, version);
}

describe("Code plan execution preview", () => {
  it("fits ready tasks in dependency order and queues only the excess, defaulting to three", () => {
    const block = plan(
      task("docs", ["parser", "formatter"]),
      task("tests"),
      task("formatter"),
      task("parser"),
      task("examples"),
      task("review", ["examples"]),
    );
    expect(preview(block)).toMatchObject({
      kind: "preview",
      readyCount: 4,
      concurrentCount: 3,
      queuedCount: 1,
      waitingCount: 2,
      tasks: [
        { task: { taskId: "parser" }, state: "ready" },
        { task: { taskId: "formatter" }, state: "ready" },
        { state: "waiting", waitingOn: ["parser", "formatter"] },
        { task: { taskId: "tests" }, state: "ready" },
        { task: { taskId: "examples" }, state: "queued", waitingOn: [] },
        { state: "waiting", waitingOn: ["examples"] },
      ],
    });
    expect(previewCanvasPlanExecution(block, version, version, 1)).toMatchObject({
      readyCount: 4,
      concurrentCount: 1,
      queuedCount: 3,
      waitingCount: 2,
      tasks: [
        { state: "ready" },
        { state: "queued" },
        { state: "waiting" },
        { state: "queued" },
        { state: "queued" },
        { state: "waiting" },
      ],
    });
  });

  it("counts only new starts against the chosen limit, even at eight", () => {
    const block = plan(
      task("ongoing", [], "doing"),
      task("held", [], "blocked"),
      task("later", ["held"]),
      task("finished", [], "done"),
      ...Array.from({ length: 9 }, (_, index) => task("t" + index, ["finished"])),
    );
    expect(previewCanvasPlanExecution(block, version, version, 8)).toMatchObject({
      readyCount: 9,
      concurrentCount: 8,
      queuedCount: 1,
      waitingCount: 0,
      tasks: expect.arrayContaining([
        expect.objectContaining({ task: task("t8", ["finished"]), state: "queued" }),
      ]),
    });
  });

  it.each([-1, 0, 1.5, 9, Number.NaN, Infinity])(
    "refuses an invalid worker count (%s) without estimating a partial result",
    (workers) => {
      const block = plan(task("a"));
      expect(previewCanvasPlanExecution(block, version, version, workers)).toEqual({
        kind: "invalid",
        message: expect.stringMatching(/1.*8/),
      });
    },
  );

  it("shows independent work together and releases the next task only after both prerequisites finish", () => {
    const examples = task("examples", ["parser", "formatter"]);
    const parser = task("parser");
    const formatter = task("formatter");
    expect(preview(plan(examples, parser, formatter))).toMatchObject({
      kind: "preview",
      readyCount: 2,
      tasks: [
        { task: parser, state: "ready" },
        { task: formatter, state: "ready" },
        { task: examples, state: "waiting", waitingOn: ["parser", "formatter"] },
      ],
    });
    const parsed = task("parser", [], "done");
    expect(preview(plan(examples, parsed, formatter))).toMatchObject({
      readyCount: 1,
      tasks: [
        { state: "done" },
        { state: "ready" },
        { state: "waiting", waitingOn: ["formatter"] },
      ],
    });
    expect(preview(plan(examples, parsed, task("formatter", [], "done")))).toMatchObject({
      readyCount: 1,
      tasks: [{ state: "done" }, { state: "done" }, { state: "ready" }],
    });
  });

  it("keeps blocked descendants and work already in progress out of the ready count", () => {
    expect(
      preview(
        plan(
          task("a", [], "blocked"),
          task("b", ["a"]),
          task("c", ["b"]),
          task("d", [], "doing"),
          task("e", ["d"]),
          task("f"),
        ),
      ),
    ).toMatchObject({
      readyCount: 1,
      tasks: [
        { state: "blocked" },
        { state: "blocked", waitingOn: ["a"] },
        { state: "blocked", waitingOn: ["b"] },
        { state: "doing" },
        { state: "waiting", waitingOn: ["d"] },
        { state: "ready" },
      ],
    });
  });

  it("does not invent work for an empty or completed plan", () => {
    expect(preview(plan())).toMatchObject({ kind: "preview", readyCount: 0, tasks: [] });
    expect(preview(plan(task("a", [], "done")))).toMatchObject({ kind: "preview", readyCount: 0 });
  });

  it("requires the exact current version ID and sequence", () => {
    const block = plan(task("a"));
    for (const head of [
      { ...version, sequence: 5 },
      { ...version, versionId: decodeCanvasVersionId("22222222-2222-4222-8222-222222222222") },
    ]) {
      expect(previewCanvasPlanExecution(block, version, head).kind).toBe("stale");
      expect(previewCanvasPlanExecution(block, version, head, 0)).toEqual({ kind: "stale" });
    }
    expect(previewCanvasPlanExecution(block, version, undefined).kind).toBe("unavailable");
    expect(previewCanvasPlanExecution(block, version, undefined, 9)).toEqual({
      kind: "unavailable",
    });
  });

  it.each([
    [plan(task("a"), task("a")), /duplicate/i],
    [plan(task("a", ["b"])), /missing|does not hold/i],
    [plan(task("a", ["a"])), /self|does not hold/i],
    [plan(task("a"), task("b", ["a", "a"])), /twice|repeats/i],
    [plan(task("a"), task("b", ["c"], "done"), task("c", ["d"]), task("d", ["b"])), /circular/i],
    [plan({ ...task("a"), phaseId: "other" }), /missing phase/i],
  ] as const)(
    "refuses the entire invalid graph, including completed tasks (%#)",
    (block, reason) => {
      expect(preview(block)).toEqual({ kind: "invalid", message: expect.stringMatching(reason) });
    },
  );

  it("bounds the whole selection independently of Canvas storage and reports each excess", () => {
    const tasks = Array.from({ length: 20 }, (_, index) => task("t" + index, [], "done"));
    const dependencies = tasks.slice(0, 8).map(({ taskId }) => taskId);
    expect(preview(plan(...tasks.slice(0, 19), task("last", dependencies)))).toMatchObject({
      kind: "preview",
      readyCount: 1,
    });
    const tooMany = plan(...tasks, task("last"));
    const tooWide = plan(...tasks.slice(0, 19), task("last", [...dependencies, "t8"]));
    const repeated = plan(task("a"), task("b", ["a", "a"]));
    for (const block of [tooMany, tooWide, repeated]) {
      expect(() => validateCanvasPlanGraph(block)).not.toThrow();
    }
    expect(preview(tooMany)).toMatchObject({
      kind: "invalid",
      message: expect.stringMatching(/21.*20/),
    });
    expect(preview(tooWide)).toMatchObject({
      kind: "invalid",
      message: expect.stringMatching(/last.*9.*8/),
    });
  });
});
