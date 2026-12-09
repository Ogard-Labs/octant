/**
 * Pure rule for when the host may remove a scratch folder: the folder it made
 * for one thread started with No project. It reuses the person's worktree
 * cleanup choices for inactivity and settled threads (off by default), so a
 * default install removes nothing. Removal is permanent, since a scratch
 * folder has no branch to restore from, so the rule never removes one that
 * holds a Git repository, one an enabled routine targets, or one still in use.
 * The host checks the folder itself (no link, owned by the person, inside the
 * scratch root) before it removes anything; nothing here touches a folder.
 */

import type { ProjectLifecycle, ProjectOrigin } from "@octant/contracts/projects";
import { worktreeReclaimTriggers, type WorktreeCleanupChoices } from "./codeWorktreeCleanupPolicy";

export interface ScratchFolderThreadFacts {
  readonly lifecycle: "active" | "archived" | "deleting" | "deleted";
  /** A turn, an ask waiting on the person, a queued message or a wake-up. */
  readonly hasWork: boolean;
  /** Epoch milliseconds of the thread's latest activity. */
  readonly lastActivityAt: number;
  /** Epoch milliseconds when the thread was marked done, if it was. */
  readonly settledAt?: number | undefined;
}

export interface ScratchFolderCleanupInput {
  readonly project: {
    readonly origin?: ProjectOrigin | undefined;
    readonly lifecycle: ProjectLifecycle;
    /** Epoch milliseconds of the Project's last change. */
    readonly updatedAt: number;
  };
  readonly threads: ReadonlyArray<ScratchFolderThreadFacts>;
  readonly choices: WorktreeCleanupChoices | undefined;
  /** A `.git` at the folder's top or within a few levels below it. */
  readonly holdsGitRepository: boolean;
  /** An enabled routine targets the Project or one of its threads. */
  readonly enabledRoutineTargets: boolean;
  readonly now: number;
}

export type ScratchFolderKeptReason =
  | "not-scratch"
  | "not-active"
  | "no-rule"
  | "holds-git-repository"
  | "routine-enabled"
  | "working"
  | "recent";

export type ScratchFolderCleanupDecision =
  | { readonly status: "remove" }
  | { readonly status: "keep"; readonly reason: ScratchFolderKeptReason };

function keep(reason: ScratchFolderKeptReason): ScratchFolderCleanupDecision {
  return { status: "keep", reason };
}

export function scratchFolderCleanupDecision(
  input: ScratchFolderCleanupInput,
): ScratchFolderCleanupDecision {
  if (input.project.origin !== "scratch") return keep("not-scratch");
  if (input.project.lifecycle !== "active") return keep("not-active");
  // Only the two choices that mean "nobody is using this any more" apply:
  // merged and unchanged are about a branch, which a scratch folder lacks.
  const choices: WorktreeCleanupChoices = {
    inactivityDays: input.choices?.inactivityDays,
    settledDays: input.choices?.settledDays,
  };
  const qualifies = (lastActivityAt: number, settledAt?: number | undefined): boolean =>
    worktreeReclaimTriggers({
      choices,
      lastActivityAt,
      ...(settledAt === undefined ? {} : { settledAt }),
      now: input.now,
    }).some((trigger) => trigger === "inactivity" || trigger === "settled");
  const ruleOn =
    (choices.inactivityDays !== undefined && choices.inactivityDays >= 1) ||
    (choices.settledDays !== undefined && choices.settledDays >= 0);
  if (!ruleOn) return keep("no-rule");
  if (input.holdsGitRepository) return keep("holds-git-repository");
  if (input.enabledRoutineTargets) return keep("routine-enabled");
  if (input.threads.some((thread) => thread.hasWork)) return keep("working");
  if (input.threads.length === 0) {
    return qualifies(input.project.updatedAt) ? { status: "remove" } : keep("recent");
  }
  const allDone = input.threads.every(
    (thread) =>
      thread.lifecycle === "deleted" || qualifies(thread.lastActivityAt, thread.settledAt),
  );
  return allDone ? { status: "remove" } : keep("recent");
}
