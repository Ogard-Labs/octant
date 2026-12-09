import { decodeProject, type Project } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import {
  scratchFolderCleanupDecision,
  scratchFolderHeldElsewhere,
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

describe("whether a scratch folder is still the host's own to remove", () => {
  const changedAt = "2026-11-01T00:00:00.000Z";
  const actor = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000902" } as const;
  function project(
    id: string,
    root: string,
    fields: {
      readonly origin?: "scratch";
      readonly lifecycle?: "active" | "archived";
      readonly extraFolders?: ReadonlyArray<string>;
      readonly history?: ReadonlyArray<string>;
    } = {},
  ): Project {
    const roots = fields.history ?? [root];
    const bindingHistory = roots.map((canonicalRoot, index) => ({
      revisionId: `00000000-0000-4000-8000-00000000090${index}`,
      revision: index + 1,
      ...(index === 0 ? {} : { previousBinding: { canonicalRoot: roots[index - 1] } }),
      currentBinding: { canonicalRoot },
      actor,
      changedAt,
    }));
    return decodeProject({
      id,
      type: "work",
      name: "Plan",
      lifecycle: fields.lifecycle ?? "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: changedAt,
      updatedAt: changedAt,
      binding: { canonicalRoot: root },
      bindingHistory,
      ...(fields.origin === undefined ? {} : { origin: fields.origin }),
      ...(fields.extraFolders === undefined
        ? {}
        : {
            extraFolders: fields.extraFolders.map((canonicalRoot) => ({
              canonicalRoot,
              addedBy: actor,
              addedAt: changedAt,
            })),
          }),
    });
  }
  const folder = "/Users/example/.octant/scratch/2026-11-01-plan-1a2b3c4d";
  const scratchId = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const otherId = "2b3c4d5e-6f70-4a8b-9c0d-1e2f3a4b5c6d";
  const scratch = project(scratchId, folder, { origin: "scratch" });

  it("leaves a folder bound only to its own scratch Project, as made", () => {
    expect(scratchFolderHeldElsewhere(scratch, [scratch])).toBeUndefined();
  });

  it("keeps a folder whose binding moved away from the one made, even back to it", () => {
    const relinkedBack = project(scratchId, folder, {
      origin: "scratch",
      history: [folder, "/Users/example/Elsewhere", folder],
    });
    expect(scratchFolderHeldElsewhere(relinkedBack, [relinkedBack])).toBe("relinked");
  });

  it("keeps a folder another Project binds, holds inside, or adds as an extra folder", () => {
    for (const other of [
      project(otherId, folder),
      project(otherId, `${folder}/site`),
      project(otherId, "/Users/example/.octant"),
      project(otherId, "/Users/example/Docs", { extraFolders: [folder] }),
    ]) {
      expect(scratchFolderHeldElsewhere(scratch, [scratch, other])).toBe("shared-folder");
    }
  });

  it("counts an archived Project on the folder, and ignores a sibling scratch folder", () => {
    const archived = project(otherId, folder, { lifecycle: "archived" });
    const sibling = project(otherId, `${folder}-2`, { origin: "scratch" });
    expect(scratchFolderHeldElsewhere(scratch, [scratch, archived])).toBe("shared-folder");
    expect(scratchFolderHeldElsewhere(scratch, [scratch, sibling])).toBeUndefined();
  });
});
