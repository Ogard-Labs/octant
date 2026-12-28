import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { execFile as nodeExecFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, open, readdir, realpath, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  createScratchFolder,
  prepareScratchRoot,
  scratchFolderName,
  type ScratchRootResolution,
} from "@octant/host-runtime/paths";
import type { Project, ProjectId, FolderProject } from "@octant/contracts";
import {
  scratchFolderCleanupDecision,
  scratchFolderHeldElsewhere,
  type ScratchFolderCleanupDecision,
  type ScratchFolderThreadFacts,
} from "@octant/domain/scratch-folder-cleanup-policy";
import type { WorktreeCleanupChoices } from "@octant/domain/code-worktree-cleanup-policy";
import { childProcessEnvironment } from "./childProcessEnvironment";
import type { TerminalService } from "./checkout/terminalService";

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
  /**
   * A command is running in the thread's agent shell. The shell itself
   * outlives its turns, so an open shell at its prompt is not work.
   */
  readonly threadTerminal: (threadId: string) => boolean;
  /** A shell or dev server runs for the Project. */
  readonly projectTerminal: (projectId: ProjectId) => boolean;
  readonly queuedMessage: (threadId: string) => boolean;
  /** Wake-ups waiting for the thread; undefined when the service is not running. */
  readonly pendingWakeups: (threadId: string) => number | undefined;
}

/**
 * A scratch thread's facts for the cleanup policy, read as the worktree
 * cleanup reads a checkout thread's: its latest activity is the later of its own
 * record and its latest turn (turns are journaled apart from the thread, so a
 * finished turn does not move the thread's record), and it is settled from
 * the time it was put away (`completedAt`), with or without the Done mark.
 */
export function scratchThreadFacts(
  thread: {
    readonly lifecycle: ScratchFolderThreadFacts["lifecycle"];
    readonly updatedAt: string;
    readonly completedAt?: string | undefined;
  },
  latestTurnUpdatedAt: string | undefined,
  hasWork: boolean,
): ScratchFolderThreadFacts {
  const changed = Date.parse(thread.updatedAt);
  const turned = latestTurnUpdatedAt === undefined ? Number.NaN : Date.parse(latestTurnUpdatedAt);
  const settledAt = thread.completedAt === undefined ? Number.NaN : Date.parse(thread.completedAt);
  return {
    lifecycle: thread.lifecycle,
    hasWork,
    lastActivityAt: Math.max(
      Number.isFinite(changed) ? changed : 0,
      Number.isFinite(turned) ? turned : 0,
    ),
    ...(Number.isFinite(settledAt) ? { settledAt } : {}),
  };
}

/**
 * Whether a command runs in a thread's agent shell. The shell outlives its
 * turns and has no idle expiry, so an open shell counts only while the
 * agent's command has not finished or the shell is not at its prompt (or
 * cannot say). No shell on this host is none.
 */
export function agentShellCommandRunning(
  terminals: Pick<TerminalService, "attach" | "agentCommand"> | undefined,
  terminalId: string,
): boolean {
  if (terminals === undefined) return false;
  let running: boolean;
  try {
    running = terminals.attach(terminalId).status === "running";
  } catch {
    // The shell exited or was never attached on this host.
    return false;
  }
  if (!running) return false;
  const command = terminals.agentCommand(terminalId);
  return command.pending !== undefined || command.shellAtPrompt !== true;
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

/** The system `rm` and the arguments that keep it on the folder's volume. */
export interface ScratchFolderRemover {
  readonly path: string;
  readonly args: ReadonlyArray<string>;
}

/**
 * What `rm` takes to remove a tree without crossing into another volume
 * mounted inside it: `-x` on macOS (BSD), `--one-file-system` on Linux
 * (GNU). Elsewhere scratch folders are not built, so there is none.
 */
export function scratchFolderRemoverArguments(
  platform: NodeJS.Platform,
): ReadonlyArray<string> | undefined {
  if (platform === "darwin") return ["-rf", "-x"];
  if (platform === "linux") return ["-rf", "--one-file-system"];
  return undefined;
}

/**
 * The first `rm` at `/bin/rm` or `/usr/bin/rm` that accepts the arguments,
 * tried on a name that does not exist so nothing is removed. An `rm` that
 * refuses them (BusyBox has no `--one-file-system`) counts as none, and the
 * cleanup then keeps every folder rather than archive one it cannot remove.
 */
export async function findScratchFolderRemover(
  platform: NodeJS.Platform,
  root: string,
  candidates: ReadonlyArray<string> = ["/bin/rm", "/usr/bin/rm"],
): Promise<ScratchFolderRemover | undefined> {
  const args = scratchFolderRemoverArguments(platform);
  if (args === undefined) return undefined;
  for (const path of candidates) {
    try {
      await access(path, constants.X_OK);
      await execFileAsync(path, [...args, "--", join(root, `.octant-probe-${randomUUID()}`)], {
        env: childProcessEnvironment(process.env),
        shell: false,
        timeout: 10_000,
      });
      return { path, args };
    } catch {
      // Missing, not runnable, or it refused the arguments: try the next.
    }
  }
  return undefined;
}

export type ScratchFolderRemoval =
  | { readonly status: "removed" }
  /** Nothing was removed and the folder is where it was. */
  | { readonly status: "not-started"; readonly reason: "failed" | "changed" }
  /** Removal began and stopped; what remains stays at the staged name. */
  | { readonly status: "partly-removed"; readonly reason: string };

const STAGED_PREFIX = ".octant-removing-";
const STAGED_NAME =
  /^\.octant-removing-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(\d+)$/;

/** Where a Project's folder waits while it is removed: its id and archived version. */
export function stagedScratchFolderName(projectId: ProjectId, version: number): string {
  return `${STAGED_PREFIX}${String(projectId)}-${version}`;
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
  readonly archive: (project: FolderProject) => Promise<ScratchFolderArchive>;
  /** Makes an archived Project active again when its folder turned out to stay. */
  readonly restore: (project: FolderProject) => Promise<void>;
  /** A pass's outcomes, so a cleanup that never removes anything can be explained. */
  readonly report?: (outcomes: ReadonlyArray<ScratchFolderCleanupOutcome>) => void;
  readonly holdsGitRepository?: (folder: string) => Promise<boolean>;
  readonly findRemover?: () => Promise<ScratchFolderRemover | undefined>;
  readonly clock?: () => number;
  readonly intervalMs?: number;
}

export type ScratchFolderCleanupOutcome =
  | { readonly projectId: ProjectId; readonly status: "removed" }
  | {
      readonly projectId: ProjectId;
      readonly status: "kept" | "partly-removed";
      readonly reason: string;
    }
  | { readonly status: "leftover-removed"; readonly name: string }
  | {
      readonly status: "leftover-kept" | "leftover-partly-removed";
      readonly name: string;
      readonly reason: string;
    };

/** Keeps a Project's folder for the ordinary reasons a pass need not spell out. */
const QUIET_KEEPS: ReadonlySet<string> = new Set(["recent", "no-rule"]);

/**
 * The host log lines for one pass: one for each removal, partial removal,
 * leftover, refusal, or keep for any reason but "recent" or "rules off", then
 * one summary counting the rest. Projects are named by id, never by folder.
 */
export function scratchFolderCleanupLog(
  outcomes: ReadonlyArray<ScratchFolderCleanupOutcome>,
): ReadonlyArray<string> {
  const lines: string[] = [];
  const quiet = new Map<string, number>();
  for (const outcome of outcomes) {
    if (outcome.status === "kept" && QUIET_KEEPS.has(outcome.reason)) {
      quiet.set(outcome.reason, (quiet.get(outcome.reason) ?? 0) + 1);
      continue;
    }
    const subject = "projectId" in outcome ? String(outcome.projectId) : outcome.name;
    const reason = "reason" in outcome ? ` (${outcome.reason})` : "";
    lines.push(`[scratch folders] ${subject}: ${outcome.status}${reason}`);
  }
  const counts = [...quiet].map(([reason, count]) => `${count} kept (${reason})`);
  lines.push(
    `[scratch folders] pass: ${outcomes.length} looked at${counts.length === 0 ? "" : `, ${counts.join(", ")}`}`,
  );
  return lines;
}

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
 * With both off (the default) a pass reads nothing. A pass first finishes any
 * removal an earlier pass left staged. Each candidate then goes through, in
 * order: the policy with no disk read; the binding (still the one made, no
 * other Project on the folder); a walk for `.git`, only for a folder that
 * would otherwise go; the folder itself; the policy again; a usable `rm`; an
 * archive at the version read, which stops new turns; the threads, their
 * work, routines and choices read once more, as the worktree cleanup reads
 * them again right before a removal; the folder itself again; then removal. A
 * Project whose folder turns out to stay before removal starts is made active
 * again. Once removal starts it is never undone: a removal that stops partway
 * leaves the Project archived and the rest staged, and is reported as such.
 */
export class ScratchFolderCleanup {
  readonly #options: ScratchFolderCleanupOptions;
  readonly #clock: () => number;
  readonly #intervalMs: number;
  /** Staged folders whose removal failed in this host run; retried after a restart. */
  readonly #failedLeftovers = new Set<string>();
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
    const outcomes = await this.#pass();
    if (outcomes.length > 0) this.#options.report?.(outcomes);
    return outcomes;
  }

  async #pass(): Promise<ReadonlyArray<ScratchFolderCleanupOutcome>> {
    const outcomes: ScratchFolderCleanupOutcome[] = [];
    const record = (outcome: ScratchFolderCleanupOutcome) => {
      outcomes.push(outcome);
    };
    const choices = this.#options.choices();
    if (choices?.inactivityDays === undefined && choices?.settledDays === undefined) {
      return outcomes;
    }
    const root = this.#options.scratchRoot();
    if (root === undefined) return outcomes;
    let remover: Promise<ScratchFolderRemover | undefined> | undefined;
    const findRemover = () =>
      (remover ??= (
        this.#options.findRemover ?? (() => findScratchFolderRemover(process.platform, root))
      )().catch(() => undefined));
    await this.#finishLeftovers(root, findRemover, record);
    for (const project of this.#options.readProjects()) {
      if (this.#stopped) break;
      if (project.type !== THREAD_ROUTE.folder || project.origin !== "scratch") continue;
      if (project.lifecycle !== "active") continue;
      try {
        record(await this.#consider(project, root, findRemover));
      } catch {
        record({ projectId: project.id, status: "kept", reason: "failed" });
      }
    }
    return outcomes;
  }

  async #consider(
    project: FolderProject,
    root: string,
    findRemover: () => Promise<ScratchFolderRemover | undefined>,
  ): Promise<ScratchFolderCleanupOutcome> {
    const kept = (reason: string): ScratchFolderCleanupOutcome => ({
      projectId: project.id,
      status: "kept",
      reason,
    });
    const reason = await this.#candidateRefusal(project, root);
    if (reason !== undefined) return kept(reason);
    const rm = await findRemover();
    if (rm === undefined) return kept("no-remover");
    if ((await this.#options.archive(project)) !== "archived") return kept("changed");
    const archived = this.#read(project.id);
    if (
      archived?.type !== THREAD_ROUTE.folder ||
      archived.lifecycle !== "archived" ||
      archived.version !== project.version + 1 ||
      archived.binding.canonicalRoot !== project.binding.canonicalRoot
    ) {
      return kept("changed");
    }
    // Archiving moved `updatedAt`; the Project's own age is the one before it.
    const after = this.#stillRemovable({
      ...archived,
      lifecycle: "active",
      updatedAt: project.updatedAt,
    });
    const folder = after === undefined ? await this.#folderCheck(project, root) : undefined;
    if (folder?.status !== "ok") {
      await this.#options.restore(archived).catch(() => undefined);
      return kept(after ?? (folder?.status === "refused" ? folder.reason : "failed"));
    }
    const removal = await removeScratchFolder(
      project.binding.canonicalRoot,
      join(folder.canonicalRoot, stagedScratchFolderName(project.id, archived.version)),
      folder.identity,
      rm,
    );
    if (removal.status === "removed") return { projectId: project.id, status: "removed" };
    if (removal.status === "not-started") {
      await this.#options.restore(archived).catch(() => undefined);
      return kept(removal.reason);
    }
    this.#failedLeftovers.add(stagedScratchFolderName(project.id, archived.version));
    return { projectId: project.id, status: "partly-removed", reason: removal.reason };
  }

  /**
   * Finishes removals an earlier pass staged and did not complete: each
   * `.octant-removing-<id>-<version>` whose Project is an archived scratch
   * Project at exactly that version, after the same folder checks. Anything
   * else with that prefix is left alone and reported.
   */
  async #finishLeftovers(
    root: string,
    findRemover: () => Promise<ScratchFolderRemover | undefined>,
    record: (outcome: ScratchFolderCleanupOutcome) => void,
  ): Promise<void> {
    let names: ReadonlyArray<string>;
    try {
      names = (await readdir(root)).filter((name) => name.startsWith(STAGED_PREFIX)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (this.#stopped || this.#failedLeftovers.has(name)) continue;
      const kept = (reason: string) => record({ status: "leftover-kept", name, reason });
      const match = STAGED_NAME.exec(name);
      const project = match === null ? undefined : this.#read(match[1] as ProjectId);
      if (
        match === null ||
        project?.type !== THREAD_ROUTE.folder ||
        project.origin !== "scratch" ||
        project.lifecycle !== "archived" ||
        String(project.version) !== match[2]
      ) {
        kept("no-matching-project");
        continue;
      }
      const folder = await this.#folderCheck(project, root, join(root, name));
      if (folder.status === "refused") {
        kept(folder.reason);
        continue;
      }
      const rm = await findRemover();
      if (rm === undefined) {
        kept("no-remover");
        continue;
      }
      const staged = join(folder.canonicalRoot, name);
      const removal = await removeStagedFolder(staged, folder.identity.dev, rm);
      if (removal.status === "removed") {
        record({ status: "leftover-removed", name });
      } else {
        this.#failedLeftovers.add(name);
        record({ status: "leftover-partly-removed", name, reason: removal.reason });
      }
    }
  }

  /** Everything before the archive; a reason the folder stays, or nothing. */
  async #candidateRefusal(project: FolderProject, root: string): Promise<string | undefined> {
    const first = this.#stillRemovable(project);
    if (first !== undefined) return first;
    const walk = this.#options.holdsGitRepository ?? holdsGitRepository;
    if (await walk(project.binding.canonicalRoot)) return "holds-git-repository";
    const folder = await this.#folderCheck(project, root);
    if (folder.status === "refused") return folder.reason;
    // The walk can take a while; anything that started meanwhile counts.
    const latest = this.#read(project.id);
    if (latest?.type !== THREAD_ROUTE.folder || latest.version !== project.version)
      return "changed";
    return this.#stillRemovable(latest);
  }

  /** The policy and the binding with no disk read; a reason to keep, or nothing. */
  #stillRemovable(project: FolderProject): string | undefined {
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

  #read(projectId: string): Project | undefined {
    return this.#options
      .readProjects()
      .find((candidate) => String(candidate.id) === String(projectId));
  }

  /**
   * Why the folder itself must stay, read from disk: the Project's folder, or
   * the staged folder that took its place.
   */
  async #folderCheck(
    project: FolderProject,
    root: string,
    path: string = project.binding.canonicalRoot,
  ): Promise<FolderCheck> {
    let canonicalRoot: string;
    let rootDevice: number;
    try {
      canonicalRoot = await realpath(root);
      rootDevice = (await lstat(canonicalRoot)).dev;
    } catch {
      return { status: "refused", reason: "root-unavailable" };
    }
    if (dirname(project.binding.canonicalRoot) !== canonicalRoot) {
      return { status: "refused", reason: "outside-root" };
    }
    let metadata;
    try {
      metadata = await lstat(path);
    } catch {
      return { status: "refused", reason: "missing" };
    }
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
      return { status: "refused", reason: "not-a-folder" };
    }
    if (metadata.uid !== this.#options.uid) return { status: "refused", reason: "not-yours" };
    const real = await realpath(path).catch(() => undefined);
    if (real !== path || dirname(real) !== canonicalRoot) {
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
 * calls `readdir` on the joined path). So the folder is first renamed to its
 * staged name inside the scratch root, which moves a swapped link rather than
 * its target, and the staged entry must be the same real directory on the
 * same device as checked. Until then nothing is removed and a mismatch puts
 * the entry back. From there removal has started and is never undone.
 */
export async function removeScratchFolder(
  folder: string,
  staged: string,
  identity: ScratchFolderIdentity,
  remover: ScratchFolderRemover,
): Promise<ScratchFolderRemoval> {
  try {
    await rename(folder, staged);
  } catch {
    return { status: "not-started", reason: "failed" };
  }
  let moved;
  try {
    moved = await lstat(staged);
  } catch {
    // Nothing is removed yet; put it back where the restored Project looks.
    await rename(staged, folder).catch(() => undefined);
    return { status: "not-started", reason: "failed" };
  }
  if (
    moved.isSymbolicLink() ||
    !moved.isDirectory() ||
    moved.dev !== identity.dev ||
    moved.ino !== identity.ino
  ) {
    await rename(staged, folder).catch(() => undefined);
    return { status: "not-started", reason: "changed" };
  }
  return removeStagedFolder(staged, identity.dev, remover);
}

/**
 * Removes a staged folder with the system `rm`, whose walk (fts, physical,
 * checking each folder's device and inode as it enters it) does not follow a
 * link swapped in mid-removal, and which stays on the folder's volume. First
 * every directory the person owns on that volume gets owner read, write and
 * search, so a read-only one (a module cache, say) can be emptied. Each is
 * opened without following a link and changed through that handle, so the
 * most a swap can do is give the person's own permissions back on one of
 * their own directories; a directory the person cannot read at all stays,
 * and the removal then stops partway.
 */
async function removeStagedFolder(
  staged: string,
  device: number,
  remover: ScratchFolderRemover,
): Promise<ScratchFolderRemoval> {
  await openDirectoriesToOwner(staged, device);
  try {
    await execFileAsync(remover.path, [...remover.args, "--", staged], {
      env: childProcessEnvironment(process.env),
      shell: false,
      timeout: 10 * 60_000,
    });
  } catch {
    return { status: "partly-removed", reason: "remover-failed" };
  }
  const left = await lstat(staged).then(
    () => true,
    () => false,
  );
  return left ? { status: "partly-removed", reason: "remover-left-files" } : { status: "removed" };
}

/**
 * Lists each directory's children by path after its handle is closed. Listing
 * through the open handle would be tighter, but Node has no `readdir` or
 * `opendir` on a file handle, and reading `/dev/fd/<n>` for a directory fails
 * on macOS (ENOTDIR, tried on the host's Node 24 and Bun); it works only on
 * Linux, through `/proc`. A swap between the two steps can at most open the
 * person's own permissions on another of their directories on this volume.
 */
async function openDirectoriesToOwner(top: string, device: number): Promise<void> {
  const pending = [top];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    try {
      const handle = await open(
        path,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        const facts = await handle.stat();
        if (!facts.isDirectory() || facts.dev !== device) continue;
        if ((facts.mode & 0o700) !== 0o700) await handle.chmod((facts.mode & 0o7777) | 0o700);
      } finally {
        await handle.close();
      }
      for (const entry of await readdir(path, { withFileTypes: true })) {
        if (entry.isDirectory()) pending.push(join(path, entry.name));
      }
    } catch {
      // Unreadable, gone, or a link: `rm` decides what it can remove.
    }
  }
}
