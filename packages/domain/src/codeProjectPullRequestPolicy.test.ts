import { describe, expect, it } from "vitest";
import {
  CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS,
  CODE_PROJECT_PULL_REQUEST_MAX_REPOSITORIES,
  boundActivePullRequestRefresh,
  dropPrivatePullRequestFacts,
  matchLinkedThreadsToPullRequest,
  threadOnlyViewedPullRequest,
  threadOpenedPullRequestByPerson,
  withHandLinkedPullRequests,
} from "./codeProjectPullRequestPolicy";

const octantRepo = { owner: "octant", name: "octant" };

describe("Checkout Project pull-request policy", () => {
  it("matches a linked thread only on the exact authorized repository and delivery branch or recorded pull-request identity", () => {
    const byBranch = matchLinkedThreadsToPullRequest({
      pullRequest: {
        projectId: "project-a",
        repository: octantRepo,
        number: 12,
        headBranch: "feature/manual-refresh",
        title: "List active pull requests",
      },
      threads: [
        {
          threadId: "thread-branch",
          checkoutId: "checkout",
          projectId: "project-a",
          title: "Manual refresh",
          repository: octantRepo,
          deliveryBranch: "feature/manual-refresh",
        },
      ],
    });
    expect(byBranch).toEqual([{ threadId: "thread-branch", title: "Manual refresh" }]);

    const byIdentity = matchLinkedThreadsToPullRequest({
      pullRequest: {
        projectId: "project-a",
        repository: octantRepo,
        number: 44,
        headBranch: "feature/other",
        title: "Unrelated title",
      },
      threads: [
        {
          threadId: "thread-identity",
          checkoutId: "checkout",
          projectId: "project-a",
          title: "Recorded identity",
          repository: octantRepo,
          pullRequestNumbers: [{ number: 44, observedAt: "2026-08-22T08:00:00Z" }],
        },
      ],
    });
    expect(byIdentity).toEqual([{ threadId: "thread-identity", title: "Recorded identity" }]);
  });

  it("links a thread to a pull request a tool call wrote to in another of the Project's repositories, and only there", () => {
    const thread = {
      threadId: "thread-tool",
      checkoutId: "checkout",
      projectId: "project-a",
      title: "Complete open PRs",
      repository: octantRepo,
      pullRequestNumbers: [
        {
          number: 7,
          observedAt: "2026-11-24T08:00:00Z",
          repository: { owner: "Octant", name: "Site" },
        },
      ],
    };
    const pullRequest = (repository: { owner: string; name: string }) => ({
      projectId: "project-a",
      repository,
      number: 7,
      headBranch: "feature/docs",
      title: "Docs",
    });
    expect(
      matchLinkedThreadsToPullRequest({
        pullRequest: pullRequest({ owner: "octant", name: "site" }),
        threads: [thread],
      }),
    ).toEqual([{ threadId: "thread-tool", title: "Complete open PRs" }]);
    // The same number in the thread's own repository is a different pull request.
    expect(
      matchLinkedThreadsToPullRequest({ pullRequest: pullRequest(octantRepo), threads: [thread] }),
    ).toEqual([]);
  });

  it("keeps a pull request a person unlinked off the thread until the thread touches it again", () => {
    const pullRequest = {
      projectId: "project-a",
      repository: octantRepo,
      number: 12,
      headBranch: "feature/manual-refresh",
      title: "List active pull requests",
    };
    const thread = (observedAt: string) => ({
      threadId: "thread-a",
      checkoutId: "checkout",
      projectId: "project-a",
      title: "Manual refresh",
      repository: octantRepo,
      deliveryBranch: "feature/manual-refresh",
      pullRequestNumbers: [{ number: 12, observedAt }],
      unlinkedPullRequests: [
        { owner: "octant", repository: "octant", number: 12, unlinkedAt: "2026-11-24T10:00:00Z" },
      ],
    });
    // Unlinked after its last touch: neither the branch nor the identity links it.
    expect(
      matchLinkedThreadsToPullRequest({ pullRequest, threads: [thread("2026-11-24T09:00:00Z")] }),
    ).toEqual([]);
    // Touched again after the unlink: linked again.
    expect(
      matchLinkedThreadsToPullRequest({ pullRequest, threads: [thread("2026-11-24T11:00:00Z")] }),
    ).toEqual([{ threadId: "thread-a", title: "Manual refresh" }]);
  });

  it("requires the person's Create on the thread's own repository and delivery branch", () => {
    const pullRequest = { repository: octantRepo, number: 12, headBranch: "feature/work" };
    const record = { number: 12, observedAt: "2026-11-24T09:00:00Z" };
    const thread = {
      threadId: "thread",
      checkoutId: "checkout",
      projectId: "project",
      title: "Work",
      repository: octantRepo,
      deliveryBranch: pullRequest.headBranch,
      pullRequestNumbers: [{ ...record, openedBy: "person" as const }],
    };
    expect(threadOpenedPullRequestByPerson(thread, pullRequest)).toBe(true);
    for (const other of [
      { ...thread, pullRequestNumbers: [] },
      { ...thread, pullRequestNumbers: [record] },
      { ...thread, pullRequestNumbers: [{ ...record, openedBy: "agent" as const }] },
      { ...thread, deliveryBranch: "elsewhere" },
      { ...thread, repository: { owner: "another", name: "octant" } },
    ])
      expect(threadOpenedPullRequestByPerson(other, pullRequest)).toBe(false);
    expect(threadOpenedPullRequestByPerson(thread, { ...pullRequest, number: 13 })).toBe(false);
  });

  it("tells a thread that only read a pull request from one that worked on it", () => {
    const pullRequest = { repository: octantRepo, number: 12, headBranch: "feature/elsewhere" };
    const thread = (
      pullRequestNumbers: ReadonlyArray<{
        readonly number: number;
        readonly observedAt: string;
        readonly repository?: { readonly owner: string; readonly name: string };
        readonly viewedOnly?: true;
      }>,
      deliveryBranch = "feature/assess",
    ) => ({
      threadId: "thread-a",
      checkoutId: "checkout",
      projectId: "project-a",
      title: "Assess the open pull requests",
      repository: octantRepo,
      deliveryBranch,
      pullRequestNumbers,
    });
    const read = { number: 12, observedAt: "2026-11-24T09:00:00Z", viewedOnly: true as const };

    expect(threadOnlyViewedPullRequest(thread([read]), pullRequest)).toBe(true);
    // One record of a write, under either way of naming the repository, is work.
    expect(
      threadOnlyViewedPullRequest(
        thread([read, { number: 12, observedAt: "2026-11-24T09:05:00Z", repository: octantRepo }]),
        pullRequest,
      ),
    ).toBe(false);
    // The pull request is on the thread's own branch: its own work.
    expect(threadOnlyViewedPullRequest(thread([read], "feature/elsewhere"), pullRequest)).toBe(
      false,
    );
    // A read of another pull request, or no record at all, says nothing here.
    expect(threadOnlyViewedPullRequest(thread([{ ...read, number: 13 }]), pullRequest)).toBe(false);
    expect(threadOnlyViewedPullRequest(thread([]), pullRequest)).toBe(false);
  });

  it("never matches a linked thread by title or loose branch text", () => {
    expect(
      matchLinkedThreadsToPullRequest({
        pullRequest: {
          projectId: "project-a",
          repository: octantRepo,
          number: 12,
          headBranch: "feature/manual-refresh",
          title: "List active pull requests",
        },
        threads: [
          {
            threadId: "title-only",
            checkoutId: "checkout",
            projectId: "project-a",
            title: "List active pull requests",
            repository: octantRepo,
            deliveryBranch: "feature/something-else",
          },
          {
            threadId: "loose-branch",
            checkoutId: "checkout",
            projectId: "project-a",
            title: "Nearby branch",
            repository: octantRepo,
            deliveryBranch: "manual-refresh",
          },
          {
            threadId: "other-repo",
            checkoutId: "checkout",
            projectId: "project-a",
            title: "Same branch elsewhere",
            repository: { owner: "octant", name: "other" },
            deliveryBranch: "feature/manual-refresh",
          },
        ],
      }),
    ).toEqual([]);
  });

  it("labels truncation after 25 repositories and 100 active pull requests", () => {
    expect(CODE_PROJECT_PULL_REQUEST_MAX_REPOSITORIES).toBe(25);
    expect(CODE_PROJECT_PULL_REQUEST_MAX_PULL_REQUESTS).toBe(100);

    const repositories = Array.from({ length: 27 }, (_, index) => `repo-${index}`);
    const bound = boundActivePullRequestRefresh({
      repositories,
      pullRequestsFor: (repository) =>
        repository === "repo-0"
          ? Array.from({ length: 101 }, (_, index) => `${repository}-${index}`)
          : [],
    });

    expect(bound.repositories).toHaveLength(25);
    expect(bound.repositoriesTruncated).toBe(true);
    expect(bound.pullRequests).toHaveLength(100);
    expect(bound.pullRequestsTruncated).toBe(true);
  });

  it("drops private actionable pull-request facts when authority is revoked", () => {
    expect(
      dropPrivatePullRequestFacts({
        title: "Secret delivery",
        author: "octocat",
        baseBranch: "development",
        headBranch: "feature/secret",
        url: "https://github.com/octant/octant/pull/9",
        number: 9,
      }),
    ).toEqual({ number: 9 });
  });

  it("lists a pull request a person linked by hand, and never as the thread's own work", () => {
    const pullRequest = {
      projectId: "project-a",
      repository: octantRepo,
      number: 31,
      headBranch: "feature/elsewhere",
      title: "Someone else's change",
    };
    const link = { owner: "Octant", repository: "octant", number: 31 };
    const thread = (
      linkedAt: string | undefined,
      records: Parameters<typeof withHandLinkedPullRequests>[0] = [],
      unlinkedAt?: string,
    ) => ({
      threadId: "thread-linked",
      checkoutId: "checkout",
      projectId: "project-a",
      title: "Linked by hand",
      repository: octantRepo,
      deliveryBranch: "feature/own",
      pullRequestNumbers: withHandLinkedPullRequests(
        records,
        linkedAt === undefined ? undefined : [{ ...link, linkedAt }],
      ),
      ...(unlinkedAt === undefined ? {} : { unlinkedPullRequests: [{ ...link, unlinkedAt }] }),
    });
    const listed = (fact: ReturnType<typeof thread>, same?: () => boolean) =>
      matchLinkedThreadsToPullRequest({
        pullRequest,
        threads: [fact],
        ...(same === undefined ? {} : { sameRepository: same }),
      }).length === 1;
    const early = "2026-12-31T09:00:00.000Z";
    const late = "2026-12-31T10:00:00.000Z";

    expect(listed(thread(undefined))).toBe(false);
    expect(listed(thread(early))).toBe(true);
    expect(threadOnlyViewedPullRequest(thread(early), pullRequest)).toBe(true);
    // The newer of the two holds, also across a rename the host knows of.
    expect(listed(thread(early, [], late))).toBe(false);
    expect(listed(thread(late, [], early))).toBe(true);
    const renamed = { ...thread(late, [], early), repository: { owner: "octant", name: "old" } };
    expect(listed(renamed, () => true)).toBe(true);
    // A write after the link makes the pull request the thread's work.
    const wrote = thread(early, [{ number: 31, observedAt: late }]);
    expect(listed(wrote)).toBe(true);
    expect(threadOnlyViewedPullRequest(wrote, pullRequest)).toBe(false);
  });
});
