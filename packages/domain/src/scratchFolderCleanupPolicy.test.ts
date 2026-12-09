import { describe, expect, it } from "vitest";
import {
  scratchFolderCleanupDecision,
  type ScratchFolderCleanupInput,
} from "./scratchFolderCleanupPolicy";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T12:00:00.000Z");

function input(overrides: Partial<ScratchFolderCleanupInput> = {}): ScratchFolderCleanupInput {
  return {
    project: { origin: "scratch", lifecycle: "active", updatedAt: now - 40 * DAY },
    threads: [{ lifecycle: "active", hasWork: false, lastActivityAt: now - 31 * DAY }],
    choices: { inactivityDays: 30 },
    holdsGitRepository: false,
    enabledRoutineTargets: false,
    now,
    ...overrides,
  };
}

describe("scratch folder cleanup", () => {
  it("removes an idle scratch folder only while the person's inactivity rule is on", () => {
    expect(scratchFolderCleanupDecision(input())).toEqual({ status: "remove" });
    expect(scratchFolderCleanupDecision(input({ choices: undefined }))).toEqual({
      status: "keep",
      reason: "no-rule",
    });
    // Merged and unchanged choices are about branches, which a scratch folder has none of.
    expect(
      scratchFolderCleanupDecision(input({ choices: { whenMerged: true, whenUnchanged: true } })),
    ).toEqual({ status: "keep", reason: "no-rule" });
  });

  it("removes a folder whose threads settled long enough ago, and keeps one used since", () => {
    const settled = input({
      choices: { settledDays: 7 },
      threads: [
        {
          lifecycle: "active",
          hasWork: false,
          lastActivityAt: now - 8 * DAY,
          settledAt: now - 8 * DAY,
        },
      ],
    });
    expect(scratchFolderCleanupDecision(settled)).toEqual({ status: "remove" });
    expect(
      scratchFolderCleanupDecision({
        ...settled,
        threads: [
          ...settled.threads,
          { lifecycle: "active", hasWork: false, lastActivityAt: now - DAY },
        ],
      }),
    ).toEqual({ status: "keep", reason: "recent" });
  });

  it("counts a deleted thread as done with its folder", () => {
    expect(
      scratchFolderCleanupDecision(
        input({ threads: [{ lifecycle: "deleted", hasWork: false, lastActivityAt: now }] }),
      ),
    ).toEqual({ status: "remove" });
  });

  it("never removes one holding a Git repository, one an enabled routine targets, or one still working", () => {
    expect(scratchFolderCleanupDecision(input({ holdsGitRepository: true }))).toEqual({
      status: "keep",
      reason: "holds-git-repository",
    });
    expect(scratchFolderCleanupDecision(input({ enabledRoutineTargets: true }))).toEqual({
      status: "keep",
      reason: "routine-enabled",
    });
    expect(
      scratchFolderCleanupDecision(
        input({
          threads: [{ lifecycle: "active", hasWork: true, lastActivityAt: now - 90 * DAY }],
        }),
      ),
    ).toEqual({ status: "keep", reason: "working" });
  });

  it("never removes a promoted Project, the default folder's Project, or an archived one", () => {
    expect(
      scratchFolderCleanupDecision(
        input({ project: { lifecycle: "active", updatedAt: now - 90 * DAY } }),
      ),
    ).toEqual({ status: "keep", reason: "not-scratch" });
    expect(
      scratchFolderCleanupDecision(
        input({
          project: { origin: "default-folder", lifecycle: "active", updatedAt: now - 90 * DAY },
        }),
      ),
    ).toEqual({ status: "keep", reason: "not-scratch" });
    expect(
      scratchFolderCleanupDecision(
        input({ project: { origin: "scratch", lifecycle: "archived", updatedAt: now - 90 * DAY } }),
      ),
    ).toEqual({ status: "keep", reason: "not-active" });
  });

  it("judges a folder whose thread never started by the Project's own age", () => {
    expect(scratchFolderCleanupDecision(input({ threads: [] }))).toEqual({ status: "remove" });
    expect(
      scratchFolderCleanupDecision(
        input({ threads: [], project: { origin: "scratch", lifecycle: "active", updatedAt: now } }),
      ),
    ).toEqual({ status: "keep", reason: "recent" });
  });
});
