import type {
  ThreadWithCheckout,
  ThreadId,
  ThreadLinkedPullRequest,
  CheckoutThreadOperationalMetadataView,
} from "@octant/contracts";
import { decodeCodeDeliveryTarget } from "@octant/contracts/checkout-threads";
import { describe, expect, it, vi } from "vitest";
import type { MergedThreadPutAwayOutcome } from "./checkoutThreadService";
import {
  MergedThreadPutAway,
  threadDeliversPullRequest,
  type MergedPullRequest,
} from "./mergedThreadPutAway";

const merged: ThreadLinkedPullRequest = {
  kind: "linked",
  freshness: "fresh",
  number: 42,
  url: "https://github.com/acme/app/pull/42" as Extract<
    ThreadLinkedPullRequest,
    { kind: "linked" }
  >["url"],
  baseRepository: "acme/app",
  baseBranch: "main",
  headBranch: "feature/thing",
  state: "merged",
  matchesDeliveryBranch: true,
};

function checkoutThread(id: string, extra: Partial<ThreadWithCheckout> = {}): ThreadWithCheckout {
  return {
    id: id as ThreadId,
    projectId: "project-1",
    lifecycle: "active",
    ...extra,
  } as ThreadWithCheckout;
}

function fixture(options: {
  readonly threads: ReadonlyArray<ThreadWithCheckout>;
  readonly evidence: Readonly<
    Record<
      string,
      {
        readonly linkedPullRequest: ThreadLinkedPullRequest;
        readonly childAgentsActive?: number;
      }
    >
  >;
  readonly cachedMerges?: Readonly<Record<string, ReadonlyArray<MergedPullRequest>>>;
  readonly cachedClosed?: Readonly<Record<string, ReadonlyArray<MergedPullRequest>>>;
  readonly openDelivering?: ReadonlyArray<string>;
  readonly decisionPending?: ReadonlyArray<string>;
  readonly enabled?: boolean;
  readonly merge?: boolean;
  readonly closed?: boolean;
}) {
  const putAway = vi.fn(
    (
      _threadId: ThreadId,
      _merges: ReadonlyArray<MergedPullRequest>,
      _same: (left: MergedPullRequest, right: MergedPullRequest) => boolean,
    ): MergedThreadPutAwayOutcome => ({ status: "put-away" }),
  );
  const project = vi.fn(async (entries: ReadonlyArray<{ readonly thread: ThreadWithCheckout }>) => {
    const threadId = entries[0]?.thread.id;
    const evidence = threadId === undefined ? undefined : options.evidence[String(threadId)];
    return {
      version: 1,
      threads:
        evidence === undefined
          ? []
          : [
              {
                threadId,
                linkedPullRequest: evidence.linkedPullRequest,
                childAgents: { active: evidence.childAgentsActive ?? 0, unacknowledgedResults: 0 },
              },
            ],
    } as unknown as CheckoutThreadOperationalMetadataView;
  });
  const pass = new MergedThreadPutAway({
    threads: () => options.threads,
    readThread: (id) => options.threads.find((thread) => String(thread.id) === id),
    projectExists: () => true,
    metadata: { project },
    cachedMerges: (thread) => options.cachedMerges?.[String(thread.id)] ?? [],
    cachedClosed: (thread) => options.cachedClosed?.[String(thread.id)] ?? [],
    deliversOpenPullRequest: (thread) =>
      options.openDelivering?.includes(String(thread.id)) === true,
    decisionPending: (thread) => options.decisionPending?.includes(String(thread.id)) === true,
    samePullRequest: (_projectId, left, right) =>
      left.number === right.number && left.baseRepository === right.baseRepository,
    putAway,
    rules: () => ({
      merge: (options.enabled ?? true) && (options.merge ?? true),
      closed: (options.enabled ?? true) && (options.closed ?? false),
    }),
  });
  return { pass, putAway, project };
}

describe("merged thread put-away", () => {
  it("counts a merge as the thread's delivery only in its own repository, on its branch or recorded by Octant", () => {
    const thread = checkoutThread("delivering", {
      deliveryTarget: decodeCodeDeliveryTarget({
        outcomeKind: "opened-pr",
        branchIntent: "feature/thing",
        remoteName: "origin",
        proposedBaseRepository: "acme/app",
        proposedBaseBranch: "main",
        confirmedAt: "2026-11-19T12:00:00.000Z",
      }),
    });
    const delivers = (
      pullRequest: Partial<Parameters<typeof threadDeliversPullRequest>[0]["pullRequest"]>,
    ) =>
      threadDeliversPullRequest({
        thread,
        own: [{ number: 12, repository: { owner: "acme", name: "app" } }],
        pullRequest: {
          repositoryOwner: "acme",
          repositoryName: "app",
          number: 99,
          headBranch: "feature/other",
          ...pullRequest,
        },
        // `acme/app` was renamed `acme/app-next`.
        sameRepository: (_projectId, left, right) =>
          left.owner === right.owner &&
          left.name.replace("-next", "") === right.name.replace("-next", ""),
      });

    expect(delivers({ headBranch: "feature/thing" })).toBe(true);
    expect(delivers({ number: 12 })).toBe(true);
    expect(delivers({ number: 12, repositoryName: "app-next" })).toBe(true);
    // Linked by a tool call that only touched it: no operation of Octant's own.
    expect(delivers({ number: 30 })).toBe(false);
    // Another of the Project's repositories, by the same number or branch.
    expect(delivers({ number: 12, repositoryName: "docs" })).toBe(false);
    expect(delivers({ headBranch: "feature/thing", repositoryName: "docs" })).toBe(false);
  });

  it("finds a server thread's delivery repository in the pull request Octant opened for it", () => {
    // A composer reads no remote of a server, so the target is a placeholder.
    const thread = checkoutThread("on-a-server", {
      deliveryTarget: decodeCodeDeliveryTarget({
        outcomeKind: "opened-pr",
        branchIntent: "feature/thing",
        remoteName: "origin",
        proposedBaseRepository: "local/App",
        proposedBaseBranch: "main",
        confirmedAt: "2026-11-19T12:00:00.000Z",
      }),
    });
    const delivers = (
      own: Parameters<typeof threadDeliversPullRequest>[0]["own"],
      pullRequest: { readonly number: number; readonly headBranch: string },
      repositoryName = "app",
    ) =>
      threadDeliversPullRequest({
        thread,
        own,
        pullRequest: { repositoryOwner: "acme", repositoryName, ...pullRequest },
        sameRepository: (_projectId, left, right) =>
          left.owner === right.owner && left.name === right.name,
      });
    const opened = [{ number: 12, repository: { owner: "acme", name: "app" } }];

    expect(delivers(opened, { number: 12, headBranch: "feature/thing" })).toBe(true);
    expect(delivers(opened, { number: 40, headBranch: "feature/thing" })).toBe(true);
    expect(delivers(opened, { number: 12, headBranch: "feature/thing" }, "docs")).toBe(false);
    expect(delivers([], { number: 12, headBranch: "feature/thing" })).toBe(false);
  });

  it("puts away a thread whose pull request merged, and leaves an open one, an unmerged one and a coordinator", async () => {
    const { pass, putAway } = fixture({
      threads: [
        checkoutThread("merged"),
        checkoutThread("open"),
        checkoutThread("investigated"),
        checkoutThread("coordinator", { coordinator: true }),
        checkoutThread("archived", { lifecycle: "archived" }),
      ],
      evidence: {
        merged: { linkedPullRequest: merged },
        open: {
          linkedPullRequest: { ...merged, state: "open" },
        },
        investigated: {
          linkedPullRequest: { kind: "none", freshness: "fresh" },
        },
        coordinator: { linkedPullRequest: merged },
        archived: { linkedPullRequest: merged },
      },
    });

    expect(await pass.pass()).toEqual(["merged"]);
    expect(putAway).toHaveBeenCalledTimes(1);
    expect(putAway).toHaveBeenCalledWith(
      "merged",
      [{ baseRepository: "acme/app", number: 42 }],
      expect.any(Function),
    );
  });

  it("puts a thread away for a merge only the Pull requests refresh saw, with the thread's history still open", async () => {
    const { pass, putAway } = fixture({
      threads: [checkoutThread("refreshed")],
      evidence: { refreshed: { linkedPullRequest: { ...merged, state: "open" } } },
      cachedMerges: { refreshed: [{ baseRepository: "acme/app", number: 42 }] },
    });

    expect(await pass.pass()).toEqual(["refreshed"]);
    expect(putAway).toHaveBeenCalledWith(
      "refreshed",
      [{ baseRepository: "acme/app", number: 42 }],
      expect.any(Function),
    );
  });

  it("keeps a merged thread in view while a decision waits on the person or its child work is unfinished", async () => {
    const { pass, putAway } = fixture({
      threads: [checkoutThread("deciding"), checkoutThread("delegating")],
      evidence: {
        deciding: { linkedPullRequest: merged },
        delegating: { linkedPullRequest: merged, childAgentsActive: 1 },
      },
      decisionPending: ["deciding"],
    });

    expect(await pass.pass()).toEqual([]);
    expect(putAway).not.toHaveBeenCalled();
  });

  it("does not put a thread away again for the pull request it was already put away for", async () => {
    const { pass, putAway } = fixture({
      threads: [
        checkoutThread("taken-back", {
          putAwayForPullRequests: [{ baseRepository: "acme/app", number: 42 }],
        }),
      ],
      evidence: { "taken-back": { linkedPullRequest: merged } },
    });

    expect(await pass.pass()).toEqual([]);
    expect(putAway).not.toHaveBeenCalled();
  });

  it("puts a taken-back thread away when a lower-numbered pull request merges later", async () => {
    const { pass, putAway } = fixture({
      threads: [
        checkoutThread("taken-back", {
          putAwayForPullRequests: [{ baseRepository: "acme/app", number: 42 }],
        }),
      ],
      evidence: { "taken-back": { linkedPullRequest: merged } },
      cachedMerges: { "taken-back": [{ baseRepository: "acme/app", number: 41 }] },
    });

    expect(await pass.pass()).toEqual(["taken-back"]);
    expect(putAway).toHaveBeenCalledWith(
      "taken-back",
      [
        { baseRepository: "acme/app", number: 41 },
        { baseRepository: "acme/app", number: 42 },
      ],
      expect.any(Function),
    );
  });

  it("does not put a taken-back thread away again when a sign-out empties the refresh cache and an older merge remains", async () => {
    const { pass, putAway } = fixture({
      threads: [
        checkoutThread("taken-back", {
          putAwayForPullRequests: [
            { baseRepository: "acme/app", number: 41 },
            { baseRepository: "acme/app", number: 42 },
          ],
        }),
      ],
      evidence: { "taken-back": { linkedPullRequest: { ...merged, number: 41 } } },
    });

    expect(await pass.pass()).toEqual([]);
    expect(putAway).not.toHaveBeenCalled();
  });

  it("names a merge both sources show once, and keeps one fixed set past the record's bound", async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      baseRepository: "acme/app",
      number: 100 + index,
    }));
    const { pass, putAway } = fixture({
      threads: [checkoutThread("busy-repo")],
      evidence: { "busy-repo": { linkedPullRequest: { ...merged, number: 100 } } },
      cachedMerges: { "busy-repo": many },
    });

    await pass.pass();
    const named = putAway.mock.calls[0]?.[1] ?? [];
    expect(named).toHaveLength(32);
    expect(named.filter((merge) => merge.number === 100)).toHaveLength(1);
    expect(named.map((merge) => merge.number)).toEqual(many.slice(0, 32).map((m) => m.number));
  });

  it("does not put away a thread whose record already holds the fixed set past the bound", async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      baseRepository: "acme/app",
      number: 100 + index,
    }));
    const { pass, putAway } = fixture({
      threads: [checkoutThread("busy-repo", { putAwayForPullRequests: many.slice(0, 32) })],
      evidence: { "busy-repo": { linkedPullRequest: { ...merged, number: 100 } } },
      cachedMerges: { "busy-repo": many },
    });

    expect(await pass.pass()).toEqual([]);
    expect(putAway).not.toHaveBeenCalled();
  });

  it("leaves a merged thread in the list while the merge rule is off, though Mark done settles it elsewhere", async () => {
    const { pass, putAway } = fixture({
      threads: [checkoutThread("merged")],
      evidence: { merged: { linkedPullRequest: merged } },
      merge: false,
    });

    expect(await pass.pass()).toEqual([]);
    expect(putAway).not.toHaveBeenCalled();
  });

  it("settles a thread whose only pull request closed without merging when the closed rule is on, and leaves it when off", async () => {
    const closedPullRequest = {
      baseRepository: "acme/app",
      number: 43,
      outcome: "closed" as const,
    };
    const on = fixture({
      threads: [checkoutThread("abandoned")],
      evidence: { abandoned: { linkedPullRequest: { ...merged, number: 43, state: "closed" } } },
      cachedClosed: { abandoned: [closedPullRequest] },
      merge: false,
      closed: true,
    });
    expect(await on.pass.pass()).toEqual(["abandoned"]);
    expect(on.putAway).toHaveBeenCalledWith("abandoned", [closedPullRequest], expect.any(Function));

    const off = fixture({
      threads: [checkoutThread("abandoned")],
      evidence: { abandoned: { linkedPullRequest: { ...merged, number: 43, state: "closed" } } },
      cachedClosed: { abandoned: [closedPullRequest] },
    });
    expect(await off.pass.pass()).toEqual([]);
    expect(off.putAway).not.toHaveBeenCalled();
  });

  it("does not settle again for a closed pull request the person already un-settled, nor while another delivering pull request is open", async () => {
    const closedPullRequest = {
      baseRepository: "acme/app",
      number: 43,
      outcome: "closed" as const,
    };
    const { pass, putAway } = fixture({
      threads: [
        checkoutThread("taken-back", { putAwayForPullRequests: [closedPullRequest] }),
        checkoutThread("replaced"),
      ],
      evidence: {
        "taken-back": { linkedPullRequest: { ...merged, number: 43, state: "closed" } },
        replaced: { linkedPullRequest: { ...merged, number: 43, state: "closed" } },
      },
      cachedClosed: { "taken-back": [closedPullRequest], replaced: [closedPullRequest] },
      openDelivering: ["replaced"],
      closed: true,
    });

    expect(await pass.pass()).toEqual([]);
    expect(putAway).not.toHaveBeenCalled();
  });

  it("settles for a merge of a pull request the thread was earlier put away for only because it closed", async () => {
    const closedPullRequest = {
      baseRepository: "acme/app",
      number: 43,
      outcome: "closed" as const,
    };
    const { pass, putAway } = fixture({
      threads: [checkoutThread("reopened", { putAwayForPullRequests: [closedPullRequest] })],
      evidence: { reopened: { linkedPullRequest: { ...merged, number: 43 } } },
      closed: true,
    });

    expect(await pass.pass()).toEqual(["reopened"]);
    expect(putAway).toHaveBeenCalledTimes(1);
  });

  it("reads nothing while both pull request rules are off", async () => {
    const { pass, putAway, project } = fixture({
      threads: [checkoutThread("merged")],
      evidence: { merged: { linkedPullRequest: merged } },
      merge: false,
      closed: false,
    });

    expect(await pass.pass()).toEqual([]);
    expect(project).not.toHaveBeenCalled();
    expect(putAway).not.toHaveBeenCalled();
  });

  it("reads and writes nothing while the person has the setting off", async () => {
    const { pass, putAway, project } = fixture({
      threads: [checkoutThread("merged")],
      evidence: { merged: { linkedPullRequest: merged } },
      enabled: false,
    });

    expect(await pass.pass()).toEqual([]);
    expect(project).not.toHaveBeenCalled();
    expect(putAway).not.toHaveBeenCalled();
  });

  it("looks at one thread again at once, under the same rules as a pass", async () => {
    const { pass, putAway } = fixture({
      threads: [checkoutThread("released"), checkoutThread("other")],
      evidence: {
        released: { linkedPullRequest: merged },
        other: { linkedPullRequest: merged },
      },
    });
    await pass.recheck("released");
    expect(putAway).toHaveBeenCalledExactlyOnceWith(
      "released",
      [{ baseRepository: "acme/app", number: 42 }],
      expect.any(Function),
    );

    for (const held of [
      { threads: [checkoutThread("released")], enabled: false },
      { threads: [checkoutThread("released", { coordinator: true })] },
      { threads: [checkoutThread("released")], decisionPending: ["released"] },
      {
        threads: [
          checkoutThread("released", {
            putAwayForPullRequests: [{ baseRepository: "acme/app", number: 42 }],
          }),
        ],
      },
    ]) {
      const other = fixture({ ...held, evidence: { released: { linkedPullRequest: merged } } });
      await other.pass.recheck("released");
      expect(other.putAway).not.toHaveBeenCalled();
    }
  });
});
