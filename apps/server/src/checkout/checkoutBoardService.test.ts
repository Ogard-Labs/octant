import {
  decodeBindingRevisionId,
  decodeCodeBoardQuery,
  decodeCodeBoardView,
  MAX_CODE_BOARD_CARDS,
  MAX_CHECKOUT_THREAD_METADATA_VIEW_SIZE,
  decodeCodeCheckoutHead,
  decodeCodeCheckoutIdentity,
  decodeThreadWithCheckout,
  decodeThreadId,
  type ThreadId,
  decodeProjectId,
  UtcTimestamp,
  type CodeBoardCard,
  type CodeBoardQuery,
  type CodeDeliveryOutcomeKind,
  type CheckoutRuntimeWork,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { threadBoardGroup } from "@octant/domain/thread-board-policy";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import {
  CheckoutThreadMetadataService,
  type CheckoutThreadOperationHistory,
} from "./checkoutThreadMetadataService";
import {
  boardRuntimeActivityFromWorks,
  CheckoutBoardService,
  latestCheckoutTurnEnded,
  threadListBoardCards,
  threadListBoardEntries,
  type CodeBoardOutsideContentSource,
  type CodeBoardPlanProgressSource,
  type CodeBoardRuntimeActivity,
  type CheckoutBoardThread,
} from "./checkoutBoardService";
import type { ThreadBoardPullRequestSnapshot } from "./threadBoardPullRequestJoin";

const now = "2026-07-22T10:00:00.000Z";
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const repositoryId = `repo_${"d".repeat(64)}`;

const ids = {
  done: decodeThreadId("00000000-0000-4000-8000-000000003001"),
  waiting: decodeThreadId("00000000-0000-4000-8000-000000003002"),
  executing: decodeThreadId("00000000-0000-4000-8000-000000003003"),
  ready: decodeThreadId("00000000-0000-4000-8000-000000003004"),
  archived: decodeThreadId("00000000-0000-4000-8000-000000003005"),
  completed: decodeThreadId("00000000-0000-4000-8000-000000003006"),
  projectA: decodeProjectId("00000000-0000-4000-8000-0000000030a1"),
  projectB: decodeProjectId("00000000-0000-4000-8000-0000000030a2"),
  binding: decodeBindingRevisionId("00000000-0000-4000-8000-000000003009"),
  checkout: "00000000-0000-4000-8000-000000003010",
  providerA: "00000000-0000-4000-8000-000000003011",
  providerB: "00000000-0000-4000-8000-000000003012",
} as const;

function thread(overrides: {
  readonly id: ThreadId;
  readonly projectId?: ThreadWithCheckout["projectId"];
  readonly outcomeKind?: CodeDeliveryOutcomeKind;
  readonly lifecycle?: ThreadWithCheckout["lifecycle"];
  readonly providerInstanceId?: string;
  readonly title?: string;
  readonly completedAt?: string;
}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: overrides.id,
    projectId: overrides.projectId ?? ids.projectA,
    bindingRevisionId: ids.binding,
    repositoryId,
    checkoutId: ids.checkout,
    title: overrides.title ?? "Board thread",
    lifecycle: overrides.lifecycle ?? "active",
    ...(overrides.completedAt === undefined ? {} : { completedAt: overrides.completedAt }),
    providerInstanceId: overrides.providerInstanceId ?? ids.providerA,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/x",
      remoteName: "origin",
      proposedBaseRepository: "acme/repo",
      proposedBaseBranch: "development",
      outcomeKind: overrides.outcomeKind ?? "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function boardThread(
  overrides: Partial<CheckoutBoardThread> & { readonly thread: ThreadWithCheckout },
): CheckoutBoardThread {
  return {
    thread: overrides.thread,
    project: overrides.project ?? { id: overrides.thread.projectId, name: "Project A" },
    checkout:
      overrides.checkout ??
      decodeCodeCheckoutIdentity({
        id: overrides.thread.checkoutId,
        repositoryId,
        kind: "managed-worktree",
        availability: "available",
        head: {
          kind: "branch",
          name: "feature/x",
          oid: "a".repeat(40),
        },
        ownershipReceiptId: "00000000-0000-4000-8000-000000003013",
        observedAt: now,
      }),
    projectProjectionPresent: overrides.projectProjectionPresent ?? true,
    followUp: overrides.followUp ?? false,
    ...(overrides.withoutDelivery === undefined
      ? {}
      : { withoutDelivery: overrides.withoutDelivery }),
  };
}

const branchHead = decodeCodeCheckoutHead({
  kind: "branch",
  name: "feature/x",
  oid: "a".repeat(40),
});

// Match the host. The board reads the journal and the checkout identity
// without refreshing each checkout or contacting a forge.
function metadataService() {
  return new CheckoutThreadMetadataService({
    history: { read: () => ({ status: "ok", frames: [] }) },
  });
}

function runtimeSource(
  activity: (threadId: unknown) => CodeBoardRuntimeActivity = () => ({
    executing: false,
    awaitingInput: false,
    interrupted: false,
  }),
) {
  return { observe: vi.fn((threadId: unknown) => activity(threadId)) };
}

function emptyPullRequestSnapshot(): ThreadBoardPullRequestSnapshot {
  return {
    rows: [],
    freshness: { status: "empty" },
    githubRevoked: false,
  };
}

function service(options: {
  readonly threads: readonly CheckoutBoardThread[];
  readonly runtime?: (threadId: unknown) => CodeBoardRuntimeActivity;
  readonly pullRequests?: ThreadBoardPullRequestSnapshot;
  readonly planProgress?: CodeBoardPlanProgressSource;
  readonly outsideContent?: CodeBoardOutsideContentSource;
}) {
  return new CheckoutBoardService({
    threads: { list: () => [...options.threads] },
    metadata: metadataService(),
    runtime: runtimeSource(options.runtime),
    pullRequests: { snapshot: () => options.pullRequests ?? emptyPullRequestSnapshot() },
    ...(options.planProgress === undefined ? {} : { planProgress: options.planProgress }),
    ...(options.outsideContent === undefined ? {} : { outsideContent: options.outsideContent }),
    clock: () => now,
  });
}

const allThreads: readonly CheckoutBoardThread[] = [
  boardThread({ thread: { ...thread({ id: ids.done }), markedDoneAt: decodeTimestamp(now) } }),
  boardThread({
    thread: thread({
      id: ids.waiting,
      outcomeKind: "opened-pr",
      projectId: ids.projectB,
      providerInstanceId: ids.providerB,
    }),
    project: { id: ids.projectB, name: "Project B" },
  }),
  boardThread({ thread: thread({ id: ids.executing, outcomeKind: "local-implementation" }) }),
  boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) }),
];

function cardFor(cards: readonly CodeBoardCard[], threadId: unknown): CodeBoardCard {
  const card = cards.find((candidate) => candidate.threadId === threadId);
  if (card === undefined) throw new Error("card not found");
  return card;
}

describe("CheckoutBoardService derivation", () => {
  it("starts the independent pull-request snapshot while thread metadata is loading", async () => {
    let releaseThreads: (() => void) | undefined;
    const threadGate = new Promise<void>((resolve) => {
      releaseThreads = resolve;
    });
    const started: string[] = [];
    const board = new CheckoutBoardService({
      threads: {
        list: async () => {
          started.push("threads");
          await threadGate;
          return allThreads.slice(0, 1);
        },
      },
      metadata: metadataService(),
      runtime: runtimeSource(),
      pullRequests: {
        snapshot: async () => {
          started.push("pull-requests");
          return emptyPullRequestSnapshot();
        },
      },
      clock: () => now,
    });

    const query = board.query(decodeCodeBoardQuery({ version: 1 }));
    await vi.waitFor(() => expect(started).toEqual(["threads", "pull-requests"]));
    releaseThreads?.();
    await query;
  });

  it("observes every visible thread before any runtime observation resolves", async () => {
    const visibleThreads = allThreads.slice(0, 3);
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const observed: ThreadId[] = [];
    const board = new CheckoutBoardService({
      threads: { list: () => visibleThreads },
      metadata: metadataService(),
      runtime: {
        observe: vi.fn(async (threadId: ThreadId) => {
          observed.push(threadId);
          await gate;
          return { executing: false, awaitingInput: false, interrupted: false };
        }),
      },
      pullRequests: { snapshot: () => emptyPullRequestSnapshot() },
      clock: () => now,
    });

    const query = board.query(decodeCodeBoardQuery({ version: 1 }));
    await vi.waitFor(() => {
      expect(observed.length).toBeGreaterThan(0);
    });
    const observedBeforeRelease = [...observed];
    release?.();
    await query;

    expect(observedBeforeRelease).toEqual(visibleThreads.map((entry) => entry.thread.id));
  });

  it("spends no runtime observation on a thread the board will not show", async () => {
    const observed: ThreadId[] = [];
    const board = new CheckoutBoardService({
      threads: {
        list: () => [
          ...allThreads,
          boardThread({ thread: thread({ id: ids.archived, lifecycle: "archived" }) }),
          boardThread({ thread: thread({ id: ids.completed, completedAt: now }) }),
        ],
      },
      metadata: metadataService(),
      runtime: {
        observe: vi.fn(async (threadId: ThreadId) => {
          observed.push(threadId);
          return { executing: false, awaitingInput: false, interrupted: false };
        }),
      },
      pullRequests: { snapshot: () => emptyPullRequestSnapshot() },
      clock: () => now,
    });

    await board.query(decodeCodeBoardQuery({ version: 1 }));

    // An archived or completed thread has no card, so a Project with a long
    // archive would otherwise spend the whole read pool on threads about to be
    // dropped.
    expect(observed.map(String)).not.toContain(String(ids.archived));
    expect(observed.map(String)).not.toContain(String(ids.completed));
    expect(observed).toHaveLength(allThreads.length);
  });

  it("resolves one card per thread in play with a runtime-derived status", async () => {
    const board = service({
      threads: [
        ...allThreads,
        boardThread({ thread: thread({ id: ids.archived, lifecycle: "archived" }) }),
        boardThread({ thread: thread({ id: ids.completed, completedAt: now }) }),
      ],
      runtime: (threadId) =>
        threadId === ids.executing
          ? { executing: true, awaitingInput: false, interrupted: false }
          : { executing: false, awaitingInput: threadId === ids.waiting, interrupted: false },
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));

    // Archived threads and threads the person completed are excluded; every
    // other thread appears exactly once.
    expect(view.cards.map((card) => card.threadId).sort()).toEqual(
      [ids.done, ids.waiting, ids.executing, ids.ready].sort(),
    );
    expect(cardFor(view.cards, ids.done).status).toBe("done");
    expect(cardFor(view.cards, ids.waiting).status).toBe("waiting");
    expect(cardFor(view.cards, ids.executing).status).toBe("in-progress");
    expect(cardFor(view.cards, ids.ready).status).toBe("ready");
    expect(cardFor(view.cards, ids.ready).projectId).toBe(ids.projectA);

    // The default query echoes the applied all-status filter.
    expect(view.query.statuses).toEqual(["ready", "in-progress", "waiting", "done"]);
    expect(view.generatedAt).toBe(now);
    // The whole view round-trips through the strict contract decoder.
    expect(decodeCodeBoardView(view)).toEqual(view);
  });

  it("uses the authorized navigation rows and persisted checkouts for phone board facts", () => {
    const waiting = thread({ id: ids.waiting, lifecycle: "waiting" });
    const child = { ...thread({ id: ids.executing }), coordinatorThreadId: ids.done };
    const navigation = {
      threads: [
        waiting,
        child,
        { ...thread({ id: ids.done }), coordinator: true as const },
        thread({ id: ids.ready }),
        thread({ id: ids.archived, lifecycle: "archived" }),
        thread({ id: ids.completed, completedAt: now }),
      ],
      plannerThreadIds: [ids.ready, child.id],
    };
    const checkout = boardThread({ thread: waiting }).checkout;
    if (!checkout) throw new Error("missing test checkout");
    expect(threadListBoardEntries(navigation, [checkout])).toEqual([
      { thread: waiting, checkout },
      { thread: child, checkout },
    ]);
    expect(threadListBoardEntries(navigation, [])[0]).toEqual({
      thread: waiting,
      checkout: undefined,
    });
  });

  it("omits phone board facts when the full board would exceed its limit", () => {
    const limit = Math.min(MAX_CODE_BOARD_CARDS, MAX_CHECKOUT_THREAD_METADATA_VIEW_SIZE);
    const entry = boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) });
    const entries = Array.from({ length: limit + 1 }, () => entry);
    const fieldsFor = vi.fn();
    expect(threadListBoardCards(entries, fieldsFor, emptyPullRequestSnapshot())).toEqual([]);
    expect(fieldsFor).not.toHaveBeenCalled();
  });

  it("makes zero GitHub calls and shows only already-cached PR evidence with freshness", async () => {
    const github = { observe: vi.fn() };
    const history = {
      read: vi.fn((): CheckoutThreadOperationHistory => {
        return {
          status: "ok",
          frames: [
            {
              threadId: ids.ready,
              operationId: "00000000-0000-4000-8000-000000003099",
              cursor: 1,
              occurredAt: now,
              event: {
                kind: "operation-result",
                result: {
                  kind: "pull-request-state",
                  operationId: "00000000-0000-4000-8000-000000003099",
                  state: "created",
                  number: 18,
                  url: "https://github.com/acme/repo/pull/18",
                  headRepository: "acme/repo",
                  headBranch: "feature/x",
                  baseRepository: "acme/repo",
                  baseBranch: "development",
                },
              },
            } as never,
          ],
        } as unknown as CheckoutThreadOperationHistory;
      }),
    };
    const entry = boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) });
    const metadata = new CheckoutThreadMetadataService({
      history,
    });
    const runtime = runtimeSource();
    const board = new CheckoutBoardService({
      threads: { list: () => [entry] },
      metadata,
      runtime,
      pullRequests: { snapshot: () => emptyPullRequestSnapshot() },
      clock: () => now,
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);

    expect(github.observe).not.toHaveBeenCalled();
    expect(card.linkedPullRequest).toMatchObject({
      kind: "linked",
      freshness: "stale",
      number: 18,
    });
    expect(card.githubFreshness).toBe("stale");
    expect(card.status).toBe("ready");
    expect(card.statusReason).toBe("idle-unmet-delivery");
    const [phone] = threadListBoardCards(
      [entry],
      (thread) => metadata.threadListFields(thread, history.read),
      emptyPullRequestSnapshot(),
    );
    expect(phone).toEqual({
      threadId: card.threadId,
      projectId: card.projectId,
      worktree: card.worktree,
      reviewState: card.reviewState,
      linkedPullRequest: card.linkedPullRequest,
      pullRequestSummaries: card.pullRequestSummaries,
    });
    expect(phone?.worktree).toMatchObject({ kind: "available", head: branchHead });
    expect(runtime.observe).toHaveBeenCalledTimes(1);
  });

  it("keeps a recovering thread visible and in Waiting", async () => {
    const board = service({
      threads: [
        boardThread({
          thread: thread({ id: ids.ready, outcomeKind: "local-implementation" }),
          projectProjectionPresent: false,
        }),
      ],
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.recovery).toEqual({ kind: "recovering", reasons: ["project-projection-missing"] });
    expect(card.status).toBe("waiting");
    expect(card.statusReason).toBe("recovering");
  });

  it("carries follow-up without letting it change status and omits client unread", async () => {
    const board = new CheckoutBoardService({
      threads: {
        list: () => [
          boardThread({
            thread: thread({ id: ids.done, outcomeKind: "local-implementation" }),
            followUp: true,
          }),
        ],
      },
      metadata: metadataService(),
      runtime: runtimeSource(),
      pullRequests: { snapshot: () => emptyPullRequestSnapshot() },
      clock: () => now,
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.done);
    expect(card.followUp).toBe(true);
    expect(card).not.toHaveProperty("unread");
    expect(card.status).toBe("ready");
    expect(card.statusReason).toBe("idle-unmet-delivery");
  });

  it("names a specific reason for Ready, In Progress, Waiting, and Done", async () => {
    const board = service({
      threads: allThreads,
      runtime: (threadId) =>
        threadId === ids.executing
          ? { executing: true, awaitingInput: false, interrupted: false }
          : { executing: false, awaitingInput: threadId === ids.waiting, interrupted: false },
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.done).statusReason).toBe("delivery-satisfied");
    expect(cardFor(view.cards, ids.executing).statusReason).toBe("executing");
    expect(cardFor(view.cards, ids.waiting).statusReason).toBe("awaiting-input");
    expect(cardFor(view.cards, ids.ready).statusReason).toBe("idle-unmet-delivery");
  });

  it("keeps decisions visible even on previously marked threads", async () => {
    const board = service({
      threads: allThreads,
      runtime: () => ({
        executing: false,
        awaitingInput: false,
        interrupted: false,
        decisionPending: true,
      }),
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const ready = cardFor(view.cards, ids.ready);
    expect(ready).toMatchObject({ status: "waiting", statusReason: "decision-pending" });
    expect(ready.blockingReason).toBe("Asked you to decide how to continue.");
    expect(cardFor(view.cards, ids.done)).toMatchObject({
      status: "waiting",
      statusReason: "decision-pending",
    });
  });

  it("never files a thread that delivers nothing as Done or as waiting for its delivery", async () => {
    const board = service({
      threads: allThreads.map((entry) => ({ ...entry, withoutDelivery: true })),
      runtime: (threadId) => ({
        executing: threadId === ids.executing,
        awaitingInput: false,
        interrupted: false,
      }),
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.done).statusReason).toBe("idle-unmet-delivery");
    expect(cardFor(view.cards, ids.waiting).statusReason).toBe("idle-unmet-delivery");
    expect(cardFor(view.cards, ids.executing).statusReason).toBe("executing");
  });

  it("does not invent a blocker when GitHub is unavailable", async () => {
    const board = service({ threads: allThreads });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const waiting = cardFor(view.cards, ids.waiting);
    expect(waiting.executing).toBe(false);
    expect(waiting.status).toBe("ready");
    expect(waiting.blockingReason).toBeUndefined();
  });

  it("does not treat a completed model turn as Done when the delivery target is unmet", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) })],
      runtime: () => ({ executing: false, awaitingInput: false, interrupted: false }),
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.status).toBe("ready");
    expect(card.deliverySatisfaction).not.toBe("done");
  });

  it("files a thread whose agents still work as Waiting, in words an older client can read", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready }) })],
      runtime: () => ({
        executing: false,
        awaitingInput: false,
        interrupted: false,
        latestTurnEnded: true,
        agentsWorking: true,
      }),
    });

    const card = cardFor(
      (await board.query(decodeCodeBoardQuery({ version: 1 }))).cards,
      ids.ready,
    );
    // A reason an older client does not list would make it refuse the whole Board.
    expect(card).toMatchObject({ statusReason: "delivery-waiting", waitingForAgents: true });
    expect(
      threadBoardGroup({
        status: card.status,
        reason: card.statusReason,
        waitingForAgents: card.waitingForAgents,
      }),
    ).toBe("waiting");
  });

  it("files a thread whose latest turn ran to its end as Finished, and never as Settled", async () => {
    const board = service({
      threads: allThreads,
      runtime: (threadId) => ({
        executing: threadId === ids.executing,
        awaitingInput: threadId === ids.waiting,
        interrupted: false,
        latestTurnEnded: true,
      }),
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const ended = cardFor(view.cards, ids.ready);
    expect(ended).toMatchObject({
      status: "waiting",
      statusReason: "delivery-waiting",
      deliverySatisfaction: "pending",
    });
    // Nothing holds it up, so the card names no blocker.
    expect(ended.blockingReason).toBeUndefined();
    expect(threadBoardGroup({ status: ended.status, reason: ended.statusReason })).toBe("finished");
    // Live work, an ask and an old Done mark each outrank the ended turn.
    expect(cardFor(view.cards, ids.executing).statusReason).toBe("executing");
    expect(cardFor(view.cards, ids.waiting).statusReason).toBe("awaiting-input");
    expect(cardFor(view.cards, ids.done).statusReason).toBe("delivery-satisfied");
    expect(decodeCodeBoardView(view)).toEqual(view);
  });

  it("never files a coordinator whose turn ended as Finished", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready }), withoutDelivery: true })],
      runtime: () => ({
        executing: false,
        awaitingInput: false,
        interrupted: false,
        latestTurnEnded: true,
      }),
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.ready)).toMatchObject({
      status: "ready",
      statusReason: "idle-unmet-delivery",
    });
  });

  it("shows checkout or worktree and branch from the thread's checkout identity", async () => {
    const board = new CheckoutBoardService({
      threads: {
        list: () => [boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) })],
      },
      metadata: new CheckoutThreadMetadataService({
        history: { read: () => ({ status: "ok", frames: [] }) },
      }),
      runtime: runtimeSource(),
      pullRequests: { snapshot: () => emptyPullRequestSnapshot() },
      clock: () => now,
    });
    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.checkoutKind).toBe("managed-worktree");
    expect(card.worktree).toMatchObject({
      kind: "available",
      path: "Managed worktree",
      head: { kind: "branch", name: "feature/x" },
    });
  });

  it("bounds runtime observations and does not hold them behind the pull-request read", async () => {
    const threads = Array.from({ length: 12 }, () =>
      boardThread({ thread: thread({ id: crypto.randomUUID() as typeof ids.ready }) }),
    );
    let inFlight = 0;
    let peakInFlight = 0;
    let pullRequestSettled = false;
    let observedBeforePullRequest = 0;

    const board = new CheckoutBoardService({
      threads: { list: () => threads },
      metadata: metadataService(),
      runtime: {
        observe: async () => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          if (!pullRequestSettled) observedBeforePullRequest += 1;
          await Promise.resolve();
          inFlight -= 1;
          return { executing: false, awaitingInput: false, interrupted: false };
        },
      },
      pullRequests: {
        snapshot: async () => {
          // Stand in for a slow GitHub read.
          for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
          pullRequestSettled = true;
          return emptyPullRequestSnapshot();
        },
      },
      clock: () => now,
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));

    expect(view.cards).toHaveLength(threads.length);
    // A large board must not open one provider read per thread at once.
    expect(peakInFlight).toBeLessThanOrEqual(4);
    // And a slow pull-request read must not gate them.
    expect(observedBeforePullRequest).toBeGreaterThan(0);
  });

  it("does not include a thread the window-filtered source omitted", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready, projectId: ids.projectA }) })],
    });
    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(view.cards.map((card) => card.threadId)).toEqual([ids.ready]);
    expect(view.cards.some((card) => card.threadId === ids.waiting)).toBe(false);
  });

  it("scopes cards to checkout threads of the requested Project", async () => {
    const board = service({ threads: allThreads });
    const view = await board.query(
      decodeCodeBoardQuery({ version: 1, projectIds: [ids.projectB] }),
    );
    expect(view.cards).toHaveLength(1);
    expect(view.cards[0]?.projectId).toBe(ids.projectB);
    expect(view.cards[0]?.threadId).toBe(ids.waiting);
  });

  it("cards show unavailable pull-request facts when GitHub cannot be reached", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) })],
      pullRequests: {
        rows: [
          {
            projectId: ids.projectA,
            projectName: "Project A",
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 12,
            title: "Board pull request",
            draft: false,
            state: "unknown",
            mergeability: "unknown",
            author: "octocat",
            baseBranch: "main",
            headBranch: "feature/x",
            updatedAt: "2026-08-22T08:00:00Z",
            checks: "unknown",
            review: "unknown",
            linkedThreads: [{ threadId: ids.ready, title: "Board thread" }],
          },
        ],
        freshness: { status: "stale", staleReason: "disconnected" },
        githubRevoked: false,
      },
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.pullRequestSummaries.items[0]).toMatchObject({
      freshness: "unavailable",
      readyToMerge: false,
    });
  });

  it("joins cached project pull-request summaries onto board cards without GitHub calls", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) })],
      pullRequests: {
        rows: [
          {
            projectId: ids.projectA,
            projectName: "Project A",
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 12,
            title: "Board pull request",
            draft: false,
            state: "open",
            mergeability: "mergeable",
            author: "octocat",
            baseBranch: "main",
            headBranch: "feature/x",
            updatedAt: "2026-08-22T08:00:00Z",
            checks: "passing",
            review: "approved",
            linkedThreads: [{ threadId: ids.ready, title: "Board thread" }],
          },
        ],
        freshness: { status: "fresh", lastSuccessfulRefreshAt: decodeTimestamp(now) },
        githubRevoked: false,
      },
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    const card = cardFor(view.cards, ids.ready);
    expect(card.pullRequestSummaries.items).toHaveLength(1);
    expect(card.pullRequestSummaries.items[0]?.readyToMerge).toBe(true);
  });

  it("reports plan progress on the matching card", async () => {
    const board = service({
      threads: [boardThread({ thread: thread({ id: ids.ready }) })],
      planProgress: {
        read: (threadId) =>
          threadId === ids.ready ? { kind: "present", done: 3, total: 7 } : { kind: "none" },
      },
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.ready).planProgress).toEqual({
      kind: "present",
      done: 3,
      total: 7,
    });
  });

  it("marks the card of a thread that read outside content, and says when Shield flagged it", async () => {
    const board = service({
      threads: [
        boardThread({ thread: thread({ id: ids.ready }) }),
        boardThread({ thread: thread({ id: ids.done }) }),
        boardThread({ thread: thread({ id: ids.waiting }) }),
      ],
      outsideContent: {
        read: (threadId) =>
          threadId === ids.ready ? "flagged" : threadId === ids.done ? "read" : undefined,
      },
    });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.ready).outsideContent).toBe("flagged");
    expect(cardFor(view.cards, ids.done).outsideContent).toBe("read");
    expect(cardFor(view.cards, ids.waiting)).not.toHaveProperty("outsideContent");
  });

  it("reports no plan progress when no source is configured", async () => {
    const board = service({ threads: [boardThread({ thread: thread({ id: ids.ready }) })] });

    const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(view.cards, ids.ready).planProgress).toEqual({ kind: "none" });
  });
});

describe("CheckoutBoardService filters", () => {
  async function query(q: CodeBoardQuery) {
    const board = service({
      threads: allThreads,
      runtime: (threadId) =>
        threadId === ids.executing
          ? { executing: true, awaitingInput: false, interrupted: false }
          : { executing: false, awaitingInput: threadId === ids.waiting, interrupted: false },
    });
    return board.query(q);
  }

  it("defaults to all four statuses including Done", async () => {
    const view = await query(decodeCodeBoardQuery({ version: 1 }));
    expect(view.cards.some((card) => card.status === "done")).toBe(true);
    expect(view.cards).toHaveLength(4);
  });

  it("applies an explicit status filter", async () => {
    const view = await query(decodeCodeBoardQuery({ version: 1, statuses: ["waiting"] }));
    expect(view.cards.map((card) => card.threadId)).toEqual([ids.waiting]);
    expect(view.query.statuses).toEqual(["waiting"]);
  });

  it("filters by project, provider, and delivery target", async () => {
    const byProject = await query(decodeCodeBoardQuery({ version: 1, projectIds: [ids.projectB] }));
    expect(byProject.cards.map((card) => card.threadId)).toEqual([ids.waiting]);

    const byProvider = await query(
      decodeCodeBoardQuery({ version: 1, providerInstanceIds: [ids.providerB] }),
    );
    expect(byProvider.cards.map((card) => card.threadId)).toEqual([ids.waiting]);

    const byTarget = await query(
      decodeCodeBoardQuery({ version: 1, deliveryTargets: ["opened-pr"] }),
    );
    expect(byTarget.cards.map((card) => card.threadId).sort()).toEqual(
      [ids.waiting, ids.ready].sort(),
    );
  });

  it("filters by text search over the thread title", async () => {
    const board = service({
      threads: [
        boardThread({ thread: thread({ id: ids.ready, title: "Parser refactor" }) }),
        boardThread({
          thread: thread({
            id: ids.done,
            title: "Docs update",
            outcomeKind: "local-implementation",
          }),
        }),
      ],
    });
    const view = await board.query(decodeCodeBoardQuery({ version: 1, text: "parser" }));
    expect(view.cards.map((card) => card.threadId)).toEqual([ids.ready]);
  });

  it("filters by follow-up state without hiding Done by default", async () => {
    const board = service({
      threads: [
        boardThread({
          thread: thread({ id: ids.done, outcomeKind: "local-implementation" }),
          followUp: true,
        }),
        boardThread({ thread: thread({ id: ids.ready, outcomeKind: "opened-pr" }) }),
      ],
    });
    const only = await board.query(decodeCodeBoardQuery({ version: 1, followUp: "only" }));
    expect(only.cards.map((card) => card.threadId)).toEqual([ids.done]);
    const excluded = await board.query(decodeCodeBoardQuery({ version: 1, followUp: "excluded" }));
    expect(excluded.cards.map((card) => card.threadId)).toEqual([ids.ready]);
  });

  it("names each worker's coordinator and filters to one coordinator's workers", async () => {
    const worker = decodeThreadWithCheckout({
      ...thread({ id: ids.ready }),
      coordinatorThreadId: ids.done,
    });
    const board = service({
      threads: [
        boardThread({ thread: worker }),
        boardThread({ thread: thread({ id: ids.executing }) }),
      ],
    });
    const all = await board.query(decodeCodeBoardQuery({ version: 1 }));
    expect(cardFor(all.cards, ids.ready).coordinatorThreadId).toBe(ids.done);
    expect(cardFor(all.cards, ids.executing).coordinatorThreadId).toBeUndefined();
    const workers = await board.query(
      decodeCodeBoardQuery({ version: 1, coordinatorThreadId: ids.done }),
    );
    expect(workers.cards.map((card) => card.threadId)).toEqual([ids.ready]);
  });

  it("names who directs a thread a person put there and lists it with that coordinator's threads", async () => {
    const directed = decodeThreadWithCheckout({
      ...thread({ id: ids.ready }),
      coordinatorDirection: {
        directionId: "90000000-0000-4000-8000-000000000001",
        coordinatorThreadId: ids.done,
        since: now,
      },
    });
    const board = service({
      threads: [
        boardThread({ thread: directed }),
        boardThread({ thread: thread({ id: ids.executing }) }),
      ],
    });
    const only = await board.query(
      decodeCodeBoardQuery({ version: 1, coordinatorThreadId: ids.done }),
    );
    expect(only.cards.map((card) => card.threadId)).toEqual([ids.ready]);
    expect(only.cards[0]?.directorThreadId).toBe(ids.done);
    // Nobody started it, so what hides workers never hides it.
    expect(only.cards[0]?.coordinatorThreadId).toBeUndefined();
  });
});

describe("boardRuntimeActivityFromWorks", () => {
  // `firstSequence` is the journal position where the record first appeared, so
  // a higher number always means the work started later. `updatedAt` only says
  // when the record last moved and defaults to a value no assertion depends on.
  const work = (
    kind: CheckoutRuntimeWork["kind"],
    state: CheckoutRuntimeWork["state"],
    firstSequence: number,
    updatedAt = "2026-07-22T09:00:00.000Z",
  ): ProjectedCheckoutRuntimeWork => ({
    work: {
      id: `${kind}-${firstSequence}`,
      threadId: ids.done,
      kind,
      state,
      updatedAt,
    } as never,
    firstSequence,
  });

  it("ignores restart-frozen tool work and superseded turns", () => {
    // A restart marked an old terminal and test run interrupted because their
    // processes are gone, and the previous turn's wait was superseded by a
    // newer completed turn. Nothing here still needs the person.
    expect(
      boardRuntimeActivityFromWorks([
        work("terminal", "interrupted", 1),
        work("test", "interrupted", 2),
        work("provider-turn", "interrupted", 3),
        work("provider-turn", "completed", 4),
      ]),
    ).toEqual({ executing: false, awaitingInput: false, interrupted: false });
  });

  it("ignores a superseded provider turn still frozen in running or waiting", () => {
    // A newer turn finished; whatever state the older row was frozen in, it no
    // longer speaks for the thread.
    for (const stale of ["running", "waiting", "ambiguous"] as const) {
      expect(
        boardRuntimeActivityFromWorks([
          work("provider-turn", stale, 1),
          work("provider-turn", "completed", 2),
        ]),
      ).toEqual({ executing: false, awaitingInput: false, interrupted: false });
    }
  });

  it("shows a turn that stopped short as Paused with the reason, never as waiting for an answer", async () => {
    for (const [state, reason] of [
      ["waiting", "The agent could not go on. Open the thread to see why."],
      ["failed", "The agent stopped on an error. Open the thread to see why."],
    ] as const) {
      const board = service({
        threads: allThreads,
        runtime: () => boardRuntimeActivityFromWorks([work("provider-turn", state, 1)]),
      });
      const view = await board.query(decodeCodeBoardQuery({ version: 1 }));
      const card = cardFor(view.cards, ids.ready);
      expect(card).toMatchObject({ statusReason: "interrupted", blockingReason: reason });
      // Only an error is a failure, so a list without the thread's own row can say so.
      expect(card?.latestTurnFailed).toBe(state === "failed" ? true : undefined);
    }
    // A real ask beside the stopped turn still waits on the person.
    expect(
      boardRuntimeActivityFromWorks([
        work("delivery", "waiting", 1),
        work("provider-turn", "failed", 2),
      ]),
    ).toMatchObject({ awaitingInput: true, blockingReason: "Waiting for a decision or answer." });
  });

  it("ranks turns by when they started, not by when their records last moved", () => {
    const tie = "2026-07-22T09:00:00.000Z";
    // Two turns whose records were last written in the same millisecond. Their
    // stamps cannot separate them, but the journal chronology can: the second
    // turn finished, so nothing is still running.
    const stale = work("provider-turn", "running", 1, tie);
    const latest = work("provider-turn", "completed", 2, tie);
    for (const order of [
      [stale, latest],
      [latest, stale],
    ]) {
      expect(boardRuntimeActivityFromWorks(order)).toEqual({
        executing: false,
        awaitingInput: false,
        interrupted: false,
      });
    }

    // A wall-clock stamp can also run backwards — the host clock guard exists
    // because local time rolls back. The turn that started later still decides,
    // whatever its record claims about the hour it moved.
    expect(
      boardRuntimeActivityFromWorks([
        work("provider-turn", "running", 1, "2026-07-22T09:30:00.000Z"),
        work("provider-turn", "completed", 2, "2026-07-22T09:00:00.000Z"),
      ]),
    ).toEqual({ executing: false, awaitingInput: false, interrupted: false });
  });

  it("files a running turn parked on the person as awaiting input, not executing", () => {
    // The turn's record stays `running` while the provider waits on an
    // approval or a question, so only the turn's open requests can say it is parked.
    const works = [work("provider-turn", "running", 1)];
    expect(boardRuntimeActivityFromWorks(works)).toMatchObject({
      executing: true,
      awaitingInput: false,
    });
    expect(boardRuntimeActivityFromWorks(works, { turnParkedOnPerson: true })).toEqual({
      executing: false,
      awaitingInput: true,
      interrupted: false,
      blockingReason: "Waiting for a decision or answer.",
    });
  });

  it("does not call a thread executing for a running terminal after its turn finished", () => {
    expect(
      boardRuntimeActivityFromWorks([
        work("provider-turn", "completed", 1),
        work("terminal", "running", 2),
        work("test", "running", 3),
      ]),
    ).toEqual({ executing: false, awaitingInput: false, interrupted: false });
  });

  it("does not call a parked turn executing because other work runs beside it", () => {
    expect(
      boardRuntimeActivityFromWorks(
        [work("provider-turn", "running", 1), work("terminal", "running", 2)],
        { turnParkedOnPerson: true },
      ),
    ).toMatchObject({ executing: false, awaitingInput: true });
  });

  it("keeps the thread Waiting for the latest interrupted provider turn", () => {
    expect(
      boardRuntimeActivityFromWorks([
        work("provider-turn", "completed", 1),
        work("provider-turn", "interrupted", 2),
      ]),
    ).toEqual({
      executing: false,
      awaitingInput: false,
      interrupted: true,
      blockingReason: "The last agent turn was interrupted.",
    });
  });

  it("preserves an authoritative wait from every runtime work kind", () => {
    // Git, delivery, review, and file work that genuinely reports `waiting` or
    // `ambiguous` still owes the person a decision, even though the thread's
    // latest provider turn has finished.
    for (const kind of ["git", "delivery", "review", "file"] as const) {
      expect(
        boardRuntimeActivityFromWorks([
          work("provider-turn", "completed", 2),
          work(kind, "waiting", 1),
        ]),
      ).toEqual({
        executing: false,
        awaitingInput: true,
        interrupted: false,
        blockingReason: "Waiting for a decision or answer.",
      });
    }

    expect(boardRuntimeActivityFromWorks([work("test", "ambiguous", 1)])).toMatchObject({
      executing: false,
      awaitingInput: true,
      interrupted: false,
    });
  });

  it("calls the latest turn ended only when it ran to its end", () => {
    expect(latestCheckoutTurnEnded([])).toBe(false);
    expect(latestCheckoutTurnEnded([work("test", "completed", 1)])).toBe(false);
    expect(latestCheckoutTurnEnded([work("provider-turn", "completed", 1)])).toBe(true);
    for (const state of ["running", "waiting", "failed", "interrupted"] as const) {
      expect(
        latestCheckoutTurnEnded([
          work("provider-turn", state, 2),
          work("provider-turn", "completed", 1),
        ]),
      ).toBe(false);
    }
  });

  it("judges a rewound thread by the last turn it kept", () => {
    const removed = () => new Set(["provider-turn-2"]);
    const kept = work("provider-turn", "completed", 1);
    // The only completed turn left the conversation, so nothing ended here.
    expect(latestCheckoutTurnEnded([work("provider-turn", "completed", 2)], removed)).toBe(false);
    // The failed turn left it, and the one before ran to its end.
    expect(latestCheckoutTurnEnded([kept, work("provider-turn", "failed", 2)], removed)).toBe(true);
    // A thread with no completed turn costs no journal lookup.
    const asked = vi.fn(removed);
    expect(latestCheckoutTurnEnded([work("provider-turn", "running", 2)], asked)).toBe(false);
    expect(asked).not.toHaveBeenCalled();
  });

  it("reports a running turn executing without a blocking reason", () => {
    expect(boardRuntimeActivityFromWorks([work("provider-turn", "running", 1)])).toEqual({
      executing: true,
      awaitingInput: false,
      interrupted: false,
    });
  });
});
