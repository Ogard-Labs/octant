import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, realpath, stat } from "node:fs/promises";
import {
  PERSONAL_MOVE_CONTENT_BYTES,
  type MoveCheckout,
  type MovePreflightIssue,
} from "@octant/contracts/thread-move-requests";
import { availableParallelism, devNull } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { runBoundedGit, GIT_MUTATION_TIME_LIMIT_MS, GIT_READ_TIME_LIMIT_MS } from "./boundedGit";
import { readFolderAgainstCommit } from "./folderAgainstCommit";
import {
  readMoveChanges,
  moveEnvironment,
  moveFileModes,
  selectNewFiles,
  type NewFileSelection,
} from "./moveWorkingChanges";
import { checkpointRefNamespace } from "./gitMutationPort";
import { worktreeAdminDirectory } from "./hostWorktreeDiscovery";
import {
  observeRepositoryIdentity,
  type FileSystemIdentity,
  type GitCommandResult,
} from "./repositoryIdentity";
import { hasAmbiguousInventory } from "./managedWorktreeService";
import type {
  ManagedWorktreeFileSystemPort,
  ManagedWorktreeGitPort,
  ManagedWorktreeRepositoryPort,
} from "./managedWorktreeService";
import { childProcessEnvironment } from "../childProcessEnvironment";
import {
  repositoryFilterCommands,
  findInitializedSubmodules,
  readCleanupHazard,
  readRemovalDamage,
  readUntrackedAndIgnored,
  restoreMissingTrackedFiles,
  readWorktreeStatus,
} from "./hostGitReads";
import { initializeWorktreeSubmodules } from "./managedWorktreeSubmodules";

// Git runs hooks and configured programs from the repository it is pointed at,
// so it gets the host's environment without the desktop's broker coordinates.
const gitEnvironment = {
  ...childProcessEnvironment(process.env),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "Never",
};

export type WorktreeLocationAssessment =
  | Readonly<{ status: "ready"; resolvedPath: string }>
  | Readonly<{ status: "will-create"; resolvedPath: string }>
  | Readonly<{ status: "unmounted" }>
  | Readonly<{ status: "invalid" }>;

function externalMountRoot(expandedPath: string, platform: NodeJS.Platform): string | undefined {
  if (platform === "darwin") {
    const match = /^\/Volumes\/([^/]+)(?:\/|$)/.exec(expandedPath);
    return match === null ? undefined : `/Volumes/${match[1]}`;
  }
  if (platform === "linux") {
    const runMedia = /^\/run\/media\/([^/]+)\/([^/]+)(?:\/|$)/.exec(expandedPath);
    if (runMedia !== null) return `/run/media/${runMedia[1]}/${runMedia[2]}`;
    const media = /^\/media\/([^/]+)\/([^/]+)(?:\/|$)/.exec(expandedPath);
    if (media !== null) return `/media/${media[1]}/${media[2]}`;
    const mnt = /^\/mnt\/([^/]+)(?:\/|$)/.exec(expandedPath);
    if (mnt !== null) return `/mnt/${mnt[1]}`;
    return undefined;
  }
  if (platform === "win32") {
    const drive = /^([A-Za-z]:[\\/])/.exec(expandedPath);
    return drive === null ? undefined : drive[1];
  }
  return undefined;
}

export interface WorktreeLocationAssessmentOptions {
  /** Override `/proc/self/mountinfo` path in Linux mount-table tests. */
  readonly mountInfoPath?: string | undefined;
  /** Override external mount-root extraction in unit tests. */
  readonly externalMountRoot?: ((expandedPath: string) => string | undefined) | undefined;
}

function normalizeMountPath(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.length === 0 ? "/" : trimmed;
}

async function isLinuxMountPoint(mountPath: string, mountInfoPath: string): Promise<boolean> {
  const candidates = new Set<string>([normalizeMountPath(mountPath)]);
  try {
    candidates.add(normalizeMountPath(await realpath(mountPath)));
  } catch {
    // Keep the lexical mount path if realpath fails.
  }
  try {
    const content = await readFile(mountInfoPath, "utf8");
    for (const line of content.split("\n")) {
      if (line.length === 0) continue;
      const fields = line.split(" ");
      const target = fields[4];
      if (target === undefined) continue;
      const unescaped = target.replace(/\\([0-7]{3})/g, (_match, octal: string) =>
        String.fromCharCode(Number.parseInt(octal, 8)),
      );
      if (candidates.has(normalizeMountPath(unescaped))) return true;
    }
  } catch {
    // Fail closed when mountinfo cannot be read.
  }
  return false;
}

async function isExternalMountAvailable(
  mount: string,
  platform: NodeJS.Platform,
  mountInfoPath: string,
): Promise<boolean> {
  if (platform === "win32") {
    try {
      const mountMeta = await stat(mount);
      return mountMeta.isDirectory();
    } catch {
      return false;
    }
  }
  try {
    const rawMount = await lstat(mount);
    // On macOS, `/Volumes/Macintosh HD` is a symlink to `/`, which is always mounted.
    if (platform === "darwin" && rawMount.isSymbolicLink()) {
      const target = await realpath(mount);
      if (target === "/") return true;
    }
    const [mountMeta, parentMeta] = await Promise.all([
      stat(mount, { bigint: true }),
      stat(dirname(mount), { bigint: true }),
    ]);
    if (!mountMeta.isDirectory() || !parentMeta.isDirectory()) return false;
    if (mountMeta.dev !== parentMeta.dev) return true;
    if (platform === "linux") {
      return await isLinuxMountPoint(mount, mountInfoPath);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Inspects an expanded host worktree root path without mutating disk.
 * Guards against writing into or creating fake folders under an unmounted
 * external drive (`/Volumes/<vol>`, `/mnt/<vol>`, `/media/<user>/<vol>`,
 * `/run/media/<user>/<vol>`, or missing Windows drive roots), and refuses
 * filesystem roots, files, and symlinks.
 */
export async function assessWorktreeLocation(
  expandedPath: string,
  platform: NodeJS.Platform = process.platform,
  options?: WorktreeLocationAssessmentOptions,
): Promise<WorktreeLocationAssessment> {
  if (!isAbsolute(expandedPath)) return { status: "invalid" };
  const resolved = resolve(expandedPath);
  if (resolved === dirname(resolved)) return { status: "invalid" };

  // Verify external-drive mount availability first—even when a leftover
  // directory already exists on the host filesystem at the mount point.
  const mount = (options?.externalMountRoot ?? ((p) => externalMountRoot(p, platform)))(resolved);
  if (mount !== undefined) {
    const mounted = await isExternalMountAvailable(
      mount,
      platform,
      options?.mountInfoPath ?? "/proc/self/mountinfo",
    );
    if (!mounted) return { status: "unmounted" };
  }

  try {
    const raw = await lstat(resolved);
    if (raw.isSymbolicLink() || !raw.isDirectory()) return { status: "invalid" };
    const canonicalPath = await realpath(resolved);
    if (canonicalPath === dirname(canonicalPath)) return { status: "invalid" };
    const canonicalMeta = await lstat(canonicalPath);
    if (canonicalMeta.isSymbolicLink() || !canonicalMeta.isDirectory()) {
      return { status: "invalid" };
    }
    return { status: "ready", resolvedPath: canonicalPath };
  } catch (error) {
    if (!isMissingError(error)) return { status: "invalid" };
  }

  // Walk up to the nearest existing ancestor so we never create under a file,
  // broken symlink, or missing root, and can preview the canonical path.
  const missingSegments: string[] = [];
  let cursor = resolved;
  while (true) {
    try {
      const meta = await stat(cursor);
      if (!meta.isDirectory()) return { status: "invalid" };
      const canonicalAncestor = await realpath(cursor);
      return {
        status: "will-create",
        resolvedPath: join(canonicalAncestor, ...missingSegments.reverse()),
      };
    } catch (error) {
      if (!isMissingError(error)) return { status: "invalid" };
      const parent = dirname(cursor);
      if (parent === cursor) return { status: "unmounted" };
      missingSegments.push(basename(cursor));
      cursor = parent;
    }
  }
}

async function statIdentity(path: string): Promise<FileSystemIdentity> {
  const metadata = await lstat(path, { bigint: true });
  if (metadata.isSymbolicLink()) throw new Error("filesystem identity is unavailable");
  return { device: metadata.dev.toString(10), inode: metadata.ino.toString(10) };
}

/**
 * Every Git call here is bounded: it stops at the caller's signal or the time
 * limit, and it returns only after the child has exited, so the per-receipt
 * lock is never released while Git still writes in the folder. A call that hit
 * its time limit throws, which callers settle as interrupted.
 */
async function run(
  executable: string,
  args: readonly string[],
  signal: AbortSignal,
  timeoutMs: number = GIT_READ_TIME_LIMIT_MS,
  env: NodeJS.ProcessEnv = gitEnvironment,
): Promise<GitCommandResult> {
  let result: Awaited<ReturnType<typeof runBoundedGit>>;
  try {
    result = await runBoundedGit({ executable, args, env, signal, timeoutMs });
  } catch (error) {
    if (signal.aborted) throw error;
    return { exitCode: 1, stdout: "", stderr: error instanceof Error ? error.message : "" };
  }
  if (result.timedOut) throw new Error("Git took longer than its time limit");
  return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
}

/** Physical identity excludes HEAD and the index, which ordinary child work changes. */
export async function observeManagedWorktreeExecutionIdentity(
  root: string,
  signal: AbortSignal,
): Promise<{ readonly identity: string; readonly branch: string } | undefined> {
  try {
    signal.throwIfAborted();
    if ((await realpath(root)) !== root) return undefined;
    const rootStat = await lstat(root, { bigint: true });
    const pointerPath = join(root, ".git");
    const pointerStat = await lstat(pointerPath, { bigint: true });
    if (
      !rootStat.isDirectory() ||
      rootStat.isSymbolicLink() ||
      !pointerStat.isFile() ||
      pointerStat.isSymbolicLink()
    )
      return undefined;
    const gitDirectoryResult = await run(
      "git",
      ["-C", root, "rev-parse", "--absolute-git-dir"],
      signal,
    );
    if (gitDirectoryResult.exitCode !== 0) return undefined;
    const gitDirectory = gitDirectoryResult.stdout.trim();
    if ((await realpath(gitDirectory)) !== gitDirectory) return undefined;
    const gitStat = await lstat(gitDirectory, { bigint: true });
    if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) return undefined;
    if ((await readFile(join(gitDirectory, "gitdir"), "utf8")).trim() !== pointerPath)
      return undefined;
    const branch = await run("git", ["-C", root, "symbolic-ref", "--quiet", "HEAD"], signal);
    if (branch.exitCode !== 0) return undefined;
    const rootAfter = await lstat(root, { bigint: true });
    const pointerAfter = await lstat(pointerPath, { bigint: true });
    if (
      rootAfter.dev !== rootStat.dev ||
      rootAfter.ino !== rootStat.ino ||
      pointerAfter.dev !== pointerStat.dev ||
      pointerAfter.ino !== pointerStat.ino ||
      (await realpath(root)) !== root
    )
      return undefined;
    signal.throwIfAborted();
    return {
      branch: branch.stdout.trim(),
      identity: createHash("sha256")
        .update(
          JSON.stringify([
            root,
            String(rootStat.dev),
            String(rootStat.ino),
            String(pointerStat.dev),
            String(pointerStat.ino),
            gitDirectory,
            String(gitStat.dev),
            String(gitStat.ino),
          ]),
        )
        .digest("hex"),
    };
  } catch {
    return undefined;
  }
}

export function createManagedWorktreeNodePorts(): {
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly filesystem: ManagedWorktreeFileSystemPort;
  readonly git: ManagedWorktreeGitPort;
} {
  const repository: ManagedWorktreeRepositoryPort = {
    observe: (root, signal, scope) =>
      observeRepositoryIdentity(
        root,
        {
          isMissingError,
          realpath,
          statIdentity,
          runGit: (args, commandSignal) => run("git", args, commandSignal),
        },
        signal,
        scope,
      ),
  };

  const filesystem: ManagedWorktreeFileSystemPort = {
    observeParent: async (path) => {
      try {
        const canonicalPath = await realpath(path);
        const metadata = await lstat(canonicalPath, { bigint: true });
        if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
          return { status: "unavailable" };
        }
        return {
          status: "available",
          parent: {
            canonicalPath,
            identity: { device: metadata.dev.toString(10), inode: metadata.ino.toString(10) },
          },
        };
      } catch (error) {
        return isMissingError(error) ? { status: "unavailable" } : { status: "failed" };
      }
    },
    ensureParentDirectory: async (path) => {
      const assessment = await assessWorktreeLocation(path);
      if (assessment.status === "ready") return { status: "ready" };
      if (assessment.status !== "will-create") return { status: "unavailable" };
      try {
        await mkdir(assessment.resolvedPath, { recursive: true });
        return { status: "ready" };
      } catch {
        return { status: "failed" };
      }
    },
    pathExists: async (path) => {
      try {
        await lstat(path);
        return true;
      } catch (error) {
        if (isMissingError(error)) return false;
        throw error;
      }
    },
  };

  const git: ManagedWorktreeGitPort = {
    resolveRef: async (repositoryRoot, refIntent, signal) => {
      if (!validRefIntent(refIntent)) return { status: "ambiguous" };
      const result = await run(
        "git",
        [
          "-C",
          repositoryRoot,
          "rev-parse",
          "--verify",
          "--end-of-options",
          `${refIntent}^{commit}`,
        ],
        signal,
      );
      if (result.exitCode !== 0)
        return result.exitCode === 128 ? { status: "missing" } : { status: "failed" };
      const oid = result.stdout.trim();
      return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)
        ? { status: "resolved", oid }
        : { status: "ambiguous" };
    },
    branchExists: async (repositoryRoot, branchIntent, signal) => {
      const validation = await run("git", ["check-ref-format", "--branch", branchIntent], signal);
      if (validation.exitCode !== 0) throw new Error("invalid Git branch intent");
      const result = await run(
        "git",
        ["-C", repositoryRoot, "show-ref", "--verify", "--quiet", `refs/heads/${branchIntent}`],
        signal,
      );
      if (result.exitCode === 0) return true;
      if (result.exitCode === 1) return false;
      throw new Error("Git branch observation failed");
    },
    addWorktree: async (input, signal) => {
      // Native Windows spends most of a large checkout writing files. Use
      // Git's workers there, leaving explicit Git checkout settings in charge.
      const workers = process.platform === "win32" ? Math.min(4, availableParallelism()) : 1;
      const checkoutConfig =
        workers > 1
          ? await run(
              "git",
              [
                "-C",
                input.repositoryRoot,
                "config",
                "--get-regexp",
                "^checkout\\.(workers|thresholdforparallelism)$",
              ],
              signal,
              1_000,
            ).catch(() => undefined)
          : undefined;
      signal.throwIfAborted();
      const result = await run(
        "git",
        [
          "-C",
          input.repositoryRoot,
          ...(input.personalMove ? ["-c", "core.hooksPath=" + devNull] : []),
          ...(checkoutConfig?.exitCode === 1 && checkoutConfig.stderr === ""
            ? ["-c", `checkout.workers=${workers}`, "-c", "checkout.thresholdForParallelism=1000"]
            : []),
          "worktree",
          "add",
          "--no-guess-remote",
          "-b",
          input.branchIntent,
          input.targetPath,
          input.startPoint,
        ],
        signal,
        GIT_MUTATION_TIME_LIMIT_MS,
        input.personalMove ? moveEnvironment() : gitEnvironment,
      );
      return { status: result.exitCode === 0 ? "created" : "rejected" };
    },
    listBranchNames: (repositoryRoot, signal) => listBranchNames(repositoryRoot, signal),
    isDirty: async (targetPath, signal) => {
      // Read without running anything the repository configured: removal on
      // archive calls this with no person watching, outside any sandbox. A
      // repository whose own config sets a filter command is never read, so
      // its worktree is not found clean and stays.
      const reading = await readWorktreeStatus(targetPath, signal);
      if (reading.status === "observed") {
        return { status: "observed", dirty: reading.changedPaths > 0 };
      }
      return reading.status === "runs-filters" ? { status: "unavailable" } : { status: "failed" };
    },
    hasUnrecoverableFiles: async (targetPath, signal) => {
      const reading = await readUntrackedAndIgnored(targetPath, signal);
      if (reading.status === "observed") {
        return { status: "observed", found: reading.changedPaths > 0 };
      }
      return reading.status === "runs-filters" ? { status: "unavailable" } : { status: "failed" };
    },
    findCleanupHazard: async (targetPath, signal) => {
      const reading = await readCleanupHazard(targetPath, signal);
      return reading.status === "observed"
        ? {
            status: "observed",
            ...(reading.hazard === undefined ? {} : { hazard: reading.hazard }),
          }
        : { status: "failed" };
    },
    readRemovalDamage: async (targetPath, signal) => {
      const reading = await readRemovalDamage(targetPath, signal);
      if (reading.status === "observed") {
        return {
          status: "observed",
          missingTrackedFiles: reading.missingTrackedFiles,
          otherChanges: reading.otherChanges,
        };
      }
      return reading.status === "runs-filters" ? { status: "unavailable" } : { status: "failed" };
    },
    relinkWorktree: async (input) => {
      const pointer = join(input.targetPath, ".git");
      try {
        const folder = await lstat(input.targetPath);
        if (!folder.isDirectory() || folder.isSymbolicLink()) return { status: "rejected" };
        // The same reading of an admin directory's `gitdir` that discovery uses,
        // so a relative path (`worktree.useRelativePaths`) and Windows
        // separators and case name the same folder as the absolute path does.
        const home = await worktreeAdminDirectory(input.commonDirectory, input.targetPath);
        if (home === undefined) return { status: "rejected" };
        // `wx` fails when the folder already has a `.git`, so nothing is replaced.
        const handle = await open(pointer, "wx", 0o644);
        try {
          await handle.writeFile(`gitdir: ${home}\n`, "utf8");
        } finally {
          await handle.close();
        }
        return { status: "linked" };
      } catch {
        return { status: "rejected" };
      }
    },
    readFolderAgainstCommit: async (input, signal) => {
      const reading = await readFolderAgainstCommit(
        input.repositoryRoot,
        input.targetPath,
        input.head,
        signal,
      );
      return reading.status === "observed"
        ? { status: "observed", matches: reading.matches }
        : { status: "failed" };
    },
    inspectRestoredFolder: async (targetPath, signal) => {
      const directory = await run(
        "git",
        ["-C", targetPath, "rev-parse", "--absolute-git-dir"],
        signal,
      );
      if (directory.exitCode !== 0) return { status: "failed" };
      const admin = directory.stdout.trim();
      const present = async (name: string): Promise<boolean> =>
        lstat(join(admin, name)).then(
          () => true,
          (error: unknown) => {
            if (isMissingError(error)) return false;
            throw error;
          },
        );
      try {
        if (!(await present("index")) || (await present("index.lock"))) {
          return { status: "observed", whole: false };
        }
      } catch {
        return { status: "failed" };
      }
      const reading = await readWorktreeStatus(targetPath, signal);
      if (reading.status === "observed") {
        return { status: "observed", whole: reading.changedPaths === 0 };
      }
      return reading.status === "runs-filters" ? { status: "unavailable" } : { status: "failed" };
    },
    restoreMissingFiles: async (targetPath, signal) => {
      const reading = await restoreMissingTrackedFiles(targetPath, signal);
      if (reading.status === "restored") return { status: "observed", files: reading.files };
      return reading.status === "runs-filters" ? { status: "unavailable" } : { status: "failed" };
    },
    resolveBranchHead: async (input, signal) => {
      const validation = await run("git", ["check-ref-format", "--branch", input.branch], signal);
      if (validation.exitCode !== 0) return { status: "failed" };
      const result = await run(
        "git",
        [
          "-C",
          input.repositoryRoot,
          "rev-parse",
          "--verify",
          "--quiet",
          `refs/heads/${input.branch}^{commit}`,
        ],
        signal,
      );
      if (result.exitCode === 1) return { status: "observed" };
      const head = result.stdout.trim();
      return result.exitCode === 0 && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)
        ? { status: "observed", head }
        : { status: "failed" };
    },
    restoreWorktree: async (input, signal) => {
      const validation = await run("git", ["check-ref-format", "--branch", input.branch], signal);
      if (validation.exitCode !== 0) return { status: "rejected" };
      // Restore recreates the recorded checkout and nothing else: no hook the
      // repository or the person's config names runs (`post-checkout` may write
      // files the verification would then take for a partial folder). A command
      // line `-c` outranks every config file, `core.hooksPath` included.
      const result = await run(
        "git",
        [
          "-c",
          `core.hooksPath=${devNull}`,
          "-C",
          input.repositoryRoot,
          "worktree",
          "add",
          "--",
          input.targetPath,
          input.branch,
        ],
        signal,
        GIT_MUTATION_TIME_LIMIT_MS,
      );
      return { status: result.exitCode === 0 ? "created" : "rejected" };
    },
    isDelivered: async (input, signal) => {
      const result = await run(
        "git",
        [
          "-C",
          input.targetPath,
          "for-each-ref",
          "--contains",
          "HEAD",
          "--format=%(refname)",
          "refs/remotes",
          "refs/heads",
        ],
        signal,
      );
      if (result.exitCode !== 0) return { status: "failed" };
      if (input.startPoint !== undefined) {
        // A worktree nobody committed to sits on the commit it started from;
        // every other ref contains that commit, which is not delivery.
        const ahead = await run(
          "git",
          [
            "-C",
            input.targetPath,
            "rev-list",
            "--count",
            "--end-of-options",
            `${input.startPoint}..HEAD`,
          ],
          signal,
        );
        if (ahead.exitCode !== 0) return { status: "failed" };
        if (Number(ahead.stdout.trim()) === 0) return { status: "observed", delivered: false };
      }
      const own = `refs/heads/${input.branch}`;
      return {
        status: "observed",
        delivered: result.stdout
          .split("\n")
          .map((line) => line.trim())
          .some((name) => name.length > 0 && name !== own),
      };
    },
    isUnchanged: async (input, signal) => {
      const ahead = await run(
        "git",
        [
          "-C",
          input.targetPath,
          "rev-list",
          "--count",
          "--end-of-options",
          `${input.startPoint}..HEAD`,
        ],
        signal,
      );
      if (ahead.exitCode !== 0) return { status: "failed" };
      const count = Number(ahead.stdout.trim());
      if (!Number.isInteger(count) || count < 0) return { status: "failed" };
      return { status: "observed", unchanged: count === 0 };
    },
    isCommitIncludedIn: async (input, signal) => {
      if (input.commit.toLowerCase() === input.descendant.toLowerCase()) {
        return { status: "observed", included: true };
      }
      const result = await run(
        "git",
        [
          "-C",
          input.targetPath,
          "merge-base",
          "--is-ancestor",
          "--end-of-options",
          input.commit,
          input.descendant,
        ],
        signal,
      );
      if (result.exitCode === 0) return { status: "observed", included: true };
      // Exit 1 means not an ancestor; exit 128 when descendant is unknown locally
      // also proves we cannot verify inclusion, so fail closed as false.
      if (result.exitCode === 1 || result.exitCode === 128) {
        return { status: "observed", included: false };
      }
      return { status: "failed" };
    },
    fetchRemote: async (repositoryRoot, remoteName, branchName, signal) => {
      const result = await run(
        "git",
        ["-C", repositoryRoot, "fetch", "--quiet", remoteName],
        signal,
        GIT_MUTATION_TIME_LIMIT_MS,
      );
      if (result.exitCode !== 0) {
        return result.exitCode === 128 ? { status: "interrupted" } : { status: "failed" };
      }
      const shortBranch = branchName.replace(/^refs\/heads\//, "");
      // Prefer the base branch's tracked upstream ref when it points at the
      // selected remote (even if the remote branch's name differs from local).
      let remoteRef = `refs/remotes/${remoteName}/${shortBranch}`;
      const upstream = await run(
        "git",
        ["-C", repositoryRoot, "rev-parse", "--symbolic-full-name", `${shortBranch}@{upstream}`],
        signal,
      );
      if (upstream.exitCode === 0) {
        const tracked = upstream.stdout.trim();
        if (tracked.startsWith(`refs/remotes/${remoteName}/`)) {
          remoteRef = tracked;
        }
      }
      // Resolve the selected remote-tracking branch to the exact fetched commit.
      const headResult = await run(
        "git",
        ["-C", repositoryRoot, "rev-parse", "--verify", remoteRef],
        signal,
      );
      if (headResult.exitCode !== 0) {
        return { status: "failed" };
      }
      const remoteHead = headResult.stdout.trim();
      if (!/^[a-f0-9]{40}$/.test(remoteHead)) {
        return { status: "failed" };
      }
      return { status: "fetched", remoteHead };
    },
    removeWorktree: async (input, signal) => {
      // Git checks status again in the linked checkout. Carry the same
      // switches into that child, including on forced recovery paths.
      const result = await run(
        "git",
        [
          "-C",
          input.repositoryRoot,
          "-c",
          "core.fsmonitor=false",
          "-c",
          "core.hooksPath=" + devNull,
          "worktree",
          "remove",
          ...(input.force === true ? ["--force"] : []),
          ...(input.overrideLock === true ? ["--force"] : []),
          "--",
          input.targetPath,
        ],
        signal,
        GIT_MUTATION_TIME_LIMIT_MS,
      );
      return { status: result.exitCode === 0 ? "removed" : "rejected" };
    },
    deleteBranch: async (input, signal) => {
      const validation = await run("git", ["check-ref-format", "--branch", input.branch], signal);
      if (validation.exitCode !== 0) return { status: "rejected" };
      const result = await run(
        "git",
        ["-C", input.repositoryRoot, "branch", "-D", "--", input.branch],
        signal,
      );
      return { status: result.exitCode === 0 ? "deleted" : "rejected" };
    },
    listInitializedSubmodules: (targetPath, signal) =>
      findInitializedSubmodules(targetPath, signal),
    initializeSubmodules: (targetPath, signal) => initializeWorktreeSubmodules(targetPath, signal),
    removeCheckpointRefs: async (input, signal) => {
      const namespace = checkpointRefNamespace(input.checkoutId);
      if (namespace === undefined) return;
      const listed = await run(
        "git",
        ["-C", input.repositoryRoot, "for-each-ref", "--format=%(refname)", namespace],
        signal,
      );
      if (listed.exitCode !== 0) return;
      for (const name of listed.stdout.split("\n").map((line) => line.trim())) {
        if (!name.startsWith(`${namespace}/`)) continue;
        await run("git", ["-C", input.repositoryRoot, "update-ref", "-d", name], signal);
      }
    },
  };

  return { repository, filesystem, git };
}

function validRefIntent(value: string): boolean {
  return (
    /^(?:refs\/(?:heads|tags)\/[A-Za-z0-9._/-]+|[a-f0-9]{40}|[a-f0-9]{64})$/.test(value) &&
    !value.includes("..") &&
    !value.includes("//") &&
    !value.endsWith("/")
  );
}

export interface WorktreeRefEntry {
  readonly name: string;
  readonly kind: "local" | "remote";
  readonly remoteName?: string;
  readonly isCurrent?: boolean;
  readonly hasWorktree?: boolean;
}

/**
 * Lists local branches and remote-tracking refs for the composer's branch
 * selector, most recently committed first. Fails closed with an empty list.
 */
export async function listWorktreeRefs(
  repositoryRoot: string,
  signal: AbortSignal,
): Promise<ReadonlyArray<WorktreeRefEntry>> {
  const refs = await run(
    "git",
    [
      "-C",
      repositoryRoot,
      "for-each-ref",
      "--format=%(HEAD)%09%(refname:short)%09%(refname)",
      "--sort=-committerdate",
      "refs/heads",
      "refs/remotes",
    ],
    signal,
  );
  if (refs.exitCode !== 0) return [];
  const worktreeBranches = new Set<string>();
  const worktrees = await run(
    "git",
    ["-C", repositoryRoot, "worktree", "list", "--porcelain"],
    signal,
  );
  if (worktrees.exitCode === 0) {
    for (const line of worktrees.stdout.split("\n")) {
      if (line.startsWith("branch refs/heads/")) {
        worktreeBranches.add(line.slice("branch refs/heads/".length).trim());
      }
    }
  }
  const entries: WorktreeRefEntry[] = [];
  for (const line of refs.stdout.split("\n")) {
    if (line.trim() === "") continue;
    const [head, short, full] = line.split("\t");
    if (short === undefined || full === undefined || short === "") continue;
    if (full.startsWith("refs/heads/")) {
      entries.push({
        name: short,
        kind: "local",
        ...(head === "*" ? { isCurrent: true } : {}),
        ...(worktreeBranches.has(short) ? { hasWorktree: true } : {}),
      });
      // Git shortens "refs/remotes/origin/HEAD" to "origin", which is no branch.
    } else if (full.startsWith("refs/remotes/") && !full.endsWith("/HEAD")) {
      const remoteName = short.split("/")[0];
      entries.push({
        name: short,
        kind: "remote",
        ...(remoteName === undefined ? {} : { remoteName }),
      });
    }
    if (entries.length >= 200) break;
  }
  return entries;
}

/** The most names one read returns; matches the contract's bound. */
export const MAX_BRANCH_NAMES = 20_000;

/**
 * Every name a new branch must not collide with: local branches, remote
 * branches without the remote's name, and tags. Names only, so a repository
 * with thousands of refs is read in one cheap call, apart from the 200-entry
 * display list. More than the bound is `truncated`, which callers treat as
 * "cannot prove a name is free".
 */
export async function listBranchNames(
  repositoryRoot: string,
  signal: AbortSignal,
  limit: number = MAX_BRANCH_NAMES,
): Promise<
  | Readonly<{ status: "observed"; names: ReadonlyArray<string>; truncated: boolean }>
  | Readonly<{ status: "failed" }>
> {
  const listed = await run(
    "git",
    [
      "-C",
      repositoryRoot,
      "for-each-ref",
      `--count=${limit + 1}`,
      "--format=%(refname)",
      "refs/heads",
      "refs/remotes",
      "refs/tags",
    ],
    signal,
  );
  if (listed.exitCode !== 0) return { status: "failed" };
  const names = new Set<string>();
  let seen = 0;
  for (const line of listed.stdout.split("\n")) {
    const ref = line.trim();
    if (ref === "") continue;
    seen += 1;
    if (seen > limit) return { status: "observed", names: [...names], truncated: true };
    let name: string | undefined;
    if (ref.startsWith("refs/heads/")) name = ref.slice("refs/heads/".length);
    else if (ref.startsWith("refs/tags/")) name = ref.slice("refs/tags/".length);
    else if (ref.startsWith("refs/remotes/")) {
      // `refs/remotes/<remote>/<branch>`: the remote's name is not part of the branch.
      const rest = ref.slice("refs/remotes/".length);
      const slash = rest.indexOf("/");
      const branch = slash === -1 ? undefined : rest.slice(slash + 1);
      if (branch !== undefined && branch !== "HEAD") name = branch;
    }
    if (name !== undefined && name.length > 0 && name.length <= 255) names.add(name);
  }
  return { status: "observed", names: [...names], truncated: false };
}

function isMissingError(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A read-only check of a personal Code move. Do not run repository programs,
 * refresh the index, fetch missing objects, enter submodules or return absolute paths.
 * The destination ignores Projects whose origin doesn't match before inspecting
 * their content, and reads its own local copy to estimate worktree space.
 */
export async function cleanMoveCheckout(
  root: string,
  expected?: MoveCheckout,
  selection?: NewFileSelection,
  findBase = false,
) {
  const blocked = (reason: MovePreflightIssue, path?: string) => ({
    reason,
    ...(path ? { path } : {}),
  });
  const signal = AbortSignal.timeout(15_000);
  const env = moveEnvironment();
  const runGit = async (args: readonly string[]) => {
    const result = await runBoundedGit({
      executable: "git",
      args: ["--no-pager", "-c", "core.hooksPath=" + devNull, ...args],
      ...(args[2] === "cat-file" && args[3] === "blob"
        ? { maxBuffer: PERSONAL_MOVE_CONTENT_BYTES }
        : {}),
      env,
      signal,
      timeoutMs: 10_000,
    });
    if (result.timedOut) throw new Error("Move inspection timed out.");
    return result;
  };
  const read = (...args: string[]) => runGit(["-C", root, ...args]);
  try {
    const remote = await read(
      "config",
      "--local",
      "--no-includes",
      "--get-all",
      "remote.origin.url",
    );
    const origin = remote.stdout.trim();
    if (
      remote.exitCode !== 0 ||
      !/^(?:https:\/\/|ssh:\/\/(?:git@)?|git@)[\w.-]+[/:][\w./-]+$/.test(origin)
    )
      return blocked("origin");
    const repository = createHash("sha256").update(origin).digest("hex");
    if (expected && expected.repository !== repository) return blocked("origin");
    const observed = await observeRepositoryIdentity(
      root,
      { isMissingError, realpath, statIdentity, runGit },
      signal,
    );
    if (observed.status === "ineligible" && observed.reason === "submodule")
      return blocked("submodule");
    if (observed.status !== "available" || observed.checkout.canonicalPath !== root)
      return blocked("checkout");
    const { head, branch, locked, prunable } = observed.checkout;
    if (!branch) return blocked("detached");
    if (locked || prunable || /^0+$/.test(head) || (expected && hasAmbiguousInventory(observed)))
      return blocked("checkout");
    const directory = await read("rev-parse", "--absolute-git-dir");
    if (directory.exitCode !== 0) return blocked("checkout");
    const gitDir = directory.stdout.trim();
    if (!isAbsolute(gitDir)) return blocked("checkout");
    const entries = await readdir(gitDir);
    if (
      entries.some((name) =>
        [
          "index.lock",
          "HEAD.lock",
          "MERGE_HEAD",
          "CHERRY_PICK_HEAD",
          "REVERT_HEAD",
          "REBASE_HEAD",
          "BISECT_START",
          "sequencer",
          "rebase-merge",
          "rebase-apply",
        ].includes(name),
      )
    )
      return blocked("checkout");
    const config = await read("config", "--list", "--show-scope", "-z");
    if (config.exitCode !== 0) return blocked("checkout");
    const filters = repositoryFilterCommands(config.stdout);
    if (filters.includes("lfs")) return blocked("lfs");
    if (filters.length) return blocked("filter");
    if (
      config.stdout
        .split("\0")
        .some(
          (field) =>
            /^(?:extensions\.partialclone|remote\..+\.partialclonefilter)\n/i.test(field) ||
            /^(?:remote\..+\.promisor|core\.sparsecheckout)(?:\n(?:true|yes|on|1))?$/i.test(field),
        )
    )
      return blocked("checkout");
    const index = await read("ls-files", "-v", "--stage", "-z");
    if (index.exitCode !== 0) return blocked("checkout");
    for (const row of index.stdout.split("\0")) {
      if (!row) continue;
      if (row.slice(2, 8) === "160000") return blocked("submodule");
      if (!row.startsWith("H ")) return blocked("checkout");
    }
    const tree = await read("ls-tree", "-rlz", head);
    if (tree.exitCode !== 0) return blocked("checkout");
    let bytes = 0;
    let attributes = false;
    const pointers: string[] = [];
    for (const entry of tree.stdout.split("\0")) {
      if (!entry) continue;
      const header = entry.slice(0, entry.indexOf("\t")).split(/ +/);
      if (header[0] === "160000" || entry.endsWith("\t.gitmodules")) return blocked("submodule");
      if (header[1] !== "blob" || !Number.isSafeInteger(Number(header[3])))
        return blocked("checkout");
      const size = Number(header[3]);
      bytes += Math.max(4096, Math.ceil(size / 4096) * 4096);
      if (size >= 120 && size <= 1024) pointers.push(entry.slice(entry.indexOf("\t") + 1));
      if (entry.endsWith("\t.lfsconfig")) return blocked("lfs");
      if (/[\t/]\.gitattributes$/.test(entry)) attributes = true;
    }
    if (bytes && !entries.includes("index")) return blocked("checkout");
    if (attributes) {
      const lfs = await read(
        "grep",
        "-I",
        "--no-textconv",
        "-q",
        "-E",
        "filter[[:space:]]*=[[:space:]]*lfs",
        head,
        "--",
        ".gitattributes",
        ":(glob)**/.gitattributes",
      );
      if (lfs.exitCode === 0) return blocked("lfs");
      if (lfs.exitCode !== 1 || lfs.stderr) return blocked("checkout");
    }
    // Tracking rules can be removed while pointers remain. Read only Git
    // objects small enough to be pointers, as literal pathspecs in bounded
    // batches. No checkout filter runs and no file contents leave Git.
    while (pointers.length) {
      const paths: string[] = [];
      let size = 0;
      while (pointers.length && size < 12_000) {
        const path = pointers.pop();
        if (!path || path.includes("\uFFFD")) return blocked("checkout");
        paths.push(path);
        size += Buffer.byteLength(path) + 1;
      }
      const pointer = await read(
        "--literal-pathspecs",
        "grep",
        "-I",
        "--no-textconv",
        "-q",
        "-E",
        "^version https://git-lfs[.]github[.]com/spec/v1$",
        head,
        "--",
        ...paths,
      );
      if (pointer.exitCode === 0) return blocked("lfs");
      if (pointer.exitCode !== 1 || pointer.stderr) return blocked("checkout");
    }
    const state = await read(
      "status",
      "--porcelain=v2",
      "--branch",
      "--no-renames",
      "--ahead-behind",
      "-z",
      "--untracked-files=normal",
      "--ignore-submodules=all",
    );
    // Git can exit successfully after warning that it could not list a directory.
    if (state.exitCode !== 0 || state.stderr) return blocked("checkout");
    const lines = state.stdout.split("\0").filter(Boolean);
    let newFiles;
    if (expected) {
      // The move creates a separate worktree. Only changed Git rules can
      // affect the interpretation of the files restored into it.
      if (lines.some((line) => line.startsWith("u "))) return blocked("checkout");
      let rows = lines;
      if (lines.some((line) => line.startsWith("? ") && line.endsWith("/"))) {
        // Normal status collapses new directories. Expand only rule files,
        // without enumerating the destination's other private files.
        const rules = await read(
          "status",
          "--porcelain=v2",
          "-z",
          "--no-renames",
          "--untracked-files=all",
          "--ignore-submodules=all",
          "--",
          ":(glob,icase)**/.gitignore",
          ":(glob,icase)**/.gitattributes",
        );
        if (rules.exitCode !== 0 || rules.stderr) return blocked("checkout");
        rows = rules.stdout.split("\0").filter(Boolean);
      }
      for (const row of rows) {
        if (row.startsWith("# ")) continue;
        // With --no-renames a tracked record has seven fields before its path.
        const path = row.startsWith("? ") ? row.slice(2) : /^1 (?:\S+ ){7}(.+)$/s.exec(row)?.[1];
        if (!path) return blocked("checkout");
        if (/(?:^|\/)\.(?:gitignore|gitattributes)$/i.test(path)) return blocked("dirty", path);
      }
    } else if (lines.some((line) => line.startsWith("? "))) {
      // Without --directory Git lists untracked files individually, but an
      // embedded repository as one directory ending in a slash.
      const extra = await read("ls-files", "--others", "--exclude-standard", "-z");
      if (extra.exitCode !== 0 || extra.stderr || !extra.stdout) return blocked("checkout");
      if (extra.stdout.includes("/\0")) return blocked("nested");
      if (!selection) return blocked("dirty");
      newFiles = await selectNewFiles(
        root,
        extra.stdout.split("\0").filter(Boolean).sort(),
        selection,
      );
      if (!newFiles) return blocked("dirty");
    } else if (
      selection &&
      !("restored" in selection) &&
      (!("paths" in selection) || selection.paths.length)
    ) {
      return blocked("dirty");
    }
    const changes = expected
      ? []
      : lines.filter((line) => !line.startsWith("# ") && !line.startsWith("? "));
    const selected = newFiles?.review.selectedUntracked ?? [];
    const edited = changes.length || selected.length;
    const files = edited ? await readMoveChanges(root, changes, read, selected) : undefined;
    if (files === "size") return blocked("size");
    if (edited && !files) return blocked("dirty");
    if (selected.length && files && !(await moveFileModes(root, head, files)))
      return blocked("dirty");
    const name = branch.replace(/^refs\/heads\//, "");
    if (!lines.includes("# branch.oid " + head) || !lines.includes("# branch.head " + name))
      return blocked("checkout");
    if (expected && !findBase && (expected.commits?.base ?? expected.head) !== head)
      return blocked("revision");
    const tracking = lines
      .find((line) => line.startsWith("# branch.ab "))
      ?.match(/^# branch\.ab \+(\d+) -(\d+)$/);
    return {
      checkout: { repository, head, branch: name },
      ...(newFiles ? { newFiles } : {}),
      ...(files ? { files } : {}),
      bytes,
      ahead: Number(tracking?.[1]) > 0,
      behind: Number(tracking?.[2]) > 0,
    };
  } catch {
    return blocked("checkout");
  }
}
