/**
 * Pure rule for when a managed worktree folder qualifies for a restorable
 * cleanup, plus per-Project worktree settings resolution. It reads the
 * person's settings and the thread's age; the host still refuses any folder
 * that is working, dirty, locked, holds files a branch cannot give back (per
 * the chosen ignored-files policy), or cannot be verified. Nothing here
 * touches a folder.
 */

import type {
  CodeWorktreeCleanupSettings,
  CodeWorktreeIgnoredFilesPolicy,
  CodeWorktreeLocation,
  CodeWorktreeNaming,
  CodeWorktreeProjectCleanupOverride,
  CodeWorktreeSettings,
} from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";

export interface ResolvedWorktreeSettings {
  readonly location?: CodeWorktreeLocation | undefined;
  readonly startFromOrigin?: boolean | undefined;
  readonly cloneDependencies?: boolean | undefined;
  readonly autoPullDefaultBranch?: boolean | undefined;
  readonly branchPrefix?: CodeWorktreeSettings["branchPrefix"] | undefined;
  readonly branchNaming?: CodeWorktreeNaming | undefined;
  readonly cleanup?: CodeWorktreeCleanupSettings | undefined;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * A thread whose work is pushed or merged is left this long before its folder
 * goes, so work that was just delivered can still be looked at where it was
 * made. The host also needs a commit of the branch's own (or a matching merged
 * pull request) before it counts the work as delivered at all.
 */
export const MERGED_CLEANUP_GRACE_MS = DAY_MS;

/**
 * A clean worktree with no commits beyond its starting commit is left this
 * long after its latest activity before automatic unchanged-worktree cleanup
 * removes it, so a brand-new worktree someone just opened is never wiped
 * immediately.
 */
export const UNCHANGED_CLEANUP_GRACE_MS = HOUR_MS;

export interface WorktreeCleanupChoices {
  readonly onArchive?: boolean | undefined;
  readonly whenMerged?: boolean | undefined;
  readonly inactivityDays?: number | undefined;
  readonly settledDays?: number | undefined;
  readonly whenUnchanged?: boolean | undefined;
  readonly ignoredFiles?: CodeWorktreeIgnoredFilesPolicy | undefined;
}

export type WorktreeReclaimTrigger = "inactivity" | "settled" | "delivered" | "unchanged";

function resolveCleanupOverride(
  base: CodeWorktreeCleanupSettings | undefined,
  override: CodeWorktreeProjectCleanupOverride | undefined,
): CodeWorktreeCleanupSettings | undefined {
  if (override === undefined) return base;
  const onArchive = override.onArchive ?? base?.onArchive;
  const whenMerged = override.whenMerged ?? base?.whenMerged;
  const inactivityDays =
    override.inactivityDays === null
      ? undefined
      : (override.inactivityDays ?? base?.inactivityDays);
  const settledDays =
    override.settledDays === null ? undefined : (override.settledDays ?? base?.settledDays);
  const whenUnchanged = override.whenUnchanged ?? base?.whenUnchanged;
  const ignoredFiles = override.ignoredFiles ?? base?.ignoredFiles;
  return {
    ...(onArchive === undefined ? {} : { onArchive }),
    ...(whenMerged === undefined ? {} : { whenMerged }),
    ...(inactivityDays === undefined ? {} : { inactivityDays }),
    ...(settledDays === undefined ? {} : { settledDays }),
    ...(whenUnchanged === undefined ? {} : { whenUnchanged }),
    ...(ignoredFiles === undefined ? {} : { ignoredFiles }),
  };
}

/**
 * Resolves the effective worktree settings for a Project. When the Project
 * defines its own entry under `byProject`, that override governs the Project:
 * omitted keys inherit global values, while explicit `null` on `location`,
 * `cleanup.inactivityDays`, or `cleanup.settledDays` overrides global back to
 * default/off. When no Project entry exists, global settings apply unchanged.
 */
export function resolveWorktreeSettingsForProject(
  settings: CodeWorktreeSettings | undefined,
  projectId?: ProjectId | string | undefined,
): ResolvedWorktreeSettings {
  if (settings === undefined) return {};
  const base: ResolvedWorktreeSettings = {
    ...(settings.location === undefined ? {} : { location: settings.location }),
    ...(settings.startFromOrigin === undefined
      ? {}
      : { startFromOrigin: settings.startFromOrigin }),
    ...(settings.cloneDependencies === undefined
      ? {}
      : { cloneDependencies: settings.cloneDependencies }),
    ...(settings.autoPullDefaultBranch === undefined
      ? {}
      : { autoPullDefaultBranch: settings.autoPullDefaultBranch }),
    ...(settings.branchPrefix === undefined ? {} : { branchPrefix: settings.branchPrefix }),
    ...(settings.branchNaming === undefined ? {} : { branchNaming: settings.branchNaming }),
    ...(settings.cleanup === undefined ? {} : { cleanup: settings.cleanup }),
  };
  if (projectId === undefined || settings.byProject === undefined) return base;
  const override = settings.byProject[String(projectId) as ProjectId];
  if (override === undefined) return base;
  const location = override.location === null ? undefined : (override.location ?? base.location);
  const startFromOrigin = override.startFromOrigin ?? base.startFromOrigin;
  const cloneDependencies = override.cloneDependencies ?? base.cloneDependencies;
  const autoPullDefaultBranch = override.autoPullDefaultBranch ?? base.autoPullDefaultBranch;
  const branchPrefix = override.branchPrefix ?? base.branchPrefix;
  const branchNaming = override.branchNaming ?? base.branchNaming;
  const cleanup = resolveCleanupOverride(base.cleanup, override.cleanup);
  return {
    ...(location === undefined ? {} : { location }),
    ...(startFromOrigin === undefined ? {} : { startFromOrigin }),
    ...(cloneDependencies === undefined ? {} : { cloneDependencies }),
    ...(autoPullDefaultBranch === undefined ? {} : { autoPullDefaultBranch }),
    ...(branchPrefix === undefined ? {} : { branchPrefix }),
    ...(branchNaming === undefined ? {} : { branchNaming }),
    ...(cleanup === undefined ? {} : { cleanup }),
  };
}

/**
 * Whether any automatic restorable cleanup rule is enabled in the given
 * choices. Used by the sweep to decide whether to inspect threads at all.
 */
export function hasAutomaticWorktreeCleanup(
  choices: WorktreeCleanupChoices | CodeWorktreeProjectCleanupOverride | undefined,
): boolean {
  if (choices === undefined) return false;
  return (
    choices.whenMerged === true ||
    choices.whenUnchanged === true ||
    (typeof choices.inactivityDays === "number" &&
      Number.isInteger(choices.inactivityDays) &&
      choices.inactivityDays >= 1) ||
    (typeof choices.settledDays === "number" &&
      Number.isInteger(choices.settledDays) &&
      choices.settledDays >= 0)
  );
}

/**
 * Every automatic reclaim trigger that currently qualifies a thread, in
 * evaluation order. Returning all matching triggers avoids masking `unchanged`
 * behind `delivered` when both are enabled on a worktree with zero commits.
 */
export function worktreeReclaimTriggers(input: {
  readonly choices: WorktreeCleanupChoices | undefined;
  /** Epoch milliseconds of the thread's latest activity. */
  readonly lastActivityAt: number;
  /** Epoch milliseconds when the thread was marked settled (`completedAt`), if settled. */
  readonly settledAt?: number | undefined;
  readonly now: number;
}): ReadonlyArray<WorktreeReclaimTrigger> {
  const choices = input.choices;
  if (choices === undefined) return [];
  const triggers: WorktreeReclaimTrigger[] = [];
  const idleFor = input.now - input.lastActivityAt;
  const validIdle = Number.isFinite(idleFor) && idleFor >= 0;

  const days = choices.inactivityDays;
  if (
    validIdle &&
    days !== undefined &&
    Number.isInteger(days) &&
    days >= 1 &&
    idleFor >= days * DAY_MS
  ) {
    triggers.push("inactivity");
  }

  const settledDays = choices.settledDays;
  if (
    settledDays !== undefined &&
    Number.isInteger(settledDays) &&
    settledDays >= 0 &&
    input.settledAt !== undefined
  ) {
    const settledFor = input.now - input.settledAt;
    if (Number.isFinite(settledFor) && settledFor >= 0 && settledFor >= settledDays * DAY_MS) {
      triggers.push("settled");
    }
  }

  if (validIdle && choices.whenMerged === true && idleFor >= MERGED_CLEANUP_GRACE_MS) {
    triggers.push("delivered");
  }

  if (validIdle && choices.whenUnchanged === true && idleFor >= UNCHANGED_CLEANUP_GRACE_MS) {
    triggers.push("unchanged");
  }

  return triggers;
}

export function worktreeReclaimTrigger(input: {
  readonly choices: WorktreeCleanupChoices | undefined;
  /** Epoch milliseconds of the thread's latest activity. */
  readonly lastActivityAt: number;
  /** Epoch milliseconds when the thread was marked settled (`completedAt`), if settled. */
  readonly settledAt?: number | undefined;
  readonly now: number;
}): WorktreeReclaimTrigger | undefined {
  return worktreeReclaimTriggers(input)[0];
}

/** How far a worktree's cleanup has got, as the thread's own view names it. */
export type CleanedUpWorktreeStanding = "cleaned-up" | "cleaning-up" | "restoring";

/**
 * What a thread says, and what the host answers a send, a queued message or a
 * wake with, while its worktree folder is gone or on its way out. One wording,
 * so the thread and the refusal never describe it differently.
 */
export function cleanedUpWorktreeSentence(standing: CleanedUpWorktreeStanding): string {
  switch (standing) {
    case "cleaned-up":
      return "This thread's worktree was cleaned up to save space. The branch and the thread are kept, and the thread takes no new turn until the worktree is restored.";
    case "cleaning-up":
      return "This thread's worktree is being cleaned up to save space. The branch and the thread are kept, and the thread takes no new turn until the worktree is restored.";
    case "restoring":
      return "This thread's worktree is being restored. The thread takes no new turn until that finishes.";
  }
}
