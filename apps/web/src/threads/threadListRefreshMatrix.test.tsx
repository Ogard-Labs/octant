import type {
  CheckoutThreadClient,
  FolderlessThreadClient,
  FolderThreadClient,
} from "@octant/client-runtime";
import type { ThreadReadSendOutcome } from "@octant/client-runtime/thread-read-outbox";
import {
  decodeCheckoutThreadBootstrap,
  decodeCheckoutThreadNavigation,
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadNavigation,
  decodeFolderThreadBootstrap,
  decodeFolderThreadNavigation,
  decodeThreadId,
  decodeThreadWithCheckout,
  decodeThreadWithFolderGrant,
  type CheckoutThreadNavigation,
  type FolderlessThreadNavigation,
  type FolderThreadNavigation,
} from "@octant/contracts";
import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCheckoutThreadReadCursorStore } from "../checkout/checkoutThreadControllerState";
import { useCheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { createFolderThreadReadCursorStore } from "../folder/folderThreadReadCursors";
import { useFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
import {
  createFolderlessThreadReadCursorStore,
  useFolderlessThreadController,
} from "../folderless/useFolderlessThreadController";
import { createThreadReadSync } from "./threadReadSync";
import { useThreadListRefresh } from "./useThreadListRefresh";

const SHARED_THREAD_ID = decodeThreadId("10000000-0000-4000-8000-000000000777");
const PROJECT_ID = "20000000-0000-4000-8000-000000000777";
const PROVIDER_ID = "80000000-0000-4000-8000-0000000000b1";
const BINDING_ID = "30000000-0000-4000-8000-000000000777";
const CHECKOUT_ID = "40000000-0000-4000-8000-000000000777";
const REPO_ID = `repo_${"a".repeat(64)}`;
const NOW = "2026-12-26T10:00:00.000Z";

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
  };
}

function chatBootstrap(title = "Chat v1") {
  return decodeFolderlessThreadBootstrap({
    threads: [
      {
        id: SHARED_THREAD_ID,
        title,
        lifecycle: "active",
        providerInstanceId: PROVIDER_ID,
        modelId: "model-a",
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
        version: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    settings: {
      defaultProviderInstanceId: PROVIDER_ID,
      defaultModelId: "model-a",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
      version: 1,
      updatedAt: NOW,
    },
  });
}

function chatNav(
  title: string,
  lastSequence = 1,
  read?: { readonly readThrough?: number; readonly markedUnread?: true },
): FolderlessThreadNavigation {
  return decodeFolderlessThreadNavigation({
    threads: [
      {
        id: SHARED_THREAD_ID,
        title,
        providerInstanceId: PROVIDER_ID,
        updatedAt: NOW,
        lastSequence,
        followUpOpen: false,
        ...(read?.readThrough === undefined ? {} : { readThrough: read.readThrough }),
        ...(read?.markedUnread === undefined ? {} : { markedUnread: read.markedUnread }),
      },
    ],
  });
}

function workThread(title: string) {
  return decodeThreadWithFolderGrant({
    id: SHARED_THREAD_ID,
    projectId: PROJECT_ID,
    title,
    lifecycle: "active",
    providerInstanceId: PROVIDER_ID,
    modelId: "model-a",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function workNav(
  title: string,
  lastSequence = 1,
  read?: { readonly readThrough?: number; readonly markedUnread?: true },
  executing = false,
): FolderThreadNavigation {
  return decodeFolderThreadNavigation({
    threads: [workThread(title)],
    runtime: [
      {
        threadId: SHARED_THREAD_ID,
        executing,
        lastSequence,
        ...(read?.readThrough === undefined ? {} : { readThrough: read.readThrough }),
        ...(read?.markedUnread === undefined ? {} : { markedUnread: read.markedUnread }),
      },
    ],
  });
}

function codeThread(title: string, lifecycle: "active" | "archived" = "active") {
  return decodeThreadWithCheckout({
    id: SHARED_THREAD_ID,
    projectId: PROJECT_ID,
    bindingRevisionId: BINDING_ID,
    repositoryId: REPO_ID,
    checkoutId: CHECKOUT_ID,
    title,
    lifecycle,
    providerInstanceId: PROVIDER_ID,
    modelId: "model-a",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "main",
      remoteName: "origin",
      proposedBaseRepository: REPO_ID,
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: NOW,
    },
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function codeBootstrap(
  title = "Code v1",
  lastSequence = 1,
  read?: { readonly readThrough?: number; readonly markedUnread?: true },
) {
  return decodeCheckoutThreadBootstrap({
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: true,
      defaultDiffLayout: "unified",
      version: 1,
      updatedAt: NOW,
    },
    threads: [codeThread(title)],
    checkouts: [
      {
        id: CHECKOUT_ID,
        repositoryId: REPO_ID,
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: "main", oid: "a".repeat(40) },
        observedAt: NOW,
      },
    ],
    activity: [
      {
        threadId: SHARED_THREAD_ID,
        lastSequence,
        ...(read?.readThrough === undefined ? {} : { readThrough: read.readThrough }),
        ...(read?.markedUnread === undefined ? {} : { markedUnread: read.markedUnread }),
      },
    ],
    runtime: [{ threadId: SHARED_THREAD_ID, executing: false }],
  });
}

function codeNav(
  title: string,
  lastSequence = 1,
  read?: { readonly readThrough?: number; readonly markedUnread?: true },
): CheckoutThreadNavigation {
  return decodeCheckoutThreadNavigation({
    threads: [codeThread(title)],
    activity: [
      {
        threadId: SHARED_THREAD_ID,
        lastSequence,
        ...(read?.readThrough === undefined ? {} : { readThrough: read.readThrough }),
        ...(read?.markedUnread === undefined ? {} : { markedUnread: read.markedUnread }),
      },
    ],
    runtime: [{ threadId: SHARED_THREAD_ID, executing: false }],
  });
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

const advance = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("shared thread list refresh and read state matrix across Chat, Work and Code", () => {
  it.each(["chat", "work", "code"] as const)(
    "%s coalesces a burst of passive notices, stays quiet while hidden, recovers on resume, and keeps rows on poll failure",
    async (mode) => {
      vi.useFakeTimers();
      const firstNav = Promise.withResolvers<unknown>();
      const secondNav = Promise.withResolvers<unknown>();
      const navMock = vi
        .fn()
        .mockImplementationOnce(() => firstNav.promise)
        .mockImplementationOnce(() => secondNav.promise)
        .mockRejectedValueOnce(new Error("transient poll failure"))
        .mockResolvedValue(
          mode === "chat"
            ? chatNav("Recovered", 3)
            : mode === "work"
              ? workNav("Recovered", 3, undefined, true)
              : codeNav("Recovered", 3),
        );

      const chatClient = {
        bootstrap: vi.fn(async () => chatBootstrap("Initial")),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as FolderlessThreadClient;
      const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
        bootstrap: vi.fn(async () =>
          decodeFolderThreadBootstrap({ threads: [workThread("Initial")], runtime: [] }),
        ),
        navigation: navMock as never,
      };
      const codeClient = {
        bootstrap: vi.fn(async () => codeBootstrap("Initial", 1)),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as CheckoutThreadClient;

      const view = renderHook(
        ({ changeRevision }) => {
          if (mode === "chat") {
            const ctrl = useFolderlessThreadController({
              client: chatClient,
              navigationOnly: true,
              navigationRefreshMs: 5_000,
              changeRevision,
            });
            return { rows: ctrl.navigation };
          }
          if (mode === "work") {
            const ctrl = useFolderThreadNavigation(workClient, {
              navigationRefreshMs: 5_000,
              changeRevision,
            });
            return { rows: ctrl.navigation };
          }
          const ctrl = useCheckoutThreadController({
            client: codeClient,
            navigationRefreshMs: 5_000,
            changeRevision,
          });
          return { rows: ctrl.navigation };
        },
        { initialProps: { changeRevision: 0 } },
      );

      // Let bootstrap settle first, then advance one interval to start the first passive read.
      await advance(0);
      if (mode !== "chat") await advance(5_000);
      expect(navMock).toHaveBeenCalledTimes(1);

      // Burst of 15 changeRevision notices during an in-flight read -> still 1 in flight.
      for (let rev = 1; rev <= 15; rev += 1) {
        view.rerender({ changeRevision: rev });
      }
      expect(navMock).toHaveBeenCalledTimes(1);

      // Resolving the first read produces at most one coalesced follow-up read.
      firstNav.resolve(
        mode === "chat"
          ? chatNav("Burst v1", 1)
          : mode === "work"
            ? workNav("Burst v1", 1)
            : codeNav("Burst v1", 1),
      );
      await advance();
      expect(navMock).toHaveBeenCalledTimes(2);
      expect(view.result.current.rows[0]?.title).toBe("Burst v1");

      secondNav.resolve(
        mode === "chat"
          ? chatNav("Burst v2", 2)
          : mode === "work"
            ? workNav("Burst v2", 2, undefined, true)
            : codeNav("Burst v2", 2),
      );
      await advance();
      expect(view.result.current.rows[0]?.title).toBe("Burst v2");
      if (mode === "work") {
        // Work retains runtime state.
        const workRow = view.result.current.rows[0];
        expect(workRow !== undefined && "activity" in workRow ? workRow.activity : undefined).toBe(
          "working",
        );
      }

      // Next scheduled poll fails -> last usable rows remain on screen.
      await advance(5_000);
      expect(navMock).toHaveBeenCalledTimes(3);
      expect(view.result.current.rows[0]?.title).toBe("Burst v2");

      // Hidden window runs zero periodic reads over 30 seconds.
      act(() => setVisibility("hidden"));
      expect(vi.getTimerCount()).toBe(0);
      await advance(30_000);
      expect(navMock).toHaveBeenCalledTimes(3);

      // Restoring visibility catches up once immediately.
      act(() => setVisibility("visible"));
      await advance();
      expect(navMock).toHaveBeenCalledTimes(4);
      expect(view.result.current.rows[0]?.title).toBe("Recovered");

      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["chat", "work", "code"] as const)(
    "%s feed-only mode (interval 0) schedules zero timers and catches up once on visibility resume",
    async (mode) => {
      vi.useFakeTimers();
      const navMock = vi.fn(async () =>
        mode === "chat"
          ? chatNav("Feed update", 2)
          : mode === "work"
            ? workNav("Feed update", 2)
            : codeNav("Feed update", 2),
      );
      const chatClient = {
        bootstrap: vi.fn(async () => chatBootstrap("Initial")),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as FolderlessThreadClient;
      const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
        bootstrap: vi.fn(async () =>
          decodeFolderThreadBootstrap({ threads: [workThread("Initial")], runtime: [] }),
        ),
        navigation: navMock as never,
      };
      const codeClient = {
        bootstrap: vi.fn(async () => codeBootstrap("Initial", 1)),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as CheckoutThreadClient;

      const view = renderHook(
        ({ changeRevision }) => {
          if (mode === "chat") {
            return useFolderlessThreadController({
              client: chatClient,
              navigationOnly: true,
              navigationRefreshMs: 0,
              changeRevision,
            }).navigation;
          }
          if (mode === "work") {
            return useFolderThreadNavigation(workClient, {
              navigationRefreshMs: 0,
              changeRevision,
            }).navigation;
          }
          return useCheckoutThreadController({
            client: codeClient,
            navigationRefreshMs: 0,
            changeRevision,
          }).navigation;
        },
        { initialProps: { changeRevision: 0 } },
      );

      await advance();
      // Zero periodic timers in feed-only mode.
      expect(vi.getTimerCount()).toBe(0);
      const callsBeforeHide = navMock.mock.calls.length;

      act(() => setVisibility("hidden"));
      view.rerender({ changeRevision: 1 });
      view.rerender({ changeRevision: 2 });
      await advance(30_000);
      expect(navMock.mock.calls.length).toBe(callsBeforeHide);

      act(() => setVisibility("visible"));
      await advance();
      expect(navMock.mock.calls.length).toBe(callsBeforeHide + 1);
      expect(view.result.current[0]?.title).toBe("Feed update");
      expect(vi.getTimerCount()).toBe(0);
      view.unmount();
    },
  );

  it("isolates identical thread IDs across Chat, Work and Code while reconciling host marks, pending local marks and empty pages", async () => {
    const sent: Array<{ mode: string; threadId: string; kind: string }> = [];
    const pendingSend = Promise.withResolvers<ThreadReadSendOutcome>();
    const readSync = createThreadReadSync({
      send: async (request) => {
        if (request.kind === "mark-unread") {
          sent.push({ mode: request.mode, threadId: request.threadId, kind: request.kind });
        } else {
          for (const pos of request.positions) {
            sent.push({ mode: pos.mode, threadId: pos.threadId, kind: request.kind });
          }
        }
        return pendingSend.promise;
      },
    });
    const storage = memoryStorage();
    const chatStore = createFolderlessThreadReadCursorStore(storage, readSync);
    const workStore = createFolderThreadReadCursorStore(storage, readSync);
    const codeStore = createCheckoutThreadReadCursorStore(storage, readSync);

    const chatNavigation = vi
      .fn()
      .mockResolvedValueOnce(chatNav("Chat", 5, { readThrough: 5 }))
      // Empty partial page must not erase host read state or clear unread marks.
      .mockResolvedValueOnce(decodeFolderlessThreadNavigation({ threads: [] }))
      .mockResolvedValue(chatNav("Chat", 5, { readThrough: 5, markedUnread: true }));
    const workNavigation = vi
      .fn()
      .mockResolvedValueOnce(workNav("Work", 5, { readThrough: 5, markedUnread: true }))
      .mockResolvedValue(workNav("Work", 5, { readThrough: 5, markedUnread: true }));
    const codeNavigation = vi.fn().mockResolvedValue(codeNav("Code", 5, { readThrough: 5 }));

    const chatClient = {
      bootstrap: vi.fn(async () => chatBootstrap("Chat")),
      navigation: chatNavigation,
      thread: vi.fn(),
      subscribe: vi.fn(async function* () {}),
    } as unknown as FolderlessThreadClient;
    const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
      bootstrap: vi.fn(async () =>
        decodeFolderThreadBootstrap({
          threads: [workThread("Work")],
          runtime: [
            { threadId: SHARED_THREAD_ID, executing: false, lastSequence: 5, readThrough: 5 },
          ],
        }),
      ),
      navigation: workNavigation,
    };
    const codeClient = {
      bootstrap: vi.fn(async () => codeBootstrap("Code", 5, { readThrough: 5 })),
      navigation: codeNavigation,
      thread: vi.fn(),
      subscribe: vi.fn(async function* () {}),
    } as unknown as CheckoutThreadClient;

    const view = renderHook(
      ({ revision }) => {
        const chat = useFolderlessThreadController({
          client: chatClient,
          navigationOnly: true,
          navigationRefreshMs: 0,
          changeRevision: revision,
          readCursorStore: chatStore,
          readSync,
        });
        const work = useFolderThreadNavigation(workClient, {
          navigationRefreshMs: 0,
          changeRevision: revision,
          readCursorStore: workStore,
          readSync,
        });
        const code = useCheckoutThreadController({
          client: codeClient,
          navigationRefreshMs: 0,
          changeRevision: revision,
          readCursorStore: codeStore,
          readSync,
        });
        return { chat, work, code };
      },
      { initialProps: { revision: 0 } },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Chat sidebar-only mode never calls bootstrap.
    expect(chatClient.bootstrap).not.toHaveBeenCalled();

    // Initially all three modes read as seen (readThrough: 5 === lastSequence: 5).
    expect(view.result.current.chat.navigation[0]?.unread).toBeFalsy();
    expect(view.result.current.work.navigation[0]?.unread).toBeFalsy();
    expect(view.result.current.code.navigation[0]?.unread).toBeFalsy();

    // Mark ONLY Code unread locally: identical thread ID in Chat and Work stays read!
    act(() => {
      codeStore.unmark(SHARED_THREAD_ID);
    });
    expect(view.result.current.code.navigation[0]?.unread).toBe(true);
    expect(view.result.current.chat.navigation[0]?.unread).toBeFalsy();
    expect(view.result.current.work.navigation[0]?.unread).toBeFalsy();

    // Bump revision: Work receives host markedUnread: true from another window; Chat receives empty page.
    view.rerender({ revision: 1 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view.result.current.work.navigation[0]?.unread).toBe(true);
    // Code's pending unread mark is NOT cleared by a host reply still showing readThrough: 5.
    expect(view.result.current.code.navigation[0]?.unread).toBe(true);

    // Later local read in Work clears Work's host mark without touching Code's unread mark.
    act(() => {
      view.result.current.work.markThreadRead(String(SHARED_THREAD_ID));
    });
    expect(view.result.current.work.navigation[0]?.unread).toBeFalsy();
    expect(view.result.current.code.navigation[0]?.unread).toBe(true);
    expect(sent.some((entry) => entry.mode === "code" && entry.kind === "mark-unread")).toBe(true);

    pendingSend.resolve({ kind: "recorded" });
    await act(async () => {
      await Promise.resolve();
    });
    view.unmount();
  });

  it("drops late answers after client replacement mid-read across Chat, Work and Code", async () => {
    const staleChat = Promise.withResolvers<FolderlessThreadNavigation>();
    const staleWork = Promise.withResolvers<FolderThreadNavigation>();
    const staleCode = Promise.withResolvers<CheckoutThreadNavigation>();

    const chatClientA = {
      bootstrap: vi.fn(async () => chatBootstrap("Chat A")),
      navigation: vi.fn(() => staleChat.promise),
      thread: vi.fn(),
      subscribe: vi.fn(async function* () {}),
    } as unknown as FolderlessThreadClient;
    const chatClientB = {
      bootstrap: vi.fn(async () => chatBootstrap("Chat B")),
      navigation: vi.fn(async () => chatNav("Chat B", 2)),
      thread: vi.fn(),
      subscribe: vi.fn(async function* () {}),
    } as unknown as FolderlessThreadClient;

    const workClientA: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
      bootstrap: vi.fn(async () =>
        decodeFolderThreadBootstrap({ threads: [workThread("Work A")], runtime: [] }),
      ),
      navigation: vi.fn(() => staleWork.promise),
    };
    const workClientB: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
      bootstrap: vi.fn(async () =>
        decodeFolderThreadBootstrap({ threads: [workThread("Work B")], runtime: [] }),
      ),
      navigation: vi.fn(async () => workNav("Work B", 2)),
    };

    const codeClientA = {
      bootstrap: vi.fn(async () => codeBootstrap("Code A", 1)),
      navigation: vi.fn(() => staleCode.promise),
      thread: vi.fn(),
      subscribe: vi.fn(async function* () {}),
    } as unknown as CheckoutThreadClient;
    const codeClientB = {
      bootstrap: vi.fn(async () => codeBootstrap("Code B", 2)),
      navigation: vi.fn(async () => codeNav("Code B", 2)),
      thread: vi.fn(),
      subscribe: vi.fn(async function* () {}),
    } as unknown as CheckoutThreadClient;

    const view = renderHook(
      ({ replace, revision }) => ({
        chat: useFolderlessThreadController({
          client: replace ? chatClientB : chatClientA,
          navigationOnly: true,
          navigationRefreshMs: 0,
          changeRevision: revision,
        }).navigation,
        work: useFolderThreadNavigation(replace ? workClientB : workClientA, {
          navigationRefreshMs: 0,
          changeRevision: revision,
        }).navigation,
        code: useCheckoutThreadController({
          client: replace ? codeClientB : codeClientA,
          navigationRefreshMs: 0,
          changeRevision: revision,
        }).navigation,
      }),
      { initialProps: { replace: false, revision: 0 } },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // Start passive reads on client A.
    view.rerender({ replace: false, revision: 1 });
    await act(async () => {
      await Promise.resolve();
    });
    // Replace all three clients with client B mid-read.
    view.rerender({ replace: true, revision: 2 });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view.result.current.chat[0]?.title).toBe("Chat B");
    expect(view.result.current.work[0]?.title).toBe("Work B");
    expect(view.result.current.code[0]?.title).toBe("Code B");

    // Resolve client A's late responses last: none may overwrite client B.
    staleChat.resolve(chatNav("Stale Chat A", 99));
    staleWork.resolve(workNav("Stale Work A", 99));
    staleCode.resolve(codeNav("Stale Code A", 99));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(view.result.current.chat[0]?.title).toBe("Chat B");
    expect(view.result.current.work[0]?.title).toBe("Work B");
    expect(view.result.current.code[0]?.title).toBe("Code B");
    view.unmount();
  });

  it("requeues a feed-only read discarded after hiding and catches up on visibility restore", async () => {
    const inFlightWork = Promise.withResolvers<FolderThreadNavigation>();
    let workCalls = 0;
    const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
      bootstrap: vi.fn(async () =>
        decodeFolderThreadBootstrap({ threads: [workThread("Initial Work")], runtime: [] }),
      ),
      navigation: vi.fn(() => {
        workCalls += 1;
        if (workCalls === 1) return inFlightWork.promise;
        return Promise.resolve(workNav("Caught Up Work", 2));
      }),
    };

    const view = renderHook(
      ({ revision }) =>
        useFolderThreadNavigation(workClient, {
          navigationRefreshMs: 0,
          changeRevision: revision,
        }),
      { initialProps: { revision: 0 } },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view.result.current.navigation[0]?.title).toBe("Initial Work");

    // Notice starts a feed-only read while visible.
    view.rerender({ revision: 1 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(workCalls).toBe(1);

    // Document hides before the in-flight read resolves.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    // Read settles while hidden and is discarded without applying stale data.
    inFlightWork.resolve(workNav("Discarded While Hidden", 1));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view.result.current.navigation[0]?.title).toBe("Initial Work");

    // Becoming visible again triggers a catch-up read without needing another notice.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(workCalls).toBe(2);
    expect(view.result.current.navigation[0]?.title).toBe("Caught Up Work");
    view.unmount();
  });

  it.each(["chat", "work", "code"] as const)(
    "%s requeues a feed-only read that rejects while hidden and retries once visible",
    async (mode) => {
      const inFlight = Promise.withResolvers<unknown>();
      let calls = 0;
      const navMock = vi.fn(() => {
        calls += 1;
        if (mode === "chat" && calls === 1) {
          return Promise.resolve(chatNav("Initial Chat", 1));
        }
        if ((mode === "chat" && calls === 2) || (mode !== "chat" && calls === 1)) {
          return inFlight.promise;
        }
        return Promise.resolve(
          mode === "chat"
            ? chatNav("Retried After Reject", 2)
            : mode === "work"
              ? workNav("Retried After Reject", 2)
              : codeNav("Retried After Reject", 2),
        );
      });

      const chatClient = {
        bootstrap: vi.fn(async () => chatBootstrap("Initial Chat")),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as FolderlessThreadClient;
      const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
        bootstrap: vi.fn(async () =>
          decodeFolderThreadBootstrap({ threads: [workThread("Initial Work")], runtime: [] }),
        ),
        navigation: navMock as never,
      };
      const codeClient = {
        bootstrap: vi.fn(async () => codeBootstrap("Initial Code", 1)),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as CheckoutThreadClient;

      const view = renderHook(
        ({ revision }) => {
          if (mode === "chat") {
            return useFolderlessThreadController({
              client: chatClient,
              navigationOnly: true,
              navigationRefreshMs: 0,
              changeRevision: revision,
            }).navigation;
          }
          if (mode === "work") {
            return useFolderThreadNavigation(workClient, {
              navigationRefreshMs: 0,
              changeRevision: revision,
            }).navigation;
          }
          return useCheckoutThreadController({
            client: codeClient,
            navigationRefreshMs: 0,
            changeRevision: revision,
          }).navigation;
        },
        { initialProps: { revision: 0 } },
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // Trigger a feed-only read while visible.
      view.rerender({ revision: 1 });
      await act(async () => {
        await Promise.resolve();
      });
      const expectedCallsDuringFlight = mode === "chat" ? 2 : 1;
      expect(calls).toBe(expectedCallsDuringFlight);

      // Hide before the in-flight read rejects.
      act(() => setVisibility("hidden"));
      inFlight.reject(new Error("network suspended while hidden"));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(calls).toBe(expectedCallsDuringFlight);

      // Restoring visibility retries once and applies the recovered rows.
      act(() => setVisibility("visible"));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(calls).toBe(expectedCallsDuringFlight + 1);
      expect(view.result.current[0]?.title).toBe("Retried After Reject");
      view.unmount();
    },
  );

  it.each(["chat", "work", "code"] as const)(
    "%s fulfills a positive initial changeRevision in feed-only mode under StrictMode",
    async (mode) => {
      const navMock = vi.fn(async () =>
        mode === "chat"
          ? chatNav("StrictMode Fresh", 5)
          : mode === "work"
            ? workNav("StrictMode Fresh", 5)
            : codeNav("StrictMode Fresh", 5),
      );
      const chatClient = {
        bootstrap: vi.fn(async () => chatBootstrap("Initial Chat")),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as FolderlessThreadClient;
      const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
        bootstrap: vi.fn(async () =>
          decodeFolderThreadBootstrap({ threads: [workThread("Initial Work")], runtime: [] }),
        ),
        navigation: navMock as never,
      };
      const codeClient = {
        bootstrap: vi.fn(async () => codeBootstrap("Initial Code", 1)),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as CheckoutThreadClient;

      const view = renderHook(
        () => {
          if (mode === "chat") {
            return useFolderlessThreadController({
              client: chatClient,
              navigationOnly: true,
              navigationRefreshMs: 0,
              changeRevision: 5,
            }).navigation;
          }
          if (mode === "work") {
            return useFolderThreadNavigation(workClient, {
              navigationRefreshMs: 0,
              changeRevision: 5,
            }).navigation;
          }
          return useCheckoutThreadController({
            client: codeClient,
            navigationRefreshMs: 0,
            changeRevision: 5,
          }).navigation;
        },
        { wrapper: StrictMode },
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(navMock.mock.calls.length).toBeGreaterThanOrEqual(1);
      expect(view.result.current[0]?.title).toBe("StrictMode Fresh");
      view.unmount();
    },
  );

  it("recovers from StrictMode effect replay when enabled immediately with a positive initial revision", async () => {
    const client = { id: "strict-direct" };
    const signals: AbortSignal[] = [];
    const applied: string[] = [];
    const read = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return Promise.resolve(`read-${signals.length}`);
    });
    const view = renderHook(
      () =>
        useThreadListRefresh({
          enabled: true,
          client,
          intervalMs: 0,
          changeRevision: 4,
          read,
          onSuccess: (value) => applied.push(value),
        }),
      { wrapper: StrictMode },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // StrictMode aborts the first pass's read; the replacement lifecycle must still apply one read.
    expect({ aborted: signals.map((s) => s.aborted), applied }).toEqual({
      aborted: [true, false],
      applied: ["read-2"],
    });
    view.unmount();
  });

  it.each(["chat", "work", "code"] as const)(
    "%s preserves outstanding demand when intervalMs changes to 0 mid-read",
    async (mode) => {
      vi.useFakeTimers();
      const firstRead = Promise.withResolvers<unknown>();
      let calls = 0;
      const navMock = vi.fn(() => {
        calls += 1;
        if (calls === 1) return firstRead.promise;
        return Promise.resolve(
          mode === "chat"
            ? chatNav("Carried To Feed Only", 3)
            : mode === "work"
              ? workNav("Carried To Feed Only", 3)
              : codeNav("Carried To Feed Only", 3),
        );
      });
      const chatClient = {
        bootstrap: vi.fn(async () => chatBootstrap("Initial Chat")),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as FolderlessThreadClient;
      const workClient: Pick<FolderThreadClient, "bootstrap" | "navigation"> = {
        bootstrap: vi.fn(async () =>
          decodeFolderThreadBootstrap({ threads: [workThread("Initial Work")], runtime: [] }),
        ),
        navigation: navMock as never,
      };
      const codeClient = {
        bootstrap: vi.fn(async () => codeBootstrap("Initial Code", 1)),
        navigation: navMock,
        thread: vi.fn(),
        subscribe: vi.fn(async function* () {}),
      } as unknown as CheckoutThreadClient;

      const view = renderHook(
        ({ intervalMs, revision }) => {
          if (mode === "chat") {
            return useFolderlessThreadController({
              client: chatClient,
              navigationOnly: true,
              navigationRefreshMs: intervalMs,
              changeRevision: revision,
            }).navigation;
          }
          if (mode === "work") {
            return useFolderThreadNavigation(workClient, {
              navigationRefreshMs: intervalMs,
              changeRevision: revision,
            }).navigation;
          }
          return useCheckoutThreadController({
            client: codeClient,
            navigationRefreshMs: intervalMs,
            changeRevision: revision,
          }).navigation;
        },
        { initialProps: { intervalMs: 5_000, revision: 0 } },
      );

      await advance(0);
      if (mode !== "chat") {
        // Start an in-flight read via a periodic interval tick.
        await advance(5_000);
      }
      expect(calls).toBe(1);

      // Switch to feed-only mode while read #1 is still in flight.
      view.rerender({ intervalMs: 0, revision: 0 });
      await advance(0);
      // Resolve the aborted read #1 late: it must not overwrite the carried read #2.
      firstRead.resolve(
        mode === "chat"
          ? chatNav("Aborted Read", 1)
          : mode === "work"
            ? workNav("Aborted Read", 1)
            : codeNav("Aborted Read", 1),
      );
      await advance(0);

      expect(calls).toBe(2);
      expect(view.result.current[0]?.title).toBe("Carried To Feed Only");
      expect(vi.getTimerCount()).toBe(0);
      view.unmount();
    },
  );
});
