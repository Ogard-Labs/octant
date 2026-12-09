import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeProject, decodeProjectId, type Project } from "@octant/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdsGitRepository, ScratchFolderCleanup } from "./scratchFolders";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T12:00:00.000Z");
const uid = process.getuid?.() ?? 0;
const projectId = decodeProjectId("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");

describe.runIf(process.platform !== "win32")("scratch folder cleanup", () => {
  let base: string;
  let root: string;
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "octant-scratch-cleanup-")));
    root = join(base, "scratch");
    mkdirSync(root, { mode: 0o700 });
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  function scratchProject(folder: string, promoted = false): Project {
    const revision = {
      revisionId: "00000000-0000-4000-8000-000000000901",
      revision: 1,
      currentBinding: { canonicalRoot: folder },
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000902" },
      changedAt: new Date(now - 40 * DAY).toISOString(),
    };
    return decodeProject({
      id: projectId,
      type: "work",
      name: "Plan",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: revision.changedAt,
      updatedAt: revision.changedAt,
      binding: revision.currentBinding,
      bindingHistory: [revision],
      ...(promoted ? {} : { origin: "scratch" }),
    });
  }

  function cleanup(
    project: Project,
    options: {
      readonly inactivityDays?: number;
      readonly routine?: boolean;
      readonly working?: boolean;
    } = {},
  ) {
    const archive = vi.fn(async () => undefined);
    const service = new ScratchFolderCleanup({
      readProjects: () => [project],
      threadsOf: () => [
        {
          lifecycle: "active",
          hasWork: options.working ?? false,
          lastActivityAt: now - 31 * DAY,
        },
      ],
      choices: () =>
        options.inactivityDays === undefined
          ? undefined
          : { inactivityDays: options.inactivityDays },
      enabledRoutineTargets: () => options.routine ?? false,
      scratchRoot: () => root,
      uid,
      archive,
      clock: () => now,
    });
    return { service, archive };
  }

  function folderWithWork(name = "2026-11-01-plan-1a2b3c4d"): string {
    const folder = join(root, name);
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, "notes.md"), "kept");
    return folder;
  }

  it("removes an idle scratch folder and archives its Project only while the person's rule is on", async () => {
    const folder = folderWithWork();
    const off = cleanup(scratchProject(folder));
    expect(await off.service.pass()).toEqual([]);
    expect(readdirSync(root)).toEqual(["2026-11-01-plan-1a2b3c4d"]);

    const on = cleanup(scratchProject(folder), { inactivityDays: 30 });
    expect(await on.service.pass()).toEqual([{ projectId, status: "removed" }]);
    expect(readdirSync(root)).toEqual([]);
    expect(on.archive).toHaveBeenCalledTimes(1);
  });

  it("never removes a folder holding a Git repository a few levels down", async () => {
    const folder = folderWithWork();
    mkdirSync(join(folder, "a", "b", "c", ".git"), { recursive: true });
    const { service, archive } = cleanup(scratchProject(folder), { inactivityDays: 30 });
    expect(await service.pass()).toEqual([
      { projectId, status: "kept", reason: "holds-git-repository" },
    ]);
    expect(readdirSync(folder)).toContain("notes.md");
    expect(archive).not.toHaveBeenCalled();
  });

  it("never removes one an enabled routine targets, one still working, or a promoted one", async () => {
    const folder = folderWithWork();
    for (const [project, options, reason] of [
      [scratchProject(folder), { inactivityDays: 30, routine: true }, "routine-enabled"],
      [scratchProject(folder), { inactivityDays: 30, working: true }, "working"],
    ] as const) {
      const { service } = cleanup(project, options);
      expect(await service.pass()).toEqual([{ projectId, status: "kept", reason }]);
    }
    const promoted = cleanup(scratchProject(folder, true), { inactivityDays: 30 });
    expect(await promoted.service.pass()).toEqual([]);
    expect(readdirSync(folder)).toContain("notes.md");
  });

  it("never removes a linked folder or one outside the scratch root, and never follows a link inside", async () => {
    const outside = join(base, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "precious.txt"), "keep me");
    symlinkSync(outside, join(root, "2026-11-01-linked-1a2b3c4d"));
    const linked = cleanup(scratchProject(join(root, "2026-11-01-linked-1a2b3c4d")), {
      inactivityDays: 30,
    });
    expect(await linked.service.pass()).toEqual([
      { projectId, status: "kept", reason: "not-a-folder" },
    ]);
    const elsewhere = cleanup(scratchProject(outside), { inactivityDays: 30 });
    expect(await elsewhere.service.pass()).toEqual([
      { projectId, status: "kept", reason: "outside-root" },
    ]);

    const folder = folderWithWork("2026-11-02-plan-1a2b3c4d");
    symlinkSync(outside, join(folder, "shortcut"));
    const inside = cleanup(scratchProject(folder), { inactivityDays: 30 });
    expect(await inside.service.pass()).toEqual([{ projectId, status: "removed" }]);
    expect(readdirSync(outside)).toEqual(["precious.txt"]);
  });

  it("finds a .git at the top or four levels down, but not deeper", async () => {
    const folder = folderWithWork();
    expect(await holdsGitRepository(folder)).toBe(false);
    mkdirSync(join(folder, "1", "2", "3", "4", "5", ".git"), { recursive: true });
    expect(await holdsGitRepository(folder)).toBe(false);
    mkdirSync(join(folder, "1", "2", "3", "4", ".git"), { recursive: true });
    expect(await holdsGitRepository(folder)).toBe(true);
  });
});
