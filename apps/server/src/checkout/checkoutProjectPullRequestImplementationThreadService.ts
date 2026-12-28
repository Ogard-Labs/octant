import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  decodeUtcTimestamp,
  type CodeProjectPullRequestDetailQuery,
  type CheckoutProjectPullRequestImplementationThreadCommand,
  type CheckoutProjectPullRequestImplementationThreadOutcome,
  type CreateManagedCheckoutThreadCommand,
  type EventActor,
  type PermissionPersistence,
  type Project,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type ProviderModelId,
  type WindowId,
} from "@octant/contracts";
import { parseGithubRemote } from "@octant/domain/github-remote-identity";
import { childProcessEnvironment } from "../childProcessEnvironment";
import { GIT_MUTATION_TIME_LIMIT_MS, GIT_READ_TIME_LIMIT_MS, runBoundedGit } from "./boundedGit";
import type {
  CodeProjectPullRequestActionAuthority,
  CodeProjectPullRequestCaller,
} from "./codeProjectPullRequestActionService";
import type { PullRequestLinkRecorder } from "./pullRequestLinkService";
import type {
  ForgePullRequestIdentityRequest,
  ForgePullRequestSummaryResult,
} from "./forgePullRequestPorts";

const GIT_ENV = {
  ...childProcessEnvironment(process.env),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "Never",
};

const VALID_BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

export interface PullRequestImplementationThreadGitPort {
  fetchPullRequestHead(
    input: Readonly<{
      repositoryRoot: string;
      remoteName: string;
      number: number;
      shortId: string;
    }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "fetched"; oid: string }> | Readonly<{ status: "failed" }>>;
  listBranchNames(repositoryRoot: string, signal: AbortSignal): Promise<ReadonlyArray<string>>;
}

export interface PullRequestImplementationThreadRemoteReader {
  remotes(root: string): Promise<
    | ReadonlyArray<{
        readonly name: string;
        readonly fetchUrl: string;
        readonly pushUrl: string;
        readonly credentialed?: boolean;
      }>
    | undefined
  >;
}

export interface PullRequestImplementationThreadDefaults {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly permissionPersistence: PermissionPersistence;
}

export interface PullRequestImplementationThreadServiceDeps {
  readonly authority: CodeProjectPullRequestActionAuthority;
  readonly summary: (
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ) => Promise<ForgePullRequestSummaryResult>;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly remotes: PullRequestImplementationThreadRemoteReader;
  readonly git: PullRequestImplementationThreadGitPort;
  readonly resolveDefaults: (
    windowId: WindowId,
    projectId: ProjectId,
  ) => Promise<PullRequestImplementationThreadDefaults | undefined>;
  readonly createManagedThread: (
    windowId: WindowId,
    command: CreateManagedCheckoutThreadCommand,
    actor: EventActor | undefined,
    signal: AbortSignal,
  ) => Promise<
    | Readonly<{ status: "created"; threadId: ThreadId }>
    | Readonly<{
        status: "failed";
        reason: "branch-collision" | "worktree-failed" | "failed";
        message?: string;
      }>
  >;
  readonly pullRequestLinks: PullRequestLinkRecorder;
  readonly uuid: () => string;
  readonly clock: () => string;
}

function validLocalBranch(branch: string): boolean {
  return (
    VALID_BRANCH_PATTERN.test(branch) &&
    !branch.includes("..") &&
    !branch.includes("//") &&
    !branch.includes("@{") &&
    !branch.endsWith("/") &&
    !branch.endsWith(".") &&
    !branch.endsWith(".lock")
  );
}

function sanitizeBranchSlug(branch: string): string {
  const cleaned = branch
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/\.{2,}/g, "-")
    .slice(0, 64);
  return cleaned.length > 0 && /^[A-Za-z0-9]/.test(cleaned) ? cleaned : "head";
}

/**
 * Picks a collision-free local branch name for the PR's dedicated managed
 * worktree. Fork PRs always take a `pr/<number>/...` branch so a fork's
 * branch name (such as `main`) never collides with or mutates the primary
 * repository's local branches.
 */
export function choosePullRequestWorktreeBranch(input: {
  readonly number: number;
  readonly headBranch: string;
  readonly crossRepository: boolean;
  readonly takenBranches: ReadonlyArray<string>;
  readonly shortId: string;
}): string {
  const taken = new Set(input.takenBranches.map((name) => name.toLowerCase()));
  if (
    !input.crossRepository &&
    validLocalBranch(input.headBranch) &&
    !taken.has(input.headBranch.toLowerCase())
  ) {
    return input.headBranch;
  }
  const slug = sanitizeBranchSlug(input.headBranch);
  const candidate = `pr/${input.number}/${slug}`;
  if (validLocalBranch(candidate) && !taken.has(candidate.toLowerCase())) {
    return candidate;
  }
  return `pr/${input.number}/${input.shortId}`;
}

/**
 * Fetches `refs/pull/<number>/head` from the configured GitHub remote into an
 * ephemeral namespaced ref, resolves its commit OID, and removes the temporary
 * ref. Works identically for same-repository and fork pull requests while
 * leaving the primary checkout's working tree, index, HEAD, and local branches
 * completely untouched.
 */
export function createNodePullRequestImplementationThreadGitPort(): PullRequestImplementationThreadGitPort {
  return {
    async fetchPullRequestHead(input, signal) {
      if (
        !Number.isSafeInteger(input.number) ||
        input.number <= 0 ||
        !/^[A-Za-z0-9._-]+$/.test(input.remoteName) ||
        !/^[a-z0-9]{4,32}$/i.test(input.shortId)
      ) {
        return { status: "failed" };
      }
      const tempRef = `refs/octant/pr-fetch/${input.number}-${input.shortId}`;
      try {
        const fetched = await runBoundedGit({
          executable: "git",
          args: [
            "-C",
            input.repositoryRoot,
            "fetch",
            "--no-tags",
            "--quiet",
            "--",
            input.remoteName,
            `+refs/pull/${input.number}/head:${tempRef}`,
          ],
          env: GIT_ENV,
          signal,
          timeoutMs: GIT_MUTATION_TIME_LIMIT_MS,
        });
        if (fetched.timedOut || fetched.exitCode !== 0) {
          return { status: "failed" };
        }
        const resolved = await runBoundedGit({
          executable: "git",
          args: [
            "-C",
            input.repositoryRoot,
            "rev-parse",
            "--verify",
            "--end-of-options",
            `${tempRef}^{commit}`,
          ],
          env: GIT_ENV,
          signal,
          timeoutMs: GIT_READ_TIME_LIMIT_MS,
        });
        if (resolved.timedOut || resolved.exitCode !== 0) {
          return { status: "failed" };
        }
        const oid = resolved.stdout.trim();
        return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid)
          ? { status: "fetched", oid }
          : { status: "failed" };
      } catch {
        return { status: "failed" };
      } finally {
        await runBoundedGit({
          executable: "git",
          args: ["-C", input.repositoryRoot, "update-ref", "-d", tempRef],
          env: GIT_ENV,
          signal: new AbortController().signal,
          timeoutMs: GIT_READ_TIME_LIMIT_MS,
        }).catch(() => undefined);
      }
    },

    async listBranchNames(repositoryRoot, signal) {
      try {
        const result = await runBoundedGit({
          executable: "git",
          args: ["-C", repositoryRoot, "for-each-ref", "--format=%(refname:short)", "refs/heads"],
          env: GIT_ENV,
          signal,
          timeoutMs: GIT_READ_TIME_LIMIT_MS,
        });
        if (result.timedOut || result.exitCode !== 0) return [];
        return result.stdout
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
      } catch {
        return [];
      }
    },
  };
}

/**
 * Prepares a dedicated managed worktree checked out at a pull request's head
 * revision, creates a new checkout thread bound to that worktree, and links the
 * pull request to the new thread. Requires host-person standing (`local-window`
 * or a Full-access host-person-paired device).
 */
export class CheckoutProjectPullRequestImplementationThreadService {
  readonly #deps: PullRequestImplementationThreadServiceDeps;

  constructor(deps: PullRequestImplementationThreadServiceDeps) {
    this.#deps = deps;
  }

  async start(
    windowId: WindowId,
    command: CheckoutProjectPullRequestImplementationThreadCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CheckoutProjectPullRequestImplementationThreadOutcome> {
    if (caller !== "local-window") {
      return { status: "refused", reason: "not-authorized" };
    }
    const query: CodeProjectPullRequestDetailQuery = {
      projectId: command.projectId,
      repositoryOwner: command.repositoryOwner,
      repositoryName: command.repositoryName,
      number: command.number,
    };
    const authorized = await this.#deps.authority.authorizePullRequest(windowId, query);
    if (authorized.status === "not-authorized") {
      return { status: "refused", reason: "not-authorized" };
    }
    if (authorized.status === "disconnected") {
      return { status: "unavailable", reason: "disconnected" };
    }

    const target = authorized.canonicalTarget ?? query;
    const summary = await this.#deps.summary(
      {
        host: authorized.host,
        projectId: command.projectId,
        owner: target.repositoryOwner,
        name: target.repositoryName,
        number: command.number,
      },
      signal,
    );
    if (summary.status !== "read") {
      return {
        status: "unavailable",
        reason: "unavailable",
        message: "Could not read this pull request from GitHub.",
      };
    }
    if (summary.state === "merged") {
      return {
        status: "refused",
        reason: "merged",
        message: "This pull request is already merged.",
      };
    }
    if (summary.state !== "open") {
      return { status: "refused", reason: "not-open", message: "This pull request is closed." };
    }

    const project = this.#deps.readProject(command.projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") {
      return { status: "refused", reason: "not-authorized" };
    }
    const latestBinding = project.bindingHistory.at(-1);
    if (latestBinding === undefined) {
      return { status: "refused", reason: "worktree-failed" };
    }
    const repositoryRoot = project.binding.canonicalRoot;
    const remoteList = await this.#deps.remotes.remotes(repositoryRoot);
    const remoteName = resolveMatchingRemoteName(
      remoteList,
      authorized.host,
      target.repositoryOwner,
      target.repositoryName,
    );
    if (remoteName === undefined) {
      return {
        status: "refused",
        reason: "no-remote",
        message: "This Project has no Git remote pointing to the pull request's GitHub repository.",
      };
    }

    const defaults = await this.#deps.resolveDefaults(windowId, command.projectId);
    const providerInstanceId = command.providerInstanceId ?? defaults?.providerInstanceId;
    const modelId = command.modelId ?? defaults?.modelId;
    if (providerInstanceId === undefined || modelId === undefined) {
      return {
        status: "refused",
        reason: "no-model",
        message: "Connect a model on this computer before starting a thread.",
      };
    }

    const threadId = decodeThreadId(this.#deps.uuid());
    const shortId = String(threadId).replace(/-/g, "").slice(0, 8);

    const fetched = await this.#deps.git.fetchPullRequestHead(
      {
        repositoryRoot,
        remoteName,
        number: command.number,
        shortId,
      },
      signal,
    );
    if (fetched.status !== "fetched") {
      return {
        status: "unavailable",
        reason: "unavailable",
        message: "Could not fetch this pull request's commits from GitHub.",
      };
    }

    const crossRepository =
      summary.crossRepository === true ||
      (summary.headOwner !== undefined &&
        summary.headOwner.toLowerCase() !== target.repositoryOwner.toLowerCase());
    const takenBranches = await this.#deps.git.listBranchNames(repositoryRoot, signal);
    const branch = choosePullRequestWorktreeBranch({
      number: command.number,
      headBranch: summary.headBranch,
      crossRepository,
      takenBranches,
      shortId,
    });

    const prTitle = summary.title ?? `Pull request #${command.number}`;
    const threadTitle = `PR #${command.number}: ${prTitle}`.slice(0, 500).trim();
    const baseRepository = `${target.repositoryOwner}/${target.repositoryName}`;
    const created = await this.#deps.createManagedThread(
      windowId,
      {
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId,
        projectId: command.projectId,
        bindingRevisionId: latestBinding.revisionId,
        title: threadTitle,
        providerInstanceId,
        modelId,
        executionPolicy: defaults?.executionPolicy ?? "approval-gated",
        permissionPersistence: defaults?.permissionPersistence ?? "current-session",
        deliveryTarget: {
          branchIntent: branch,
          remoteName,
          proposedBaseRepository: baseRepository,
          proposedBaseBranch: summary.baseBranch,
          outcomeKind: "local-implementation",
          confirmedAt: decodeUtcTimestamp(this.#deps.clock()),
        },
        sourceBranch: summary.baseBranch,
        startFromOrigin: false,
        sourceRevision: fetched.oid,
      },
      actor,
      signal,
    );
    if (created.status !== "created") {
      return {
        status: "refused",
        reason: created.reason,
        ...(created.message === undefined ? {} : { message: created.message }),
      };
    }

    const prUrl =
      summary.url ??
      `https://${authorized.host}/${target.repositoryOwner}/${target.repositoryName}/pull/${command.number}`;
    await this.#deps.pullRequestLinks
      .recordObservation(
        {
          projectId: command.projectId,
          host: authorized.host,
          repositoryOwner: target.repositoryOwner,
          repositoryName: target.repositoryName,
          number: command.number,
          url: prUrl,
          baseBranch: summary.baseBranch,
          ...(summary.headOwner === undefined ? {} : { headOwner: summary.headOwner }),
          headBranch: summary.headBranch,
          ...(summary.pullRequestNodeId === undefined
            ? {}
            : { pullRequestNodeId: summary.pullRequestNodeId }),
          threadIds: [created.threadId],
          ...(actor === undefined ? {} : { actor }),
        },
        signal,
      )
      .catch(() => undefined);

    return {
      status: "created",
      threadId: created.threadId,
      projectId: command.projectId,
      title: threadTitle,
      branch,
      crossRepository,
    };
  }
}

function resolveMatchingRemoteName(
  remotes:
    | ReadonlyArray<{
        readonly name: string;
        readonly fetchUrl: string;
        readonly pushUrl: string;
        readonly credentialed?: boolean;
      }>
    | undefined,
  host: string,
  owner: string,
  name: string,
): string | undefined {
  if (remotes === undefined || remotes.length === 0) return undefined;
  const ownerLower = owner.toLowerCase();
  const nameLower = name.toLowerCase();
  for (const remote of remotes) {
    if (remote.credentialed === true) continue;
    // The authority already resolved the Project's repository on this host,
    // so the host is admitted here; a remote on any other host never matches.
    const admitted = new Set([host]);
    const fetch = parseGithubRemote(remote.fetchUrl, admitted);
    const push = parseGithubRemote(remote.pushUrl, admitted);
    if (fetch.status !== "resolved" || push.status !== "resolved") continue;
    if (fetch.identity.host !== host || push.identity.host !== host) continue;
    if (
      fetch.identity.owner.toLowerCase() !== push.identity.owner.toLowerCase() ||
      fetch.identity.name.toLowerCase() !== push.identity.name.toLowerCase()
    ) {
      continue;
    }
    if (
      fetch.identity.owner.toLowerCase() === ownerLower &&
      fetch.identity.name.toLowerCase() === nameLower
    ) {
      return remote.name;
    }
  }
  return undefined;
}
