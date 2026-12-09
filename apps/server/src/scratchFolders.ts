import { execFile as nodeExecFile } from "node:child_process";
import { lstat, readdir, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  createScratchFolder,
  prepareScratchRoot,
  scratchFolderName,
  type ScratchRootResolution,
} from "@octant/host-runtime/paths";
import type { Project, ProjectId } from "@octant/contracts";
import {
  scratchFolderCleanupDecision,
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
      const prepared = await prepareScratchRoot(resolved.root, options.uid);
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
        const created = await createScratchFolder(root, name);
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

/** How deep below a scratch folder's top the cleanup looks for a `.git`. */
const GIT_SEARCH_DEPTH = 4;
/** Folders one look reads before it treats the folder as holding a repository. */
const GIT_SEARCH_LIMIT = 5_000;

/**
 * Whether a `.git` sits at the folder's top or within four levels below.
 * Links are not followed. A folder too large to read in one look counts as
 * holding one, so the cleanup keeps it.
 */
export async function holdsGitRepository(folder: string): Promise<boolean> {
  let read = 0;
  const visit = async (path: string, depth: number): Promise<boolean> => {
    read += 1;
    if (read > GIT_SEARCH_LIMIT) return true;
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return true;
    }
    if (entries.some((entry) => entry.name === ".git")) return true;
    if (depth >= GIT_SEARCH_DEPTH) return false;
    for (const entry of entries) {
      if (entry.isDirectory() && (await visit(join(path, entry.name), depth + 1))) return true;
    }
    return false;
  };
  return visit(folder, 0);
}

export interface ScratchFolderCleanupOptions {
  readonly readProjects: () => ReadonlyArray<Project>;
  readonly threadsOf: (projectId: ProjectId) => ReadonlyArray<ScratchFolderThreadFacts>;
  /** The person's global worktree cleanup choices; off by default. */
  readonly choices: () => WorktreeCleanupChoices | undefined;
  readonly enabledRoutineTargets: (projectId: ProjectId) => boolean;
  /** Where scratch folders live now, or nothing on a host without them. */
  readonly scratchRoot: () => string | undefined;
  readonly uid: number;
  /** Archives the Project as the host's own act once its folder is gone. */
  readonly archive: (project: Project) => Promise<void>;
  readonly holdsGitRepository?: (folder: string) => Promise<boolean>;
  readonly removeFolder?: (folder: string) => Promise<void>;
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

/**
 * The host's timer that removes scratch folders nobody uses any more, under
 * the person's worktree cleanup choices for inactivity and settled threads.
 * With both off (the default) a pass reads nothing. Each candidate is checked
 * fresh: the policy, then the folder itself (a real directory owned by the
 * person, directly inside the scratch root by its real path). Removal never
 * follows a link inside the folder and is permanent; the Project is then
 * archived with the system as its actor.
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
      try {
        const folder = project.binding.canonicalRoot;
        const decision = scratchFolderCleanupDecision({
          project: {
            origin: project.origin,
            lifecycle: project.lifecycle,
            updatedAt: Date.parse(project.updatedAt),
          },
          threads: this.#options.threadsOf(project.id),
          choices: this.#options.choices(),
          holdsGitRepository: await (this.#options.holdsGitRepository ?? holdsGitRepository)(
            folder,
          ),
          enabledRoutineTargets: this.#options.enabledRoutineTargets(project.id),
          now: this.#clock(),
        });
        if (decision.status === "keep") {
          outcomes.push({ projectId: project.id, status: "kept", reason: decision.reason });
          continue;
        }
        const refusal = await this.#folderRefusal(folder, root);
        if (refusal !== undefined) {
          outcomes.push({ projectId: project.id, status: "kept", reason: refusal });
          continue;
        }
        await (this.#options.removeFolder ?? removeWithoutFollowingLinks)(folder);
        await this.#options.archive(project);
        outcomes.push({ projectId: project.id, status: "removed" });
      } catch {
        outcomes.push({ projectId: project.id, status: "kept", reason: "failed" });
      }
    }
    return outcomes;
  }

  /** Why the folder itself must stay, read right before removal. */
  async #folderRefusal(folder: string, root: string): Promise<string | undefined> {
    let canonicalRoot: string;
    try {
      canonicalRoot = await realpath(root);
    } catch {
      return "root-unavailable";
    }
    let metadata;
    try {
      metadata = await lstat(folder);
    } catch {
      return "missing";
    }
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) return "not-a-folder";
    if (metadata.uid !== this.#options.uid) return "not-yours";
    const real = await realpath(folder).catch(() => undefined);
    if (real !== folder || dirname(real) !== canonicalRoot) return "outside-root";
    return undefined;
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
 * Node's recursive remove unlinks a symbolic link it meets inside the folder
 * and never descends into its target, so nothing outside the folder goes.
 */
async function removeWithoutFollowingLinks(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: false, maxRetries: 0 });
}
