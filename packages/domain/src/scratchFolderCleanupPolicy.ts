/**
 * Pure rule for when the host may remove a scratch folder: the folder it made
 * for one thread started with No project. It reuses the person's worktree
 * cleanup choices for inactivity and settled threads (off by default), so a
 * default install removes nothing. Removal is permanent, since a scratch
 * folder has no branch to restore from, so the rule never removes one that
 * holds a Git repository, one an enabled routine targets, one still in use, or
 * one another Project binds. The host checks the folder itself (no link, owned
 * by the person, inside the scratch root, on the root's volume) before it
 * removes anything; nothing here touches a folder.
 */

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { Project, ProjectLifecycle, ProjectOrigin } from "@octant/contracts/projects";
import { worktreeReclaimTriggers, type WorktreeCleanupChoices } from "./codeWorktreeCleanupPolicy";
import { foldersOverlap, projectExtraFolderRoots } from "./projectPolicy";

export interface ScratchFolderThreadFacts {
  readonly lifecycle: "active" | "archived" | "deleting" | "deleted";
  /**
   * Anything the host tracks that may still work in the folder: a turn
   * starting, running or waiting on the person; an ask waiting on the person;
   * a child or subagent run; a debug session; a command running in the
   * thread's agent shell; a terminal of its Project; a queued message; or a
   * pending wake-up. Keep this list the
   * same as the Retention rule in the workspace specification.
   */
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
  /**
   * A `.git` anywhere in the folder, or a folder too large to look through.
   * The host first decides with `false`, so a folder it keeps for any other
   * reason is never walked, and walks only a folder that decision would remove.
   */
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

export type ScratchFolderHeldReason = "relinked" | "shared-folder";

/**
 * Why a scratch Project's folder is no longer the host's alone to remove:
 * its binding is not the one journaled when the folder was made (a relink,
 * even one back to the same path), or another Project binds it, holds it,
 * sits inside it, or has it as an extra folder. An archived Project counts
 * too: made active again, it must not find its folder gone.
 */
export function scratchFolderHeldElsewhere(
  project: Project,
  projects: ReadonlyArray<Project>,
): ScratchFolderHeldReason | undefined {
  if (project.type === THREAD_ROUTE.text) return "relinked";
  const folder = project.binding.canonicalRoot;
  const made = project.bindingHistory[0];
  if (project.bindingHistory.length !== 1 || made?.currentBinding.canonicalRoot !== folder) {
    return "relinked";
  }
  const shared = projects.some((other) => {
    if (String(other.id) === String(project.id)) return false;
    const roots =
      other.type === THREAD_ROUTE.text
        ? []
        : [other.binding.canonicalRoot, ...projectExtraFolderRoots(other)];
    return roots.some((root) => foldersOverlap(root, folder));
  });
  return shared ? "shared-folder" : undefined;
}
