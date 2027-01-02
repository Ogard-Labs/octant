import { decodeUtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { listedWorkerStanding } from "../agents/coordinatorWorkers";
import {
  activeCoordinatorWorkers,
  coordinatorWorkerRows,
  coordinatorWorkerState,
  coordinatorWorkersStanding,
  type CoordinatorWorkerRow,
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

/** A thread no coordinator started. */
function ownThread(id: string, extra: Partial<CoordinatorWorkerSource> = {}) {
  const { coordinatorThreadId: _none, ...own } = worker({ id, ...extra });
  return own;
}

const pullRequest = (state: string) =>
  ({
    items: [{ identity: { number: 7 }, state, checks: "passing" }],
    hiddenCount: 0,
  }) as never;

describe("the Workers panel's rows", () => {
  it("lists the threads a person put there with the workers, marked as theirs", () => {
    const rows = coordinatorWorkerRows(
      [
        worker({ id: "started" }),
        ownThread("put", { directorThreadId: "c" as never }),
        ownThread("other", { directorThreadId: "d" as never }),
        ownThread("plain"),
      ],
      "c",
      () => "Model",
    );
    expect(rows.map(({ threadId, directed }) => [threadId, directed])).toEqual([
      ["started", undefined],
      ["put", true],
    ]);
  });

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

  it("says how far a running worker is only from the task list its agent keeps", () => {
    const running = { executing: true, turnProgress: { completed: 2, total: 5 } };
    const rows = coordinatorWorkerRows(
      [
        worker({
          id: "testing",
          ...running,
          liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
          updatedAt: "6" as never,
        }),
        worker({ id: "between-steps", ...running, updatedAt: "5" as never }),
        // Steps already run do not say how many are left.
        worker({
          id: "no-list",
          executing: true,
          turnProgress: { completed: 9 },
          updatedAt: "4" as never,
        }),
        worker({ id: "asks", ...running, awaitingInput: true, updatedAt: "3" as never }),
        worker({ id: "rests", turnProgress: running.turnProgress, updatedAt: "2" as never }),
        worker({ id: "just-begun", executing: true, updatedAt: "1" as never }),
      ],
      "c",
      () => "Sonnet 5.5",
    );
    expect(rows.map((row) => [row.threadId, row.progress])).toEqual([
      ["testing", { count: "2 of 5", step: "Running bun run test" }],
      ["between-steps", { count: "2 of 5", step: "Thinking" }],
      ["no-list", undefined],
      ["asks", undefined],
      ["rests", undefined],
      ["just-begun", undefined],
    ]);
  });

  it("names every pull request still open, past the one its row shows", () => {
    const items = ["merged", "open", "closed", "draft", "unknown"].map((state, index) => ({
      identity: { number: index + 1 },
      state,
      checks: "passing",
    }));
    const [several, landed] = coordinatorWorkerRows(
      [
        worker({
          id: "several",
          pullRequestSummaries: { items, hiddenCount: 0 } as never,
          updatedAt: "2" as never,
        }),
        worker({
          id: "landed",
          pullRequestSummaries: pullRequest("merged"),
          updatedAt: "1" as never,
        }),
      ],
      "c",
      () => "Sonnet 5.5",
    );
    expect(several?.pullRequest?.identity).toEqual({ number: 1 });
    expect(several?.openPullRequests).toEqual([{ number: 2 }, { number: 4 }, { number: 5 }]);
    expect(landed?.pullRequest?.identity).toEqual({ number: 7 });
    expect(landed).not.toHaveProperty("openPullRequests");
  });
});

describe("where a coordinator's workers stand together", () => {
  const rows = (...states: ReadonlyArray<CoordinatorWorkerRow["state"]>) =>
    states.map((state, index) => ({ threadId: String(index), state }) as CoordinatorWorkerRow);

  it("counts those in hand, the ones that wait for the person first", () => {
    expect(
      activeCoordinatorWorkers(
        rows("working", "settled", "needs-you", "idle", "failed", "working", "in-review"),
      ).map((row) => [row.threadId, row.state]),
    ).toEqual([
      ["2", "needs-you"],
      ["0", "working"],
      ["5", "working"],
    ]);
  });

  it("says one word where all stand alike, and counts each state where they do not", () => {
    expect(coordinatorWorkersStanding(rows("working", "working"))).toEqual({
      state: "working",
      words: "Working",
    });
    expect(coordinatorWorkersStanding(rows("working", "needs-you", "working"))).toEqual({
      state: "needs-you",
      words: "1 needs you, 2 working",
    });
    expect(coordinatorWorkersStanding(rows("needs-you", "needs-you")).words).toBe("2 need you");
    expect(coordinatorWorkersStanding(rows("in-review", "failed", "finished"))).toEqual({
      state: "failed",
      words: "1 failed, 1 finished, 1 in review",
    });
  });
});
