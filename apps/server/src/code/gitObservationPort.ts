import { trackSandboxChild, sandboxToolPolicy } from "../process/sandboxRuntimePolicy";
import { isUtf8 } from "node:buffer";
import { execFile as nodeExecFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, realpath, readlink, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, sep } from "node:path";
import { decodeCodeRelativePath } from "@octant/contracts/checkout-threads";
import { MAX_CHECKOUT_TURN_CHANGED_PATHS } from "@octant/contracts/code-operations";
import { folderContainsPath, type BranchIntegrationStep } from "@octant/domain";
import { createGitCommandEnvironment } from "../gitEnvironmentPort";
import {
  createGitSeatbeltConfinement,
  prepareGitSeatbeltLaunch,
  type GitSeatbeltPortOptions,
} from "../process/gitSeatbeltLaunch";
import { ProcessConfinementError } from "../process/seatbeltProfile";

export const DEFAULT_MAX_GIT_DIFF_BYTES = 256 * 1024;
const MAX_OBSERVED_REMOTES = 32;

export interface GitStatusEntry {
  readonly path: string;
  readonly originalPath?: string;
  readonly index: string;
  readonly worktree: string;
}

/** Host-only rehearsal of one choice for conflicting hunks at one step. */
export interface GitConflictResolution {
  readonly step: number;
  readonly favor: "ours" | "theirs";
}

/**
 * A checkout that has no commits yet still has a HEAD: it points at a branch
 * that does not exist. That branch has a name but no object, so an unborn head
 * carries no oid rather than a placeholder one.
 */
export type GitObservedHead =
  | { readonly kind: "branch"; readonly name: string; readonly oid: string }
  | { readonly kind: "detached"; readonly oid: string }
  | { readonly kind: "unborn"; readonly name: string };

export interface GitObservation {
  readonly status: "ready";
  readonly checkoutRoot: string;
  readonly head: GitObservedHead;
  readonly statusEntries: readonly GitStatusEntry[];
  readonly changedPaths: readonly string[];
  readonly insertions: number;
  readonly deletions: number;
  readonly stagedSummary: readonly GitStatusEntry[];
  readonly diff: {
    readonly text: string;
    readonly byteLength: number;
    readonly truncated: boolean;
  };
  readonly remotes: readonly {
    readonly name: string;
    readonly fetchUrl: string;
    readonly pushUrl: string;
    /** True only when Git's URL contained userinfo that was redacted. */
    readonly credentialed?: boolean;
  }[];
  readonly upstream: {
    readonly remote: string;
    readonly mergeRef: string;
  } | null;
  readonly worktrees: readonly {
    readonly path: string;
    readonly head: string | null;
    readonly branch: string | null;
    readonly detached: boolean;
    readonly bare: boolean;
    readonly locked: boolean;
    readonly prunable: boolean;
  }[];
  readonly stateToken: string;
}

export type GitObservationResult =
  | GitObservation
  | { readonly status: "unavailable" }
  | { readonly status: "failed" };

export type GitCommittedTextResult =
  | { readonly status: "found"; readonly path: string; readonly text: string }
  | { readonly status: "absent" }
  | { readonly status: "no-ref" }
  | { readonly status: "unavailable" };

/** One named slice of a checkout's changes: the paths in it, and its diff. */
export type GitScopedDiffResult =
  | {
      readonly status: "ready";
      readonly paths: readonly string[];
      readonly diff: GitObservation["diff"];
    }
  | { readonly status: "unavailable" };

/**
 * How a run's branch stands against the branch it targets. `mergeability` is
 * what Git said, never what the caller hoped.
 */
export type GitBranchComparisonResult =
  | {
      readonly status: "ready";
      readonly head: string;
      readonly base?: string;
      readonly ahead: number;
      readonly behind: number;
      readonly mergeability: "clean" | "conflicts" | "nothing-to-merge" | "unknown";
    }
  | { readonly status: "unavailable" };

/**
 * Local-only observation of whether a checkout sits on a named branch with
 * unpushed commits relative to its configured remote tracking upstream.
 */
export type GitBranchAheadResult =
  | {
      readonly status: "ahead";
      readonly branch: string;
      readonly upstream: string;
      readonly commitsAhead: number;
    }
  | { readonly status: "none" }
  | { readonly status: "unavailable" };

/**
 * A revision this port will pass to Git. Deliberately narrow: branch names,
 * remote-tracking names, and object IDs, with nothing that could be read as an
 * option or a path.
 */
function validRevision(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 512 &&
    value.trim() === value &&
    !value.startsWith("-") &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !value.includes("..") &&
    !value.endsWith("/")
  );
}

/** How a diff is read. `-w` is Git's own whitespace-ignoring comparison. */
export interface GitDiffOptions {
  readonly ignoreWhitespace?: boolean;
  readonly diffPaths?: ReadonlyArray<string>;
}

function whitespaceArguments(options: GitDiffOptions): readonly string[] {
  return options.ignoreWhitespace === true ? ["-w"] : [];
}

interface CommandResult {
  /** -1 means the process did not return a Git exit code. Git uses 1 for conflicts. */
  readonly exitCode: number;
  readonly stdout: string;
  /** Only a bounded patch can use a prefix. Listings must always be complete. */
  readonly truncatedStdout?: string;
  readonly utf8Valid?: boolean;
  /** Preserve the original blob bytes for strict decoding and object verification. */
  readonly blobBytes?: Uint8Array;
}

function incompleteOutput(result: CommandResult): boolean {
  return result.truncatedStdout !== undefined || result.utf8Valid === false;
}

export interface GitObservationDependencies {
  readonly realpath: (path: string) => Promise<string>;
  readonly execFile: (
    file: string,
    args: readonly string[],
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
}

const liveDependencies: GitObservationDependencies = {
  realpath,
  execFile: (file, args, environment, signal) =>
    new Promise((resolve) => {
      const child = nodeExecFile(
        file,
        [...args],
        {
          encoding: "buffer",
          env: environment,
          shell: false,
          signal,
          maxBuffer: 2 * 1024 * 1024,
        },
        (error, stdout) => {
          const text = stdout.toString("utf8");
          resolve({
            exitCode: error && typeof error.code === "number" ? error.code : error ? -1 : 0,
            stdout: text,
            ...(error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" &&
            error.message.startsWith("stdout")
              ? { truncatedStdout: text }
              : {}),
            utf8Valid: isUtf8(stdout),
            ...(args.includes("cat-file") ? { blobBytes: stdout } : {}),
          });
        },
      );
      trackSandboxChild(sandboxToolPolicy(), child);
    }),
};

export class GitObservationPort {
  readonly #dependencies: GitObservationDependencies;
  readonly #maxDiffBytes: number;
  readonly #commandTimeoutMs: number;
  readonly #confinement: ReturnType<typeof createGitSeatbeltConfinement>;
  readonly #onServer: boolean;

  constructor(
    options: {
      readonly maxDiffBytes?: number;
      readonly commandTimeoutMs?: number;
      /**
       * The checkout is a server Project's folder and `dependencies` reach the
       * server: Git runs there as it is, with no launch prepared or path read
       * on this host. Canonical: docs/design/server-projects.md § Panels.
       */
      readonly onServer?: boolean;
    } & GitSeatbeltPortOptions = {},
    dependencies: GitObservationDependencies = liveDependencies,
  ) {
    this.#dependencies = dependencies;
    this.#maxDiffBytes = options.maxDiffBytes ?? DEFAULT_MAX_GIT_DIFF_BYTES;
    this.#commandTimeoutMs = options.commandTimeoutMs ?? 5_000;
    this.#confinement = createGitSeatbeltConfinement(options);
    this.#onServer = options.onServer === true;
  }

  /**
   * Read only the sanitized Git remotes needed for a credential-free
   * repository identity. Status, diff, branch, and worktree facts stay on the
   * full observation path so Project bootstrap does not eagerly collect them.
   */
  async observeRemotes(
    root: string,
    signal?: AbortSignal,
  ): Promise<GitObservation["remotes"] | undefined> {
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(root);
    } catch {
      return undefined;
    }
    const run = (args: readonly string[]) => this.#run(["-C", checkoutRoot, ...args], signal);
    try {
      const top = await run(["rev-parse", "--show-toplevel"]);
      const topPath = top.stdout.trim();
      if (top.exitCode !== 0 || topPath.length === 0) return undefined;
      if ((await this.#dependencies.realpath(topPath)) !== checkoutRoot) return undefined;
      return await readRemotes(run);
    } catch {
      return undefined;
    }
  }

  /** A working directory can belong to a checkout we already observed.
   * Run the probe inside that checkout's read grant. An intervening nested
   * repository must never inherit the outer checkout's state token. */
  async coveredByCheckout(
    folder: string,
    observedRoots: ReadonlyArray<string>,
    signal?: AbortSignal,
  ): Promise<boolean> {
    try {
      const directory = await this.#dependencies.realpath(folder);
      const root = observedRoots
        .filter((candidate) => candidate !== directory && folderContainsPath(candidate, directory))
        .sort((a, b) => b.length - a.length)[0];
      if (root === undefined) return false;
      const top = await this.#run(
        ["-C", root, "-C", directory, "rev-parse", "--show-toplevel"],
        signal,
      );
      return (
        top.exitCode === 0 &&
        top.stdout.trim() !== "" &&
        (await this.#dependencies.realpath(top.stdout.trim())) === root
      );
    } catch {
      return false;
    }
  }

  async observe(
    root: string,
    signal?: AbortSignal,
    options: GitDiffOptions & { readonly untrackedFiles?: "normal" | "all" } = {},
  ): Promise<GitObservationResult> {
    if (!Number.isSafeInteger(this.#maxDiffBytes) || this.#maxDiffBytes < 1)
      return { status: "failed" };
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(root);
    } catch {
      return { status: "unavailable" };
    }
    const run = (args: readonly string[]) => this.#run(["-C", checkoutRoot, ...args], signal);
    try {
      const top = await run(["rev-parse", "--show-toplevel"]);
      if (
        top.exitCode !== 0 ||
        (await this.#dependencies.realpath(top.stdout.trim())) !== checkoutRoot
      )
        return { status: "unavailable" };
      const headResult = await run(["rev-parse", "--verify", "HEAD"]);
      const resolvedOid =
        headResult.exitCode === 0 &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(headResult.stdout.trim())
          ? headResult.stdout.trim()
          : undefined;
      if (headResult.exitCode === 0 && resolvedOid === undefined) return { status: "failed" };
      const symbolic = await run(["symbolic-ref", "--quiet", "--short", "HEAD"]);
      const branchName =
        symbolic.exitCode === 0 && symbolic.stdout.trim() ? symbolic.stdout.trim() : undefined;
      if (branchName === undefined && symbolic.exitCode !== 1) return { status: "failed" };
      // HEAD not resolving means the branch has no commits yet. That is an
      // observable checkout state, not a failure — but only when HEAD names a
      // branch, because a detached HEAD without an object is broken.
      if (resolvedOid === undefined && branchName === undefined) return { status: "failed" };
      let head: GitObservedHead;
      if (resolvedOid === undefined) {
        if (branchName === undefined) return { status: "failed" };
        head = { kind: "unborn", name: branchName };
      } else if (branchName === undefined) {
        head = { kind: "detached", oid: resolvedOid };
      } else {
        head = { kind: "branch", name: branchName, oid: resolvedOid };
      }
      const statusResult = await run([
        "status",
        "--porcelain=v1",
        "-z",
        `--untracked-files=${options.untrackedFiles ?? "normal"}`,
      ]);
      if (statusResult.exitCode !== 0) return { status: "failed" };
      const statusEntries = parseStatus(statusResult.stdout);
      if (!statusEntries) return { status: "failed" };
      // An unborn head has no commit to diff against, so the empty tree stands
      // in for one. It has to be a baseline rather than `--cached`, or a file
      // that was staged and then edited again would show the pane its staged
      // version while `git diff HEAD` on any other branch reaches the working
      // tree. `hash-object` is asked for the empty tree rather than the value
      // hardcoded, so a repository on a different hash algorithm still works.
      let baseline = "HEAD";
      if (head.kind === "unborn") {
        const empty = await run(["hash-object", "-t", "tree", "/dev/null"]);
        const emptyTree = empty.stdout.trim();
        if (empty.exitCode !== 0 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(emptyTree))
          return { status: "failed" };
        baseline = emptyTree;
      }
      const diffBase = ["diff", "--no-ext-diff", "--no-color"];
      let patch: ReturnType<typeof parsePatchWithNumstat>;
      // One process and one worktree scan produce both views on Windows.
      // Path and whitespace filters apply only to the visible patch.
      if (
        !this.#onServer &&
        this.#confinement.platform === "win32" &&
        options.ignoreWhitespace !== true &&
        options.diffPaths === undefined
      ) {
        const combined = await run([...diffBase, "--numstat", "--patch", "-z", baseline, "--"]);
        if (combined.exitCode === 0) patch = parsePatchWithNumstat(combined.stdout);
      }
      if (patch === undefined) {
        // Separate reads also handle a patch and summary that exceed the
        // command's output buffer only when returned together.
        const diff = await run([
          ...(options.diffPaths === undefined ? [] : ["--literal-pathspecs"]),
          ...diffBase,
          ...whitespaceArguments(options),
          baseline,
          "--",
          ...(options.diffPaths ?? []),
        ]);
        const text = diff.exitCode === 0 ? diff.stdout : diff.truncatedStdout;
        if (
          text === undefined ||
          (diff.exitCode !== 0 && Buffer.byteLength(text) <= this.#maxDiffBytes)
        )
          return { status: "failed" };
        const numstat = await run([...diffBase, "--numstat", "-z", baseline, "--"]);
        if (numstat.exitCode !== 0) return { status: "failed" };
        const counts = parseNumstat(numstat.stdout);
        if (counts === undefined) return { status: "failed" };
        patch = { text, counts };
      }
      const diff = boundUtf8(patch.text, this.#maxDiffBytes);
      const lineCounts = patch.counts;
      const remotes = await readRemotes(run);
      if (remotes === undefined) return { status: "failed" };
      let upstream: GitObservation["upstream"] = null;
      if (head.kind !== "detached") {
        const remote = await run(["config", "--get", `branch.${head.name}.remote`]);
        const merge = await run(["config", "--get", `branch.${head.name}.merge`]);
        if (remote.exitCode === 0 && merge.exitCode === 0)
          upstream = {
            remote: remote.stdout.trim(),
            mergeRef: merge.stdout.trim(),
          };
        else if (![1, 5].includes(remote.exitCode) || ![1, 5].includes(merge.exitCode))
          return { status: "failed" };
      }
      const worktreeResult = await run(["worktree", "list", "--porcelain", "-z"]);
      if (worktreeResult.exitCode !== 0) return { status: "failed" };
      const worktrees = parseWorktrees(worktreeResult.stdout);
      if (!worktrees) return { status: "failed" };
      const changedPaths = [
        ...new Set(
          statusEntries.flatMap((entry) =>
            entry.originalPath ? [entry.path, entry.originalPath] : [entry.path],
          ),
        ),
      ].sort();
      const contentObjects = await readContentObjects(
        run,
        this.#onServer ? undefined : checkoutRoot,
        changedPaths,
      );
      const stagedSummary = statusEntries.filter(
        (entry) => entry.index !== " " && entry.index !== "?",
      );
      const stateToken = createHash("sha256")
        .update(
          JSON.stringify({
            head,
            statusEntries,
            contentObjects,
            remotes,
            upstream,
            worktrees,
          }),
        )
        .digest("hex");
      return {
        status: "ready",
        checkoutRoot,
        head,
        statusEntries,
        changedPaths,
        insertions: lineCounts.insertions,
        deletions: lineCounts.deletions,
        stagedSummary,
        diff,
        remotes,
        upstream,
        worktrees,
        stateToken,
      };
    } catch {
      return signal?.aborted ? { status: "unavailable" } : { status: "failed" };
    }
  }

  /**
   * Read one named slice of the checkout's changes.
   *
   * `observe` reports the working tree against HEAD, which is the right answer
   * for a diff pane and the wrong one for anything that describes a specific
   * set of changes: a commit describes what is staged, and a pull request
   * describes what the branch committed. Both are read-only; the scope names
   * which question is being asked rather than leaving the caller to reinterpret
   * a single diff.
   */
  async readDiff(
    input: {
      readonly checkoutRoot: string;
      readonly scope:
        | { readonly kind: "staged" }
        | { readonly kind: "unstaged" }
        | { readonly kind: "branch"; readonly baseRef: string; readonly headOid?: string };
      readonly ignoreWhitespace?: boolean;
      /** Exact native bytes/header identities for hunk mutation; never whitespace-normalized. */
      readonly canonicalHunks?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitScopedDiffResult> {
    if (
      input.scope.kind === "branch" &&
      input.scope.headOid !== undefined &&
      !GIT_OBJECT_ID.test(input.scope.headOid)
    )
      return { status: "unavailable" };
    if (input.canonicalHunks === true && input.ignoreWhitespace === true)
      return { status: "unavailable" };
    if (!Number.isSafeInteger(this.#maxDiffBytes) || this.#maxDiffBytes < 1)
      return { status: "unavailable" };
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(input.checkoutRoot);
    } catch {
      return { status: "unavailable" };
    }
    // `A...B` is what the branch changed since it diverged, not what has since
    // happened on the base — a plain two-dot diff would describe other people's
    // work as this pull request's.
    const revisions =
      input.scope.kind === "staged"
        ? ["--cached"]
        : input.scope.kind === "unstaged"
          ? []
          : [`${input.scope.baseRef}...${input.scope.headOid ?? "HEAD"}`];
    const run = (args: readonly string[]) => this.#run(["-C", checkoutRoot, ...args], signal);
    try {
      const base = [
        ...(input.canonicalHunks === true ? ["-c", "core.quotePath=false"] : []),
        "diff",
        "--no-ext-diff",
        "--no-color",
        ...(input.canonicalHunks === true
          ? ["--no-textconv", "--full-index", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"]
          : []),
        ...whitespaceArguments(input),
        ...revisions,
      ];
      const names = await run([
        ...base,
        "--name-only",
        ...(input.canonicalHunks === true ? ["-z"] : []),
        "--",
      ]);
      if (names.exitCode !== 0) return { status: "unavailable" };
      const text = await run([...base, "--"]);
      if (
        text.exitCode !== 0 ||
        (input.canonicalHunks === true && (text.utf8Valid !== true || names.utf8Valid !== true))
      )
        return { status: "unavailable" };
      return {
        status: "ready",
        paths: names.stdout
          .split(input.canonicalHunks === true ? "\0" : "\n")
          .filter((path) => path.length > 0),
        diff: boundUtf8(text.stdout, this.#maxDiffBytes),
      };
    } catch {
      return { status: "unavailable" };
    }
  }

  /** Walk the resolved tree by object id. A missing object in a partial clone
   * must never cause Git to contact the promisor remote. */
  async readCommittedTextFile(
    input: {
      readonly checkoutRoot: string;
      readonly ref: string;
      readonly paths: readonly string[];
      readonly maxBytes: number;
    },
    signal?: AbortSignal,
  ): Promise<GitCommittedTextResult> {
    const { ref, maxBytes } = input;
    if (!validRevision(ref) || !Number.isSafeInteger(maxBytes) || maxBytes < 0 || this.#onServer)
      return { status: "unavailable" };
    try {
      const root = await this.#dependencies.realpath(input.checkoutRoot);
      const run = (...args: string[]) =>
        this.#run(["-C", root, "--no-replace-objects", ...args], signal, { localOnly: true });
      // Even a fully qualified missing ref can be guessed as a tag or branch
      // called "refs/remotes/…". Pin the exact ref before peeling its tree.
      let revision = ref;
      if (ref.startsWith("refs/")) {
        const exact = await run("show-ref", "--verify", "--hash", ref);
        if (exact.exitCode !== 0) return { status: "no-ref" };
        revision = exact.stdout.trim();
        if (!OBJECT_ID_PATTERN.test(revision)) return { status: "unavailable" };
      }
      const resolved = await run("rev-parse", "--verify", "--quiet", revision + "^{tree}");
      if (resolved.exitCode !== 0) return { status: "no-ref" };
      const tree = resolved.stdout.trim();
      if (!OBJECT_ID_PATTERN.test(tree)) return { status: "unavailable" };
      const listings = new Map<string, string[]>();
      for (const path of input.paths) {
        const segments = path.split("/");
        const names: string[] = [];
        let id = tree;
        for (const part of segments) {
          let entries = listings.get(id);
          if (!entries) {
            const listed = await run("ls-tree", "-lz", id);
            if (listed.exitCode !== 0) return { status: "unavailable" };
            entries = listed.stdout.split("\0");
            listings.set(id, entries);
          }
          const entry = entries.find(
            (line) => line.slice(line.indexOf("\t") + 1).toLowerCase() === part.toLowerCase(),
          );
          if (!entry) break;
          const tab = entry.indexOf("\t");
          const [mode, type, object, size] = entry.slice(0, tab).split(/ +/);
          if (!object || !OBJECT_ID_PATTERN.test(object)) return { status: "unavailable" };
          names.push(entry.slice(tab + 1));
          if (names.length < segments.length) {
            if (type !== "tree") break;
            id = object;
            continue;
          }
          if (type !== "blob" || (mode !== "100644" && mode !== "100755")) break;
          if (!size || !/^[0-9]+$/.test(size) || Number(size) > maxBytes)
            return { status: "absent" };
          const blob = await run("cat-file", "blob", object);
          if (blob.exitCode !== 0) return { status: "unavailable" };
          const bytes = blob.blobBytes ?? Buffer.from(blob.stdout);
          if (blob.utf8Valid === false || bytes.includes(0) || bytes.byteLength !== Number(size))
            return { status: "absent" };
          const hash = createHash(object.length === 64 ? "sha256" : "sha1")
            .update("blob " + size + "\0")
            .update(bytes)
            .digest("hex");
          if (hash !== object) return { status: "absent" };
          try {
            const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            return { status: "found", path: names.join("/"), text };
          } catch {
            return { status: "absent" };
          }
        }
      }
      return { status: "absent" };
    } catch {
      return { status: "unavailable" };
    }
  }

  /** Reopen only the exact regular text file captured in the two host-owned trees.
   * No checkout filters, path patterns, symlinks, external diff drivers or replace refs. */
  async readCapturedFile(
    input: {
      readonly checkoutRoot: string;
      readonly path: string;
      readonly from: string;
      readonly to: string;
    },
    signal?: AbortSignal,
  ) {
    const { path, from, to } = input;
    if (
      !OBJECT_ID_PATTERN.test(from) ||
      !OBJECT_ID_PATTERN.test(to) ||
      from === to ||
      path.includes("\\") ||
      path.includes("\0") ||
      path
        .split("/")
        .some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")
    )
      return;
    try {
      const root = await this.#dependencies.realpath(input.checkoutRoot);
      const run = (...args: ReadonlyArray<string>) =>
        this.#run(["-C", root, "--no-replace-objects", "--literal-pathspecs", ...args], signal);
      const read = async (tree: string) => {
        const listed = await run("ls-tree", "-lz", tree, "--", path);
        if (listed.exitCode !== 0) return;
        if (listed.stdout === "") return { mode: "", text: "" };
        const match = /^(100644|100755) blob ([a-f0-9]+) +([0-9]+)\t([^\0]+)\0$/.exec(
          listed.stdout,
        );
        if (
          !match ||
          match[4] !== path ||
          !match[2] ||
          !OBJECT_ID_PATTERN.test(match[2]) ||
          Number(match[3]) > DEFAULT_MAX_GIT_DIFF_BYTES
        )
          return;
        const blob = await run("cat-file", "blob", match[2]);
        if (
          blob.exitCode !== 0 ||
          blob.stdout.includes("\0") ||
          Buffer.byteLength(blob.stdout) !== Number(match[3])
        )
          return;
        const hash = createHash(match[2].length === 64 ? "sha256" : "sha1")
          .update("blob " + match[3] + "\0")
          .update(blob.stdout)
          .digest("hex");
        if (hash !== match[2]) return;
        return { mode: match[1], text: blob.stdout };
      };
      const before = await read(from);
      if (!before) return;
      const after = await read(to);
      if (
        !after ||
        (!before.mode && !after.mode) ||
        (before.mode && after.mode && (before.mode !== after.mode || before.text === after.text))
      )
        return;
      const patch = await run(
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
        "--no-relative",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        from,
        to,
        "--",
        path,
      );
      if (
        patch.exitCode !== 0 ||
        !patch.stdout.startsWith("diff --git ") ||
        patch.stdout.includes("\ndiff --git ") ||
        patch.stdout.includes("\nBinary files ")
      )
        return;
      const change = !before.mode
        ? ("created" as const)
        : !after.mode
          ? ("deleted" as const)
          : ("modified" as const);
      return {
        before: before.text,
        after: after.text,
        change,
        patch: patch.stdout,
        executable: after.mode === "100755",
      };
    } catch {
      return;
    }
  }

  /**
   * The files a turn only received from upstream, so its review can leave them
   * out. `startHead` is the checkout's HEAD when the turn began, `from` its
   * starting worktree tree and `to` the tree being compared.
   *
   * When HEAD moved and the branch's upstream (or the remote's default branch)
   * gained commits that HEAD now holds, those commits came in by a merge, a
   * rebase or a pull rather than from the agent. A path is left out only when
   * upstream changed it, the checkout held upstream's older version when the turn
   * began, and it now holds upstream's newer version exactly: every difference
   * on that path is the incoming change. A path the person or the agent also
   * edited stays, with the incoming part in its diff. Nothing is written: only
   * trees and commits Git already holds are read, so there is no object to keep.
   * A commit the agent wrote does not count: one it pushed moved upstream by a push,
   * which Git logs apart from a fetch. When upstream's last move was that push, the
   * upstream is skipped; when a fetch moved it on later in the turn, only what came
   * after the pushed commit is incoming.
   */
  async readIncoming(
    input: {
      readonly checkoutRoot: string;
      readonly startHead: string;
      readonly from: string;
      readonly to: string;
    },
    signal?: AbortSignal,
  ): Promise<GitIncomingResult> {
    if (
      !GIT_OBJECT_ID.test(input.startHead) ||
      !GIT_OBJECT_ID.test(input.from) ||
      !GIT_OBJECT_ID.test(input.to)
    ) {
      return { status: "none" };
    }
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(input.checkoutRoot);
    } catch {
      return { status: "none" };
    }
    const run = (args: readonly string[]) => this.#run(["-C", checkoutRoot, ...args], signal);
    const oid = async (...args: readonly string[]): Promise<string | undefined> => {
      const result = await run(args);
      const text = result.stdout.trim();
      return result.exitCode === 0 && GIT_OBJECT_ID.test(text) ? text : undefined;
    };
    try {
      const head = await oid("rev-parse", "--verify", "--end-of-options", "HEAD^{commit}");
      if (head === undefined || head === input.startHead) return { status: "none" };
      const upstreams: string[] = [];
      const tracked = await run([
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        // No `--end-of-options` here: rev-parse echoes it back as a first output line,
        // which made the tracked branch never validate and left only origin/HEAD.
        "@{upstream}",
      ]);
      if (tracked.exitCode === 0 && validRevision(tracked.stdout.trim())) {
        upstreams.push(tracked.stdout.trim());
      }
      const remoteDefault = await run([
        "symbolic-ref",
        "--quiet",
        "--short",
        "refs/remotes/origin/HEAD",
      ]);
      if (remoteDefault.exitCode === 0 && validRevision(remoteDefault.stdout.trim())) {
        upstreams.push(remoteDefault.stdout.trim());
      }
      for (const upstream of upstreams) {
        // A push moves the remote-tracking ref to the commits that were just written
        // here, so they are the turn's own work however reachable they now are. Git
        // records that move as "update by push"; a fetch or pull records another one.
        const moved = await run([
          "reflog",
          "show",
          "-n",
          String(UPSTREAM_REFLOG_ENTRIES),
          "--format=%H %gs",
          `refs/remotes/${upstream}`,
        ]);
        const pushed =
          moved.exitCode === 0
            ? moved.stdout
                .split("\n")
                .filter((line) => line.endsWith(" update by push"))
                .map((line) => line.slice(0, line.indexOf(" ")))
                .filter((commit) => GIT_OBJECT_ID.test(commit))
            : [];
        if (moved.exitCode === 0 && moved.stdout.split("\n")[0]?.endsWith(" update by push")) {
          continue;
        }
        const base = await oid("merge-base", "--end-of-options", input.startHead, upstream);
        const now = await oid("merge-base", "--end-of-options", head, upstream);
        if (base === undefined || now === undefined) continue;
        // A fetch after the agent's own push moves upstream past the pushed commit, so the
        // latest move is no longer the push. Counting from the newest pushed commit that
        // sits between the turn's base and now keeps the agent's commits out of the
        // incoming set; with both counted, a pull of a teammate's commit after a push
        // hid the agent's own files from the review.
        let before = base;
        for (const commit of pushed) {
          const afterBase = await run(["merge-base", "--is-ancestor", base, commit]);
          if (afterBase.exitCode !== 0) continue;
          const held = await run(["merge-base", "--is-ancestor", commit, now]);
          if (held.exitCode !== 0) continue;
          before = commit;
          break;
        }
        if (before === now) continue;
        // Only upstream moving forward is incoming; a rewound one is not.
        const forward = await run(["merge-base", "--is-ancestor", before, now]);
        if (forward.exitCode !== 0) continue;
        const counted = await run([
          "rev-list",
          "--count",
          now,
          `^${input.startHead}`,
          `^${before}`,
        ]);
        const commits = Number.parseInt(counted.stdout.trim(), 10);
        if (counted.exitCode !== 0 || !Number.isSafeInteger(commits) || commits < 1) continue;
        const names = (result: CommandResult) =>
          result.exitCode === 0
            ? new Set(result.stdout.split("\0").filter((path) => path !== ""))
            : undefined;
        const diffNames = async (left: string, right: string) =>
          names(
            await run(["diff-tree", "-r", "--name-only", "-z", "--no-renames", left, right, "--"]),
          );
        const incoming = await diffNames(before, now);
        const edited = await diffNames(input.from, before);
        const since = await diffNames(now, input.to);
        if (incoming === undefined || edited === undefined || since === undefined) continue;
        const left = [...incoming].filter((path) => !edited.has(path) && !since.has(path));
        return { status: "found", head: now, commits, exclude: new Set(left) };
      }
      return { status: "none" };
    } catch {
      return { status: "none" };
    }
  }

  /** Reads immutable trees without invoking external diff programs or text conversion. */
  async readTreeDiff(
    input: {
      readonly checkoutRoot: string;
      readonly from: string;
      readonly to: string;
      /** Paths whose change is left out of the patch, as `readIncoming` named them. */
      readonly exclude?: ReadonlySet<string>;
    },
    signal?: AbortSignal,
  ): Promise<GitScopedDiffResult> {
    const changes = await this.readTreeChanges(input, signal);
    if (changes.status !== "ready") return { status: "unavailable" };
    try {
      const checkoutRoot = await this.#dependencies.realpath(input.checkoutRoot);
      const result = await this.#run(
        [
          "-C",
          checkoutRoot,
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--no-renames",
          "--src-prefix=a/",
          "--dst-prefix=b/",
          input.from,
          input.to,
          "--",
        ],
        signal,
      );
      if (result.exitCode !== 0) return { status: "unavailable" };
      return {
        status: "ready",
        paths: changes.changes.map((change) => change.path),
        // Dropped before the bound, so a large pulled-in change cannot use up the
        // patch's budget and push the person's own files out of it.
        diff: boundUtf8(withoutPaths(result.stdout, input.exclude), this.#maxDiffBytes),
      };
    } catch {
      return { status: "unavailable" };
    }
  }

  /**
   * What differs between two trees Git already holds, one row per path.
   *
   * Both sides are tree objects, not the working tree, so the answer does not
   * move while it is being read and covers files Git was not yet tracking when
   * the first tree was written. Renames are reported as the path that went and
   * the path that came: a transcript names paths, and a rename score is a guess
   * about intent the host has no business making.
   */
  async readTreeChanges(
    input: {
      readonly checkoutRoot: string;
      readonly from: string;
      readonly to: string;
      /** Also check the live checkout for ignored collisions at deleted paths. */
      readonly rewindPreview?: boolean;
      /** Paths left out of the answer, as `readIncoming` named them. */
      readonly exclude?: ReadonlySet<string>;
    },
    signal?: AbortSignal,
  ): Promise<GitTreeChangesResult> {
    // Object ids reach a command line, so anything that is not plainly one is
    // refused rather than quoted.
    if (!GIT_OBJECT_ID.test(input.from) || !GIT_OBJECT_ID.test(input.to))
      return { status: "unavailable" };
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(input.checkoutRoot);
    } catch {
      return { status: "unavailable" };
    }
    try {
      const diff = (modes: boolean) =>
        this.#run(
          [
            "-C",
            checkoutRoot,
            "--no-replace-objects",
            "diff-tree",
            "-r",
            ...(modes ? ["--raw"] : []),
            "--numstat",
            "-z",
            "--no-renames",
            "--no-ext-diff",
            "--no-color",
            "--ignore-submodules=none",
            input.from,
            input.to,
            "--",
          ],
          signal,
        );
      let result = await diff(true);
      // Keep the existing change-list budget when adding mode records would
      // overflow it. Without those records the paths are for display only.
      if (result.truncatedStdout !== undefined) result = await diff(false);
      if (result.exitCode !== 0 || result.truncatedStdout !== undefined)
        return { status: "unavailable" };
      const parsed = parseTreeChanges(result.stdout);
      if (!parsed) return { status: "unavailable" };
      const { changes, unsupportedPaths, deleted } = parsed;
      if (input.rewindPreview && deleted.size > 0) {
        const safe = await this.#checkedDeletions(checkoutRoot, deleted, unsupportedPaths, signal);
        for (const path of deleted) if (!safe.has(path)) unsupportedPaths.add(path);
      }
      const exclude = input.exclude;
      return {
        status: "ready",
        changes:
          exclude === undefined || exclude.size === 0
            ? changes
            : changes.filter((change) => !exclude.has(change.path)),
        ...(unsupportedPaths.size > 0 ? { unsupportedPaths } : {}),
      };
    } catch {
      return { status: "unavailable" };
    }
  }

  /**
   * A recreated ignored file is absent from the captured tree and Undo.
   * Check only literal candidates for this preview, never historical gaps.
   * Keep any unverifiable deletion visible but out of the selection.
   */
  async #checkedDeletions(
    checkoutRoot: string,
    deleted: ReadonlySet<string>,
    unsupported: ReadonlySet<string>,
    signal?: AbortSignal,
  ): Promise<ReadonlySet<string>> {
    const paths: string[] = [];
    for (const path of deleted) {
      if (paths.length >= MAX_CHECKOUT_TURN_CHANGED_PATHS) break;
      if (unsupported.has(path) || path.includes("\uFFFD")) continue;
      try {
        paths.push(decodeCodeRelativePath(path));
      } catch {
        // An untrusted tree path outside the relative-path contract cannot reach Git.
      }
    }
    if (paths.length === 0) return new Set();
    const ignored = await this.#run(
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
        ...paths,
      ],
      signal,
    ).catch(() => undefined);
    if (
      !ignored ||
      ignored.exitCode !== 0 ||
      incompleteOutput(ignored) ||
      (ignored.stdout !== "" && !ignored.stdout.endsWith("\0"))
    )
      return new Set();
    const names = ignored.stdout.toLowerCase().split("\0");
    return new Set(
      paths.filter((path) => {
        const key = path.toLowerCase();
        return !names.some((name) => name === key || name.startsWith(key + "/"));
      }),
    );
  }

  /**
   * Measure a run against the branch it targets: how far apart they are, and
   * whether the base could take it as it stands.
   *
   * Mergeability is asked of Git rather than guessed. `merge-tree` computes the
   * merge without a working tree and without touching either branch, so asking
   * costs nothing and changes nothing. A Git that cannot answer reports
   * `unknown`, which the policy treats as a refusal — an optimistic guess here
   * would be a merge conflict in the person's own checkout.
   */
  async compareBranch(
    input: {
      readonly checkoutRoot: string;
      readonly baseRef: string;
      readonly headRef: string;
    },
    signal?: AbortSignal,
  ): Promise<GitBranchComparisonResult> {
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(input.checkoutRoot);
    } catch {
      return { status: "unavailable" };
    }
    if (!validRevision(input.baseRef) || !validRevision(input.headRef)) {
      return { status: "unavailable" };
    }
    const run = (args: readonly string[]) => this.#run(["-C", checkoutRoot, ...args], signal);
    try {
      const head = await run([
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${input.headRef}^{commit}`,
      ]);
      if (head.exitCode !== 0) return { status: "unavailable" };
      const headOid = head.stdout.trim();
      const base = await run([
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${input.baseRef}^{commit}`,
      ]);
      if (base.exitCode !== 0) {
        // A base the repository has never seen is not a failure of the run: it
        // is a base that cannot be compared against, and the caller is told so.
        return { status: "ready", head: headOid, ahead: 0, behind: 0, mergeability: "unknown" };
      }
      const baseOid = base.stdout.trim();
      const counts = await run([
        "rev-list",
        "--left-right",
        "--count",
        "--end-of-options",
        `${baseOid}...${headOid}`,
      ]);
      if (counts.exitCode !== 0) return { status: "unavailable" };
      const [behindText, aheadText] = counts.stdout.trim().split(/\s+/);
      const behind = Number.parseInt(behindText ?? "", 10);
      const ahead = Number.parseInt(aheadText ?? "", 10);
      if (!Number.isSafeInteger(behind) || !Number.isSafeInteger(ahead)) {
        return { status: "unavailable" };
      }
      const mergeability =
        ahead === 0
          ? ("nothing-to-merge" as const)
          : await this.#mergeability(checkoutRoot, baseOid, headOid, signal);
      return { status: "ready", head: headOid, base: baseOid, ahead, behind, mergeability };
    } catch {
      return { status: "unavailable" };
    }
  }

  /**
   * Where a local branch of this repository is checked out, read without the
   * network: the branch's commit, the worktree that holds it, and whether a
   * remote names it as the repository's default branch (`unknown` when no
   * remote has a `HEAD`, as after `git init` and `git remote add`). A
   * `create` from a named head may push and open only a branch that is
   * checked out in one of the repository's worktrees.
   */
  async branchWorktree(
    root: string,
    branch: string,
    signal?: AbortSignal,
    /** The remote a push would go to; only its `HEAD` counts. */
    remote?: string,
  ): Promise<
    | {
        readonly status: "checked-out";
        readonly oid: string;
        readonly worktreeRoot: string;
        readonly defaultBranch: "yes" | "no" | "unknown";
      }
    | { readonly status: "absent" | "not-checked-out" | "unavailable" }
  > {
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(root);
    } catch {
      return { status: "unavailable" };
    }
    if (!validRevision(branch)) return { status: "unavailable" };
    try {
      const listed = await this.#run(
        [
          "-C",
          checkoutRoot,
          "for-each-ref",
          "--format=%(refname)%00%(objectname)%00%(worktreepath)",
          `refs/heads/${branch}`,
        ],
        signal,
      );
      if (listed.exitCode !== 0) return { status: "unavailable" };
      // The pattern also lists branches below it (`feature` lists
      // `feature/x`), so only the exact ref counts.
      const fields = listed.stdout
        .split("\n")
        .map((entry) => entry.split("\0"))
        .find(([refname]) => refname === `refs/heads/${branch}`);
      if (fields === undefined) return { status: "absent" };
      const [, oid, worktreeRoot] = fields;
      if (oid === undefined || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(oid))
        return { status: "unavailable" };
      if (worktreeRoot === undefined || !isAbsolute(worktreeRoot))
        return { status: "not-checked-out" };
      // A thread may start from another branch than the repository's default,
      // so its base alone does not tell a named head from the default branch:
      // a remote whose HEAD names this branch marks it as the default.
      const heads = await this.#run(
        ["-C", checkoutRoot, "for-each-ref", "--format=%(refname)%00%(symref)", "refs/remotes"],
        signal,
      );
      if (heads.exitCode !== 0) return { status: "unavailable" };
      const named = heads.stdout.split("\n").flatMap((entry) => {
        const [refname, symref] = entry.split("\0");
        const name = refname?.match(/^refs\/remotes\/([^/]+)\/HEAD$/)?.[1];
        return name === undefined ||
          (remote !== undefined && name !== remote) ||
          symref === undefined ||
          symref === ""
          ? []
          : [symref === `refs/remotes/${name}/${branch}`];
      });
      const defaultBranch = named.includes(true) ? "yes" : named.length > 0 ? "no" : "unknown";
      return { status: "checked-out", oid, worktreeRoot, defaultBranch };
    } catch {
      return { status: "unavailable" };
    }
  }

  /**
   * Local-only check of whether `root` is on a named branch ahead of its
   * tracked upstream (`@{upstream}..HEAD`). Never fetches or contacts a remote.
   */
  async observeBranchAhead(root: string, signal?: AbortSignal): Promise<GitBranchAheadResult> {
    let checkoutRoot: string;
    try {
      checkoutRoot = await this.#dependencies.realpath(root);
    } catch {
      return { status: "unavailable" };
    }
    const run = (args: readonly string[]) => this.#run(["-C", checkoutRoot, ...args], signal);
    try {
      const branchResult = await run(["symbolic-ref", "--quiet", "--short", "HEAD"]);
      if (branchResult.exitCode !== 0) return { status: "none" };
      const branch = branchResult.stdout.trim();
      if (
        branch.length === 0 ||
        branch.length > 255 ||
        /\s/.test(branch) ||
        branch.includes("..")
      ) {
        return { status: "none" };
      }
      const upstreamResult = await run([
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        "@{upstream}",
      ]);
      if (upstreamResult.exitCode !== 0) return { status: "none" };
      const upstream = upstreamResult.stdout.trim();
      if (
        upstream.length === 0 ||
        upstream.length > 255 ||
        upstream === "@{upstream}" ||
        /\s/.test(upstream) ||
        upstream.includes("..")
      ) {
        return { status: "none" };
      }
      const countResult = await run(["rev-list", "--count", "@{upstream}..HEAD"]);
      if (countResult.exitCode !== 0) return { status: "none" };
      const commitsAhead = Number.parseInt(countResult.stdout.trim(), 10);
      if (!Number.isSafeInteger(commitsAhead) || commitsAhead <= 0) return { status: "none" };
      return { status: "ahead", branch, upstream, commitsAhead };
    } catch {
      return { status: "unavailable" };
    }
  }

  /** Resolve both local refs independently of the checkout's HEAD. No diff, remote or cached Board status. */
  async observeIntegrationSource(root: string, base: string, branch: string, signal: AbortSignal) {
    if (this.#onServer || !validRevision(base) || !validRevision(branch)) return undefined;
    try {
      const checkoutRoot = await this.#dependencies.realpath(root);
      const run = async (...args: string[]) => {
        const result = await this.#run(
          ["-C", checkoutRoot, "--no-replace-objects", "-c", "core.fsmonitor=false", ...args],
          signal,
          { localOnly: true },
        );
        if (
          result.exitCode !== 0 ||
          incompleteOutput(result) ||
          (args.includes("-z") && result.stdout !== "" && !result.stdout.endsWith("\0"))
        )
          throw new Error("Git read failed");
        return result.stdout;
      };
      const [top, common] = (
        await run("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")
      )
        .trimEnd()
        .split("\n");
      if (!top || !common || (await this.#dependencies.realpath(top)) !== checkoutRoot)
        return undefined;
      const commonDirectory = await this.#dependencies.realpath(common);
      // A preview must never launch a repository-supplied filter or merge driver.
      const keys = await run("config", "--name-only", "-z", "--list");
      if (
        keys
          .split("\0")
          .some((key) => /^(?:filter\..+\.(?:clean|smudge|process)|merge\..+\.driver)$/i.test(key))
      )
        return undefined;
      const refs = await run(
        "for-each-ref",
        "--format=%(refname)%00%(objectname)%00%(objecttype)",
        `refs/heads/${base}`,
        `refs/heads/${branch}`,
      );
      const pins = new Map<string, string>();
      for (const line of refs.split("\n")) {
        const [name, oid, type] = line.split("\0");
        if (name && oid && type === "commit" && OBJECT_ID_PATTERN.test(oid)) pins.set(name, oid);
      }
      const ref = (name: string) => pins.get(`refs/heads/${name}`);
      const symbolic = (await run("symbolic-ref", "--quiet", "HEAD")).trim();
      const oid = (await run("rev-parse", "--verify", "HEAD")).trim();
      if (!symbolic.startsWith("refs/heads/") || !OBJECT_ID_PATTERN.test(oid)) return undefined;
      // Status can hide edits behind index flags, and recursive status can invoke
      // a nested repository's filters. Require ordinary entries and never recurse.
      const indexRows = await run("ls-files", "-v", "--stage", "--abbrev=8", "-z");
      if (
        indexRows
          .split("\0")
          .some((row) => row !== "" && (!row.startsWith("H ") || row.slice(2, 8) === "160000"))
      )
        return undefined;
      const entries = parseStatus(
        await run(
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all",
          // Skip nested worktree inspection, but keep staged gitlink removals
          // visible. "all" would hide them after the link left the index.
          "--ignore-submodules=dirty",
        ),
      );
      if (!entries) return undefined;
      return {
        commonDirectory,
        base: ref(base),
        commit: ref(branch),
        worktree: {
          head: { kind: "branch" as const, name: symbolic.slice("refs/heads/".length), oid },
          status: entries.map(({ path, originalPath, index, worktree }) => ({
            path: decodeCodeRelativePath(path),
            index,
            worktree,
            ...(originalPath === undefined
              ? {}
              : { originalPath: decodeCodeRelativePath(originalPath) }),
          })),
        },
      };
    } catch {
      return undefined;
    }
  }

  /** Names alone narrow the pairs worth simulating. Never run a diff driver or fetch a blob. */
  async branchChangePaths(root: string, base: string, commit: string, signal: AbortSignal) {
    if (
      this.#onServer ||
      signal.aborted ||
      ![base, commit].every((oid) => OBJECT_ID_PATTERN.test(oid))
    )
      return undefined;
    const result = await this.#run(
      [
        "-C",
        root,
        "--no-replace-objects",
        "diff",
        "--name-only",
        "-z",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--ignore-submodules=all",
        "--merge-base",
        base,
        commit,
        "--",
      ],
      signal,
      { localOnly: true },
    );
    if (
      result.exitCode !== 0 ||
      incompleteOutput(result) ||
      Buffer.byteLength(result.stdout) > 64 * 1024
    )
      return undefined;
    const paths = result.stdout.split("\0");
    if (paths.pop() !== "" || paths.length > 512) return undefined;
    return paths;
  }

  /** Simulate each step against its predecessors. Only the quarantine receives objects.
   * No refs, index, worktree or real commits are created or changed. */
  async previewBranchOrder(
    root: string,
    base: string,
    commits: ReadonlyArray<string>,
    signal: AbortSignal,
    mode: "ordered" | "pair" | GitConflictResolution = "ordered",
  ) {
    const resolution = typeof mode === "object" ? { ...mode } : undefined;
    const validId = (oid: string | undefined): oid is string =>
      !!oid && oid.length === base.length && OBJECT_ID_PATTERN.test(oid) && !/^0+$/.test(oid);
    if (
      signal.aborted ||
      (mode === "pair" && commits.length !== 2) ||
      (resolution &&
        (!Number.isInteger(resolution.step) ||
          resolution.step < 1 ||
          resolution.step > commits.length ||
          (resolution.favor !== "ours" && resolution.favor !== "theirs"))) ||
      commits.length < 2 ||
      commits.length > 6 ||
      ![base, ...commits].every(validId)
    )
      return undefined;
    return this.#withQuarantine(root, signal, async (quarantine) => {
      const run = (...args: string[]) =>
        this.#run(["-C", root, "--no-replace-objects", ...args], signal, {
          quarantine,
          localOnly: true,
        });
      const steps: BranchIntegrationStep[] = [];
      const mergeBase = async (a: string, b: string) => {
        const result = await run("merge-base", a, b);
        const oid = result.stdout.trim();
        return result.exitCode === 0 && validId(oid) ? oid : undefined;
      };
      // A selected ancestor already in the base is not a dependency. Check both
      // directions so a reversed stack still names the prerequisite step.
      const inBase = new Set<string>();
      const dependencies = commits.map(() => new Set<number>());
      for (const [index, source] of commits.entries()) {
        const common = await mergeBase(base, source);
        if (!common) return undefined;
        if (common === source) {
          inBase.add(source);
          continue;
        }
        for (const [prior, other] of commits.slice(0, index).entries()) {
          if (inBase.has(other) || other === source) continue;
          const ancestor = await mergeBase(other, source);
          if (!ancestor) return undefined;
          // Two different branches may pin the same commit. Name it only once.
          if (ancestor === other) dependencies[index]?.add(commits.indexOf(other) + 1);
          if (ancestor === source) dependencies[prior]?.add(commits.indexOf(source) + 1);
        }
      }
      let tip = base;
      for (const [index, source] of commits.entries()) {
        const step = index + 1;
        const dependsOn = Array.from(dependencies[index] ?? []);
        const included =
          inBase.has(source) ||
          commits
            .slice(0, index)
            .some(
              (commit, prior) =>
                commit === source || dependencies[prior]?.has(commits.indexOf(source) + 1),
            );
        if (included) {
          if (resolution?.step === step) return undefined;
          steps.push({ state: "included", commit: source, dependsOn });
          continue;
        }
        // Step one already checks the first source alone. Step two can only
        // implicate the pair if the other source also fits the original base.
        const pair = mode === "pair";
        const resolving = resolution?.step === step;
        const merge = (onto: string, favor?: GitConflictResolution["favor"]) =>
          run(
            "merge-tree",
            "--write-tree",
            ...(favor ? [favor === "ours" ? "-Xours" : "-Xtheirs"] : []),
            ...(pair || resolving ? ["--name-only", "-z", "--no-messages"] : []),
            "--end-of-options",
            onto,
            source,
          );
        if (pair && step === 2) {
          const alone = await merge(base);
          if (alone.exitCode !== 0 || !validId(alone.stdout.split("\0")[0])) return undefined;
        }
        let merged = await merge(tip);
        if (resolving) {
          // First reproduce the conflict without a preference. Never carry a
          // choice into a clean step or a different conflict further along.
          const [conflictedTree, ...paths] = merged.stdout.split("\0");
          if (
            merged.exitCode !== 1 ||
            !validId(conflictedTree) ||
            paths.pop() !== "" ||
            !paths.some(Boolean)
          )
            return undefined;
          merged = await merge(tip, resolution.favor);
        }
        const [tree, ...names] = merged.stdout.split(pair || resolving ? "\0" : "\n");
        if (!validId(tree)) return undefined;
        if (merged.exitCode === 1) {
          if (!pair) return { kind: "conflict" as const, step };
          if (step !== 2 || names.pop() !== "") return undefined;
          return { kind: "conflict" as const, step, paths: names.filter(Boolean) };
        }
        if (merged.exitCode !== 0 || (resolving && merged.stdout !== tree + "\0")) return undefined;
        steps.push({ state: "clean", commit: source, tree, dependsOn });
        if (step === commits.length) continue;
        // Preserve both parents for the next merge-base calculation, including stacked branches.
        const parent = await run(
          "-c",
          "user.name=Octant",
          "-c",
          "user.email=preview@localhost",
          "-c",
          "commit.gpgSign=false",
          "commit-tree",
          tree,
          "-p",
          tip,
          "-p",
          source,
          "-m",
          "Branch preview",
        );
        tip = parent.stdout.trim();
        if (parent.exitCode !== 0 || !validId(tip)) return undefined;
      }
      return resolution
        ? { kind: "resolved" as const, resolution, steps }
        : { kind: "checked" as const, steps };
    });
  }

  async #mergeability(
    checkoutRoot: string,
    baseOid: string,
    headOid: string,
    signal?: AbortSignal,
  ): Promise<"clean" | "conflicts" | "unknown"> {
    return (
      (await this.#withQuarantine(checkoutRoot, signal, async (quarantine) => {
        const result = await this.#run(
          ["-C", checkoutRoot, "merge-tree", "--write-tree", "--end-of-options", baseOid, headOid],
          signal,
          { quarantine },
        );
        // `merge-tree --write-tree` exits 0 for a clean merge and 1 for conflicts.
        // Anything else is a Git that could not answer — an older one, or a
        // repository state it refused to read — and is reported as such.
        if (result.exitCode === 0) return "clean" as const;
        if (result.exitCode === 1) return "conflicts" as const;
        return "unknown" as const;
      })) ?? "unknown"
    );
  }

  async #withQuarantine<T>(
    checkoutRoot: string,
    signal: AbortSignal | undefined,
    read: (quarantine: string) => Promise<T>,
  ): Promise<T | undefined> {
    // The quarantine below is a directory of this host, which a server's Git
    // cannot read, and without it the merge tree would land in the server's
    // object database.
    if (this.#onServer) return undefined;
    // A merge preview writes temporary trees and parents. Its output cannot go to
    // the real object database, which for a linked worktree lives
    // outside the bound root. Asking the launch for that write would hand the
    // authority to every caller of this port, none of which is policy-aware,
    // so a Plan thread — read-only always — could reach the parent
    // repository's refs, objects and hooks. Quarantine the output in the
    // launch's own temporary directory instead and read the real objects
    // through an alternate, the way Git quarantines an incoming push, so
    // observing mergeability writes nothing the caller owns.
    const objects = await this.#run(
      ["-C", checkoutRoot, "rev-parse", "--path-format=absolute", "--git-path", "objects"],
      signal,
      { localOnly: true },
    );
    const objectDirectory = objects.stdout.trim();
    if (objects.exitCode !== 0 || incompleteOutput(objects) || !isAbsolute(objectDirectory))
      return undefined;
    let quarantine: string;
    try {
      quarantine = await mkdtemp(join(this.#confinement.temporaryDirectory, "octant-merge-"));
    } catch {
      return undefined;
    }
    try {
      // The real objects are named in the quarantine's own `info/alternates`
      // rather than in GIT_ALTERNATE_OBJECT_DIRECTORIES, which is separated by
      // colons and so cannot carry a checkout path that contains one.
      await mkdir(join(quarantine, "info"), { recursive: true });
      await writeFile(
        join(quarantine, "info", "alternates"),
        `${quotedAlternatesEntry(objectDirectory)}\n`,
        "utf8",
      );
      return await read(quarantine);
    } catch {
      return undefined;
    } finally {
      await rm(quarantine, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async #run(
    args: readonly string[],
    parentSignal?: AbortSignal,
    { quarantine, localOnly }: { quarantine?: string; localOnly?: boolean } = {},
  ): Promise<CommandResult> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    parentSignal?.addEventListener("abort", abort, { once: true });
    if (parentSignal?.aborted) controller.abort();
    const timeout = setTimeout(abort, this.#commandTimeoutMs);
    try {
      if (controller.signal.aborted) throw new Error("Git observation aborted");
      const checkoutRoot = args[0] === "-C" ? args[1] : undefined;
      if (checkoutRoot === undefined || !isAbsolute(checkoutRoot)) {
        return { exitCode: -1, stdout: "" };
      }
      if (this.#onServer) {
        return await this.#dependencies.execFile(
          "git",
          args,
          createGitCommandEnvironment(process.env),
          controller.signal,
        );
      }
      const launch = prepareGitSeatbeltLaunch({
        confinement: this.#confinement.confinement,
        platform: this.#confinement.platform,
        gitExecutable: this.#confinement.gitExecutable,
        checkoutRoot,
        args,
        temporaryDirectory: this.#confinement.temporaryDirectory,
        networkEgress: localOnly ? "none" : this.#confinement.networkEgress,
        // Every command this port runs is a read, so the launch keeps its
        // read-only default and never receives the out-of-root write grant.
        // The quarantined object database is the one thing it writes, and it
        // has to be named: on Linux a shared host temporary root becomes a
        // private tmpfs rather than a bind, so a directory created under it
        // does not exist for the confined process unless the launch says so.
        ...(quarantine === undefined ? {} : { additionalWriteRoots: [quarantine] }),
      });
      const result = await this.#dependencies.execFile(
        launch.command,
        launch.args,
        {
          ...createGitCommandEnvironment(process.env),
          ...launch.environment,
          ...(localOnly ? { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" } : {}),
          ...(quarantine === undefined ? {} : { GIT_OBJECT_DIRECTORY: quarantine }),
        },
        controller.signal,
      );
      // Git can print a tree before the process stops. An interrupted or
      // truncated preview is neither a clean step nor a confirmed conflict.
      if (
        (localOnly && controller.signal.aborted) ||
        (quarantine !== undefined && incompleteOutput(result))
      )
        return { exitCode: -1, stdout: "" };
      return result;
    } catch (error) {
      if (error instanceof ProcessConfinementError) return { exitCode: -1, stdout: "" };
      throw error;
    } finally {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abort);
    }
  }
}

const OBJECT_ID_PATTERN = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const OBJECT_ID_CHUNK_SIZE = 200;

/**
 * Worktree and index object ids for each path, a fixed number of Git processes
 * per chunk rather than two per path. A batched call that fails or answers
 * unevenly falls back to the per-path call for that chunk alone, so one deleted
 * or unreadable path never costs the others their id.
 */
async function readContentObjects(
  run: (args: readonly string[]) => Promise<CommandResult>,
  checkoutRoot: string | undefined,
  paths: ReadonlyArray<string>,
): Promise<Array<{ path: string; objectId: string | null; indexObjectId: string | null }>> {
  const objects: Array<{ path: string; objectId: string | null; indexObjectId: string | null }> =
    [];
  for (let offset = 0; offset < paths.length; offset += OBJECT_ID_CHUNK_SIZE) {
    const chunk = paths.slice(offset, offset + OBJECT_ID_CHUNK_SIZE);
    const worktreeIds = await readWorktreeObjectIds(run, checkoutRoot, chunk);
    const indexIds = await readIndexObjectIds(run, chunk);
    chunk.forEach((path, index) => {
      objects.push({
        path,
        objectId: worktreeIds[index] ?? null,
        indexObjectId: indexIds[index] ?? null,
      });
    });
  }
  return objects;
}

async function readWorktreeObjectIds(
  run: (args: readonly string[]) => Promise<CommandResult>,
  checkoutRoot: string | undefined,
  paths: ReadonlyArray<string>,
): Promise<Array<string | null>> {
  // A deleted path, a rename source and a collapsed untracked directory make
  // `hash-object` fail for the whole batch, and those are common. Locally, only
  // regular files whose real path stays inside the checkout go to Git, which
  // reads the bytes it hashes. A symlink is hashed itself — the link text is
  // what Git versions — with a digest domain-separated from Git's own object
  // ids; the target is never opened, so a dangling or outside-pointing link
  // cannot bind bytes the checkout does not own. An ancestor that leads out
  // refuses too. On a server the checkout is not on this machine's disk, so
  // nothing is read here: every path goes to the batch and the per-path
  // fallback sorts out the failures.
  let hashable: string[] = [];
  const byPath = new Map<string, string>();
  if (checkoutRoot === undefined) hashable = [...paths];
  else {
    for (const path of paths) {
      try {
        const full = join(checkoutRoot, path);
        const stats = await lstat(full);
        if (stats.isSymbolicLink()) {
          const parent = await realpath(dirname(full));
          if (parent !== checkoutRoot && !parent.startsWith(`${checkoutRoot}${sep}`)) continue;
          // Raw bytes, never a decoded string: two targets that differ only
          // in non-UTF8 bytes must not hash to the same name.
          const linkText = await readlink(full, { encoding: "buffer" });
          byPath.set(
            path,
            createHash("sha256").update("octant symlink\0").update(linkText).digest("hex"),
          );
          continue;
        }
        if (stats.isFile()) {
          const resolved = await realpath(full);
          if (resolved === checkoutRoot || resolved.startsWith(`${checkoutRoot}${sep}`))
            hashable.push(path);
        }
      } catch {
        // Missing, dangling or unreadable: no worktree id.
      }
    }
  }
  if (hashable.length > 0) {
    const batch = await run(["hash-object", "--no-filters", "--", ...hashable]);
    const batchIds = batch.stdout.split("\n").filter((line) => line !== "");
    if (
      batch.exitCode === 0 &&
      batchIds.length === hashable.length &&
      batchIds.every((id) => OBJECT_ID_PATTERN.test(id))
    ) {
      hashable.forEach((path, index) => {
        const id = batchIds[index];
        if (id !== undefined) byPath.set(path, id);
      });
    } else {
      for (const path of hashable) {
        const one = await run(["hash-object", "--no-filters", "--", path]);
        if (one.exitCode === 0 && OBJECT_ID_PATTERN.test(one.stdout.trim()))
          byPath.set(path, one.stdout.trim());
      }
    }
  }
  return paths.map((path) => byPath.get(path) ?? null);
}

async function readIndexObjectIds(
  run: (args: readonly string[]) => Promise<CommandResult>,
  paths: ReadonlyArray<string>,
): Promise<Array<string | null>> {
  const listing = await run(["--literal-pathspecs", "ls-files", "--stage", "-z", "--", ...paths]);
  if (listing.exitCode === 0) {
    // `<mode> <oid> <stage>\t<path>`: stage 0 is what `rev-parse :<path>` reads.
    const byPath = new Map<string, string>();
    for (const record of listing.stdout.split("\0")) {
      const tab = record.indexOf("\t");
      if (tab < 0) continue;
      const [, id, stage] = record.slice(0, tab).split(" ");
      if (stage === "0" && id !== undefined && OBJECT_ID_PATTERN.test(id))
        byPath.set(record.slice(tab + 1), id);
    }
    return paths.map((path) => byPath.get(path) ?? null);
  }
  const ids: Array<string | null> = [];
  for (const path of paths) {
    const one = await run(["rev-parse", "--verify", `:${path}`]);
    ids.push(
      one.exitCode === 0 && OBJECT_ID_PATTERN.test(one.stdout.trim()) ? one.stdout.trim() : null,
    );
  }
  return ids;
}

async function readRemotes(
  run: (args: readonly string[]) => Promise<CommandResult>,
): Promise<GitObservation["remotes"] | undefined> {
  const remoteNamesResult = await run(["remote"]);
  if (remoteNamesResult.exitCode !== 0) return undefined;
  const remoteNames = remoteNamesResult.stdout.split("\n").filter(Boolean).sort();
  if (remoteNames.length > MAX_OBSERVED_REMOTES) return undefined;
  const remotes: Array<GitObservation["remotes"][number]> = [];
  for (const name of remoteNames) {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) return undefined;
    const fetch = await run(["remote", "get-url", "--", name]);
    const push = await run(["remote", "get-url", "--push", "--", name]);
    if (fetch.exitCode !== 0 || push.exitCode !== 0) return undefined;
    const fetchUrl = fetch.stdout.trim();
    const pushUrl = push.stdout.trim();
    const credentialed = containsRemoteCredentials(fetchUrl) || containsRemoteCredentials(pushUrl);
    remotes.push({
      name,
      fetchUrl: redactUrl(fetchUrl),
      pushUrl: redactUrl(pushUrl),
      ...(credentialed ? { credentialed: true } : {}),
    });
  }
  return remotes;
}

/** Shared with the environment port so one reading of `--numstat` is parsed one way. */
const ALTERNATES_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["\u0007", "\\a"],
  ["\b", "\\b"],
  ["\f", "\\f"],
  ["\n", "\\n"],
  ["\r", "\\r"],
  ["\t", "\\t"],
  ["\v", "\\v"],
]);

/**
 * A path as Git's alternates file spells it.
 *
 * Entries there are separated by newlines, and a newline is a legal character
 * in a macOS path, so an unquoted entry for such a checkout reads as two
 * directories that do not exist and the merge finds no commits. Git unquotes
 * any entry that begins with a double quote, so every entry is written that
 * way rather than only the ones that would otherwise break.
 */
function quotedAlternatesEntry(path: string): string {
  let escaped = "";
  for (const character of path) {
    if (character === "\\" || character === '"') {
      escaped += `\\${character}`;
      continue;
    }
    const named = ALTERNATES_ESCAPES.get(character);
    if (named !== undefined) {
      escaped += named;
      continue;
    }
    const code = character.codePointAt(0) ?? 0;
    escaped += code < 0x20 || code === 0x7f ? `\\${code.toString(8).padStart(3, "0")}` : character;
  }
  return `"${escaped}"`;
}

const GIT_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** How far back an upstream's reflog is searched for the agent's own push. */
const UPSTREAM_REFLOG_ENTRIES = 50;

export interface GitTreeChange {
  readonly path: string;
  readonly insertions: number;
  readonly deletions: number;
  /** Git counts no lines in a binary file and prints `-` for both. */
  readonly binary: boolean;
}

/**
 * What a turn received from upstream while it ran. `exclude` holds the paths
 * whose whole difference from the starting tree is that incoming change; it is
 * empty when every incoming path was also edited, which the caller reports as
 * included rather than left out.
 */
export type GitIncomingResult =
  | { readonly status: "none" }
  | {
      readonly status: "found";
      readonly head: string;
      readonly commits: number;
      readonly exclude: ReadonlySet<string>;
    };

/**
 * The patch without the blocks of the named paths. A path Git quotes (a name
 * with a control or non-ASCII character) never matches, so it stays rather
 * than a block being guessed at.
 */
export function withoutPaths(patch: string, exclude: ReadonlySet<string> | undefined): string {
  if (exclude === undefined || exclude.size === 0) return patch;
  const header = "diff --git ";
  const kept: string[] = [];
  let start = 0;
  while (start < patch.length) {
    const next = patch.indexOf(`\n${header}`, start + 1);
    const end = next === -1 ? patch.length : next + 1;
    const block = patch.slice(start, end);
    start = end;
    if (!block.startsWith(header)) {
      kept.push(block);
      continue;
    }
    const line = block.slice(
      header.length,
      block.indexOf("\n") === -1 ? undefined : block.indexOf("\n"),
    );
    const length = (line.length - 5) / 2;
    const path = Number.isInteger(length) && length > 0 ? line.slice(2, 2 + length) : undefined;
    if (path !== undefined && line === `a/${path} b/${path}` && exclude.has(path)) continue;
    kept.push(block);
  }
  return kept.join("");
}

export type GitTreeChangesResult =
  | {
      readonly status: "ready";
      readonly changes: ReadonlyArray<GitTreeChange>;
      /** Visible changes that cannot be safely restored as individual files. */
      readonly unsupportedPaths?: ReadonlySet<string>;
    }
  | { readonly status: "unavailable" };

/**
 * With --raw --numstat -z and renames off, Git prefixes the counts with
 * NUL-delimited pairs of mode metadata and one literal path. Require a
 * regular file or absence on each side. A file/directory change also makes
 * the descendants unsafe because restoring the ancestor would recurse.
 */
function parseTreeChanges(output: string) {
  const regular = new Set<string>();
  const deleted = new Set<string>();
  let start = 0;
  while (output[start] === ":") {
    const end = output.indexOf("\0", start);
    const next = output.indexOf("\0", end + 1);
    if (end < 0 || next <= end + 1) return;
    const record = output.slice(start, end);
    if (
      /^:(?:000000|100644|100755) (?:000000|100644|100755) [a-f0-9]+ [a-f0-9]+ [AMD]$/.test(record)
    ) {
      const path = output.slice(end + 1, next);
      regular.add(path);
      if (record.endsWith(" D")) deleted.add(path);
    }
    start = next + 1;
  }
  const changes = parseTreeNumstat(output.slice(start));
  if (!changes) return;
  const unsupportedPaths = new Set<string>();
  const names = new Map<string, string>();
  for (const { path } of changes) {
    const key = path.toLowerCase();
    const other = names.get(key);
    if (other !== undefined) {
      unsupportedPaths.add(other);
      unsupportedPaths.add(path);
    }
    names.set(key, path);
    if (!regular.has(path) || path.startsWith("-") || key.split("/").includes(".git"))
      unsupportedPaths.add(path);
  }
  for (const { path } of changes) {
    const key = path.toLowerCase();
    for (let slash = key.indexOf("/"); slash >= 0; slash = key.indexOf("/", slash + 1)) {
      const ancestor = names.get(key.slice(0, slash));
      if (ancestor !== undefined) {
        unsupportedPaths.add(ancestor);
        unsupportedPaths.add(path);
      }
    }
  }
  return { changes, unsupportedPaths, deleted };
}

/**
 * One row per path from `--numstat -z --no-renames`: `added\tdeleted\tpath\0`.
 *
 * Kept apart from `parseNumstat`, which sums the same output into one total and
 * is shared with the environment port. Anything that does not read as a row
 * voids the whole answer rather than returning the rows before it as if they
 * were everything.
 */
export function parseTreeNumstat(output: string): ReadonlyArray<GitTreeChange> | undefined {
  if (output.length === 0) return [];
  const rows = output.split("\0");
  if (rows[rows.length - 1] === "") rows.pop();
  const changes: GitTreeChange[] = [];
  for (const row of rows) {
    const firstTab = row.indexOf("\t");
    const secondTab = firstTab <= 0 ? -1 : row.indexOf("\t", firstTab + 1);
    if (secondTab === -1) return undefined;
    const addedText = row.slice(0, firstTab);
    const deletedText = row.slice(firstTab + 1, secondTab);
    const path = row.slice(secondTab + 1);
    const insertions = parseNumstatCount(addedText);
    const deletions = parseNumstatCount(deletedText);
    if (path.length === 0 || insertions === undefined || deletions === undefined) return undefined;
    changes.push({ path, insertions, deletions, binary: addedText === "-" && deletedText === "-" });
  }
  return changes;
}

function parsePatchWithNumstat(
  output: string,
):
  | { readonly text: string; readonly counts: NonNullable<ReturnType<typeof parseNumstat>> }
  | undefined {
  if (output === "") return { text: "", counts: { insertions: 0, deletions: 0 } };
  // Git terminates every numstat field with NUL and adds one more before
  // the patch. Rename records have two non-empty paths, so no record can
  // contain two consecutive NUL characters.
  const boundary = output.indexOf("\0\0");
  if (boundary < 0) return undefined;
  const counts = parseNumstat(output.slice(0, boundary + 1));
  return counts === undefined ? undefined : { text: output.slice(boundary + 2), counts };
}

export function parseNumstat(
  output: string,
): { readonly insertions: number; readonly deletions: number } | undefined {
  if (output.length === 0) return { insertions: 0, deletions: 0 };
  const fields = output.split("\0");
  if (fields[fields.length - 1] === "") fields.pop();
  let insertions = 0;
  let deletions = 0;
  for (let index = 0; index < fields.length;) {
    const field = fields[index];
    if (field === undefined) return undefined;
    const firstTab = field.indexOf("\t");
    if (firstTab <= 0) return undefined;
    const secondTab = field.indexOf("\t", firstTab + 1);
    const addedText = field.slice(0, firstTab);
    const deletedText =
      secondTab === -1 ? field.slice(firstTab + 1) : field.slice(firstTab + 1, secondTab);
    const added = parseNumstatCount(addedText);
    const deleted = parseNumstatCount(deletedText);
    if (added === undefined || deleted === undefined) return undefined;
    const nextInsertions = insertions + added;
    const nextDeletions = deletions + deleted;
    if (!Number.isSafeInteger(nextInsertions) || !Number.isSafeInteger(nextDeletions)) {
      return undefined;
    }
    insertions = nextInsertions;
    deletions = nextDeletions;
    // Rename/copy with `-z` is `added\tdeleted\t\0from\0to\0` (and sometimes
    // without the trailing tab). A regular path stays in the same field.
    const renamed = secondTab === -1 || secondTab === field.length - 1;
    if (renamed) {
      if (fields[index + 1] === undefined || fields[index + 2] === undefined) return undefined;
      index += 3;
    } else {
      index += 1;
    }
  }
  return { insertions, deletions };
}

function parseNumstatCount(text: string): number | undefined {
  if (text === "-") return 0;
  // `parseInt` accepts numeric prefixes such as "12invalid". A ready
  // observation cannot invent or undercount totals from a malformed token.
  if (!/^\d+$/.test(text)) return undefined;
  const value = Number.parseInt(text, 10);
  return Number.isSafeInteger(value) ? value : undefined;
}

export function parseStatus(output: string): GitStatusEntry[] | undefined {
  const fields = output.split("\0");
  fields.pop();
  const entries: GitStatusEntry[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index]!;
    if (field.length < 4 || field[2] !== " ") return undefined;
    const entry: GitStatusEntry = {
      // Git collapses an untracked directory to one `dir/` line. The slash is
      // its way of saying "directory", not part of the path: a relative path
      // never ends in one, and left in place it refused the whole observation.
      path: field.slice(3).replace(/\/$/, ""),
      index: field[0]!,
      worktree: field[1]!,
    };
    if (!entry.path || entry.path.includes("\0")) return undefined;
    if (entry.index === "R" || entry.index === "C") {
      const originalPath = fields[index + 1];
      if (!originalPath) return undefined;
      entries.push({ ...entry, originalPath });
      index += 1;
    } else entries.push(entry);
  }
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

function parseWorktrees(output: string): GitObservation["worktrees"] | undefined {
  const entries = [];
  for (const stanza of output.split("\0\0").filter(Boolean)) {
    const values = stanza.split("\0").filter(Boolean);
    const path = values.find((value) => value.startsWith("worktree "))?.slice(9);
    if (!path) return undefined;
    const head = values.find((value) => value.startsWith("HEAD "))?.slice(5) ?? null;
    const branch = values.find((value) => value.startsWith("branch "))?.slice(7) ?? null;
    entries.push({
      path,
      head,
      branch,
      detached: values.includes("detached"),
      bare: values.includes("bare"),
      locked: values.some((value) => value === "locked" || value.startsWith("locked ")),
      prunable: values.some((value) => value === "prunable" || value.startsWith("prunable ")),
    });
  }
  return entries;
}

function boundUtf8(value: string, maximum: number): GitObservation["diff"] {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length <= maximum) return { text: value, byteLength: bytes.length, truncated: false };
  let end = maximum;
  while (end > 0 && (bytes[end] ?? 0) >= 0x80 && (bytes[end] ?? 0) < 0xc0) end -= 1;
  const text = bytes.subarray(0, end).toString("utf8");
  return { text, byteLength: Buffer.byteLength(text), truncated: true };
}

function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return value.replace(/^(https?:\/\/)[^/@]+@/i, "$1");
  }
}

function containsRemoteCredentials(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.password !== "") return true;
    return url.protocol === "https:"
      ? url.username !== ""
      : url.username !== "" && url.username !== "git";
  } catch {
    // SCP-style git@github.com remotes are conventional transport syntax, not
    // credentials. Unknown forms are left to the identity parser to reject.
    return false;
  }
}
