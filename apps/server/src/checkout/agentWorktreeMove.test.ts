import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import type { CheckoutThreadCommandResult, ThreadWithCheckout, ThreadId } from "@octant/contracts";
import { runAllowedWorktreeMove, type ContinuationStart } from "./agentWorktreeMove";

const threadId = "20000000-0000-4000-8000-000000000001" as ThreadId;
const windowId = "10000000-0000-4000-8000-000000000001" as never;
const thread = { id: threadId, version: 7 } as ThreadWithCheckout;

function deps(results: ReadonlyArray<CheckoutThreadCommandResult | Error>) {
  const queue = [...results];
  const execute = vi.fn(async () => {
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (next === undefined) throw new Error("no result");
    return next;
  });
  const notify = vi.fn(async () => undefined);
  return {
    execute,
    notify,
    deps: { readThread: () => thread, execute, notify, sleep: async () => undefined },
  };
}

const refused = (
  reason: string,
  extra?: {
    readonly paths?: ReadonlyArray<string>;
    readonly submodulePaths?: ReadonlyArray<string>;
    readonly nestedRepositoryPaths?: ReadonlyArray<string>;
  },
) =>
  ({
    kind: "thread-moved-to-worktree",
    threadId,
    outcome: { status: "refused", reason, ...extra },
  }) as unknown as CheckoutThreadCommandResult;

const moved = {
  kind: "thread-moved-to-worktree",
  threadId,
  outcome: { status: "moved", branch: "octant/split" },
} as unknown as CheckoutThreadCommandResult;

describe("an agent's scheduled move into a worktree", () => {
  it("a refused agent move leaves a visible notice that names the reason", async () => {
    const fixture = deps([refused("checkout-in-use")]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: true }, fixture.deps);
    expect(fixture.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining("Another thread is working in this checkout"),
    );
    const submodule = deps([
      refused("nested-changes", { paths: ["vendor/lib"], submodulePaths: ["vendor/lib"] }),
    ]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: true }, submodule.deps);
    expect(submodule.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringMatching(/vendor\/lib.*Commit them there first/i),
    );
    expect(submodule.notify).not.toHaveBeenCalledWith(
      threadId,
      expect.stringContaining(".gitignore"),
    );

    const nestedRepo = deps([
      refused("nested-changes", { paths: ["scratch"], nestedRepositoryPaths: ["scratch"] }),
    ]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: true }, nestedRepo.deps);
    expect(nestedRepo.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringMatching(/scratch.*move.*out.*\.gitignore.*submodule/i),
    );
    expect(nestedRepo.notify).not.toHaveBeenCalledWith(
      threadId,
      expect.stringContaining("Commit them there first"),
    );

    const both = deps([
      refused("nested-changes", {
        paths: ["scratch", "vendor/lib"],
        submodulePaths: ["vendor/lib"],
        nestedRepositoryPaths: ["scratch"],
      }),
    ]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: true }, both.deps);
    expect(both.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringMatching(/vendor\/lib.*commit/i),
    );
    expect(both.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringMatching(/scratch.*move.*out.*\.gitignore.*submodule/i),
    );

    const failed = deps([new Error("conflict")]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: true }, failed.deps);
    expect(failed.notify).toHaveBeenCalledWith(threadId, expect.stringContaining("did not happen"));
  });

  it("says where the thread moved when the move succeeds", async () => {
    const fixture = deps([
      {
        kind: "thread-moved-to-worktree",
        threadId,
        outcome: { status: "moved", branch: "octant/split" },
      } as unknown as CheckoutThreadCommandResult,
    ]);
    await runAllowedWorktreeMove(
      { windowId, threadId, branchName: "octant/split", turnCompleted: true },
      fixture.deps,
    );
    expect(fixture.execute).toHaveBeenCalledWith(windowId, {
      kind: THREAD_COMMAND.checkout.moveToWorktree,
      threadId,
      expectedVersion: 7,
      branchName: "octant/split",
    });
    expect(fixture.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining("Moved to worktree octant/split"),
    );
  });

  it("waits out the settling turn once, and does not move after a stopped turn", async () => {
    const settling = deps([
      refused("turn-running"),
      {
        kind: "thread-moved-to-worktree",
        threadId,
        outcome: { status: "moved", branch: "octant/a" },
      } as unknown as CheckoutThreadCommandResult,
    ]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: true }, settling.deps);
    expect(settling.execute).toHaveBeenCalledTimes(2);
    expect(settling.notify).toHaveBeenCalledWith(threadId, expect.stringContaining("Moved"));

    const stopped = deps([]);
    await runAllowedWorktreeMove({ windowId, threadId, turnCompleted: false }, stopped.deps);
    expect(stopped.execute).not.toHaveBeenCalled();
    expect(stopped.notify).toHaveBeenCalledWith(threadId, expect.stringContaining("stopped"));
  });

  it("starts the follow-up turn at the level of the turn that scheduled the move", async () => {
    const fixture = deps([moved]);
    const startContinuationTurn = vi.fn(async (): Promise<ContinuationStart> => ({
      status: "started",
    }));
    await runAllowedWorktreeMove(
      {
        windowId,
        threadId,
        continuationPrompt: "Run the tests there.",
        continuationLevel: "approval-gated",
        turnCompleted: true,
      },
      { ...fixture.deps, startContinuationTurn },
    );
    expect(startContinuationTurn).toHaveBeenCalledWith(
      windowId,
      threadId,
      "Run the tests there.",
      "approval-gated",
    );
  });

  it("moves without the follow-up turn when it is withheld or its level is unknown, and says why", async () => {
    // A withheld follow-up reaches the move with no prompt: the turn that
    // scheduled it dropped the prompt and kept only the reason.
    for (const [input, reason] of [
      [{ continuationWithheld: "automation-run" as const }, "an automation's run ends"],
      [
        { continuationPrompt: "Run the tests there." },
        "level of the turn that asked for it is not known",
      ],
    ] as const) {
      const fixture = deps([moved]);
      const startContinuationTurn = vi.fn(async (): Promise<ContinuationStart> => ({
        status: "started",
      }));
      await runAllowedWorktreeMove(
        {
          windowId,
          threadId,
          ...input,
          turnCompleted: true,
        },
        { ...fixture.deps, startContinuationTurn },
      );
      expect(startContinuationTurn).not.toHaveBeenCalled();
      expect(fixture.notify).toHaveBeenCalledWith(
        threadId,
        expect.stringContaining("Moved to worktree octant/split"),
      );
      expect(fixture.notify).toHaveBeenCalledWith(threadId, expect.stringContaining(reason));
    }
  });

  it("says the follow-up turn was not started, and why, when the host refuses it", async () => {
    const fixture = deps([moved]);
    await runAllowedWorktreeMove(
      {
        windowId,
        threadId,
        continuationPrompt: "Run the tests there.",
        continuationLevel: "approval-gated",
        turnCompleted: true,
      },
      {
        ...fixture.deps,
        startContinuationTurn: async () => ({
          status: "refused",
          reason: "the thread's session is being compacted.",
        }),
      },
    );
    expect(fixture.notify).toHaveBeenCalledOnce();
    expect(fixture.notify).toHaveBeenCalledWith(
      threadId,
      expect.stringContaining("was not started: the thread's session is being compacted."),
    );
  });
});
