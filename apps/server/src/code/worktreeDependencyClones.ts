import { lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { decodeUtcTimestamp, type ProjectId, type UtcTimestamp } from "@octant/contracts";
import { dependencyCloneFolders } from "@octant/domain/worktree-dependency-clone-policy";
import { secretGuardSearchRefusal } from "../process/secretGuard";
import { cloneTargetPresent, type CopyOnWriteClonePort, type CopyOnWriteRefusal } from "./copyOnWriteClone";
import { gitGlobalExcludesArgs, listGitIgnoredEntries, type GitIgnoredEntries } from "./gitIgnoredEntries";
import { runHostGit } from "./hostGitReads";

const DEPENDENCY_CLONE_TIMEOUT_MS = 120_000;
const MAX_FOLDERS = 256;
const MAX_NAMES = 64;
const MAX_OUTCOMES = 64;

interface WorktreeDependencyClone {
  readonly state: "cloned" | "skipped" | "failed";
  readonly reason?: CopyOnWriteRefusal | "nothing-to-clone" | "turned-off";
  readonly folders: ReadonlyArray<string>;
  readonly envFiles: ReadonlyArray<string>;
  readonly omitted?: number;
  readonly failed?: number;
  readonly startedAt: UtcTimestamp;
  readonly completedAt: UtcTimestamp;
}

export interface DependencyCloneInput {
  readonly receiptId: string;
  readonly projectId: ProjectId;
  readonly projectFolder: string;
  readonly worktreeRoot: string;
  readonly signal: AbortSignal;
}

export interface WorktreeDependencyCloneOptions {
  readonly port: CopyOnWriteClonePort;
  readonly choices: (projectId: ProjectId) => { readonly dependencies: boolean; readonly envFiles: boolean };
  readonly clock: () => string;
  readonly listIgnored?: (root: string, signal: AbortSignal) => Promise<GitIgnoredEntries>;
  readonly guard?: (source: string, kind: "folder") => string | undefined;
}

async function listIgnored(root: string, signal: AbortSignal) {
  const excludes = await gitGlobalExcludesArgs(root, signal, process.env);
  return listGitIgnoredEntries(root, excludes, signal);
}

async function plainDirectory(path: string): Promise<boolean> {
  return (await realpath(path).catch(() => undefined)) === path && (await lstat(path)).isDirectory();
}

// A crash may have left a partial clone. Never remove a tracked path or
// treat an arbitrary sibling sharing the prefix as one of our temporaries.
async function removeInterruptedClones(target: string, root: string, signal: AbortSignal) {
  const parent = dirname(target);
  const prefix = `${basename(target)}.octant-clone-`;
  for (const name of await readdir(parent)) {
    if (!name.startsWith(prefix) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(name.slice(prefix.length))) continue;
    const path = join(parent, name);
    const tracked = await runHostGit(
      ["-C", root, "--literal-pathspecs", "ls-files", "-z", "--", relative(root, path)],
      signal,
    );
    if (tracked.exitCode !== 0 || tracked.stdout !== "" || !(await plainDirectory(parent))) continue;
    signal.throwIfAborted();
    await rm(path, { recursive: true, force: true });
  }
}

/** Best effort, once per creation. Only the receipt's in-memory progress view consumes the result. */
export class WorktreeDependencyClones {
  readonly #options: WorktreeDependencyCloneOptions;
  readonly #outcomes = new Map<string, WorktreeDependencyClone>();

  constructor(options: WorktreeDependencyCloneOptions) {
    this.#options = options;
  }

  read(receiptId: string): WorktreeDependencyClone | undefined {
    return this.#outcomes.get(receiptId);
  }

  async cloneInto(input: DependencyCloneInput): Promise<WorktreeDependencyClone> {
    const startedAt = decodeUtcTimestamp(this.#options.clock());
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(DEPENDENCY_CLONE_TIMEOUT_MS)]);
    const folders: string[] = [];
    let failed = 0;
    const finish = (
      state: WorktreeDependencyClone["state"],
      reason?: WorktreeDependencyClone["reason"],
    ): WorktreeDependencyClone => {
      const outcome: WorktreeDependencyClone = {
        state,
        ...(reason === undefined ? {} : { reason }),
        folders: folders.slice(0, MAX_NAMES),
        envFiles: [],
        ...(folders.length > MAX_NAMES ? { omitted: folders.length - MAX_NAMES } : {}),
        ...(failed === 0 ? {} : { failed }),
        startedAt,
        completedAt: decodeUtcTimestamp(this.#options.clock()),
      };
      this.#outcomes.delete(input.receiptId);
      this.#outcomes.set(input.receiptId, outcome);
      if (this.#outcomes.size > MAX_OUTCOMES) {
        const oldest = this.#outcomes.keys().next().value;
        if (oldest !== undefined) this.#outcomes.delete(oldest);
      }
      return outcome;
    };

    try {
      const choices = this.#options.choices(input.projectId);
      if (!choices.dependencies) return finish("skipped", "turned-off");
      signal.throwIfAborted();
      const entries = await (this.#options.listIgnored ?? listIgnored)(input.projectFolder, signal);
      if (entries.status !== "listed") return finish("failed");
      for (const path of dependencyCloneFolders(entries.directories).slice(0, MAX_FOLDERS)) {
        signal.throwIfAborted();
        const result = await this.#cloneFolder(input, path, signal).catch(() => "failed" as const);
        if (result === "cloned") folders.push(path);
        else if (result === "failed") failed++;
        else if (result !== "present") {
          if (signal.aborted) return finish("failed");
          if (folders.length === 0 && failed === 0) return finish("skipped", result);
          failed++;
        }
      }
      if (signal.aborted) return finish("failed");
      if (folders.length > 0) return finish("cloned");
      return failed > 0 ? finish("failed") : finish("skipped", "nothing-to-clone");
    } catch {
      return finish("failed");
    }
  }

  async #cloneFolder(
    input: DependencyCloneInput,
    path: string,
    signal: AbortSignal,
  ): Promise<CopyOnWriteRefusal | "cloned" | "present" | "failed"> {
    const source = join(input.projectFolder, path);
    if (!(await plainDirectory(source))) return "present";
    const refusal = this.#options.guard === undefined
      ? secretGuardSearchRefusal(source)
      : this.#options.guard(source, "folder");
    if (refusal !== undefined) return "present";
    const target = join(input.worktreeRoot, path);
    const parent = dirname(target);
    const { port } = this.#options;
    if (!(await plainDirectory(parent))) {
      // Only the .next container may be absent. Check the existing parent
      // first so an unsupported host or volume never creates even that folder.
      if (basename(parent) !== ".next" || basename(target) !== "cache" ||
        (await cloneTargetPresent(parent)) || !(await plainDirectory(dirname(parent)))) return "present";
      const unsupported = await port.check(source, dirname(parent), signal);
      if (unsupported !== undefined) return unsupported;
      signal.throwIfAborted();
      await mkdir(parent);
      if (!(await plainDirectory(parent))) return "failed";
    }
    if (await cloneTargetPresent(target)) return "present";
    const unsupported = await port.check(source, parent, signal);
    if (unsupported !== undefined) return unsupported;
    await removeInterruptedClones(target, input.worktreeRoot, signal);
    signal.throwIfAborted();
    return port.clone(source, target, signal);
  }
}
