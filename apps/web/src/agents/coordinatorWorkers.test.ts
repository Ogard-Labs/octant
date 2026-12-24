import { describe, expect, it } from "vitest";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { coordinatorChoiceNote, coordinatorWorkersOf } from "./coordinatorWorkers";

const coordinator: ChatThreadNavigationItem = {
  threadId: "coordinator",
  title: "Backlog",
  coordinator: true,
};

function worker(
  threadId: string,
  more: Partial<ChatThreadNavigationItem> = {},
): ChatThreadNavigationItem {
  return { threadId, title: `Worker ${threadId}`, coordinatorThreadId: "coordinator", ...more };
}

const pullRequest = (state: string) =>
  ({
    items: [{ identity: { number: 7 }, state, checks: "passing" }],
    hiddenCount: 0,
  }) as never;

describe("coordinatorWorkersOf", () => {
  it("names a coordinator's workers with the state the thread list shows for each", () => {
    const workers = coordinatorWorkersOf(
      [
        coordinator,
        worker("a", {
          activity: "working",
          provider: { driverKind: "codex", displayName: "Codex" },
        }),
        worker("b", { activity: "attention" }),
        worker("c", { completedAt: "2026-11-10T12:00:00.000Z" }),
        worker("d", { unread: true }),
        worker("g", { markedDone: true, completedAt: "2026-11-10T12:00:00.000Z" }),
        worker("h", {}),
        worker("i", { unread: true, pullRequests: pullRequest("open") }),
        worker("j", { pullRequests: pullRequest("merged") }),
        // Another coordinator's worker, and an ordinary thread.
        { threadId: "e", title: "Elsewhere", coordinatorThreadId: "other" },
        { threadId: "f", title: "On its own" },
      ],
      "coordinator",
    );

    expect(workers).toEqual([
      {
        threadId: "a",
        title: "Worker a",
        provider: { driverKind: "codex", displayName: "Codex" },
        state: "working",
      },
      { threadId: "b", title: "Worker b", state: "needs-you" },
      { threadId: "c", title: "Worker c", state: "settled" },
      { threadId: "d", title: "Worker d", state: "finished" },
      { threadId: "g", title: "Worker g", state: "settled" },
      { threadId: "h", title: "Worker h", state: "idle" },
      // As the Workers panel says them: an open pull request is In review, and a merged
      // one settles nothing by itself.
      { threadId: "i", title: "Worker i", state: "in-review" },
      { threadId: "j", title: "Worker j", state: "idle" },
    ]);
  });

  it("names none for a thread that is not a coordinator, even one other threads point at", () => {
    const threads = [{ ...coordinator, coordinator: false }, worker("a")];

    expect(coordinatorWorkersOf(threads, "coordinator")).toBeUndefined();
    expect(coordinatorWorkersOf([coordinator, worker("a")], "a")).toBeUndefined();
    expect(coordinatorWorkersOf([coordinator, worker("a")], undefined)).toBeUndefined();
  });

  it("names none for a coordinator that has started no workers", () => {
    expect(coordinatorWorkersOf([coordinator], "coordinator")).toBeUndefined();
  });

  it("shows each worker's model and why it is not the main pick", () => {
    const workers = coordinatorWorkersOf(
      [
        coordinator,
        worker("main", {
          providerInstanceId: "p1",
          modelId: "sonnet",
          coordinatorChoice: { role: "default", rank: "main" },
        }),
        worker("fallback", {
          providerInstanceId: "p1",
          modelId: "astra",
          coordinatorChoice: {
            role: "default",
            rank: { fallback: 1 },
            reason: "main Sonnet 5.5 at usage limit until 14:00 UTC",
          },
        }),
        worker("chosen", {
          providerInstanceId: "p1",
          modelId: "opus",
          coordinatorChoice: { role: "deep", rank: "main", why: "touches three packages" },
        }),
      ],
      "coordinator",
      (model) => `${model.modelId} name`,
    );
    expect(workers?.map((entry) => [entry.model, entry.choiceNote])).toEqual([
      ["sonnet name", undefined],
      ["astra name", "fallback: main Sonnet 5.5 at usage limit until 14:00 UTC"],
      ["opus name", "chosen: touches three packages"],
    ]);
  });

  it("says when the worker borrowed a lower tier or a person picked its model", () => {
    expect(
      coordinatorChoiceNote({
        role: "deep",
        rank: { borrowed: "default", lowerTier: true },
        reason: "lower tier: all Hard problems models unavailable",
      }),
    ).toBe("fallback: lower tier: all Hard problems models unavailable");
    // A running worker the host moved on to its role's next model.
    expect(
      coordinatorChoiceNote({
        role: "default",
        rank: { fallback: 1 },
        reason: "Opus 5.5 (Work) at usage limit; continued on Astra (Personal)",
        why: "needs the larger context",
        move: "continued-on-fallback",
      }),
    ).toBe("fallback: Opus 5.5 (Work) at usage limit; continued on Astra (Personal)");
    expect(coordinatorChoiceNote({ role: "deep", rank: "person" })).toBe("chosen by you");
    expect(coordinatorChoiceNote(undefined)).toBeUndefined();
  });
});
