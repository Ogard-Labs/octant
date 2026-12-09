import {
  decodeWorkThreadId,
  decodeCodeThreadId,
  type CodeThread,
  type WorkThread,
  type Project,
  type ProjectId,
  type ThreadWakeupMode,
} from "@octant/contracts";
import { createHash } from "node:crypto";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { resolveConnectedGitHubRepository } from "../code/connectedRepository";
import {
  decodeIntegrationPullRequestMergeFact,
  type IntegrationPullRequestMergeSource,
  type IntegrationPullRequestMergeFact,
} from "@octant/plugin-api/integration";
import type { GitObservationPort } from "../code/gitObservationPort";
import type { PullRequestMergeObservation } from "./threadWakeupService";

interface ThreadPullRequestMergeSources {
  readonly enabled: (mode: ThreadWakeupMode) => boolean;
  readonly readWork: (id: WorkThread["id"]) => WorkThread | undefined;
  readonly readCode: (id: CodeThread["id"]) => CodeThread | undefined;
  readonly readProject: (id: ProjectId) => Project | undefined;
  readonly checkoutRoot: (thread: CodeThread, signal: AbortSignal) => Promise<string | undefined>;
  readonly folderIdentity: (path: string) => string | undefined;
  readonly remotes: GitObservationPort["observeRemotes"];
  /** Enterprise hosts the person's `gh` is signed in to. */
  readonly admittedHosts?: () => ReadonlySet<string>;
  readonly source: () => IntegrationPullRequestMergeSource | undefined;
  readonly signal: () => AbortSignal;
}

/** A named pull request is readable only through the requesting thread's current Project. */
export function createThreadPullRequestMergeObserver(sources: ThreadPullRequestMergeSources) {
  function binding(mode: ThreadWakeupMode, threadId: string) {
    if (!sources.enabled(mode) || !sources.source()) return undefined;
    const thread =
      mode === "code"
        ? sources.readCode(decodeCodeThreadId(threadId))
        : sources.readWork(decodeWorkThreadId(threadId));
    if (
      !thread ||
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
    return { key, root, thread };
  }

  const bindingCurrent = (mode: ThreadWakeupMode, threadId: string, key: string) =>
    binding(mode, threadId)?.key === key;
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
    if (!bindingCurrent(mode, threadId, current.key)) return { status: "refused" } as const;
    if (signal.aborted) return { status: "unavailable" } as const;
    if (root === undefined) return { status: "refused" } as const;
    const remotes = await sources.remotes(root, signal);
    if (!bindingCurrent(mode, threadId, current.key)) return { status: "refused" } as const;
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
    if (sources.source() !== source || !bindingCurrent(mode, threadId, current.key)) return denied;
    if (signal.aborted || observed.status === "unavailable") return unavailable;
    return { ...observed, bindingKey: current.key };
  }

  return { bindingCurrent, readPullRequest, resolveRepository };
}
