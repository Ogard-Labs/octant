import {
  chmodSync,
  existsSync,
  lstatSync,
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
import {
  decodeAggregateVersion,
  decodeProject,
  decodeUtcTimestamp,
  decodeProjectId,
  type Project,
  type FolderProject,
} from "@octant/contracts";
import {
  scratchFolderCleanupDecision,
  type ScratchFolderThreadFacts,
} from "@octant/domain/scratch-folder-cleanup-policy";
import type { WorktreeCleanupChoices } from "@octant/domain/code-worktree-cleanup-policy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalService } from "./checkout/terminalService";
import {
  agentShellCommandRunning,
  createScratchFolderPort,
  findScratchFolderRemover,
  holdsGitRepository,
  removeScratchFolder,
  scratchFolderCleanupLog,
  scratchFolderRemoverArguments,
  type ScratchFolderRemover,
  routineTargetsScratchProject,
  ScratchFolderCleanup,
  scratchThreadFacts,
  scratchThreadHasWork,
  type ScratchThreadWorkPorts,
} from "./scratchFolders";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T12:00:00.000Z");
const uid = process.getuid?.() ?? 0;
const projectId = decodeProjectId("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
const otherProjectId = decodeProjectId("2b3c4d5e-6f70-4a8b-9c0d-1e2f3a4b5c6d");
const actor = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000902" } as const;

function workProject(
  id: string,
  folder: string,
  fields: { readonly promoted?: boolean; readonly history?: ReadonlyArray<string> } = {},
): FolderProject {
  const changedAt = new Date(now - 40 * DAY).toISOString();
  const roots = fields.history ?? [folder];
  const project = decodeProject({
    id,
    type: "work",
    name: "Plan",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: changedAt,
    updatedAt: changedAt,
    binding: { canonicalRoot: folder },
    bindingHistory: roots.map((canonicalRoot, index) => ({
      revisionId: `00000000-0000-4000-8000-00000000090${index}`,
      revision: index + 1,
      ...(index === 0 ? {} : { previousBinding: { canonicalRoot: roots[index - 1] } }),
      currentBinding: { canonicalRoot },
      actor,
      changedAt,
    })),
    ...(fields.promoted === true ? {} : { origin: "scratch" }),
  });
  if (project.type !== "work") throw new Error("Expected a Work Project");
  return project;
}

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

  interface Harness {
    readonly service: ScratchFolderCleanup;
    readonly archive: ReturnType<typeof vi.fn>;
    readonly restore: ReturnType<typeof vi.fn>;
    readonly walk: ReturnType<typeof vi.fn>;
    readonly report: ReturnType<typeof vi.fn>;
    /** What the host's records say now; a test changes it mid-pass. */
    readonly state: {
      project: FolderProject;
      others: ReadonlyArray<Project>;
      threads: ReadonlyArray<ScratchFolderThreadFacts>;
      routine: boolean;
      inactivityDays: number | undefined;
    };
  }

  function cleanup(
    project: FolderProject,
    options: {
      readonly inactivityDays?: number;
      readonly routine?: boolean;
      readonly working?: boolean;
      readonly others?: ReadonlyArray<Project>;
      readonly threads?: ReadonlyArray<ScratchFolderThreadFacts>;
      readonly duringWalk?: (state: Harness["state"]) => void;
      readonly duringArchive?: (state: Harness["state"]) => void;
      readonly remover?: ScratchFolderRemover | undefined;
    } = {},
  ): Harness {
    const state: Harness["state"] = {
      project,
      others: options.others ?? [],
      threads: options.threads ?? [
        { lifecycle: "active", hasWork: options.working ?? false, lastActivityAt: now - 31 * DAY },
      ],
      routine: options.routine ?? false,
      inactivityDays: options.inactivityDays,
    };
    const report = vi.fn();
    const walk = vi.fn(async (folder: string) => {
      options.duringWalk?.(state);
      return holdsGitRepository(folder);
    });
    const archive = vi.fn(async (expected: FolderProject) => {
      if (expected.version !== state.project.version) return "refused" as const;
      // As the Project service does, a lifecycle change moves `updatedAt`.
      state.project = {
        ...state.project,
        lifecycle: "archived",
        version: decodeAggregateVersion(expected.version + 1),
        updatedAt: decodeUtcTimestamp(new Date(now).toISOString()),
      };
      options.duringArchive?.(state);
      return "archived" as const;
    });
    const restore = vi.fn(async (archived: FolderProject) => {
      state.project = {
        ...state.project,
        lifecycle: "active",
        version: decodeAggregateVersion(archived.version + 1),
        updatedAt: decodeUtcTimestamp(new Date(now).toISOString()),
      };
    });
    const service = new ScratchFolderCleanup({
      readProjects: () => [state.project, ...state.others],
      threadsOf: () => state.threads,
      choices: () =>
        state.inactivityDays === undefined ? undefined : { inactivityDays: state.inactivityDays },
      enabledRoutineTargets: () => state.routine,
      scratchRoot: () => root,
      uid,
      archive,
      restore,
      holdsGitRepository: walk,
      findRemover: async () =>
        "remover" in options ? options.remover : findScratchFolderRemover(process.platform, root),
      report,
      clock: () => now,
    });
    return { service, archive, restore, walk, report, state };
  }

  function folderWithWork(name = "2026-11-01-plan-1a2b3c4d"): string {
    const folder = join(root, name);
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, "notes.md"), "kept");
    return folder;
  }

  it("removes an idle scratch folder and archives its Project only while the person's rule is on", async () => {
    const folder = folderWithWork();
    const off = cleanup(workProject(projectId, folder));
    expect(await off.service.pass()).toEqual([]);
    expect(readdirSync(root)).toEqual(["2026-11-01-plan-1a2b3c4d"]);

    const on = cleanup(workProject(projectId, folder), { inactivityDays: 30 });
    expect(await on.service.pass()).toEqual([{ projectId, status: "removed" }]);
    expect(readdirSync(root)).toEqual([]);
    expect(on.archive).toHaveBeenCalledTimes(1);
    expect(on.state.project.lifecycle).toBe("archived");
  });

  it("leaves the folder of a deleted thread while the person's rules are off", async () => {
    const folder = folderWithWork();
    const { service } = cleanup(workProject(projectId, folder), {
      threads: [{ lifecycle: "deleted", hasWork: false, lastActivityAt: now }],
    });
    expect(await service.pass()).toEqual([]);
    expect(readdirSync(folder)).toEqual(["notes.md"]);
  });

  it("never treats a Code scratch Project as idle based on an empty Work history", async () => {
    const folder = folderWithWork();
    const code = decodeProject({
      ...workProject(otherProjectId, folder),
      type: "code",
      codeAccessPersistence: "current-session",
    });
    const { service, archive, walk } = cleanup(workProject(projectId, base, { promoted: true }), {
      inactivityDays: 30,
      threads: [],
      others: [code],
    });
    expect(await service.pass()).toEqual([]);
    expect(walk).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toEqual(["notes.md"]);
  });

  it("never removes a folder holding a Git repository at any depth", async () => {
    const folder = folderWithWork();
    mkdirSync(join(folder, "a", "b", "c", "d", "e", "f", ".git"), { recursive: true });
    const { service, archive } = cleanup(workProject(projectId, folder), { inactivityDays: 30 });
    expect(await service.pass()).toEqual([
      { projectId, status: "kept", reason: "holds-git-repository" },
    ]);
    expect(readdirSync(folder)).toContain("notes.md");
    expect(archive).not.toHaveBeenCalled();
  });

  it("never removes one an enabled routine targets, one still working, or a promoted one, and never walks them", async () => {
    const folder = folderWithWork();
    for (const [options, reason] of [
      [{ inactivityDays: 30, routine: true }, "routine-enabled"],
      [{ inactivityDays: 30, working: true }, "working"],
    ] as const) {
      const { service, walk } = cleanup(workProject(projectId, folder), options);
      expect(await service.pass()).toEqual([{ projectId, status: "kept", reason }]);
      expect(walk).not.toHaveBeenCalled();
    }
    const promoted = cleanup(workProject(projectId, folder, { promoted: true }), {
      inactivityDays: 30,
    });
    expect(await promoted.service.pass()).toEqual([]);
    expect(promoted.walk).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toContain("notes.md");
  });

  it("never removes a folder another Project binds or holds, or one whose binding was moved", async () => {
    const folder = folderWithWork();
    for (const other of [
      workProject(otherProjectId, folder, { promoted: true }),
      workProject(otherProjectId, base, { promoted: true }),
    ]) {
      const { service, walk } = cleanup(workProject(projectId, folder), {
        inactivityDays: 30,
        others: [other],
      });
      expect(await service.pass()).toEqual([
        { projectId, status: "kept", reason: "shared-folder" },
      ]);
      expect(walk).not.toHaveBeenCalled();
    }
    const relinked = cleanup(
      workProject(projectId, folder, { history: [folder, join(base, "elsewhere"), folder] }),
      { inactivityDays: 30 },
    );
    expect(await relinked.service.pass()).toEqual([
      { projectId, status: "kept", reason: "relinked" },
    ]);
    expect(readdirSync(folder)).toContain("notes.md");
  });

  it("keeps the folder when work starts while it is being looked through", async () => {
    const folder = folderWithWork();
    const { service, archive } = cleanup(workProject(projectId, folder), {
      inactivityDays: 30,
      duringWalk: (state) => {
        state.threads = [{ lifecycle: "active", hasWork: true, lastActivityAt: now - 31 * DAY }];
      },
    });
    expect(await service.pass()).toEqual([{ projectId, status: "kept", reason: "working" }]);
    expect(archive).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toContain("notes.md");
  });

  it("keeps the folder of a Project changed during the pass", async () => {
    const folder = folderWithWork();
    const renamed = cleanup(workProject(projectId, folder), {
      inactivityDays: 30,
      duringWalk: (state) => {
        state.project = {
          ...state.project,
          name: "Renamed",
          version: decodeAggregateVersion(state.project.version + 1),
        };
      },
    });
    expect(await renamed.service.pass()).toEqual([
      { projectId, status: "kept", reason: "changed" },
    ]);
    expect(renamed.archive).not.toHaveBeenCalled();

    // A change that lands between the last read and the archive: the archive's
    // version check refuses it.
    const raced = cleanup(workProject(projectId, folder), { inactivityDays: 30 });
    raced.archive.mockImplementationOnce(async () => "refused" as const);
    expect(await raced.service.pass()).toEqual([{ projectId, status: "kept", reason: "changed" }]);
    expect(readdirSync(folder)).toContain("notes.md");
  });

  it("makes the Project active again when its threads, routines or the person's choices change as it is archived", async () => {
    const folder = folderWithWork();
    for (const [change, reason] of [
      [
        (state: Harness["state"]) => {
          state.threads = [{ lifecycle: "active", hasWork: true, lastActivityAt: now - 31 * DAY }];
        },
        "working",
      ],
      [
        (state: Harness["state"]) => {
          state.routine = true;
        },
        "routine-enabled",
      ],
      [
        (state: Harness["state"]) => {
          state.inactivityDays = undefined;
        },
        "no-rule",
      ],
    ] as const) {
      const { service, restore, state } = cleanup(workProject(projectId, folder), {
        inactivityDays: 30,
        duringArchive: change,
      });
      expect(await service.pass()).toEqual([{ projectId, status: "kept", reason }]);
      expect(restore).toHaveBeenCalledTimes(1);
      expect(state.project.lifecycle).toBe("active");
    }
    expect(readdirSync(folder)).toContain("notes.md");
  });

  it("never removes a linked folder or one outside the scratch root, and never follows a link inside", async () => {
    const outside = join(base, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "precious.txt"), "keep me");
    symlinkSync(outside, join(root, "2026-11-01-linked-1a2b3c4d"));
    const linked = cleanup(workProject(projectId, join(root, "2026-11-01-linked-1a2b3c4d")), {
      inactivityDays: 30,
    });
    expect(await linked.service.pass()).toEqual([
      { projectId, status: "kept", reason: "not-a-folder" },
    ]);
    const elsewhere = cleanup(workProject(projectId, outside), { inactivityDays: 30 });
    expect(await elsewhere.service.pass()).toEqual([
      { projectId, status: "kept", reason: "outside-root" },
    ]);

    const folder = folderWithWork("2026-11-02-plan-1a2b3c4d");
    symlinkSync(outside, join(folder, "shortcut"));
    const inside = cleanup(workProject(projectId, folder), { inactivityDays: 30 });
    expect(await inside.service.pass()).toEqual([{ projectId, status: "removed" }]);
    expect(readdirSync(outside)).toEqual(["precious.txt"]);
    expect(readdirSync(root)).toEqual(["2026-11-01-linked-1a2b3c4d"]);
  });

  it("finds a .git at any depth, and treats a folder too large to look through as holding one", async () => {
    const folder = folderWithWork();
    expect(await holdsGitRepository(folder)).toBe(false);
    mkdirSync(join(folder, "1", "2", "3", "4", "5", "6", "7", ".git"), { recursive: true });
    expect(await holdsGitRepository(folder)).toBe(true);

    const wide = folderWithWork("2026-11-03-wide-1a2b3c4d");
    for (let index = 0; index < 5_000; index += 1) mkdirSync(join(wide, String(index)));
    expect(await holdsGitRepository(wide)).toBe(true);
  });

  it("removes nothing when the folder it checked was swapped before removal", async () => {
    const folder = folderWithWork();
    const other = folderWithWork("2026-11-04-other-1a2b3c4d");
    const checked = lstatSync(other);
    const remover = await findScratchFolderRemover(process.platform, root);
    if (remover === undefined) throw new Error("This host has no rm");
    await expect(
      removeScratchFolder(
        folder,
        join(root, `.octant-removing-${projectId}-2`),
        { dev: checked.dev, ino: checked.ino },
        remover,
      ),
    ).resolves.toEqual({ status: "not-started", reason: "changed" });
    expect(readdirSync(folder)).toEqual(["notes.md"]);
    expect(readdirSync(other)).toEqual(["notes.md"]);
    expect(readdirSync(root).filter((name) => name.startsWith(".octant-removing-"))).toEqual([]);
  });

  it("removes an empty, old scratch Project once, judging it by its age before the archive", async () => {
    const folder = folderWithWork();
    const harness = cleanup(workProject(projectId, folder), { inactivityDays: 30, threads: [] });
    expect(await harness.service.pass()).toEqual([{ projectId, status: "removed" }]);
    expect(await harness.service.pass()).toEqual([]);
    expect(harness.archive).toHaveBeenCalledTimes(1);
    expect(harness.restore).not.toHaveBeenCalled();
    expect(readdirSync(root)).toEqual([]);
  });

  it("removes a folder holding a read-only directory", async () => {
    const folder = folderWithWork();
    mkdirSync(join(folder, "cache", "module"), { recursive: true });
    writeFileSync(join(folder, "cache", "module", "index.js"), "cached");
    chmodSync(join(folder, "cache", "module"), 0o555);
    chmodSync(join(folder, "cache"), 0o555);
    const { service } = cleanup(workProject(projectId, folder), { inactivityDays: 30 });
    expect(await service.pass()).toEqual([{ projectId, status: "removed" }]);
    expect(readdirSync(root)).toEqual([]);
  });

  it("touches nothing when the host has no rm it can trust", async () => {
    const folder = folderWithWork();
    const { service, archive } = cleanup(workProject(projectId, folder), {
      inactivityDays: 30,
      remover: undefined,
    });
    expect(await service.pass()).toEqual([{ projectId, status: "kept", reason: "no-remover" }]);
    expect(archive).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toEqual(["notes.md"]);
    await expect(
      findScratchFolderRemover(process.platform, root, ["/nonexistent/bin/rm"]),
    ).resolves.toBeUndefined();
    await expect(findScratchFolderRemover("win32", root)).resolves.toBeUndefined();
  });

  it("reports a removal that failed partway, leaves the Project archived and the rest staged, and does not retry it blindly", async () => {
    const folder = folderWithWork();
    const harness = cleanup(workProject(projectId, folder), {
      inactivityDays: 30,
      remover: { path: "/usr/bin/false", args: [] },
    });
    const staged = `.octant-removing-${projectId}-2`;
    expect(await harness.service.pass()).toEqual([
      { projectId, status: "partly-removed", reason: "remover-failed" },
    ]);
    expect(harness.restore).not.toHaveBeenCalled();
    expect(harness.state.project.lifecycle).toBe("archived");
    expect(readdirSync(root)).toEqual([staged]);
    expect(await harness.service.pass()).toEqual([]);
    expect(readdirSync(root)).toEqual([staged]);
    expect(harness.report).toHaveBeenCalledTimes(1);
    expect(harness.report).toHaveBeenCalledWith([
      { projectId, status: "partly-removed", reason: "remover-failed" },
    ]);
  });

  it("finishes a removal an earlier pass left staged, only for its archived scratch Project", async () => {
    const folder = join(root, "2026-11-01-plan-1a2b3c4d");
    const archived: FolderProject = {
      ...workProject(projectId, folder),
      lifecycle: "archived",
      version: decodeAggregateVersion(2),
    };
    const staged = join(root, `.octant-removing-${projectId}-2`);
    mkdirSync(join(staged, "left"), { recursive: true, mode: 0o700 });
    const finishing = cleanup(archived, { inactivityDays: 30 });
    expect(await finishing.service.pass()).toEqual([
      { status: "leftover-removed", name: `.octant-removing-${projectId}-2` },
    ]);
    expect(readdirSync(root)).toEqual([]);

    // One whose Project moved on since, or that names no Project, stays.
    const stale = join(root, `.octant-removing-${projectId}-7`);
    const stranger = join(root, ".octant-removing-somebody-else");
    mkdirSync(stale, { mode: 0o700 });
    mkdirSync(stranger, { mode: 0o700 });
    const leaving = cleanup(archived, { inactivityDays: 30 });
    expect(await leaving.service.pass()).toEqual(
      [`.octant-removing-${projectId}-7`, ".octant-removing-somebody-else"].sort().map((name) => ({
        status: "leftover-kept",
        name,
        reason: "no-matching-project",
      })),
    );
    expect(readdirSync(root).sort()).toEqual(
      [`.octant-removing-${projectId}-7`, ".octant-removing-somebody-else"].sort(),
    );
  });
});

describe("what a cleanup pass writes to the host log", () => {
  it("names each removal, refusal and unusual keep, and only counts the ordinary ones", () => {
    expect(
      scratchFolderCleanupLog([
        { projectId, status: "kept", reason: "recent" },
        { projectId: otherProjectId, status: "kept", reason: "recent" },
        { projectId, status: "kept", reason: "no-rule" },
        { projectId, status: "kept", reason: "holds-git-repository" },
        { projectId: otherProjectId, status: "removed" },
        { status: "leftover-kept", name: ".octant-removing-x", reason: "no-matching-project" },
      ]),
    ).toEqual([
      `[scratch folders] ${projectId}: kept (holds-git-repository)`,
      `[scratch folders] ${otherProjectId}: removed`,
      "[scratch folders] .octant-removing-x: leftover-kept (no-matching-project)",
      "[scratch folders] pass: 6 looked at, 2 kept (recent), 1 kept (no-rule)",
    ]);
  });
});

describe("the rm a scratch folder removal uses", () => {
  it("stays on the folder's own volume on macOS and Linux, and is not used elsewhere", () => {
    expect(scratchFolderRemoverArguments("darwin")).toEqual(["-rf", "-x"]);
    expect(scratchFolderRemoverArguments("linux")).toEqual(["-rf", "--one-file-system"]);
    expect(scratchFolderRemoverArguments("win32")).toBeUndefined();
  });
});

describe("what keeps a scratch thread's folder in use", () => {
  const quiet: ScratchThreadWorkPorts = {
    turn: () => false,
    liveTurn: () => false,
    waitingAsk: () => false,
    childWork: () => false,
    debugSession: () => false,
    threadTerminal: () => false,
    projectTerminal: () => false,
    queuedMessage: () => false,
    pendingWakeups: () => 0,
  };

  it("counts a turn, an ask, a child run, a debug session, a terminal, a queued message or a wake-up", () => {
    expect(scratchThreadHasWork(quiet, projectId, "thread")).toBe(false);
    for (const fact of [
      "turn",
      "liveTurn",
      "waitingAsk",
      "childWork",
      "debugSession",
      "threadTerminal",
      "projectTerminal",
      "queuedMessage",
    ] as const) {
      expect(scratchThreadHasWork({ ...quiet, [fact]: () => true }, projectId, "thread")).toBe(
        true,
      );
    }
    expect(scratchThreadHasWork({ ...quiet, pendingWakeups: () => 1 }, projectId, "thread")).toBe(
      true,
    );
  });

  it("counts a read that cannot answer as work", () => {
    expect(
      scratchThreadHasWork({ ...quiet, pendingWakeups: () => undefined }, projectId, "thread"),
    ).toBe(true);
    expect(
      scratchThreadHasWork(
        {
          ...quiet,
          queuedMessage: () => {
            throw new Error("unreadable");
          },
        },
        projectId,
        "thread",
      ),
    ).toBe(true);
  });
});

describe("a scratch thread's activity and settling, read as the worktree cleanup reads them", () => {
  const old = new Date(now - 40 * DAY).toISOString();
  const cleanupOf = (facts: ScratchFolderThreadFacts, choices: WorktreeCleanupChoices) =>
    scratchFolderCleanupDecision({
      project: { origin: "scratch", lifecycle: "active", updatedAt: now - 40 * DAY },
      threads: [facts],
      choices,
      holdsGitRepository: false,
      enabledRoutineTargets: false,
      now,
    });

  it("keeps the folder of a thread whose record is old but whose last turn ended recently", () => {
    const facts = scratchThreadFacts(
      { lifecycle: "active", updatedAt: old },
      new Date(now - DAY).toISOString(),
      false,
    );
    expect(facts.lastActivityAt).toBe(now - DAY);
    expect(cleanupOf(facts, { inactivityDays: 30 })).toEqual({ status: "keep", reason: "recent" });
    expect(
      cleanupOf(scratchThreadFacts({ lifecycle: "active", updatedAt: old }, old, false), {
        inactivityDays: 30,
      }),
    ).toEqual({ status: "remove" });
  });

  it("counts a thread put away without the Done mark as settled from when it was put away", () => {
    const settledLongAgo = scratchThreadFacts(
      {
        lifecycle: "active",
        updatedAt: new Date(now - 8 * DAY).toISOString(),
        completedAt: new Date(now - 8 * DAY).toISOString(),
      },
      new Date(now - 8 * DAY).toISOString(),
      false,
    );
    expect(cleanupOf(settledLongAgo, { settledDays: 7 })).toEqual({ status: "remove" });
    const settledRecently = scratchThreadFacts(
      {
        lifecycle: "active",
        updatedAt: new Date(now - DAY).toISOString(),
        completedAt: new Date(now - DAY).toISOString(),
      },
      undefined,
      false,
    );
    expect(cleanupOf(settledRecently, { settledDays: 7 })).toEqual({
      status: "keep",
      reason: "recent",
    });
  });
});

describe("a thread's agent shell as work", () => {
  function shell(
    status: "running" | "exited",
    command: { readonly pending?: string; readonly shellAtPrompt?: boolean },
  ) {
    return {
      attach: () => ({ status }) as ReturnType<TerminalService["attach"]>,
      agentCommand: () => command,
    };
  }

  it("counts a command still running in the shell, never an idle shell at its prompt", () => {
    expect(agentShellCommandRunning(shell("running", { shellAtPrompt: true }), "t")).toBe(false);
    expect(
      agentShellCommandRunning(shell("running", { pending: "m", shellAtPrompt: true }), "t"),
    ).toBe(true);
    expect(agentShellCommandRunning(shell("running", { shellAtPrompt: false }), "t")).toBe(true);
    expect(agentShellCommandRunning(shell("running", {}), "t")).toBe(true);
    expect(agentShellCommandRunning(shell("exited", { pending: "m" }), "t")).toBe(false);
    expect(agentShellCommandRunning(undefined, "t")).toBe(false);
    expect(
      agentShellCommandRunning(
        {
          attach: () => {
            throw new Error("Terminal was not found.");
          },
          agentCommand: () => ({}),
        },
        "t",
      ),
    ).toBe(false);
  });
});

describe("routines that keep a scratch folder", () => {
  const threadId = "3c4d5e6f-7081-4a9b-8c0d-2e3f4a5b6c7d";
  const schedule = { kind: "interval" };

  it("counts an enabled routine on the Project or on any thread in it, by origin or by a finish trigger", () => {
    const onProject = { lifecycle: "enabled", projectId: String(projectId), trigger: schedule };
    const fromThread = {
      lifecycle: "enabled",
      projectId: String(otherProjectId),
      originThreadId: threadId,
      trigger: schedule,
    };
    const waitsOnThread = {
      lifecycle: "enabled",
      projectId: String(otherProjectId),
      trigger: {
        kind: "thread-finished",
        targetThreadId: threadId,
        targetProjectId: String(otherProjectId),
      },
    };
    for (const definition of [onProject, fromThread, waitsOnThread]) {
      expect(routineTargetsScratchProject([definition], projectId, [threadId])).toBe(true);
      expect(
        routineTargetsScratchProject([{ ...definition, lifecycle: "paused" }], projectId, [
          threadId,
        ]),
      ).toBe(false);
    }
    expect(routineTargetsScratchProject([fromThread], projectId, [])).toBe(false);
  });
});

describe.runIf(process.platform !== "win32")("making a scratch folder for a thread", () => {
  let base: string;
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "octant-scratch-port-")));
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it("takes twelve digits of the Project id on a clash, then refuses", async () => {
    const root = join(base, "scratch");
    mkdirSync(root, { mode: 0o700 });
    const port = createScratchFolderPort({
      resolveRoot: () => ({ status: "available", root }),
      home: () => base,
      uid,
      today: () => "2026-12-09",
      insideGitRepository: async () => false,
    });
    const input = { projectId: String(projectId), title: "Plan" };
    mkdirSync(join(root, "2026-12-09-plan-1a2b3c4d"));
    await expect(port.make(root, input)).resolves.toEqual({
      status: "made",
      path: join(root, "2026-12-09-plan-1a2b3c4d5e6f"),
    });
    rmSync(join(root, "2026-12-09-plan-1a2b3c4d5e6f"), { recursive: true });
    writeFileSync(join(root, "2026-12-09-plan-1a2b3c4d5e6f"), "a file in the way");
    await expect(port.make(root, input)).resolves.toMatchObject({ status: "refused" });
    expect(existsSync(join(root, "2026-12-09-plan-1a2b3c4d5e6f"))).toBe(true);
  });
});
