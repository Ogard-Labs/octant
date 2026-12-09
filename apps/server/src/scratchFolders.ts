import { execFile as nodeExecFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, readdir, realpath, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  createScratchFolder,
  prepareScratchRoot,
  scratchFolderName,
  type ScratchRootResolution,
} from "@octant/host-runtime/paths";
import type { Project, ProjectId, WorkProject } from "@octant/contracts";
import {
  scratchFolderCleanupDecision,
  scratchFolderHeldElsewhere,
  type ScratchFolderCleanupDecision,
  type ScratchFolderThreadFacts,
} from "@octant/domain/scratch-folder-cleanup-policy";
import type { WorktreeCleanupChoices } from "@octant/domain/code-worktree-cleanup-policy";
import { childProcessEnvironment } from "./childProcessEnvironment";

const execFileAsync = promisify(nodeExecFile);

export type ScratchRootReadiness =
  | { readonly status: "ready"; readonly root: string; readonly insideGitRepository: boolean }
  | { readonly status: "unsupported-platform" }
  | { readonly status: "refused"; readonly message: string };

export type ScratchFolderMade =
  | { readonly status: "made"; readonly path: string }
  | { readonly status: "refused"; readonly message: string };

/**
 * The host's scratch folders: where they live, and making one. The Project
 * service asks `prepare` before anything else so a refused root, or one
 * Strict refuses, leaves nothing on disk.
 */
export interface ScratchFolderPort {
  readonly prepare: () => Promise<ScratchRootReadiness>;
  readonly make: (
    root: string,
    input: { readonly projectId: string; readonly title: string },
  ) => Promise<ScratchFolderMade>;
}

export interface ScratchFolderPortOptions {
  readonly resolveRoot: () => ScratchRootResolution;
  /** The person's home folder; links above it are resolved, not refused. */
  readonly home: () => string;
  readonly uid: number;
  /** The host's local calendar date, `YYYY-MM-DD`. */
  readonly today: () => string;
  readonly insideGitRepository?: (root: string) => Promise<boolean>;
}

export function createScratchFolderPort(options: ScratchFolderPortOptions): ScratchFolderPort {
  const insideGitRepository = options.insideGitRepository ?? folderIsInsideGitRepository;
  return {
    prepare: async () => {
      const resolved = options.resolveRoot();
      if (resolved.status === "unsupported-platform") return resolved;
      const prepared = await prepareScratchRoot(resolved.root, options.uid, options.home());
      if (prepared.status === "refused") {
        return {
          status: "refused",
          message:
            prepared.reason === "unsafe-symlink"
              ? "The scratch folder location contains a symbolic link."
              : prepared.reason === "unsafe-owner"
                ? "The scratch folder location belongs to another user."
                : prepared.reason === "unsafe-mode"
                  ? "Other users can write to the scratch folder location."
                  : "The scratch folder location could not be made.",
        };
      }
      return {
        status: "ready",
        root: prepared.root,
        insideGitRepository: await insideGitRepository(prepared.root),
      };
    },
    make: async (root, input) => {
      // Eight hex digits of the Project id name the folder; a clash (with
      // a folder, a file or a link already there) takes twelve, then refuses.
      for (const idLength of [8, 12] as const) {
        const name = scratchFolderName({
          date: options.today(),
          title: input.title,
          projectId: input.projectId,
          idLength,
        });
        const created = await createScratchFolder(root, name, options.uid);
        if (created.status === "created") return { status: "made", path: created.path };
        if (created.status === "refused") break;
      }
      return { status: "refused", message: "A scratch folder could not be made for this thread." };
    },
  };
}

/** The host's local date as `YYYY-MM-DD`, which names each scratch folder. */
export function localCalendarDate(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Whether Git finds a repository at or above `folder`. */
async function folderIsInsideGitRepository(folder: string): Promise<boolean> {
  try {
    await execFileAsync("git", ["-C", folder, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      env: childProcessEnvironment(process.env),
      shell: false,
      timeout: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}

/** Folders one look reads before it treats the folder as holding a repository. */
const GIT_SEARCH_LIMIT = 5_000;

/**
 * Whether a `.git` sits anywhere in the folder, at any depth. Links are not
 * followed. A folder that cannot be read, or one with more than 5,000 folders
 * to look through, counts as holding one, so the cleanup keeps it.
 */
export async function holdsGitRepository(folder: string): Promise<boolean> {
  const pending = [folder];
  let read = 0;
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    read += 1;
    if (read > GIT_SEARCH_LIMIT) return true;
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const entry of entries) {
      if (entry.name === ".git") return true;
      if (entry.isDirectory()) pending.push(join(path, entry.name));
    }
  }
  return false;
}

/** The parts of a routine definition that say what it targets. */
export interface RoutineTargeting {
  readonly lifecycle: string;
  readonly projectId: string;
  readonly originThreadId?: string | undefined;
  readonly trigger: {
    readonly kind: string;
    readonly targetThreadId?: string | undefined;
    readonly targetProjectId?: string | undefined;
  };
}

/**
 * Whether an enabled routine targets the scratch Project or any thread in
 * it: by its Project, the thread it came from or runs in, or the thread or
 * Project a thread-finished trigger waits on.
 */
export function routineTargetsScratchProject(
  definitions: ReadonlyArray<RoutineTargeting>,
  projectId: ProjectId,
  threadIds: ReadonlyArray<string>,
): boolean {
  const threads = new Set(threadIds);
  return definitions.some((definition) => {
    if (definition.lifecycle !== "enabled") return false;
    if (definition.projectId === String(projectId)) return true;
    if (definition.originThreadId !== undefined && threads.has(definition.originThreadId)) {
      return true;
    }
    const trigger = definition.trigger;
    return (
      trigger.kind === "thread-finished" &&
      (trigger.targetProjectId === String(projectId) ||
        (trigger.targetThreadId !== undefined && threads.has(trigger.targetThreadId)))
    );
  });
}

/**
 * What the host tracks that may still work in a scratch thread's folder. Each
 * answers for the host's own records; nothing here scans processes.
 */
export interface ScratchThreadWorkPorts {
  /** A turn is starting, running, or waiting on the person. */
  readonly turn: (threadId: string) => boolean;
  /** A turn is live in the registry a thread's move asks. */
  readonly liveTurn: (threadId: string) => boolean;
  /** An ask waits on the person. */
  readonly waitingAsk: (threadId: string) => boolean;
  /** A child or subagent run is still going, here or on another member. */
  readonly childWork: (threadId: string) => boolean;
  readonly debugSession: (threadId: string) => boolean;
  /** The thread's agent shell is running. */
  readonly threadTerminal: (threadId: string) => boolean;
  /** A shell or dev server runs for the Project. */
  readonly projectTerminal: (projectId: ProjectId) => boolean;
  readonly queuedMessage: (threadId: string) => boolean;
  /** Wake-ups waiting for the thread; undefined when the service is not running. */
  readonly pendingWakeups: (threadId: string) => number | undefined;
}

/**
 * Whether anything the host knows of may still work in a scratch thread's
 * folder or is about to start. Any read that cannot answer counts as working,
 * so a folder is removed only when the host can say the thread is quiet.
 */
export function scratchThreadHasWork(
  ports: ScratchThreadWorkPorts,
  projectId: ProjectId,
  threadId: string,
): boolean {
  try {
    const wakeups = ports.pendingWakeups(threadId);
    return (
      ports.turn(threadId) ||
      ports.liveTurn(threadId) ||
      ports.waitingAsk(threadId) ||
      ports.childWork(threadId) ||
      ports.debugSession(threadId) ||
      ports.threadTerminal(threadId) ||
      ports.projectTerminal(projectId) ||
      ports.queuedMessage(threadId) ||
      wakeups === undefined ||
      wakeups > 0
    );
  } catch {
    return true;
  }
}

/** The folder as checked right before removal: its device and inode. */
export interface ScratchFolderIdentity {
  readonly dev: number;
  readonly ino: number;
}

export type ScratchFolderArchive = "archived" | "refused";

export interface ScratchFolderCleanupOptions {
  readonly readProjects: () => ReadonlyArray<Project>;
  readonly threadsOf: (projectId: ProjectId) => ReadonlyArray<ScratchFolderThreadFacts>;
  /** The person's global worktree cleanup choices; off by default. */
  readonly choices: () => WorktreeCleanupChoices | undefined;
  /** An enabled routine targets the Project or any thread in it. */
  readonly enabledRoutineTargets: (projectId: ProjectId) => boolean;
  /** Where scratch folders live now, or nothing on a host without them. */
  readonly scratchRoot: () => string | undefined;
  readonly uid: number;
  /**
   * Archives the Project as the host's own act at exactly the version read,
   * so no new turn starts in it; refused when the Project changed since.
   */
  readonly archive: (project: WorkProject) => Promise<ScratchFolderArchive>;
  /** Makes an archived Project active again when its folder turned out to stay. */
  readonly restore: (project: WorkProject) => Promise<void>;
  readonly holdsGitRepository?: (folder: string) => Promise<boolean>;
  readonly removeFolder?: (
    folder: string,
    canonicalRoot: string,
    identity: ScratchFolderIdentity,
  ) => Promise<void>;
  readonly clock?: () => number;
  readonly intervalMs?: number;
}

export type ScratchFolderCleanupOutcome =
  | { readonly projectId: ProjectId; readonly status: "removed" }
  | {
      readonly projectId: ProjectId;
      readonly status: "kept";
      readonly reason: string;
    };

/** Once an hour is plenty for a window measured in days, as for worktrees. */
export const SCRATCH_FOLDER_CLEANUP_INTERVAL_MS = 60 * 60 * 1_000;

type FolderCheck =
  | {
      readonly status: "ok";
      readonly canonicalRoot: string;
      readonly identity: ScratchFolderIdentity;
    }
  | { readonly status: "refused"; readonly reason: string };

/**
 * The host's timer that removes scratch folders nobody uses any more, under
 * the person's worktree cleanup choices for inactivity and settled threads.
 * With both off (the default) a pass reads nothing. Each candidate goes
 * through, in order: the policy with no disk read; the binding (still the one
 * made, no other Project on the folder); a walk for `.git`, only for a folder
 * that would otherwise go; the policy again; an archive at the version read,
 * which stops new turns; the threads, their work, routines and choices read
 * once more, as the worktree cleanup reads them again right before removal;
 * the folder itself (a real directory the person owns, directly inside the
 * scratch root by its real path, on the root's volume); then removal. A
 * Project whose folder turns out to stay after the archive is made active
 * again. Removal is permanent and never follows a link.
 */
export class ScratchFolderCleanup {
  readonly #options: ScratchFolderCleanupOptions;
  readonly #clock: () => number;
  readonly #intervalMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;
  #stopped = false;

  constructor(options: ScratchFolderCleanupOptions) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
    this.#intervalMs = Math.max(options.intervalMs ?? SCRATCH_FOLDER_CLEANUP_INTERVAL_MS, 1_000);
  }

  start(): void {
    if (this.#stopped || this.#timer !== undefined || this.#running) return;
    void this.#runThenSchedule();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** One pass. Exposed so a test can drive it without the timer. */
  async pass(): Promise<ReadonlyArray<ScratchFolderCleanupOutcome>> {
    const outcomes: ScratchFolderCleanupOutcome[] = [];
    const choices = this.#options.choices();
    if (choices?.inactivityDays === undefined && choices?.settledDays === undefined) {
      return outcomes;
    }
    const root = this.#options.scratchRoot();
    if (root === undefined) return outcomes;
    for (const project of this.#options.readProjects()) {
      if (this.#stopped) break;
      if (project.type !== "work" || project.origin !== "scratch") continue;
      const kept = (reason: string) =>
        outcomes.push({ projectId: project.id, status: "kept", reason });
      try {
        const reason = await this.#candidateRefusal(project, root);
        if (reason !== undefined) {
          kept(reason);
          continue;
        }
        if ((await this.#options.archive(project)) !== "archived") {
          kept("changed");
          continue;
        }
        const archived = this.#read(project.id);
        if (
          archived?.type !== "work" ||
          archived.lifecycle !== "archived" ||
          archived.version !== project.version + 1 ||
          archived.binding.canonicalRoot !== project.binding.canonicalRoot
        ) {
          kept("changed");
          continue;
        }
        const after = this.#stillRemovable({ ...archived, lifecycle: "active" });
        const folder = after === undefined ? await this.#folderCheck(project, root) : undefined;
        if (folder?.status !== "ok") {
          await this.#options.restore(archived).catch(() => undefined);
          kept(after ?? (folder?.status === "refused" ? folder.reason : "failed"));
          continue;
        }
        try {
          await (this.#options.removeFolder ?? removeScratchFolder)(
            project.binding.canonicalRoot,
            folder.canonicalRoot,
            folder.identity,
          );
        } catch {
          await this.#options.restore(archived).catch(() => undefined);
          kept("failed");
          continue;
        }
        outcomes.push({ projectId: project.id, status: "removed" });
      } catch {
        kept("failed");
      }
    }
    return outcomes;
  }

  /** Everything before the archive; a reason the folder stays, or nothing. */
  async #candidateRefusal(project: WorkProject, root: string): Promise<string | undefined> {
    const first = this.#stillRemovable(project);
    if (first !== undefined) return first;
    const walk = this.#options.holdsGitRepository ?? holdsGitRepository;
    if (await walk(project.binding.canonicalRoot)) return "holds-git-repository";
    const folder = await this.#folderCheck(project, root);
    if (folder.status === "refused") return folder.reason;
    // The walk can take a while; anything that started meanwhile counts.
    const latest = this.#read(project.id);
    if (latest?.type !== "work" || latest.version !== project.version) return "changed";
    return this.#stillRemovable(latest);
  }

  /** The policy and the binding with no disk read; a reason to keep, or nothing. */
  #stillRemovable(project: WorkProject): string | undefined {
    const decision: ScratchFolderCleanupDecision = scratchFolderCleanupDecision({
      project: {
        origin: project.origin,
        lifecycle: project.lifecycle,
        updatedAt: Date.parse(project.updatedAt),
      },
      threads: this.#options.threadsOf(project.id),
      choices: this.#options.choices(),
      holdsGitRepository: false,
      enabledRoutineTargets: this.#options.enabledRoutineTargets(project.id),
      now: this.#clock(),
    });
    if (decision.status === "keep") return decision.reason;
    return scratchFolderHeldElsewhere(project, this.#options.readProjects());
  }

  #read(projectId: ProjectId): Project | undefined {
    return this.#options
      .readProjects()
      .find((candidate) => String(candidate.id) === String(projectId));
  }

  /** Why the folder itself must stay, read from disk. */
  async #folderCheck(project: WorkProject, root: string): Promise<FolderCheck> {
    const folder = project.binding.canonicalRoot;
    let canonicalRoot: string;
    let rootDevice: number;
    try {
      canonicalRoot = await realpath(root);
      rootDevice = (await lstat(canonicalRoot)).dev;
    } catch {
      return { status: "refused", reason: "root-unavailable" };
    }
    let metadata;
    try {
      metadata = await lstat(folder);
    } catch {
      return { status: "refused", reason: "missing" };
    }
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      return { status: "refused", reason: "not-a-folder" };
    }
    if (metadata.uid !== this.#options.uid) return { status: "refused", reason: "not-yours" };
    const real = await realpath(folder).catch(() => undefined);
    if (real !== folder || dirname(real) !== canonicalRoot) {
      return { status: "refused", reason: "outside-root" };
    }
    // A volume mounted at the folder is never emptied.
    if (metadata.dev !== rootDevice) return { status: "refused", reason: "other-volume" };
    return { status: "ok", canonicalRoot, identity: { dev: metadata.dev, ino: metadata.ino } };
  }

  async #runThenSchedule(): Promise<void> {
    this.#running = true;
    try {
      await this.pass();
    } catch {
      // A pass that throws is dropped so the timer outlives one bad read.
    } finally {
      this.#running = false;
    }
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#runThenSchedule();
    }, this.#intervalMs);
    this.#timer.unref?.();
  }
}

/**
 * Removes a checked scratch folder without ever leaving it. The server runs on
 * Node 24 (Electron's, or Bun in development), whose recursive `fs.rm` is a
 * JavaScript walk by path: it reads a subfolder's type, then lists and
 * descends into it by name, so a subfolder swapped for a symbolic link between
 * those two steps is followed and the link's target is emptied (read in Node
 * 24's `lib/internal/fs/rimraf.js`: `_rimraf` lstats, then `_rmchildren`
 * calls `readdir` on the joined path). So the folder is first renamed to a
 * host-owned name inside the scratch root, which moves a swapped link rather
 * than its target; the renamed entry must be the same real directory on the
 * same device as checked; and the system `rm -rf` removes it, whose walk
 * (fts, physical, checking each folder's device and inode as it enters it)
 * does not follow a link swapped in mid-removal.
 */
export async function removeScratchFolder(
  folder: string,
  canonicalRoot: string,
  identity: ScratchFolderIdentity,
): Promise<void> {
  const staged = join(canonicalRoot, `.octant-removing-${randomUUID()}`);
  await rename(folder, staged);
  const moved = await lstat(staged);
  if (
    moved.isSymbolicLink() ||
    !moved.isDirectory() ||
    moved.dev !== identity.dev ||
    moved.ino !== identity.ino
  ) {
    await rename(staged, folder).catch(() => undefined);
    throw new Error("The scratch folder changed before it could be removed.");
  }
  try {
    await execFileAsync("/bin/rm", ["-rf", "--", staged], {
      env: childProcessEnvironment(process.env),
      shell: false,
      timeout: 10 * 60_000,
    });
  } catch (error) {
    // Whatever is left goes back where the Project, made active again, looks.
    await rename(staged, folder).catch(() => undefined);
    throw error;
  }
}
