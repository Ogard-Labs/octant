import {
  composerTextWasTyped,
  forgetTypedComposerText,
  threadDraftScope,
} from "@octant/client-runtime/typed-composer-text";
import {
  CheckoutThreadClientFailure,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CheckoutThreadBootstrap,
  CheckoutThreadView,
} from "@octant/contracts/checkout-threads";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect, useMemo, useRef } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  CheckoutThreadControllerSlots,
  createCheckoutThreadControllers,
  useShownCheckoutThreadController,
  useCheckoutThreadShellFacts,
  useOpenCheckoutThreadProviderRequests,
} from "./checkoutThreadControllers";
import CodeWorkspaceTab from "./CodeWorkspaceTab";
import { createCheckoutThreadReadCursorStore } from "./useCheckoutThreadController";
import { ThreadActivityRevisionsContext } from "../polling/ThreadActivityRevisions";

function ProviderRequestReader(props: {
  readonly controllers: ReturnType<typeof createCheckoutThreadControllers>;
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly onRead: (snapshot: unknown) => void;
}) {
  const snapshot = useOpenCheckoutThreadProviderRequests(props.controllers, props.threadIds);
  props.onRead(snapshot);
  return null;
}

const now = "2026-08-16T09:00:00.000Z";
const repositoryId = `repo_${"a".repeat(64)}`;
const threadA = "10000000-0000-4000-8000-000000000001" as ThreadId;
const threadB = "10000000-0000-4000-8000-000000000002" as ThreadId;
const checkoutA = "40000000-0000-4000-8000-000000000001";
const checkoutB = "40000000-0000-4000-8000-000000000002";

function checkout(id: string): CheckoutThreadView["checkout"] {
  return {
    id: id as never,
    repositoryId: repositoryId as never,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "development" as never, oid: "a".repeat(40) as never },
    observedAt: now as never,
  };
}

function thread(id: ThreadId, checkoutId: string, title: string): CheckoutThreadView["thread"] {
  return {
    id,
    projectId: "20000000-0000-4000-8000-000000000001" as never,
    bindingRevisionId: "30000000-0000-4000-8000-000000000001" as never,
    repositoryId: repositoryId as never,
    checkoutId: checkoutId as never,
    title,
    lifecycle: "active",
    providerInstanceId: "50000000-0000-4000-8000-000000000001" as never,
    modelId: "model-a" as never,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: { branchIntent: "feature/a", remoteName: "origin", outcomeKind: "opened-pr" },
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
  } as never;
}

function bootstrap(): CheckoutThreadBootstrap {
  return {
    checkouts: [checkout(checkoutA), checkout(checkoutB)],
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      updatedAt: now as never,
      version: 1 as never,
    },
    threads: [thread(threadA, checkoutA, "First"), thread(threadB, checkoutB, "Second")],
    activity: [],
  } as never;
}

async function* idleStream(signal: AbortSignal) {
  await new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  yield* [];
}

function client(): CheckoutThreadClient {
  return {
    bootstrap: vi.fn(async () => bootstrap()),
    queryBoard: vi.fn(),
    queryProjectPullRequests: vi.fn(),
    refreshProjectPullRequests: vi.fn(),
    queryProjectPullRequestDetail: vi.fn(),
    refreshProjectPullRequestDetail: vi.fn(),
    conversation: vi.fn(async (threadId: unknown) => ({
      version: 3 as const,
      threadId,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    })),
    content: vi.fn(),
    operationContent: vi.fn(),
    putAttachment: vi.fn(),
    discardAttachment: vi.fn(),
    attachment: vi.fn(),
    execute: vi.fn(),
    executeOperation: vi.fn(),
    inspectTerminal: vi.fn(),
    putEvidence: vi.fn(),
    save: vi.fn(),
    openFile: vi.fn(),
    listTests: vi.fn(),
    subscribe: vi.fn((_threadId: unknown, _cursor: unknown, signal: AbortSignal) =>
      idleStream(signal),
    ),
    subscribeOperation: vi.fn(),
    thread: vi.fn(async (threadId: unknown) =>
      String(threadId) === String(threadA)
        ? {
            checkout: checkout(checkoutA),
            lastSequence: 1,
            thread: thread(threadA, checkoutA, "First"),
          }
        : {
            checkout: checkout(checkoutB),
            lastSequence: 1,
            thread: thread(threadB, checkoutB, "Second"),
          },
    ),
    readFollowUp: vi.fn(async (threadId: unknown) => ({ threadId, followUpVersion: 0 }) as never),
    executeFollowUp: vi.fn(),
  } as unknown as CheckoutThreadClient;
}

describe("CheckoutThreadControllerSlots", () => {
  it("delivers a queued first-turn refresh when the new thread controller is published", () => {
    const registry = createCheckoutThreadControllers();
    const refreshConversation = vi.fn(() => true);

    registry.refreshConversation(threadA);
    registry.publish(threadA, { refreshConversation } as never);
    registry.publish(threadA, { refreshConversation } as never);

    expect(refreshConversation).toHaveBeenCalledOnce();
  });

  it("hands a new thread its first prompt even when the prompt is announced before the controller exists", () => {
    const registry = createCheckoutThreadControllers();
    const announceFirstPrompt = vi.fn();

    registry.announceFirstPrompt(threadA, "Fix the failing test");
    registry.publish(threadA, { announceFirstPrompt } as never);
    registry.publish(threadA, { announceFirstPrompt } as never);

    expect(announceFirstPrompt).toHaveBeenCalledOnce();
    expect(announceFirstPrompt).toHaveBeenCalledWith("Fix the failing test");
  });

  it("restores a failed first prompt once the task controller is ready", () => {
    const registry = createCheckoutThreadControllers();
    const setPendingDraft = vi.fn();
    registry.restoreDraft(threadA, "Retry this prompt");
    registry.publish(threadA, { status: "loading", setPendingDraft } as never);
    expect(setPendingDraft).not.toHaveBeenCalled();
    registry.publish(threadA, { status: "ready", setPendingDraft } as never);
    registry.publish(threadA, { status: "ready", setPendingDraft } as never);
    expect(setPendingDraft).toHaveBeenCalledExactlyOnceWith("Retry this prompt");
  });

  it("moves the claim of a typed first prompt to the thread that gets it back, and only for that prompt", () => {
    forgetTypedComposerText();
    const registry = createCheckoutThreadControllers();
    registry.restoreDraft(threadA, "I prefer tabs", undefined, true);
    registry.restoreDraft(threadB, "A button wrote this");

    expect(composerTextWasTyped(threadDraftScope("code", String(threadA)), "I prefer tabs")).toBe(
      true,
    );
    expect(
      composerTextWasTyped(threadDraftScope("code", String(threadB)), "A button wrote this"),
    ).toBe(false);
    expect(composerTextWasTyped(threadDraftScope("code", String(threadB)), "I prefer tabs")).toBe(
      false,
    );
  });

  it("keeps the first-turn refusal until the task finishes loading", () => {
    const registry = createCheckoutThreadControllers();
    const setPendingDraft = vi.fn();
    const showTurnRefusal = vi.fn();
    const refusedTurn = "70000000-0000-4000-8000-000000000001" as never;
    registry.restoreDraft(
      threadA,
      "Retry this prompt",
      "Provider unavailable",
      undefined,
      refusedTurn,
    );
    registry.publish(threadA, { status: "loading", setPendingDraft, showTurnRefusal } as never);
    expect(showTurnRefusal).not.toHaveBeenCalled();
    registry.publish(threadA, { status: "ready", setPendingDraft, showTurnRefusal } as never);
    registry.publish(threadA, { status: "ready", setPendingDraft, showTurnRefusal } as never);
    expect(setPendingDraft).toHaveBeenCalledExactlyOnceWith("Retry this prompt");
    expect(showTurnRefusal).toHaveBeenCalledExactlyOnceWith("Provider unavailable", refusedTurn);
  });

  it("discards a queued prompt restoration when its task tab is released", () => {
    const registry = createCheckoutThreadControllers();
    const setPendingDraft = vi.fn();
    registry.restoreDraft(threadA, "Closed task prompt");
    registry.release(threadA);
    registry.publish(threadA, { status: "ready", setPendingDraft } as never);
    expect(setPendingDraft).not.toHaveBeenCalled();
  });

  it("does not deliver a first prompt that was withdrawn before the controller existed", () => {
    const registry = createCheckoutThreadControllers();
    const announceFirstPrompt = vi.fn();

    registry.announceFirstPrompt(threadA, "Fix the failing test");
    registry.announceFirstPrompt(threadA, undefined);
    registry.publish(threadA, { announceFirstPrompt } as never);

    expect(announceFirstPrompt).not.toHaveBeenCalled();
  });

  it("sets the notice immediately when the thread's controller is published", () => {
    const registry = createCheckoutThreadControllers();
    const setAccessNotice = vi.fn();
    const notice = "Full access was not confirmed.";

    registry.publish(threadA, { setAccessNotice } as never);
    registry.holdAccessNotice(threadA, notice);

    expect(setAccessNotice).toHaveBeenCalledExactlyOnceWith(notice);
  });

  it("delivers an access notice held for a released thread when that thread's controller publishes again", () => {
    const registry = createCheckoutThreadControllers();
    const firstSetAccessNotice = vi.fn();
    const secondSetAccessNotice = vi.fn();
    const notice = "Full access confirmation was cancelled when you left this thread.";

    registry.publish(threadA, { setAccessNotice: firstSetAccessNotice } as never);
    registry.release(threadA);
    registry.holdAccessNotice(threadA, notice);

    expect(firstSetAccessNotice).not.toHaveBeenCalled();

    registry.publish(threadA, { setAccessNotice: secondSetAccessNotice } as never);
    expect(secondSetAccessNotice).toHaveBeenCalledExactlyOnceWith(notice);

    registry.publish(threadA, { setAccessNotice: vi.fn() } as never);
    expect(secondSetAccessNotice).toHaveBeenCalledOnce();
  });

  it("shares the window bootstrap and reads follow-ups only for each tab's own thread", async () => {
    const registry = createCheckoutThreadControllers();
    const api = client();
    render(
      <CheckoutThreadControllerSlots
        client={api}
        navigationBootstrap={bootstrap()}
        readCursorStore={createCheckoutThreadReadCursorStore()}
        registry={registry}
        threadIds={[threadA, threadB]}
      />,
    );
    await waitFor(() => {
      expect(registry.get(threadA)?.conversationHistory).toBe("loaded");
      expect(registry.get(threadB)?.conversationHistory).toBe("loaded");
    });
    expect(api.bootstrap).not.toHaveBeenCalled();
    expect(api.readFollowUp).toHaveBeenCalledTimes(2);
    expect(api.readFollowUp).toHaveBeenCalledWith(threadA);
    expect(api.readFollowUp).toHaveBeenCalledWith(threadB);
  });

  it("waits for window metadata without starting another bootstrap", async () => {
    const registry = createCheckoutThreadControllers();
    const api = client();
    const props = {
      client: api,
      readCursorStore: createCheckoutThreadReadCursorStore(),
      registry,
      threadIds: [threadA],
    };
    const view = render(
      <CheckoutThreadControllerSlots {...props} navigationBootstrap={undefined} />,
    );
    await waitFor(() => expect(registry.get(threadA)?.conversationHistory).toBe("loaded"));
    expect(api.bootstrap).not.toHaveBeenCalled();
    view.rerender(<CheckoutThreadControllerSlots {...props} navigationBootstrap={bootstrap()} />);
    await waitFor(() => expect(registry.get(threadA)?.status).toBe("ready"));
    expect(api.bootstrap).not.toHaveBeenCalled();
    expect(api.readFollowUp).toHaveBeenCalledTimes(1);
  });

  it.each(["late", "updated"] as const)(
    "keeps a failed thread load retryable when %s window metadata arrives",
    async (timing) => {
      const registry = createCheckoutThreadControllers();
      const api = client();
      vi.mocked(api.thread).mockRejectedValueOnce(
        new CheckoutThreadClientFailure({
          category: "unavailable",
          message: "Thread load unavailable",
        }),
      );
      const props = {
        client: api,
        readCursorStore: createCheckoutThreadReadCursorStore(),
        registry,
        threadIds: [threadA],
      };
      const view = render(
        <CheckoutThreadControllerSlots
          {...props}
          navigationBootstrap={timing === "late" ? undefined : bootstrap()}
        />,
      );
      await waitFor(() =>
        expect(registry.get(threadA)?.errorMessage).toBe("Thread load unavailable"),
      );
      const failedStatus = registry.get(threadA)?.status;
      view.rerender(<CheckoutThreadControllerSlots {...props} navigationBootstrap={bootstrap()} />);
      expect(registry.get(threadA)?.errorMessage).toBe("Thread load unavailable");
      expect(registry.get(threadA)?.status).toBe(failedStatus);
      expect(api.thread).toHaveBeenCalledTimes(1);
      await act(async () => {
        await registry.get(threadA)?.retry();
      });
      await waitFor(() => expect(registry.get(threadA)?.activeView?.thread.id).toBe(threadA));
      expect(registry.get(threadA)?.errorMessage).toBeUndefined();
    },
  );

  it("reads what the person sent into an open thread's running turn when the window hears a queue change", async () => {
    const registry = createCheckoutThreadControllers();
    const steeredMessages = [{ messageId: "m1", body: "Skip the backfill.", steeredAt: now }];
    const turn = {
      operationId: "70000000-0000-4000-8000-000000000001",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      prompt: { contentId: "p", digest: "a".repeat(64), byteLength: 1 },
      assistant: [],
      status: "incomplete",
      startedAt: now,
      updatedAt: now,
    };
    let held: object = turn;
    const conversationWindow = vi.fn(async (threadId: unknown) => ({
      version: 1,
      threadId,
      turns: String(threadId) === String(threadA) ? [held] : [],
      hasEarlier: false,
      hasLater: false,
    }));
    const api = {
      ...client(),
      conversationWindow,
      operationContent: vi.fn(async () => new TextEncoder().encode("Add the index")),
      subscribeOperation: vi.fn((_t: unknown, _o: unknown, _c: unknown, signal: AbortSignal) =>
        idleStream(signal),
      ),
    } as unknown as CheckoutThreadClient;
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const tree = (threadMessageQueue: number) => (
      <ThreadActivityRevisionsContext.Provider
        value={{ browserCaptures: 0, toolApprovals: 0, threadFollowUps: 0, threadMessageQueue }}
      >
        <CheckoutThreadControllerSlots
          client={api}
          navigationBootstrap={bootstrap()}
          readCursorStore={readCursorStore}
          registry={registry}
          threadIds={[threadA, threadB]}
        />
      </ThreadActivityRevisionsContext.Provider>
    );
    const view = render(tree(1));
    await waitFor(() => {
      expect(registry.get(threadA)?.turnStatus).toBe("running");
      expect(registry.get(threadB)?.conversationHistory).toBe("loaded");
    });
    const readsOf = (threadId: ThreadId) =>
      conversationWindow.mock.calls.filter(([id]) => String(id) === String(threadId)).length;
    const idleReads = readsOf(threadB);

    held = { ...turn, steeredMessages };
    view.rerender(tree(2));

    await waitFor(() =>
      expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({ steeredMessages }),
    );
    // A thread with no running turn has nothing to take in.
    expect(readsOf(threadB)).toBe(idleReads);
  });

  it("follows a turn another window started in a thread this window opened idle, with what the person sent into it", async () => {
    const registry = createCheckoutThreadControllers();
    const steeredMessages = [{ messageId: "m1", body: "Skip the backfill.", steeredAt: now }];
    const turn = {
      operationId: "70000000-0000-4000-8000-000000000002",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      prompt: { contentId: "p", digest: "a".repeat(64), byteLength: 1 },
      assistant: [],
      status: "incomplete",
      steeredMessages,
      startedAt: now,
      updatedAt: now,
    };
    let turnsOfA: ReadonlyArray<object> = [];
    const conversationWindow = vi.fn(async (threadId: unknown) => ({
      version: 1,
      threadId,
      turns: String(threadId) === String(threadA) ? turnsOfA : [],
      hasEarlier: false,
      hasLater: false,
    }));
    const subscribeOperation = vi.fn((_t: unknown, _o: unknown, _c: unknown, signal: AbortSignal) =>
      idleStream(signal),
    );
    const api = {
      ...client(),
      conversationWindow,
      operationContent: vi.fn(async () => new TextEncoder().encode("Add the index")),
      subscribeOperation,
    } as unknown as CheckoutThreadClient;
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const idle = bootstrap();
    const tree = (navigationBootstrap: CheckoutThreadBootstrap) => (
      <CheckoutThreadControllerSlots
        client={api}
        navigationBootstrap={navigationBootstrap}
        readCursorStore={readCursorStore}
        registry={registry}
        threadIds={[threadA, threadB]}
      />
    );
    const view = render(tree(idle));
    await waitFor(() => {
      expect(registry.get(threadA)?.conversationHistory).toBe("loaded");
      expect(registry.get(threadB)?.conversationHistory).toBe("loaded");
    });
    expect(registry.get(threadA)?.turnStatus).toBe("idle");
    const readsOf = (threadId: ThreadId) =>
      conversationWindow.mock.calls.filter(([id]) => String(id) === String(threadId)).length;
    const idleReadsOfB = readsOf(threadB);
    const idleReadsOfA = readsOf(threadA);

    // Another window started a turn and the runtime took a message into it.
    // The window's thread list is all this one hears of it.
    turnsOfA = [turn];
    const working = (sequence: number): CheckoutThreadBootstrap => ({
      ...idle,
      activity: [{ threadId: threadA, lastSequence: sequence }] as never,
      runtime: [{ threadId: threadA, executing: true }] as never,
    });
    view.rerender(tree(working(5)));

    await waitFor(() => {
      expect(registry.get(threadA)?.turnStatus).toBe("running");
      expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({
        role: "assistant",
        steeredMessages,
      });
    });
    await waitFor(() => expect(subscribeOperation).toHaveBeenCalledOnce());
    const followedReads = readsOf(threadA);
    expect(followedReads).toBeGreaterThan(idleReadsOfA);

    // More activity on a turn already followed reads nothing again and opens
    // no second stream.
    view.rerender(tree(working(9)));
    await act(async () => undefined);
    expect(subscribeOperation).toHaveBeenCalledOnce();
    expect(readsOf(threadB)).toBe(idleReadsOfB);
  });

  describe("a turn started elsewhere", () => {
    const providerTurn = (operationId: string, status: string, extra: object = {}) => ({
      operationId,
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      prompt: { contentId: "p", digest: "a".repeat(64), byteLength: 1 },
      assistant: [],
      status,
      startedAt: now,
      updatedAt: now,
      ...extra,
    });
    const asked = "70000000-0000-4000-8000-000000000003";
    const next = "70000000-0000-4000-8000-000000000004";

    function host(
      initial: ReadonlyArray<object>,
      stream?: (operationId: string, signal: AbortSignal) => AsyncGenerator | undefined,
    ) {
      const held = { turnsOfA: initial };
      const conversationWindow = vi.fn(
        async (threadId: unknown, _options?: { readonly limit?: number }) => ({
          version: 1,
          threadId,
          turns: String(threadId) === String(threadA) ? held.turnsOfA : [],
          hasEarlier: false,
          hasLater: false,
        }),
      );
      const subscribeOperation = vi.fn(
        (_t: unknown, operationId: unknown, _c: unknown, signal: AbortSignal) =>
          stream?.(String(operationId), signal) ??
          (String(operationId) === asked
            ? (async function* () {
                // The host replays a turn that waits on the person and ends it.
                yield {
                  threadId: threadA,
                  operationId: asked,
                  cursor: 1,
                  occurredAt: now,
                  event: { kind: "operation-state", state: "waiting" },
                };
              })()
            : idleStream(signal)),
      );
      const api = {
        ...client(),
        conversationWindow,
        operationContent: vi.fn(async () => new TextEncoder().encode("Add the index")),
        subscribeOperation,
      } as unknown as CheckoutThreadClient;
      return { api, conversationWindow, held, subscribeOperation };
    }

    const working = (sequence: number): CheckoutThreadBootstrap => ({
      ...bootstrap(),
      activity: [{ threadId: threadA, lastSequence: sequence }] as never,
      runtime: [{ threadId: threadA, executing: true }] as never,
    });

    function open(api: CheckoutThreadClient, navigationBootstrap: CheckoutThreadBootstrap) {
      const registry = createCheckoutThreadControllers();
      const readCursorStore = createCheckoutThreadReadCursorStore();
      const tree = (current: CheckoutThreadBootstrap) => (
        <CheckoutThreadControllerSlots
          client={api}
          navigationBootstrap={current}
          readCursorStore={readCursorStore}
          registry={registry}
          threadIds={[threadA]}
        />
      );
      const view = render(tree(navigationBootstrap));
      return {
        registry,
        rerender: (current: CheckoutThreadBootstrap) => view.rerender(tree(current)),
      };
    }

    it("follows the next turn in a thread whose last turn waits on the person", async () => {
      const { api, held, subscribeOperation } = host([providerTurn(asked, "waiting")]);
      const { registry, rerender } = open(api, bootstrap());
      await waitFor(() => expect(registry.get(threadA)?.turnStatus).toBe("waiting"));

      const steeredMessages = [{ messageId: "m2", body: "Use staging.", steeredAt: now }];
      held.turnsOfA = [
        providerTurn(asked, "completed"),
        providerTurn(next, "incomplete", { steeredMessages }),
      ];
      rerender(working(7));

      await waitFor(() => {
        expect(registry.get(threadA)?.turnStatus).toBe("running");
        expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({ steeredMessages });
      });
      await waitFor(() =>
        expect(subscribeOperation).toHaveBeenLastCalledWith(
          threadA,
          next,
          expect.anything(),
          expect.anything(),
        ),
      );
    });

    it("shows a turn that started and finished elsewhere between two reads of the list", async () => {
      const { api, conversationWindow, held } = host([providerTurn(asked, "completed")]);
      const settled = (sequence: number): CheckoutThreadBootstrap => ({
        ...bootstrap(),
        activity: [{ threadId: threadA, lastSequence: sequence }] as never,
      });
      const { registry, rerender } = open(api, settled(2));
      await waitFor(() => expect(registry.get(threadA)?.conversationHistory).toBe("loaded"));
      const steeredMessages = [{ messageId: "m3", body: "Keep the old name.", steeredAt: now }];
      held.turnsOfA = [
        providerTurn(asked, "completed"),
        providerTurn(next, "completed", { steeredMessages }),
      ];
      // The list never said the thread was working; only its activity moved.
      rerender(settled(9));
      await waitFor(() =>
        expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({
          operationId: next,
          steeredMessages,
        }),
      );
      // Activity on a turn already shown takes one look at the newest turn and
      // reads nothing whole again.
      const wholeReads = () =>
        conversationWindow.mock.calls.filter(([, options]) => (options?.limit ?? 0) > 2).length;
      const before = wholeReads();
      rerender(settled(11));
      await waitFor(() =>
        expect(conversationWindow).toHaveBeenLastCalledWith(
          threadA,
          { limit: 1 },
          expect.anything(),
        ),
      );
      expect(wholeReads()).toBe(before);
    });

    it.each(["incomplete", "waiting"])(
      "shows the approval a turn stopped on before the list said the thread was working (%s)",
      async (status) => {
        const approvalId = "70000000-0000-4000-8000-000000000030";
        const { api, held } = host([providerTurn(asked, "completed")], (operationId, signal) =>
          operationId === next
            ? (async function* () {
                yield {
                  threadId: threadA,
                  operationId: next,
                  cursor: 1,
                  occurredAt: now,
                  event: {
                    kind: "approval-requested",
                    approvalId,
                    action: "provider-tool",
                    summary: "Allow browser access?",
                  },
                };
                if (status === "waiting") {
                  yield {
                    threadId: threadA,
                    operationId: next,
                    cursor: 2,
                    occurredAt: now,
                    event: { kind: "operation-state", state: "waiting" },
                  };
                  return;
                }
                yield* idleStream(signal);
              })()
            : undefined,
        );
        const settled = (sequence: number, parked = false): CheckoutThreadBootstrap => ({
          ...bootstrap(),
          activity: [{ threadId: threadA, lastSequence: sequence }] as never,
          ...(parked
            ? {
                runtime: [
                  {
                    threadId: threadA,
                    executing: false,
                    awaitingInput: true,
                    awaitingKind: "approval",
                  },
                ] as never,
              }
            : {}),
        });
        const { registry, rerender } = open(api, settled(2));
        await waitFor(() => expect(registry.get(threadA)?.conversationHistory).toBe("loaded"));
        expect(registry.get(threadA)?.turnStatus).toBe("idle");

        // The turn started elsewhere and asked for approval at once: the list
        // never said the thread was working, only that its activity moved and
        // it waits on the person.
        held.turnsOfA = [providerTurn(asked, "completed"), providerTurn(next, status)];
        rerender(settled(9, true));

        await waitFor(() =>
          expect(registry.get(threadA)?.providerRequests).toEqual([
            expect.objectContaining({ kind: "approval", approvalId }),
          ]),
        );
        expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({ operationId: next });
      },
    );

    it("shows the approval of a waiting turn that a change to the thread read after the first reads failed", async () => {
      const approvalId = "70000000-0000-4000-8000-000000000031";
      const { api, conversationWindow } = host(
        [providerTurn(asked, "completed"), providerTurn(next, "waiting")],
        (operationId) =>
          operationId === next
            ? (async function* () {
                yield {
                  threadId: threadA,
                  operationId: next,
                  cursor: 1,
                  occurredAt: now,
                  event: {
                    kind: "approval-requested",
                    approvalId,
                    action: "provider-tool",
                    summary: "Allow browser access?",
                  },
                };
                yield {
                  threadId: threadA,
                  operationId: next,
                  cursor: 2,
                  occurredAt: now,
                  event: { kind: "operation-state", state: "waiting" },
                };
              })()
            : undefined,
      );
      let changed = () => {};
      const change = new Promise<void>((resolve) => {
        changed = resolve;
      });
      const readThread = api.thread;
      let lastSequence = 1;
      Object.assign(api, {
        subscribe: vi.fn((_threadId: unknown, _cursor: unknown, signal: AbortSignal) =>
          (async function* () {
            await change;
            yield {
              threadId: threadA,
              sequence: 2,
              event: { kind: "thread-updated", thread: thread(threadA, checkoutA, "Renamed") },
            };
            yield* idleStream(signal);
          })(),
        ),
        thread: vi.fn(async (threadId: ThreadId, signal?: AbortSignal) => ({
          ...(await readThread(threadId, signal)),
          lastSequence,
        })),
      });
      // The read that opens the thread fails, and so does the read the
      // thread's activity starts at once.
      conversationWindow
        .mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline"));
      const { registry } = open(api, {
        ...bootstrap(),
        activity: [{ threadId: threadA, lastSequence: 4 }] as never,
        runtime: [
          { threadId: threadA, executing: false, awaitingInput: true, awaitingKind: "approval" },
        ] as never,
      });
      await waitFor(() => expect(conversationWindow).toHaveBeenCalledTimes(2));
      expect(registry.get(threadA)?.conversationHistory).toBe("unavailable");

      // Another window renames the thread; reading it for that change loads
      // the waiting turn before the failed look is tried again.
      lastSequence = 2;
      changed();
      await waitFor(() => expect(registry.get(threadA)?.conversationHistory).toBe("loaded"));

      await waitFor(
        () =>
          expect(registry.get(threadA)?.providerRequests).toEqual([
            expect.objectContaining({ kind: "approval", approvalId }),
          ]),
        { timeout: 8_000 },
      );
    }, 12_000);

    it("looks again on its own when its look at a settled thread failed", async () => {
      const { api, conversationWindow, held } = host([providerTurn(asked, "completed")]);
      const settled = (sequence: number): CheckoutThreadBootstrap => ({
        ...bootstrap(),
        activity: [{ threadId: threadA, lastSequence: sequence }] as never,
      });
      const { registry, rerender } = open(api, settled(2));
      await waitFor(() => expect(registry.get(threadA)?.conversationHistory).toBe("loaded"));
      held.turnsOfA = [providerTurn(asked, "completed"), providerTurn(next, "completed")];
      conversationWindow.mockRejectedValueOnce(new Error("offline"));
      // The list moves once and then says the same thing on every refresh.
      rerender(settled(9));
      await waitFor(
        () =>
          expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({ operationId: next }),
        { timeout: 8_000 },
      );
    }, 12_000);

    it("looks again when the read that opened the thread failed, though the list never moves", async () => {
      const { api, conversationWindow } = host([providerTurn(asked, "completed")]);
      conversationWindow.mockRejectedValueOnce(new Error("offline"));
      const settled: CheckoutThreadBootstrap = {
        ...bootstrap(),
        activity: [{ threadId: threadA, lastSequence: 4 }] as never,
      };
      const { registry } = open(api, settled);
      await waitFor(
        () => {
          expect(registry.get(threadA)?.conversation.at(-1)).toMatchObject({ operationId: asked });
          expect(registry.get(threadA)?.conversationHistory).toBe("loaded");
        },
        { timeout: 8_000 },
      );
    }, 12_000);

    it("reads a thread with no turns again when the read that opened it failed", async () => {
      const { api, conversationWindow } = host([]);
      conversationWindow.mockRejectedValueOnce(new Error("offline"));
      const { registry } = open(api, {
        ...bootstrap(),
        activity: [{ threadId: threadA, lastSequence: 4 }] as never,
      });
      await waitFor(() => expect(registry.get(threadA)?.conversationHistory).toBe("loaded"));
    });

    it("streams the queued turn that follows the one this view followed", async () => {
      let finishFirst = () => {};
      const firstEnds = new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      const { api, held, subscribeOperation } = host(
        [providerTurn(asked, "incomplete")],
        (operationId) =>
          operationId === asked
            ? (async function* () {
                await firstEnds;
                yield {
                  threadId: threadA,
                  operationId: asked,
                  cursor: 1,
                  occurredAt: now,
                  event: { kind: "operation-state", state: "completed" },
                };
              })()
            : undefined,
      );
      const { registry } = open(api, bootstrap());
      await waitFor(() => expect(registry.get(threadA)?.turnStatus).toBe("running"));

      // The next queued message became a turn before this view saw the first end.
      held.turnsOfA = [providerTurn(asked, "completed"), providerTurn(next, "incomplete")];
      finishFirst();

      await waitFor(() =>
        expect(subscribeOperation).toHaveBeenLastCalledWith(
          threadA,
          next,
          expect.anything(),
          expect.anything(),
        ),
      );
      expect(registry.get(threadA)?.turnStatus).toBe("running");
      await act(() => new Promise((resolve) => setTimeout(resolve, 2_500)));
      expect(
        subscribeOperation.mock.calls.filter(([, operationId]) => String(operationId) === next),
      ).toHaveLength(1);
    }, 10_000);

    it("reads nothing more for a thread the list already says is working when it opens", async () => {
      const { api, conversationWindow, subscribeOperation } = host([
        providerTurn(next, "incomplete"),
      ]);
      const { registry, rerender } = open(api, working(3));
      await waitFor(() => expect(registry.get(threadA)?.turnStatus).toBe("running"));
      rerender(working(4));
      await act(async () => undefined);
      // Only the open's own read takes the whole window; the turn's poll
      // looks at one turn.
      const wholeReads = conversationWindow.mock.calls.filter(
        ([, options]) => (options?.limit ?? 0) > 2,
      );
      expect(wholeReads).toHaveLength(1);
      expect(subscribeOperation).toHaveBeenCalledOnce();
    });
  });

  it("gives every open checkout thread its own view instead of one shared with the front tab", async () => {
    const registry = createCheckoutThreadControllers();
    render(
      <CheckoutThreadControllerSlots
        navigationBootstrap={bootstrap()}
        client={client()}
        readCursorStore={createCheckoutThreadReadCursorStore()}
        registry={registry}
        threadIds={[threadA, threadB]}
      />,
    );

    await waitFor(() => {
      expect(registry.get(threadA)?.activeView?.thread.title).toBe("First");
      expect(registry.get(threadB)?.activeView?.thread.title).toBe("Second");
    });
    expect(registry.get(threadA)?.activeView?.checkout.id).toBe(checkoutA);
    expect(registry.get(threadB)?.activeView?.checkout.id).toBe(checkoutB);
  });

  it("lets go of a thread that was closed while the others keep running", async () => {
    const registry = createCheckoutThreadControllers();
    const checkoutThreadClient = client();
    const navigationBootstrap = bootstrap();
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const { rerender } = render(
      <CheckoutThreadControllerSlots
        navigationBootstrap={navigationBootstrap}
        client={checkoutThreadClient}
        readCursorStore={readCursorStore}
        registry={registry}
        threadIds={[threadA, threadB]}
      />,
    );
    await waitFor(() => expect(registry.get(threadB)?.activeView).toBeDefined());
    const running = registry.get(threadA);

    rerender(
      <CheckoutThreadControllerSlots
        navigationBootstrap={navigationBootstrap}
        client={checkoutThreadClient}
        readCursorStore={readCursorStore}
        registry={registry}
        threadIds={[threadA]}
      />,
    );

    await waitFor(() => expect(registry.get(threadB)).toBeUndefined());
    expect(registry.get(threadA)).toBe(running);
  });

  it("tells a subscriber when a thread's own state moves", async () => {
    const registry = createCheckoutThreadControllers();
    const announced = vi.fn();
    registry.subscribe(announced);

    render(
      <CheckoutThreadControllerSlots
        navigationBootstrap={bootstrap()}
        client={client()}
        readCursorStore={createCheckoutThreadReadCursorStore()}
        registry={registry}
        threadIds={[threadA]}
      />,
    );

    await waitFor(() => expect(registry.get(threadA)?.activeView).toBeDefined());
    expect(announced).toHaveBeenCalled();
  });

  it("wakes a thread's readers only when that thread's controller moves", async () => {
    const registry = createCheckoutThreadControllers();
    const readsA = vi.fn();
    const readsB = vi.fn();
    registry.subscribeThread(threadA, readsA);
    registry.subscribeThread(threadB, readsB);

    render(
      <CheckoutThreadControllerSlots
        navigationBootstrap={bootstrap()}
        client={client()}
        readCursorStore={createCheckoutThreadReadCursorStore()}
        registry={registry}
        threadIds={[threadA]}
      />,
    );

    await waitFor(() => expect(registry.get(threadA)?.activeView).toBeDefined());
    expect(readsA).toHaveBeenCalled();
    expect(readsB).not.toHaveBeenCalled();
  });

  it("holds an archived thread's question back until the thread is restored", () => {
    const registry = createCheckoutThreadControllers();
    const asking = (lifecycle: "active" | "archived") =>
      ({
        activeView: { thread: { ...thread(threadA, checkoutA, "First"), lifecycle } },
        providerRequests: [
          { kind: "input", requestId: "req-1", prompt: "Which layout?", options: [] },
        ],
      }) as unknown as Parameters<typeof registry.publish>[1];
    const snapshots: unknown[] = [];
    registry.publish(threadA, asking("active"));
    render(
      <ProviderRequestReader
        controllers={registry}
        onRead={(snapshot) => snapshots.push(snapshot)}
        threadIds={[threadA]}
      />,
    );
    expect(snapshots.at(-1)).toHaveProperty(String(threadA));

    act(() => registry.publish(threadA, asking("archived")));
    expect(snapshots.at(-1)).toEqual({});

    act(() => registry.publish(threadA, asking("active")));
    expect(snapshots.at(-1)).toHaveProperty(String(threadA));
  });

  it("returns the same provider-request snapshot when nothing changed", () => {
    const registry = createCheckoutThreadControllers();
    const snapshots: unknown[] = [];

    render(
      <ProviderRequestReader
        controllers={registry}
        onRead={(snapshot) => snapshots.push(snapshot)}
        threadIds={[threadA]}
      />,
    );

    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.at(-1)).toBe(snapshots[0]);
  });
});

/** A host that holds each thread's answers back until the test lets them through. */
function conversingHost(replies: Map<string, string>, host: "windowed" | "whole" = "windowed") {
  const checkoutThreadClient = client();
  const gate = { held: false, release: () => undefined as void };
  let open = Promise.resolve();
  const hold = () => {
    gate.held = true;
    open = new Promise<void>((resolve) => {
      gate.release = () => {
        gate.held = false;
        resolve();
      };
    });
  };
  const read = checkoutThreadClient.thread;
  const turnOf = (threadId: ThreadId) => {
    const evidence = (part: string) => ({
      contentId: String(threadId).replace(/^1/, part),
      digest: "a".repeat(64),
      byteLength: 10,
    });
    return {
      operationId: String(threadId).replace(/^1/, "7"),
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      sessionId: String(threadId).replace(/^1/, "8"),
      prompt: evidence("5"),
      assistant: [evidence("6")],
      status: "completed" as const,
      startedAt: now,
      updatedAt: now,
    };
  };
  Object.assign(checkoutThreadClient, {
    thread: vi.fn(async (threadId: ThreadId) => {
      await open;
      return read(threadId);
    }),
    conversation: vi.fn(async (threadId: ThreadId) => {
      await open;
      return {
        version: 3 as const,
        threadId,
        turns: [turnOf(threadId)],
        nextCursor: 1,
        hasMore: false,
      };
    }),
    ...(host === "whole"
      ? {}
      : {
          conversationWindow: vi.fn(async (threadId: ThreadId) => {
            await open;
            return { version: 1 as const, threadId, turns: [turnOf(threadId)], hasEarlier: false };
          }),
        }),
    operationContent: vi.fn(async (threadId: ThreadId, _operation: unknown, id: unknown) =>
      new TextEncoder().encode(
        String(id).startsWith("5") ? "What is here?" : (replies.get(String(threadId)) ?? ""),
      ),
    ),
    listTests: vi.fn(async () => ({ definitions: [] })),
    inspectTerminal: vi.fn(async () => ({ sessions: [] })),
  });
  return { client: checkoutThreadClient, hold, release: () => gate.release() };
}

interface DrawnFrame {
  readonly threadId: ThreadId;
  readonly text: string;
  readonly turnStatus: string | undefined;
  readonly requests: number | undefined;
}

/** One pane, as a workspace draws it: the thread in front, under its own controller. */
function ThreadPane(props: {
  readonly controllers: ReturnType<typeof createCheckoutThreadControllers>;
  readonly threadId: ThreadId;
  readonly onFrame?: (frame: DrawnFrame) => void;
}) {
  const controller = useShownCheckoutThreadController(props.controllers, props.threadId);
  // What each commit draws, before any effect or answer.
  const pane = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    props.onFrame?.({
      threadId: props.threadId,
      text: pane.current?.textContent ?? "",
      turnStatus: controller?.turnStatus,
      requests: controller?.providerRequests.length,
    });
  });
  return (
    <main ref={pane} data-thread={String(props.threadId)} key={String(props.threadId)}>
      {controller === undefined ? (
        "Preparing this thread"
      ) : (
        <CodeWorkspaceTab
          controller={controller}
          tab={
            {
              id: `tab-${String(props.threadId)}`,
              kind: "thread",
              mode: "code",
              threadId: props.threadId,
              title: "Thread",
            } as never
          }
        />
      )}
    </main>
  );
}

function ThreadWindow(props: {
  readonly client: CheckoutThreadClient;
  readonly registry: ReturnType<typeof createCheckoutThreadControllers>;
  readonly readCursorStore: ReturnType<typeof createCheckoutThreadReadCursorStore>;
  readonly navigationBootstrap: CheckoutThreadBootstrap;
  readonly threadId: ThreadId;
  readonly onFrame?: (frame: DrawnFrame) => void;
}) {
  const { threadId } = props;
  return (
    <>
      <ThreadPane
        controllers={props.registry}
        threadId={threadId}
        {...(props.onFrame === undefined ? {} : { onFrame: props.onFrame })}
      />
      <CheckoutThreadControllerSlots
        client={props.client}
        navigationBootstrap={props.navigationBootstrap}
        readCursorStore={props.readCursorStore}
        registry={props.registry}
        threadIds={useMemo(() => [threadId], [threadId])}
      />
    </>
  );
}

describe("switching between checkout threads the window has loaded", () => {
  // The workspace's own lazy chunk belongs to a thread's first open, not to a switch.
  beforeAll(async () => {
    await import("./CodeWorkspace");
  }, 60_000);

  async function openBoth(kind: "windowed" | "whole" = "windowed") {
    const replies = new Map([
      [String(threadA), "Reply from the first thread"],
      [String(threadB), "Reply from the second thread"],
    ]);
    const host = conversingHost(replies, kind);
    const registry = createCheckoutThreadControllers();
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const frames: DrawnFrame[] = [];
    const props = {
      client: host.client,
      navigationBootstrap: bootstrap(),
      onFrame: (frame: DrawnFrame) => void frames.push(frame),
      readCursorStore,
      registry,
    };
    const view = render(<ThreadWindow {...props} threadId={threadA} />);
    const show = (threadId: ThreadId, change: Partial<typeof props> = {}) =>
      view.rerender(<ThreadWindow {...props} {...change} threadId={threadId} />);
    await screen.findByText("Reply from the first thread");
    show(threadB);
    await screen.findByText("Reply from the second thread");
    frames.length = 0;
    return { frames, host, readCursorStore, registry, replies, show };
  }

  it("draws the transcript under the refresh warning, and takes the warning down once a read succeeds", async () => {
    const host = conversingHost(new Map([[String(threadA), "Reply from the first thread"]]));
    const conversationWindow = host.client.conversationWindow;
    if (conversationWindow === undefined) throw new Error("A windowed host reads windows.");
    const registry = createCheckoutThreadControllers();
    const props = {
      client: host.client,
      readCursorStore: createCheckoutThreadReadCursorStore(),
      registry,
      threadId: threadA,
    };
    const view = render(<ThreadWindow {...props} navigationBootstrap={bootstrap()} />);
    await screen.findByText("Reply from the first thread");

    vi.mocked(conversationWindow).mockRejectedValueOnce(new Error("The host did not answer."));
    act(() => {
      registry.get(threadA)?.refreshConversation();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Conversation history could not be refreshed.",
    );
    expect(screen.getByText("Reply from the first thread")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

    // The thread's activity moves, and the read it starts succeeds.
    view.rerender(
      <ThreadWindow
        {...props}
        navigationBootstrap={{
          ...bootstrap(),
          activity: [{ threadId: threadA, lastSequence: 5 }] as never,
        }}
      />,
    );
    await waitFor(() =>
      expect(screen.queryByText("Conversation history could not be refreshed.")).toBeNull(),
    );
    expect(screen.getByText("Reply from the first thread")).toBeInTheDocument();
  });

  it("still reads again a thread it drew from what it kept when that first read fails", async () => {
    const opened = await openBoth();
    const conversationWindow = opened.host.client.conversationWindow;
    if (conversationWindow === undefined) throw new Error("A windowed host reads windows.");
    const reads = vi.mocked(conversationWindow);
    const readsOfA = () => reads.mock.calls.filter(([id]) => String(id) === String(threadA)).length;
    const before = readsOfA();
    reads.mockRejectedValueOnce(new Error("The host did not answer."));
    // The list says the thread moved, so the failed read leaves something to look at.
    opened.show(threadA, {
      navigationBootstrap: {
        ...bootstrap(),
        activity: [{ threadId: threadA, lastSequence: 3 }] as never,
      },
    });
    expect(screen.getByText("Reply from the first thread")).toBeInTheDocument();

    await waitFor(() => expect(opened.registry.get(threadA)?.conversationHistory).toBe("loaded"));
    expect(readsOfA() - before).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Reply from the first thread")).toBeInTheDocument();
  });

  it("loads again, as at a first open, on a host that can only read a thread whole", async () => {
    const opened = await openBoth("whole");
    expect(opened.registry.shown(threadA)).toBeUndefined();
    opened.show(threadA);
    expect(screen.queryByText("Reply from the second thread")).toBeNull();
    expect(await screen.findByText("Reply from the first thread")).toBeInTheDocument();
  });

  it.each(["windowed"] as const)(
    "draws the incoming conversation in the first frame while a %s host is still answering",
    async (kind) => {
      const opened = await openBoth(kind);
      opened.host.hold();
      opened.show(threadA);

      expect(opened.frames.length).toBeGreaterThan(0);
      for (const frame of opened.frames) {
        expect(frame.text).not.toContain("Reply from the second thread");
        expect(frame.text).not.toMatch(/Loading conversation|Preparing this thread/);
      }

      // The transcript measures itself within the same commit, before anything is painted.
      expect(screen.getByText("Reply from the first thread")).toBeInTheDocument();

      // The journal still has the last word on what the thread holds.
      opened.replies.set(String(threadA), "Reply the thread got meanwhile");
      opened.host.release();
      expect(await screen.findByText("Reply the thread got meanwhile")).toBeInTheDocument();
      expect(screen.queryByText("Reply from the first thread")).toBeNull();
      expect(opened.registry.get(threadA)?.conversationHistory).toBe("loaded");
    },
  );

  it("still draws a thread at once after a quick switch there and back", async () => {
    const opened = await openBoth();
    opened.host.hold();
    for (const id of [threadA, threadB, threadA, threadB]) {
      opened.frames.length = 0;
      opened.show(id);
      for (const frame of opened.frames) {
        expect(frame.text).not.toMatch(/Loading conversation|Preparing this thread/);
      }
      expect(
        screen.getByText(
          id === threadA ? "Reply from the first thread" : "Reply from the second thread",
        ),
      ).toBeInTheDocument();
    }
    opened.host.release();
    await waitFor(() => expect(opened.registry.get(threadB)?.conversationHistory).toBe("loaded"));
  });

  it("does not call a kept transcript loaded before the host has answered again", async () => {
    const opened = await openBoth();
    opened.host.hold();
    opened.show(threadA);
    expect(opened.registry.get(threadA)?.conversationHistory).toBe("loading");
    opened.host.release();
    await waitFor(() => expect(opened.registry.get(threadA)?.conversationHistory).toBe("loaded"));
  });

  it("runs nothing for a thread that left every pane, not even after a command it left waiting", async () => {
    const opened = await openBoth();
    let answer: (result: unknown) => void = () => undefined;
    vi.mocked(opened.host.client.execute).mockImplementation(
      () => new Promise((resolve) => (answer = resolve as typeof answer)),
    );
    act(() => void opened.registry.get(threadB)?.renameThread(threadB, "Renamed"));
    await waitFor(() => expect(opened.host.client.execute).toHaveBeenCalled());
    const marked = vi.spyOn(opened.readCursorStore, "mark");
    const markedDeferred = vi.spyOn(opened.readCursorStore, "markDeferred");
    opened.show(threadA);
    await waitFor(() => expect(opened.registry.get(threadA)?.conversationHistory).toBe("loaded"));

    expect(opened.registry.get(threadB)).toBeUndefined();
    const streams = vi
      .mocked(opened.host.client.subscribe)
      .mock.calls.filter(([id]) => String(id) === String(threadB));
    expect(streams.every(([, , signal]) => signal?.aborted)).toBe(true);
    await act(async () => {
      answer({ kind: "thread-updated", thread: thread(threadB, checkoutB, "Renamed") });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(
      vi
        .mocked(opened.host.client.subscribe)
        .mock.calls.filter(([id]) => String(id) === String(threadB)),
    ).toHaveLength(streams.length);
    for (const spy of [marked, markedDeferred]) {
      expect(spy.mock.calls.filter(([id]) => String(id) === String(threadB))).toEqual([]);
    }
  });

  it("offers nothing to answer, stop or retry on what a left thread last showed", async () => {
    const opened = await openBoth();
    const left = opened.registry.shown(threadA);
    expect(left?.conversation).toHaveLength(2);
    expect(left).toMatchObject({
      conversationHistory: "loading",
      providerRequests: [],
      turnStatus: "idle",
      turnError: undefined,
    });
    opened.host.hold();
    opened.show(threadA);
    for (const frame of opened.frames) {
      expect(frame).toMatchObject({ requests: 0, turnStatus: "idle" });
    }
    opened.host.release();
    await waitFor(() => expect(opened.registry.get(threadA)?.conversationHistory).toBe("loaded"));
  });

  it("delivers a prompt queued while a thread was away, even once its text was let go", async () => {
    const opened = await openBoth();
    opened.registry.restoreDraft(threadA, "Bounced prompt");
    opened.registry.keepOnly(opened.host.client, []);
    expect(opened.registry.shown(threadA)).toBeUndefined();
    opened.show(threadA);
    await waitFor(() => expect(opened.registry.get(threadA)?.pendingDraft).toBe("Bounced prompt"));
    act(() => opened.registry.get(threadA)?.setPendingDraft(""));
  });

  it("keeps the draft typed in each thread across a switch", async () => {
    const opened = await openBoth();
    act(() => opened.registry.get(threadB)?.setPendingDraft("Half a thought"));
    opened.show(threadA);
    expect(screen.queryByText("Half a thought")).toBeNull();
    opened.show(threadB);
    expect(opened.registry.get(threadB)?.pendingDraft).toBe("Half a thought");
    act(() => opened.registry.get(threadB)?.setPendingDraft(""));
  });

  it("keeps only the threads left most recently", () => {
    const registry = createCheckoutThreadControllers();
    const ids = Array.from(
      { length: 12 },
      (_, index) => `10000000-0000-4000-8000-0000000001${String(index + 10)}` as ThreadId,
    );
    for (const id of ids) {
      registry.publish(id, {
        keepThread: () => ({ view: { thread: { id } }, conversation: [] }),
      } as never);
      registry.release(id);
    }
    expect(ids.filter((id) => registry.shown(id) !== undefined)).toEqual(ids.slice(-8));
  });

  it.each([
    [
      "the host no longer lists it",
      (): { navigationBootstrap: CheckoutThreadBootstrap } => ({
        navigationBootstrap: { ...bootstrap(), threads: bootstrap().threads.slice(1) },
      }),
    ],
    ["the window moves to another host", () => ({ client: conversingHost(new Map()).client })],
  ])("lets go of what a left thread showed when %s", async (_, change) => {
    const opened = await openBoth();
    expect(opened.registry.shown(threadA)).toBeDefined();
    opened.show(threadB, change());
    await waitFor(() => expect(opened.registry.shown(threadA)).toBeUndefined());
  });

  it("ignores draft and non-document streaming updates in shell facts while waking on shell-visible changes", () => {
    const registry = createCheckoutThreadControllers();
    const activeView = {
      thread: thread(threadA, checkoutA, "First"),
      checkout: checkout(checkoutA),
    };
    const seen: Array<ReturnType<typeof useCheckoutThreadShellFacts>> = [];

    function Reader() {
      seen.push(useCheckoutThreadShellFacts(registry, threadA));
      return null;
    }

    const baseController = {
      activeView,
      conversationHistory: "loaded",
      threadUsage: undefined,
      turnActivity: new Map(),
      pendingDraft: "",
      conversation: [],
    };
    registry.publish(threadA, baseController as never);

    render(<Reader />);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({
      activeView,
      displayReady: true,
      threadUsage: undefined,
      writtenDocumentPaths: [],
      appleToolActivity: { watch: false, activityKey: "" },
      androidToolActivity: { watch: false, activityKey: "" },
    });

    // Keystrokes, streamed transcript rows, and non-document writes must not
    // re-render subscribers of shell facts.
    act(() => {
      registry.publish(threadA, {
        ...baseController,
        pendingDraft: "typing fast",
        conversation: [{ id: "m1" }],
        turnActivity: new Map([["turn-1", { rows: [], writtenPaths: ["src/app.ts"] }]]),
      } as never);
    });
    expect(seen).toHaveLength(1);

    // Writing a Markdown document path updates the shell facts snapshot.
    act(() => {
      registry.publish(threadA, {
        ...baseController,
        pendingDraft: "typing fast",
        turnActivity: new Map([
          ["turn-1", { rows: [], writtenPaths: ["src/app.ts", "docs/plan.md"] }],
        ]),
      } as never);
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]?.writtenDocumentPaths).toEqual(["docs/plan.md"]);
  });
});
