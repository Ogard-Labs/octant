import { execFile as nodeExecFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createGitCommandEnvironment, createHostGitEnvironment } from "../gitEnvironmentPort";
import {
  createGitSeatbeltConfinement,
  prepareGitSeatbeltLaunch,
  type GitSeatbeltPortOptions,
} from "../process/gitSeatbeltLaunch";
import { ProcessConfinementError } from "../process/seatbeltProfile";

interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface StackRebaseGitDependencies {
  readonly execFile: (
    file: string,
    args: readonly string[],
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
}

const liveDependencies: StackRebaseGitDependencies = {
  execFile: (file, args, environment, signal) =>
    new Promise((resolve) => {
      nodeExecFile(
        file,
        [...args],
        { encoding: "utf8", env: environment, shell: false, signal, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) =>
          resolve({
            exitCode: error === null ? 0 : typeof error.code === "number" ? error.code : 1,
            stdout,
            stderr,
          }),
      );
    }),
};

/** Each Git command of a stack rebase stops after this long (maintainer decision, 2026-12-07). */
export const STACK_REBASE_COMMAND_TIMEOUT_MS = 2 * 60 * 1000;

/** Conflicting paths a refused rebase names at most. */
export const STACK_REBASE_CONFLICT_PATHS = 20;

export interface StackRebaseLayer {
  readonly number: number;
  readonly branch: string;
  readonly headSha: string;
  /** A remote name or URL the head is fetched from and pushed to. */
  readonly repository: string;
}

export type StackRebaseGitResult =
  | { readonly status: "stale"; readonly number: number; readonly baseTip?: string }
  | { readonly status: "up-to-date"; readonly baseTip: string }
  | {
      readonly status: "conflict";
      readonly number: number;
      readonly paths: ReadonlyArray<string>;
      readonly baseTip: string;
    }
  | {
      readonly status: "rebased";
      readonly baseTip: string;
      readonly layers: ReadonlyArray<StackRebaseMovedLayer>;
      readonly divergedBranches: ReadonlyArray<string>;
    }
  | {
      readonly status: "push-refused";
      readonly baseTip: string;
      readonly layers: ReadonlyArray<StackRebaseMovedLayer>;
      readonly moved: ReadonlyArray<number>;
    }
  | { readonly status: "failed"; readonly baseTip?: string };

export interface StackRebaseMovedLayer {
  readonly number: number;
  readonly oldHead: string;
  readonly newHead: string;
}

/** A host-supplied committer for confined Git, which reads no global configuration. */
export type StackRebaseCommitter = () =>
  | { readonly name?: string; readonly email?: string }
  | undefined;

/**
 * Rebases a stack outside every thread checkout. The base and each head are
 * fetched into temporary `refs/octant/stack-rebase/<id>/…` refs, each layer
 * is rebased onto the one below in a scratch worktree the host owns, and each
 * repository the heads live in gets one atomic push whose every ref carries a
 * lease on the head that was read. The scratch worktree and the refs are
 * removed in every outcome. Repository hooks do not run: the rebase is the
 * host's act, not a command the person typed in the repository.
 */
export class StackRebaseGitPort {
  readonly #dependencies: StackRebaseGitDependencies;
  readonly #scratchRoot: string;
  readonly #commandTimeoutMs: number;
  readonly #confinement: ReturnType<typeof createGitSeatbeltConfinement>;
  readonly #committer: StackRebaseCommitter | undefined;
  readonly #onServer: boolean;

  constructor(
    options: {
      /** A host-owned folder the scratch worktrees are made in. */
      readonly scratchRoot: string;
      readonly commandTimeoutMs?: number;
      readonly committer?: StackRebaseCommitter;
      /** No OS confinement exists on a server; confined Git runs as plain Git there, as every other mutation does. */
      readonly onServer?: boolean;
    } & GitSeatbeltPortOptions,
    dependencies: StackRebaseGitDependencies = liveDependencies,
  ) {
    this.#dependencies = dependencies;
    this.#scratchRoot = options.scratchRoot;
    this.#commandTimeoutMs = options.commandTimeoutMs ?? STACK_REBASE_COMMAND_TIMEOUT_MS;
    this.#confinement = createGitSeatbeltConfinement(options);
    this.#committer = options.committer;
    this.#onServer = options.onServer === true;
  }

  /** The repository's remotes and their fetch URLs, read without the network. */
  async remotes(
    repositoryRoot: string,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<{ readonly name: string; readonly url: string }>> {
    const result = await this.#git(
      "host",
      repositoryRoot,
      ["config", "--get-regexp", "^remote\\..*\\.url$"],
      signal,
      [],
    );
    if (result.exitCode !== 0) return [];
    return result.stdout.split("\n").flatMap((line) => {
      const match = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [{ name: match[1], url: match[2] }];
    });
  }

  async rebase(
    input: {
      readonly repositoryRoot: string;
      readonly git: "host" | "confined";
      /** Remote name or URL of the base repository, which is pushed first. */
      readonly baseRepository: string;
      readonly baseBranch: string;
      readonly layers: ReadonlyArray<StackRebaseLayer>;
    },
    signal: AbortSignal,
  ): Promise<StackRebaseGitResult> {
    const id = randomUUID();
    const refPrefix = `refs/octant/stack-rebase/${id}`;
    const scratch = join(this.#scratchRoot, id);
    const commonDirectory = await this.#commonDirectory(input.repositoryRoot, signal);
    if (commonDirectory === undefined) return { status: "failed" };
    const writeRoots = [this.#scratchRoot, commonDirectory];
    const run = (cwd: string, args: ReadonlyArray<string>) =>
      this.#git(input.git, cwd, args, signal, writeRoots);
    try {
      await mkdir(this.#scratchRoot, { recursive: true });
      // Fetch the base and every head into this run's own refs, one fetch per
      // repository, so nothing the person's own refs hold is moved.
      const sources = new Map<string, string[]>();
      const add = (repository: string, refspec: string) =>
        sources.set(repository, [...(sources.get(repository) ?? []), refspec]);
      add(input.baseRepository, `+refs/heads/${input.baseBranch}:${refPrefix}/base`);
      for (const layer of input.layers) {
        add(layer.repository, `+refs/heads/${layer.branch}:${refPrefix}/${String(layer.number)}`);
      }
      for (const [repository, refspecs] of sources) {
        const fetched = await run(input.repositoryRoot, [
          "fetch",
          "--quiet",
          "--no-tags",
          "--no-recurse-submodules",
          "--no-write-fetch-head",
          "--",
          repository,
          ...refspecs,
        ]);
        if (fetched.exitCode !== 0) return { status: "failed" };
      }
      const baseTip = await this.#revParse(run, input.repositoryRoot, `${refPrefix}/base`);
      if (baseTip === undefined) return { status: "failed" };
      for (const layer of input.layers) {
        const fetchedHead = await this.#revParse(
          run,
          input.repositoryRoot,
          `${refPrefix}/${String(layer.number)}`,
        );
        if (fetchedHead === undefined) return { status: "failed", baseTip };
        if (fetchedHead.toLowerCase() !== layer.headSha.toLowerCase())
          return { status: "stale", number: layer.number, baseTip };
      }

      const added = await run(input.repositoryRoot, [
        "worktree",
        "add",
        "--detach",
        "--quiet",
        scratch,
        baseTip,
      ]);
      if (added.exitCode !== 0) return { status: "failed", baseTip };

      const moved: StackRebaseMovedLayer[] = [];
      let newParent = baseTip;
      let oldParent: string | undefined;
      for (const layer of input.layers) {
        // `rebase.updateRefs` in the person's configuration would move their
        // own local branches that point into the rebased range; only the
        // pushed refs may change.
        const rebased = await run(scratch, [
          "-c",
          "rebase.updateRefs=false",
          "rebase",
          "--quiet",
          "--no-autostash",
          "--onto",
          newParent,
          oldParent ?? baseTip,
          layer.headSha,
        ]);
        if (rebased.exitCode !== 0) {
          const unmerged = await run(scratch, ["diff", "--name-only", "--diff-filter=U", "-z"]);
          await run(scratch, ["rebase", "--abort"]);
          const paths = unmerged.stdout
            .split("\0")
            .filter((path) => path.length > 0)
            .slice(0, STACK_REBASE_CONFLICT_PATHS);
          // A rebase that stopped with no unmerged path failed for another
          // reason, and is not reported as a conflict.
          return paths.length === 0
            ? { status: "failed", baseTip }
            : { status: "conflict", number: layer.number, paths, baseTip };
        }
        const newHead = await this.#revParse(run, scratch, "HEAD");
        if (newHead === undefined) return { status: "failed", baseTip };
        moved.push({ number: layer.number, oldHead: layer.headSha, newHead });
        oldParent = layer.headSha;
        newParent = newHead;
      }
      if (moved.every((layer) => layer.oldHead === layer.newHead))
        return { status: "up-to-date", baseTip };

      // One atomic push per repository, the base repository first: within a
      // repository every layer moves or none, each leased on the head read.
      const order = [
        input.baseRepository,
        ...new Set(
          input.layers
            .map((layer) => layer.repository)
            .filter((repository) => repository !== input.baseRepository),
        ),
      ];
      const pushed: number[] = [];
      for (const repository of order) {
        const changed = input.layers.filter((layer) => {
          const result = moved.find((entry) => entry.number === layer.number);
          return (
            layer.repository === repository &&
            result !== undefined &&
            result.newHead !== result.oldHead
          );
        });
        if (changed.length === 0) continue;
        const leases = changed.map(
          (layer) => `--force-with-lease=refs/heads/${layer.branch}:${layer.headSha}`,
        );
        const refspecs = changed.map((layer) => {
          const result = moved.find((entry) => entry.number === layer.number);
          return `${result?.newHead ?? layer.headSha}:refs/heads/${layer.branch}`;
        });
        const push = await run(input.repositoryRoot, [
          "push",
          "--atomic",
          "--porcelain",
          "--no-verify",
          ...leases,
          "--",
          repository,
          ...refspecs,
        ]);
        if (push.exitCode !== 0)
          return { status: "push-refused", baseTip, layers: moved, moved: pushed };
        pushed.push(...changed.map((layer) => layer.number));
      }
      return {
        status: "rebased",
        baseTip,
        layers: moved,
        divergedBranches: await this.#checkedOutBranches(
          run,
          input.repositoryRoot,
          scratch,
          input.layers
            .filter((layer) => pushed.includes(layer.number))
            .map((layer) => layer.branch),
        ),
      };
    } finally {
      await this.#cleanUp(input.git, input.repositoryRoot, scratch, refPrefix, writeRoots);
    }
  }

  async #checkedOutBranches(
    run: (cwd: string, args: ReadonlyArray<string>) => Promise<CommandResult>,
    repositoryRoot: string,
    scratch: string,
    branches: ReadonlyArray<string>,
  ): Promise<ReadonlyArray<string>> {
    const listed = await run(repositoryRoot, ["worktree", "list", "--porcelain"]);
    if (listed.exitCode !== 0) return [];
    const held = new Set<string>();
    let path: string | undefined;
    for (const line of listed.stdout.split("\n")) {
      if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
      if (line.startsWith("branch refs/heads/") && path !== undefined && !path.startsWith(scratch))
        held.add(line.slice("branch refs/heads/".length));
    }
    return branches.filter((branch) => held.has(branch));
  }

  async #cleanUp(
    git: "host" | "confined",
    repositoryRoot: string,
    scratch: string,
    refPrefix: string,
    writeRoots: ReadonlyArray<string>,
  ): Promise<void> {
    // Cleanup runs even after the caller gave up, under its own deadline.
    const signal = new AbortController().signal;
    const run = (cwd: string, args: ReadonlyArray<string>) =>
      this.#git(git, cwd, args, signal, writeRoots);
    await run(repositoryRoot, ["worktree", "remove", "--force", scratch]);
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
    await run(repositoryRoot, ["worktree", "prune"]);
    const refs = await run(repositoryRoot, ["for-each-ref", "--format=%(refname)", refPrefix]);
    for (const ref of refs.stdout.split("\n").filter((line) => line.startsWith(`${refPrefix}/`))) {
      await run(repositoryRoot, ["update-ref", "-d", ref]);
    }
  }

  async #commonDirectory(root: string, signal: AbortSignal): Promise<string | undefined> {
    const result = await this.#git(
      "host",
      root,
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      signal,
      [],
    );
    const path = result.stdout.trim();
    return result.exitCode === 0 && path.startsWith("/") ? path : undefined;
  }

  async #revParse(
    run: (cwd: string, args: ReadonlyArray<string>) => Promise<CommandResult>,
    cwd: string,
    revision: string,
  ): Promise<string | undefined> {
    const result = await run(cwd, ["rev-parse", "--verify", "--quiet", `${revision}^{commit}`]);
    const oid = result.stdout.trim();
    return result.exitCode === 0 && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(oid) ? oid : undefined;
  }

  /**
   * One Git command, stopped after the per-command limit. Host Git keeps the
   * person's configuration and credentials with prompts off; confined Git
   * runs under the launch every other mutation uses, writing only in the
   * repository's Git directory and the scratch folder.
   */
  async #git(
    git: "host" | "confined",
    cwd: string,
    args: ReadonlyArray<string>,
    parent: AbortSignal,
    writeRoots: ReadonlyArray<string>,
  ): Promise<CommandResult> {
    const timeout = AbortSignal.timeout(this.#commandTimeoutMs);
    const signal = AbortSignal.any([parent, timeout]);
    if (signal.aborted) return { exitCode: 1, stdout: "", stderr: "" };
    const full = ["-c", "core.hooksPath=/dev/null", "-C", cwd, ...args];
    try {
      if (git === "host") {
        return await this.#dependencies.execFile(
          "git",
          full,
          createHostGitEnvironment(process.env),
          signal,
        );
      }
      const committer = this.#committer?.();
      const identity = {
        ...(committer?.name === undefined
          ? {}
          : { GIT_COMMITTER_NAME: committer.name, GIT_AUTHOR_NAME: committer.name }),
        ...(committer?.email === undefined
          ? {}
          : { GIT_COMMITTER_EMAIL: committer.email, GIT_AUTHOR_EMAIL: committer.email }),
      };
      if (this.#onServer) {
        return await this.#dependencies.execFile(
          "git",
          full,
          { ...createGitCommandEnvironment(process.env), ...identity },
          signal,
        );
      }
      const launch = prepareGitSeatbeltLaunch({
        confinement: this.#confinement.confinement,
        platform: this.#confinement.platform,
        gitExecutable: this.#confinement.gitExecutable,
        checkoutRoot: cwd,
        args: ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args],
        temporaryDirectory: this.#confinement.temporaryDirectory,
        networkEgress: this.#confinement.networkEgress,
        writable: true,
        additionalWriteRoots: writeRoots,
      });
      return await this.#dependencies.execFile(
        launch.command,
        launch.args,
        { ...createGitCommandEnvironment(process.env), ...identity, ...launch.environment },
        signal,
      );
    } catch (error) {
      // A launch the confinement refuses runs nothing; any other throw is a
      // failed command too, and the caller reports the rebase as failed.
      if (error instanceof ProcessConfinementError) return { exitCode: 1, stdout: "", stderr: "" };
      throw error;
    }
  }
}
