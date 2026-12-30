import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { checkoutInUseSentence } from "@octant/domain/worktree-move-refusal";
import type {
  CheckoutThreadCommand,
  CheckoutThreadCommandResult,
  ThreadWithCheckout,
  ThreadWorktreeMoveRefusal,
  ProviderExecutionPolicy,
  WindowId,
  ThreadId,
} from "@octant/contracts";

/**
 * What an agent's request to move its thread into a worktree came to:
 * `scheduled` with no card, `allowed` by the person under Strict below Full
 * access, `unattended` under Strict on a turn nobody attends,
 * `scheduled-without-continuation` for an automation's run (see
 * {@link ContinuationWithheld}), or the card's other outcomes.
 */
export type WorktreeMoveAnswer =
  | "scheduled"
  | "allowed"
  | "denied"
  | "cancelled"
  | "expired"
  | "unavailable"
  | "too-large"
  | "unattended"
  | "scheduled-without-continuation";

/**
 * Why a scheduled move carries no follow-up turn. An automation's run ends
 * with the turn that reports it, so its instructions cannot continue as that
 * run, and starting them as any other kind of turn would run them under
 * choices that are not the automation's.
 */
export type ContinuationWithheld = "automation-run";

/** Whether the follow-up turn started, or why the host did not start it. */
export type ContinuationStart =
  | { readonly status: "started" }
  | { readonly status: "refused"; readonly reason: string };

/** How long the move waits once for the agent's own turn to read as settled. */
const SETTLE_RETRY_MS = 500;

/**
 * Runs the move into a worktree that an agent scheduled during its turn,
 * once that turn has ended, and tells the person on the thread what
 * happened either way: the agent's turn is over, so nobody else would.
 * A turn that did not complete (stopped, interrupted, failed) does not move:
 * stopping is the person changing course.
 */
export interface WorktreeMoveOptions {
  readonly branchName?: string;
  readonly baseRef?: string;
  readonly startFromOrigin?: boolean;
  readonly runSetupScript?: boolean;
  readonly continuationPrompt?: string;
}

export async function runAllowedWorktreeMove(
  input: {
    readonly windowId: WindowId;
    readonly threadId: ThreadId;
    readonly branchName?: string;
    readonly baseRef?: string;
    readonly startFromOrigin?: boolean;
    readonly runSetupScript?: boolean;
    readonly continuationPrompt?: string;
    /**
     * The level of the turn that scheduled the move. The follow-up turn runs at
     * no higher level: with no card outside Strict nobody reads its
     * instructions, so the thread's own level is not theirs to take.
     */
    readonly continuationLevel?: ProviderExecutionPolicy;
    readonly continuationWithheld?: ContinuationWithheld;
    readonly turnCompleted: boolean;
  },
  deps: {
    readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
    readonly execute: (
      windowId: WindowId,
      command: CheckoutThreadCommand,
    ) => Promise<CheckoutThreadCommandResult>;
    readonly notify: (threadId: ThreadId, text: string) => Promise<void>;
    readonly startContinuationTurn?: (
      windowId: WindowId,
      threadId: ThreadId,
      prompt: string,
      executionPolicy: ProviderExecutionPolicy,
    ) => Promise<ContinuationStart>;
    readonly sleep?: (ms: number) => Promise<void>;
  },
): Promise<void> {
  const notify = (text: string) => deps.notify(input.threadId, text).catch(() => undefined);
  if (!input.turnCompleted) {
    await notify(
      "The move to a new worktree did not happen, because the turn stopped first. Nothing was moved.",
    );
    return;
  }
  if (
    input.baseRef !== undefined ||
    input.startFromOrigin !== undefined ||
    input.runSetupScript !== undefined
  ) {
    await notify(
      "The move to a new worktree did not happen: moving an active checkout copies its current HEAD and uncommitted changes and does not support baseRef, startFromOrigin, or runSetupScript overrides.",
    );
    return;
  }
  const attempt = async (): Promise<CheckoutThreadCommandResult | Error> => {
    const thread = deps.readThread(input.threadId);
    if (thread === undefined) return new Error("The thread is gone.");
    try {
      return await deps.execute(input.windowId, {
        kind: THREAD_COMMAND.checkout.moveToWorktree,
        threadId: input.threadId,
        expectedVersion: thread.version,
        ...(input.branchName === undefined ? {} : { branchName: input.branchName }),
      });
    } catch (error) {
      return error instanceof Error ? error : new Error("The move failed.");
    }
  };
  let result = await attempt();
  // The ended turn's own record can still read as running for a moment.
  if (
    !(result instanceof Error) &&
    result.kind === "thread-moved-to-worktree" &&
    result.outcome.status === "refused" &&
    result.outcome.reason === "turn-running"
  ) {
    await (deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(
      SETTLE_RETRY_MS,
    );
    result = await attempt();
  }
  if (result instanceof Error || result.kind !== "thread-moved-to-worktree") {
    await notify(
      "The move to a new worktree did not happen: the host could not carry it out. Nothing was moved.",
    );
    return;
  }
  const outcome = result.outcome;
  if (outcome.status === "moved") {
    const prompt = input.continuationPrompt?.trim();
    const moved = `Moved to worktree ${outcome.branch}. This thread's uncommitted changes were copied there; the Project's folder still has them.`;
    const notStarted = (why: string) =>
      notify(`${moved} The follow-up turn the agent asked for was not started: ${why}`);
    // Read before the prompt: a withheld follow-up arrives with no prompt, since
    // the turn that scheduled the move dropped it.
    if (input.continuationWithheld === "automation-run") {
      await notStarted(
        "an automation's run ends with its turn, so its instructions do not continue in a new one.",
      );
      return;
    }
    if (prompt === undefined || prompt.length === 0) {
      await notify(moved);
      return;
    }
    if (input.continuationLevel === undefined) {
      await notStarted("the level of the turn that asked for it is not known.");
      return;
    }
    if (deps.startContinuationTurn === undefined) {
      await notStarted("the host cannot start a turn here.");
      return;
    }
    // Started before the note, so the note can say when it did not start.
    const started = await deps
      .startContinuationTurn(input.windowId, input.threadId, prompt, input.continuationLevel)
      .catch((): ContinuationStart => ({
        status: "refused",
        reason: "the host could not start it.",
      }));
    if (started.status === "started") await notify(moved);
    else await notStarted(started.reason);
    return;
  }
  await notify(
    `The move to a new worktree did not happen: ${worktreeMoveRefusalText(
      outcome.reason,
      outcome.paths,
      {
        ...(outcome.submodulePaths === undefined ? {} : { submodulePaths: outcome.submodulePaths }),
        ...(outcome.nestedRepositoryPaths === undefined
          ? {}
          : { nestedRepositoryPaths: outcome.nestedRepositoryPaths }),
      },
      outcome.workingThreadTitles,
    )}`,
  );
}

/** Why a move into a worktree was refused, in the person's words. */
export function worktreeMoveRefusalText(
  reason: ThreadWorktreeMoveRefusal,
  paths?: ReadonlyArray<string>,
  nested?: {
    readonly submodulePaths?: ReadonlyArray<string>;
    readonly nestedRepositoryPaths?: ReadonlyArray<string>;
  },
  workingThreadTitles?: ReadonlyArray<string>,
): string {
  switch (reason) {
    case "already-own-worktree":
      return "this thread already works in a worktree of its own.";
    case "not-a-repository":
      return "this folder is not a Git repository, so it has no worktrees.";
    case "server-project":
      return "a thread in a Project on a server cannot move into a worktree here.";
    case "plan":
      return "Plan access is read-only.";
    case "turn-running":
      return "a turn was still running in this thread.";
    case "checkout-in-use":
      return `${checkoutInUseSentence(workingThreadTitles)} Ask again when ${(workingThreadTitles?.length ?? 1) > 1 ? "they finish" : "it finishes"}.`;
    case "capture-failed":
      return "this checkout's changes could not be read. Nothing was moved.";
    case "nested-changes": {
      const submodules = nested?.submodulePaths ?? [];
      const repositories = nested?.nestedRepositoryPaths ?? [];
      if (submodules.length > 0 && repositories.length > 0) {
        return `changes inside submodule ${submodules.join(", ")} cannot be copied (commit them there first), and ${repositories.join(", ")} ${repositories.length === 1 ? "is a separate repository" : "are separate repositories"} under an untracked folder (move ${repositories.length === 1 ? "it" : "them"} out, add ${repositories.length === 1 ? "it" : "them"} to .gitignore, or add ${repositories.length === 1 ? "it" : "them"} as ${repositories.length === 1 ? "a submodule" : "submodules"}). Nothing was moved.`;
      }
      if (submodules.length > 0) {
        return `changes inside ${submodules.join(", ")} cannot be copied. Commit them there first. Nothing was moved.`;
      }
      if (repositories.length > 0) {
        const plural = repositories.length > 1;
        return `${repositories.join(", ")} ${plural ? "are separate repositories inside untracked folders and cannot be copied. Move them out, add them to .gitignore, or add them as submodules" : "is a separate repository inside an untracked folder and cannot be copied. Move it out, add it to .gitignore, or add it as a submodule"}. Nothing was moved.`;
      }
      return `changes inside ${(paths ?? []).join(", ") || "a submodule or nested repository"} cannot be copied. Commit changes in a submodule, or move an untracked nested repository out, add it to .gitignore, or add it as a submodule. Nothing was moved.`;
    }
    case "apply-failed":
      return "the changes could not be copied into the new worktree. Nothing was moved.";
    case "working-folder":
      return "this thread works in another of the Project's folders, which a worktree of the main folder does not hold. Nothing was moved.";
    case "unavailable":
      return "the worktree could not be made, or the thread is no longer active. Nothing was moved.";
  }
}
