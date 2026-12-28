import {
  decodeBindingRevisionId,
  decodeCodeCheckoutHead,
  decodeThreadWithCheckout,
  decodeCodeOperationId,
  decodeCodeOperationResult,
  decodeThreadId,
  decodeCheckoutThreadOperationalMetadataView,
  decodeProjectId,
  type CodeDeliveryOutcomeKind,
  type CodeOperationEventFrame,
  type ThreadWithCheckout,
  type ThreadId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  CheckoutThreadMetadataService,
  MAX_CHECKOUT_THREAD_KNOWN_PULL_REQUESTS,
  pullRequestIdentitiesFromHistory,
  gitlabCreatesFromHistory,
  runningProviderChild,
  touchedIssuesFromHistory,
  type CodeGitWorktreeObservation,
  type CodeGithubMetadataObservation,
  type CheckoutThreadMetadataInput,
  type CheckoutThreadOperationHistory,
} from "./checkoutThreadMetadataService";
import { summarizeThreadHistory } from "./codeOperationEventStore";

describe("Checkout thread known pull-request identities", () => {
  it("retains the recorded opener across updates and a merge in summarized history", () => {
    const frames = ["created", "existing", "merged"].map((state, index) =>
      frame(
        {
          kind: "operation-result",
          result: decodeCodeOperationResult({
            ...matchingPullRequest,
            kind: "pull-request-state",
            operationId: ids.operation,
            state,
            headRepository: "acme/repo",
            ...(state === "created" ? { openedBy: "person" } : {}),
          }),
        },
        "2026-07-21T0" + String(index) + ":00:00.000Z",
        index + 1,
      ),
    );
    for (const history of [frames, summarizeThreadHistory(frames)]) {
      expect(pullRequestIdentitiesFromHistory({ status: "ok", frames: history })).toEqual([
        { number: 7, observedAt: frames[2]?.occurredAt, openedBy: "person" },
      ]);
    }
  });

  it("recovers, deduplicates, and bounds exact identities from journal history", () => {
    const frames = Array.from({ length: MAX_CHECKOUT_THREAD_KNOWN_PULL_REQUESTS + 2 }, (_, index) =>
      frame(
        {
          kind: "operation-result",
          result: {
            kind: "pull-request-state",
            operationId: ids.operation,
            state: "existing",
            number: index + 1,
            url: `https://github.com/acme/repo/pull/${index + 1}`,
            headRepository: "acme/repo",
            headBranch: `feature/${index + 1}`,
            baseRepository: "acme/repo",
            baseBranch: "development",
          },
        } as never,
        `2026-07-20T${String(index).padStart(2, "0")}:00:00.000Z`,
        index + 1,
      ),
    );
    frames.push(
      frame(
        {
          kind: "operation-result",
          result: {
            kind: "pull-request-state",
            operationId: ids.operation,
            state: "merged",
            number: 1,
            url: "https://github.com/acme/repo/pull/1",
            headRepository: "acme/repo",
            headBranch: "feature/1",
            baseRepository: "acme/repo",
            baseBranch: "development",
          },
        } as never,
        "2026-07-21T23:00:00.000Z",
        frames.length + 1,
      ),
    );

    const identities = pullRequestIdentitiesFromHistory({ status: "ok", frames });
    expect(identities).toHaveLength(MAX_CHECKOUT_THREAD_KNOWN_PULL_REQUESTS);
    expect(identities[0]).toEqual({ number: 1, observedAt: "2026-07-21T23:00:00.000Z" });
    expect(new Set(identities.map((identity) => identity.number)).size).toBe(identities.length);
    expect(pullRequestIdentitiesFromHistory({ status: "rebuild-required" })).toEqual([]);
  });
});

describe("A provider's own child that still runs", () => {
  const started = "2026-07-20T10:00:00.000Z";
  const child = (childId: string, state: string, occurredAt: string, cursor: number) =>
    frame(
      { kind: "child-activity", childId, state, summary: `Child ${childId}` } as never,
      occurredAt,
      cursor,
    );

  it("is one whose last report since this host started says so", () => {
    expect(
      runningProviderChild(
        [
          child("a", "running", "2026-07-20T10:01:00.000Z", 1),
          child("a", "completed", "2026-07-20T10:02:00.000Z", 2),
          child("b", "waiting", "2026-07-20T10:03:00.000Z", 3),
        ],
        started,
      ),
    ).toBe("Child b");
  });

  it("is never one the previous host left running without saying how it ended", () => {
    expect(
      runningProviderChild([child("a", "running", "2026-07-20T09:00:00.000Z", 1)], started),
    ).toBeUndefined();
  });

  it("is never one whose parent turn was stopped or failed before the child said how it ended", () => {
    for (const end of [
      { kind: "operation-state", state: "interrupted" },
      { kind: "operation-state", state: "failed" },
    ]) {
      expect(
        runningProviderChild(
          [
            child("a", "running", "2026-07-20T10:01:00.000Z", 1),
            frame(end as never, "2026-07-20T10:02:00.000Z", 2),
          ],
          started,
        ),
      ).toBeUndefined();
    }
  });

  it("names the child's task when the provider reported one, not its latest activity line", () => {
    expect(
      runningProviderChild(
        [
          frame(
            {
              kind: "child-activity",
              childId: "a",
              state: "running",
              summary: "The subagent is using Bash.",
              observation: { task: "Compare the two exports" },
            } as never,
            "2026-07-20T10:01:00.000Z",
            1,
          ),
        ],
        started,
      ),
    ).toBe("Compare the two exports");
  });
});

describe("Pull requests and issues a thread's tool calls wrote to", () => {
  const toolFrames = (): CodeOperationEventFrame[] => [
    frame(
      {
        kind: "tool-activity",
        toolCallId: "call-merge",
        toolName: "Bash",
        state: "completed",
        forgeReferences: [
          {
            forge: "github",
            kind: "pull-request",
            action: "merged",
            owner: "acme",
            repository: "site",
            number: 7,
          },
          {
            forge: "github",
            kind: "issue",
            action: "closed",
            owner: "acme",
            repository: "site",
            number: 3,
            title: "Docs are stale",
          },
        ],
      } as never,
      "2026-11-24T08:00:00.000Z",
      1,
    ),
    frame(
      {
        kind: "tool-activity",
        toolCallId: "call-read",
        toolName: "Bash",
        state: "completed",
      } as never,
      "2026-11-24T08:01:00.000Z",
      2,
    ),
    frame(
      {
        kind: "tool-activity",
        toolCallId: "call-linear",
        toolName: "mcp__Linear__save_issue",
        state: "completed",
        forgeReferences: [
          {
            forge: "linear",
            kind: "issue",
            action: "edited",
            identifier: "ENG-991",
            title: "Hover card",
            state: "In Progress",
          },
          {
            forge: "github",
            kind: "issue",
            action: "commented",
            owner: "acme",
            repository: "site",
            number: 3,
            state: "closed",
          },
        ],
      } as never,
      "2026-11-24T08:02:00.000Z",
      3,
    ),
  ];

  const enterpriseFrames = (references: ReadonlyArray<Record<string, unknown>>) => [
    frame(
      {
        kind: "tool-activity",
        toolCallId: "call-enterprise",
        toolName: "Bash",
        state: "completed",
        forgeReferences: references,
      } as never,
      "2026-11-24T09:00:00.000Z",
      1,
    ),
  ];
  const ownEnterprise = { host: "ghe.example.com", owner: "acme", name: "site" };

  it("only a glab create can seed a GitLab link, and it never seeds a GitHub observation", () => {
    const created = {
      forge: "gitlab",
      kind: "merge-request",
      action: "created",
      host: "gitlab.com",
      path: "acme/sub/app",
      number: 9,
    };
    const history = {
      status: "ok" as const,
      frames: enterpriseFrames([created, { ...created, action: "merged", number: 10 }]),
    };
    expect(gitlabCreatesFromHistory(history)).toEqual([created]);
    expect(pullRequestIdentitiesFromHistory(history)).toEqual([]);
  });

  it("links a thread to the Enterprise pull request its agent created", () => {
    const created = { forge: "github", kind: "pull-request", action: "created", number: 9 };
    // An address on the host, and a gh command that let gh choose the host
    // in the thread's own repository.
    for (const reference of [
      { ...created, host: "ghe.example.com", owner: "acme", repository: "site" },
      { ...created, owner: "acme", repository: "site" },
    ]) {
      expect(
        pullRequestIdentitiesFromHistory(
          { status: "ok", frames: enterpriseFrames([reference]) },
          ownEnterprise,
        ),
      ).toEqual([
        {
          number: 9,
          observedAt: "2026-11-24T09:00:00.000Z",
          repository: { host: "ghe.example.com", owner: "acme", name: "site" },
        },
      ]);
    }
  });

  it("does not place a github.com pull request in a thread bound to the same-named Enterprise repository", () => {
    const known = pullRequestIdentitiesFromHistory(
      {
        status: "ok",
        frames: enterpriseFrames([
          {
            forge: "github",
            kind: "pull-request",
            action: "created",
            host: "github.com",
            owner: "acme",
            repository: "site",
            number: 9,
          },
          // gh chose the host for a repository that is not the thread's own.
          {
            forge: "github",
            kind: "issue",
            action: "commented",
            owner: "other",
            repository: "docs",
            number: 4,
          },
        ]),
      },
      ownEnterprise,
    );
    expect(known.map((entry) => entry.repository?.host)).toEqual(["github.com"]);
    expect(
      touchedIssuesFromHistory(
        {
          status: "ok",
          frames: enterpriseFrames([
            {
              forge: "github",
              kind: "issue",
              action: "commented",
              owner: "acme",
              repository: "site",
              number: 4,
            },
            {
              forge: "github",
              kind: "issue",
              action: "commented",
              owner: "other",
              repository: "docs",
              number: 4,
            },
          ]),
        },
        ownEnterprise,
      ).map((issue) => (issue.forge === "github" ? (issue.host ?? "github.com") : "")),
      // Newest first: the later reference in the call is listed first.
    ).toEqual(["github.com", "ghe.example.com"]);
  });

  it("leaves out an issue in the thread's own repository until its Project's host is known", () => {
    const frames = enterpriseFrames([
      {
        forge: "github",
        kind: "issue",
        action: "commented",
        owner: "acme",
        repository: "site",
        number: 4,
      },
      {
        forge: "github",
        kind: "issue",
        action: "commented",
        owner: "other",
        repository: "docs",
        number: 5,
      },
    ]);
    const unresolved = { host: undefined, owner: "acme", name: "site" };
    expect(
      touchedIssuesFromHistory({ status: "ok", frames }, unresolved).map((issue) =>
        issue.forge === "github"
          ? `${issue.host ?? "github.com"}/${issue.owner}#${issue.number}`
          : "",
      ),
    ).toEqual(["github.com/other#5"]);
  });

  it("reads tool calls journaled before hosts were recorded as before", () => {
    // References without a host, read with no own repository: github.com, as always.
    expect(
      pullRequestIdentitiesFromHistory({ status: "ok", frames: toolFrames() })[0]?.repository,
    ).toEqual({ host: "github.com", owner: "acme", name: "site" });
    expect(touchedIssuesFromHistory({ status: "ok", frames: toolFrames() })[1]).not.toHaveProperty(
      "host",
    );
  });

  it("links the pull request a tool call merged, in the repository the call named", () => {
    expect(pullRequestIdentitiesFromHistory({ status: "ok", frames: toolFrames() })).toEqual([
      {
        number: 7,
        observedAt: "2026-11-24T08:00:00.000Z",
        repository: { host: "github.com", owner: "acme", name: "site" },
      },
    ]);
  });

  it("links the pull requests a tool call only read, a bare number in the thread's own repository", () => {
    const frames = [
      ...toolFrames(),
      frame(
        {
          kind: "tool-activity",
          toolCallId: "call-view",
          toolName: "Bash",
          state: "completed",
          forgeReferences: [
            { forge: "github", kind: "pull-request-number", action: "viewed", number: 3041 },
            {
              forge: "github",
              kind: "pull-request",
              action: "viewed",
              owner: "acme",
              repository: "docs",
              number: 12,
            },
          ],
        } as never,
        "2026-11-24T08:03:00.000Z",
        4,
      ),
    ];
    const read = [
      // No repository: the host places it in the thread's own.
      { number: 3041, observedAt: "2026-11-24T08:03:00.000Z", viewedOnly: true },
      {
        number: 12,
        observedAt: "2026-11-24T08:03:00.000Z",
        repository: { host: "github.com", owner: "acme", name: "docs" },
        viewedOnly: true,
      },
    ];
    const known = pullRequestIdentitiesFromHistory({ status: "ok", frames });
    expect(known).toHaveLength(3);
    expect(known).toEqual(expect.arrayContaining(read));
    // A read links no issue, and a compacted history links the same pull requests.
    expect(touchedIssuesFromHistory({ status: "ok", frames })).toHaveLength(2);
    expect(
      pullRequestIdentitiesFromHistory({ status: "ok", frames: summarizeThreadHistory(frames) }),
    ).toEqual(known);
  });

  it("marks a pull request as only read until the thread writes to it, and not again after", () => {
    const reference = (action: string) => ({
      forge: "github",
      kind: "pull-request",
      action,
      owner: "acme",
      repository: "docs",
      number: 12,
    });
    const call = (action: string, minute: number) =>
      frame(
        {
          kind: "tool-activity",
          toolCallId: `call-${String(minute)}`,
          toolName: "Bash",
          state: "completed",
          forgeReferences: [reference(action)],
        } as never,
        `2026-11-24T09:0${String(minute)}:00.000Z`,
        minute,
      );
    const known = (frames: ReadonlyArray<ReturnType<typeof call>>) =>
      pullRequestIdentitiesFromHistory({ status: "ok", frames });

    expect(known([call("viewed", 1)])).toMatchObject([{ number: 12, viewedOnly: true }]);
    const commentedThenRead = known([call("viewed", 1), call("commented", 2), call("viewed", 3)]);
    expect(commentedThenRead).toHaveLength(1);
    expect(commentedThenRead[0]).toMatchObject({ observedAt: "2026-11-24T09:03:00.000Z" });
    expect(commentedThenRead[0]).not.toHaveProperty("viewedOnly");
  });

  it("lists every issue newest first, keeping an earlier title when a later call reported none", () => {
    expect(touchedIssuesFromHistory({ status: "ok", frames: toolFrames() })).toEqual([
      {
        forge: "github",
        owner: "acme",
        repository: "site",
        number: 3,
        title: "Docs are stale",
        state: "closed",
        observedAt: "2026-11-24T08:02:00.000Z",
      },
      {
        forge: "linear",
        identifier: "ENG-991",
        title: "Hover card",
        state: "In Progress",
        observedAt: "2026-11-24T08:02:00.000Z",
      },
    ]);
  });

  it("rebuilds the same touched pull requests and issues from a compacted history", () => {
    const compacted = summarizeThreadHistory(toolFrames());
    expect(pullRequestIdentitiesFromHistory({ status: "ok", frames: compacted })).toEqual(
      pullRequestIdentitiesFromHistory({ status: "ok", frames: toolFrames() }),
    );
    expect(touchedIssuesFromHistory({ status: "ok", frames: compacted })).toEqual(
      touchedIssuesFromHistory({ status: "ok", frames: toolFrames() }),
    );
  });
});

const now = "2026-07-20T23:00:00.000Z";
const later = "2026-07-20T23:30:00.000Z";
const repositoryId = `repo_${"d".repeat(64)}`;

const ids = {
  thread: decodeThreadId("00000000-0000-4000-8000-000000002001"),
  other: decodeThreadId("00000000-0000-4000-8000-000000002002"),
  project: decodeProjectId("00000000-0000-4000-8000-000000002003"),
  binding: decodeBindingRevisionId("00000000-0000-4000-8000-000000002004"),
  checkout: "00000000-0000-4000-8000-000000002005",
  provider: "00000000-0000-4000-8000-000000002006",
  operation: decodeCodeOperationId("00000000-0000-4000-8000-000000002007"),
} as const;

function thread(
  overrides: {
    readonly id?: ThreadId;
    readonly lifecycle?: ThreadWithCheckout["lifecycle"];
    readonly outcomeKind?: CodeDeliveryOutcomeKind;
    readonly markedDoneAt?: string;
  } = {},
): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: overrides.id ?? ids.thread,
    projectId: ids.project,
    bindingRevisionId: ids.binding,
    repositoryId,
    checkoutId: ids.checkout,
    title: "Thread metadata",
    lifecycle: overrides.lifecycle ?? "active",
    providerInstanceId: ids.provider,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/x",
      remoteName: "origin",
      proposedBaseRepository: "acme/repo",
      proposedBaseBranch: "development",
      outcomeKind: overrides.outcomeKind ?? "opened-pr",
      confirmedAt: now,
    },
    ...(overrides.markedDoneAt === undefined ? {} : { markedDoneAt: overrides.markedDoneAt }),
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

const branchHead = decodeCodeCheckoutHead({
  kind: "branch",
  name: "feature/x",
  oid: "a".repeat(40),
});

function gitObserved(
  overrides: Partial<Extract<CodeGitWorktreeObservation, { status: "observed" }>> = {},
): CodeGitWorktreeObservation {
  return {
    status: "observed",
    path: "/home/ubuntu/wt/thread",
    head: branchHead,
    changedPathCount: 0,
    stagedCount: 0,
    committedAhead: 0,
    workingTreeClean: true,
    insertions: 0,
    deletions: 0,
    ...overrides,
  };
}

function githubObserved(
  overrides: Partial<Extract<CodeGithubMetadataObservation, { status: "observed" }>> = {},
): CodeGithubMetadataObservation {
  return {
    status: "observed",
    pullRequest: null,
    checks: "unknown",
    review: "unknown",
    ...overrides,
  };
}

function frame(
  event: CodeOperationEventFrame["event"],
  occurredAt: string,
  cursor = 1,
  operationId: string = ids.operation,
): CodeOperationEventFrame {
  return {
    threadId: ids.thread,
    operationId,
    cursor,
    occurredAt,
    event,
  } as CodeOperationEventFrame;
}

const matchingPullRequest = {
  number: 7,
  url: "https://github.com/acme/repo/pull/7",
  baseRepository: "acme/repo",
  baseBranch: "development",
  headBranch: "feature/x",
  state: "open",
} as const;

function serviceFixture(
  overrides: {
    readonly git?: () => CodeGitWorktreeObservation | Promise<CodeGitWorktreeObservation>;
    readonly github?: () => CodeGithubMetadataObservation | Promise<CodeGithubMetadataObservation>;
    readonly history?: () =>
      | CheckoutThreadOperationHistory
      | Promise<CheckoutThreadOperationHistory>;
  } = {},
) {
  const git = {
    observe: vi.fn(overrides.git ?? (() => gitObserved())),
  };
  const github = {
    observe: vi.fn(overrides.github ?? (() => githubObserved())),
  };
  const history = {
    read: vi.fn(
      overrides.history ?? ((): CheckoutThreadOperationHistory => ({ status: "ok", frames: [] })),
    ),
  };
  const service = new CheckoutThreadMetadataService({ git, github, history });
  return { service, git, github, history };
}

function input(overrides: Partial<CheckoutThreadMetadataInput> = {}): CheckoutThreadMetadataInput {
  return {
    thread: overrides.thread ?? thread(),
    projectProjectionPresent: overrides.projectProjectionPresent ?? true,
  };
}

function journaledGitObserved(options: { readonly omitLineTotals?: boolean } = {}) {
  return {
    kind: "git-observed",
    operationId: ids.operation,
    gitOperationId: ids.operation,
    head: { kind: "branch", name: "feature/x", oid: "a".repeat(40) },
    stateToken: "a".repeat(64),
    status: [
      { path: "src/a.ts", index: "M", worktree: " " },
      { path: "src/b.ts", index: " ", worktree: "M" },
    ],
    changedPaths: ["src/a.ts", "src/b.ts"],
    ...(options.omitLineTotals === true ? {} : { insertions: 12, deletions: 3 }),
    diff: {
      contentId: "00000000-0000-4000-8000-0000000020a1",
      digest: "a".repeat(64),
      byteLength: 1,
    },
    remotes: [],
    upstream: null,
    worktrees: [],
  } as never;
}

describe("CheckoutThreadMetadataService projection", () => {
  it("projects worktree, branch, changes, PR, checks, review, child agents, and activity", async () => {
    const fixture = serviceFixture({
      git: () =>
        gitObserved({
          changedPathCount: 3,
          stagedCount: 1,
          committedAhead: 2,
          workingTreeClean: false,
          insertions: 12,
          deletions: 3,
        }),
      github: () =>
        githubObserved({
          pullRequest: {
            number: 7,
            url: "https://github.com/acme/repo/pull/7",
            baseRepository: "acme/repo",
            baseBranch: "development",
            headBranch: "feature/x",
            state: "open",
          },
          checks: "passing",
          review: "approved",
        }),
      history: () => ({
        status: "ok",
        frames: [
          frame(
            { kind: "child-activity", childId: "c1", state: "running", summary: "Refactoring" },
            now,
            1,
          ),
          frame(
            { kind: "child-activity", childId: "c2", state: "completed", summary: "Done tests" },
            later,
            2,
          ),
        ],
      }),
    });

    const view = await fixture.service.project([input()]);

    expect(view.version).toBe(1);
    expect(view.threads).toHaveLength(1);
    const metadata = view.threads[0]!;
    expect(metadata.threadId).toBe(ids.thread);
    expect(metadata.checkoutId).toBe(ids.checkout);
    expect(metadata.worktree).toEqual({
      kind: "available",
      checkoutId: ids.checkout,
      path: "/home/ubuntu/wt/thread",
      head: branchHead,
    });
    expect(metadata.changedFiles).toEqual({
      kind: "observed",
      freshness: "fresh",
      changedPathCount: 3,
      stagedCount: 1,
      committedAhead: 2,
      workingTreeClean: false,
      insertions: 12,
      deletions: 3,
    });
    expect(metadata.linkedPullRequest).toEqual({
      kind: "linked",
      freshness: "fresh",
      number: 7,
      url: "https://github.com/acme/repo/pull/7",
      baseRepository: "acme/repo",
      baseBranch: "development",
      headBranch: "feature/x",
      state: "open",
      matchesDeliveryBranch: true,
    });
    expect(metadata.checks).toEqual({ freshness: "fresh", state: "passing" });
    expect(metadata.reviewState).toEqual({ freshness: "fresh", state: "approved" });
    expect(metadata.childAgents).toEqual({
      active: 1,
      completed: 1,
      failed: 0,
      // The completed child c2 has a result the user has not acknowledged yet.
      unacknowledgedResults: 1,
      latestSummary: "Done tests",
      latestActivityAt: later,
    });
    expect(metadata.lastMeaningfulActivityAt).toBe(later);
    expect(metadata.githubFreshness).toBe("fresh");
    expect(metadata.recovery).toEqual({ kind: "ok" });
    expect(metadata.rebuiltFromJournal).toBe(true);

    expect(metadata.deliverySatisfaction).toBe("pending");

    // The whole view round-trips through the strict contract decoder.
    expect(decodeCheckoutThreadOperationalMetadataView(view)).toEqual(view);
  });

  it("keeps a matching fresh PR as evidence without closing the thread", async () => {
    const fixture = serviceFixture({
      github: () =>
        githubObserved({
          pullRequest: {
            number: 7,
            url: "https://github.com/acme/repo/pull/7",
            baseRepository: "acme/repo",
            baseBranch: "development",
            headBranch: "feature/x",
            state: "open",
          },
          checks: "passing",
          review: "approved",
        }),
    });

    const view = await fixture.service.project([input()]);

    expect(view.threads[0]!.deliverySatisfaction).toBe("pending");
  });

  it("excludes archived threads from the projection", async () => {
    const fixture = serviceFixture();

    const view = await fixture.service.project([
      input({ thread: thread({ lifecycle: "archived" }) }),
      input({ thread: thread({ id: ids.other }) }),
    ]);

    expect(view.threads.map((metadata) => metadata.threadId)).toEqual([ids.other]);
  });
});

describe("CheckoutThreadMetadataService staleness", () => {
  it("labels GitHub metadata stale when it cannot refresh and carries the last-known PR", async () => {
    const fresh = serviceFixture({
      github: () =>
        githubObserved({
          pullRequest: {
            number: 7,
            url: "https://github.com/acme/repo/pull/7",
            baseRepository: "acme/repo",
            baseBranch: "development",
            headBranch: "feature/x",
            state: "open",
          },
          checks: "passing",
          review: "approved",
        }),
    });
    const first = await fresh.service.project([input()]);
    expect(first.threads[0]!.deliverySatisfaction).toBe("pending");

    const offline = serviceFixture({ github: () => ({ status: "unavailable" }) });
    const second = await offline.service.project([input()], first);
    const metadata = second.threads[0]!;

    expect(metadata.githubFreshness).toBe("stale");
    expect(metadata.linkedPullRequest).toEqual({
      kind: "linked",
      freshness: "stale",
      number: 7,
      url: "https://github.com/acme/repo/pull/7",
      baseRepository: "acme/repo",
      baseBranch: "development",
      headBranch: "feature/x",
      state: "open",
      matchesDeliveryBranch: true,
    });
    expect(metadata.checks.freshness).toBe("stale");
    expect(metadata.reviewState.freshness).toBe("stale");
    // Stale GitHub metadata can never satisfy a PR delivery target.
    expect(metadata.deliverySatisfaction).toBe("pending");
  });

  it("does not infer waiting from unavailable GitHub evidence", async () => {
    const fixture = serviceFixture({ github: () => ({ status: "unavailable" }) });

    const view = await fixture.service.project([input()]);
    const metadata = view.threads[0]!;

    expect(metadata.githubFreshness).toBe("stale");
    expect(metadata.linkedPullRequest).toEqual({ kind: "none", freshness: "stale" });
    expect(metadata.deliverySatisfaction).toBe("pending");
  });

  it("respects only a legacy explicit mark until it is reopened", async () => {
    const fixture = serviceFixture({ github: () => ({ status: "unavailable" }) });

    const marked = await fixture.service.project([
      input({ thread: thread({ markedDoneAt: now }) }),
    ]);
    const unmarked = await fixture.service.project([input()]);

    expect(marked.threads[0]?.deliverySatisfaction).toBe("done");
    expect(unmarked.threads[0]?.deliverySatisfaction).toBe("pending");
  });

  it("throws in the GitHub source are treated as an unrefreshable observation", async () => {
    const fixture = serviceFixture({
      github: () => {
        throw new Error("gh exploded");
      },
    });

    const view = await fixture.service.project([input()]);
    expect(view.threads[0]!.githubFreshness).toBe("stale");
  });

  it("reports unavailable Git without changing thread status", async () => {
    const fixture = serviceFixture({
      git: () => ({ status: "unavailable" }),
    });

    const view = await fixture.service.project([
      input({ thread: thread({ outcomeKind: "local-implementation" }) }),
    ]);
    const metadata = view.threads[0]!;

    expect(metadata.worktree).toEqual({ kind: "unavailable", checkoutId: ids.checkout });
    expect(metadata.changedFiles).toEqual({ kind: "unavailable" });
    expect(metadata.changedFiles).not.toHaveProperty("changedPathCount");
    expect(metadata.changedFiles).not.toHaveProperty("insertions");
    expect(metadata.changedFiles).not.toHaveProperty("deletions");
    expect(metadata.deliverySatisfaction).toBe("pending");
  });

  it("carries last-known insertion and deletion totals as stale when Git cannot refresh", async () => {
    const fresh = serviceFixture({
      git: () =>
        gitObserved({
          changedPathCount: 2,
          stagedCount: 1,
          committedAhead: 1,
          workingTreeClean: false,
          insertions: 12,
          deletions: 3,
        }),
    });
    const first = await fresh.service.project([
      input({ thread: thread({ outcomeKind: "local-implementation" }) }),
    ]);
    expect(first.threads[0]!.changedFiles).toEqual({
      kind: "observed",
      freshness: "fresh",
      changedPathCount: 2,
      stagedCount: 1,
      committedAhead: 1,
      workingTreeClean: false,
      insertions: 12,
      deletions: 3,
    });

    const offline = serviceFixture({ git: () => ({ status: "unavailable" }) });
    const second = await offline.service.project(
      [input({ thread: thread({ outcomeKind: "local-implementation" }) })],
      first,
    );
    expect(second.threads[0]!.changedFiles).toEqual({
      kind: "observed",
      freshness: "stale",
      changedPathCount: 2,
      stagedCount: 1,
      committedAhead: 1,
      workingTreeClean: false,
      insertions: 12,
      deletions: 3,
    });
  });

  it("keeps both clean and dirty checkouts open", async () => {
    const done = serviceFixture({
      git: () => gitObserved({ committedAhead: 1, workingTreeClean: true }),
    });
    const doneView = await done.service.project([
      input({ thread: thread({ outcomeKind: "local-implementation" }) }),
    ]);
    expect(doneView.threads[0]!.deliverySatisfaction).toBe("pending");

    const dirty = serviceFixture({
      git: () => gitObserved({ committedAhead: 1, workingTreeClean: false, changedPathCount: 1 }),
    });
    const dirtyView = await dirty.service.project([
      input({ thread: thread({ outcomeKind: "local-implementation" }) }),
    ]);
    expect(dirtyView.threads[0]!.deliverySatisfaction).toBe("pending");
  });
});

describe("CheckoutThreadMetadataService recovery and rebuild", () => {
  it("keeps a thread visible with a recovery reason when its Project projection is missing", async () => {
    const fixture = serviceFixture();

    const view = await fixture.service.project([input({ projectProjectionPresent: false })]);
    const metadata = view.threads[0]!;

    expect(metadata.threadId).toBe(ids.thread);
    expect(metadata.recovery).toEqual({
      kind: "recovering",
      reasons: ["project-projection-missing"],
    });
  });

  it("recovers with an operation-journal reason and stale activity when the journal must rebuild", async () => {
    const seed = serviceFixture({
      history: () => ({
        status: "ok",
        frames: [
          frame(
            { kind: "child-activity", childId: "c1", state: "running", summary: "Working" },
            later,
            1,
          ),
        ],
      }),
    });
    const first = await seed.service.project([input()]);
    expect(first.threads[0]!.childAgents.active).toBe(1);

    const interrupted = serviceFixture({ history: () => ({ status: "rebuild-required" }) });
    const second = await interrupted.service.project([input()], first);
    const metadata = second.threads[0]!;

    expect(metadata.recovery).toEqual({
      kind: "recovering",
      reasons: ["operation-journal-rebuild-required"],
    });
    // The last-known child-agent summary and activity are preserved, not lost.
    expect(metadata.childAgents.active).toBe(1);
    expect(metadata.lastMeaningfulActivityAt).toBe(later);
  });

  it("dates a thread by its last turn, not by what a window read after it", async () => {
    const fixture = serviceFixture({
      history: () => ({
        status: "ok",
        frames: [
          frame(
            { kind: "child-activity", childId: "c1", state: "completed", summary: "Done" },
            now,
            1,
          ),
          // What every tool beside the thread reports through, journaled when
          // a window reopened the thread and read its checkout.
          frame({ kind: "operation-state", state: "completed" }, later, 2),
        ],
      }),
    });
    const view = await fixture.service.project([input()]);
    expect(view.threads[0]!.lastMeaningfulActivityAt).toBe(now);

    const onlyRead = serviceFixture({
      history: () => ({
        status: "ok",
        frames: [frame({ kind: "operation-state", state: "completed" }, later, 1)],
      }),
    });
    const unread = await onlyRead.service.project([input()]);
    expect(unread.threads[0]!.lastMeaningfulActivityAt).toBeNull();
  });

  it("rebuilds cleanly from the journal when a prior projection entry is missing or invalid", async () => {
    const fixture = serviceFixture();

    const first = await fixture.service.project([input()]);
    expect(first.threads[0]!.rebuiltFromJournal).toBe(true);

    const second = await fixture.service.project([input()], first);
    expect(second.threads[0]!.rebuiltFromJournal).toBe(false);

    // A corrupt previous entry is ignored and the thread is rebuilt from scratch.
    const corrupt = {
      version: 1 as const,
      threads: [{ threadId: ids.thread, not: "valid" } as never],
    };
    const third = await fixture.service.project([input()], corrupt);
    expect(third.threads[0]!.rebuiltFromJournal).toBe(true);
  });

  it("surfaces both a missing Project projection and a journal rebuild together", async () => {
    const fixture = serviceFixture({ history: () => ({ status: "rebuild-required" }) });

    const view = await fixture.service.project([input({ projectProjectionPresent: false })]);
    expect(view.threads[0]!.recovery).toEqual({
      kind: "recovering",
      reasons: ["project-projection-missing", "operation-journal-rebuild-required"],
    });
  });
});

describe("CheckoutThreadMetadataService cached GitHub evidence", () => {
  it("reconstructs PR evidence from the operation journal without a GitHub source", async () => {
    const github = { observe: vi.fn() };
    const service = new CheckoutThreadMetadataService({
      git: { observe: () => gitObserved() },
      history: {
        read: () => ({
          status: "ok",
          frames: [
            frame(
              {
                kind: "operation-result",
                result: {
                  kind: "pull-request-review",
                  operationId: ids.operation as never,
                  state: "observed",
                  freshness: "fresh",
                  ambiguous: false,
                  staleSections: [],
                  number: 18,
                  url: "https://github.com/acme/repo/pull/18",
                  title: "Parser",
                  pullRequestState: "open",
                  baseRepository: "acme/repo",
                  baseBranch: "development",
                  headRepository: "acme/repo",
                  headBranch: "feature/x",
                  author: "octant",
                  matchesDeliveryBranch: true,
                  description: {
                    contentId: "00000000-0000-4000-8000-0000000020a1" as never,
                    digest: "a".repeat(64),
                    byteLength: 1,
                  },
                  diff: {
                    contentId: "00000000-0000-4000-8000-0000000020a2" as never,
                    digest: "b".repeat(64),
                    byteLength: 1,
                  },
                  commits: [],
                  files: [],
                  checks: [{ name: "ci", state: "success" }],
                  reviews: [{ author: "reviewer", state: "approved", body: "lgtm" }],
                  comments: [],
                },
              } as never,
              now,
            ),
          ],
        }),
      },
    });

    const view = await service.project([input()]);
    expect(github.observe).not.toHaveBeenCalled();
    expect(view.threads[0]!.linkedPullRequest).toMatchObject({
      kind: "linked",
      freshness: "fresh",
      number: 18,
    });
    expect(view.threads[0]!.checks).toEqual({ freshness: "fresh", state: "passing" });
    expect(view.threads[0]!.reviewState).toEqual({ freshness: "fresh", state: "approved" });
  });
});

describe("CheckoutThreadMetadataService cached Git observation", () => {
  it("rebuilds stale path and line totals from the same journaled git observation", async () => {
    const service = new CheckoutThreadMetadataService({
      history: {
        read: () => ({
          status: "ok",
          frames: [frame({ kind: "operation-result", result: journaledGitObserved() }, now)],
        }),
      },
    });

    const view = await service.project([input()]);
    expect(view.threads[0]!.deliverySatisfaction).toBe("pending");
    expect(view.threads[0]!.changedFiles).toEqual({
      kind: "observed",
      freshness: "stale",
      changedPathCount: 2,
      stagedCount: 1,
      committedAhead: 0,
      workingTreeClean: false,
      insertions: 12,
      deletions: 3,
    });
  });

  it("does not reconstruct partial changed-file numbers from a journaled observation that lacks line totals", async () => {
    const fixture = serviceFixture({
      git: () => ({ status: "unavailable" }),
      history: () => ({
        status: "ok",
        frames: [
          frame(
            {
              kind: "operation-result",
              result: journaledGitObserved({ omitLineTotals: true }),
            },
            now,
          ),
        ],
      }),
    });

    const view = await fixture.service.project([input()]);
    expect(view.threads[0]!.changedFiles).toEqual({ kind: "unavailable" });
    expect(view.threads[0]!.changedFiles).not.toHaveProperty("changedPathCount");
    expect(view.threads[0]!.changedFiles).not.toHaveProperty("insertions");
    expect(view.threads[0]!.changedFiles).not.toHaveProperty("deletions");
  });

  it("preserves committedChanges in coordinatorEvidence through summarizeThreadHistory when a worker commits and leaves a clean working tree", () => {
    const intermediateObservation = {
      ...(journaledGitObserved() as Record<string, unknown>),
      head: { kind: "branch", name: "feature/x", oid: "c".repeat(40) },
    } as never;
    const cleanFinalObservation = {
      ...(journaledGitObserved() as Record<string, unknown>),
      head: { kind: "branch", name: "feature/x", oid: "b".repeat(40) },
      status: [],
      changedPaths: [],
      insertions: 0,
      deletions: 0,
    } as never;
    const service = new CheckoutThreadMetadataService({
      history: { read: () => ({ status: "ok", frames: [] }) },
    });
    const thread = input().thread;

    // Case 1: completed commit mutations + clean final observation (no PR), across full and summarized history.
    const commitFrames = [
      frame(
        {
          kind: "operation-result",
          result: {
            kind: "git-mutation-state",
            operationId: ids.operation,
            gitOperationId: ids.operation,
            mutation: "commit",
            state: "completed",
          } as never,
        },
        now,
        1,
      ),
      frame(
        {
          kind: "operation-result",
          result: {
            kind: "git-mutation-state",
            operationId: ids.operation,
            gitOperationId: ids.operation,
            mutation: "commit",
            state: "completed",
          } as never,
        },
        now,
        2,
      ),
      frame({ kind: "operation-result", result: cleanFinalObservation }, now, 3),
    ];
    for (const frames of [commitFrames, summarizeThreadHistory(commitFrames)]) {
      expect(service.coordinatorEvidence(thread, () => ({ status: "ok", frames }))).toEqual({
        committedChanges: true,
      });
    }

    // Case 2: HEAD OID moved across git-observed frames (e.g. shell commit) + clean final working tree,
    // preserved through summarizeThreadHistory and incremental re-summarization.
    const movedHeadFrames = [
      frame({ kind: "operation-result", result: journaledGitObserved() }, now, 1),
      frame({ kind: "operation-result", result: intermediateObservation }, now, 2),
      frame({ kind: "operation-result", result: cleanFinalObservation }, now, 3),
    ];
    const summarizedMoved = summarizeThreadHistory(movedHeadFrames);
    for (let split = 0; split <= movedHeadFrames.length; split += 1) {
      expect(
        summarizeThreadHistory([
          ...summarizeThreadHistory(movedHeadFrames.slice(0, split)),
          ...movedHeadFrames.slice(split),
        ]),
      ).toEqual(summarizedMoved);
    }
    for (const frames of [movedHeadFrames, summarizedMoved]) {
      expect(service.coordinatorEvidence(thread, () => ({ status: "ok", frames }))).toEqual({
        committedChanges: true,
      });
    }
  });
});

describe("CheckoutThreadMetadataService investigation-result gating", () => {
  it("does not treat a completed terminal/test/git operation as an investigation result", async () => {
    const fixture = serviceFixture({
      history: () => ({
        status: "ok",
        // A completed generic operation-state (e.g. a terminal command, test
        // run, or Git operation finishing) that is not correlated with any
        // provider turn.
        frames: [frame({ kind: "operation-state", state: "completed" }, now, 1)],
      }),
    });

    const view = await fixture.service.project([
      input({ thread: thread({ outcomeKind: "investigation-result" }) }),
    ]);

    // No provider-turn result was delivered, so the investigation is not done.
    expect(view.threads[0]!.deliverySatisfaction).toBe("pending");
  });

  it("keeps an investigation open after a completed provider turn", async () => {
    const fixture = serviceFixture({
      history: () => ({
        status: "ok",
        frames: [
          frame(
            {
              kind: "operation-result",
              result: {
                kind: "provider-turn-state",
                operationId: decodeCodeOperationId(ids.operation),
                state: "completed",
              },
            },
            now,
            1,
          ),
        ],
      }),
    });

    const view = await fixture.service.project([
      input({ thread: thread({ outcomeKind: "investigation-result" }) }),
    ]);

    expect(view.threads[0]!.deliverySatisfaction).toBe("pending");
  });

  it("keeps a thread open even when a completed operation matches a provider turn", async () => {
    const fixture = serviceFixture({
      history: () => ({
        status: "ok",
        frames: [
          // The provider turn for this operation is running, then the
          // operation-state completes for the same operationId — a completion
          // correlated with the investigation's provider turn.
          frame(
            {
              kind: "operation-result",
              result: {
                kind: "provider-turn-state",
                operationId: decodeCodeOperationId(ids.operation),
                state: "running",
              },
            },
            now,
            1,
          ),
          frame({ kind: "operation-state", state: "completed" }, later, 2),
        ],
      }),
    });

    const view = await fixture.service.project([
      input({ thread: thread({ outcomeKind: "investigation-result" }) }),
    ]);

    expect(view.threads[0]!.deliverySatisfaction).toBe("pending");
  });

  it("ignores a completed operation-state uncorrelated with the running provider turn", async () => {
    const otherOperation = "00000000-0000-4000-8000-000000002099";
    const fixture = serviceFixture({
      history: () => ({
        status: "ok",
        frames: [
          // The provider turn (a different operation) never completes, and the
          // completed operation-state belongs to an unrelated operation.
          frame(
            {
              kind: "operation-result",
              result: {
                kind: "provider-turn-state",
                operationId: decodeCodeOperationId(otherOperation),
                state: "running",
              },
            },
            now,
            1,
            otherOperation,
          ),
          frame({ kind: "operation-state", state: "completed" }, later, 2),
        ],
      }),
    });

    const view = await fixture.service.project([
      input({ thread: thread({ outcomeKind: "investigation-result" }) }),
    ]);

    expect(view.threads[0]!.deliverySatisfaction).toBe("pending");
  });
});

describe("Checkout thread history summary", () => {
  it("answers the board, pull-request join and child readers as the whole history does", async () => {
    const otherOperation = "00000000-0000-4000-8000-000000002099";
    const at = (minute: number) => `2026-07-20T22:${String(minute).padStart(2, "0")}:00.000Z`;
    const pullRequest = (number: number, state: "existing" | "merged") =>
      ({
        kind: "operation-result",
        result: {
          kind: "pull-request-state",
          operationId: ids.operation,
          state,
          number,
          url: `https://github.com/acme/repo/pull/${number}`,
          headRepository: "acme/repo",
          headBranch: "feature/x",
          baseRepository: "acme/repo",
          baseBranch: "development",
        },
      }) as never;
    const events: Array<[CodeOperationEventFrame["event"], string, string?]> = [
      [{ kind: "operation-state", state: "running" }, at(1)],
      [{ kind: "child-activity", childId: "c1", state: "running", summary: "One" }, at(2)],
      [{ kind: "child-activity", childId: "c2", state: "running", summary: "Two" }, at(9)],
      [pullRequest(3, "existing"), at(3)],
      [{ kind: "operation-result", result: journaledGitObserved() }, at(4)],
      [
        {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId: decodeCodeOperationId(otherOperation),
            state: "running",
          },
        },
        at(5),
        otherOperation,
      ],
      [{ kind: "operation-state", state: "completed" }, at(6)],
      [pullRequest(4, "existing"), at(7)],
      [{ kind: "child-activity", childId: "c1", state: "completed", summary: "One done" }, at(8)],
      [pullRequest(3, "merged"), at(10)],
      [
        { kind: "operation-result", result: journaledGitObserved({ omitLineTotals: true }) },
        at(11),
      ],
      [{ kind: "child-activity", childId: "c2", state: "failed", summary: "Two failed" }, at(9)],
      [
        {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId: decodeCodeOperationId(ids.operation),
            state: "running",
          },
        },
        at(12),
      ],
    ];
    const repositoryTest = (testRunId: string, state: "running" | "interrupted") =>
      ({
        kind: "operation-result",
        result: {
          kind: "repository-test-state",
          operationId: ids.operation,
          testRunId,
          concerns: [],
          state,
        },
      }) as never;
    // The thread's last turn frame, which nothing else keeps: the board dates
    // the thread by it, whatever the tools beside it journal afterwards.
    events.push([
      {
        kind: "tool-activity",
        toolCallId: "call-9",
        toolName: "Read",
        state: "completed",
      } as never,
      at(13),
    ]);
    events.splice(5, 0, [repositoryTest("91000000-0000-4000-8000-000000000001", "running"), at(5)]);
    events.splice(9, 0, [
      repositoryTest("91000000-0000-4000-8000-000000000002", "interrupted"),
      at(7),
    ]);
    for (let index = 0; index < 20; index += 1) {
      events.push([{ kind: "operation-state", state: "running" }, at(12)]);
    }
    const frames = events.map(([event, occurredAt, operationId], index) =>
      frame(event, occurredAt, index + 1, operationId),
    );

    const summary = summarizeThreadHistory(frames);
    expect(summary.length).toBeLessThan(frames.length / 2);
    for (let split = 0; split <= frames.length; split += 1) {
      const extended = summarizeThreadHistory([
        ...summarizeThreadHistory(frames.slice(0, split)),
        ...frames.slice(split),
      ]);
      expect(extended).toEqual(summary);
    }
    // The Tests surface reads the newest repository test result.
    const latestTest = (history: ReadonlyArray<CodeOperationEventFrame>) =>
      history.findLast(
        (entry) =>
          entry.event.kind === "operation-result" &&
          entry.event.result.kind === "repository-test-state",
      );
    expect(latestTest(summary)).toEqual(latestTest(frames));
    expect(latestTest(summary)).toBeDefined();
    expect(pullRequestIdentitiesFromHistory({ status: "ok", frames: summary })).toEqual(
      pullRequestIdentitiesFromHistory({ status: "ok", frames }),
    );
    const project = async (history: CheckoutThreadOperationHistory) =>
      (
        await serviceFixture({
          github: () => ({ status: "unavailable" }),
          history: () => history,
        }).service.project([input({ thread: thread({ outcomeKind: "investigation-result" }) })])
      ).threads;
    const whole = await project({ status: "ok", frames });
    expect(whole[0]!.lastMeaningfulActivityAt).toBe(at(13));
    expect(await project({ status: "ok", frames: summary })).toEqual(whole);
  });
});

describe("CheckoutThreadMetadataService child-result acknowledgement gating", () => {
  it("retains PR evidence while a completed child result is unacknowledged", async () => {
    const fixture = serviceFixture({
      github: () =>
        githubObserved({ pullRequest: matchingPullRequest, checks: "passing", review: "approved" }),
      history: () => ({
        status: "ok",
        frames: [
          frame(
            { kind: "child-activity", childId: "c1", state: "completed", summary: "Child done" },
            now,
            1,
          ),
        ],
      }),
    });

    const view = await fixture.service.project([input()]);
    const metadata = view.threads[0]!;

    // The completed child is not auto-acknowledged, so it still blocks the
    // otherwise-satisfied PR target instead of clearing on the terminal frame.
    expect(metadata.childAgents).toMatchObject({
      active: 0,
      completed: 1,
      failed: 0,
      unacknowledgedResults: 1,
    });
    expect(metadata.deliverySatisfaction).toBe("pending");
  });

  it("retains checkout evidence while a failed child result is unacknowledged", async () => {
    const fixture = serviceFixture({
      git: () => gitObserved({ committedAhead: 1, workingTreeClean: true }),
      history: () => ({
        status: "ok",
        frames: [
          frame(
            { kind: "child-activity", childId: "c1", state: "failed", summary: "Child failed" },
            now,
            1,
          ),
        ],
      }),
    });

    const view = await fixture.service.project([
      input({ thread: thread({ outcomeKind: "local-implementation" }) }),
    ]);
    const metadata = view.threads[0]!;

    expect(metadata.childAgents).toMatchObject({
      active: 0,
      completed: 0,
      failed: 1,
      unacknowledgedResults: 1,
    });
    expect(metadata.deliverySatisfaction).toBe("pending");
  });
});

describe("CheckoutThreadMetadataService cached GitHub evidence", () => {
  it("reconstructs already-cached PR evidence from the journal and never calls GitHub", async () => {
    const github = { observe: vi.fn() };
    const history = {
      read: vi.fn((): CheckoutThreadOperationHistory => ({
        status: "ok",
        frames: [
          frame(
            {
              kind: "operation-result",
              result: {
                kind: "pull-request-state",
                operationId: decodeCodeOperationId(ids.operation),
                state: "created",
                number: 7,
                url: "https://github.com/acme/repo/pull/7",
                headRepository: "acme/repo",
                headBranch: "feature/x",
                baseRepository: "acme/repo",
                baseBranch: "development",
              },
            },
            now,
          ),
        ],
      })),
    };
    const service = new CheckoutThreadMetadataService({
      git: { observe: () => gitObserved() },
      history,
    });

    const view = await service.project([input()]);
    const metadata = view.threads[0]!;

    expect(github.observe).not.toHaveBeenCalled();
    expect(metadata.linkedPullRequest).toEqual({
      kind: "linked",
      freshness: "stale",
      number: 7,
      url: "https://github.com/acme/repo/pull/7",
      baseRepository: "acme/repo",
      baseBranch: "development",
      headBranch: "feature/x",
      state: "open",
      matchesDeliveryBranch: true,
    });
    expect(metadata.githubFreshness).toBe("stale");
    expect(metadata.checks).toEqual({ freshness: "stale", state: "unknown" });
    expect(metadata.reviewState).toEqual({ freshness: "stale", state: "unknown" });
  });
});
