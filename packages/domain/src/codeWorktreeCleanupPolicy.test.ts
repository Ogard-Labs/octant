import { describe, expect, it } from "vitest";
import {
  MERGED_CLEANUP_GRACE_MS,
  UNCHANGED_CLEANUP_GRACE_MS,
  cleanedUpWorktreeSentence,
  hasAutomaticWorktreeCleanup,
  resolveWorktreeSettingsForProject,
  worktreeReclaimTrigger,
  worktreeReclaimTriggers,
} from "./codeWorktreeCleanupPolicy";

const now = Date.parse("2026-11-25T12:00:00.000Z");
const daysAgo = (days: number) => now - days * 86_400_000;

describe("worktreeReclaimTrigger", () => {
  it("never qualifies a worktree on a default install", () => {
    expect(worktreeReclaimTrigger({ choices: undefined, lastActivityAt: daysAgo(900), now })).toBe(
      undefined,
    );
    expect(worktreeReclaimTrigger({ choices: {}, lastActivityAt: daysAgo(900), now })).toBe(
      undefined,
    );
    expect(hasAutomaticWorktreeCleanup(undefined)).toBe(false);
    expect(hasAutomaticWorktreeCleanup({ onArchive: true })).toBe(false);
  });

  it("qualifies a worktree once the chosen days of inactivity have passed, and not a day sooner", () => {
    const choices = { inactivityDays: 14 };
    expect(worktreeReclaimTrigger({ choices, lastActivityAt: daysAgo(13.9), now })).toBe(undefined);
    expect(worktreeReclaimTrigger({ choices, lastActivityAt: daysAgo(14), now })).toBe(
      "inactivity",
    );
  });

  it("qualifies a settled worktree after settledDays, including 0 days for the next pass", () => {
    expect(
      worktreeReclaimTrigger({
        choices: { settledDays: 0 },
        lastActivityAt: now,
        settledAt: now,
        now,
      }),
    ).toBe("settled");
    expect(
      worktreeReclaimTrigger({
        choices: { settledDays: 2 },
        lastActivityAt: now,
        settledAt: daysAgo(1.9),
        now,
      }),
    ).toBe(undefined);
    expect(
      worktreeReclaimTrigger({
        choices: { settledDays: 2 },
        lastActivityAt: now,
        settledAt: daysAgo(2),
        now,
      }),
    ).toBe("settled");
    expect(
      worktreeReclaimTrigger({
        choices: { settledDays: 0 },
        lastActivityAt: daysAgo(10),
        now,
      }),
    ).toBe(undefined);
    expect(hasAutomaticWorktreeCleanup({ settledDays: 0 })).toBe(true);
  });

  it("qualifies an unchanged worktree after the grace period without masking it behind merged cleanup", () => {
    expect(
      worktreeReclaimTrigger({
        choices: { whenUnchanged: true },
        lastActivityAt: now - UNCHANGED_CLEANUP_GRACE_MS + 1,
        now,
      }),
    ).toBe(undefined);
    expect(
      worktreeReclaimTrigger({
        choices: { whenUnchanged: true },
        lastActivityAt: now - UNCHANGED_CLEANUP_GRACE_MS,
        now,
      }),
    ).toBe("unchanged");
    expect(
      worktreeReclaimTriggers({
        choices: { whenMerged: true, whenUnchanged: true },
        lastActivityAt: now - MERGED_CLEANUP_GRACE_MS,
        now,
      }),
    ).toEqual(["delivered", "unchanged"]);
    expect(hasAutomaticWorktreeCleanup({ whenUnchanged: true })).toBe(true);
  });

  it("qualifies a merged worktree only after the grace period, so a new thread keeps its folder", () => {
    const choices = { whenMerged: true };
    expect(
      worktreeReclaimTrigger({ choices, lastActivityAt: now - MERGED_CLEANUP_GRACE_MS + 1, now }),
    ).toBe(undefined);
    expect(
      worktreeReclaimTrigger({ choices, lastActivityAt: now - MERGED_CLEANUP_GRACE_MS, now }),
    ).toBe("delivered");
  });

  it("prefers inactivity when both apply, and ignores an unusable day count or a clock that ran backwards", () => {
    expect(
      worktreeReclaimTrigger({
        choices: { whenMerged: true, inactivityDays: 7 },
        lastActivityAt: daysAgo(30),
        now,
      }),
    ).toBe("inactivity");
    for (const inactivityDays of [0, -3, 1.5, Number.NaN]) {
      expect(
        worktreeReclaimTrigger({ choices: { inactivityDays }, lastActivityAt: daysAgo(900), now }),
      ).toBe(undefined);
    }
    expect(
      worktreeReclaimTrigger({
        choices: { inactivityDays: 1 },
        lastActivityAt: now + 86_400_000,
        now,
      }),
    ).toBe(undefined);
  });
});

describe("resolveWorktreeSettingsForProject", () => {
  it("lets a Project override dependency cloning and defaults to on", () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const settings = { cloneDependencies: false, byProject: { [id]: { cloneDependencies: true } } };
    expect(resolveWorktreeSettingsForProject(undefined).cloneDependencies !== false).toBe(true);
    expect(resolveWorktreeSettingsForProject(settings).cloneDependencies).toBe(false);
    expect(resolveWorktreeSettingsForProject(settings, id).cloneDependencies).toBe(true);
  });

  it("falls back to every-Project settings and merges per-Project overrides cleanly", () => {
    const projectA = "10000000-0000-4000-8000-000000000001";
    const projectB = "10000000-0000-4000-8000-000000000002";
    const settings = {
      location: "/Volumes/Data/Worktrees",
      startFromOrigin: true,
      branchPrefix: "octant/",
      branchNaming: "prompt" as const,
      cleanup: { onArchive: true, whenMerged: false, ignoredFiles: "keep" as const },
      byProject: {
        [projectA]: {
          startFromOrigin: false,
          branchPrefix: "team/",
          cleanup: { whenMerged: true, ignoredFiles: "remove" as const },
        },
      },
    };
    expect(resolveWorktreeSettingsForProject(settings, projectB)).toEqual({
      location: "/Volumes/Data/Worktrees",
      startFromOrigin: true,
      branchPrefix: "octant/",
      branchNaming: "prompt",
      cleanup: { onArchive: true, whenMerged: false, ignoredFiles: "keep" },
    });
    expect(resolveWorktreeSettingsForProject(settings, projectA)).toEqual({
      location: "/Volumes/Data/Worktrees",
      startFromOrigin: false,
      branchPrefix: "team/",
      branchNaming: "prompt",
      cleanup: { onArchive: true, whenMerged: true, ignoredFiles: "remove" },
    });
  });

  it("honors explicit null overrides for location, inactivityDays, and settledDays without inheriting global values", () => {
    const projectA = "10000000-0000-4000-8000-000000000001";
    const settings = {
      location: "/Volumes/Data/Worktrees",
      cleanup: { onArchive: true, inactivityDays: 14, settledDays: 2 },
      byProject: {
        [projectA]: {
          location: null,
          cleanup: { inactivityDays: null, settledDays: null },
        },
      },
    };
    const resolved = resolveWorktreeSettingsForProject(settings, projectA);
    expect(resolved).toEqual({
      cleanup: { onArchive: true },
    });
    expect(resolved.location).toBeUndefined();
    expect(hasAutomaticWorktreeCleanup(resolved.cleanup)).toBe(false);
    expect(hasAutomaticWorktreeCleanup(settings.byProject[projectA].cleanup)).toBe(false);
  });
});

describe("what a thread says while its worktree is gone", () => {
  it("names the cleanup, says the branch and thread are kept, and says no turn runs until it is restored", () => {
    for (const standing of ["cleaned-up", "cleaning-up", "restoring"] as const) {
      expect(cleanedUpWorktreeSentence(standing), standing).toMatch(/no new turn until/);
    }
    expect(cleanedUpWorktreeSentence("cleaned-up")).toContain("branch and the thread are kept");
  });
});
