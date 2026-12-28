import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { realpath } from "node:fs/promises";
import {
  decodeCodeBranchesToPushView,
  MAX_CODE_BRANCHES_TO_PUSH,
  type BindingRevisionId,
  type CodeBranchesToPushView,
  type CodeBranchToPush,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type ThreadId,
  type ProjectId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { mapConcurrentOrdered } from "./boundedReads";
import type { GitBranchAheadResult } from "./gitObservationPort";
import { deriveExistingWorktreeCheckoutId } from "./repositoryIdentity";

const BRANCH_OBSERVATION_CONCURRENCY = 4;
const TOTAL_READ_TIMEOUT_MS = 10_000;

export interface CodeBranchesToPushProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly type: ThreadRoute;
  readonly lifecycle: "active" | "archived";
  readonly binding?: { readonly canonicalRoot: string };
  readonly bindingRevisionId?: BindingRevisionId;
}

export interface CodeBranchesToPushDependencies {
  readonly listProjects: (windowId: WindowId) => Promise<ReadonlyArray<CodeBranchesToPushProject>>;
  readonly canAccessProject: (windowId: WindowId, projectId: ProjectId) => Promise<boolean>;
  readonly listThreads: () => ReadonlyArray<ThreadWithCheckout>;
  readonly isProjectConversation?: (projectId: ProjectId, threadId: ThreadId) => boolean;
  readonly readCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly resolveCheckoutRoot: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly observeBranchAhead: (root: string, signal: AbortSignal) => Promise<GitBranchAheadResult>;
  readonly canonicalizePath?: (path: string) => Promise<string>;
  readonly clock: () => UtcTimestamp;
  readonly timeoutMs?: number;
}

export type CodeBranchesToPushReadOutcome =
  | { readonly status: "ready"; readonly view: CodeBranchesToPushView }
  | {
      readonly status: "failed";
      readonly reason: "timeout" | "unavailable";
      readonly message: string;
    };

interface CheckoutCandidate {
  readonly canonicalRoot: string;
  readonly checkoutId: CodeCheckoutId;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly threadId?: ThreadId;
  readonly threadTitle?: string;
}

/**
 * Bounded, local-only host Git read for Home's "Branches with work to push"
 * widget. Inspects this computer's authorized active checkout Projects' main
 * checkouts and active checkout threads' available checkouts without making any
 * network call.
 */
export class CodeBranchesToPushService {
  readonly #deps: CodeBranchesToPushDependencies;
  readonly #canonicalize: (path: string) => Promise<string>;
  readonly #timeoutMs: number;

  constructor(deps: CodeBranchesToPushDependencies) {
    this.#deps = deps;
    this.#canonicalize = deps.canonicalizePath ?? realpath;
    this.#timeoutMs = deps.timeoutMs ?? TOTAL_READ_TIMEOUT_MS;
  }

  async read(windowId: WindowId, signal?: AbortSignal): Promise<CodeBranchesToPushReadOutcome> {
    const deadline = AbortSignal.timeout(this.#timeoutMs);
    const readSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
    const observedAt = this.#deps.clock();

    const listedProjects = await this.#deps.listProjects(windowId);
    const activeCheckoutProjects = listedProjects.filter(
      (project) => project.type === THREAD_ROUTE.checkout && project.lifecycle === "active",
    );

    const authorizedProjects = new Map<string, CodeBranchesToPushProject>();
    let abortedEarly = false;
    for (const project of activeCheckoutProjects) {
      if (readSignal.aborted) {
        abortedEarly = true;
        break;
      }
      if (await this.#deps.canAccessProject(windowId, project.id)) {
        authorizedProjects.set(String(project.id), project);
      }
    }

    // Active checkout threads own their available Git checkouts; sort newest first
    // so if two threads share a Project's main checkout, the most recently
    // active thread claims ownership without inspecting that folder twice.
    const activeThreads = this.#deps
      .listThreads()
      .filter((thread) => {
        if (thread.lifecycle !== "active") return false;
        if (!authorizedProjects.has(String(thread.projectId))) return false;
        if (this.#deps.isProjectConversation?.(thread.projectId, thread.id) === true) return false;
        return true;
      })
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));

    const candidatesByRoot = new Map<string, CheckoutCandidate>();
    let failedCount = 0;
    let truncated = false;

    for (const thread of activeThreads) {
      if (readSignal.aborted) {
        abortedEarly = true;
        break;
      }
      const project = authorizedProjects.get(String(thread.projectId));
      if (project === undefined) continue;
      const checkout = this.#deps.readCheckout(thread.checkoutId);
      if (
        checkout === undefined ||
        checkout.availability !== "available" ||
        (checkout.kind !== "existing-worktree" && checkout.kind !== "managed-worktree")
      ) {
        continue;
      }
      if (candidatesByRoot.size >= MAX_CODE_BRANCHES_TO_PUSH) {
        truncated = true;
        break;
      }
      let resolved: string | undefined;
      try {
        resolved = await this.#deps.resolveCheckoutRoot(windowId, thread, checkout, readSignal);
      } catch {
        failedCount += 1;
        continue;
      }
      if (resolved === undefined) continue;
      const canonicalRoot = await this.#canonicalizeSafely(resolved);
      if (canonicalRoot === undefined) {
        failedCount += 1;
        continue;
      }
      if (candidatesByRoot.has(canonicalRoot)) continue;
      candidatesByRoot.set(canonicalRoot, {
        canonicalRoot,
        checkoutId: checkout.id,
        projectId: project.id,
        projectName: project.name,
        threadId: thread.id,
        threadTitle: thread.title,
      });
    }

    // Add each authorized active checkout Project's main checkout when no active
    // thread already covers that canonical root.
    for (const project of authorizedProjects.values()) {
      if (readSignal.aborted) {
        abortedEarly = true;
        break;
      }
      const root = project.binding?.canonicalRoot;
      if (root === undefined) continue;
      const canonicalRoot = await this.#canonicalizeSafely(root);
      if (canonicalRoot === undefined) {
        failedCount += 1;
        continue;
      }
      if (candidatesByRoot.has(canonicalRoot)) continue;
      if (candidatesByRoot.size >= MAX_CODE_BRANCHES_TO_PUSH) {
        truncated = true;
        break;
      }
      const checkoutId = deriveExistingWorktreeCheckoutId({
        projectId: String(project.id),
        bindingRevisionId: String(project.bindingRevisionId ?? project.id),
        repositoryId: "project-main",
        canonicalRoot,
      });
      candidatesByRoot.set(canonicalRoot, {
        canonicalRoot,
        checkoutId,
        projectId: project.id,
        projectName: project.name,
      });
    }

    const candidates = [...candidatesByRoot.values()].slice(0, MAX_CODE_BRANCHES_TO_PUSH);
    const observations = await mapConcurrentOrdered(
      candidates,
      BRANCH_OBSERVATION_CONCURRENCY,
      async (
        candidate,
      ): Promise<
        | { readonly status: "ahead"; readonly branch: CodeBranchToPush }
        | { readonly status: "none" }
        | { readonly status: "failed" }
      > => {
        if (readSignal.aborted) return { status: "failed" };
        let result: GitBranchAheadResult;
        try {
          result = await this.#deps.observeBranchAhead(candidate.canonicalRoot, readSignal);
        } catch {
          return { status: "failed" };
        }
        if (result.status === "unavailable") return { status: "failed" };
        if (result.status !== "ahead") return { status: "none" };
        return {
          status: "ahead",
          branch: {
            checkoutId: candidate.checkoutId,
            projectId: candidate.projectId,
            projectName: candidate.projectName,
            branch: result.branch,
            upstream: result.upstream,
            commitsAhead: result.commitsAhead,
            ...(candidate.threadId === undefined ? {} : { threadId: candidate.threadId }),
            ...(candidate.threadTitle === undefined ? {} : { threadTitle: candidate.threadTitle }),
            observedAt,
          },
        };
      },
    );

    const aheadBranches: Array<CodeBranchToPush> = [];
    for (const observation of observations) {
      if (observation.status === "ahead") {
        aheadBranches.push(observation.branch);
      } else if (observation.status === "failed") {
        failedCount += 1;
      }
    }

    const timedOut = deadline.aborted;
    const branches = aheadBranches.toSorted(
      (left, right) =>
        right.commitsAhead - left.commitsAhead ||
        left.projectName.localeCompare(right.projectName) ||
        left.branch.localeCompare(right.branch) ||
        String(left.checkoutId).localeCompare(String(right.checkoutId)),
    );

    // Never turn a timed-out or failed local Git observation into a clean empty
    // result claiming no branch has commits waiting to push.
    if (branches.length === 0 && (timedOut || abortedEarly || failedCount > 0)) {
      return {
        status: "failed",
        reason: timedOut ? "timeout" : "unavailable",
        message: timedOut
          ? "Checking local branches timed out before all checkouts answered."
          : "Octant could not inspect one or more local checkouts.",
      };
    }

    const incomplete = timedOut || abortedEarly || failedCount > 0 || truncated;
    return {
      status: "ready",
      view: decodeCodeBranchesToPushView({
        branches,
        observedAt,
        ...(incomplete ? { incomplete: true } : {}),
        ...(failedCount > 0 ? { failedCount } : {}),
      }),
    };
  }

  async #canonicalizeSafely(path: string): Promise<string | undefined> {
    try {
      return await this.#canonicalize(path);
    } catch {
      return undefined;
    }
  }
}
