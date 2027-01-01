import {
  MAX_CODE_SELECTED_GIT_HUNKS,
  type CodeCheckpoint,
  type CodeGitHunkScope,
  type CodeRelativePath,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { prepareGitHunks, selectedGitHunkPatch, type GitHunkComparison } from "./gitHunks";
import type { GitMutationPort, GitMutationResult, GitTreeSnapshot } from "./gitMutationPort";
import type {
  GitBranchComparisonResult,
  GitDiffOptions,
  GitIncomingResult,
  GitObservation,
  GitObservationPort,
  GitObservationResult,
  GitScopedDiffResult,
  GitStatusEntry,
  GitTreeChangesResult,
} from "./gitObservationPort";

interface ObservationPort {
  coveredByCheckout?: GitObservationPort["coveredByCheckout"];
  observe(
    root: string,
    signal?: AbortSignal,
    options?: GitDiffOptions & { readonly untrackedFiles?: "all" },
  ): Promise<GitObservationResult>;
  observeRemotes?(
    root: string,
    signal?: AbortSignal,
  ): Promise<GitObservation["remotes"] | undefined>;
  /**
   * Optional: an observation fake that only answers `observe` reports no
   * scoped diff rather than being unusable.
   */
  readDiff?: (
    input: Parameters<GitObservationPort["readDiff"]>[0],
    signal?: AbortSignal,
  ) => Promise<GitScopedDiffResult>;
  /**
   * Optional: an observation fake without it reports a run's comparison
   * unavailable rather than being unusable.
   */
  compareBranch?: (
    input: Parameters<GitObservationPort["compareBranch"]>[0],
    signal?: AbortSignal,
  ) => Promise<GitBranchComparisonResult>;
  /**
   * Optional: an observation fake without it reports no change list rather
   * than being unusable.
   */
  readTreeChanges?: (
    input: Parameters<GitObservationPort["readTreeChanges"]>[0],
    signal?: AbortSignal,
  ) => Promise<GitTreeChangesResult>;
  readCommittedTextFile?: GitObservationPort["readCommittedTextFile"];
  readCapturedFile?: GitObservationPort["readCapturedFile"];
  /**
   * Optional: an observation fake without it leaves everything a turn
   * received from upstream in its comparison.
   */
  readIncoming?: (
    input: Parameters<GitObservationPort["readIncoming"]>[0],
    signal?: AbortSignal,
  ) => Promise<GitIncomingResult>;
  readTreeDiff?: (
    input: Parameters<GitObservationPort["readTreeDiff"]>[0],
    signal?: AbortSignal,
  ) => Promise<GitScopedDiffResult>;
  /** Optional: an observation fake without it refuses a named head as unavailable. */
  branchWorktree?: GitObservationPort["branchWorktree"];
}

export type GitCapturedChangesResult = GitTreeChangesResult & {
  /**
   * What the checkout received from upstream while the turn ran, when HEAD
   * moved that way. `excluded` says its files are left out of `changes` and
   * the patch; false means every one of them was also edited, so they stay.
   */
  readonly incoming?: {
    readonly head: string;
    readonly commits: number;
    readonly excluded: boolean;
  };
  readonly snapshot?: GitTreeSnapshot;
  readonly capture?: {
    readonly from: string;
    readonly to: string;
    readonly diff: GitObservation["diff"];
  };
};

interface MutationPort {
  localCheckoutRoot?: GitMutationPort["localCheckoutRoot"];
  applyHunks?: GitMutationPort["applyHunks"];
  stage(
    input: Parameters<GitMutationPort["stage"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  unstage(
    input: Parameters<GitMutationPort["unstage"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  discard(
    input: Parameters<GitMutationPort["discard"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  commit(
    input: Parameters<GitMutationPort["commit"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  push(
    input: Parameters<GitMutationPort["push"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  revertCommit(
    input: Parameters<GitMutationPort["revertCommit"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  /** Optional: a mutation fake without it refuses a branch switch as failed. */
  switchBranch?(
    input: Parameters<GitMutationPort["switchBranch"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  /** Optional: a mutation fake without it makes no branch. */
  createBranch?(
    input: Parameters<GitMutationPort["createBranch"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  snapshotWorkingTree(
    input: Parameters<GitMutationPort["snapshotWorkingTree"]>[0],
    signal?: AbortSignal,
  ): Promise<Awaited<ReturnType<GitMutationPort["snapshotWorkingTree"]>>>;
  /** Optional: a mutation fake without it removes its scratch index before answering. */
  captureWorkingTree?: GitMutationPort["captureWorkingTree"];
  restoreWorkingTree(
    input: Parameters<GitMutationPort["restoreWorkingTree"]>[0],
    signal?: AbortSignal,
  ): Promise<GitMutationResult>;
  releaseCheckpoint(
    input: Parameters<GitMutationPort["releaseCheckpoint"]>[0],
    signal?: AbortSignal,
  ): Promise<void>;
  /** Optional: a mutation fake without it cannot settle a push the host lost. */
  remoteHead?: GitMutationPort["remoteHead"];
  /** Optional: a mutation fake without it refuses a pull as unavailable. */
  fastForward?: GitMutationPort["fastForward"];
  /** Optional: a mutation fake without it leaves the background fetch off. */
  fetchRemote?: GitMutationPort["fetchRemote"];
  /** Optional: a mutation fake without it refuses to bring a run home. */
  mergeBranch?: (
    input: Parameters<GitMutationPort["mergeBranch"]>[0],
    signal?: AbortSignal,
  ) => Promise<GitMutationResult>;
}

export type GitServiceResult =
  | GitMutationResult
  | {
      readonly status: "rejected";
      readonly reason:
        | "stale-state"
        | "unlisted-path"
        | "untracked-path"
        | "staged-summary-mismatch"
        | "approval-required"
        | "detached-head"
        | "unborn-head"
        | "branch-mismatch"
        | "remote-unavailable"
        | "dirty-checkout"
        | "invalid-branch"
        | "branch-in-use"
        | "branch-exists"
        | "unsupported-git";
    }
  | { readonly status: "unavailable" };

export type GitCheckpointResult =
  | { readonly status: "captured"; readonly snapshot: GitTreeSnapshot }
  | { readonly status: "unavailable" };

export interface GitRewindCheck {
  readonly current: (snapshot: GitTreeSnapshot) => boolean;
  /** A folder restore is explicit. An empty path list is never the whole checkout. */
  readonly paths: ReadonlyArray<CodeRelativePath> | "folder";
}

export interface GitCommitCheck {
  readonly run: () => Promise<string | undefined>;
  readonly current: () => boolean;
}

export class GitService {
  readCommittedTextFile(
    input: Parameters<GitObservationPort["readCommittedTextFile"]>[0],
    signal?: AbortSignal,
  ) {
    return this.#observation.readCommittedTextFile?.(input, signal);
  }

  readCapturedFile(
    input: Parameters<GitObservationPort["readCapturedFile"]>[0],
    signal?: AbortSignal,
  ) {
    return this.#observation.readCapturedFile?.(input, signal);
  }

  reverseCapturedFile(
    checkoutId: string,
    input: Parameters<GitMutationPort["applyHunks"]>[0],
    signal?: AbortSignal,
  ) {
    return this.#serialized({ checkoutId, checkoutRoot: input.checkoutRoot }, async () =>
      this.#mutation.applyHunks?.(input, signal),
    );
  }

  get supportsCapturedDiff(): boolean {
    return (
      this.#observation.readTreeChanges !== undefined &&
      this.#observation.readTreeDiff !== undefined
    );
  }
  readonly #observation: ObservationPort;
  readonly #mutation: MutationPort;
  static readonly #localQueues = new Map<string, Promise<void>>();
  readonly #queues = new Map<string, Promise<void>>();
  readonly #inFlightObservations = new Map<
    string,
    {
      readonly controller: AbortController;
      readonly promise: Promise<GitObservationResult>;
      participants: number;
    }
  >();

  constructor(
    observation: ObservationPort | GitObservationPort,
    mutation: MutationPort | GitMutationPort,
  ) {
    this.#observation = observation;
    this.#mutation = mutation;
  }

  async coveredByCheckout(
    folder: string,
    observedRoots: ReadonlyArray<string>,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return this.#observation.coveredByCheckout?.(folder, observedRoots, signal) ?? false;
  }

  observe(
    root: string,
    signal?: AbortSignal,
    options?: GitDiffOptions & { readonly untrackedFiles?: "all" },
  ): Promise<GitObservationResult> {
    if (signal?.aborted === true) {
      return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    }
    const key = [
      root,
      options?.untrackedFiles ?? "",
      options?.ignoreWhitespace === true ? "w" : "",
      ...(options?.diffPaths ?? []),
    ].join("\0");
    let shared = this.#inFlightObservations.get(key);
    if (shared === undefined) {
      const controller = new AbortController();
      const promise = this.#observation.observe(root, controller.signal, options);
      shared = { controller, promise, participants: 0 };
      this.#inFlightObservations.set(key, shared);
      void promise
        .finally(() => {
          if (this.#inFlightObservations.get(key) === shared) {
            this.#inFlightObservations.delete(key);
          }
        })
        .catch(() => undefined);
    }
    const entry = shared;
    entry.participants += 1;
    const leave = () => {
      entry.participants -= 1;
      if (entry.participants === 0 && this.#inFlightObservations.get(key) === entry) {
        this.#inFlightObservations.delete(key);
        entry.controller.abort();
      }
    };
    if (signal === undefined) {
      return entry.promise.finally(leave);
    }
    return new Promise<GitObservationResult>((resolve, reject) => {
      let settled = false;
      const finish = (outcome: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        leave();
        outcome();
      };
      const onAbort = () => {
        finish(() => reject(signal.reason ?? new DOMException("Aborted", "AbortError")));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      entry.promise.then(
        (result) => finish(() => resolve(result)),
        (error) => finish(() => reject(error)),
      );
    });
  }

  observeRemotes(
    root: string,
    signal?: AbortSignal,
  ): Promise<GitObservation["remotes"] | undefined> {
    return this.#observation.observeRemotes?.(root, signal) ?? Promise.resolve(undefined);
  }

  /** Read one named slice of the checkout's changes. Read-only, so unqueued. */
  async readDiff(
    input: Parameters<GitObservationPort["readDiff"]>[0],
    signal?: AbortSignal,
  ): Promise<GitScopedDiffResult> {
    return (await this.#observation.readDiff?.(input, signal)) ?? { status: "unavailable" };
  }

  prepareHunks(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly scope: CodeGitHunkScope;
      readonly current: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitHunkComparison | { readonly status: "unavailable" }> {
    return this.#serialized(input, () => this.#hunks(input, signal));
  }

  applyHunks(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly scope: CodeGitHunkScope;
      readonly action: "stage" | "unstage" | "reverse";
      readonly expectedStateToken: string;
      readonly expectedDigest: string;
      readonly selected: readonly string[];
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly current: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitMutationResult | { readonly status: "unavailable" }> {
    return this.#serialized(input, async () => {
      if (input.executionPolicy === "plan") return { status: "rejected", reason: "read-only" };
      if (
        input.scope !== (input.action === "unstage" ? "staged" : "unstaged") ||
        input.selected.length > MAX_CODE_SELECTED_GIT_HUNKS
      )
        return { status: "rejected", reason: "invalid-hunks" };
      const comparison = await this.#hunks(input, signal);
      if (
        comparison.status !== "ready" ||
        comparison.stateToken !== input.expectedStateToken ||
        comparison.digest !== input.expectedDigest
      )
        return { status: "rejected", reason: "stale-state" };
      const patch = selectedGitHunkPatch(
        comparison,
        input.selected,
        input.action === "stage" ? "forward" : "reverse",
      );
      if (patch === undefined) return { status: "rejected", reason: "invalid-hunks" };
      if (this.#mutation.applyHunks === undefined) return { status: "unavailable" };
      return this.#mutation.applyHunks(
        {
          checkoutRoot: input.checkoutRoot,
          action: input.action,
          patch,
          executionPolicy: input.executionPolicy,
          current: input.current,
          beforeApply: async () => {
            const fresh = await this.#hunks(input, signal);
            return (
              fresh.status === "ready" &&
              fresh.stateToken === comparison.stateToken &&
              fresh.digest === comparison.digest
            );
          },
        },
        signal,
      );
    });
  }

  async #hunks(
    input: {
      readonly checkoutRoot: string;
      readonly scope: CodeGitHunkScope;
      readonly current: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitHunkComparison | { readonly status: "unavailable" }> {
    const current = () => {
      try {
        return signal?.aborted !== true && input.current();
      } catch {
        return false;
      }
    };
    if (!current()) return { status: "unavailable" };
    const before = await this.#ready(input.checkoutRoot, signal);
    if (before === undefined || !current()) return { status: "unavailable" };
    const diff = await this.#observation.readDiff?.(
      { checkoutRoot: input.checkoutRoot, scope: { kind: input.scope }, canonicalHunks: true },
      signal,
    );
    if (diff?.status !== "ready" || !current()) return { status: "unavailable" };
    const after = await this.#ready(input.checkoutRoot, signal);
    if (after === undefined || before.stateToken !== after.stateToken || !current())
      return { status: "unavailable" };
    return prepareGitHunks(input.scope, after, diff);
  }

  /** Where a local branch is checked out. Read-only, so unqueued. */
  async branchWorktree(
    root: string,
    branch: string,
    signal?: AbortSignal,
    remote?: string,
  ): ReturnType<GitObservationPort["branchWorktree"]> {
    return (
      (await this.#observation.branchWorktree?.(root, branch, signal, remote)) ?? {
        status: "unavailable",
      }
    );
  }

  /** Measure one branch against another. Read-only, so unqueued. */
  async compareBranch(
    input: Parameters<GitObservationPort["compareBranch"]>[0],
    signal?: AbortSignal,
  ): Promise<GitBranchComparisonResult> {
    return (await this.#observation.compareBranch?.(input, signal)) ?? { status: "unavailable" };
  }

  /**
   * Merge a run's branch into the branch its checkout is on.
   *
   * Serialized against that checkout like every other mutation, and refused
   * outright when the checkout is not clean — the caller has already decided
   * that it should be, and re-checking here is what keeps a merge from landing
   * on work that arrived in between.
   */
  mergeBranch(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly branch: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** Whether whoever asked may still have it done, asked as the merge starts. */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.changedPaths.length > 0) return { status: "rejected", reason: "dirty-checkout" };
      const merge = this.#mutation.mergeBranch;
      if (merge === undefined) return { status: "unavailable" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      return merge(
        {
          checkoutRoot: current.checkoutRoot,
          branch: input.branch,
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  stage(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly paths: readonly string[];
      readonly expectedStateToken: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** The live admission, asked again inside the queue, as for a switch. */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      const changed = new Set(current.changedPaths);
      if (input.paths.some((path) => !changed.has(path)))
        return { status: "rejected", reason: "unlisted-path" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      return this.#mutation.stage(
        {
          checkoutRoot: current.checkoutRoot,
          paths: input.paths,
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  /**
   * Take the listed paths back out of the index. The listing is checked
   * against the staged set the caller saw, so a path that is not actually
   * staged is refused rather than silently doing nothing.
   */
  unstage(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly paths: readonly string[];
      readonly expectedStateToken: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** The live admission, asked again inside the queue, as for a switch. */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      // A staged rename is one entry occupying two paths. Git's pathspec
      // applies only to the paths it is given, so both sides have to be
      // accepted or unstaging a rename is refused as an unlisted path.
      const staged = new Set(
        current.stagedSummary.flatMap((entry) =>
          entry.originalPath === undefined ? [entry.path] : [entry.path, entry.originalPath],
        ),
      );
      if (input.paths.some((path) => !staged.has(path)))
        return { status: "rejected", reason: "unlisted-path" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      return this.#mutation.unstage(
        {
          checkoutRoot: current.checkoutRoot,
          paths: input.paths,
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  /**
   * Throw away uncommitted changes to the listed paths. The listing is checked
   * against the same observation the caller saw — a stale token, a path the
   * checkout does not report as changed, or an untracked path is refused
   * rather than resolved generously, because the loss cannot be undone.
   */
  discard(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly paths: readonly string[];
      readonly expectedStateToken: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** The live admission, asked again inside the queue, as for a switch. */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      const changed = new Set(current.changedPaths);
      if (input.paths.some((path) => !changed.has(path)))
        return { status: "rejected", reason: "unlisted-path" };
      const untracked = new Set(
        current.statusEntries
          .filter((entry) => entry.index === "?" || entry.worktree === "?")
          .map((entry) => entry.path),
      );
      if (input.paths.some((path) => untracked.has(path)))
        return { status: "rejected", reason: "untracked-path" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      return this.#mutation.discard(
        {
          checkoutRoot: current.checkoutRoot,
          paths: input.paths,
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  commit(
    input: {
      readonly beforeCommit?: GitCommitCheck;
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly message: string;
      readonly expectedStateToken: string;
      readonly stagedSummary: readonly GitStatusEntry[];
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** The live admission, asked again inside the queue, as for a switch. */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      if (!sameSummary(current.stagedSummary, input.stagedSummary))
        return { status: "rejected", reason: "staged-summary-mismatch" };
      if (input.beforeCommit !== undefined) {
        const blocked = await input.beforeCommit.run();
        if (blocked !== undefined) return { status: "failed", detail: blocked };
        const refreshed = await this.#ready(input.checkoutRoot, signal);
        if (refreshed?.stateToken !== current.stateToken || !input.beforeCommit.current())
          return { status: "rejected", reason: "stale-state" };
      }
      const { beforeCommit, current: admitted } = input;
      const beforeWrite = () => beforeCommit?.current() !== false && admitted?.() !== false;
      if (!beforeWrite()) return { status: "rejected", reason: "stale-state" };
      return this.#mutation.commit(
        {
          checkoutRoot: current.checkoutRoot,
          message: input.message,
          stagedSummary: input.stagedSummary,
          ...(beforeCommit === undefined && admitted === undefined ? {} : { beforeWrite }),
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  /**
   * Record the checkout's current content so it can be put back later.
   *
   * This writes Git objects and a ref anchoring them, and nothing else: no
   * commit, no branch, no change the user can see. Taking a checkpoint
   * therefore never needs a state token and never fails a turn — a checkout
   * that cannot be read simply produces no checkpoint, and the turn runs
   * without one.
   *
   * The anchor is kept for as long as the checkout is, because every journaled
   * turn stays restorable; only removing the checkout retires them.
   */
  checkpoint(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
    },
    signal?: AbortSignal,
  ): Promise<GitCheckpointResult> {
    const capture = {
      checkoutRoot: input.checkoutRoot,
      checkoutId: input.checkoutId,
      ...mutationPolicy(input.executionPolicy),
    };
    // The turn waits for the trees and their anchors, not for the scratch
    // index's removal: the caller is answered first, and the checkout's queue
    // stays held until the removal ends, so no other Git work runs beside it.
    return new Promise<GitCheckpointResult>((resolve, reject) => {
      this.#serialized(input, async () => {
        const captured =
          this.#mutation.captureWorkingTree === undefined
            ? {
                result: await this.#mutation.snapshotWorkingTree(capture, signal),
                removed: Promise.resolve(),
              }
            : await this.#mutation.captureWorkingTree(capture, signal);
        resolve(
          captured.result.status === "captured"
            ? { status: "captured", snapshot: captured.result.snapshot }
            : { status: "unavailable" },
        );
        await captured.removed;
      }).catch(reject);
    });
  }

  readTreeChanges(
    input: Parameters<GitObservationPort["readTreeChanges"]>[0],
  ): Promise<GitTreeChangesResult> {
    return this.#observation.readTreeChanges?.(input) ?? Promise.resolve({ status: "unavailable" });
  }

  /**
   * What differs between an earlier capture and the checkout as it stands now.
   *
   * The present is captured the same way the earlier moment was, so a file that
   * did not exist then, and one Git is still not tracking, both count. That
   * capture exists only to be compared: its anchor is released as soon as the
   * answer is read, where a turn's own checkpoint is kept for as long as the
   * turn can be restored.
   *
   * Queued with the checkout's other Git work, because it writes objects and a
   * scratch index like any capture.
   */
  changesSince(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      /** The `worktree` tree of the earlier capture. */
      readonly from: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** Return the exact comparison trees for Rewind, without retaining a second restore point. */
      readonly includeSnapshot?: boolean;
      /** Check deleted paths for ignored files before offering a selective restore. */
      readonly rewindPreview?: boolean;
      /** A preview reads its bounded patch from the same immutable current tree as its counts. */
      readonly includeDiff?: boolean;
      /** Host-owned operation/checkout/authority fence; never supplied by a provider. */
      readonly captureCurrent?: () => boolean | Promise<boolean>;
      /** Re-read immediately before the queued capture writes; the grant can drop to Plan while waiting. */
      readonly resolveExecutionPolicy?: () => ProviderExecutionPolicy | undefined;
      /**
       * The checkout's HEAD when the earlier capture was taken. When HEAD has
       * moved because upstream's commits came in, the files they changed are
       * left out of the comparison.
       */
      readonly startHead?: string;
    },
    signal?: AbortSignal,
  ): Promise<GitCapturedChangesResult> {
    const read = this.#observation.readTreeChanges?.bind(this.#observation);
    const readDiff = this.#observation.readTreeDiff?.bind(this.#observation);
    if (read === undefined) return Promise.resolve({ status: "unavailable" });
    if (input.includeDiff === true && readDiff === undefined)
      return Promise.resolve({ status: "unavailable" });
    const resolvedPolicy = (): ProviderExecutionPolicy | undefined =>
      input.resolveExecutionPolicy?.() ?? input.executionPolicy;
    const aborted = () => signal?.aborted === true;
    const captureCurrent = async () =>
      !aborted() &&
      (await input.captureCurrent?.()) !== false &&
      !aborted() &&
      resolvedPolicy() !== "plan";
    // The capture copies a scratch index into `.git`. Plan is read-only, so a
    // turn that is Plan now must not snapshot, even if it started writable.
    if (resolvedPolicy() === "plan") return Promise.resolve({ status: "unavailable" });
    if (input.includeDiff === true && signal?.aborted === true)
      return Promise.resolve({ status: "unavailable" });
    return this.#serialized(input, async () => {
      const executionPolicy = resolvedPolicy();
      if (executionPolicy === "plan") return { status: "unavailable" as const };
      if (
        (input.includeDiff === true || input.captureCurrent !== undefined) &&
        !(await captureCurrent())
      )
        return { status: "unavailable" as const };
      const now = await this.#mutation.snapshotWorkingTree(
        {
          checkoutRoot: input.checkoutRoot,
          checkoutId: input.checkoutId,
          ...mutationPolicy(executionPolicy),
        },
        signal,
      );
      if (now.status !== "captured") return { status: "unavailable" };
      try {
        const comparison = {
          checkoutRoot: input.checkoutRoot,
          from: input.from,
          to: now.snapshot.worktree,
          ...(input.rewindPreview ? { rewindPreview: true } : {}),
        };
        if (
          (input.includeDiff === true || input.captureCurrent !== undefined) &&
          !(await captureCurrent())
        )
          return { status: "unavailable" };
        const received =
          input.startHead === undefined
            ? undefined
            : await this.#observation.readIncoming?.(
                { ...comparison, startHead: input.startHead },
                signal,
              );
        const incoming = received?.status === "found" ? received : undefined;
        const exclude = incoming?.exclude;
        const labelled = {
          ...(incoming === undefined ? {} : { incoming: incomingOf(incoming) }),
          ...(input.includeSnapshot === true ? { snapshot: now.snapshot } : {}),
        };
        const changes = await read(
          exclude === undefined ? comparison : { ...comparison, exclude },
          signal,
        );
        if (input.includeDiff !== true) return { ...changes, ...labelled };
        if (changes.status !== "ready" || readDiff === undefined || !(await captureCurrent()))
          return { status: "unavailable" };
        const patch = await readDiff(
          exclude === undefined ? comparison : { ...comparison, exclude },
          signal,
        );
        if (patch.status !== "ready" || !(await captureCurrent())) return { status: "unavailable" };
        return {
          ...changes,
          ...labelled,
          capture: { from: input.from, to: now.snapshot.worktree, diff: patch.diff },
        };
      } finally {
        await this.#mutation
          .releaseCheckpoint(
            {
              checkoutRoot: input.checkoutRoot,
              checkoutId: input.checkoutId,
              anchorId: now.anchorId,
              ...mutationPolicy(executionPolicy),
            },
            // An aborted preview must still release its temporary anchor.
            undefined,
          )
          .catch(() => undefined);
      }
    });
  }

  /**
   * Put the checkout's files back the way a checkpoint recorded them.
   *
   * The state the restore replaces is checkpointed first and returned, so the
   * overwrite is itself undoable. A rewind also binds this capture to the
   * preview before the selected paths can reach the mutation port.
   */
  restoreCheckpoint(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly snapshot: CodeCheckpoint;
      readonly rewind?: GitRewindCheck;
      /** Recheck live host authority and the admitted turn range while holding the Git queue. */
      readonly current?: () => boolean;
      readonly executionPolicy?: ProviderExecutionPolicy;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult & { readonly undo?: CodeCheckpoint }> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      const undo = await this.#mutation.snapshotWorkingTree(
        {
          checkoutRoot: current.checkoutRoot,
          checkoutId: input.checkoutId,
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
      if (undo.status !== "captured") return { status: "unavailable" };
      let keepUndo = false;
      try {
        if (input.current?.() === false || (input.rewind && !input.rewind.current(undo.snapshot)))
          return { status: "rejected", reason: "stale-state" };
        const paths = input.rewind?.paths ?? input.snapshot.selection?.paths;
        const selected = paths === "folder" ? undefined : paths;
        const restored = await this.#mutation
          .restoreWorkingTree(
            {
              checkoutRoot: current.checkoutRoot,
              snapshot: input.snapshot,
              ...(paths === undefined ? {} : { expected: undo.snapshot }),
              ...(input.current === undefined ? {} : { current: input.current }),
              ...(selected === undefined ? {} : { paths: selected }),
              ...mutationPolicy(input.executionPolicy),
            },
            signal,
          )
          .catch((error: unknown) => {
            // A rewind may have written the real index before a second
            // command threw. Keep its bounded recovery point available.
            if (paths === undefined) throw error;
            return { status: "failed" as const };
          });
        // A rejection is refused before the checkout is touched, so it alone
        // carries no undo point. Every other outcome — including a command the
        // timeout killed part-way through `read-tree -u` — may have already moved
        // files, and withholding the pre-restore checkpoint there would strand
        // the only way back.
        if (restored.status !== "rejected") {
          keepUndo = true;
          const selection =
            selected === undefined
              ? undefined
              : {
                  paths: selected,
                  restored: { worktree: input.snapshot.worktree, index: input.snapshot.index },
                };
          return {
            ...restored,
            undo: { ...undo.snapshot, ...(selection === undefined ? {} : { selection }) },
          };
        }
        return restored;
      } finally {
        if (!keepUndo) {
          // Nobody will ever be handed this capture, so its anchor is released
          // without the caller's signal so an aborted signal never leaks it.
          await this.#mutation
            .releaseCheckpoint(
              {
                checkoutRoot: current.checkoutRoot,
                checkoutId: input.checkoutId,
                anchorId: undo.anchorId,
                ...mutationPolicy(input.executionPolicy),
              },
              undefined,
            )
            .catch(() => undefined);
        }
      }
    });
  }

  revert(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly oid: string;
      readonly expectedStateToken: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      if (current.statusEntries.length > 0) return { status: "rejected", reason: "dirty-checkout" };
      return this.#mutation.revertCommit(
        {
          checkoutRoot: current.checkoutRoot,
          oid: input.oid,
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  /**
   * Point the checkout at another local branch under the caller's token: the
   * observation the person saw must still be current when the queued switch
   * runs, or it is refused as stale rather than applied to a tree that moved.
   */
  switchBranch(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly branch: string;
      readonly dirty: "refuse" | "stash";
      readonly expectedStateToken: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /**
       * The live admission for the request that queued this switch, asked
       * again inside the queue just before Git runs: a wait behind another
       * mutation can outlive the window's authority, and a switch that
       * reached its turn after that is refused rather than applied.
       */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      // The state token a switch is consented against is the full untracked
      // listing: a file added inside an untracked directory after the preview
      // must not pass this check.
      const current = await this.#ready(input.checkoutRoot, signal, {
        untrackedFiles: "all",
      });
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      // Detached HEAD holds no branch to lose, so switching to an existing
      // local branch from it is as safe as switching between branches.
      if (this.#mutation.switchBranch === undefined) return { status: "unavailable" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      return this.#mutation.switchBranch(
        {
          checkoutRoot: current.checkoutRoot,
          branch: input.branch,
          dirty: input.dirty,
          ...(input.current === undefined ? {} : { current: input.current }),
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  /**
   * Make a branch at the current commit and put the checkout on it. The token
   * is the ordinary one the stage and commit form reads: the new branch keeps
   * every change where it is, so none can be moved aside unseen. A repository
   * without a commit has nothing to branch from.
   */
  createBranch(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly branch: string;
      readonly expectedStateToken: string;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** The live admission, asked again inside the queue, as for a switch. */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current || this.#mutation.createBranch === undefined) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken || input.current?.() === false)
        return { status: "rejected", reason: "stale-state" };
      if (current.head.kind === "unborn") return { status: "rejected", reason: "invalid-commit" };
      return this.#mutation.createBranch(
        {
          checkoutRoot: current.checkoutRoot,
          branch: input.branch,
          ...(input.current === undefined ? {} : { current: input.current }),
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  /** Where a remote branch points now, read without changing the checkout. */
  async remoteHead(
    input: Parameters<GitMutationPort["remoteHead"]>[0],
    signal?: AbortSignal,
  ): ReturnType<GitMutationPort["remoteHead"]> {
    if (this.#mutation.remoteHead === undefined) return { status: "unavailable" };
    return this.#mutation.remoteHead(input, signal);
  }

  /**
   * Fetch a remote into its remote-tracking refs without touching the
   * checkout. It is not queued behind the checkout's mutations: it writes no
   * branch, index or file a mutation reads.
   */
  async fetchRemote(
    input: Parameters<GitMutationPort["fetchRemote"]>[0],
    signal?: AbortSignal,
  ): ReturnType<GitMutationPort["fetchRemote"]> {
    if (this.#mutation.fetchRemote === undefined) return { status: "failed", reason: "failed" };
    return this.#mutation.fetchRemote(input, signal);
  }

  /**
   * Fast-forward the checked-out branch to the remote's branch of the same
   * name, against the checkout as it was read when the pull was sent: a
   * changed state token or head refuses it as stale, before the fetch and
   * again after it, and a branch that diverged is left as it was.
   */
  pull(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly expectedHeadOid: string;
      readonly expectedStateToken: string;
      readonly git: "host" | "confined";
      readonly timeoutMs: number;
      readonly executionPolicy?: ProviderExecutionPolicy;
      /** The request's live admission, asked again once the queue reaches it. */
      readonly current?: () => boolean;
      /** The remote branch was fetched just now; the pull does not fetch it again. */
      readonly fetched?: true;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      if (current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      if (current.head.kind === "unborn") return { status: "rejected", reason: "unborn-head" };
      if (current.head.oid !== input.expectedHeadOid)
        return { status: "rejected", reason: "stale-state" };
      if (current.head.kind === "detached") return { status: "rejected", reason: "detached-head" };
      if (!current.remotes.some((remote) => remote.name === input.remote))
        return { status: "rejected", reason: "remote-unavailable" };
      if (this.#mutation.fastForward === undefined) return { status: "unavailable" };
      const branch = current.head.name;
      return this.#mutation.fastForward(
        {
          checkoutRoot: current.checkoutRoot,
          remote: input.remote,
          branch,
          expectedHeadOid: input.expectedHeadOid,
          git: input.git,
          timeoutMs: input.timeoutMs,
          ...(input.fetched === true ? { fetched: true as const } : {}),
          // Read again after the fetch: the token covers the index and the
          // files as well as the branch and head.
          stillCurrent: async () => {
            if (input.current?.() === false) return false;
            const after = await this.#ready(input.checkoutRoot, signal);
            return (
              after !== undefined &&
              after.stateToken === input.expectedStateToken &&
              after.head.kind === "branch" &&
              after.head.name === branch &&
              after.head.oid === input.expectedHeadOid
            );
          },
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  push(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly localRef: string;
      readonly remoteRef: string;
      readonly confirmation: {
        readonly remote: string;
        readonly refspec: string;
      };
      readonly expectedHeadOid: string;
      readonly expectedStateToken: string;
      readonly force?: Parameters<GitMutationPort["push"]>[0]["force"];
      readonly authority: "plan" | "approval-gated" | "approved" | "full-access";
      readonly executionPolicy?: ProviderExecutionPolicy;
      /**
       * A verified named head, checked out in another worktree of this
       * repository: its own worktree's head is the one that must still be
       * the expected commit, and the push runs from this checkout, which
       * shares its refs.
       */
      readonly namedHead?: { readonly branch: string; readonly worktreeRoot: string };
      /**
       * The live admission, asked again inside the queue and once more as the
       * push starts: a push cannot be taken back, and the wait behind another
       * mutation may have outlived the device that asked for it.
       */
      readonly current?: () => boolean;
    },
    signal?: AbortSignal,
  ): Promise<GitServiceResult> {
    return this.#serialized(input, async () => {
      if (input.authority !== "approved" && input.authority !== "full-access")
        return { status: "rejected", reason: "approval-required" };
      if (input.current?.() === false) return { status: "rejected", reason: "stale-state" };
      const current = await this.#ready(input.checkoutRoot, signal);
      if (!current) return { status: "unavailable" };
      // The token covers every file and worktree of the repository, and a
      // force-push always waits on a person while other work goes on there.
      // What they allowed is this branch at this commit, both checked below;
      // Git's lease checks what the remote holds.
      if (input.force === undefined && current.stateToken !== input.expectedStateToken)
        return { status: "rejected", reason: "stale-state" };
      if (input.namedHead !== undefined) {
        if (input.localRef !== `refs/heads/${input.namedHead.branch}` || input.force !== undefined)
          return { status: "rejected", reason: "branch-mismatch" };
        const holder = await this.#observation.observe(input.namedHead.worktreeRoot, signal);
        if (holder.status !== "ready") return { status: "unavailable" };
        if (
          holder.head.kind !== "branch" ||
          holder.head.name !== input.namedHead.branch ||
          holder.head.oid !== input.expectedHeadOid
        )
          return { status: "rejected", reason: "stale-state" };
        if (!current.remotes.some((remote) => remote.name === input.remote))
          return { status: "rejected", reason: "remote-unavailable" };
        return this.#mutation.push(
          {
            checkoutRoot: current.checkoutRoot,
            remote: input.remote,
            localRef: input.localRef,
            remoteRef: input.remoteRef,
            confirmation: input.confirmation,
            ...(input.current === undefined ? {} : { beforeWrite: input.current }),
            ...mutationPolicy(input.executionPolicy),
          },
          signal,
        );
      }
      // An unborn branch has nothing to push, so it is refused before the head
      // comparison rather than reported as a stale observation.
      if (current.head.kind === "unborn") return { status: "rejected", reason: "unborn-head" };
      if (current.head.oid !== input.expectedHeadOid)
        return { status: "rejected", reason: "stale-state" };
      if (current.head.kind === "detached") return { status: "rejected", reason: "detached-head" };
      if (input.localRef !== `refs/heads/${current.head.name}`)
        return { status: "rejected", reason: "branch-mismatch" };
      if (!current.remotes.some((remote) => remote.name === input.remote))
        return { status: "rejected", reason: "remote-unavailable" };
      return this.#mutation.push(
        {
          checkoutRoot: current.checkoutRoot,
          remote: input.remote,
          localRef: input.localRef,
          remoteRef: input.remoteRef,
          confirmation: input.confirmation,
          ...(input.force === undefined ? {} : { force: input.force }),
          ...(input.current === undefined ? {} : { beforeWrite: input.current }),
          ...mutationPolicy(input.executionPolicy),
        },
        signal,
      );
    });
  }

  async #ready(
    root: string,
    signal?: AbortSignal,
    options?: { readonly untrackedFiles?: "all" },
  ): Promise<GitObservation | undefined> {
    const result = await this.#observation.observe(root, signal, options);
    return result.status === "ready" && result.checkoutRoot === root ? result : undefined;
  }

  #serialized<T>(
    { checkoutId, checkoutRoot }: { readonly checkoutId: string; readonly checkoutRoot: string },
    operation: () => Promise<T>,
  ): Promise<T> {
    if (!checkoutId || !checkoutRoot)
      return Promise.reject(new Error("Checkout identity is required."));
    // Two Projects and even different local Git services can share one index.
    // Server paths belong to that service alone and never resolve on this host.
    const local = this.#mutation.localCheckoutRoot?.(checkoutRoot);
    const queues = local === undefined ? this.#queues : GitService.#localQueues;
    const root = local ?? checkoutRoot;
    const previous = queues.get(root) ?? Promise.resolve();
    let release!: () => void;
    const tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = previous.catch(() => undefined).then(() => tail);
    queues.set(root, queued);
    return previous
      .catch(() => undefined)
      .then(operation)
      .finally(() => {
        release();
        if (queues.get(root) === queued) queues.delete(root);
      });
  }
}

function sameSummary(left: readonly GitStatusEntry[], right: readonly GitStatusEntry[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function mutationPolicy(executionPolicy: ProviderExecutionPolicy | undefined): {
  readonly executionPolicy?: ProviderExecutionPolicy;
} {
  return executionPolicy === undefined ? {} : { executionPolicy };
}

function incomingOf(incoming: {
  readonly head: string;
  readonly commits: number;
  readonly exclude: ReadonlySet<string>;
}) {
  return {
    head: incoming.head,
    commits: incoming.commits,
    excluded: incoming.exclude.size > 0,
  };
}
