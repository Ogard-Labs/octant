import { decodeUtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { workCoordinatorWorkerState } from "../work/workCoordinatorWorkerPanel";
import {
  coordinatorWorkerRows,
  coordinatorWorkerSections,
  coordinatorWorkerState,
  type CoordinatorWorkerSource,
} from "./coordinatorWorkerPanel";

function worker(overrides: Partial<CoordinatorWorkerSource> & { readonly id: string }) {
  const { id, ...rest } = overrides;
  return {
    threadId: id,
    title: `Worker ${id}`,
    projectId: "p",
    providerInstanceId: "i",
    lifecycle: "active",
    coordinatorThreadId: "c",
    modelId: "m",
    ...rest,
  } as unknown as CoordinatorWorkerSource;
}

const pullRequest = (state: string) =>
  ({
    items: [{ identity: { number: 7 }, state, checks: "passing" }],
    hiddenCount: 0,
  }) as never;

describe("the Workers panel's rows", () => {
  it("reads a worker's state from host facts, with a request outranking every other word", () => {
    expect(coordinatorWorkerState(worker({ id: "a", awaitingInput: true, executing: true }))).toBe(
      "needs-you",
    );
    expect(coordinatorWorkerState(worker({ id: "b", executing: true }))).toBe("working");
    expect(coordinatorWorkerState(worker({ id: "c" }))).toBe("idle");
    expect(
      coordinatorWorkerState(worker({ id: "d", pullRequestSummaries: pullRequest("open") })),
    ).toBe("in-review");
  });

  it.each(["merged", "closed"])(
    "keeps a worker open after a PR is %s until the host settles it",
    (state) => {
      const thread = worker({ id: "e", pullRequestSummaries: pullRequest(state) });
      expect(coordinatorWorkerState(thread)).toBe("idle");
      expect(
        coordinatorWorkerState({
          ...thread,
          completedAt: decodeUtcTimestamp("2026-11-15T12:00:00.000Z"),
        }),
      ).toBe("settled");
    },
  );

  it("shows active work before legacy marks or PR state in both modes", () => {
    expect(coordinatorWorkerState(worker({ id: "f", executing: true, markedDone: true }))).toBe(
      "working",
    );
    expect(
      coordinatorWorkerState(
        worker({ id: "g", executing: true, pullRequestSummaries: pullRequest("open") }),
      ),
    ).toBe("working");
    expect(workCoordinatorWorkerState({ activity: "working", workDone: true })).toBe("working");
    expect(workCoordinatorWorkerState({ activity: "attention", workDone: true })).toBe("needs-you");
    expect(workCoordinatorWorkerState({ workDone: true })).toBe("settled");
  });

  it("lists only this coordinator's workers, newest change first, and files them in the four sections", () => {
    const rows = coordinatorWorkerRows(
      [
        worker({
          id: "old",
          markedDone: true,
          updatedAt: "1" as never,
        }),
        worker({ id: "ask", awaitingInput: true, updatedAt: "2" as never }),
        worker({ id: "run", executing: true, updatedAt: "3" as never }),
        worker({ id: "pr", pullRequestSummaries: pullRequest("open"), updatedAt: "4" as never }),
        worker({ id: "other", coordinatorThreadId: "elsewhere" as never }),
      ],
      "c",
      () => "Sonnet 5.5",
    );
    expect(rows.map((row) => row.threadId)).toEqual(["pr", "run", "ask", "old"]);
    expect(rows[0]?.modelLabel).toBe("Sonnet 5.5");
    const sections = coordinatorWorkerSections(rows);
    expect(sections.needsYou.map((row) => row.threadId)).toEqual(["ask"]);
    expect(sections.working.map((row) => row.threadId)).toEqual(["run"]);
    expect(sections.inReview.map((row) => row.threadId)).toEqual(["pr"]);
    expect(sections.settled.map((row) => row.threadId)).toEqual(["old"]);
  });

  it("says why beside the model when a worker did not start on its role's main model", () => {
    const rows = coordinatorWorkerRows(
      [
        worker({
          id: "fell",
          coordinatorChoice: {
            role: "default",
            rank: { fallback: 1 },
            reason: "main at usage limit until 14:00",
          },
          updatedAt: "2" as never,
        }),
        worker({
          id: "main",
          coordinatorChoice: { role: "default", rank: "main" },
          updatedAt: "1" as never,
        }),
      ],
      "c",
      () => "Sonnet 5.5",
    );
    expect(rows.map((row) => row.modelLabel)).toEqual([
      "Sonnet 5.5 · fallback: main at usage limit until 14:00",
      "Sonnet 5.5",
    ]);
  });

  it("carries the review flow a worker was started with, and none for a worker started without one", () => {
    const rows = coordinatorWorkerRows(
      [
        worker({ id: "flow", coordinatorFlow: "Security", updatedAt: "2" as never }),
        worker({ id: "plain", updatedAt: "1" as never }),
      ],
      "c",
      () => "Sonnet 5.5",
    );
    expect(rows.map((row) => [row.threadId, row.flow])).toEqual([
      ["flow", "Security"],
      ["plain", undefined],
    ]);
    expect(rows[1]).not.toHaveProperty("flow");
  });
});
