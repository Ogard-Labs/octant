import { realpath } from "node:fs/promises";
import {
  decodeCodeBranchesToPushView,
  MAX_CODE_BRANCHES_TO_PUSH,
  type BindingRevisionId,
  type CodeBranchesToPushView,
  type CodeBranchToPush,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type CodeThread,
  type CodeThreadId,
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
  readonly type: "chat" | "work" | "code";
  readonly lifecycle: "active" | "archived";
  readonly binding?: { readonly canonicalRoot: string };
  readonly bindingRevisionId?: BindingRevisionId;
}

export interface CodeBranchesToPushDependencies {
  readonly listProjects: (windowId: WindowId) => Promise<ReadonlyArray<CodeBranchesToPushProject>>;
  readonly canAccessProject: (windowId: WindowId, projectId: ProjectId) => Promise<boolean>;
  readonly listThreads: () => ReadonlyArray<CodeThread>;
  readonly isProjectConversation?: (projectId: ProjectId, threadId: CodeThreadId) => boolean;
  readonly readCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly resolveCheckoutRoot: (
    windowId: WindowId,
    thread: CodeThread,
    checkout: CodeCheckoutIdentity,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly observeBranchAhead: (root: string, signal: AbortSignal) => Promise<GitBranchAheadResult>;
  readonly canonicalizePath?: (path: string) => Promise<string>;
  readonly clock: () => UtcTimestamp;
}

interface CheckoutCandidate {
  readonly canonicalRoot: string;
  readonly checkoutId: CodeCheckoutId;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly threadId?: CodeThreadId;
  readonly threadTitle?: string;
}

/**
 * Bounded, local-only host Git read for Home's "Branches with work to push"
 * widget. Inspects this computer's authorized active Code Projects' main
 * checkouts and active Code threads' available checkouts without making any
 * network call.
 */
export class CodeBranchesToPushService {
  readonly #deps: CodeBranchesToPushDependencies;
  readonly #canonicalize: (path: string) => Promise<string>;

  constructor(deps: CodeBranchesToPushDependencies) {
    this.#deps = deps;
    this.#canonicalize = deps.canonicalizePath ?? realpath;
  }

  async read(windowId: WindowId, signal?: AbortSignal): Promise<CodeBranchesToPushView> {
    const deadline = AbortSignal.timeout(TOTAL_READ_TIMEOUT_MS);
    const readSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
    const observedAt = this.#deps.clock();

    const listedProjects = await this.#deps.listProjects(windowId);
    const activeCodeProjects = listedProjects.filter(
      (project) => project.type === "code" && project.lifecycle === "active",
    );

    const authorizedProjects = new Map<string, CodeBranchesToPushProject>();
    for (const project of activeCodeProjects) {
      if (readSignal.aborted) break;
      if (await this.#deps.canAccessProject(windowId, project.id)) {
        authorizedProjects.set(String(project.id), project);
      }
    }

    // Active Code threads own their available Git checkouts; sort newest first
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

    for (const thread of activeThreads) {
      if (readSignal.aborted || candidatesByRoot.size >= MAX_CODE_BRANCHES_TO_PUSH) break;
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
      let resolved: string | undefined;
      try {
        resolved = await this.#deps.resolveCheckoutRoot(windowId, thread, checkout, readSignal);
      } catch {
        continue;
      }
      if (resolved === undefined) continue;
      const canonicalRoot = await this.#canonicalizeSafely(resolved);
      if (canonicalRoot === undefined || candidatesByRoot.has(canonicalRoot)) continue;
      candidatesByRoot.set(canonicalRoot, {
        canonicalRoot,
        checkoutId: checkout.id,
        projectId: project.id,
        projectName: project.name,
        threadId: thread.id,
        threadTitle: thread.title,
      });
    }

    // Add each authorized active Code Project's main checkout when no active
    // thread already covers that canonical root.
    for (const project of authorizedProjects.values()) {
      if (readSignal.aborted || candidatesByRoot.size >= MAX_CODE_BRANCHES_TO_PUSH) break;
      const root = project.binding?.canonicalRoot;
      if (root === undefined) continue;
      const canonicalRoot = await this.#canonicalizeSafely(root);
      if (canonicalRoot === undefined || candidatesByRoot.has(canonicalRoot)) continue;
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
      async (candidate): Promise<CodeBranchToPush | undefined> => {
        if (readSignal.aborted) return undefined;
        const result = await this.#deps.observeBranchAhead(candidate.canonicalRoot, readSignal);
        if (result.status !== "ahead") return undefined;
        return {
          checkoutId: candidate.checkoutId,
          projectId: candidate.projectId,
          projectName: candidate.projectName,
          branch: result.branch,
          upstream: result.upstream,
          commitsAhead: result.commitsAhead,
          ...(candidate.threadId === undefined ? {} : { threadId: candidate.threadId }),
          ...(candidate.threadTitle === undefined ? {} : { threadTitle: candidate.threadTitle }),
          observedAt,
        };
      },
    );

    const branches = observations
      .filter((entry): entry is CodeBranchToPush => entry !== undefined)
      .toSorted(
        (left, right) =>
          right.commitsAhead - left.commitsAhead ||
          left.projectName.localeCompare(right.projectName) ||
          left.branch.localeCompare(right.branch) ||
          String(left.checkoutId).localeCompare(String(right.checkoutId)),
      );

    return decodeCodeBranchesToPushView({ branches, observedAt });
  }

  async #canonicalizeSafely(path: string): Promise<string | undefined> {
    try {
      return await this.#canonicalize(path);
    } catch {
      return undefined;
    }
  }
}
