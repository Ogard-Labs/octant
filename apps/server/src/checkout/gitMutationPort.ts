import {
  registerSandboxCleanup,
  trackSandboxChild,
  sandboxToolPolicy,
} from "../process/sandboxRuntimePolicy";
import { execFile as nodeExecFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { access, lstat, opendir } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import {
  MAX_CODE_GIT_HUNK_PATCH_BYTES,
  type CodeCheckpoint,
  type ProviderExecutionPolicy,
} from "@octant/contracts";

/**
 * The largest porcelain manifest a switch stashes on. `--untracked-files=all`
 * expands every file, so an untracked forest can outgrow the one-megabyte run
 * bound; the run cap already refuses those reads, and this bound refuses the
 * stash plainly rather than claiming a complete snapshot it cannot vouch for.
 */
const MAX_SWITCH_MANIFEST_BYTES = 512 * 1024;
import {
  createGitCommandEnvironment,
  createHostGitEnvironment,
  runHostGit,
} from "../gitEnvironmentPort";
import {
  createGitSeatbeltConfinement,
  gitLinkedWorktreeMetadataPaths,
  gitLinkedWorktreeMetadataRules,
  prepareGitSeatbeltLaunch,
  type GitSeatbeltPortOptions,
} from "../process/gitSeatbeltLaunch";
import { ProcessConfinementError, type ProcessConfinementPort } from "../process/seatbeltProfile";
import type { GitStatusEntry } from "./gitObservationPort";

interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * The person the host records as its user, offered to confined commits whose
 * checkout has no identity of its own. Both fields must be present for the
 * fallback to be usable; a profile with only a name is not an identity.
 */
export interface CommitIdentity {
  readonly name?: string;
  readonly email?: string;
}

/**
 * Which Git reaches the network for a fetch or a pull: the host's Git with
 * the person's own configuration and credentials, prompts off, or the
 * confined Git every other mutation uses. Confined Git is used only under
 * Strict (maintainer decision, 2026-12-07).
 */
export type RemoteGit = "host" | "confined";

export type RemoteFetchResult =
  | { readonly status: "fetched" }
  | {
      readonly status: "failed";
      readonly reason: "auth-failed" | "no-remote-branch" | "timeout" | "failed";
    };

/** Reads the host's recorded commit identity when a commit needs a fallback. */
export type CommitIdentityResolver = () => CommitIdentity | undefined;

export interface GitMutationDependencies {
  readonly execFile: (
    file: string,
    args: readonly string[],
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
    stdin?: string,
  ) => Promise<CommandResult>;
  readonly pathExists: (path: string) => Promise<boolean>;
  /**
   * The host's own Git for a fetch or a pull outside Strict, in a session of
   * its own. Absent, `execFile` runs it (tests that script Git's answers).
   */
  readonly execHostGit?: (
    args: readonly string[],
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
}

/**
 * A checkout's content at one moment, written as ordinary Git tree objects.
 *
 * `worktree` holds every tracked and untracked-but-not-ignored file; `index`
 * holds what was staged. Recording both is what lets a restore put back the
 * same staged/unstaged split rather than a flattened approximation.
 */
export interface GitTreeSnapshot {
  readonly worktree: string;
  readonly index: string;
  readonly head?: string | undefined;
}

export type GitMutationResult =
  | {
      readonly status: "applied";
      readonly oid?: string;
      /** The branch Git reports the checkout holding, read after it ran. */
      readonly branch?: string;
      /** The push made the branch on the remote, which had none of that name. */
      readonly createdBranch?: true;
    }
  | {
      readonly status: "rejected";
      readonly reason:
        | "index-locked"
        | "invalid-paths"
        | "invalid-message"
        | "invalid-commit"
        | "empty-staged-summary"
        | "invalid-remote"
        | "invalid-refspec"
        | "unconfirmed-target"
        | "ignored-path-collision"
        | "identity-missing"
        | "stale-state"
        | "invalid-hunks"
        | "hunk-offset"
        | "read-only"
        | "invalid-branch"
        | "branch-in-use"
        | "branch-exists"
        | "dirty-checkout"
        | "status-oversized"
        | "unsupported-git"
        | "no-remote-branch"
        | "not-fast-forward";
    }
  | {
      readonly status: "failed";
      readonly detail?: string;
      /** A push whose outcome Git never reported; see `failedPush`. */
      readonly unconfirmed?: true;
    };

const liveDependencies: GitMutationDependencies = {
  execFile: async (file, args, environment, signal, stdin) => {
    // Bun's node:child_process pipe currently drops input. Its native input buffer
    // preserves the same argv/environment/confinement and avoids a temporary patch file.
    if (stdin !== undefined && typeof globalThis.Bun !== "undefined") {
      try {
        const child = Bun.spawn([file, ...args], {
          env: environment,
          signal,
          stdin: Buffer.from(stdin, "utf8"),
          stdout: "pipe",
          stderr: "pipe",
        });
        const removeSandboxOwner = registerSandboxCleanup(sandboxToolPolicy(), async () => {
          child.kill("SIGKILL");
          await child.exited;
        });
        void child.exited.then(removeSandboxOwner, removeSandboxOwner);
        const read = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
          const reader = stream.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > 1024 * 1024) {
              child.kill();
              await child.exited;
              throw new Error("Git output exceeded its limit.");
            }
            chunks.push(next.value);
          }
          return Buffer.concat(chunks).toString("utf8");
        };
        const [stdout, stderr, exitCode] = await Promise.all([
          read(child.stdout),
          read(child.stderr),
          child.exited,
        ]);
        return { stdout, stderr, exitCode };
      } catch {
        return { exitCode: 1, stdout: "", stderr: "Git could not complete the patch operation." };
      }
    }
    return new Promise((resolve) => {
      const child = nodeExecFile(
        file,
        [...args],
        {
          encoding: "utf8",
          env: environment,
          shell: false,
          signal,
          maxBuffer: 1024 * 1024,
        },
        (error, stdout, stderr) => {
          resolve({
            exitCode: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
            stdout,
            stderr,
          });
        },
      );
      trackSandboxChild(sandboxToolPolicy(), child);
      if (stdin !== undefined) {
        child.stdin?.on("error", () => {});
        child.stdin?.end(stdin);
      }
    });
  },
  execHostGit: runHostGit,
  pathExists: async (path) => {
    try {
      await access(path);
      return true;
    } catch (error) {
      return isRecord(error) && error.code === "ENOENT" ? false : Promise.reject(error);
    }
  },
};

type GitMutationPolicy = {
  readonly executionPolicy?: ProviderExecutionPolicy;
};

/** Entries one move may look through below its untracked folders before it gives up. */
const MAX_UNTRACKED_ENTRIES_WALKED = 100_000;

/**
 * The repositories of their own at or below an untracked folder, which Git
 * status lists as that folder alone. Folders Git ignores are skipped, as a
 * capture skips them; `ignored` answers which of a level's folders those are.
 * The budget is shared by every folder of one move, and a walk past it
 * answers undefined, so the move is refused rather than claiming a full copy.
 */
async function nestedRepositoriesBelow(
  checkoutRoot: string,
  folder: string,
  ignored: (paths: ReadonlyArray<string>) => Promise<ReadonlySet<string> | undefined>,
  budget: { walked: number },
): Promise<ReadonlyArray<string> | undefined> {
  const found: string[] = [];
  let level = [folder];
  while (level.length > 0) {
    const next: string[] = [];
    for (const relative of level) {
      const fullPath = join(checkoutRoot, relative);
      try {
        await lstat(join(fullPath, ".git"));
        found.push(relative);
        continue;
      } catch {
        // Not a repository root of its own; stream its entries below.
      }
      let dir;
      try {
        dir = await opendir(fullPath);
      } catch {
        continue;
      }
      try {
        // Stream one entry at a time so one huge directory stops at the budget
        // instead of reading its entire listing into memory first.
        let entry = await dir.read();
        while (entry !== null) {
          budget.walked += 1;
          if (budget.walked > MAX_UNTRACKED_ENTRIES_WALKED) return undefined;
          if (entry.isDirectory() && !entry.isSymbolicLink()) {
            next.push(`${relative}/${entry.name}`);
          }
          entry = await dir.read();
        }
      } catch {
        continue;
      } finally {
        await dir.close().catch(() => undefined);
      }
    }
    if (next.length === 0) break;
    const skipped = await ignored(next);
    if (skipped === undefined) return undefined;
    level = next.filter((path) => !skipped.has(path));
  }
  return found;
}

/**
 * Settings for Git that runs with nobody watching (the background fetch and
 * the automatic pull): no hook, file monitor or askpass program the
 * repository or the person's configuration names runs from it. An empty
 * `core.askPass` makes Git skip a configured one, and with prompts off it
 * then fails instead of asking.
 */
const UNATTENDED_GIT_CONFIG: ReadonlyArray<string> = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.askPass=",
];

export class GitMutationPort {
  readonly #dependencies: GitMutationDependencies;
  readonly #commandTimeoutMs: number;
  readonly #confinement: ReturnType<typeof createGitSeatbeltConfinement>;
  readonly #commitIdentity: CommitIdentityResolver | undefined;
  readonly #onServer: boolean;

  constructor(
    dependencies: GitMutationDependencies = liveDependencies,
    options: {
      readonly commandTimeoutMs?: number;
      readonly commitIdentity?: CommitIdentityResolver;
      /**
       * The checkout is a server Project's folder and `dependencies` reach the
       * server: Git runs there as it is, with no launch prepared or path read
       * on this host. Octant confines nothing there, so Plan, whose read-only
       * rule is a confinement here, runs nothing. Canonical:
       * docs/design/server-projects.md § Panels.
       */
      readonly onServer?: boolean;
    } & GitSeatbeltPortOptions = {},
  ) {
    this.#dependencies = dependencies;
    this.#onServer = options.onServer === true;
    this.#commandTimeoutMs = options.commandTimeoutMs ?? 15_000;
    this.#commitIdentity = options.commitIdentity;
    // A shared port serves every thread. Plan confinement is applied per
    // mutation from that thread's executionPolicy, not at construction.
    this.#confinement = createGitSeatbeltConfinement(options);
  }

  localCheckoutRoot(checkoutRoot: string): string | undefined {
    return this.#onServer ? undefined : canonicalPath(checkoutRoot);
  }

  async stage(
    input: { readonly checkoutRoot: string; readonly paths: readonly string[] } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validPaths(input.paths)) return { status: "rejected", reason: "invalid-paths" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    return this.#apply(
      input.checkoutRoot,
      ["add", "--", ...input.paths],
      signal,
      input.executionPolicy,
    );
  }

  /**
   * Take the listed paths back out of the index without touching the files.
   * The change stays in the working tree exactly as it was, so nothing the
   * user wrote can be lost here.
   */
  async unstage(
    input: { readonly checkoutRoot: string; readonly paths: readonly string[] } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validPaths(input.paths)) return { status: "rejected", reason: "invalid-paths" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    const head = await this.#run(
      ["-C", input.checkoutRoot, "rev-parse", "--verify", "--quiet", "HEAD"],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (head.exitCode === 0) {
      return this.#apply(
        input.checkoutRoot,
        ["restore", "--staged", "--", ...input.paths],
        signal,
        input.executionPolicy,
      );
    }
    // A nonzero probe is not proof of an unborn branch: an aborted run, the
    // command timeout, and an unusable checkout root all report the same way.
    // That matters because the fallback below is only correct when there is no
    // HEAD — against a repository that does have commits, dropping a staged
    // modification from the index leaves the file deleted and untracked rather
    // than merely unstaged. So the unborn case is established positively, by
    // HEAD being a symbolic ref to a branch that has no commit yet, and an
    // indeterminate probe fails instead of guessing.
    const symbolic = await this.#run(
      ["-C", input.checkoutRoot, "symbolic-ref", "--quiet", "HEAD"],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (symbolic.exitCode !== 0) return failedMutation(symbolic.stderr);
    // `--cached` never touches the file on disk, and `--force` only waives
    // Git's warning about discarding staged content, which is what unstaging
    // asks for when the content was never committed.
    return this.#apply(
      input.checkoutRoot,
      ["rm", "--cached", "--force", "--", ...input.paths],
      signal,
      input.executionPolicy,
    );
  }

  /**
   * Restore the index and working tree of the given paths from HEAD, throwing
   * away uncommitted work. Tracked paths only: `git restore` cannot remove an
   * untracked file, and deleting one is not something this port will do
   * implicitly, so the caller rejects those before reaching here.
   */
  async discard(
    input: { readonly checkoutRoot: string; readonly paths: readonly string[] } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validPaths(input.paths)) return { status: "rejected", reason: "invalid-paths" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    // `--literal-pathspecs` prevents glob characters (such as `[1]` or `*`) in
    // a validated filename from matching and discarding sibling files.
    return this.#apply(
      input.checkoutRoot,
      [
        "--literal-pathspecs",
        "restore",
        "--staged",
        "--worktree",
        "--source=HEAD",
        "--",
        ...input.paths,
      ],
      signal,
      input.executionPolicy,
    );
  }

  /** Exact host-derived patch only; no renderer bytes, three-way merge or relocation retry. */
  async applyHunks(
    input: {
      readonly checkoutRoot: string;
      readonly action: "stage" | "unstage" | "reverse";
      readonly patch: string;
      readonly beforeApply: () => Promise<boolean>;
      readonly current: () => boolean;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (input.executionPolicy === "plan") return { status: "rejected", reason: "read-only" };
    if (
      Buffer.byteLength(input.patch) > MAX_CODE_GIT_HUNK_PATCH_BYTES ||
      input.patch.includes("\0") ||
      !input.patch.startsWith("diff --git ")
    )
      return { status: "rejected", reason: "invalid-hunks" };
    const current = () => {
      try {
        return signal?.aborted !== true && input.current();
      } catch {
        return false;
      }
    };
    if (!current()) return { status: "rejected", reason: "stale-state" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    if (!current()) return { status: "rejected", reason: "stale-state" };
    const args = [
      "-C",
      input.checkoutRoot,
      "-c",
      "apply.ignoreWhitespace=false",
      "apply",
      "--verbose",
      "--whitespace=nowarn",
      ...(input.action === "reverse" ? [] : ["--cached"]),
      ...(input.action === "stage" ? [] : ["--reverse"]),
    ];
    const checked = await this.#run(
      [...args, "--check"],
      signal,
      undefined,
      input.executionPolicy,
      input.patch,
    );
    if (checked.exitCode !== 0) return { status: "rejected", reason: "stale-state" };
    // Git may otherwise move a matching fragment to another location even without --3way.
    if (
      /^\s*Hunk #\d+ succeeded at .*\(offset [^)]+\)/m.test(checked.stderr + "\n" + checked.stdout)
    )
      return { status: "rejected", reason: "hunk-offset" };
    let same = false;
    try {
      same = await input.beforeApply();
    } catch {
      /* A missing fresh proof refuses the write. */
    }
    if (!same || !current()) return { status: "rejected", reason: "stale-state" };
    // The existing managed-writer guard is held by the caller. External processes may still
    // race after this final proof; this is not a filesystem-wide atomic compare-and-swap.
    const applied = await this.#run(
      args,
      signal,
      undefined,
      input.executionPolicy,
      input.patch,
      current,
    );
    return applied.exitCode === 0 ? { status: "applied" } : failedMutation(applied.stderr);
  }

  async commit(
    input: {
      readonly checkoutRoot: string;
      readonly beforeWrite?: () => boolean;
      readonly message: string;
      readonly stagedSummary: readonly GitStatusEntry[];
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validMessage(input.message)) return { status: "rejected", reason: "invalid-message" };
    if (input.stagedSummary.length === 0)
      return { status: "rejected", reason: "empty-staged-summary" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    const identity = await this.#effectiveCommitIdentity(
      input.checkoutRoot,
      signal,
      input.executionPolicy,
    );
    if (identity === undefined) return { status: "rejected", reason: "identity-missing" };
    if (input.beforeWrite?.() === false) return { status: "rejected", reason: "stale-state" };
    // The host profile fills only the fields the checkout could not supply;
    // a checkout that names its own author keeps that author, because per-
    // field -c overlays cannot lose to config already resolved by git.
    const result = await this.#run(
      [
        "-C",
        input.checkoutRoot,
        ...identity.config.flatMap((entry) => ["-c", entry] as const),
        ...(!this.#onServer && this.#confinement.platform === "win32"
          ? ["-c", "maintenance.auto=false"]
          : []),
        "commit",
        "--message",
        input.message,
      ],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (result.exitCode !== 0) return failedMutation(result.stderr);
    const head = await this.#run(
      ["-C", input.checkoutRoot, "rev-parse", "--verify", "HEAD"],
      signal,
      undefined,
      input.executionPolicy,
    );
    const oid = head.stdout.trim();
    return head.exitCode === 0 && isObjectId(oid)
      ? { status: "applied", oid }
      : failedMutation(head.stderr);
  }

  async push(
    input: {
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly localRef: string;
      readonly remoteRef: string;
      readonly confirmation: {
        readonly remote: string;
        readonly refspec: string;
      };
      /** Replace the remote branch instead of adding to it; see the push command. */
      readonly force?:
        | { readonly mode: "with-lease"; readonly expectedRemoteOid: string }
        | { readonly mode: "plain" };
      /** Asked last, as the push starts; false leaves the remote as it was. */
      readonly beforeWrite?: () => boolean;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!/^[A-Za-z0-9._-]+$/.test(input.remote))
      return { status: "rejected", reason: "invalid-remote" };
    if (!validBranchRef(input.localRef) || !validBranchRef(input.remoteRef))
      return { status: "rejected", reason: "invalid-refspec" };
    const refspec = `${input.localRef}:${input.remoteRef}`;
    if (input.confirmation.remote !== input.remote || input.confirmation.refspec !== refspec)
      return { status: "rejected", reason: "unconfirmed-target" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    if (input.force?.mode === "with-lease" && !isObjectId(input.force.expectedRemoteOid)) {
      return { status: "rejected", reason: "invalid-refspec" };
    }
    // The lease names the exact remote head it replaces, so a branch someone
    // else moved since is refused by Git instead of overwritten.
    const forceArguments =
      input.force === undefined
        ? []
        : input.force.mode === "with-lease"
          ? [`--force-with-lease=${input.remoteRef}:${input.force.expectedRemoteOid}`]
          : ["--force"];
    if (input.beforeWrite?.() === false) return { status: "rejected", reason: "stale-state" };
    const result = await this.#run(
      [
        "-C",
        input.checkoutRoot,
        "push",
        "--porcelain",
        ...forceArguments,
        "--",
        input.remote,
        refspec,
      ],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (result.exitCode !== 0) return failedPush(result);
    // `git push --porcelain` marks a ref the remote did not have with a star,
    // and answers once for each address the remote pushes to.
    const pushed = result.stdout.split("\n").filter((line) => line.includes(`\t${refspec}\t`));
    return pushed.length > 0 && pushed.every((line) => line.startsWith("*"))
      ? { status: "applied", createdBranch: true }
      : { status: "applied" };
  }

  /**
   * Fetch one remote into its remote-tracking refs, or only `branch` when it
   * is named. It writes refs and objects and nothing else: no tags, no
   * submodules, and no `FETCH_HEAD`, so the person's own `git pull` reads
   * what it would have read. Nothing is pruned and no setting is written.
   */
  async fetchRemote(
    input: {
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly branch?: string;
      readonly git: RemoteGit;
      readonly timeoutMs: number;
      /**
       * The host's own fetch, which nobody asked for: no hook, file monitor,
       * askpass program or automatic maintenance the repository or the
       * person's configuration names runs from it. The
       * credential helpers, `core.sshCommand` and URL rewrites stay, because
       * the fetch cannot reach the remote without them.
       */
      readonly background?: true;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<RemoteFetchResult> {
    if (!/^[A-Za-z0-9._-]+$/.test(input.remote)) return { status: "failed", reason: "failed" };
    const refspec =
      input.branch === undefined
        ? []
        : validBranchRef(`refs/heads/${input.branch}`)
          ? [`+refs/heads/${input.branch}:refs/remotes/${input.remote}/${input.branch}`]
          : undefined;
    if (refspec === undefined) return { status: "failed", reason: "failed" };
    const result = await this.#runRemote(
      input,
      [
        "-C",
        input.checkoutRoot,
        ...(input.background === true ? UNATTENDED_GIT_CONFIG : []),
        "fetch",
        ...(input.background === true ? ["--no-auto-maintenance"] : []),
        "--quiet",
        "--no-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        "--",
        input.remote,
        ...refspec,
      ],
      signal,
    );
    if (result.exitCode === 0) return { status: "fetched" };
    if (result.timedOut) return { status: "failed", reason: "timeout" };
    if (
      /couldn't find remote ref|does not appear to be a git repository|No such remote/i.test(
        result.stderr,
      )
    )
      return { status: "failed", reason: "no-remote-branch" };
    if (
      /Authentication failed|Permission denied|could not read (?:Username|Password)|terminal prompts disabled|The requested URL returned error: 40[13]/i.test(
        result.stderr,
      )
    )
      return { status: "failed", reason: "auth-failed" };
    return { status: "failed", reason: "failed" };
  }

  /**
   * Bring the checkout's branch up to the remote's branch of the same name,
   * fast-forward only: the branch is fetched first (unless the caller just
   * fetched it), and a branch that has diverged is refused and left as it
   * was. It never merges or rebases. The fetch takes network time, and the
   * person, a terminal or an agent's shell can switch branches meanwhile, so
   * after it the checkout must still be on `branch` at `expectedHeadOid` and
   * `stillCurrent` must agree, or nothing moves: otherwise another branch
   * would be fast-forwarded to this one's remote.
   */
  async fastForward(
    input: {
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly branch: string;
      readonly expectedHeadOid: string;
      readonly git: RemoteGit;
      readonly timeoutMs: number;
      readonly fetched?: true;
      readonly stillCurrent?: () => Promise<boolean>;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!/^[A-Za-z0-9._-]+$/.test(input.remote))
      return { status: "rejected", reason: "invalid-remote" };
    if (!validBranchRef(`refs/heads/${input.branch}`))
      return { status: "rejected", reason: "invalid-branch" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    const fetched =
      input.fetched === true
        ? ({ status: "fetched" } as const)
        : await this.fetchRemote(
            {
              checkoutRoot: input.checkoutRoot,
              remote: input.remote,
              branch: input.branch,
              git: input.git,
              timeoutMs: input.timeoutMs,
              ...(input.executionPolicy === undefined
                ? {}
                : { executionPolicy: input.executionPolicy }),
            },
            signal,
          );
    if (fetched.status === "failed") {
      return fetched.reason === "no-remote-branch"
        ? { status: "rejected", reason: "no-remote-branch" }
        : {
            status: "failed",
            detail:
              fetched.reason === "auth-failed"
                ? "The remote refused the credentials Git has for it."
                : fetched.reason === "timeout"
                  ? `Git did not finish fetching the branch in ${Math.round(input.timeoutMs / 60_000)} minutes, so it was stopped and nothing moved. Pull can be run again.`
                  : "The branch could not be fetched.",
          };
    }
    if (input.stillCurrent !== undefined && !(await input.stillCurrent()))
      return { status: "rejected", reason: "stale-state" };
    const [symbolic, current] = await Promise.all([
      this.#runRemote(input, ["-C", input.checkoutRoot, "symbolic-ref", "-q", "HEAD"], signal),
      this.#runRemote(input, ["-C", input.checkoutRoot, "rev-parse", "--verify", "HEAD"], signal),
    ]);
    if (
      symbolic.exitCode !== 0 ||
      symbolic.stdout.trim() !== `refs/heads/${input.branch}` ||
      current.exitCode !== 0 ||
      current.stdout.trim() !== input.expectedHeadOid
    )
      return { status: "rejected", reason: "stale-state" };
    const tracking = `refs/remotes/${input.remote}/${input.branch}`;
    const ancestor = await this.#runRemote(
      input,
      ["-C", input.checkoutRoot, "merge-base", "--is-ancestor", "HEAD", tracking],
      signal,
    );
    if (ancestor.exitCode === 1) return { status: "rejected", reason: "not-fast-forward" };
    if (ancestor.exitCode !== 0) return failedMutation(ancestor.stderr);
    // The automatic pull (it reuses the background fetch) runs with nobody
    // watching, so it runs no `post-merge` hook or file monitor the
    // repository names; the person's own Pull keeps their hooks.
    const merged = await this.#runRemote(
      input,
      [
        "-C",
        input.checkoutRoot,
        ...(input.fetched === true ? UNATTENDED_GIT_CONFIG : []),
        "merge",
        "--ff-only",
        "--quiet",
        tracking,
      ],
      signal,
    );
    if (merged.exitCode !== 0) return failedMutation(merged.stderr);
    const head = await this.#runRemote(
      input,
      ["-C", input.checkoutRoot, "rev-parse", "--verify", "HEAD"],
      signal,
    );
    const oid = head.stdout.trim();
    return isObjectId(oid) ? { status: "applied", oid } : { status: "applied" };
  }

  /**
   * One Git command of a fetch or a pull, on the Git the caller chose. Host
   * Git keeps the person's configuration and credentials with prompts off,
   * in a session of its own whose process group stops at `timeoutMs`;
   * confined Git is the ordinary confined run under the same deadline.
   * Neither runs on a server Project's folder, which this does not reach yet.
   */
  async #runRemote(
    input: { readonly git: RemoteGit; readonly timeoutMs: number } & GitMutationPolicy,
    args: readonly string[],
    signal?: AbortSignal,
  ): Promise<CommandResult & { readonly timedOut: boolean }> {
    if (this.#onServer) return { exitCode: 1, stdout: "", stderr: "", timedOut: false };
    const timeout = AbortSignal.timeout(input.timeoutMs);
    const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
    try {
      const result =
        input.git === "confined"
          ? await this.#run(
              args,
              combined,
              undefined,
              input.executionPolicy,
              undefined,
              undefined,
              input.timeoutMs,
            )
          : this.#dependencies.execHostGit === undefined
            ? await this.#dependencies.execFile(
                "git",
                args,
                createHostGitEnvironment(process.env),
                combined,
              )
            : await this.#dependencies.execHostGit(
                args,
                createHostGitEnvironment(process.env),
                combined,
              );
      return { ...result, timedOut: timeout.aborted };
    } catch {
      return { exitCode: 1, stdout: "", stderr: "", timedOut: timeout.aborted };
    }
  }

  /**
   * Where a remote branch points now, read without changing anything. A push
   * the host lost mid-flight is settled by this: the remote branch pointing at
   * the pushed commit means the push landed. It reaches the network as a push
   * does, under the same confinement.
   */
  async remoteHead(
    input: {
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly remoteRef: string;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "found"; readonly oid: string }
    | { readonly status: "absent" }
    | { readonly status: "unavailable" }
  > {
    if (!/^[A-Za-z0-9._-]+$/.test(input.remote) || !validBranchRef(input.remoteRef))
      return { status: "unavailable" };
    const result = await this.#run(
      ["-C", input.checkoutRoot, "ls-remote", "--refs", "--", input.remote, input.remoteRef],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (result.exitCode !== 0) return { status: "unavailable" };
    for (const line of result.stdout.split("\n")) {
      const [oid, ref] = line.trim().split(/\s+/);
      if (ref === input.remoteRef && oid !== undefined && isObjectId(oid))
        return { status: "found", oid };
    }
    return { status: "absent" };
  }

  /**
   * Merge a run's branch into the branch the checkout is on.
   *
   * `--no-ff` on purpose: bringing a run home should leave a commit that says
   * a run was brought home, not a history that looks like the work happened
   * here. `--no-commit` is deliberately not used — a merge that stops half-done
   * would leave the person's checkout mid-merge, which is exactly the state
   * this operation exists to avoid. A merge that cannot complete is aborted so
   * the checkout is left as it was found.
   */
  async mergeBranch(
    input: { readonly checkoutRoot: string; readonly branch: string } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validBranchName(input.branch)) return { status: "rejected", reason: "invalid-refspec" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    const identity = await this.#effectiveCommitIdentity(
      input.checkoutRoot,
      signal,
      input.executionPolicy,
    );
    if (identity === undefined) return { status: "rejected", reason: "identity-missing" };
    const result = await this.#run(
      [
        "-C",
        input.checkoutRoot,
        ...identity.config.flatMap((entry) => ["-c", entry] as const),
        "merge",
        "--no-ff",
        "--no-edit",
        "--end-of-options",
        input.branch,
      ],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (result.exitCode !== 0) {
      await this.#run(
        ["-C", input.checkoutRoot, "merge", "--abort"],
        signal,
        undefined,
        input.executionPolicy,
      );
      return failedMutation(result.stderr);
    }
    const head = await this.#run(
      ["-C", input.checkoutRoot, "rev-parse", "--verify", "HEAD"],
      signal,
      undefined,
      input.executionPolicy,
    );
    const oid = head.stdout.trim();
    return head.exitCode === 0 && isObjectId(oid)
      ? { status: "applied", oid }
      : failedMutation(head.stderr);
  }

  /**
   * Point the checkout's HEAD at another local branch.
   *
   * The branch must already be an exact local ref: no revisions, remote
   * names, or guesses (`--no-guess` never resolves `foo` into
   * `origin/foo`'s new branch, and `--no-overwrite-ignore` keeps ignored
   * files that would collide instead of replacing them). A branch another
   * worktree holds is refused before Git is asked. `dirty` is the caller's
   * word on uncommitted work: `refuse` stops on any change, and `stash`
   * saves tracked and untracked work aside with `git stash push
   * --include-untracked` — saved, never popped and never discarded — before
   * the switch runs. A switch that fails after a stash reports the failure
   * with the stash left in place.
   */
  async switchBranch(
    input: {
      readonly checkoutRoot: string;
      readonly branch: string;
      readonly dirty: "refuse" | "stash";
      /**
       * Admission rechecked immediately before each write — the stash and
       * the switch — because the answer that admitted this request may have
       * lapsed while probes ran. Revocation after a stash keeps the stash.
       */
      readonly current?: () => boolean;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validBranchName(input.branch) || input.branch.includes("@{"))
      return { status: "rejected", reason: "invalid-branch" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    if (!(await this.#switchFlagsSupported(input.checkoutRoot, signal, input.executionPolicy))) {
      return { status: "rejected", reason: "unsupported-git" };
    }
    // The branch must exist as the exact local ref named, resolved by Git's
    // own rules rather than by what the caller claims is there.
    const ref = await this.#run(
      ["-C", input.checkoutRoot, "show-ref", "--verify", "--quiet", `refs/heads/${input.branch}`],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (ref.exitCode !== 0) return { status: "rejected", reason: "invalid-branch" };
    // Already on it: nothing to switch to and nothing to stash.
    const current = await this.#run(
      ["-C", input.checkoutRoot, "branch", "--show-current"],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (current.exitCode !== 0) return failedMutation(current.stderr);
    if (current.stdout.trim() === input.branch)
      return this.#switchAnswer(input.checkoutRoot, signal, input.executionPolicy);
    const worktrees = await this.#run(
      ["-C", input.checkoutRoot, "worktree", "list", "--porcelain"],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (worktrees.exitCode !== 0) return failedMutation(worktrees.stderr);
    if (worktreeHoldsBranchElsewhere(worktrees.stdout, input.checkoutRoot, input.branch)) {
      return { status: "rejected", reason: "branch-in-use" };
    }
    // `all`: a config hiding untracked files would let the switch carry or
    // collide with work the status never showed the person.
    const status = await this.#run(
      ["-C", input.checkoutRoot, "status", "--porcelain", "--untracked-files=all"],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (status.exitCode !== 0) return failedMutation(status.stderr);
    // A manifest this large cannot be vouched for: stashing on a listing the
    // port could not fully bound would claim a complete snapshot it is not.
    if (Buffer.byteLength(status.stdout, "utf8") > MAX_SWITCH_MANIFEST_BYTES) {
      return { status: "rejected", reason: "status-oversized" };
    }
    let stashed = false;
    if (status.stdout.trim() !== "") {
      if (input.dirty === "refuse") return { status: "rejected", reason: "dirty-checkout" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      // A stash is a commit: it needs the same identity fail-closed rule the
      // commit path has, and the same host-identity overlays.
      const identity = await this.#effectiveCommitIdentity(
        input.checkoutRoot,
        signal,
        input.executionPolicy,
      );
      if (identity === undefined) return { status: "rejected", reason: "identity-missing" };
      // Identity lookup ran its own probes: admission is checked once more
      // immediately before the write it gates.
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      const stash = await this.#run(
        [
          "-C",
          input.checkoutRoot,
          ...identity.config.flatMap((entry) => ["-c", entry] as const),
          "stash",
          "push",
          "--include-untracked",
          "-m",
          `Octant: saved before switching to ${input.branch}`,
        ],
        signal,
        undefined,
        input.executionPolicy,
      );
      if (stash.exitCode !== 0) return failedMutation(stash.stderr);
      stashed = true;
      const remaining = await this.#run(
        ["-C", input.checkoutRoot, "status", "--porcelain", "--untracked-files=all"],
        signal,
        undefined,
        input.executionPolicy,
      );
      if (remaining.exitCode !== 0)
        return stashedFailure(
          remaining.stderr,
          `Changes were saved to the stash and stayed there, but the tree could not be read again. The branch was not switched.`,
        );
      if (remaining.stdout.trim() !== "")
        return stashedFailure(
          "",
          `Changes were saved to the stash and stayed there, but the stash did not put all of them away. The branch was not switched.`,
        );
    }
    if (input.current?.() === false)
      return stashed
        ? stashedFailure(
            "",
            `Changes were saved to the stash and stayed there, but the switch was no longer admitted. Look for "Octant: saved before switching" in \`git stash list\`.`,
          )
        : { status: "rejected", reason: "stale-state" };
    const switched = await this.#run(
      [
        "-C",
        input.checkoutRoot,
        "switch",
        "--no-guess",
        "--no-overwrite-ignore",
        "--",
        input.branch,
      ],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (switched.exitCode !== 0)
      return stashed
        ? stashedFailure(
            switched.stderr,
            `The switch was refused and your changes stayed in the stash. Look for "Octant: saved before switching" in \`git stash list\`.`,
          )
        : failedMutation(switched.stderr);
    return this.#switchAnswer(input.checkoutRoot, signal, input.executionPolicy);
  }

  /**
   * Make a local branch at the current commit and put the checkout on it.
   *
   * `git switch --create` moves only HEAD, so the index and the working tree
   * stay as they are and nothing uncommitted is lost. The name goes through
   * Git's own `check-ref-format`, a taken name is refused before Git is asked
   * to create it, and Git refuses it again if another process took it since.
   * `--no-track` keeps a configured tracking rule from pointing the branch at
   * another one's remote.
   */
  async createBranch(
    input: {
      readonly checkoutRoot: string;
      readonly branch: string;
      /** Admission rechecked immediately before the write, as for a switch. */
      readonly current?: () => boolean;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!validBranchName(input.branch)) return { status: "rejected", reason: "invalid-branch" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    if (!(await this.#switchFlagsSupported(input.checkoutRoot, signal, input.executionPolicy)))
      return { status: "rejected", reason: "unsupported-git" };
    const ref = `refs/heads/${input.branch}`;
    const run = (...args: ReadonlyArray<string>) =>
      this.#run(["-C", input.checkoutRoot, ...args], signal, undefined, input.executionPolicy);
    const named = await run("check-ref-format", "--branch", input.branch);
    // `--branch` also expands `@{-1}`: only a name that stands for itself counts.
    if (named.exitCode !== 0 || named.stdout.trim() !== input.branch)
      return { status: "rejected", reason: "invalid-branch" };
    if ((await run("show-ref", "--verify", "--quiet", ref)).exitCode === 0)
      return { status: "rejected", reason: "branch-exists" };
    if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
    const created = await run("switch", "--no-track", "--create", input.branch);
    if (created.exitCode !== 0) {
      // Taken between the look and the write.
      return /already exists/i.test(created.stderr)
        ? { status: "rejected", reason: "branch-exists" }
        : failedMutation(created.stderr);
    }
    return this.#switchAnswer(input.checkoutRoot, signal, input.executionPolicy);
  }

  /**
   * What Git now reports about the checkout: the branch name and head as read
   * back after the switch, never echoed from the request.
   */
  async #switchAnswer(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<GitMutationResult> {
    const head = await this.#run(
      ["-C", checkoutRoot, "rev-parse", "--verify", "HEAD"],
      signal,
      undefined,
      executionPolicy,
    );
    if (head.exitCode !== 0) return failedMutation(head.stderr);
    const oid = head.stdout.trim();
    const name = await this.#run(
      ["-C", checkoutRoot, "branch", "--show-current"],
      signal,
      undefined,
      executionPolicy,
    );
    const branch = name.stdout.trim();
    return name.exitCode === 0 && validBranchName(branch)
      ? { status: "applied", ...(isObjectId(oid) ? { oid } : {}), branch }
      : { status: "applied", ...(isObjectId(oid) ? { oid } : {}) };
  }

  /**
   * Whether this install's `git switch` takes the flags the switch depends
   * on. `--no-guess` arrived in Git 2.30 and `--no-overwrite-ignore` in
   * Git 2.27, so 2.30 covers both; anything older answers unsupported
   * rather than switching with weaker guarantees.
   */
  async #switchFlagsSupported(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<boolean> {
    if (this.#switchFlags !== undefined) return this.#switchFlags;
    const version = await this.#run(
      ["-C", checkoutRoot, "version"],
      signal,
      undefined,
      executionPolicy,
    );
    if (version.exitCode !== 0) return false;
    const match = /git version (\d+)\.(\d+)/.exec(version.stdout);
    // Cache only a definitive answer: a broken probe could be this root or a
    // transient failure, and an answer cached now would keep every later
    // switch refused long after the install reads fine.
    this.#switchFlags =
      match !== null &&
      match[1] !== undefined &&
      match[2] !== undefined &&
      (Number(match[1]) > 2 || (Number(match[1]) === 2 && Number(match[2]) >= 30));
    return this.#switchFlags;
  }
  #switchFlags: boolean | undefined;

  async revertCommit(
    input: { readonly checkoutRoot: string; readonly oid: string } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    if (!isObjectId(input.oid)) return { status: "rejected", reason: "invalid-commit" };
    const lock = await this.#lockState(input.checkoutRoot, signal, input.executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    const identity = await this.#effectiveCommitIdentity(
      input.checkoutRoot,
      signal,
      input.executionPolicy,
    );
    if (identity === undefined) return { status: "rejected", reason: "identity-missing" };
    const result = await this.#run(
      [
        "-C",
        input.checkoutRoot,
        ...identity.config.flatMap((entry) => ["-c", entry] as const),
        "revert",
        "--no-edit",
        "--",
        input.oid,
      ],
      signal,
      undefined,
      input.executionPolicy,
    );
    if (result.exitCode !== 0) return failedMutation(result.stderr);
    const head = await this.#run(
      ["-C", input.checkoutRoot, "rev-parse", "--verify", "HEAD"],
      signal,
      undefined,
      input.executionPolicy,
    );
    const oid = head.stdout.trim();
    return head.exitCode === 0 && isObjectId(oid)
      ? { status: "applied", oid }
      : failedMutation(head.stderr);
  }

  /**
   * Record the checkout's current content as Git tree objects, changing
   * nothing the user can see.
   *
   * Staging happens in a throwaway index copied from the real one, so the
   * user's staged set survives untouched and the copy's stat cache keeps
   * `add -A` cheap on a large repository. Both trees are then anchored under
   * this checkout's checkpoint refs, because a tree nothing points at is
   * precisely what `git gc` and `git maintenance` exist to collect — and a
   * checkpoint the user can still see listed has to still be restorable.
   *
   * A capture that cannot be anchored is reported as failed rather than handed
   * back: a snapshot that outlives the next repack is worse than no snapshot,
   * because the turn it belongs to would advertise a restore point that is not
   * there. The returned `anchorId` names the refs so an unused capture can
   * release exactly its own, never a neighbour's.
   */
  snapshotWorkingTree(
    input: {
      readonly checkoutRoot: string;
      readonly checkoutId: string;
      readonly retention: "comparison";
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "captured"; readonly snapshot: GitTreeSnapshot }
    | { readonly status: "failed" }
  >;
  snapshotWorkingTree(
    input: { readonly checkoutRoot: string; readonly checkoutId: string } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "captured"; readonly snapshot: GitTreeSnapshot; readonly anchorId: string }
    | { readonly status: "failed" }
  >;
  async snapshotWorkingTree(
    input: {
      readonly checkoutRoot: string;
      readonly checkoutId: string;
      readonly retention?: "comparison";
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<WorkingTreeCapture> {
    const capture = await this.captureWorkingTree(input, signal);
    await capture.removed;
    return capture.result;
  }

  /**
   * {@link snapshotWorkingTree}, answering as soon as the trees and anchors are
   * written. Removing the scratch index is the one step left: `removed`
   * settles when it has, and never rejects. A caller that answers early holds
   * the checkout's Git work until then, so nothing else runs beside the
   * removal.
   */
  async captureWorkingTree(
    input: {
      readonly checkoutRoot: string;
      readonly checkoutId: string;
      readonly retention?: "comparison";
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<{ readonly result: WorkingTreeCapture; readonly removed: Promise<void> }> {
    const settled = Promise.resolve();
    if (checkpointRefNamespace(input.checkoutId) === undefined)
      return { result: { status: "failed" }, removed: settled };
    const paths = await this.#scratchIndexPaths(input.checkoutRoot, signal, input.executionPolicy);
    if (paths === undefined) return { result: { status: "failed" }, removed: settled };
    let result: WorkingTreeCapture;
    try {
      result = await this.#captureInto(input, paths, signal);
    } catch (error) {
      await this.#discardScratchIndex(input.checkoutRoot, paths.scratch, input.executionPolicy);
      throw error;
    }
    return {
      result,
      removed: this.#discardScratchIndex(input.checkoutRoot, paths.scratch, input.executionPolicy),
    };
  }

  async #captureInto(
    input: {
      readonly checkoutRoot: string;
      readonly checkoutId: string;
      readonly retention?: "comparison";
    } & GitMutationPolicy,
    paths: { readonly index: string; readonly scratch: string },
    signal: AbortSignal | undefined,
  ): Promise<WorkingTreeCapture> {
    const environment = { GIT_INDEX_FILE: paths.scratch };
    if (!(await this.#copyIndex(input.checkoutRoot, paths, signal, input.executionPolicy)))
      return { status: "failed" };
    const index = await this.#writeTree(
      input.checkoutRoot,
      environment,
      signal,
      input.executionPolicy,
    );
    if (index === undefined) return { status: "failed" };
    const staged = await this.#run(
      ["-C", input.checkoutRoot, "add", "-A", "--"],
      signal,
      environment,
      input.executionPolicy,
    );
    if (staged.exitCode !== 0) return { status: "failed" };
    const worktree = await this.#writeTree(
      input.checkoutRoot,
      environment,
      signal,
      input.executionPolicy,
    );
    if (worktree === undefined) return { status: "failed" };
    const head = await this.#run(
      ["-C", input.checkoutRoot, "rev-parse", "--verify", "HEAD"],
      signal,
      undefined,
      input.executionPolicy,
    );
    const headOid = head.stdout.trim();
    const snapshot: GitTreeSnapshot = {
      worktree,
      index,
      ...(head.exitCode === 0 && isObjectId(headOid) ? { head: headOid } : {}),
    };
    // A comparison is persisted as bounded private diff text, not a restore
    // point. It must not leave refs that outlive a host crash or subject purge.
    if (input.retention === "comparison") return { status: "captured", snapshot };
    const anchorId = randomUUID();
    if (
      !(await this.#anchor(
        input.checkoutRoot,
        input.checkoutId,
        anchorId,
        snapshot,
        signal,
        input.executionPolicy,
      ))
    ) {
      await this.releaseCheckpoint({ ...input, anchorId }, signal);
      return { status: "failed" };
    }
    return { status: "captured", snapshot, anchorId };
  }

  /**
   * Drop one capture's anchors, freeing its trees to be collected again.
   *
   * For a capture no result will ever name — the pre-restore undo point of a
   * restore that was refused before it touched anything. Best effort: a ref
   * that will not delete costs disk, never correctness, and is not worth
   * failing the operation that asked for the release.
   */
  async releaseCheckpoint(
    input: {
      readonly checkoutRoot: string;
      readonly checkoutId: string;
      readonly anchorId: string;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<void> {
    const names = checkpointRefNames(input.checkoutId, input.anchorId);
    if (names === undefined) return;
    for (const name of names) {
      await this.#run(
        ["-C", input.checkoutRoot, "update-ref", "-d", name],
        signal,
        undefined,
        input.executionPolicy,
      );
    }
  }

  /** Point this checkout's checkpoint refs at the trees a capture just wrote, in one transaction. */
  async #anchor(
    checkoutRoot: string,
    checkoutId: string,
    anchorId: string,
    snapshot: GitTreeSnapshot,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<boolean> {
    const names = checkpointRefNames(checkoutId, anchorId);
    if (names === undefined) return false;
    // One transaction writes both anchors, or neither: `create` refuses a
    // name that already exists, and Git then writes nothing at all.
    const result = await this.#run(
      ["-C", checkoutRoot, "update-ref", "--stdin"],
      signal,
      undefined,
      executionPolicy,
      `create ${names[0]} ${snapshot.worktree}\ncreate ${names[1]} ${snapshot.index}\n`,
    );
    return result.exitCode === 0;
  }

  /**
   * The paths whose changes a working-tree capture cannot carry, separated by
   * kind: submodules with uncommitted or untracked changes of their own, and
   * untracked folders that hold a separate repository. `add -A` records each
   * only as a commit pointer, so laying a capture down elsewhere would
   * silently leave that work behind. Sorted; undefined when the checkout could
   * not be read.
   */
  async uncopyableNestedChanges(
    input: { readonly checkoutRoot: string },
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly submodules: ReadonlyArray<string>;
        readonly nestedRepositories: ReadonlyArray<string>;
      }
    | undefined
  > {
    const status = await this.#run(
      [
        "-C",
        input.checkoutRoot,
        "status",
        "--porcelain=v2",
        "-z",
        // `normal` keeps the listing small: an untracked folder is one entry,
        // and the walk below looks inside it for a repository of its own.
        "--untracked-files=normal",
        "--ignore-submodules=none",
      ],
      signal,
      undefined,
      "approval-gated",
    );
    if (status.exitCode !== 0) return undefined;
    const submodules = new Set<string>();
    const nestedRepositories = new Set<string>();
    const budget = { walked: 0 };
    const records = status.stdout.split("\0");
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index] ?? "";
      if (record.startsWith("1 ") || record.startsWith("2 ")) {
        const fields = record.split(" ");
        const submodule = fields[2] ?? "";
        // `S<c><m><u>`: m and u are the submodule's own tracked and untracked changes.
        const path = fields.slice(record.startsWith("1 ") ? 8 : 9).join(" ");
        if (submodule.startsWith("S") && (submodule[2] === "M" || submodule[3] === "U")) {
          submodules.add(path);
        }
        // A rename's original path follows as its own record.
        if (record.startsWith("2 ")) index += 1;
        continue;
      }
      if (record.startsWith("? ") && record.endsWith("/")) {
        const nested = await nestedRepositoriesBelow(
          input.checkoutRoot,
          record.slice(2, -1),
          (paths) => this.#ignoredPaths(input.checkoutRoot, paths, signal),
          budget,
        );
        if (nested === undefined) return undefined;
        for (const path of nested) nestedRepositories.add(path);
      }
    }
    return {
      submodules: [...submodules].sort(),
      nestedRepositories: [...nestedRepositories].sort(),
    };
  }

  /** Which of these untracked checkout-relative paths Git ignores; undefined when Git could not say. */
  async #ignoredPaths(
    checkoutRoot: string,
    paths: ReadonlyArray<string>,
    signal?: AbortSignal,
  ): Promise<ReadonlySet<string> | undefined> {
    // `--no-index` skips index pathspec globbing, so a folder whose name
    // contains `*`, `?`, or `[` cannot match a tracked sibling and falsely
    // read as not ignored. Every path passed here comes from inside an
    // untracked directory, so none is tracked.
    const result = await this.#run(
      ["-C", checkoutRoot, "check-ignore", "--no-index", "--stdin", "-z"],
      signal,
      undefined,
      "approval-gated",
      paths.map((path) => `${asPlainPath(path)}\0`).join(""),
    );
    // Exit 1 is Git's "none of them is ignored".
    if (result.exitCode !== 0 && result.exitCode !== 1) return undefined;
    return new Set(
      result.stdout
        .split("\0")
        .filter((path) => path !== "")
        .map((path) => (path.startsWith("./:") ? path.slice(2) : path)),
    );
  }

  // Probe the confined Git launch without touching the index. The ordinary
  // checkout inspection can succeed even when this host cannot run a restore.
  async canRestoreWorkingTree(checkoutRoot: string): Promise<boolean> {
    return (await this.#lockState(checkoutRoot, undefined, "approval-gated")) === "clear";
  }

  /**
   * Put the checkout's files back the way a snapshot recorded them.
   *
   * Both trees are proven to exist before anything is written. A rejection
   * leaves the checkout alone. Failure after an index update needs its undo
   * capture even if the working tree could not be restored.
   *
   * The working tree is then moved through a throwaway index that first records
   * the current content, which is what lets `read-tree -u` remove files the
   * snapshot did not have instead of leaving them behind.
   *
   * A file the checkout ignores today is in neither tree, so the restore leaves
   * it alone — unless the snapshot itself carries that path, which is the one
   * case that would destroy it. See `#wouldOverwriteIgnored`.
   */
  async restoreWorkingTree(
    input: {
      readonly checkoutRoot: string;
      readonly snapshot: CodeCheckpoint;
      readonly paths?: readonly string[];
      readonly expected?: GitTreeSnapshot;
      /** Recheck live admission at each launch that can change the checkout. */
      readonly current?: () => boolean;
    } & GitMutationPolicy,
    signal?: AbortSignal,
  ): Promise<GitMutationResult> {
    const { checkoutRoot, snapshot, expected, executionPolicy } = input;
    if (!isObjectId(snapshot.worktree) || !isObjectId(snapshot.index))
      return { status: "rejected", reason: "invalid-commit" };
    const lock = await this.#lockState(checkoutRoot, signal, executionPolicy);
    if (lock === "failed") return { status: "failed" };
    if (lock === "locked") return { status: "rejected", reason: "index-locked" };
    const paths = await this.#scratchIndexPaths(checkoutRoot, signal, executionPolicy);
    if (paths === undefined) return { status: "failed" };
    const environment = { GIT_INDEX_FILE: paths.scratch };
    const git = ["-C", checkoutRoot, "--no-replace-objects", "--literal-pathspecs"];
    const stale = { status: "rejected", reason: "stale-state" } as const;
    try {
      if (
        !(await this.#treeExists(checkoutRoot, snapshot.worktree, signal, executionPolicy)) ||
        !(await this.#treeExists(checkoutRoot, snapshot.index, signal, executionPolicy))
      )
        return { status: "rejected", reason: "invalid-commit" };
      let targetIndex = snapshot.index;
      let worktreePaths: readonly string[] | undefined;
      let checkLeaves: (() => Promise<boolean>) | undefined;
      if (input.paths !== undefined || snapshot.selection !== undefined) {
        if (!expected || !input.paths) return { status: "rejected", reason: "invalid-paths" };
        const plan = await this.#prepareRestorePaths(
          { ...input, paths: input.paths, expected },
          environment,
          signal,
        );
        if (plan.status !== "ready") return plan;
        targetIndex = plan.index;
        worktreePaths = plan.worktreePaths;
        checkLeaves = plan.checkLeaves;
      } else {
        const overwrites = await this.#wouldOverwriteIgnored(
          checkoutRoot,
          snapshot.worktree,
          signal,
          executionPolicy,
        );
        if (overwrites === undefined) return { status: "failed" };
        if (overwrites) return { status: "rejected", reason: "ignored-path-collision" };
      }

      // Capture again after the asynchronous path checks. The scratch index
      // represents the files on disk, never what is staged in the real index.
      if (!(await this.#copyIndex(checkoutRoot, paths, signal, executionPolicy)))
        return { status: "failed" };
      const staged = await this.#run(
        [...git, "add", "-A", "--"],
        signal,
        environment,
        executionPolicy,
      );
      if (staged.exitCode !== 0) return { status: "failed" };
      const clean = async () => {
        const result = await this.#run(
          [...git, "diff-files", "--quiet", "--no-ext-diff", "--", ...(input.paths ?? [])],
          signal,
          environment,
          executionPolicy,
        );
        return result.exitCode === 0 && (!checkLeaves || (await checkLeaves()));
      };
      let revoked = false;
      const beforeWrite = () => {
        try {
          if (input.current === undefined || input.current()) return true;
        } catch {
          // Without a fresh answer we cannot write.
        }
        revoked = true;
        return false;
      };
      if (expected) {
        const head = await this.#run(
          [...git, "rev-parse", "--verify", "--quiet", "HEAD"],
          signal,
          undefined,
          executionPolicy,
        );
        if (
          (expected.head === undefined
            ? head.exitCode !== 1 || head.stdout !== ""
            : head.exitCode !== 0 || head.stdout.trim() !== expected.head) ||
          (await this.#writeTree(checkoutRoot, environment, signal, executionPolicy)) !==
            expected.worktree ||
          (await this.#writeTree(checkoutRoot, {}, signal, executionPolicy, beforeWrite)) !==
            expected.index ||
          // A save may have arrived during the real-index probe, even when
          // there is no staged change and the next write goes straight to disk.
          !(await clean())
        )
          return stale;
      }
      const writesIndex = !expected || targetIndex !== expected.index;
      if (writesIndex) {
        // A two-tree merge checks for conflicting entries under Git's own
        // index lock, closing the gap after the last real-index comparison.
        const index = await this.#run(
          [
            ...git,
            "read-tree",
            ...(expected ? ["-i", "-m", expected.index] : ["--reset"]),
            targetIndex,
          ],
          signal,
          undefined,
          executionPolicy,
          undefined,
          beforeWrite,
        );
        if (revoked) return stale;
        if (index.exitCode !== 0) return failedMutation(index.stderr);
        if (expected && worktreePaths?.length !== 0 && !(await clean()))
          return { status: "failed" };
      }
      if (worktreePaths?.length === 0) return { status: "applied" };
      const worktree = await this.#run(
        worktreePaths
          ? [
              ...git,
              "restore",
              "--source=" + snapshot.worktree,
              "--worktree",
              "--pathspec-from-file=-",
              "--pathspec-file-nul",
            ]
          : [...git, "read-tree", "-u", "--reset", snapshot.worktree],
        signal,
        environment,
        executionPolicy,
        worktreePaths && worktreePaths.join("\0") + "\0",
        beforeWrite,
      );
      // Once the index moved, only a failure keeps the undo checkpoint.
      if (revoked && !writesIndex) return stale;
      return worktree.exitCode === 0 ? { status: "applied" } : failedMutation(worktree.stderr);
    } finally {
      await this.#discardScratchIndex(checkoutRoot, paths.scratch, executionPolicy);
    }
  }

  /**
   * Restore exact leaves only. Even a literal Git pathspec recurses when the
   * name is a directory. Check every source and destination before issuing
   * either write. The scratch index tracks newly added files for removals.
   */
  async #prepareRestorePaths(
    input: {
      readonly checkoutRoot: string;
      readonly snapshot: CodeCheckpoint;
      readonly expected: GitTreeSnapshot;
      readonly paths: readonly string[];
    } & GitMutationPolicy,
    environment: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly status: "ready";
        readonly index: string;
        readonly worktreePaths: readonly string[];
        readonly checkLeaves: () => Promise<boolean>;
      }
    | Extract<GitMutationResult, { status: "rejected" }>
  > {
    const { checkoutRoot, snapshot, expected, paths, executionPolicy } = input;
    const stale = { status: "rejected", reason: "stale-state" } as const;
    if (
      !validPaths(paths) ||
      paths.some(
        (path) =>
          path.includes("\uFFFD") || path.split("/").some((part) => part.toLowerCase() === ".git"),
      ) ||
      new Set(paths.map((path) => path.toLowerCase())).size !== paths.length
    )
      return { status: "rejected", reason: "invalid-paths" };
    const git = ["-C", checkoutRoot, "--no-replace-objects", "--literal-pathspecs"];
    const entries = new Map<string, Map<string, string>>();
    const read = async (tree: string) => {
      const cached = entries.get(tree);
      if (cached) return cached;
      if (!isObjectId(tree)) return;
      const result = await this.#run(
        [...git, "ls-tree", "-z", tree, "--", ...paths],
        signal,
        undefined,
        executionPolicy,
      );
      if (result.exitCode !== 0) return;
      const files = new Map<string, string>();
      for (const entry of splitNulPaths(result.stdout)) {
        const tab = entry.indexOf("\t");
        const path = entry.slice(tab + 1);
        const value = entry.slice(0, tab);
        if (
          tab < 0 ||
          !paths.includes(path) ||
          files.has(path) ||
          !/^100(?:644|755) blob [a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value)
        )
          return;
        files.set(path, value);
      }
      entries.set(tree, files);
      return files;
    };
    const changes = { index: [] as string[], worktree: [] as string[] };
    for (const key of ["index", "worktree"] as const) {
      const current = await read(expected[key]);
      const target = await read(snapshot[key]);
      const previous = snapshot.selection
        ? await read(snapshot.selection.restored[key])
        : undefined;
      if (!current || !target || (snapshot.selection && !previous)) return stale;
      for (const path of paths) {
        // A partial restore may have left either side unchanged. A third
        // version is somebody's new work, and Undo must leave it alone.
        if (current.get(path) === target.get(path)) continue;
        if (previous && current.get(path) !== previous.get(path)) return stale;
        changes[key].push(path);
      }
    }
    // Staging a child implicitly removes a conflicting staged ancestor,
    // even when the working directory already contains the child.
    if (changes.index.some((path) => path.includes("/"))) {
      const indexed = await this.#run(
        [...git, "ls-files", "-z"],
        signal,
        undefined,
        executionPolicy,
      );
      if (indexed.exitCode !== 0) return stale;
      const names = new Set(splitNulPaths(indexed.stdout).map((path) => path.toLowerCase()));
      if (changes.index.some((path) => indexedAncestors(path.toLowerCase(), names).length > 0))
        return stale;
    }
    const checkLeaves = async () => {
      for (const path of paths) {
        const parts = path.split("/");
        let parent = checkoutRoot;
        let exists = true;
        for (const [index, part] of parts.entries()) {
          parent = join(parent, part);
          try {
            const stat = await lstat(parent);
            if (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) return false;
          } catch (error) {
            if (!isRecord(error) || error.code !== "ENOENT") return false;
            exists = false;
            break;
          }
        }
        // diff-files cannot see a newly created or ignored path absent from the capture.
        if (exists !== entries.get(expected.worktree)?.has(path)) return false;
      }
      return true;
    };
    // Compose the intended index from the exact captured tree in scratch.
    // Only the selected entries may differ in the two-tree merge above.
    let index = expected.index;
    if (changes.index.length > 0) {
      const seed = await this.#run(
        [...git, "read-tree", "--reset", index],
        signal,
        environment,
        executionPolicy,
      );
      if (seed.exitCode !== 0) return stale;
      const restored = await this.#run(
        [
          ...git,
          "restore",
          "--source=" + snapshot.index,
          "--staged",
          "--pathspec-from-file=-",
          "--pathspec-file-nul",
        ],
        signal,
        environment,
        executionPolicy,
        changes.index.join("\0") + "\0",
      );
      if (restored.exitCode !== 0) return stale;
      const staged = await this.#writeTree(checkoutRoot, environment, signal, executionPolicy);
      if (staged === undefined) return stale;
      index = staged;
    }
    return { status: "ready", index, worktreePaths: changes.worktree, checkLeaves };
  }

  /**
   * Whether restoring this tree would write over a file the checkout now ignores.
   *
   * A path can be both in a snapshot and ignored today: tracked when the
   * checkpoint was taken, then removed from Git, added to `.gitignore`, and
   * recreated with local content — the ordinary life of a `.env`. Restoring
   * overwrites it, and the pre-restore undo point cannot give it back, because
   * the `git add -A` that builds that point skips ignored files. So the restore
   * is refused while the checkout is still untouched rather than trading a file
   * the user cannot recover for one they can.
   *
   * `undefined` means the question could not be answered, which is not an answer
   * of "no": the caller fails rather than proceeding on an unchecked tree.
   */
  async #wouldOverwriteIgnored(
    checkoutRoot: string,
    tree: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<boolean | undefined> {
    const listed = await this.#run(
      ["-C", checkoutRoot, "ls-tree", "-r", "-z", "--name-only", tree],
      signal,
      undefined,
      executionPolicy,
    );
    if (listed.exitCode !== 0) return undefined;
    const tracked = await this.#run(
      ["-C", checkoutRoot, "ls-files", "-z"],
      signal,
      undefined,
      executionPolicy,
    );
    if (tracked.exitCode !== 0) return undefined;
    const indexed = new Set(splitNulPaths(tracked.stdout));
    const verifiedNonGitlinkAncestors = new Set<string>();
    // A path the checkout still tracks cannot be the case at issue: Git does not
    // ignore tracked paths, and a restore writing over one is exactly what the
    // undo point covers. Only a path that has left the index can be ignored now,
    // and only one that exists holds content the restore would destroy.
    for (const path of splitNulPaths(listed.stdout)) {
      if (indexed.has(path)) continue;
      if (!(await this.#dependencies.pathExists(join(checkoutRoot, path)))) continue;
      // A path strictly below a submodule gitlink (mode 160000) is not
      // captured by the superproject's `git add -A` undo point; refuse
      // fail-closed so local edits inside the submodule are never overwritten.
      // Check modes only once per ancestor that already appears as an index
      // entry so `ls-files -z` stays path-only and bounded on large checkouts.
      const uncheckedAncestors = indexedAncestors(path, indexed).filter(
        (ancestor) => !verifiedNonGitlinkAncestors.has(ancestor),
      );
      if (uncheckedAncestors.length > 0) {
        const ancestorModes = await this.#run(
          [
            "-C",
            checkoutRoot,
            "--literal-pathspecs",
            "ls-files",
            "-s",
            "-z",
            "--",
            ...uncheckedAncestors,
          ],
          signal,
          undefined,
          executionPolicy,
        );
        if (ancestorModes.exitCode !== 0) return undefined;
        for (const record of splitNulPaths(ancestorModes.stdout)) {
          const space = record.indexOf(" ");
          if (space === -1) return undefined;
          if (record.slice(0, space) === "160000") return undefined;
        }
        for (const ancestor of uncheckedAncestors) verifiedNonGitlinkAncestors.add(ancestor);
      }
      let isDirectory = false;
      try {
        isDirectory = (await lstat(join(checkoutRoot, path))).isDirectory();
      } catch {
        // Mocked `pathExists` or concurrent removal: fall through to file check.
      }
      if (isDirectory) {
        // A regular file in the snapshot replacing a directory on disk loses
        // unrecoverable data only if ignored files sit inside that directory.
        // Directories holding only tracked or unignored files are covered by
        // the undo point and restore cleanly.
        const ignoredInside = await this.#run(
          [
            "-C",
            checkoutRoot,
            "--literal-pathspecs",
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "-z",
            "--",
            path,
          ],
          signal,
          undefined,
          executionPolicy,
        );
        if (ignoredInside.exitCode !== 0) return undefined;
        if (ignoredInside.stdout.length > 0) return true;
        continue;
      }
      // `--no-index` prevents Git from expanding `*`, `?`, or `[` in the
      // pathname against tracked entries in the index (every tracked path was
      // already skipped above via `indexed.has(path)`). `-q` answers through
      // the exit code alone, so no path has to survive a round trip through a
      // text format that quotes unusual names.
      const checked = await this.#run(
        ["-C", checkoutRoot, "check-ignore", "--no-index", "-q", "--", asPlainPath(path)],
        signal,
        undefined,
        executionPolicy,
      );
      if (checked.exitCode === 0) return true;
      // Exit 1 is the answer "this one is not ignored"; anything higher is a
      // refusal to answer.
      if (checked.exitCode !== 1) return undefined;
    }
    return false;
  }

  /** Prove a snapshot tree is readable before any part of the checkout moves. */
  async #treeExists(
    checkoutRoot: string,
    oid: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<boolean> {
    const result = await this.#run(
      ["-C", checkoutRoot, "rev-parse", "--verify", "--quiet", `${oid}^{tree}`],
      signal,
      undefined,
      executionPolicy,
    );
    return result.exitCode === 0;
  }

  async #writeTree(
    checkoutRoot: string,
    environment: Readonly<Record<string, string>>,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
    beforeLaunch?: () => boolean,
  ): Promise<string | undefined> {
    const result = await this.#run(
      ["-C", checkoutRoot, "write-tree"],
      signal,
      environment,
      executionPolicy,
      undefined,
      beforeLaunch,
    );
    const oid = result.stdout.trim();
    return result.exitCode === 0 && isObjectId(oid) ? oid : undefined;
  }

  /**
   * Seed the throwaway index from the real one. A checkout that has no index
   * file yet is not a failure: the copy is simply skipped and Git starts from
   * an empty index.
   */
  async #copyIndex(
    checkoutRoot: string,
    { index, scratch }: { readonly index: string; readonly scratch: string },
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<boolean> {
    try {
      // The scratch index lives in the Git directory, which a linked worktree
      // keeps outside the bound root: this copy has to run confined like every
      // other write, not as this host process.
      const command = (await this.#dependencies.pathExists(index))
        ? this.#runFileTool(checkoutRoot, "cp", [index, scratch], signal, executionPolicy)
        : this.#runFileTool(checkoutRoot, "rm", ["-f", scratch], signal, executionPolicy);
      return (await command).exitCode === 0;
    } catch {
      return false;
    }
  }

  async #discardScratchIndex(
    checkoutRoot: string,
    scratch: string,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<void> {
    try {
      // Cleanup runs in a finally after the turn's outcome is settled, so it
      // outlives the caller's signal: a canceled turn still removes the scratch
      // index it copied, under this launch's own timeout.
      await this.#runFileTool(checkoutRoot, "rm", ["-f", scratch], undefined, executionPolicy);
    } catch {
      // A leftover scratch index is inert: every use overwrites it first.
    }
  }

  /**
   * The checkout's index and a fresh scratch index beside it, read with one
   * `rev-parse`: Git prints one absolute path per `--git-path`, in order, in a
   * main checkout and in a linked worktree alike.
   */
  async #scratchIndexPaths(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<{ readonly index: string; readonly scratch: string } | undefined> {
    const result = await this.#run(
      [
        "-C",
        checkoutRoot,
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        "index",
        "--git-path",
        checkpointIndexName(),
      ],
      signal,
      undefined,
      executionPolicy,
    );
    if (result.exitCode !== 0) return undefined;
    const lines = result.stdout.split(/\r?\n/).filter((line) => line.length > 0);
    const [index, scratch] = lines;
    return lines.length === 2 &&
      index !== undefined &&
      scratch !== undefined &&
      isAbsolute(index) &&
      isAbsolute(scratch)
      ? { index, scratch }
      : undefined;
  }

  async #indexLocked(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<boolean> {
    const path = await this.#run(
      ["-C", checkoutRoot, "rev-parse", "--path-format=absolute", "--git-path", "index.lock"],
      signal,
      undefined,
      executionPolicy,
    );
    if (path.exitCode !== 0 || !isAbsolute(path.stdout.trim()))
      throw new Error("Git index lock state is unavailable.");
    return this.#dependencies.pathExists(path.stdout.trim());
  }

  async #lockState(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<"clear" | "locked" | "failed"> {
    try {
      return (await this.#indexLocked(checkoutRoot, signal, executionPolicy)) ? "locked" : "clear";
    } catch {
      return "failed";
    }
  }

  /**
   * The identity a confined commit will actually carry, resolved before the
   * commit runs. The checkout's own config is asked first; the host profile
   * fills only the fields it left unset; and a commit that would still have
   * no name or address is refused rather than attributed to the placeholder
   * git invents from the OS account and hostname. Git's own auto-detection
   * writes "unknown@host.local" into history with only a warning, which is
   * the wrong-identity failure this prevents.
   */
  async #effectiveCommitIdentity(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<{ readonly config: readonly string[] } | undefined> {
    const [nameProbe, emailProbe] = await Promise.all([
      this.#run(
        ["-C", checkoutRoot, "config", "--get", "user.name"],
        signal,
        undefined,
        executionPolicy,
      ),
      this.#run(
        ["-C", checkoutRoot, "config", "--get", "user.email"],
        signal,
        undefined,
        executionPolicy,
      ),
    ]);
    const configuredName = nameProbe.exitCode === 0 ? nameProbe.stdout.trim() : undefined;
    const configuredEmail = emailProbe.exitCode === 0 ? emailProbe.stdout.trim() : undefined;
    const hostIdentity = this.#commitIdentity?.();
    const name = configuredName ?? hostIdentity?.name;
    const email = configuredEmail ?? hostIdentity?.email;
    if (name === undefined || name === "" || email === undefined || email === "") {
      return undefined;
    }
    const config: string[] = [];
    if (configuredName === undefined) config.push(`user.name=${name}`);
    if (configuredEmail === undefined) config.push(`user.email=${email}`);
    return { config };
  }

  async #apply(
    checkoutRoot: string,
    args: readonly string[],
    signal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<GitMutationResult> {
    const result = await this.#run(
      ["-C", checkoutRoot, ...args],
      signal,
      undefined,
      executionPolicy,
    );
    return result.exitCode === 0 ? { status: "applied" } : failedMutation(result.stderr);
  }

  /**
   * One child process under the port's abort/timeout scope, launched through
   * confinement so no filesystem effect happens as this host process. The
   * file tools a checkpoint copies its scratch index with are as confined as
   * the Git commands around them.
   */
  async #confined(
    parentSignal: AbortSignal | undefined,
    run: (signal: AbortSignal, withinDeadline: () => boolean) => Promise<CommandResult>,
    timeoutMs: number = this.#commandTimeoutMs,
  ): Promise<CommandResult> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    parentSignal?.addEventListener("abort", abort, { once: true });
    if (parentSignal?.aborted) controller.abort();
    const deadline = performance.now() + timeoutMs;
    const timeout = setTimeout(abort, timeoutMs);
    try {
      if (controller.signal.aborted) throw new Error("Git mutation aborted.");
      return await run(
        controller.signal,
        () => !controller.signal.aborted && performance.now() < deadline,
      );
    } catch (error) {
      if (error instanceof ProcessConfinementError) {
        return { exitCode: 1, stdout: "", stderr: "" };
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abort);
    }
  }

  /**
   * `cp`/`rm` for the throwaway index, confined like the Git children. A
   * linked worktree's index lives in its gitdir outside the bound root, so
   * the launch carries the same out-of-root write grant a mutation gets —
   * and stays read-only under Plan.
   */
  async #runFileTool(
    checkoutRoot: string,
    tool: "cp" | "rm",
    args: readonly [string, string],
    parentSignal: AbortSignal | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ): Promise<CommandResult> {
    return this.#confined(parentSignal, async (signal) => {
      const executable = await this.#fileToolExecutable(tool);
      if (executable === undefined) return { exitCode: 1, stdout: "", stderr: "" };
      if (this.#onServer) {
        if (executionPolicy === "plan") return PLAN_ON_SERVER;
        return await this.#dependencies.execFile(
          executable,
          args,
          createGitCommandEnvironment(process.env),
          signal,
        );
      }
      const binaryDirectory = dirname(executable);
      const writable = executionPolicy !== "plan";
      const linux = this.#confinement.platform === "linux";
      const extraRules = linux ? [] : gitLinkedWorktreeMetadataRules(checkoutRoot, { writable });
      // Both commands take the scratch index last. Bind only its verified
      // worktree directory. Neither command needs the repository's shared refs.
      const indexRoots = linux
        ? gitLinkedWorktreeMetadataPaths(checkoutRoot).readPaths.filter(
            (path) => path === dirname(args[1]),
          )
        : [];
      const launch = (
        executionPolicy === "plan"
          ? planGitMutationConfinement(this.#confinement.confinement)
          : this.#confinement.confinement
      ).prepare({
        executable,
        args,
        boundRoot: checkoutRoot,
        temporaryDirectory: this.#confinement.temporaryDirectory,
        networkEgress: "none",
        allowFileReadStar: true,
        allowProcessExec: false,
        allowProcessFork: false,
        // cp/rm sit in /bin, whose parent is the filesystem root — the Git
        // launch's parent-directory grant cannot apply here.
        readRoots: [checkoutRoot, binaryDirectory, ...indexRoots],
        ...(writable && indexRoots.length ? { additionalWriteRoots: indexRoots } : {}),
        ...(extraRules.length === 0 ? {} : { extraRules }),
      });
      return await this.#dependencies.execFile(
        launch.command,
        launch.args,
        { ...createGitCommandEnvironment(process.env), ...launch.environment },
        signal,
      );
    });
  }

  /** A file tool's absolute path, probed where the platform keeps it. */
  async #fileToolExecutable(name: "cp" | "rm"): Promise<string | undefined> {
    for (const directory of ["/bin", "/usr/bin"]) {
      const candidate = join(directory, name);
      if (await this.#dependencies.pathExists(candidate)) return candidate;
    }
    return undefined;
  }

  async #run(
    args: readonly string[],
    parentSignal?: AbortSignal,
    environment?: Readonly<Record<string, string>>,
    executionPolicy?: ProviderExecutionPolicy,
    stdin?: string,
    beforeLaunch?: () => boolean,
    timeoutMs?: number,
  ): Promise<CommandResult> {
    return this.#confined(
      parentSignal,
      async (signal, withinDeadline) => {
        const checkoutRoot = args[0] === "-C" ? args[1] : undefined;
        if (checkoutRoot === undefined || !isAbsolute(checkoutRoot)) {
          return { exitCode: 1, stdout: "", stderr: "" };
        }
        if (this.#onServer) {
          if (executionPolicy === "plan") return PLAN_ON_SERVER;
          if (signal.aborted || beforeLaunch?.() === false || !withinDeadline())
            return { exitCode: 1, stdout: "", stderr: "" };
          return await this.#dependencies.execFile(
            "git",
            args,
            { ...createGitCommandEnvironment(process.env), ...environment },
            signal,
            stdin,
          );
        }
        const launch = prepareGitSeatbeltLaunch({
          confinement:
            executionPolicy === "plan"
              ? planGitMutationConfinement(this.#confinement.confinement)
              : this.#confinement.confinement,
          platform: this.#confinement.platform,
          gitExecutable: this.#confinement.gitExecutable,
          checkoutRoot,
          args,
          temporaryDirectory: this.#confinement.temporaryDirectory,
          networkEgress: this.#confinement.networkEgress,
          // Plan is read-only, so it must not receive the out-of-root write
          // grant either: `planGitMutationConfinement` clears `writeBoundRoot`,
          // but the launch's own appended rules would otherwise outrank it.
          writable: executionPolicy !== "plan",
        });
        if (signal.aborted || beforeLaunch?.() === false || !withinDeadline())
          return { exitCode: 1, stdout: "", stderr: "" };
        return await this.#dependencies.execFile(
          launch.command,
          launch.args,
          // The overlay is named by this port, never inherited, so widening it
          // cannot leak a caller's environment past the allowlist.
          { ...createGitCommandEnvironment(process.env), ...environment, ...launch.environment },
          signal,
          stdin,
        );
      },
      timeoutMs,
    );
  }
}

const PLAN_ON_SERVER: CommandResult = {
  exitCode: 1,
  stdout: "",
  stderr:
    "Plan access is read-only, and Octant cannot hold Git to that on a server, so nothing ran.",
};

type WorkingTreeCapture =
  | {
      readonly status: "captured";
      readonly snapshot: GitTreeSnapshot;
      readonly anchorId?: string;
    }
  | { readonly status: "failed" };

function planGitMutationConfinement(confinement: ProcessConfinementPort): ProcessConfinementPort {
  return {
    prepare: (input) =>
      confinement.prepare({
        ...input,
        writeBoundRoot: false,
        allowProcessExec: false,
        allowProcessFork: false,
      }),
  };
}

/**
 * The throwaway index a checkpoint stages into, kept inside the Git directory.
 * Each operation gets its own name: forked and ordinary threads can share one
 * checkout, so a fixed path would let concurrent checkpoints overwrite or
 * delete each other's scratch index.
 */
function splitNulPaths(output: string): ReadonlyArray<string> {
  return output.split("\0").filter((path) => path.length > 0);
}

function checkpointIndexName(): string {
  return `octant-checkpoint-index-${randomUUID()}`;
}

/**
 * Where one checkout's checkpoint anchors live, or `undefined` for an id this
 * port will not build a ref name from.
 *
 * Scoping by checkout is what makes removal safe to do wholesale: linked
 * worktrees of the same repository share one ref store, so a namespace shared
 * between them would let one checkout's cleanup prune another's restore points.
 * The id is required to be a host-generated UUID, which is both what every
 * caller has and already a valid Git ref component.
 */
export function checkpointRefNamespace(checkoutId: string): string | undefined {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(checkoutId)
    ? `refs/octant/checkpoints/${checkoutId}`
    : undefined;
}

/**
 * The two refs one capture owns, worktree tree first.
 *
 * Each capture gets its own pair rather than a ref named after the tree it
 * points at. Two checkpoints of an unchanged checkout record the identical
 * tree, and a shared ref would let releasing the newer one silently strip the
 * older one's only anchor.
 */
function checkpointRefNames(
  checkoutId: string,
  anchorId: string,
): readonly [string, string] | undefined {
  const namespace = checkpointRefNamespace(checkoutId);
  if (namespace === undefined || checkpointRefNamespace(anchorId) === undefined) return undefined;
  return [`${namespace}/${anchorId}/worktree`, `${namespace}/${anchorId}/index`];
}

/**
 * A branch name this port will hand to Git. Narrow on purpose: no leading dash,
 * no path traversal, and nothing that could be read as an option.
 */
function validBranchName(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 255 &&
    value.trim() === value &&
    !value.startsWith("-") &&
    !value.startsWith("/") &&
    !value.endsWith("/") &&
    !value.includes("..") &&
    !value.includes("//") &&
    /^[A-Za-z0-9._/-]+$/.test(value)
  );
}

function isObjectId(value: string): boolean {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}

/**
 * Git echoes a remote's URL in its errors, and a URL can carry a user name and
 * token (`https://user:token@host/...`). Octant never journals a secret value,
 * so everything Git says loses the userinfo before it is kept or shown.
 */
export function withoutUrlUserinfo(text: string): string {
  return text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, "$1");
}

/**
 * Git's stderr is the only legible account of why a mutation stopped: the
 * identity it could not find, the index it could not lock, the object it could
 * not read. Keep it bounded so a pathological command cannot turn the failure
 * into a memory or journal problem of its own.
 */
function failedMutation(stderr: string): GitMutationResult {
  const detail = withoutUrlUserinfo(stderr).trim();
  return detail === ""
    ? { status: "failed" }
    : { status: "failed", detail: detail.slice(0, 2_048) };
}

/**
 * A failure after the stash ran: the person is told where their work is in
 * the detail itself, because Git's stderr alone never mentions the stash.
 */
function stashedFailure(stderr: string, saved: string): GitMutationResult {
  const detail = withoutUrlUserinfo(stderr).trim();
  const text = detail === "" ? saved : `${saved}\n${detail}`;
  return { status: "failed", detail: text.slice(0, 2_048) };
}

/**
 * A failed push is a definite failure only when Git said the remote refused
 * it: a `[rejected]` or `[remote rejected]` porcelain line for the ref (a
 * non-fast-forward, a stale lease, a hook), or a remote that refused the
 * connection itself (credentials, a missing repository) before anything could
 * be sent. Anything else (a dropped connection, a `[remote failure]` the
 * remote never confirmed, a timeout, no output at all) may have landed, so it
 * is reported unconfirmed and settled later by reading the remote branch.
 */
/**
 * Git's `--porcelain` push writes each ref's status to stdout, not stderr:
 * `!` then `[rejected] (fetch first)` or `(non-fast-forward)` when the remote
 * branch moved, `[remote rejected] (<the remote's reason>)` when the remote
 * refused it. The host names the category on the detail's first line in its
 * own words, so a caller never has to read the remote's.
 */
function pushRefusalCategory(stdout: string): string | undefined {
  const status = /^!\t[^\t]*\t\[(rejected|remote rejected)\](?: \(([^)\n]*)\))?/m.exec(stdout);
  if (status === null) return undefined;
  if (status[1] === "remote rejected") return "push status: refused by the remote";
  return /^(?:fetch first|non-fast-forward)$/.test(status[2] ?? "")
    ? "push status: not a fast-forward"
    : "push status: rejected";
}

function failedPush(result: CommandResult): GitMutationResult {
  const category = pushRefusalCategory(result.stdout);
  if (category !== undefined) return failedMutation(`${category}\n${result.stderr}`);
  const refused =
    /Authentication failed|Permission denied|could not read (?:Username|Password)|The requested URL returned error: 40[134]|Repository not found|does not appear to be a git repository/i.test(
      result.stderr,
    );
  if (refused) return failedMutation(result.stderr);
  const detail = withoutUrlUserinfo(result.stderr).trim();
  return detail === ""
    ? { status: "failed", unconfirmed: true }
    : { status: "failed", detail: detail.slice(0, 2_048), unconfirmed: true };
}

/**
 * Whether `git worktree list` holds `branch` checked out anywhere but
 * `checkoutRoot`. Porcelain blocks read `worktree <path>` then `branch
 * refs/heads/<name>`; a detached entry has no branch line and cannot hold it.
 */
function worktreeHoldsBranchElsewhere(
  porcelain: string,
  checkoutRoot: string,
  branch: string,
): boolean {
  // Git reports canonical worktree paths; the caller's root may still carry a
  // symlinked prefix (macOS /var resolves to /private/var), so both sides are
  // resolved before "elsewhere" is decided.
  const ownRoot = canonicalPath(checkoutRoot);
  const wanted = `branch refs/heads/${branch}`;
  let path: string | undefined;
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
    else if (line === wanted && path !== undefined && canonicalPath(path) !== ownRoot) return true;
    else if (line === "") path = undefined;
  }
  return false;
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function validPaths(paths: readonly string[]): boolean {
  return (
    paths.length > 0 &&
    new Set(paths).size === paths.length &&
    paths.every(
      (path) =>
        path.length > 0 &&
        path.length <= 4_096 &&
        !isAbsolute(path) &&
        !path.includes("\0") &&
        !path.includes("\\") &&
        !path.split("/").some((part) => part === "" || part === "." || part === "..") &&
        !path.startsWith("-"),
    )
  );
}

function validMessage(message: string): boolean {
  return (
    message.trim().length > 0 &&
    Buffer.byteLength(message, "utf8") <= 64 * 1024 &&
    !message.includes("\0")
  );
}

function validBranchRef(ref: string): boolean {
  return (
    /^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) &&
    !ref.includes("..") &&
    !ref.includes("//") &&
    !ref.endsWith("/") &&
    !ref.includes("@{")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A path Git would otherwise read as pathspec magic. An untracked folder named
 * `:build` was checked as `build`, so a nested repository inside it was taken
 * for ignored and missed. `./` keeps the name literal; `check-ignore` echoes
 * the path it was given, so callers strip the prefix again.
 */
function asPlainPath(path: string): string {
  return path.startsWith(":") ? `./${path}` : path;
}

function indexedAncestors(path: string, indexed: ReadonlySet<string>): ReadonlyArray<string> {
  const matched: string[] = [];
  let slash = path.indexOf("/");
  while (slash !== -1) {
    const prefix = path.slice(0, slash);
    if (indexed.has(prefix)) matched.push(prefix);
    slash = path.indexOf("/", slash + 1);
  }
  return matched;
}
