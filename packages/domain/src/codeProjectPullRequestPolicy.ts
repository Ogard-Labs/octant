export const CODE_PROJECT_PULL_REQUEST_MAX_REPOSITORIES = 25;
export const CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS = 100;

export interface CodeProjectPullRequestRepositoryIdentity {
  readonly owner: string;
  readonly name: string;
}

export interface CheckoutProjectLinkedThreadFact {
  readonly checkoutId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly repository: CodeProjectPullRequestRepositoryIdentity;
  readonly deliveryBranch?: string;
  /**
   * Pull requests the thread's journal proves it touched. An entry without a
   * repository is in the thread's own repository; a tool call names the
   * repository of what it wrote to, which may be another of the Project's.
   */
  readonly pullRequestNumbers?: ReadonlyArray<{
    readonly number: number;
    readonly observedAt: string;
    readonly openedBy?: "person" | "agent";
    readonly repository?: CodeProjectPullRequestRepositoryIdentity & {
      /** The repository's host; a pull request on another host than the Project's is not its. */
      readonly host?: string;
    };
    /** Set when every record of the pull request in the journal is a read. */
    readonly viewedOnly?: true;
  }>;
  /** Pull requests a person unlinked from the thread, each with when. */
  readonly unlinkedPullRequests?: ReadonlyArray<{
    readonly owner: string;
    readonly repository: string;
    readonly number: number;
    readonly unlinkedAt: string;
  }>;
}

type ThreadPullRequestRecord = NonNullable<
  CheckoutProjectLinkedThreadFact["pullRequestNumbers"]
>[number];

/**
 * The thread's records with each pull request a person linked by hand beside
 * them. A link counts as a read made when the person linked it: it lists the
 * pull request, an older unlink gives way to it and a newer one holds over it,
 * and it is never the thread working on that pull request.
 */
export function withHandLinkedPullRequests(
  records: ReadonlyArray<ThreadPullRequestRecord>,
  linked:
    | ReadonlyArray<{
        readonly owner: string;
        readonly repository: string;
        readonly number: number;
        readonly linkedAt: string;
      }>
    | undefined,
): ReadonlyArray<ThreadPullRequestRecord> {
  if (linked === undefined || linked.length === 0) return records;
  return [
    ...records,
    ...linked.map((entry) => ({
      number: entry.number,
      observedAt: entry.linkedAt,
      repository: { owner: entry.owner, name: entry.repository },
      viewedOnly: true as const,
    })),
  ];
}

/** Whether two repository names are one repository. */
export type SameCodeProjectRepository = (
  left: CodeProjectPullRequestRepositoryIdentity,
  right: CodeProjectPullRequestRepositoryIdentity,
) => boolean;

/**
 * Whether a person's unlink still holds for this pull request: it does until
 * the thread touches the pull request again after it (a later record of it,
 * in the repository it was recorded for). An unlink and a touch each name the
 * repository as it was called then, so a host that knows renames passes its
 * own comparison.
 */
export function threadUnlinkedPullRequest(
  thread: CheckoutProjectLinkedThreadFact,
  pullRequest: {
    readonly repository: CodeProjectPullRequestRepositoryIdentity;
    readonly number: number;
  },
  same: SameCodeProjectRepository = sameRepository,
): boolean {
  const unlinks = thread.unlinkedPullRequests?.filter(
    (entry) =>
      entry.number === pullRequest.number &&
      same({ owner: entry.owner, name: entry.repository }, pullRequest.repository),
  );
  if (unlinks === undefined || unlinks.length === 0) return false;
  const touches = (thread.pullRequestNumbers ?? []).filter(
    (entry) =>
      entry.number === pullRequest.number &&
      same(entry.repository ?? thread.repository, pullRequest.repository),
  );
  // Unlinked under two names of one repository, the newest unlink decides.
  return unlinks.some((unlink) => !touches.some((entry) => entry.observedAt > unlink.unlinkedAt));
}

export interface CodeProjectPullRequestMatchTarget {
  readonly projectId: string;
  readonly repository: CodeProjectPullRequestRepositoryIdentity;
  readonly number: number;
  readonly headBranch: string;
  readonly title: string;
}

export interface CheckoutProjectLinkedThreadEvidence {
  readonly threadId: string;
  readonly title: string;
}

/** Redraft uses the thread's primary checkout. A link or a matching head alone
 * is no evidence that the person opened this pull request there. */
export function threadOpenedPullRequestByPerson(
  thread: CheckoutProjectLinkedThreadFact,
  pullRequest: Parameters<typeof threadOnlyViewedPullRequest>[1],
  same: SameCodeProjectRepository = sameRepository,
): boolean {
  return (
    same(thread.repository, pullRequest.repository) &&
    thread.deliveryBranch !== undefined &&
    thread.deliveryBranch === pullRequest.headBranch &&
    thread.pullRequestNumbers?.some(
      (entry) =>
        entry.number === pullRequest.number &&
        entry.openedBy === "person" &&
        (entry.repository === undefined || same(entry.repository, pullRequest.repository)),
    ) === true
  );
}

/**
 * Whether reads alone link the thread to this pull request: the pull request
 * is not on the thread's own branch, and every record of it in the thread's
 * journal is a read. Such a thread is shown beside the pull request, and
 * nothing automatic treats it as the thread working on it. A thread with no
 * record of the pull request at all is not one that only read it.
 */
export function threadOnlyViewedPullRequest(
  thread: CheckoutProjectLinkedThreadFact,
  pullRequest: {
    readonly repository: CodeProjectPullRequestRepositoryIdentity;
    readonly number: number;
    readonly headBranch?: string;
  },
  same: SameCodeProjectRepository = sameRepository,
): boolean {
  const ownRepository = same(thread.repository, pullRequest.repository);
  if (
    ownRepository &&
    thread.deliveryBranch !== undefined &&
    thread.deliveryBranch === pullRequest.headBranch
  ) {
    return false;
  }
  const records = (thread.pullRequestNumbers ?? []).filter(
    (entry) =>
      entry.number === pullRequest.number &&
      (entry.repository === undefined
        ? ownRepository
        : same(entry.repository, pullRequest.repository)),
  );
  return records.length > 0 && records.every((entry) => entry.viewedOnly === true);
}

/**
 * Exact linked-thread evidence only: the delivery branch in the thread's own
 * repository, or a recorded pull-request number in the repository it was
 * recorded for (the thread's own, or the one a tool call named). A person's
 * unlink wins over both until the thread touches the pull request again.
 * Title text and loose branch fragments never match.
 */
export function matchLinkedThreadsToPullRequest(input: {
  readonly pullRequest: CodeProjectPullRequestMatchTarget;
  readonly threads: ReadonlyArray<CheckoutProjectLinkedThreadFact>;
  readonly sameRepository?: SameCodeProjectRepository;
}): ReadonlyArray<CheckoutProjectLinkedThreadEvidence> {
  const same = input.sameRepository ?? sameRepository;
  const matches: CheckoutProjectLinkedThreadEvidence[] = [];
  for (const thread of input.threads) {
    if (thread.projectId !== input.pullRequest.projectId) continue;
    const ownRepository = same(thread.repository, input.pullRequest.repository);
    const byBranch =
      ownRepository &&
      thread.deliveryBranch !== undefined &&
      thread.deliveryBranch === input.pullRequest.headBranch;
    const byIdentity =
      thread.pullRequestNumbers?.some(
        (entry) =>
          entry.number === input.pullRequest.number &&
          (entry.repository === undefined
            ? ownRepository
            : same(entry.repository, input.pullRequest.repository)),
      ) === true;
    if (!byBranch && !byIdentity) continue;
    if (threadUnlinkedPullRequest(thread, input.pullRequest, same)) continue;
    matches.push({ threadId: thread.threadId, title: thread.title });
  }
  return matches;
}

export function boundActivePullRequestRefresh<Repository, PullRequest>(input: {
  readonly repositories: ReadonlyArray<Repository>;
  readonly pullRequestsFor: (repository: Repository) => ReadonlyArray<PullRequest>;
}): {
  readonly repositories: ReadonlyArray<Repository>;
  readonly pullRequests: ReadonlyArray<PullRequest>;
  readonly repositoriesTruncated: boolean;
  readonly pullRequestsTruncated: boolean;
} {
  const repositoriesTruncated =
    input.repositories.length > CODE_PROJECT_PULL_REQUEST_MAX_REPOSITORIES;
  const repositories = input.repositories.slice(0, CODE_PROJECT_PULL_REQUEST_MAX_REPOSITORIES);
  const pullRequests: PullRequest[] = [];
  let pullRequestsTruncated = false;
  for (const repository of repositories) {
    for (const pullRequest of input.pullRequestsFor(repository)) {
      if (pullRequests.length >= CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS) {
        pullRequestsTruncated = true;
        break;
      }
      pullRequests.push(pullRequest);
    }
    if (pullRequestsTruncated) break;
  }
  return { repositories, pullRequests, repositoriesTruncated, pullRequestsTruncated };
}

export function dropPrivatePullRequestFacts(input: {
  readonly title: string;
  readonly author: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly url: string;
  readonly number: number;
}): { readonly number: number } {
  return { number: input.number };
}

/** GitHub owner and repository names are case-insensitive. */
function sameRepository(
  left: CodeProjectPullRequestRepositoryIdentity,
  right: CodeProjectPullRequestRepositoryIdentity,
): boolean {
  return (
    left.owner.toLowerCase() === right.owner.toLowerCase() &&
    left.name.toLowerCase() === right.name.toLowerCase()
  );
}
