import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  decodeGitlabMergeWakeupSchedule,
  type GitlabMergeWakeupSchedule,
  type WindowId,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
  type Project,
  type ProjectId,
  type ThreadWakeupMode,
} from "@octant/contracts";
import { createHash } from "node:crypto";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { resolveConnectedGitHubRepository } from "../checkout/connectedRepository";
import { sameGithubProfile } from "../github/projectGithubAccounts";
import {
  decodeIntegrationPullRequestMergeFact,
  type IntegrationPullRequestMergeSource,
  type IntegrationPullRequestMergeFact,
} from "@octant/plugin-host/ports/integration";
import type { GitObservationPort } from "../checkout/gitObservationPort";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { GitlabMergeRequestActions } from "../checkout/gitlabMergeRequestActions";
import type { PullRequestMergeObservation } from "./threadWakeupService";

interface GitlabIdentity {
  readonly host: string;
  readonly path: string;
  readonly mergeRequestId?: string;
}

type GitlabMergeFact = {
  readonly host: string;
  readonly path: string;
  readonly number: number;
  readonly mergeRequestId: string;
  readonly baseBranch: string;
} & (
  | { readonly status: "open" | "closed" }
  | { readonly status: "merged"; readonly mergeCommit: string }
);

type GitlabMergeFailure =
  | { readonly status: "refused"; readonly reason: string }
  | {
      readonly status: "unavailable";
      readonly reason: string;
      readonly retryAfterSeconds?: number;
    };

/**
 * Resolve this Project afresh under the named scope. Refuse a changed remote
 * before reading the MR. A numbered assignment needs no thread link.
 */
export type ObserveGitlabMerge = (input: {
  readonly windowId: WindowId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly number: number;
  readonly expected?: GitlabIdentity;
  readonly signal: AbortSignal;
}) => Promise<GitlabMergeFact | GitlabMergeFailure>;

export interface GitlabMergeAssignment {
  readonly forge: "gitlab";
  readonly windowId: WindowId;
  readonly projectId: ProjectId;
  readonly number?: number;
  readonly baseBranch?: string;
  readonly signal?: AbortSignal;
}

export type ReadGitlabMerge = (
  threadId: string,
  request: GitlabMergeAssignment | GitlabMergeWakeupSchedule,
) => Promise<
  GitlabMergeFailure | (GitlabMergeFact & { readonly schedule: GitlabMergeWakeupSchedule })
>;

interface ThreadPullRequestMergeSources {
  readonly enabled: (
    mode: ThreadWakeupMode,
    forge: "gitlab" | undefined,
    projectId: ProjectId,
  ) => boolean;
  readonly gitlab?: Pick<GitlabMergeRequestActions, "agentLocate"> & {
    readonly observeMergeWait?: ObserveGitlabMerge;
  };
  readonly readWork: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly readCode: (id: ThreadId) => ThreadWithCheckout | undefined;
  readonly readProject: (id: ProjectId) => Project | undefined;
  readonly checkoutRoot: (
    thread: ThreadWithCheckout,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly folderIdentity: (path: string) => string | undefined;
  readonly remotes: GitObservationPort["observeRemotes"];
  /** Enterprise hosts the person's `gh` is signed in to. */
  readonly admittedHosts?: () => ReadonlySet<string>;
  readonly source: () => IntegrationPullRequestMergeSource | undefined;
  readonly signal: () => AbortSignal;
}

/** A named pull request is readable only through the requesting thread's current Project. */
export function createThreadPullRequestMergeObserver(sources: ThreadPullRequestMergeSources) {
  function binding(mode: ThreadWakeupMode, threadId: string, forge?: "gitlab") {
    if (
      forge === "gitlab"
        ? mode !== THREAD_ROUTE.checkout || !sources.gitlab?.observeMergeWait
        : !sources.source()
    )
      return undefined;
    const thread =
      mode === THREAD_ROUTE.checkout
        ? sources.readCode(decodeThreadId(threadId))
        : sources.readWork(decodeThreadId(threadId));
    if (
      !thread ||
      !sources.enabled(mode, forge, thread.projectId) ||
      thread.completedAt !== undefined ||
      thread.lifecycle === "archived" ||
      thread.lifecycle === "deleted" ||
      thread.lifecycle === "deleting" ||
      ("checkoutId" in thread
        ? thread.markedDoneAt !== undefined || thread.executionPolicy === "plan"
        : thread.completionConfirmed === true || thread.access === "plan")
    )
      return undefined;
    const project = sources.readProject(thread.projectId);
    if (
      !project ||
      project.type !== mode ||
      project.lifecycle !== "active" ||
      !thread.bindingRevisionId ||
      project.bindingHistory.at(-1)?.revisionId !== thread.bindingRevisionId
    )
      return undefined;
    const root = approvedWorkingFolderRoot(project, thread.workingFolderId);
    const folderIdentity = root === undefined ? undefined : sources.folderIdentity(root);
    if (root === undefined || folderIdentity === undefined) return undefined;
    // A relink, worktree move or folder change must not redirect a saved instruction.
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          project.id,
          thread.bindingRevisionId,
          "checkoutId" in thread ? thread.checkoutId : undefined,
          folderIdentity,
          thread.workingFolderId,
          thread.workingDirectory,
        ]),
      )
      .digest("hex");
    return {
      key,
      root,
      thread,
      profile: project.type === THREAD_ROUTE.checkout ? project.githubProfile : undefined,
    };
  }

  const bindingCurrent = (
    mode: ThreadWakeupMode,
    threadId: string,
    key: string,
    forge?: "gitlab",
  ) => binding(mode, threadId, forge)?.key === key;
  // A login change invalidates this read. The saved wake still names the
  // same repository and can be checked afresh under the new login.
  function githubReadCurrent(
    mode: ThreadWakeupMode,
    threadId: string,
    current: NonNullable<ReturnType<typeof binding>>,
  ) {
    const latest = binding(mode, threadId);
    return latest?.key === current.key && sameGithubProfile(latest.profile, current.profile);
  }
  async function connectedRepository(
    mode: ThreadWakeupMode,
    threadId: string,
    current: NonNullable<ReturnType<typeof binding>>,
    signal: AbortSignal,
  ) {
    // Code PRs always belong to the primary checkout, even when the task works in an extra folder.
    const root =
      "checkoutId" in current.thread
        ? await sources.checkoutRoot(current.thread, signal)
        : current.root;
    if (!githubReadCurrent(mode, threadId, current)) return { status: "refused" } as const;
    if (signal.aborted) return { status: "unavailable" } as const;
    if (root === undefined) return { status: "refused" } as const;
    const remotes = await sources.remotes(root, signal);
    if (!githubReadCurrent(mode, threadId, current)) return { status: "refused" } as const;
    if (remotes === undefined || signal.aborted) return { status: "unavailable" } as const;
    const connected = resolveConnectedGitHubRepository(remotes, sources.admittedHosts?.());
    return connected
      ? ({
          status: "connected",
          host: connected.host,
          owner: connected.owner,
          name: connected.repository,
        } as const)
      : ({ status: "refused" } as const);
  }

  async function resolveRepository(mode: ThreadWakeupMode, threadId: string) {
    const current = binding(mode, threadId);
    if (!current) return undefined;
    const result = await connectedRepository(mode, threadId, current, sources.signal());
    return result.status === "connected"
      ? { host: result.host, owner: result.owner, name: result.name }
      : undefined;
  }

  async function readPullRequest(
    mode: ThreadWakeupMode,
    threadId: string,
    repository: string,
    number: number,
  ): Promise<PullRequestMergeObservation> {
    const denied = {
      status: "refused",
      reason: "This thread cannot watch that Project pull request.",
    } as const;
    const current = binding(mode, threadId);
    if (!current || !Number.isSafeInteger(number) || number < 1) return denied;
    const unavailable = {
      status: "unavailable",
      reason: "The pull request could not be checked.",
    } as const;
    const source = sources.source();
    if (!source) return denied;
    const signal = sources.signal();
    const connected = await connectedRepository(mode, threadId, current, signal);
    if (connected.status === "unavailable") return unavailable;
    if (
      connected.status !== "connected" ||
      `${connected.owner}/${connected.name}`.toLowerCase() !== repository.toLowerCase()
    )
      return denied;
    if (sources.source() !== source) return denied;
    if (signal.aborted) return unavailable;
    let observed: IntegrationPullRequestMergeFact;
    try {
      observed = decodeIntegrationPullRequestMergeFact(
        await source.read({
          ...(mode === THREAD_ROUTE.checkout && { projectId: current.thread.projectId }),
          // github.com stays unnamed, as sources written before hosts expect.
          ...(connected.host === "github.com" ? {} : { host: connected.host }),
          owner: connected.owner,
          name: connected.name,
          number,
          signal,
        }),
      );
    } catch {
      return unavailable;
    }
    if (sources.source() !== source || !githubReadCurrent(mode, threadId, current)) return denied;
    if (signal.aborted || observed.status === "unavailable") return unavailable;
    return { ...observed, bindingKey: current.key };
  }

  const readGitlabMerge: ReadGitlabMerge = async (threadId, request) => {
    const denied = {
      status: "refused",
      reason: "This thread cannot watch that Project merge request.",
    } as const;
    const unavailable = {
      status: "unavailable",
      reason: "The GitLab merge request could not be checked.",
    } as const;
    const current = binding(THREAD_ROUTE.checkout, threadId, "gitlab");
    const gitlab = sources.gitlab;
    if (
      !current ||
      !gitlab?.observeMergeWait ||
      !("checkoutId" in current.thread) ||
      current.thread.projectId !== request.projectId ||
      ("bindingKey" in request && request.bindingKey !== current.key)
    )
      return denied;
    const stillBound = () => bindingCurrent(THREAD_ROUTE.checkout, threadId, current.key, "gitlab");
    // Only the initial lookup uses the calling window. A replay never borrows
    // a new window or resolves the thread's branch a second time.
    const windowId = "windowId" in request ? request.windowId : ROUTINE_HOST_SCOPE_ID;
    const signal =
      "signal" in request && request.signal
        ? AbortSignal.any([request.signal, sources.signal()])
        : sources.signal();
    if (signal.aborted) return unavailable;
    const checkout = await sources.checkoutRoot(current.thread, signal);
    if (signal.aborted) return unavailable;
    if (checkout === undefined || !stillBound()) return denied;
    let number = request.number;
    let expected: GitlabIdentity | undefined =
      "bindingKey" in request
        ? { host: request.host, path: request.repository, mergeRequestId: request.mergeRequestId }
        : undefined;
    if (number === undefined) {
      const located = await gitlab.agentLocate(windowId, current.thread.id, signal);
      if (!stillBound()) return denied;
      if (signal.aborted || located.status === "unavailable") return unavailable;
      if (located.status !== "found")
        return {
          status: "refused",
          reason: "This branch has no single open merge request. Give its number.",
        };
      number = located.number;
      if (!located.forgeId) return unavailable;
      expected = { host: located.host, path: located.path, mergeRequestId: located.forgeId };
    }
    if (!Number.isSafeInteger(number) || number < 1) return denied;
    const observed = await gitlab.observeMergeWait({
      windowId,
      threadId: current.thread.id,
      projectId: request.projectId,
      number,
      signal,
      ...(expected === undefined ? {} : { expected }),
    });
    if (!stillBound()) return denied;
    if (signal.aborted) return unavailable;
    if ("reason" in observed) return observed;
    if (
      observed.number !== number ||
      (expected &&
        (expected.host.toLowerCase() !== observed.host.toLowerCase() ||
          expected.path.toLowerCase() !== observed.path.toLowerCase() ||
          (expected.mergeRequestId !== undefined &&
            expected.mergeRequestId !== observed.mergeRequestId)))
    )
      return denied;
    if (
      observed.status === "merged" &&
      (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(observed.mergeCommit) ||
        !observed.baseBranch?.trim())
    )
      return unavailable;
    const schedule = decodeGitlabMergeWakeupSchedule({
      kind: "pull-request-merged",
      forge: "gitlab",
      projectId: request.projectId,
      host: observed.host,
      repository: observed.path,
      number,
      mergeRequestId: observed.mergeRequestId,
      bindingKey: current.key,
      ...(request.baseBranch === undefined ? {} : { baseBranch: request.baseBranch }),
    });
    return { ...observed, schedule };
  };

  return { bindingCurrent, readPullRequest, readGitlabMerge, resolveRepository };
}
