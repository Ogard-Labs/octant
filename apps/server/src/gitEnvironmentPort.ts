import { execFile as nodeExecFile, spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import {
  createGitSeatbeltConfinement,
  prepareGitSeatbeltLaunch,
  type GitSeatbeltPortOptions,
} from "./process/gitSeatbeltLaunch";
import { childProcessEnvironment } from "./childProcessEnvironment";
import { ProcessConfinementError } from "./process/seatbeltProfile";
import {
  parseNumstat,
  parseStatus,
  parseTreeNumstat,
  type GitStatusEntry,
  type GitTreeChange,
} from "./checkout/gitObservationPort";
import { countNewFileLines, type NewFileLines } from "./newFileLines";

export type GitEnvironmentResult =
  | {
      readonly status: "ready";
      readonly repositoryRoot: string;
      readonly worktreeRoot: string;
      readonly branch:
        | { readonly kind: "named"; readonly name: string }
        | { readonly kind: "detached"; readonly oid: string };
      readonly changes: "clean" | "dirty";
      /** Absent when the counts could not be read, which is not the same as zero. */
      readonly insertions?: number;
      readonly deletions?: number;
      /** `insertions` leaves out the lines of some new files. */
      readonly newFilesUncounted?: true;
      /**
       * The files nobody has added to Git and their lines, which no diff names.
       * Host-internal: they join the branch's own totals too.
       */
      readonly newFiles?: { readonly count: number; readonly lines: number };
      readonly changedFileCount?: number;
      readonly commitsAhead?: number;
      /**
       * The paths behind "dirty", from the same status and numstat reads.
       * Absent when either could not be parsed. The Environment contract
       * carries only the first of them.
       */
      readonly changedFiles?: GitEnvironmentChangedFiles;
    }
  | { readonly status: "unavailable" }
  | { readonly status: "failed" };

/** Paths one observation lists before it says the list is truncated. */
export const MAX_GIT_ENVIRONMENT_CHANGED_FILES = 200;

export interface GitEnvironmentChangedFile {
  readonly path: string;
  readonly change: "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflicted";
  /** Absent for a path whose lines were not counted, such as a new file past the bound. */
  readonly insertions?: number;
  readonly deletions?: number;
  readonly binary?: boolean;
}

/** What tracked files change against a branch, from where HEAD left it. */
export interface GitEnvironmentBranchChanges {
  readonly baseRef: string;
  readonly insertions: number;
  readonly deletions: number;
  readonly changedFileCount: number;
}

export interface GitEnvironmentChangedFiles {
  readonly files: ReadonlyArray<GitEnvironmentChangedFile>;
  readonly total: number;
  readonly truncated: boolean;
}

interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
}

interface WorktreeEntry {
  readonly path: string;
  readonly prunable: boolean;
}

export interface GitEnvironmentDependencies {
  readonly realpath: (path: string) => Promise<string>;
  readonly stat: (path: string) => Promise<{ isDirectory(): boolean }>;
  readonly execFile: (
    file: string,
    args: readonly string[],
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
}

const DEFAULT_COMMAND_TIMEOUT_MS = 5_000;
/** Listing the files inside new folders walks them, so it gives up sooner. */
const NEW_FILE_LISTING_TIMEOUT_MS = 1_000;

const liveDependencies: GitEnvironmentDependencies = {
  realpath,
  stat,
  execFile: (file, args, environment, signal) =>
    new Promise((resolve) => {
      nodeExecFile(
        file,
        [...args],
        {
          encoding: "utf8",
          env: environment,
          shell: false,
          signal,
          killSignal: "SIGKILL",
          windowsHide: true,
        },
        (error, stdout) => {
          resolve({
            exitCode: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
            stdout,
          });
        },
      );
    }),
};

const GIT_ENVIRONMENT_ALLOWLIST = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "XDG_CONFIG_HOME",
] as const;

/**
 * The host's own Git environment for a fetch, a pull or a stack rebase
 * outside Strict: the person's configuration, credential helpers and SSH
 * agent, with every prompt off, so a timed fetch never asks for a credential
 * (maintainer decision, 2026-12-07). System configuration stays on: Apple's
 * Git keeps its keychain credential helper there, and without it a fetch the
 * person's own `git pull` makes fails as refused credentials.
 */
export function createHostGitEnvironment(inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // An IDE terminal that started the host can hand down its own askpass,
  // which would open a window on an unattended fetch.
  const {
    GIT_ASKPASS: _gitAskpass,
    SSH_ASKPASS: _sshAskpass,
    ...rest
  } = childProcessEnvironment(inherited);
  return {
    ...rest,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
    SSH_ASKPASS_REQUIRE: "never",
  };
}

/**
 * Run the host's Git in a session of its own, so it has no controlling
 * terminal for SSH to prompt on, and stop the whole process group when the
 * signal fires: a timed-out fetch leaves no `ssh` or `git-remote-https`
 * behind it. Output past 1 MB stops the command.
 */
export function runHostGit(
  args: readonly string[],
  environment: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ exitCode: 1, stdout: "", stderr: "" });
      return;
    }
    const child = spawn("git", [...args], {
      env: environment,
      shell: false,
      detached: true,
      // A detached child on Windows gets its own console; the background
      // fetch runs every few seconds and must not open a window each time.
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stopGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    signal.addEventListener("abort", stopGroup, { once: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > 1024 * 1024) {
        stopGroup();
        return;
      }
      into.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    const finish = (exitCode: number) => {
      signal.removeEventListener("abort", stopGroup);
      resolve({
        exitCode,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    };
    child.on("error", () => finish(1));
    child.on("close", (code) => finish(typeof code === "number" ? code : 1));
  });
}

export function createGitCommandEnvironment(inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
    GIT_OPTIONAL_LOCKS: "0",
    // Git treats a permission error on the user's global config as fatal.
    // The sandbox hides that file on purpose; pointing global config at
    // /dev/null lets the command run from the checkout's own config instead
    // of widening home reads.
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  for (const name of GIT_ENVIRONMENT_ALLOWLIST) {
    const value = inherited[name];
    if (value !== undefined) environment[name] = value;
  }
  return environment;
}

function parseWorktreeEntries(output: string): ReadonlyArray<WorktreeEntry> | undefined {
  const value = output.trim();
  if (value === "") return [];
  const entries: WorktreeEntry[] = [];
  for (const stanza of value.split(/\n\s*\n/)) {
    const lines = stanza.split("\n");
    const first = lines[0];
    if (first === undefined || !first.startsWith("worktree ")) return undefined;
    const path = first.slice("worktree ".length).trim();
    if (path === "" || lines.slice(1).some((line) => line.startsWith("worktree ")))
      return undefined;
    entries.push({
      path,
      prunable: lines.slice(1).some((line) => line === "prunable" || line.startsWith("prunable ")),
    });
  }
  return entries;
}

export class GitEnvironmentPort {
  readonly #dependencies: GitEnvironmentDependencies;
  readonly #commandTimeoutMs: number;
  readonly #activeObservations = new Set<AbortController>();
  readonly #activeCommands = new Set<Promise<CommandResult>>();
  readonly #confinement: ReturnType<typeof createGitSeatbeltConfinement>;
  #closed = false;

  constructor(
    dependencies: GitEnvironmentDependencies = liveDependencies,
    options: { readonly commandTimeoutMs?: number } & GitSeatbeltPortOptions = {},
  ) {
    this.#dependencies = dependencies;
    this.#commandTimeoutMs = options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    this.#confinement = createGitSeatbeltConfinement(options);
  }

  async observe(root: string, signal?: AbortSignal): Promise<GitEnvironmentResult> {
    if (this.#closed) return { status: "failed" };
    const observation = new AbortController();
    const abort = () => observation.abort();
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    this.#activeObservations.add(observation);

    try {
      return await this.#observe(root, observation.signal);
    } finally {
      signal?.removeEventListener("abort", abort);
      this.#activeObservations.delete(observation);
    }
  }

  /**
   * Commits on the remote's branch of this name that HEAD does not have,
   * counted against the remote-tracking ref the last fetch wrote. It reaches
   * no network. Undefined when that ref does not exist or could not be
   * counted, which is not the same as zero.
   */
  async commitsBehind(
    root: string,
    remote: string,
    branch: string,
    signal?: AbortSignal,
  ): Promise<number | undefined> {
    if (this.#closed) return undefined;
    if (!/^[A-Za-z0-9._-]+$/.test(remote) || branch.startsWith("-") || branch.includes(".."))
      return undefined;
    const observation = new AbortController();
    const abort = () => observation.abort();
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    this.#activeObservations.add(observation);
    try {
      const canonicalRoot = await this.#dependencies.realpath(root);
      const tracking = `refs/remotes/${remote}/${branch}`;
      const exists = await this.#run(
        ["-C", canonicalRoot, "rev-parse", "--verify", "--quiet", `${tracking}^{commit}`],
        observation.signal,
      );
      if (exists.exitCode !== 0) return undefined;
      const counted = await this.#run(
        ["-C", canonicalRoot, "rev-list", "--count", `HEAD..${tracking}`, "--"],
        observation.signal,
      );
      if (counted.exitCode !== 0) return undefined;
      const count = Number(counted.stdout.trim());
      return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
    } catch {
      return undefined;
    } finally {
      signal?.removeEventListener("abort", abort);
      this.#activeObservations.delete(observation);
    }
  }

  /**
   * What the working tree's tracked files change against this branch, counted
   * from the commit HEAD left it at: commits and uncommitted work together. The
   * remote's copy of the branch is read first, as the last fetch wrote it, and
   * the local branch stands in where there is none. It reaches no network.
   * Undefined when neither exists or the lines could not be counted.
   */
  async branchChanges(
    root: string,
    remote: string,
    branch: string,
    signal?: AbortSignal,
  ): Promise<GitEnvironmentBranchChanges | undefined> {
    if (this.#closed) return undefined;
    if (!/^[A-Za-z0-9._-]+$/.test(remote) || branch.startsWith("-") || branch.includes(".."))
      return undefined;
    const observation = new AbortController();
    const abort = () => observation.abort();
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    this.#activeObservations.add(observation);
    try {
      const canonicalRoot = await this.#dependencies.realpath(root);
      const run = (args: readonly string[]) =>
        this.#run(["-C", canonicalRoot, ...args], observation.signal);
      for (const candidate of [
        { baseRef: `${remote}/${branch}`, ref: `refs/remotes/${remote}/${branch}` },
        { baseRef: branch, ref: `refs/heads/${branch}` },
      ]) {
        const parted = await run(["merge-base", candidate.ref, "HEAD"]);
        const commit = parted.stdout.trim();
        if (parted.exitCode !== 0 || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commit)) continue;
        const numstat = await run([
          "diff",
          "--numstat",
          "-z",
          "--no-renames",
          "--no-ext-diff",
          "--no-color",
          commit,
          "--",
        ]);
        const files = numstat.exitCode === 0 ? parseTreeNumstat(numstat.stdout) : undefined;
        if (files === undefined) return undefined;
        return {
          baseRef: candidate.baseRef,
          insertions: files.reduce((total, file) => total + file.insertions, 0),
          deletions: files.reduce((total, file) => total + file.deletions, 0),
          changedFileCount: files.length,
        };
      }
      return undefined;
    } catch {
      return undefined;
    } finally {
      signal?.removeEventListener("abort", abort);
      this.#activeObservations.delete(observation);
    }
  }

  /**
   * The branch a remote names as its default, read from the
   * `refs/remotes/<remote>/HEAD` a clone or `git remote set-head` wrote. It
   * reaches no network; undefined when that ref is missing.
   */
  async remoteDefaultBranch(
    root: string,
    remote: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    if (this.#closed || !/^[A-Za-z0-9._-]+$/.test(remote)) return undefined;
    const observation = new AbortController();
    const abort = () => observation.abort();
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    this.#activeObservations.add(observation);
    try {
      const canonicalRoot = await this.#dependencies.realpath(root);
      const result = await this.#run(
        ["-C", canonicalRoot, "symbolic-ref", "--quiet", `refs/remotes/${remote}/HEAD`],
        observation.signal,
      );
      const prefix = `refs/remotes/${remote}/`;
      const ref = result.stdout.trim();
      return result.exitCode === 0 && ref.startsWith(prefix) && ref.length > prefix.length
        ? ref.slice(prefix.length)
        : undefined;
    } catch {
      return undefined;
    } finally {
      signal?.removeEventListener("abort", abort);
      this.#activeObservations.delete(observation);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const observation of this.#activeObservations) observation.abort();
    await Promise.allSettled(this.#activeCommands);
  }

  async #observe(root: string, signal: AbortSignal): Promise<GitEnvironmentResult> {
    if (signal.aborted) return { status: "failed" };
    let canonicalRoot: string;
    try {
      canonicalRoot = await this.#dependencies.realpath(root);
      const details = await this.#dependencies.stat(canonicalRoot);
      if (!details.isDirectory()) return { status: "unavailable" };
    } catch {
      return { status: "unavailable" };
    }

    const run = (args: readonly string[]) => this.#run(args, signal);

    let topLevel: CommandResult;
    try {
      topLevel = await run(["-C", canonicalRoot, "rev-parse", "--show-toplevel"]);
    } catch {
      return { status: "unavailable" };
    }
    if (topLevel.exitCode !== 0 || !topLevel.stdout.trim()) return { status: "unavailable" };

    try {
      const canonicalTopLevel = await this.#dependencies.realpath(topLevel.stdout.trim());
      const [worktrees, symbolic, status, numstat] = await Promise.all([
        run(["-C", canonicalRoot, "worktree", "list", "--porcelain"]),
        run(["-C", canonicalRoot, "symbolic-ref", "--quiet", "--short", "HEAD"]),
        run([
          "-C",
          canonicalRoot,
          "status",
          "--porcelain=v1",
          "--branch",
          "-z",
          "--untracked-files=normal",
        ]),
        // Against HEAD, so the totals are what this tree has changed and not
        // yet committed — the same thing "dirty" is claiming.
        run([
          "-C",
          canonicalRoot,
          "diff",
          "--numstat",
          "-z",
          // One row per path, so the per-file rows below parse; a rename then
          // reads as the path that went and the path that came.
          "--no-renames",
          "--no-ext-diff",
          "--no-color",
          "HEAD",
          "--",
        ]),
      ]);
      if (worktrees.exitCode !== 0) return { status: "failed" };
      if (status.exitCode !== 0) return { status: "failed" };

      const worktreeEntries = parseWorktreeEntries(worktrees.stdout);
      if (worktreeEntries === undefined || worktreeEntries.length === 0)
        return { status: "failed" };

      const [firstWorktree] = worktreeEntries;
      if (firstWorktree === undefined) return { status: "failed" };
      const repositoryRoot = await this.#dependencies.realpath(firstWorktree.path);
      let worktreeRoot: string | undefined;
      for (const entry of worktreeEntries) {
        try {
          const canonicalEntry = await this.#dependencies.realpath(entry.path);
          if (canonicalEntry === canonicalTopLevel) worktreeRoot = canonicalEntry;
        } catch {
          if (!entry.prunable) return { status: "failed" };
        }
      }
      if (!repositoryRoot || !worktreeRoot) return { status: "failed" };

      let branch:
        | { readonly kind: "named"; readonly name: string }
        | {
            readonly kind: "detached";
            readonly oid: string;
          };
      if (symbolic.exitCode === 0) {
        const name = symbolic.stdout.trim();
        if (!name) return { status: "failed" };
        branch = { kind: "named", name };
      } else if (symbolic.exitCode === 1) {
        const oid = await run(["-C", canonicalRoot, "rev-parse", "--verify", "HEAD"]);
        const identity = oid.stdout.trim();
        if (oid.exitCode !== 0 || !/^[0-9a-f]{40}$/.test(identity)) return { status: "failed" };
        branch = { kind: "detached", oid: identity };
      } else return { status: "failed" };

      // A repository with no commits has no HEAD to diff against, and a failed
      // count is reported as absent rather than as zero.
      const lineCounts = numstat.exitCode === 0 ? parseNumstat(numstat.stdout) : undefined;
      const { body: statusBody, commitsAhead } = splitBranchStatusHeader(status.stdout);
      const entries = await this.#withFilesInNewFolders(
        canonicalRoot,
        statusBody,
        parseStatus(statusBody),
        signal,
      );
      // `git diff` never names a file nobody has added yet, so the lines of new
      // files are read here and join the same totals.
      const newFiles =
        entries === undefined || lineCounts === undefined
          ? undefined
          : await countNewFileLines(
              worktreeRoot,
              entries.filter(isUntracked).map((entry) => entry.path),
              signal,
            );
      const newLines = [...(newFiles?.values() ?? [])];
      const newLineTotal = newLines.reduce(
        (total, file) => total + (file.kind === "lines" ? file.lines : 0),
        0,
      );
      const changedFiles =
        entries === undefined
          ? undefined
          : listChangedFiles(
              entries,
              numstat.exitCode === 0 ? numstat.stdout : undefined,
              newFiles,
            );
      return {
        status: "ready",
        repositoryRoot,
        worktreeRoot,
        branch,
        changes: statusBody.trim() ? "dirty" : "clean",
        ...(lineCounts === undefined
          ? {}
          : {
              insertions: lineCounts.insertions + newLineTotal,
              deletions: lineCounts.deletions,
              ...(newLines.length === 0
                ? {}
                : { newFiles: { count: newLines.length, lines: newLineTotal } }),
              ...(newLines.some((file) => file.kind === "uncounted")
                ? { newFilesUncounted: true as const }
                : {}),
            }),
        ...(changedFiles === undefined
          ? {}
          : { changedFileCount: changedFiles.total, changedFiles }),
        ...(commitsAhead === undefined ? {} : { commitsAhead }),
      };
    } catch {
      return { status: "failed" };
    }
  }

  /**
   * Status names a new folder once however many files it holds. This puts the
   * files in its place, so they are counted as a turn's own list counts them.
   * A folder too large to list in time stays the one entry it was.
   */
  async #withFilesInNewFolders(
    root: string,
    statusBody: string,
    entries: ReadonlyArray<GitStatusEntry> | undefined,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<GitStatusEntry> | undefined> {
    const holdsNewFolder = statusBody
      .split("\0")
      .some((field) => field.startsWith("?? ") && field.endsWith("/"));
    if (entries === undefined || !holdsNewFolder) return entries;
    const listed = await this.#run(
      [
        "-C",
        root,
        "ls-files",
        "--others",
        "--exclude-standard",
        "--full-name",
        "-z",
        "--",
        // From the top of the checkout, as status is, also when the root is a
        // folder inside it.
        ":/",
      ],
      signal,
      Math.min(this.#commandTimeoutMs, NEW_FILE_LISTING_TIMEOUT_MS),
    );
    if (listed.exitCode !== 0) return entries;
    const files = listed.stdout
      .split("\0")
      .filter((path) => path !== "")
      .map((path) => ({ path: path.replace(/\/$/, ""), index: "?", worktree: "?" }));
    return [...entries.filter((entry) => !isUntracked(entry)), ...files].sort((left, right) =>
      left.path.localeCompare(right.path),
    );
  }

  async #run(
    args: readonly string[],
    observationSignal: AbortSignal,
    timeoutMs = this.#commandTimeoutMs,
  ): Promise<CommandResult> {
    if (observationSignal.aborted) return { exitCode: -1, stdout: "" };
    const command = new AbortController();
    const abort = () => command.abort();
    observationSignal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, timeoutMs);
    const aborted = new Promise<CommandResult>((resolve) => {
      command.signal.addEventListener("abort", () => resolve({ exitCode: -1, stdout: "" }), {
        once: true,
      });
    });
    const execution = Promise.resolve()
      .then(() => {
        const checkoutRoot = args[0] === "-C" ? args[1] : undefined;
        if (checkoutRoot === undefined || !isAbsolute(checkoutRoot)) {
          throw new ProcessConfinementError(
            "invalid-configuration",
            "Git environment commands require an absolute -C checkout root.",
          );
        }
        // Every command this port runs reads: rev-parse, worktree list,
        // symbolic-ref, status, ls-files, merge-base and diff, with GIT_OPTIONAL_LOCKS=0 so even
        // the index stays untouched. It therefore takes the launch's
        // read-only default and never receives the out-of-root write grant.
        const launch = prepareGitSeatbeltLaunch({
          confinement: this.#confinement.confinement,
          platform: this.#confinement.platform,
          gitExecutable: this.#confinement.gitExecutable,
          checkoutRoot,
          args,
          temporaryDirectory: this.#confinement.temporaryDirectory,
          networkEgress: this.#confinement.networkEgress,
        });
        return this.#dependencies.execFile(
          launch.command,
          launch.args,
          createGitCommandEnvironment(process.env),
          command.signal,
        );
      })
      .catch(() => ({ exitCode: -1, stdout: "" }));
    this.#activeCommands.add(execution);
    try {
      const result = await Promise.race([execution, aborted]);
      if (!command.signal.aborted) return result;
      await execution;
      return { exitCode: -1, stdout: "" };
    } finally {
      clearTimeout(timeout);
      observationSignal.removeEventListener("abort", abort);
      this.#activeCommands.delete(execution);
    }
  }
}

function isUntracked(entry: GitStatusEntry): boolean {
  return entry.index === "?" && entry.worktree === "?";
}

/**
 * Join status (which paths differ, including untracked ones a diff never
 * names) with numstat (how many lines each tracked path changed against HEAD)
 * and the lines read from new files. Status is the list: a file nobody has
 * added yet is still an uncommitted change. A numstat that failed or did not
 * parse leaves the counts absent rather than zero.
 */
function listChangedFiles(
  entries: ReadonlyArray<GitStatusEntry>,
  numstatOutput: string | undefined,
  newFiles: ReadonlyMap<string, NewFileLines> | undefined,
): GitEnvironmentChangedFiles {
  const counts = new Map(
    (numstatOutput === undefined ? [] : (parseTreeNumstat(numstatOutput) ?? [])).map((row) => [
      row.path,
      row,
    ]),
  );
  const files = entries.slice(0, MAX_GIT_ENVIRONMENT_CHANGED_FILES).map((entry) => {
    // Numstat runs with --no-renames, so a rename arrives as an insertion row
    // for the new path and a deletion row for the old one. Reading only the
    // new path dropped the deletions the checkout's totals still count.
    const count = isUntracked(entry)
      ? newFileCount(entry.path, newFiles?.get(entry.path))
      : entry.index === "R" && entry.originalPath !== undefined
        ? combineCounts(counts.get(entry.path), counts.get(entry.originalPath))
        : counts.get(entry.path);
    return {
      path: entry.path,
      change: changeKind(entry.index, entry.worktree),
      ...(count === undefined
        ? {}
        : {
            insertions: count.insertions,
            deletions: count.deletions,
            ...(count.binary ? { binary: true } : {}),
          }),
    } satisfies GitEnvironmentChangedFile;
  });
  return { files, total: entries.length, truncated: files.length < entries.length };
}

function newFileCount(path: string, read: NewFileLines | undefined): GitTreeChange | undefined {
  if (read === undefined || read.kind === "uncounted") return undefined;
  return {
    path,
    insertions: read.kind === "lines" ? read.lines : 0,
    deletions: 0,
    binary: read.kind === "binary",
  };
}

function combineCounts(
  current: GitTreeChange | undefined,
  original: GitTreeChange | undefined,
): GitTreeChange | undefined {
  if (current === undefined || original === undefined) return current ?? original;
  return {
    path: current.path,
    insertions: current.insertions + original.insertions,
    deletions: current.deletions + original.deletions,
    binary: current.binary || original.binary,
  };
}

function changeKind(index: string, worktree: string): GitEnvironmentChangedFile["change"] {
  if (index === "?" && worktree === "?") return "untracked";
  if (index === "U" || worktree === "U" || (index === "A" && worktree === "A")) {
    return "conflicted";
  }
  if (index === "R" || index === "C") return "renamed";
  if (index === "A") return "added";
  if (index === "D" || worktree === "D") return "deleted";
  return "modified";
}

/**
 * Separates the leading `## ...` branch header produced by `git status
 * --porcelain=v1 --branch -z` from the path entries that follow, and reads
 * `commitsAhead` when a non-gone upstream tracking branch is reported.
 */
function splitBranchStatusHeader(output: string): {
  readonly body: string;
  readonly commitsAhead?: number;
} {
  if (!output.startsWith("## ")) return { body: output };
  const nul = output.indexOf("\0");
  const header = nul === -1 ? output.slice(3) : output.slice(3, nul);
  const body = nul === -1 ? "" : output.slice(nul + 1);
  // Upstream tracking lines take the form `<local>...<remote>` optionally
  // followed by ` [ahead N]`, ` [behind M]`, ` [ahead N, behind M]`, or ` [gone]`.
  if (!header.includes("...")) return { body };
  const bracket = header.match(/\s\[([^\]]+)\]$/);
  if (bracket === null) return { body, commitsAhead: 0 };
  const details = bracket[1] ?? "";
  if (details.includes("gone")) return { body };
  const aheadMatch = details.match(/\bahead\s+(\d+)\b/);
  if (aheadMatch === null) return { body, commitsAhead: 0 };
  const count = Number(aheadMatch[1]);
  return Number.isSafeInteger(count) && count >= 0 ? { body, commitsAhead: count } : { body };
}
