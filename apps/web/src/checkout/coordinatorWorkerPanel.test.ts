import { decodeUtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { listedWorkerStanding } from "../agents/coordinatorWorkers";
import {
  coordinatorWorkerRows,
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
    expect(coordinatorWorkerState(worker({ id: "h", unread: true }))).toBe("finished");
    expect(coordinatorWorkerState(worker({ id: "i", unread: true, latestTurnFailed: true }))).toBe(
      "failed",
    );
    // Looking at it does not mend it, and a settled one is put away.
    expect(coordinatorWorkerState(worker({ id: "k", latestTurnFailed: true }))).toBe("failed");
    expect(
      coordinatorWorkerState(worker({ id: "l", latestTurnFailed: true, markedDone: true })),
    ).toBe("settled");
    expect(coordinatorWorkerState(worker({ id: "j", unread: true, limited: {} }))).toBe("idle");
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
    const listed = { threadId: "w", title: "Worker w", workDone: true } as const;
    expect(listedWorkerStanding({ ...listed, activity: "working" })).toBe("working");
    expect(listedWorkerStanding({ ...listed, activity: "attention" })).toBe("needs-you");
    expect(listedWorkerStanding(listed)).toBe("settled");
    expect(listedWorkerStanding({ threadId: "w", title: "Worker w", latestTurnFailed: true })).toBe(
      "failed",
    );
  });

  it("lists only this coordinator's workers, newest change first, each with where it stands", () => {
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
    expect(rows.map((row) => row.state)).toEqual(["in-review", "working", "needs-you", "settled"]);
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
