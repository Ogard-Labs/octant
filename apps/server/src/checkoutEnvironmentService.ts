import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  type CodeCheckoutIdentity,
  decodeCheckoutEnvironmentObservation,
  MAX_ENVIRONMENT_CHANGED_FILES,
  type CheckoutEnvironmentObservation,
  type EnvironmentChangedFile,
  type ThreadWithCheckout,
  type ThreadId,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import type {
  GitEnvironmentBranchChanges,
  GitEnvironmentChangedFiles,
  GitEnvironmentPort,
} from "./gitEnvironmentPort";
import { ProjectServiceError, type ProjectServiceApi } from "./projectService";

export interface CheckoutEnvironmentServiceApi {
  readonly observe: (
    authenticatedWindowId: WindowId,
    projectId: ProjectId,
    signal?: AbortSignal,
    fresh?: boolean,
  ) => Promise<CheckoutEnvironmentObservation>;
  readonly observeThread: (
    authenticatedWindowId: WindowId,
    projectId: ProjectId,
    threadId: ThreadId,
    signal?: AbortSignal,
    fresh?: boolean,
  ) => Promise<CheckoutEnvironmentObservation>;
}

export interface CheckoutEnvironmentThreadSource {
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readCheckout: (
    checkoutId: ThreadWithCheckout["checkoutId"],
  ) => CodeCheckoutIdentity | undefined;
  readonly resolveCheckoutRoot: (
    authenticatedWindowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    signal?: AbortSignal,
  ) => Promise<string | undefined>;
}

const DEFAULT_MAX_CACHED_ROOTS = 64;

export class CheckoutEnvironmentService implements CheckoutEnvironmentServiceApi {
  readonly #gitObservations = new Map<
    string,
    {
      readonly expiresAt: number | undefined;
      readonly observation: ReturnType<GitEnvironmentPort["observe"]>;
    }
  >();
  readonly #commitsBehindCache: RefReadCache<number | undefined> = new Map();
  readonly #branchChangesCache: RefReadCache<GitEnvironmentBranchChanges | undefined> = new Map();
  readonly #now: () => number;
  readonly #cacheMs: number;
  readonly #maxCachedRoots: number;

  constructor(
    private readonly options: {
      readonly projects: Pick<ProjectServiceApi, "bootstrap">;
      readonly git: Pick<GitEnvironmentPort, "observe"> &
        Partial<Pick<GitEnvironmentPort, "branchChanges" | "commitsBehind">>;
      /**
       * Why background fetch is not keeping a Project's remote-tracking refs
       * current, or undefined while it runs as set.
       */
      readonly backgroundFetchStopped?: (
        projectId: ProjectId,
      ) => "off" | "no-remote-branch" | "auth-failed" | "timeout" | "backoff" | undefined;
      readonly clock: () => string;
      readonly threadSource?: CheckoutEnvironmentThreadSource;
      readonly now?: () => number;
      readonly cacheMs?: number;
      readonly maxCachedRoots?: number;
    },
  ) {
    this.#now = options.now ?? Date.now;
    this.#cacheMs = options.cacheMs ?? 5_000;
    this.#maxCachedRoots = options.maxCachedRoots ?? DEFAULT_MAX_CACHED_ROOTS;
    if (!Number.isSafeInteger(this.#maxCachedRoots) || this.#maxCachedRoots < 1) {
      throw new Error("Git observation cache size must be positive.");
    }
  }

  async observe(
    windowId: WindowId,
    projectId: ProjectId,
    signal?: AbortSignal,
    fresh = false,
  ): Promise<CheckoutEnvironmentObservation> {
    const bootstrap = await this.options.projects.bootstrap(windowId);
    const project = [...bootstrap.active, ...bootstrap.archived].find(
      (candidate) => candidate.id === projectId,
    );
    if (project === undefined)
      throw new ProjectServiceError({
        category: "not-found",
        message: "Project was not found.",
      });
    if (project.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active")
      throw new ProjectServiceError({
        category: "invalid",
        message: "Choose an active Project to inspect its environment.",
      });

    const result = await waitForGitObservation(
      this.#observeGit(project.binding.canonicalRoot, fresh),
      signal,
    );
    const base = {
      projectId: project.id,
      projectName: project.name,
      observedAt: this.options.clock(),
    };
    return decodeCheckoutEnvironmentObservation(
      result.status === "ready"
        ? { ...base, ...withoutChangedFiles(result) }
        : {
            ...base,
            status: result.status,
            reason:
              result.status === "unavailable"
                ? "Git is not initialized or the Project root is unavailable."
                : "Octant could not inspect Git state.",
          },
    );
  }

  async observeThread(
    windowId: WindowId,
    projectId: ProjectId,
    threadId: ThreadId,
    signal?: AbortSignal,
    fresh = false,
  ): Promise<CheckoutEnvironmentObservation> {
    return (await this.observeThreadChanges(windowId, projectId, threadId, signal, fresh))
      .observation;
  }

  /**
   * The thread's checkout observation together with every uncommitted path
   * behind it. Same authority and the same cached Git read as
   * `observeThread`; the whole list stays on the host, and the observation
   * names only the first of them.
   */
  async observeThreadChanges(
    windowId: WindowId,
    projectId: ProjectId,
    threadId: ThreadId,
    signal?: AbortSignal,
    fresh = false,
  ): Promise<{
    readonly observation: CheckoutEnvironmentObservation;
    readonly changedFiles?: GitEnvironmentChangedFiles;
  }> {
    const threadSource = this.options.threadSource;
    if (threadSource === undefined)
      throw new ProjectServiceError({
        category: "unavailable",
        message: "This window cannot inspect the thread environment.",
      });
    const thread = threadSource.readThread(threadId);
    if (thread === undefined || thread.projectId !== projectId)
      throw new ProjectServiceError({
        category: "not-found",
        message: "Thread was not found.",
      });

    const bootstrap = await this.options.projects.bootstrap(windowId);
    const project = [...bootstrap.active, ...bootstrap.archived].find(
      (candidate) => candidate.id === projectId,
    );
    if (project === undefined)
      throw new ProjectServiceError({
        category: "not-found",
        message: "Project was not found.",
      });
    if (project.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active")
      throw new ProjectServiceError({
        category: "invalid",
        message: "Choose an active Project to inspect its environment.",
      });

    const checkout = threadSource.readCheckout(thread.checkoutId);
    if (
      checkout === undefined ||
      checkout.availability !== "available" ||
      checkout.repositoryId !== thread.repositoryId
    )
      throw new ProjectServiceError({
        category: "unavailable",
        message: "This thread’s checkout is unavailable.",
      });
    const root = await threadSource.resolveCheckoutRoot(windowId, thread, checkout, signal);
    if (root === undefined)
      throw new ProjectServiceError({
        category: "unavailable",
        message: "This thread’s checkout is unavailable.",
      });

    signal?.throwIfAborted();
    const result =
      checkout.kind === "plain-folder"
        ? { status: "plain-folder" as const }
        : await waitForGitObservation(this.#observeGit(root, fresh), signal);
    const base = {
      projectId: project.id,
      projectName: project.name,
      threadId: thread.id,
      checkoutId: checkout.id,
      workingDirectory: thread.workingDirectory ?? ".",
      ...(thread.workingFolderId === undefined
        ? {}
        : {
            workingFolder: project.workingFolders?.find(
              (folder) => folder.id === thread.workingFolderId,
            ),
            workingFolderUnavailable: !project.workingFolders?.some(
              (folder) => folder.id === thread.workingFolderId,
            ),
          }),
      threadVersion: thread.version,
      observedAt: this.options.clock(),
    };
    if (result.status === "plain-folder") {
      return {
        observation: decodeCheckoutEnvironmentObservation({
          ...base,
          status: "unavailable",
          verifiedPlainFolder: true,
          reason: "This thread uses a folder without a Git checkout.",
        }),
      };
    }
    if (result.status === "ready") {
      // Behind is counted for the branch HEAD holds, against the delivery
      // remote the thread pushes to; a detached HEAD has no such branch.
      const git = this.options.git;
      const delivery =
        git.commitsBehind === undefined && git.branchChanges === undefined
          ? undefined
          : thread.deliveryTarget;
      const remote = delivery?.remoteName;
      const baseBranch = delivery?.proposedBaseBranch;
      const branch = result.branch.kind === "named" ? result.branch.name : undefined;
      const [commitsBehind, branchChanges] = await Promise.all([
        git.commitsBehind === undefined || remote === undefined || branch === undefined
          ? undefined
          : waitForCachedRead(
              this.#observeRef(
                this.#commitsBehindCache,
                [root, remote, branch],
                async () => git.commitsBehind?.(root, remote, branch, undefined),
                fresh,
              ),
              signal,
            ),
        git.branchChanges === undefined || remote === undefined || baseBranch === undefined
          ? undefined
          : waitForCachedRead(
              this.#observeRef(
                this.#branchChangesCache,
                [root, remote, baseBranch],
                async () => git.branchChanges?.(root, remote, baseBranch, undefined),
                fresh,
              ),
              signal,
            ),
      ]);
      const stopped = this.options.backgroundFetchStopped?.(project.id);
      return {
        observation: decodeCheckoutEnvironmentObservation({
          ...base,
          ...withoutChangedFiles(result),
          ...(result.changedFiles === undefined
            ? {}
            : { changedFiles: firstChangedFiles(result.changedFiles) }),
          ...(branchChanges === undefined
            ? {}
            : { branchChanges: withNewFiles(branchChanges, result.newFiles) }),
          ...(commitsBehind === undefined ? {} : { commitsBehind }),
          ...(stopped === undefined ? {} : { backgroundFetchStopped: stopped }),
        }),
        ...(result.changedFiles === undefined ? {} : { changedFiles: result.changedFiles }),
      };
    }
    return {
      observation: decodeCheckoutEnvironmentObservation({
        ...base,
        status: result.status,
        reason:
          result.status === "unavailable"
            ? "Git is not initialized or this thread’s checkout is unavailable."
            : "Octant could not inspect this thread’s checkout.",
      }),
    };
  }

  #observeGit(root: string, fresh = false): ReturnType<GitEnvironmentPort["observe"]> {
    const now = this.#now();
    for (const [cachedRoot, entry] of this.#gitObservations) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
        this.#gitObservations.delete(cachedRoot);
      }
    }
    const cached = this.#gitObservations.get(root);
    if (
      !fresh &&
      cached !== undefined &&
      (cached.expiresAt === undefined || cached.expiresAt > now)
    ) {
      return cached.observation;
    }
    this.#gitObservations.delete(root);
    while (this.#gitObservations.size >= this.#maxCachedRoots) {
      const oldestRoot = this.#gitObservations.keys().next().value;
      if (typeof oldestRoot !== "string") break;
      this.#gitObservations.delete(oldestRoot);
    }
    // A cached observation belongs to the service, not whichever renderer
    // happened to ask first. Callers may abandon their own wait without
    // canceling the shared Git probe for every other tab.
    const observation = this.options.git.observe(root);
    this.#gitObservations.set(root, { expiresAt: undefined, observation });
    void observation.then(
      () => {
        if (this.#gitObservations.get(root)?.observation === observation) {
          this.#gitObservations.set(root, {
            expiresAt: this.#now() + this.#cacheMs,
            observation,
          });
        }
      },
      () => {
        if (this.#gitObservations.get(root)?.observation === observation) {
          this.#gitObservations.delete(root);
        }
      },
    );
    return observation;
  }

  /**
   * One Git read shared by every caller that asks for the same thing about a
   * checkout, kept as long as its status observation is. An entry belongs to the
   * service, not to the window that asked first.
   */
  #observeRef<Value>(
    cache: RefReadCache<Value>,
    parts: readonly [root: string, remote: string, branch: string],
    read: () => Promise<Value>,
    fresh: boolean,
  ): Promise<Value> {
    const now = this.#now();
    for (const [cachedKey, entry] of cache) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) cache.delete(cachedKey);
    }
    const key = parts.join("\0");
    const cached = cache.get(key);
    if (
      !fresh &&
      cached !== undefined &&
      (cached.expiresAt === undefined || cached.expiresAt > now)
    ) {
      return cached.value;
    }
    cache.delete(key);
    while (cache.size >= this.#maxCachedRoots) {
      const oldestKey = cache.keys().next().value;
      if (typeof oldestKey !== "string") break;
      cache.delete(oldestKey);
    }
    const value = read();
    cache.set(key, { expiresAt: undefined, value });
    void value.then(
      () => {
        if (cache.get(key)?.value === value) {
          cache.set(key, { expiresAt: this.#now() + this.#cacheMs, value });
        }
      },
      () => {
        if (cache.get(key)?.value === value) cache.delete(key);
      },
    );
    return value;
  }
}

type RefReadCache<Value> = Map<
  string,
  { readonly expiresAt: number | undefined; readonly value: Promise<Value> }
>;

/** The observation as the strict Environment contract carries it. */
function withoutChangedFiles(
  result: Extract<Awaited<ReturnType<GitEnvironmentPort["observe"]>>, { status: "ready" }>,
) {
  const { changedFiles: _changedFiles, newFiles: _newFiles, ...observation } = result;
  return observation;
}

/** The uncommitted files a reader is shown, with their lines where Git counted some. */
function firstChangedFiles(
  changed: GitEnvironmentChangedFiles,
): ReadonlyArray<EnvironmentChangedFile> {
  return changed.files
    .slice(0, MAX_ENVIRONMENT_CHANGED_FILES)
    .map(({ path, change, insertions, deletions, binary }) => ({
      path,
      change,
      ...(binary === true || insertions === undefined ? {} : { insertions }),
      ...(binary === true || deletions === undefined ? {} : { deletions }),
    }));
}

/** A branch's changes with the files nobody has added yet, which its diff leaves out. */
function withNewFiles(
  changes: GitEnvironmentBranchChanges,
  newFiles: { readonly count: number; readonly lines: number } | undefined,
): GitEnvironmentBranchChanges {
  if (newFiles === undefined) return changes;
  return {
    ...changes,
    insertions: changes.insertions + newFiles.lines,
    changedFileCount: changes.changedFileCount + newFiles.count,
  };
}

function waitForGitObservation(
  observation: ReturnType<GitEnvironmentPort["observe"]>,
  signal?: AbortSignal,
): ReturnType<GitEnvironmentPort["observe"]> {
  return waitForCachedRead(observation, signal);
}

function waitForCachedRead<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (result) => {
        signal.removeEventListener("abort", abort);
        resolve(result);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}
